package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
)

// A row can have several references, and a hash can be shared across rows.
// The inverse index makes unlink and GC independent of collection size.
const refSchema = `
CREATE TABLE IF NOT EXISTS blob_refs(space TEXT,kind TEXT,k TEXT,hash TEXT,
 PRIMARY KEY(space,kind,k,hash)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS by_blob ON blob_refs(space,hash);
CREATE TABLE IF NOT EXISTS bundle_identity(space TEXT,k TEXT,digest BLOB,
 PRIMARY KEY(space,k)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS refs_initialized(space TEXT PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS blob_unlinked AFTER DELETE ON blob_refs
 WHEN NOT EXISTS(SELECT 1 FROM blob_refs WHERE space=old.space AND hash=old.hash)
 BEGIN INSERT OR REPLACE INTO pending_media VALUES(old.space,old.hash,unixepoch()); END;
CREATE TRIGGER IF NOT EXISTS blob_linked AFTER INSERT ON blob_refs
 BEGIN DELETE FROM pending_media WHERE space=new.space AND hash=new.hash; END;
`
const liveBytes = `SELECT coalesce(sum(size),0) FROM media WHERE space=? AND hash IN
 (SELECT hash FROM blob_refs WHERE space=?)`

func hasBlobs(kind string) bool {
	return kind == "media" || kind == "visual_bundles" || kind == "visual_links"
}

func collectBlobRefs(kind string, raw []byte, legacy bool) (map[string]int64, error) {
	var row map[string]json.RawMessage
	if json.Unmarshal(raw, &row) != nil || row == nil {
		return nil, errInvalid
	}
	refs := map[string]int64{}
	add := func(h, n json.RawMessage, optional bool) bool {
		absent := func(x json.RawMessage) bool { return len(x) == 0 || string(x) == "null" }
		if optional && absent(h) {
			return absent(n)
		}
		var hash string
		var size int64
		if json.Unmarshal(h, &hash) != nil || !hashPattern.MatchString(hash) {
			return false
		}
		if legacy && kind == "media" && len(n) == 0 {
			size = -1
		} else if absent(n) || json.Unmarshal(n, &size) != nil || size < 0 {
			return false
		}
		if prev, ok := refs[hash]; ok && prev != size {
			return false
		}
		refs[hash] = size
		return true
	}
	switch kind {
	case "media":
		if !add(row["hash"], row["size"], false) {
			return nil, errInvalid
		}
	case "visual_bundles":
		var assets string
		var files map[string]map[string]json.RawMessage
		if !add(row["entry_hash"], row["entry_bytes"], false) || json.Unmarshal(row["assets"], &assets) != nil || json.Unmarshal([]byte(assets), &files) != nil || files == nil {
			return nil, errInvalid
		}
		for _, a := range files {
			if !add(a["hash"], a["size"], false) {
				return nil, errInvalid
			}
		}
	case "visual_links":
		for _, prefix := range []string{"poster_front_", "poster_back_"} {
			if !add(row[prefix+"hash"], row[prefix+"bytes"], true) {
				return nil, errInvalid
			}
		}
	}
	return refs, nil
}

// Keep a digest even after deletion so an ID cannot be recycled with new content.
func checkBundle(tx *sql.Tx, space, key string, raw []byte) error {
	var row map[string]any
	var id string
	if json.Unmarshal(raw, &row) != nil || json.Unmarshal([]byte(key), &id) != nil || id == "" || row["id"] != id {
		return errInvalid
	}
	delete(row, "created_at")
	for _, k := range []string{"assets", "libraries", "capabilities"} {
		if s, ok := row[k].(string); ok {
			var obj any
			if json.Unmarshal([]byte(s), &obj) != nil {
				return errInvalid
			}
			row[k] = obj
		}
	}
	canonical, err := json.Marshal(row)
	if err != nil {
		return errInvalid
	}
	digest := sha256.Sum256(canonical)
	r, err := tx.Exec(`INSERT INTO bundle_identity VALUES(?,?,?)
 ON CONFLICT(space,k) DO UPDATE SET digest=excluded.digest WHERE digest=excluded.digest`, space, key, digest[:])
	if err != nil {
		return err
	}
	n, err := r.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return errInvalid
	}
	return nil
}

func indexBlobs(tx *sql.Tx, space, kind, key string, raw []byte, legacy bool) error {
	if _, err := tx.Exec("DELETE FROM blob_refs WHERE space=? AND kind=? AND k=?", space, kind, key); err != nil {
		return err
	}
	if string(raw) == "null" {
		return nil
	}
	refs, err := collectBlobRefs(kind, raw, legacy)
	if err != nil {
		return err
	}
	if kind == "visual_bundles" {
		if err := checkBundle(tx, space, key, raw); err != nil {
			return err
		}
	}
	for hash, size := range refs {
		var actual int64
		err = tx.QueryRow("SELECT size FROM media WHERE space=? AND hash=?", space, hash).Scan(&actual)
		if errors.Is(err, sql.ErrNoRows) {
			return errMissing
		}
		if err != nil {
			return err
		}
		if size >= 0 && size != actual {
			return errInvalid
		}
		if _, err = tx.Exec("INSERT INTO blob_refs VALUES(?,?,?,?)", space, kind, key, hash); err != nil {
			return err
		}
	}
	return nil
}

// On upgrade, give already orphaned objects a full grace period. For backup
// verification this runs over the final replayed snapshot inside a rollback.
func rebuildRefs(tx *sql.Tx, space string) error {
	rows, err := tx.Query(`SELECT kind,k,value FROM current_rows WHERE space=? AND kind IN ('media','visual_bundles','visual_links')`, space)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, key string
		var raw []byte
		if err = rows.Scan(&kind, &key, &raw); err != nil {
			return err
		}
		if err = indexBlobs(tx, space, kind, key, raw, true); err != nil {
			return err
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	_, err = tx.Exec(`INSERT OR IGNORE INTO pending_media SELECT space,hash,unixepoch() FROM media m
 WHERE space=? AND NOT EXISTS(SELECT 1 FROM blob_refs r WHERE r.space=m.space AND r.hash=m.hash)`, space)
	return err
}
func (s *store) initRefs() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	r, err := tx.Exec("INSERT OR IGNORE INTO refs_initialized VALUES(?)", s.head.Space)
	if err != nil {
		return err
	}
	n, err := r.RowsAffected()
	if err != nil {
		return err
	}
	if n > 0 {
		if err = rebuildRefs(tx, s.head.Space); err != nil {
			return err
		}
	}
	return tx.Commit()
}

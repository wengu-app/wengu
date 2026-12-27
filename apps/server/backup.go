package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
)

// VACUUM INTO includes committed WAL entries. Release the read snapshot before
// copying immutable objects so a slow bucket cannot pin the live server's WAL.
func backup(src, dst string, remote *cosMedia) error {
	dst = filepath.Clean(dst)
	if _, err := os.Lstat(dst); !os.IsNotExist(err) {
		return errors.New("backup needs a new directory")
	}
	tmp, err := os.MkdirTemp(filepath.Dir(dst), ".wengu-backup-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	path, err := filepath.Abs(filepath.Join(src, "sync.sqlite"))
	if err != nil {
		return err
	}
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(path), RawQuery: "mode=ro&_pragma=busy_timeout(5000)"}
	live, err := sql.Open("sqlite", u.String())
	if err != nil {
		return err
	}
	snapshot, err := filepath.Abs(filepath.Join(tmp, "sync.sqlite"))
	if err != nil {
		live.Close()
		return err
	}
	_, err = live.Exec("VACUUM INTO ?", snapshot)
	live.Close()
	if err != nil {
		return err
	}
	if err = os.Chmod(snapshot, 0600); err != nil {
		return err
	}
	u.Path = filepath.ToSlash(snapshot)
	u.RawQuery = "mode=rw&_pragma=synchronous(FULL)"
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return err
	}
	db.SetMaxOpenConns(1)
	err = copyLibraries(db, src, tmp, remote)
	closeErr := db.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp, dst)
}

func copyLibraries(db *sql.DB, src, dst string, remote *cosMedia) error {
	var check string
	if err := db.QueryRow("PRAGMA quick_check").Scan(&check); err != nil {
		return err
	}
	if check != "ok" {
		return errors.New("invalid backup database")
	}
	pending := map[string]bool{}
	rows, err := db.Query("SELECT space FROM spaces")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return err
		}
		if !spaceID.MatchString(id) {
			return errors.New("invalid space in backup")
		}
		pending[id] = true
	}
	if err = rows.Err(); err != nil {
		return err
	}
	copyOne := func(from, to string, account *account) error {
		data, err := os.ReadFile(filepath.Join(from, "space"))
		if err != nil {
			return err
		}
		id := string(data)
		if !pending[id] || account != nil && account.Space != id {
			return errors.New("inconsistent library metadata")
		}
		delete(pending, id)
		if err = os.MkdirAll(filepath.Join(to, "blobs"), 0700); err != nil {
			return err
		}
		for _, file := range []string{"space", ".sqlite-imported"} {
			if err = save(filepath.Join(to, file), data); err != nil {
				return err
			}
		}
		if account != nil {
			// Restoring must not reactivate sessions revoked since the backup.
			account.dir = to
			if err = account.persistSessions(nil); err != nil {
				return err
			}
		}
		if err = copyMedia(db, id, from, to, remote); err != nil {
			return err
		}
		return verifyHistory(db, id)
	}
	if _, err = os.Stat(filepath.Join(src, "space")); err == nil {
		if err = copyOne(src, dst, nil); err != nil {
			return err
		}
	} else if os.IsNotExist(err) {
		base := filepath.Join(src, "accounts")
		entries, err := os.ReadDir(base)
		if err != nil {
			return err
		}
		if err = os.Mkdir(filepath.Join(dst, "accounts"), 0700); err != nil {
			return err
		}
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			from := filepath.Join(base, entry.Name())
			a, err := readAccount(from)
			if os.IsNotExist(err) {
				continue
			}
			if err != nil {
				return err
			}
			// A registration completed after the database snapshot belongs to the next backup.
			if !pending[a.Space] {
				continue
			}
			if err = copyOne(from, filepath.Join(dst, "accounts", entry.Name()), a); err != nil {
				return err
			}
		}
	} else {
		return err
	}
	for id := range pending {
		// A registration can stop before account.json is published. Never skip a nonempty space.
		res, err := db.Exec("DELETE FROM spaces WHERE space=? AND NOT EXISTS(SELECT 1 FROM revisions WHERE space=?) AND NOT EXISTS(SELECT 1 FROM media WHERE space=?)", id, id, id)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil || n != 1 {
			return errors.New("missing account for stored data")
		}
	}
	return nil
}

func copyMedia(db *sql.DB, id, from, to string, remote *cosMedia) error {
	rows, err := db.Query("SELECT hash,size,backend FROM media WHERE space=?", id)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var hash, backend string
		var size int64
		if err = rows.Scan(&hash, &size, &backend); err != nil {
			return err
		}
		if !hashPattern.MatchString(hash) || size < 0 || size > limit {
			return errors.New("invalid attachment metadata")
		}
		var raw []byte
		if backend == "" {
			raw, err = os.ReadFile(filepath.Join(from, "blobs", hash))
		} else if backend == remote.name() {
			raw, err = remote.read(context.Background(), objectKey(id, hash), hash, size)
		} else {
			return errors.New("backup requires the configured COS bucket")
		}
		if err != nil {
			return err
		}
		if int64(len(raw)) != size || !matches(raw, hash) {
			return errors.New("attachment verification failed")
		}
		if err = save(filepath.Join(to, "blobs", hash), raw); err != nil {
			return err
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	// The restored copy can run on disk with no credentials or network access.
	_, err = db.Exec("UPDATE media SET backend='',cost=((size+4095)/4096)*4096+4096 WHERE space=? AND backend<>''", id)
	return err
}

// Replay into a temporary current_rows table. The same validation and merge
// rules run as on commit. Only the final snapshot needs live blobs. Compare
// both directions against the snapshot before publishing the backup.
func verifyHistory(db *sql.DB, id string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("CREATE TEMP TABLE current_rows" + rowSchema); err != nil {
		return err
	}
	rows, err := tx.Query("SELECT rev,id,body FROM revisions WHERE space=? ORDER BY rev", id)
	if err != nil {
		return err
	}
	defer rows.Close()
	s := store{head: Head{Space: id}}
	for rows.Next() {
		var n int
		var tip string
		var body []byte
		if err = rows.Scan(&n, &tip, &body); err != nil {
			return err
		}
		raw, err := decodeBatch(body)
		var b Batch
		if err != nil || json.Unmarshal(raw, &b) != nil || !s.accept(b) || n != s.head.Rev+1 || b.ID != tip {
			return fmt.Errorf("invalid sync history at revision %d", n)
		}
		if err = applyChanges(tx, b, true); err != nil {
			return fmt.Errorf("replay revision %d: %w", n, err)
		}
		s.head.Rev = n
		s.head.Tip = tip
	}
	if err = rows.Err(); err != nil {
		return err
	}
	var mismatch bool
	err = tx.QueryRow(`SELECT
	 EXISTS(SELECT * FROM main.current_rows WHERE space=? EXCEPT SELECT * FROM temp.current_rows)
	 OR EXISTS(SELECT * FROM temp.current_rows EXCEPT SELECT * FROM main.current_rows WHERE space=?)`, id, id).Scan(&mismatch)
	if err != nil {
		return err
	}
	if mismatch {
		return errors.New("snapshot differs from replayed history")
	}
	return rebuildRefs(tx, id)
}

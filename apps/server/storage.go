package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	_ "modernc.org/sqlite"
)

var (
	errInvalid    = errors.New("invalid change")
	errMissing    = errors.New("missing attachment")
	errMediaLimit = errors.New("media_limit")
	errFull       = errors.New("storage budget exceeded")
)

type storage struct {
	db        *sql.DB
	remote    *cosMedia
	downloads chan struct{}
}

// One WAL database per deployment. The primary keys make space isolation explicit.
// v1 clients require every original batch (including whitespace) on reinstall or retry.
const rowSchema = `(
 space TEXT, kind TEXT, k TEXT, value BLOB NOT NULL,
 PRIMARY KEY(space,kind,k)) WITHOUT ROWID`

const schema = `
CREATE TABLE IF NOT EXISTS pending_media(space TEXT,hash TEXT,created INTEGER,PRIMARY KEY(space,hash)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS pending_expiry ON pending_media(created);
CREATE TABLE IF NOT EXISTS traffic(space TEXT PRIMARY KEY,day INTEGER,up INTEGER,down INTEGER);
CREATE TABLE IF NOT EXISTS fragments(space TEXT,id TEXT,part INTEGER,data TEXT,created INTEGER,PRIMARY KEY(space,part)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS spaces(space TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS revisions(
 space TEXT, rev INTEGER, id TEXT, body BLOB NOT NULL, cost INTEGER NOT NULL,
 PRIMARY KEY(space,rev), UNIQUE(space,id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS current_rows` + rowSchema + `;
CREATE TABLE IF NOT EXISTS media(
 space TEXT, hash TEXT, size INTEGER NOT NULL, backend TEXT NOT NULL, cost INTEGER NOT NULL,
 PRIMARY KEY(space,hash)) WITHOUT ROWID;`

// Limit buffered downloads as well as uploads on small hosts. SSE and head
// checks do not hold a slot.
func (st *storage) acquire(ctx context.Context) bool {
	select {
	case st.downloads <- struct{}{}:
		return true
	case <-ctx.Done():
		return false
	}
}
func (st *storage) releaseDownload() { <-st.downloads }

func openStorage(dir string) (*storage, error) {
	remote, err := configuredCOS()
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	path, err := filepath.Abs(filepath.Join(dir, "sync.sqlite"))
	if err != nil {
		return nil, err
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = file.Close(); err != nil {
		return nil, err
	}
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(path), RawQuery: "_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)"}
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(schema + refSchema); err != nil {
		db.Close()
		return nil, err
	}
	st := &storage{db: db, remote: remote, downloads: make(chan struct{}, 4)}
	var mismatch bool
	if err = db.QueryRow("SELECT EXISTS(SELECT 1 FROM media WHERE backend<>'' AND backend<>?)", remote.name()).Scan(&mismatch); err != nil || mismatch {
		db.Close()
		if err != nil {
			return nil, err
		}
		return nil, errors.New("existing media requires its original COS bucket")
	}
	return st, nil
}

func openStore(dir string) (*store, error) {
	st, err := openStorage(dir)
	if err != nil {
		return nil, err
	}
	s, err := st.open(dir)
	if err != nil {
		st.db.Close()
	}
	return s, err
}
func (st *storage) open(dir string) (*store, error) {
	s := &store{dir: dir, storage: st}
	if err := os.MkdirAll(filepath.Join(dir, "blobs"), 0700); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "space")
	marker := filepath.Join(dir, ".sqlite-imported")
	_, markerErr := os.Stat(marker)
	if markerErr != nil && !os.IsNotExist(markerErr) {
		return nil, markerErr
	}
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) && os.IsNotExist(markerErr) {
		if _, e := os.Stat(filepath.Join(dir, "commits")); !os.IsNotExist(e) {
			return nil, errors.New("missing legacy space")
		}
		data = []byte(randomHex(16))
		err = save(path, data)
	}
	if err != nil {
		return nil, err
	}
	if !spaceID.Match(data) {
		return nil, errors.New("invalid space")
	}
	s.head.Space = string(data)
	var exists bool
	err = st.db.QueryRow("SELECT EXISTS(SELECT 1 FROM spaces WHERE space=?)", s.head.Space).Scan(&exists)
	if err != nil {
		return nil, err
	}
	if !exists {
		if markerErr == nil {
			return nil, errors.New("missing SQLite space, restore backup")
		}
		if err = s.importLegacy(); err != nil {
			return nil, err
		}
	}
	if markerErr != nil {
		if err = save(marker, data); err != nil {
			return nil, err
		}
	}
	err = st.db.QueryRow("SELECT rev,id FROM revisions WHERE space=? ORDER BY rev DESC LIMIT 1", s.head.Space).Scan(&s.head.Rev, &s.head.Tip)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	if err = s.initRefs(); err != nil {
		return nil, err
	}
	if st.remote != nil {
		if err = s.migrateMedia(); err != nil {
			return nil, err
		}
	}
	return s, nil
}

// Import once, atomically per collection. Keep legacy files intact for backup.
func (s *store) importLegacy() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("INSERT INTO spaces VALUES(?)", s.head.Space); err != nil {
		return err
	}
	blobs, err := os.ReadDir(filepath.Join(s.dir, "blobs"))
	if err != nil {
		return err
	}
	for _, e := range blobs {
		if strings.HasPrefix(e.Name(), ".") {
			continue
		}
		if !hashPattern.MatchString(e.Name()) || !e.Type().IsRegular() {
			return errors.New("invalid legacy media")
		}
		raw, err := os.ReadFile(filepath.Join(s.dir, "blobs", e.Name()))
		if err != nil {
			return err
		}
		if !matches(raw, e.Name()) {
			return errors.New("corrupt legacy media")
		}
		if _, err = tx.Exec("INSERT INTO media VALUES(?,?,?,'',?)", s.head.Space, e.Name(), len(raw), mediaCost(len(raw), false)); err != nil {
			return err
		}
	}
	dir := filepath.Join(s.dir, "commits")
	entries, err := os.ReadDir(dir)
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		n := s.head.Rev + 1
		raw, err := os.ReadFile(filepath.Join(dir, strconv.Itoa(n)))
		if err != nil {
			return err
		}
		var b Batch
		if len(raw) > limit || json.Unmarshal(raw, &b) != nil || !s.accept(b) {
			return fmt.Errorf("invalid commit %d", n)
		}
		body, err := compressBatch(raw)
		if err != nil {
			return err
		}
		if err = writeBatch(tx, b, body, revisionCost(raw, body), true); err != nil {
			return fmt.Errorf("import commit %d: %w", n, err)
		}
		s.head.Rev = n
		s.head.Tip = b.ID
	}
	return tx.Commit()
}
func compressBatch(raw []byte) ([]byte, error) {
	var buf bytes.Buffer
	z := gzip.NewWriter(&buf)
	if _, err := z.Write(raw); err != nil {
		return nil, err
	}
	if err := z.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
func (s *store) revision(n int) ([]byte, error) {
	var data []byte
	if err := s.db.QueryRow("SELECT body FROM revisions WHERE space=? AND rev=?", s.head.Space, n).Scan(&data); err != nil {
		return nil, err
	}
	return decodeBatch(data)
}

func decodeBatch(data []byte) ([]byte, error) {
	z, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	defer z.Close()
	raw, err := io.ReadAll(io.LimitReader(z, limit+1))
	if len(raw) > limit {
		return nil, errInvalid
	}
	return raw, err
}

func revisionCost(raw, body []byte) int64 { return int64(len(raw) + len(body) + 256) }
func (s *store) commit(b Batch, raw []byte) error {
	body, err := compressBatch(raw)
	if err != nil {
		return err
	}
	cost := revisionCost(raw, body)
	if s.quota != nil && s.quota.history+cost > historyLimit {
		return errFull
	}
	if !s.quota.reserve(0, cost) {
		return errFull
	}
	var used, prevUsed int64
	tx, err := s.db.Begin()
	if err == nil {
		defer tx.Rollback()
		if s.partial != nil {
			_, err = tx.Exec("DELETE FROM fragments WHERE space=?", b.Space)
		}
		if err == nil && s.quota != nil {
			err = tx.QueryRow(liveBytes, b.Space, b.Space).Scan(&prevUsed)
		}
		if err == nil {
			err = writeBatch(tx, b, body, cost, false)
		}
		if err == nil && s.quota != nil {
			err = tx.QueryRow(liveBytes, b.Space, b.Space).Scan(&used)
			if err == nil && used > userLimit && used > prevUsed {
				err = errMediaLimit
			}
		}
		if err == nil {
			err = tx.Commit()
		}
	}
	if err != nil {
		s.quota.release(0, cost)
	} else if s.quota != nil {
		s.quota.disk.Lock()
		s.quota.used = used
		s.quota.disk.Unlock()
		s.quota.history += cost
		s.clearProgress()
	}
	return err
}

func writeBatch(tx *sql.Tx, b Batch, body []byte, cost int64, legacy bool) error {
	if _, err := tx.Exec("INSERT INTO revisions VALUES(?,?,?,?,?)", b.Space, b.Base+1, b.ID, body, cost); err != nil {
		return err
	}
	return applyChanges(tx, b, legacy)
}

func applyChanges(tx *sql.Tx, b Batch, replay bool) error {
	upsert, err := tx.Prepare("INSERT INTO current_rows VALUES(?,?,?,?) ON CONFLICT(space,kind,k) DO UPDATE SET value=excluded.value")
	if err != nil {
		return err
	}
	defer upsert.Close()
	for _, change := range b.Changes {
		var f []json.RawMessage
		var kind string
		if json.Unmarshal(change, &f) != nil || len(f) != 3 || json.Unmarshal(f[0], &kind) != nil || kind == "" {
			return errInvalid
		}
		key := string(f[1])
		if f[1][0] == '"' {
			var k string
			if json.Unmarshal(f[1], &k) != nil {
				return errInvalid
			}
			canonical, _ := json.Marshal(k)
			key = string(canonical)
		} else if _, err := strconv.ParseInt(key, 10, 64); err != nil {
			return errInvalid
		}
		if hasBlobs(kind) && !replay {
			if err = indexBlobs(tx, b.Space, kind, key, f[2], false); err != nil {
				return err
			}
		}
		if string(f[2]) == "null" {
			if _, err = tx.Exec("DELETE FROM current_rows WHERE space=? AND kind=? AND k=?", b.Space, kind, key); err != nil {
				return err
			}
			continue
		}
		if f[2][0] != '{' {
			return errInvalid
		}
		if _, err = upsert.Exec(b.Space, kind, key, []byte(f[2])); err != nil {
			return err
		}
	}
	return nil
}

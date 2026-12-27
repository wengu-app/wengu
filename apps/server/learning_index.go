package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/url"
	"path/filepath"
	"time"
)

// Each read connection owns a private temporary index for one library. Main
// is opened mode=ro, even while creating indexes. Neither a query nor a
// failed rebuild can write to sync.sqlite or delay a writer on its pool.
type learningIndex struct{ db *sql.DB }
type snapshot struct {
	grantID string
	scope   string
	ctx     context.Context
	tx      *sql.Tx
	rev     int
	now     time.Time
	space   string
}

func openLearningIndex(dir string) (*learningIndex, error) {
	path, err := filepath.Abs(filepath.Join(dir, "sync.sqlite"))
	if err != nil {
		return nil, err
	}
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(path), RawQuery: "mode=ro&_pragma=busy_timeout(2000)"}
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	db.SetMaxIdleConns(4)
	db.SetConnMaxIdleTime(5 * time.Minute)
	return &learningIndex{db}, nil
}

const indexSchema = `
 CREATE TEMP TABLE IF NOT EXISTS checkpoint(space TEXT, rev INTEGER, tip TEXT);
 CREATE TEMP TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY, text TEXT, tags TEXT, mtime INTEGER);
 CREATE TEMP TABLE IF NOT EXISTS cards(id INTEGER PRIMARY KEY, note INTEGER, deck INTEGER, ord INTEGER, state INTEGER, queue INTEGER);
 CREATE INDEX IF NOT EXISTS temp.by_note ON cards(note,ord);
 CREATE TEMP TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY, card INTEGER, ease INTEGER, kind INTEGER, taken INTEGER, ivl INTEGER, prev INTEGER);
 CREATE INDEX IF NOT EXISTS temp.by_card ON reviews(card,id);
`

type projection struct{ table, columns string }

var projections = map[string]projection{
	"knowledge_points": {"notes", `value->>'search_text',value->>'tags',value->>'mtime'`},
	"review_items":     {"cards", `value->>'kp_id',value->>'deck_id',value->>'ord',value->>'type',value->>'queue'`},
	"revlog":           {"reviews", `value->>'card_id',value->>'ease',value->>'kind',value->>'taken',value->>'ivl',value->>'last_ivl'`},
}

// Column names come only from projections. Cast the sync BLOB explicitly to
// avoid SQLite treating a JSON-looking binary prefix as JSONB.
func (p projection) insert() string {
	return "INSERT OR REPLACE INTO temp." + p.table + " SELECT CAST(k AS INTEGER)," + p.columns + " FROM (SELECT k,CAST(value AS TEXT) value FROM current_rows WHERE space=? AND kind=? AND k=CAST(CAST(k AS INTEGER) AS TEXT)"
}
func (s *snapshot) load() error {
	var tip string
	err := s.tx.QueryRowContext(s.ctx, `SELECT coalesce(max(rev),0),coalesce(id,'') FROM revisions WHERE space=?`, s.space).Scan(&s.rev, &tip)
	if err != nil {
		return err
	}
	if _, err = s.tx.ExecContext(s.ctx, indexSchema); err != nil {
		return err
	}
	var prev Head
	err = s.tx.QueryRowContext(s.ctx, "SELECT space,rev,tip FROM temp.checkpoint").Scan(&prev.Space, &prev.Rev, &prev.Tip)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if prev.Space == s.space && prev.Rev == s.rev && prev.Tip == tip {
		return nil
	}
	// Small updates re-index only the changed keys from this snapshot. A cold
	// connection or large import goes straight to the latest rows.
	delta := prev.Space == s.space && s.rev > prev.Rev && s.rev-prev.Rev <= 32
	if delta {
		for n := prev.Rev + 1; n <= s.rev; n++ {
			var data []byte
			var size int64
			err = s.tx.QueryRowContext(s.ctx, "SELECT cost-length(body)-256 FROM revisions WHERE space=? AND rev=?", s.space, n).Scan(&size)
			if err != nil {
				return err
			}
			if size > 512<<10 {
				delta = false
				break
			}
			if err = s.tx.QueryRowContext(s.ctx, "SELECT body FROM revisions WHERE space=? AND rev=?", s.space, n).Scan(&data); err != nil {
				return err
			}
			raw, e := decodeBatch(data)
			if e != nil {
				return e
			}
			var b Batch
			if json.Unmarshal(raw, &b) != nil || b.Space != s.space || b.Parent != prev.Tip || b.Base != n-1 || len(b.Changes) > 500 {
				delta = false
				break
			}
			prev.Tip = b.ID
			for _, change := range b.Changes {
				var cols []json.RawMessage
				var kind string
				var key int64
				if json.Unmarshal(change, &cols) != nil || len(cols) != 3 || json.Unmarshal(cols[0], &kind) != nil {
					return errInvalid
				}
				p, ok := projections[kind]
				if !ok || json.Unmarshal(cols[1], &key) != nil {
					continue
				}
				if string(cols[2]) == "null" {
					_, err = s.tx.ExecContext(s.ctx, "DELETE FROM temp."+p.table+" WHERE id=?", key)
				} else {
					_, err = s.tx.ExecContext(s.ctx, p.insert()+" AND k=CAST(? AS TEXT))", s.space, kind, key)
				}
				if err != nil {
					return err
				}
			}
		}
		delta = delta && prev.Tip == tip
	}
	if !delta {
		for kind, p := range projections {
			if _, err = s.tx.ExecContext(s.ctx, "DELETE FROM temp."+p.table); err != nil {
				return err
			}
			if _, err = s.tx.ExecContext(s.ctx, p.insert()+")", s.space, kind); err != nil {
				return err
			}
		}
	}
	if _, err = s.tx.ExecContext(s.ctx, "DELETE FROM temp.checkpoint"); err != nil {
		return err
	}
	_, err = s.tx.ExecContext(s.ctx, "INSERT INTO temp.checkpoint VALUES(?,?,?)", s.space, s.rev, tip)
	return err
}
func (idx *learningIndex) read(ctx context.Context, g grant, run func(*snapshot) (object, error)) (object, error) {
	tx, err := idx.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	s := &snapshot{ctx: ctx, tx: tx, space: g.space, grantID: g.id, scope: g.scope, now: time.Now().UTC()}
	if err = s.load(); err != nil {
		return nil, err
	}
	result, err := run(s)
	if err != nil {
		return nil, err
	}
	result["asOf"] = s.now.Format(time.RFC3339Nano)
	result["sourceRevision"] = s.rev
	return result, tx.Commit()
}

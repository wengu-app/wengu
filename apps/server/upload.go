package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"time"
)

const (
	blobLimit     = 32 << 20
	historyLimit  = 200_000_000
	dailyUpload   = 500_000_000
	dailyDownload = 1_000_000_000
)

// Reserve known lengths before buffering. A disconnected sender cannot
// bypass the daily budget by dropping a request just before completion.
func (s *store) readUpload(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	max := int64(limit)
	if s.quota != nil {
		max = 8 << 20
		if r.Method == "PUT" {
			max = blobLimit
		}
	}
	if r.ContentLength > max {
		w.WriteHeader(413)
		return nil, false
	}
	if r.ContentLength >= 0 && !s.charge(w, r.ContentLength, 0) {
		return nil, false
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, max))
	if r.ContentLength < 0 && !s.charge(w, int64(len(raw)), 0) {
		return nil, false
	}
	if err != nil {
		w.WriteHeader(413)
		return nil, false
	}
	return raw, true
}

// Count retransmissions independently of storage.
// One durable counter pair per account, resetting at UTC midnight.
func (s *store) charge(w http.ResponseWriter, up, down int64) bool {
	if s.quota == nil {
		return true
	}
	result, err := s.db.Exec(`INSERT INTO traffic VALUES(?,?,?,?)
 ON CONFLICT(space) DO UPDATE SET day=excluded.day,
 up=excluded.up+iif(day=excluded.day,up,0), down=excluded.down+iif(day=excluded.day,down,0)
 WHERE excluded.up+iif(day=excluded.day,up,0)<=? AND excluded.down+iif(day=excluded.day,down,0)<=?`,
		s.head.Space, time.Now().Unix()/86400, up, down, dailyUpload, dailyDownload)
	if err != nil {
		w.WriteHeader(500)
		return false
	}
	n, err := result.RowsAffected()
	if err != nil {
		w.WriteHeader(500)
		return false
	}
	if n == 0 {
		w.Header().Set("Retry-After", strconv.FormatInt(86400-time.Now().Unix()%86400, 10))
		w.WriteHeader(429)
		return false
	}
	return true
}

type progress struct {
	ID   string `json:"id"`
	Next int    `json:"next"`
}
type fragment struct {
	ID     string
	Space  string
	Base   int
	Parent string
	Part   int
	More   bool
	Data   string
}

// Only one incomplete batch per space. The cursor and bytes survive restarts.
// No revision, current row or SSE notification is published until the final POST.
func (s *store) stage(w http.ResponseWriter, p fragment) []byte {
	if s.quota == nil || !uuidPattern.MatchString(p.ID) || p.Part < 0 || p.Part >= 128 || len(p.Data) == 0 || len(p.Data) > 6<<20 || (p.More && len(p.Data) < 1<<20) {
		w.WriteHeader(400)
		return nil
	}
	if p.Space != s.head.Space || p.Base != s.head.Rev || p.Parent != s.head.Tip {
		w.WriteHeader(409)
		return nil
	}
	if p.Part == 0 {
		if !p.More {
			w.WriteHeader(400)
			return nil
		}
		if err := s.discard(); err != nil {
			w.WriteHeader(500)
			return nil
		}
	} else if s.partial == nil || s.partial.ID != p.ID || s.partial.Next != p.Part {
		w.WriteHeader(409)
		return nil
	}
	size := int64(len(p.Data))
	if s.staged+size > limit {
		w.WriteHeader(413)
		return nil
	}
	if p.More {
		if !s.quota.reserve(0, size) {
			w.WriteHeader(507)
			return nil
		}
		_, err := s.db.Exec("INSERT INTO fragments VALUES(?,?,?,?,?)", p.Space, p.ID, p.Part, p.Data, time.Now().Unix())
		if err != nil {
			s.quota.release(0, size)
			w.WriteHeader(500)
			return nil
		}
		s.staged += size
		s.partial = &progress{p.ID, p.Part + 1}
		w.WriteHeader(202)
		return nil
	}
	rows, err := s.db.Query("SELECT data FROM fragments WHERE space=? ORDER BY part", p.Space)
	if err != nil {
		w.WriteHeader(500)
		return nil
	}
	defer rows.Close()
	var raw bytes.Buffer
	raw.Grow(int(s.staged + size))
	for rows.Next() {
		var part string
		if rows.Scan(&part) != nil {
			w.WriteHeader(500)
			return nil
		}
		raw.WriteString(part)
	}
	if rows.Err() != nil || int64(raw.Len()) != s.staged {
		w.WriteHeader(500)
		return nil
	}
	raw.WriteString(p.Data)
	return raw.Bytes()
}

func (s *store) discard() error {
	if s.partial == nil {
		return nil
	}
	if _, err := s.db.Exec("DELETE FROM fragments WHERE space=?", s.head.Space); err != nil {
		return err
	}
	s.clearProgress()
	return nil
}
func (s *store) clearProgress() {
	s.quota.release(0, s.staged)
	s.partial = nil
	s.staged = 0
}

func (s *store) receive(w http.ResponseWriter, raw []byte) ([]byte, Batch, bool) {
	var b Batch
	if json.Unmarshal(raw, &b) != nil {
		w.WriteHeader(400)
		return nil, b, false
	}
	if b.V == 2 {
		var p fragment
		if json.Unmarshal(raw, &p) != nil {
			w.WriteHeader(400)
			return nil, b, false
		}
		raw = s.stage(w, p)
		if raw == nil {
			return nil, b, false
		}
		b = Batch{}
		if json.Unmarshal(raw, &b) != nil || b.ID != p.ID || b.Space != p.Space || b.Base != p.Base || b.Parent != p.Parent || b.V != 1 || len(b.Changes) == 0 {
			if err := s.discard(); err != nil {
				w.WriteHeader(500)
				return nil, b, false
			}
			w.WriteHeader(400)
			return nil, b, false
		}
	}
	if b.V != 1 || !uuidPattern.MatchString(b.ID) || len(b.Changes) == 0 {
		w.WriteHeader(400)
		return nil, b, false
	}
	if s.quota != nil {
		for _, change := range b.Changes {
			if len(change) > 8<<20 {
				w.WriteHeader(413)
				return nil, b, false
			}
		}
	}
	return raw, b, true
}

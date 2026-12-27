package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// Pace long imports without consuming the global upload slots while waiting.
// A short burst is free. Reject excessive concurrency instead of queuing it.
func (u *account) pace(w http.ResponseWriter, r *http.Request) bool {
	const interval = time.Second / 60
	u.rateMu.Lock()
	now := time.Now()
	if u.next.Before(now.Add(-time.Second)) {
		u.next = now.Add(-time.Second)
	}
	delay := u.next.Sub(now)
	if delay > time.Second {
		u.rateMu.Unlock()
		w.Header().Set("Retry-After", "1")
		w.WriteHeader(429)
		return false
	}
	u.next = u.next.Add(interval)
	u.rateMu.Unlock()
	if delay <= 0 {
		return true
	}
	select {
	case <-r.Context().Done():
		return false
	case <-time.After(delay):
		return true
	}
}

// An upload and the last unlink both start a grace period. Linking cancels it.
func (s *store) recordMedia(hash string, size int, cost int64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("INSERT INTO media VALUES(?,?,?,?,?)", s.head.Space, hash, size, s.remote.name(), cost); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT OR REPLACE INTO pending_media VALUES(?,?,?)", s.head.Space, hash, time.Now().Unix()); err != nil {
		return err
	}
	return tx.Commit()
}

func maintain(expire func(time.Time) error) {
	for {
		if err := expire(time.Now()); err != nil {
			log.Printf("unfinished sync cleanup: %v", err)
		}
		time.Sleep(time.Hour)
	}
}

func (a *accounts) expire(now time.Time) error {
	return a.storage.expireStores(now, func(space string) *store {
		a.mu.Lock()
		defer a.mu.Unlock()
		if u := a.spaces[space]; u != nil {
			return u.collection
		}
		return nil
	})
}

func (s *store) expire(now time.Time) error {
	return s.storage.expireStores(now, func(space string) *store {
		if space == s.head.Space {
			return s
		}
		return nil
	})
}

func (st *storage) expireStores(now time.Time, lookup func(string) *store) error {
	cutoff := now.Add(-30 * 24 * time.Hour).Unix()
	rows, err := st.db.Query(`SELECT space,'' FROM fragments GROUP BY space HAVING max(created)<?
 UNION ALL SELECT space,hash FROM pending_media WHERE created<? LIMIT 1000`, now.Add(-24*time.Hour).Unix(), cutoff)
	if err != nil {
		return err
	}
	defer rows.Close()
	type item struct{ space, hash string }
	var items []item
	for rows.Next() {
		var it item
		if err := rows.Scan(&it.space, &it.hash); err != nil {
			return err
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	var failure error
	for _, it := range items {
		s := lookup(it.space)
		if s == nil {
			continue
		}
		if err := s.expireOne(it.hash, now); err != nil {
			failure = err
		}
	}
	return failure
}

func (s *store) expireOne(hash string, now time.Time) error {
	s.upload.Lock()
	defer s.upload.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if hash == "" {
		var expired bool
		if err := s.db.QueryRow("SELECT coalesce(max(created),0)<? FROM fragments WHERE space=?", now.Add(-24*time.Hour).Unix(), s.head.Space).Scan(&expired); err != nil {
			return err
		}
		if expired {
			return s.discard()
		}
		return nil
	}
	if !hashPattern.MatchString(hash) {
		return errInvalid
	}
	space := s.head.Space
	var cost int64
	err := s.db.QueryRow(`SELECT coalesce(cost,0)
 FROM pending_media LEFT JOIN media USING(space,hash)
 WHERE space=? AND hash=? AND created<? AND NOT EXISTS (SELECT 1 FROM blob_refs r WHERE r.space=pending_media.space AND r.hash=pending_media.hash)`, space, hash, now.Add(-30*24*time.Hour).Unix()).Scan(&cost)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	// Remove the index first so a crash cannot leave a readable reference to
	// missing content. Keep a retry marker if object deletion fails.
	if _, err = s.db.Exec("DELETE FROM media WHERE space=? AND hash=?", space, hash); err != nil {
		return err
	}
	if cost > 0 && s.quota != nil {
		s.quota.objects--
		s.quota.release(0, cost)
	}
	if s.remote == nil {
		err = os.Remove(filepath.Join(s.dir, "blobs", hash))
		if os.IsNotExist(err) {
			err = nil
		}
	} else {
		_, err = s.remote.client.Object.Delete(context.Background(), objectKey(space, hash))
	}
	if err != nil {
		return err
	}
	_, err = s.db.Exec("DELETE FROM pending_media WHERE space=? AND hash=?", space, hash)
	return err
}

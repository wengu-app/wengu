package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestArtifactTransactions(t *testing.T) {
	dir := t.TempDir()
	a, err := openAccounts(dir, testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { a.db.Close() }()
	d := signedIn(t, a, "register", `{"email":"card@example.org","password":"example-test-123"}`)
	check := func(bytes int64) {
		var head struct {
			Capabilities, RequiredFeatures []string
			MediaBytes                     int64
			Limits                         struct{ MediaBytes, BlobBytes int64 }
		}
		r := webCall(t, a, d, "GET", "head", "", 200)
		if json.Unmarshal(r.Body.Bytes(), &head) != nil || head.MediaBytes != bytes || head.Limits.MediaBytes != userLimit || head.Limits.BlobBytes != blobLimit || len(head.Capabilities) < 2 || len(head.RequiredFeatures) != 1 || head.RequiredFeatures[0] != "visual-artifacts-v2" {
			t.Fatal(r.Body.String())
		}
	}
	commit := func(status int, changes ...any) {
		h := a.spaces[d.space].collection.head
		data, _ := json.Marshal(map[string]any{"v": 1, "space": d.space, "id": fmt.Sprintf("00000000-0000-4000-8000-%012d", h.Rev+1), "base": h.Rev, "parent": h.Tip, "changes": changes})
		webCall(t, a, d, "POST", "commits", string(data), status)
	}
	put := func(value string) string {
		hash := digest(value)
		webCall(t, a, d, "PUT", "blobs/"+hash, value, 204)
		return hash
	}
	entry := put("html")
	asset := digest("model")
	poster := digest("jpg")
	row := map[string]any{"id": "v1", "entry_hash": entry, "entry_bytes": 4, "assets": fmt.Sprintf(`{"a":{"hash":"%s","size":5}}`, asset), "capabilities": "{}", "libraries": "[]", "created_at": 1}
	bundle := []any{"visual_bundles", "v1", row}
	link := []any{"visual_links", "a:0", map[string]any{"poster_front_hash": poster, "poster_front_bytes": 3, "poster_back_hash": asset, "poster_back_bytes": 5}}
	alias := []any{"media", "m", map[string]any{"hash": asset, "size": 5}}
	check(0)
	commit(422, bundle)
	put("model")
	commit(422, bundle, link)
	check(0)
	put("jpg")
	row["entry_bytes"] = 3
	commit(400, bundle)
	row["entry_bytes"] = 4
	commit(201, bundle, link, alias)
	check(12)
	row["created_at"] = 2
	row["assets"] = fmt.Sprintf(`{"a": {"size":5, "hash":"%s"}}`, asset)
	commit(201, bundle)
	row["libraries"] = `["three"]`
	commit(400, []any{"visual_links", "a:0", nil}, bundle)
	check(12)
	if err = a.db.Close(); err != nil {
		t.Fatal(err)
	}
	a, err = openAccounts(dir, testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	check(12)
	expire := func(days int) {
		if err := a.expire(time.Now().Add(time.Duration(days) * 24 * time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	expire(40)
	for _, h := range []string{entry, asset, poster} {
		webCall(t, a, d, "HEAD", "blobs/"+h, "", 200)
	}
	commit(201, []any{"visual_bundles", "v1", nil}, []any{"visual_links", "a:0", nil})
	check(5)
	commit(400, bundle)
	expire(29)
	webCall(t, a, d, "HEAD", "blobs/"+entry, "", 200)
	commit(201, link)
	expire(31)
	webCall(t, a, d, "HEAD", "blobs/"+entry, "", 404)
	webCall(t, a, d, "HEAD", "blobs/"+poster, "", 200)
	check(8)
	if err := verifyHistory(a.db, d.space); err != nil {
		t.Fatal(err)
	}
}
func TestBlobBatchLimitAndIsolation(t *testing.T) {
	a, err := openAccounts(t.TempDir(), testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	defer a.db.Close()
	d := signedIn(t, a, "register", `{"email":"batch@example.org","password":"example-test-123"}`)
	other := signedIn(t, a, "register", `{"email":"other@example.org","password":"example-test-123"}`)
	var hashes []string
	for _, data := range []string{"small", strings.Repeat("x", 2<<20), strings.Repeat("y", 2<<20)} {
		hash := digest(data)
		hashes = append(hashes, hash)
		webCall(t, a, d, "PUT", "blobs/"+hash, data, 204)
	}
	raw, _ := json.Marshal(append(hashes, hashes[0]))
	get := func(user device) map[string][]byte {
		r := webCall(t, a, user, "POST", "blobs/batch", string(raw), 200)
		var blobs map[string][]byte
		if r.Body.Len() > batchBytes || json.Unmarshal(r.Body.Bytes(), &blobs) != nil {
			t.Fatal("invalid batch")
		}
		for h, b := range blobs {
			if !matches(b, h) {
				t.Fatal(h)
			}
		}
		return blobs
	}
	if data := get(d); len(data) != 2 || string(data[hashes[0]]) != "small" || len(get(other)) != 0 {
		t.Fatal("unexpected batch contents")
	}
	webCall(t, a, d, "POST", "blobs/batch", `["bad"]`, 400)
}

func TestLiveQuotaReplacement(t *testing.T) {
	a, err := openAccounts(t.TempDir(), testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	defer a.db.Close()
	d := signedIn(t, a, "register", `{"email":"quota@example.org","password":"example-test-123"}`)
	// Seed the storage index directly to avoid allocating a 100 MB fixture.
	var initial []any
	for i := 0; i < 5; i++ {
		hash := digest(fmt.Sprint(i))
		if _, err = a.db.Exec("INSERT INTO media VALUES(?,?,?,'',?)", d.space, hash, 25_000_000, 256); err != nil {
			t.Fatal(err)
		}
		initial = append(initial, []any{"media", fmt.Sprint(i), map[string]any{"hash": hash, "size": 25_000_000}})
	}
	post := func(status int, changes []any) {
		h := a.spaces[d.space].collection.head
		raw, _ := json.Marshal(map[string]any{"v": 1, "space": d.space, "id": fmt.Sprintf("00000000-0000-4000-8000-%012d", h.Rev+1), "base": h.Rev, "parent": h.Tip, "changes": changes})
		webCall(t, a, d, "POST", "commits", string(raw), status)
	}
	post(201, initial[:4])
	post(507, initial[4:])
	post(201, []any{initial[4], []any{"media", "0", nil}})
	s := a.spaces[d.space].collection
	if s.quota.used != userLimit || s.head.Rev != 2 {
		t.Fatal("invalid live quota or revision")
	}
	// Simulate an existing account above a reduced limit.
	if _, err = a.db.Exec("UPDATE media SET size=size+1 WHERE space=?", d.space); err != nil {
		t.Fatal(err)
	}
	s.quota.used = userLimit + 4
	post(201, []any{[]any{"revlog", 1, map[string]any{"id": 1, "ease": 3}}})
	post(201, []any{[]any{"media", "1", nil}})
	if s.quota.used >= userLimit {
		t.Fatal("delete did not free quota")
	}
}

func TestPendingLimitAndBatchPrecharge(t *testing.T) {
	a, err := openAccounts(t.TempDir(), testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	defer a.db.Close()
	d := signedIn(t, a, "register", `{"email":"pending@example.org","password":"example-test-123"}`)
	h := digest("x")
	webCall(t, a, d, "PUT", "blobs/"+h, "x", 204)
	exec := func(query string, args ...any) {
		if _, err := a.db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("UPDATE media SET size=? WHERE space=?", 2*userLimit, d.space)
	webCall(t, a, d, "PUT", "blobs/"+h, "x", 204)
	webCall(t, a, d, "PUT", "blobs/"+digest("y"), "y", 507)
	webCall(t, a, d, "HEAD", "blobs/"+digest("y"), "", 404)
	exec("UPDATE media SET size=1 WHERE space=?", d.space)
	raw := fmt.Sprintf(`["%s","%s"]`, h, h)
	r := webCall(t, a, d, "POST", "blobs/batch", raw, 200)
	var down int
	if err := a.db.QueryRow("SELECT down FROM traffic WHERE space=?", d.space).Scan(&down); err != nil || down != r.Body.Len() {
		t.Fatal(err, down, r.Body.Len())
	}
	// Unreadable file would produce 502 if any read preceded the charge.
	exec("UPDATE media SET size=2 WHERE space=?", d.space)
	exec("UPDATE traffic SET down=? WHERE space=?", dailyDownload, d.space)
	webCall(t, a, d, "POST", "blobs/batch", raw, 429)
}

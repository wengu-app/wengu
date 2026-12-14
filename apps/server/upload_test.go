package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestResumeImport(t *testing.T) {
	dir := t.TempDir()
	open := func() *accounts {
		a, err := openAccounts(dir, testOrigin, "")
		if err != nil {
			t.Fatal(err)
		}
		return a
	}
	a := open()
	d := signedIn(t, a, "register", `{"email":"a@example.org","password":"example-test-123"}`)
	const id = "00000000-0000-4000-8000-000000000001"
	body := fmt.Sprintf(`{"v":1,"space":"%s","base":0,"parent":"","id":"%s","changes":[["tags","last",null]]}`, d.space, id)
	// Large, valid JSON without expensive fixture generation.
	body = strings.Repeat(" ", 8<<20) + body
	webCall(t, a, d, "POST", "commits", body, 413)
	part := func(i int, data string, more bool, status int) {
		raw, err := json.Marshal(map[string]any{"v": 2, "id": id, "space": d.space, "part": i, "more": more, "data": data})
		if err != nil {
			t.Fatal(err)
		}
		webCall(t, a, d, "POST", "commits", string(raw), status)
	}
	part(1, "bad", false, 409)
	for i := 0; i < 4; i++ {
		part(i, body[i*(2<<20):(i+1)*(2<<20)], true, 202)
		webCall(t, a, d, "GET", "commits/1", "", 404)
	}
	used := a.disk.used
	a.db.Close()
	a = open()
	defer a.db.Close()
	var head struct {
		Head
		Upload *progress
	}
	if err := json.Unmarshal(webCall(t, a, d, "GET", "head", "", 200).Body.Bytes(), &head); err != nil || head.Rev != 0 || head.Upload == nil || head.Upload.Next != 4 || head.Upload.ID != id || a.disk.used != used {
		t.Fatal("partial batch not restored")
	}
	part(3, "bad", false, 409)
	part(4, body[8<<20:], false, 201)
	if got := webCall(t, a, d, "GET", "commits/1", "", 200).Body.String(); got != body {
		t.Fatal("batch bytes changed")
	}
	part(4, body[8<<20:], false, 409)
	var staged, cost int64
	if err := a.db.QueryRow("SELECT (SELECT count(*) FROM fragments),sum(cost) FROM revisions").Scan(&staged, &cost); err != nil || staged != 0 || cost != a.disk.used {
		t.Fatal("leaked staging budget")
	}
}

func TestTrafficBudget(t *testing.T) {
	dir := t.TempDir()
	a, err := openAccounts(dir, testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	d := signedIn(t, a, "register", `{"email":"a@example.org","password":"example-test-123"}`)
	path := "blobs/" + digest("a")
	webCall(t, a, d, "PUT", path, "a", 204)
	if _, err = a.db.Exec("UPDATE traffic SET up=?,down=?", dailyUpload-1, dailyDownload-1); err != nil {
		t.Fatal(err)
	}
	webCall(t, a, d, "PUT", path, "a", 204)
	webCall(t, a, d, "GET", path, "", 200)
	a.db.Close()
	a, err = openAccounts(dir, testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	defer a.db.Close()
	webCall(t, a, d, "PUT", path, "a", 429)
	webCall(t, a, d, "GET", path, "", 429)
	webCall(t, a, d, "HEAD", path, "", 200)
	webCall(t, a, d, "GET", "head", "", 200)
	if _, err = a.db.Exec("UPDATE traffic SET day=?", time.Now().Unix()/86400-1); err != nil {
		t.Fatal(err)
	}
	webCall(t, a, d, "GET", path, "", 200)
	webCall(t, a, d, "PUT", path, "a", 204)
}

func TestHistoryBudget(t *testing.T) {
	s, err := openStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	s.quota = &quota{disk: &budget{}, history: historyLimit - 1}
	b := Batch{V: 1, Space: s.head.Space, ID: "00000000-0000-4000-8000-000000000001", Changes: []json.RawMessage{json.RawMessage(`["tags","one",null]`)}}
	raw, _ := json.Marshal(b)
	if err = s.commit(b, raw); err != errFull || s.quota.disk.used != 0 {
		t.Fatal("history budget not enforced")
	}
}

func TestOrphanExpiryKeepsHistoricalAttachments(t *testing.T) {
	a, err := openAccounts(t.TempDir(), testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	defer a.db.Close()
	d := signedIn(t, a, "register", `{"email":"a@example.org","password":"example-test-123"}`)
	keep, drop := digest("keep"), digest("drop")
	webCall(t, a, d, "PUT", "blobs/"+keep, "keep", 204)
	webCall(t, a, d, "PUT", "blobs/"+drop, "drop", 204)
	batch := fmt.Sprintf(`{"v":1,"space":"%s","id":"00000000-0000-4000-8000-000000000001","base":0,"parent":"","changes":[["media","x",{"hash":"%s"}]]}`, d.space, keep)
	webCall(t, a, d, "POST", "commits", batch, 201)
	deleted := fmt.Sprintf(`{"v":1,"space":"%s","id":"00000000-0000-4000-8000-000000000002","base":1,"parent":"00000000-0000-4000-8000-000000000001","changes":[["media","x",null]]}`, d.space)
	webCall(t, a, d, "POST", "commits", deleted, 201)
	if err = a.expire(time.Now()); err != nil {
		t.Fatal(err)
	}
	webCall(t, a, d, "HEAD", "blobs/"+drop, "", 200)
	if err = a.expire(time.Now().Add(31 * 24 * time.Hour)); err != nil {
		t.Fatal(err)
	}
	webCall(t, a, d, "HEAD", "blobs/"+drop, "", 404)
	webCall(t, a, d, "GET", "blobs/"+keep, "", 200)
	if a.spaces[d.space].collection.quota.used != 4 {
		t.Fatal("orphan still counted")
	}
	if err = verifyHistory(a.db, d.space); err != nil {
		t.Fatal(err)
	}
}

func TestExpiredUploadAndAccountBoundaries(t *testing.T) {
	a, err := openAccounts(t.TempDir(), testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	defer a.db.Close()
	d := signedIn(t, a, "register", `{"email":"a@example.org","password":"example-test-123"}`)
	u := a.spaces[d.space]
	s := u.collection
	body := fmt.Sprintf(`{"v":2,"space":"%s","id":"00000000-0000-4000-8000-000000000001","base":0,"parent":"","part":0,"more":true,"data":"%s"}`, d.space, strings.Repeat("a", 1<<20))
	webCall(t, a, d, "POST", "commits", body, 202)
	if err = a.expire(time.Now().Add(25 * time.Hour)); err != nil {
		t.Fatal(err)
	}
	if s.partial != nil || a.disk.used != 0 {
		t.Fatal("expired partial upload still occupies space")
	}
	s.quota.used = userLimit - 1
	path := "blobs/" + digest("a")
	webCall(t, a, d, "PUT", path, "a", 204)
	webCall(t, a, d, "PUT", path, "a", 204)
	rejected := webCall(t, a, d, "PUT", "blobs/"+digest("b"), "b", 507)
	if rejected.Body.String() != "media_limit\n" || s.quota.used != userLimit {
		t.Fatal("incorrect over-limit response")
	}
	u.next = time.Now().Add(2 * time.Second)
	webCall(t, a, d, "GET", "head", "", 429)
}

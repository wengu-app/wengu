package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"
)

func TestStore(t *testing.T) {
	dir := t.TempDir()
	s, err := openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	token := "private-test"
	h := s.handler(token)
	check := func(method, path, body, secret string, status int) string {
		t.Helper()
		r := httptest.NewRequest(method, "/api/v1/"+path, bytes.NewBufferString(body))
		r.Header.Set("Authorization", "Bearer "+secret)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s: %d expected %d", method, path, w.Code, status)
		}
		return w.Body.String()
	}
	check("GET", "head", "", "", 401)
	check("POST", "commits", "{}", "wrong", 401)
	check("GET", "blobs/invalid", "", token, 400)
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte("media")))
	blob := "blobs/" + hash
	change := json.RawMessage(fmt.Sprintf(`["media","logo.png",{"hash":"%s","size":5}]`, hash))
	b := Batch{V: 1, Space: s.head.Space, ID: "12345678-1234-1234-1234-123456789012", Changes: []json.RawMessage{change}}
	raw, _ := json.Marshal(b)
	check("POST", "commits", string(raw), token, 422)
	check("PUT", blob, "bad", token, 422)
	check("PUT", blob, "media", token, 204)
	check("POST", "commits", string(raw), token, 201)
	check("POST", "commits", string(raw), token, 200)
	b.ID = "12345678-1234-1234-1234-123456789013"
	conflict, _ := json.Marshal(b)
	check("POST", "commits", string(conflict), token, 409)
	s, err = openStore(dir)
	if err != nil || s.head.Rev != 1 {
		t.Fatal(err)
	}
	h = s.handler(token)
	if check("GET", "commits/1", "", token, 200) != string(raw) || check("GET", blob, "", token, 200) != "media" {
		t.Fatal("restart lost data")
	}
	check("GET", "commits/1", "", "", 401)
	check("GET", blob, "", "", 401)
}

// Two offline clients can submit the same base at the same time. Only the
// accepted batch can become the next parent, including after a process restart.
func TestConcurrentCommit(t *testing.T) {
	dir := t.TempDir()
	s, err := openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	h := s.handler("test")
	space := s.head.Space
	results := make(chan int, 10)
	start := make(chan struct{})
	for i := 0; i < cap(results); i++ {
		go func(i int) {
			body := fmt.Sprintf(`{"v":1,"space":"%s","id":"00000000-0000-4000-8000-%012d","base":0,"parent":"","changes":[["tags","example",null]]}`, space, i)
			req := httptest.NewRequest("POST", "/api/v1/commits", bytes.NewBufferString(body))
			req.Header.Set("Authorization", "Bearer test")
			w := httptest.NewRecorder()
			<-start
			h.ServeHTTP(w, req)
			results <- w.Code
		}(i)
	}
	close(start)
	status := map[int]int{}
	for i := 0; i < cap(results); i++ {
		status[<-results]++
	}
	if status[201] != 1 || status[409] != cap(results)-1 {
		t.Fatal(status)
	}
	reopened, err := openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	if reopened.head != s.head || reopened.head.Rev != 1 {
		t.Fatal("new head not durable")
	}
}

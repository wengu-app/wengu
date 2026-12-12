package main

import (
	"bufio"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestEventStream(t *testing.T) {
	a, err := openAccounts(t.TempDir(), testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	me := signedIn(t, a, "register", `{"email":"one@example.invalid","password":"test-password-1"}`)
	other := signedIn(t, a, "register", `{"email":"two@example.invalid","password":"test-password-2"}`)
	second := signedIn(t, a, "login", `{"email":"one@example.invalid","password":"test-password-1"}`)
	webCall(t, a, device{}, "GET", "events", "", 401)
	webCall(t, a, device{me.space, other.cookie}, "GET", "events", "", 401)
	srv := httptest.NewServer(serveApp(a))
	defer srv.Close()
	watch := func(who device) *bufio.Reader {
		req, _ := http.NewRequest("GET", srv.URL+eventsPath, nil)
		req.Header.Set("X-Wengu-Space", who.space)
		req.AddCookie(who.cookie)
		res, err := (&http.Client{Timeout: 4 * time.Second}).Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != 200 || res.Header.Get("Content-Type") != "text/event-stream" {
			t.Fatal(res.Status)
		}
		return bufio.NewReader(res.Body)
	}
	read := func(r *bufio.Reader, want int) {
		t.Helper()
		line, err := r.ReadString('\n')
		if err != nil || line != fmt.Sprintf("data: %d\n", want) {
			t.Fatalf("event %q %v", line, err)
		}
		blank, err := r.ReadString('\n')
		if err != nil || blank != "\n" {
			t.Fatal("missing SSE boundary")
		}
	}
	stream := watch(me)
	read(stream, 0)
	commit := func(d device, n int, status int) {
		parent := ""
		if n > 1 {
			parent = fmt.Sprintf("00000000-0000-4000-8000-%012d", n-1)
		}
		body := fmt.Sprintf(`{"v":1,"space":"%s","id":"00000000-0000-4000-8000-%012d","base":%d,"parent":"%s","changes":[["tags","example",null]]}`, d.space, n, n-1, parent)
		webCall(t, a, d, "POST", "commits", body, status)
	}
	commit(other, 1, 201)
	commit(second, 1, 201)
	read(stream, 1)
	commit(second, 1, 200)
	commit(second, 2, 201)
	read(stream, 2)
	webCall(t, a, me, "POST", "auth/logout", "{}", 204)
	commit(second, 3, 201)
	if _, err := stream.ReadByte(); err != io.EOF {
		t.Fatalf("revoked stream %v", err)
	}
	// Each new connection starts from the current durable revision.
	reconnected := watch(second)
	read(reconnected, 3)
	webCall(t, a, second, "POST", "auth/logout", "{}", 204)
	third := signedIn(t, a, "login", `{"email":"one@example.invalid","password":"test-password-1"}`)
	commit(third, 4, 201)
	if _, err := reconnected.ReadByte(); err != io.EOF {
		t.Fatalf("revoked stream %v", err)
	}
}

package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const testOrigin = "https://accounts.example"

type device struct {
	space  string
	cookie *http.Cookie
}

func webCall(t *testing.T, h http.Handler, d device, method, path, body string, status int) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, testOrigin+"/api/v1/"+path, strings.NewReader(body))
	req.Header.Set("Origin", testOrigin)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Wengu-Space", d.space)
	if d.cookie != nil {
		req.AddCookie(d.cookie)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != status {
		t.Fatalf("%s %s got %d want %d", method, path, w.Code, status)
	}
	return w
}
func signedIn(t *testing.T, h http.Handler, action, body string) device {
	t.Helper()
	r := webCall(t, h, device{}, "POST", "auth/"+action, body, 200)
	var p profile
	if json.Unmarshal(r.Body.Bytes(), &p) != nil || !spaceID.MatchString(p.Space) || p.Email == "" || bytes.Contains(r.Body.Bytes(), []byte(`"name":`)) {
		t.Fatal("missing identity")
	}
	cookies := r.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || !cookies[0].Secure || cookies[0].SameSite != http.SameSiteStrictMode || cookies[0].Domain != "" {
		t.Fatal("insecure cookie")
	}
	return device{p.Space, cookies[0]}
}
func TestAccounts(t *testing.T) {
	dir := t.TempDir()
	open := func() *accounts {
		a, err := openAccounts(dir, testOrigin, "")
		if err != nil {
			t.Fatal(err)
		}
		return a
	}
	a := open()
	anon := device{}
	webCall(t, a, anon, "GET", "head", "", 401)
	webCall(t, a, anon, "POST", "auth/register", `{"password":"1234567890"}`, 400)
	webCall(t, a, anon, "POST", "auth/register", `{"email":"a@a.example","password":"short"}`, 400)
	webCall(t, a, anon, "POST", "auth/register", `{"email":"invalid","password":"1234567890"}`, 400)
	first := signedIn(t, a, "register", `{"email":"A@A.example","password":"test-password-123"}`)
	second := signedIn(t, a, "register", `{"email":"b@a.example","password":"another-long-password"}`)
	webCall(t, a, anon, "POST", "auth/login", `{"email":"Ada","password":"test-password-123"}`, 400)
	webCall(t, a, anon, "POST", "auth/register", `{"email":"a@a.example","password":"test-password-123"}`, 409)
	webCall(t, a, anon, "POST", "auth/login", `{"email":"a@a.example","password":"incorrect-password"}`, 401)
	u := a.spaces[first.space]
	raw, err := os.ReadFile(filepath.Join(u.dir, "account.json"))
	if err != nil || bytes.Contains(raw, []byte("test-password-123")) || bytes.Contains(raw, []byte(strings.Split(first.cookie.Value, ".")[1])) {
		t.Fatal("account file missing or contains secret")
	}
	if first.space == second.space {
		t.Fatal("shared space")
	}
	webCall(t, a, device{first.space, second.cookie}, "GET", "head", "", 401)
	hash := digest("attachment")
	webCall(t, a, first, "PUT", "blobs/"+hash, "attachment", 204)
	for _, check := range []struct {
		user device
		want int64
	}{{first, int64(len("attachment"))}, {second, 0}} {
		var head struct {
			MediaBytes *int64 `json:"mediaBytes"`
		}
		response := webCall(t, a, check.user, "GET", "head", "", 200)
		if json.Unmarshal(response.Body.Bytes(), &head) != nil || head.MediaBytes == nil || *head.MediaBytes != check.want {
			t.Fatal("incorrect attachment usage for account")
		}
	}
	webCall(t, a, second, "GET", "blobs/"+hash, "", 404)
	webCall(t, a, second, "HEAD", "blobs/"+hash, "", 404)
	b := fmt.Sprintf(`{"v":1,"space":"%s","id":"00000000-0000-4000-8000-000000000001","base":0,"parent":"","changes":[["tags","example",null]]}`, first.space)
	webCall(t, a, first, "POST", "commits", b, 201)
	webCall(t, a, second, "POST", "commits", b, 409)
	webCall(t, a, second, "GET", "commits/1", "", 404)
	usage := a.disk.used
	a = open()
	if a.disk.used != usage || usage == 0 {
		t.Fatal("quota not recovered")
	}
	laptop := signedIn(t, a, "login", `{"email":"A@A.EXAMPLE","password":"test-password-123"}`)
	if laptop.space != first.space {
		t.Fatal("different space")
	}
	if webCall(t, a, laptop, "GET", "commits/1", "", 200).Body.String() != b {
		t.Fatal("commit lost")
	}
	webCall(t, a, first, "POST", "auth/logout", "{}", 204)
	a = open()
	webCall(t, a, first, "GET", "head", "", 401)
	webCall(t, a, laptop, "GET", "head", "", 200)
	signedIn(t, a, "login", `{"email":"a@A.example","password":"test-password-123"}`)
	a.spaces[second.space].Sessions[0].Expires = time.Now().Add(-time.Hour)
	webCall(t, a, second, "GET", "head", "", 401)
	a.disk.used = diskBudget
	webCall(t, a, laptop, "PUT", "blobs/"+hash, "attachment", 204)
	webCall(t, a, laptop, "PUT", "blobs/"+digest("new"), "new", 507)
}
func TestAccountBoundary(t *testing.T) {
	relay := strings.Repeat("x", 32)
	a, err := openAccounts(t.TempDir(), testOrigin, relay)
	if err != nil {
		t.Fatal(err)
	}
	webCall(t, a, device{}, "GET", "head", "", 403)
	for _, origin := range []string{"", "https://other.example"} {
		req := httptest.NewRequest("POST", testOrigin+"/api/v1/auth/register", nil)
		req.Header.Set("Origin", origin)
		req.Header.Set("X-Wengu-Relay", relay)
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		a.ServeHTTP(w, req)
		if w.Code != 403 {
			t.Fatal("foreign origin")
		}
	}
	a.attempts["ip:192.0.2.1"] = bucket{count: 30, until: time.Now().Add(time.Minute)}
	a.relay = ""
	webCall(t, a, device{}, "POST", "auth/login", `{"email":"someone@example.invalid","password":"long-password"}`, 429)
}

func TestAccountQuota(t *testing.T) {
	disk := &budget{}
	first, second := quota{disk: disk}, quota{disk: disk}
	if !first.reserve(userLimit, 256) || first.used != userLimit || first.reserve(1, 256) {
		t.Fatal("wrong attachment allowance")
	}
	if !first.reserve(0, 1024) || !second.reserve(1, 256) || disk.used != 1536 {
		t.Fatal("history and other accounts must remain writable")
	}
}

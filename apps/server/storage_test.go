package main

import (
	"bytes"
	"errors"
	"fmt"
	"hash/crc64"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"testing"

	cos "github.com/tencentyun/cos-go-sdk-v5"
)

// Never connect test accounts to the operator's bucket.
func TestMain(m *testing.M) {
	for _, key := range []string{"BUCKET", "REGION", "SECRET_ID", "SECRET_KEY"} {
		os.Unsetenv("WENGU_COS_" + key)
	}
	os.Exit(m.Run())
}

func TestStorageMigration(t *testing.T) {
	dir := t.TempDir()
	space := randomHex(16)
	write := func(name, value string) {
		p := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
			t.Fatal(err)
		}
		if err := save(p, []byte(value)); err != nil {
			t.Fatal(err)
		}
	}
	write("space", space)
	hash := digest("audio")
	write("blobs/"+hash, "audio")
	first := fmt.Sprintf(`{ "v":1,"space":"%s","id":"00000000-0000-4000-8000-000000000001","base":0,"parent":"","changes":[["media","a.wav",{"hash":"%s"}],["tags","test",{"name":"test"}]]}`, space, hash)
	write("commits/1", first)
	write("commits/2", "broken")
	if _, err := openStore(dir); err == nil {
		t.Fatal("accepted malformed history")
	}
	second := fmt.Sprintf(`{"v":1,"space":"%s","id":"00000000-0000-4000-8000-000000000002","base":1,"parent":"00000000-0000-4000-8000-000000000001","changes":[["tags","test",null]]}`, space)
	write("commits/2", second)
	s, err := openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.db.Close(); err != nil {
		t.Fatal(err)
	}
	write("commits/2", "should never import twice")
	s, err = openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	var n int
	if err = s.db.QueryRow("SELECT count(*) FROM current_rows").Scan(&n); err != nil || n != 1 || s.head.Rev != 2 {
		t.Fatal(err, n, s.head)
	}
	for i, want := range []string{first, second} {
		got, err := s.revision(i + 1)
		if err != nil || string(got) != want {
			t.Fatal("raw replay changed", i, err)
		}
	}
	raw := fmt.Sprintf(`{"v":1,"space":"%s","id":"00000000-0000-4000-8000-000000000003","base":2,"parent":"00000000-0000-4000-8000-000000000002","changes":[["media","a.wav",null],["media","b.wav",{"hash":"%s","size":7}]]}`, space, digest("missing"))
	w := httptest.NewRecorder()
	s.routes().ServeHTTP(w, httptest.NewRequest("POST", "/api/v1/commits", bytes.NewBufferString(raw)))
	if w.Code != 422 || s.head.Rev != 2 {
		t.Fatal(w.Code, s.head)
	}
	if err = s.db.QueryRow("SELECT count(*) FROM current_rows").Scan(&n); err != nil || n != 1 {
		t.Fatal("partial commit", err, n)
	}
}

func TestCOSGateway(t *testing.T) {
	dir := t.TempDir()
	st, err := openStorage(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.db.Close()
	var mu sync.Mutex
	var puts int
	objects := map[string][]byte{}
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Method == "PUT" {
			data, _ := io.ReadAll(r.Body)
			if string(data) == "fail" {
				w.WriteHeader(403)
				return
			}
			objects[r.URL.Path] = data
			w.Header().Set("x-cos-hash-crc64ecma", fmt.Sprint(crc64.Checksum(data, crc64.MakeTable(crc64.ECMA))))
			puts++
			return
		}
		if obj, ok := objects[r.URL.Path]; ok {
			w.Write(obj)
			return
		}
		w.WriteHeader(404)
	}))
	defer mock.Close()
	endpoint, _ := url.Parse(mock.URL)
	client := cos.NewClient(&cos.BaseURL{BucketURL: endpoint}, mock.Client())
	remote := &cosMedia{client, "test-bucket"}
	a, err := st.open(dir)
	if err != nil {
		t.Fatal(err)
	}
	check := func(s *store, method, body string, want int) {
		t.Helper()
		w := httptest.NewRecorder()
		s.routes().ServeHTTP(w, httptest.NewRequest(method, "/api/v1/blobs/"+digest(body), bytes.NewBufferString(body)))
		if w.Code != want || method == "GET" && want == 200 && w.Body.String() != body {
			t.Fatalf("%s %s got %d want %d", method, body, w.Code, want)
		}
	}
	check(a, "PUT", "old", 204)
	st.remote = remote
	a, err = st.open(a.dir)
	if err != nil {
		t.Fatal(err)
	}
	a.quota = &quota{disk: &budget{}, used: userLimit - 3}
	check(a, "GET", "old", 200)
	a.quota.disk.used = diskBudget
	check(a, "PUT", "fail", 507)
	a.quota.disk.used = 0
	a.quota.used = userLimit - 4
	check(a, "PUT", "fail", 502)
	check(a, "HEAD", "fail", 404)
	check(a, "PUT", "file", 204)
	check(a, "PUT", "file", 204)
	check(a, "GET", "file", 200)
	a.quota.objects = 100_000
	check(a, "PUT", "x", 507)
	if a.quota.used != userLimit-4 {
		t.Fatal("wrong quota")
	}
	if _, err = os.Stat(filepath.Join(a.dir, "blobs", digest("file"))); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("new blob stored locally")
	}
	dest := filepath.Join(t.TempDir(), "offline")
	if err := backup(dir, dest, nil); err == nil {
		t.Fatal("missing bucket credentials")
	}
	if err := backup(dir, dest, remote); err != nil {
		t.Fatal(err)
	}
	offline, err := openStore(dest)
	if err != nil {
		t.Fatal(err)
	}
	defer offline.db.Close()
	check(offline, "GET", "old", 200)
	check(offline, "GET", "file", 200)
	b, err := st.open(filepath.Join(dir, "b"))
	if err != nil {
		t.Fatal(err)
	}
	check(b, "GET", "file", 404)
	check(b, "PUT", "file", 204)
	mu.Lock()
	if puts != 3 || len(objects) != 3 {
		t.Fatal("incorrect deduplication")
	}
	objects["/"+objectKey(a.head.Space, digest("file"))] = []byte("oops")
	mu.Unlock()
	check(a, "GET", "file", 502)
	check(b, "GET", "file", 200)
	if _, err = openStorage(dir); err == nil {
		t.Fatal("silent fallback from COS")
	}
}
func TestCOSConfig(t *testing.T) {
	t.Setenv("WENGU_COS_BUCKET", "example-1234567890")
	if _, err := configuredCOS(); err == nil {
		t.Fatal("accepted incomplete config")
	}
	t.Setenv("WENGU_COS_REGION", "ap-guangzhou")
	t.Setenv("WENGU_COS_SECRET_ID", "test")
	t.Setenv("WENGU_COS_SECRET_KEY", "test")
	c, err := configuredCOS()
	if err != nil || c.name() != "example-1234567890.cos.ap-guangzhou.myqcloud.com" {
		t.Fatal(err)
	}
	t.Setenv("WENGU_COS_REGION", "example.net/path")
	if _, err := configuredCOS(); err == nil {
		t.Fatal("unsafe endpoint")
	}
}

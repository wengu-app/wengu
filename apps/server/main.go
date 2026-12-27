// One private collection per store. Only durable transactions are acknowledged.
package main

import (
	"bytes"
	"crypto/subtle"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed all:web
var assets embed.FS

type Head struct {
	Space string `json:"space"`
	Rev   int    `json:"rev"`
	Tip   string `json:"tip"`
}
type Batch struct {
	V       int               `json:"v"`
	Space   string            `json:"space"`
	ID      string            `json:"id"`
	Base    int               `json:"base"`
	Parent  string            `json:"parent"`
	Changes []json.RawMessage `json:"changes"`
}
type store struct {
	mu   sync.Mutex
	dir  string
	head Head
	*storage
	upload     sync.Mutex
	partial    *progress
	staged     int64
	quota      *quota
	changed    chan struct{}
	listeners  int
	authorized func(*http.Request) bool
}

var hashPattern = regexp.MustCompile("^[0-9a-f]{64}$")
var uuidPattern = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

const limit = 128 << 20

func save(path string, data []byte) error {
	dir := filepath.Dir(path)
	f, err := os.CreateTemp(dir, ".pending-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(f.Name(), path); err != nil {
		return err
	}
	d, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}
func (s *store) accept(b Batch) bool {
	return b.V == 1 && b.Space == s.head.Space && b.Base == s.head.Rev && b.Parent == s.head.Tip &&
		uuidPattern.MatchString(b.ID) && len(b.Changes) > 0
}

func (s *store) append(w http.ResponseWriter, r *http.Request) {
	raw, ok := s.readUpload(w, r)
	if !ok {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, b, ok := s.receive(w, raw)
	if !ok {
		return
	}
	var n int
	err := s.db.QueryRow("SELECT rev FROM revisions WHERE space=? AND id=?", s.head.Space, b.ID).Scan(&n)
	if err == nil {
		prev, err := s.revision(n)
		if err != nil {
			w.WriteHeader(500)
		} else if bytes.Equal(prev, raw) {
			w.WriteHeader(200)
		} else {
			w.WriteHeader(409)
		}
		return
	}
	if !errors.Is(err, sql.ErrNoRows) {
		w.WriteHeader(500)
		return
	}
	if !s.accept(b) {
		w.WriteHeader(409)
		return
	}
	if err := s.commit(b, raw); err != nil {
		switch {
		case errors.Is(err, errInvalid):
			w.WriteHeader(400)
		case errors.Is(err, errMissing):
			w.WriteHeader(422)
		case errors.Is(err, errMediaLimit):
			http.Error(w, "media_limit", 507)
		case errors.Is(err, errFull):
			w.WriteHeader(507)
		default:
			w.WriteHeader(500)
		}
		return
	}
	s.head.Rev++
	s.head.Tip = b.ID
	if s.changed != nil {
		close(s.changed)
		s.changed = nil
	}
	w.WriteHeader(201)
}

func (s *store) routes() http.Handler {
	api := http.NewServeMux()
	api.HandleFunc("GET "+eventsPath, s.events)
	api.HandleFunc("GET /api/v1/head", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		head, partial := s.head, s.partial
		var used *int64
		mediaMax, blobMax := int64(1<<53-1), int64(limit)
		if q := s.quota; q != nil {
			q.disk.Lock()
			n := q.used
			q.disk.Unlock()
			used = &n
			mediaMax, blobMax = userLimit, blobLimit
		}
		s.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(struct {
			Head
			Upload       *progress        `json:"upload,omitempty"`
			MediaBytes   *int64           `json:"mediaBytes,omitempty"`
			Capabilities []string         `json:"capabilities"`
			Required     []string         `json:"requiredFeatures"`
			Limits       map[string]int64 `json:"limits"`
		}{head, partial, used, []string{"visual-artifacts-v2", "blobs-batch"}, []string{"visual-artifacts-v2"}, map[string]int64{"mediaBytes": mediaMax, "blobBytes": blobMax}})
	})
	api.HandleFunc("GET /api/v1/commits/{n}", func(w http.ResponseWriter, r *http.Request) {
		n, err := strconv.Atoi(r.PathValue("n"))
		if err != nil || n < 1 {
			w.WriteHeader(400)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if !s.acquire(r.Context()) {
			return
		}
		defer s.releaseDownload()
		if s.quota != nil {
			// Recover the original byte count from revisionCost before inflating a large body.
			var size int64
			err = s.db.QueryRow("SELECT cost-length(body)-256 FROM revisions WHERE space=? AND rev=?", s.head.Space, n).Scan(&size)
			if errors.Is(err, sql.ErrNoRows) {
				w.WriteHeader(404)
				return
			}
			if err != nil || size < 0 {
				w.WriteHeader(500)
				return
			}
			if !s.charge(w, 0, size) {
				return
			}
		}
		raw, err := s.revision(n)
		if errors.Is(err, sql.ErrNoRows) {
			w.WriteHeader(404)
			return
		}
		if err != nil {
			w.WriteHeader(500)
			return
		}
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(raw))
	})
	api.HandleFunc("POST /api/v1/commits", s.append)
	api.HandleFunc("POST /api/v1/blobs/batch", s.blobBatch)
	api.HandleFunc("/api/v1/blobs/{hash}", s.blob)
	return api
}

func (s *store) handler(token string) http.Handler {
	api := s.routes()
	return serveApp(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			w.WriteHeader(401)
			return
		}
		api.ServeHTTP(w, r)
	}))
}
func serveApp(api http.Handler) http.Handler {
	web, _ := fs.Sub(assets, "web")
	static := http.FileServerFS(web)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Embedder-Policy", "require-corp")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Cache-Control", "no-cache")
		if r.URL.Path == "/healthz" {
			w.WriteHeader(204)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			h.Set("Cache-Control", "no-store")
			h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
			api.ServeHTTP(w, r)
			return
		}
		if r.URL.Path == "/" || r.URL.Path == "/index.html" {
			h.Set("X-Frame-Options", "DENY")
		}
		if strings.HasSuffix(r.URL.Path, ".webmanifest") {
			h.Set("Content-Type", "application/manifest+json")
		}
		if strings.HasPrefix(r.URL.Path, "/chat/reviewApi.worker-") && strings.HasSuffix(r.URL.Path, ".js") {
			h.Set("Content-Security-Policy", "default-src 'none'; connect-src https: http://localhost:* http://127.0.0.1:*")
		} else if strings.HasSuffix(r.URL.Path, ".js") {
			h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob: data:; worker-src 'self' blob:")
		}
		static.ServeHTTP(w, r)
	})
}

func env(k, fallback string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return fallback
}
func main() {
	dir := env("WENGU_DATA", "wengu-data")
	if len(os.Args) > 1 {
		if len(os.Args) != 3 || os.Args[1] != "backup" {
			log.Fatal("Usage: wengu-server backup <new-directory>")
		}
		remote, err := configuredCOS()
		if err == nil {
			err = backup(dir, os.Args[2], remote)
		}
		if err != nil {
			log.Fatal(err)
		}
		log.Print("Backup verified and ready")
		return
	}
	var handler http.Handler
	if origin := os.Getenv("WENGU_ACCOUNTS_ORIGIN"); origin != "" {
		accounts, err := openAccounts(dir, origin, os.Getenv("WENGU_RELAY_SECRET"))
		if err != nil {
			log.Fatal(err)
		}
		go maintain(accounts.expire)
		handler = mountRemote(serveApp(accounts), dir, accounts, "", "")
	} else {
		token := strings.TrimSpace(os.Getenv("WENGU_TOKEN"))
		if len(token) < 24 {
			log.Fatal("Set WENGU_TOKEN to a random secret (at least 24 characters)")
		}
		if _, err := assets.ReadFile("web/index.html"); err != nil {
			log.Fatal("Missing web bundle. Run apps/server/build.sh")
		}
		s, err := openStore(dir)
		if err != nil {
			log.Fatal(err)
		}
		go maintain(s.expire)
		handler = mountRemote(s.handler(token), dir, nil, s.head.Space, token)
		// Optional fixed loopback route when two independent deployments share a tunnel.
		if port := os.Getenv("WENGU_RELAY_PORT"); port != "" {
			if _, err := strconv.ParseUint(port, 10, 16); err != nil {
				log.Fatal("Invalid relay port")
			}
			target := &url.URL{Scheme: "http", Host: "127.0.0.1:" + port}
			relay := &httputil.ReverseProxy{Rewrite: func(p *httputil.ProxyRequest) { p.SetURL(target) }}
			mux := http.NewServeMux()
			mux.Handle("/_official/api/", http.StripPrefix("/_official", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == eventsPath && r.Method == http.MethodGet {
					w = eventWriter{w}
				}
				relay.ServeHTTP(w, r)
			})))
			mux.Handle("/", handler)
			handler = mux
		}
	}
	server := &http.Server{Addr: env("WENGU_HOST", "127.0.0.1") + ":" + env("PORT", "8080"), Handler: handler, ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 3 * time.Minute, WriteTimeout: 3 * time.Minute, IdleTimeout: 60 * time.Second}
	log.Printf("Wengu listening on %s", server.Addr)
	log.Fatal(server.ListenAndServe())
}

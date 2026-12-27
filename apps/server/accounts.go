package main

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/mail"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	cookieName = "__Host-wengu"
	lifetime   = 30 * 24 * time.Hour
	userLimit  = 100_000_000 // 100 MB of unique attachments per account
	diskBudget = 24 << 30
)

var spaceID = regexp.MustCompile(`^[a-f0-9]{32}$`)

// The account file and its session digests are atomically replaced together.
// No user-supplied path components and no plaintext password or session token on disk.
type profile struct {
	Email string `json:"email"`
	Space string `json:"space"`
}
type session struct {
	Digest  string
	Expires time.Time
}
type account struct {
	profile
	Salt, Hash string
	Sessions   []session
	api        http.Handler
	collection *store
	rateMu     sync.Mutex
	next       time.Time
	dir        string
}
type bucket struct {
	count int
	until time.Time
}
type accounts struct {
	*storage
	mu                 sync.Mutex
	dir, origin, relay string
	byEmail            map[string]*account
	spaces             map[string]*account
	attempts           rateBuckets
	passwords, uploads chan struct{}
	disk               budget
}
type budget struct {
	sync.Mutex
	used int64
}
type quota struct {
	objects int
	history int64
	disk    *budget
	used    int64
}

// Keep the host budget separate from the account's media allowance.
func (q *quota) reserve(media, local int64) bool {
	if q == nil {
		return true
	}
	q.disk.Lock()
	defer q.disk.Unlock()
	if (media > 0 && q.used+media > userLimit) || q.disk.used+local > diskBudget {
		return false
	}
	q.used += media
	q.disk.used += local
	return true
}
func (q *quota) release(media, local int64) {
	if q == nil {
		return
	}
	q.disk.Lock()
	defer q.disk.Unlock()
	q.used -= media
	q.disk.used -= local
}
func (a *accounts) mount(u *account, s *store) error {
	q := &quota{disk: &a.disk}
	var disk int64
	err := a.db.QueryRow(`SELECT count(*),coalesce(sum(cost),0),
        (SELECT coalesce(sum(cost),0) FROM revisions WHERE space=?)
        FROM media WHERE space=?`, u.Space, u.Space).Scan(&q.objects, &disk, &q.history)
	if err == nil {
		err = a.db.QueryRow(liveBytes, u.Space, u.Space).Scan(&q.used)
	}
	if err != nil {
		return err
	}
	var p progress
	if err := a.db.QueryRow("SELECT coalesce(max(id),''),count(*),coalesce(sum(length(cast(data as blob))),0) FROM fragments WHERE space=?", u.Space).Scan(&p.ID, &p.Next, &s.staged); err != nil {
		return err
	}
	if p.Next > 0 {
		s.partial = &p
	}
	a.disk.Lock()
	a.disk.used += disk + q.history + s.staged
	a.disk.Unlock()
	s.quota = q
	s.authorized = func(r *http.Request) bool {
		current, _ := a.current(r, false)
		return current == u
	}
	u.collection = s
	u.api = s.routes()
	a.byEmail[u.Email] = u
	a.spaces[u.Space] = u
	return nil
}

func openAccounts(dir, origin, relay string) (*accounts, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Scheme != "https" && !(u.Scheme == "http" && u.Hostname() == "localhost") || u.Host == "" || origin != u.Scheme+"://"+u.Host || (relay != "" && len(relay) < 32) {
		return nil, errors.New("invalid account origin or relay")
	}
	a := &accounts{dir: filepath.Join(dir, "accounts"), origin: origin, relay: relay, byEmail: map[string]*account{}, spaces: map[string]*account{}, attempts: map[string]bucket{}, passwords: make(chan struct{}, 2), uploads: make(chan struct{}, 4)}
	if err := os.MkdirAll(a.dir, 0700); err != nil {
		return nil, err
	}
	a.storage, err = openStorage(dir)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(a.dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		d := filepath.Join(a.dir, entry.Name())
		u, err := readAccount(d)
		if os.IsNotExist(err) {
			continue
		} // registration never committed
		if err != nil {
			return nil, err
		}
		if a.byEmail[u.Email] != nil || a.spaces[u.Space] != nil {
			return nil, errors.New("duplicate account")
		}
		s, err := a.open(d)
		if err != nil {
			return nil, err
		}
		if s.head.Space != u.Space {
			return nil, errors.New("invalid account space")
		}
		if err = a.mount(u, s); err != nil {
			return nil, err
		}
	}
	return a, nil
}
func readAccount(dir string) (*account, error) {
	raw, err := os.ReadFile(filepath.Join(dir, "account.json"))
	if err != nil {
		return nil, err
	}
	u := &account{dir: dir}
	if json.Unmarshal(raw, u) != nil || !spaceID.MatchString(u.Space) || !validEmail(u.Email) || !hashPattern.MatchString(u.Hash) || u.Salt == "" {
		return nil, errors.New("invalid account metadata")
	}
	return u, nil
}

func randomHex(n int) string     { b := make([]byte, n); rand.Read(b); return hex.EncodeToString(b) }
func digest(value string) string { d := sha256.Sum256([]byte(value)); return hex.EncodeToString(d[:]) }
func derive(pass, salt string) string {
	b, err := pbkdf2.Key(sha256.New, pass, []byte(salt), 600000, 32)
	if err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}
func (u *account) persistSessions(next []session) error {
	copy := account{profile: u.profile, Salt: u.Salt, Hash: u.Hash, Sessions: next}
	raw, err := json.Marshal(&copy)
	if err != nil {
		return err
	}
	if err = save(filepath.Join(u.dir, "account.json"), raw); err == nil {
		u.Sessions = next
	}
	return err
}

// Callers hold the lock associated with their bucket set.
type rateBuckets map[string]bucket

func (attempts rateBuckets) allow(key string, max int, window time.Duration) bool {
	now := time.Now()
	if len(attempts) > 4096 {
		for k, b := range attempts {
			if now.After(b.until) {
				delete(attempts, k)
			}
		}
		if len(attempts) > 4096 {
			return false
		}
	}
	b := attempts[key]
	if now.After(b.until) {
		b = bucket{until: now.Add(window)}
	}
	if b.count >= max {
		return false
	}
	b.count++
	attempts[key] = b
	return true
}
func validEmail(email string) bool {
	if len(email) > 254 {
		return false
	}
	parsed, err := mail.ParseAddress(email)
	if err != nil || parsed.Address != email {
		return false
	}
	_, domain, _ := strings.Cut(email, "@")
	return strings.Contains(domain, ".") && !strings.ContainsAny(email, " \t\r\n<>\"")
}
func (a *accounts) login(w http.ResponseWriter, r *http.Request, register bool, ip string) {
	var in struct{ Email, Password string }
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	if dec.Decode(&in) != nil || dec.Decode(new(any)) != io.EOF {
		w.WriteHeader(400)
		return
	}
	email := strings.ToLower(strings.TrimSpace(in.Email))
	if !validEmail(email) || utf8.RuneCountInString(in.Password) < 10 || len(in.Password) > 256 {
		w.WriteHeader(400)
		return
	}
	a.mu.Lock()
	permitted := a.attempts.allow("ip:"+ip, 30, 10*time.Minute) && a.attempts.allow("email:"+email, 12, 10*time.Minute)
	if register {
		permitted = permitted && a.attempts.allow("signup:"+ip, 8, time.Hour)
	}
	user := a.byEmail[email]
	a.mu.Unlock()
	if !permitted {
		w.WriteHeader(429)
		return
	}
	select {
	case a.passwords <- struct{}{}:
		defer func() { <-a.passwords }()
	default:
		w.WriteHeader(429)
		return
	}
	salt := randomHex(16)
	if !register && user != nil {
		salt = user.Salt
	}
	hash := derive(in.Password, salt)
	a.mu.Lock()
	defer a.mu.Unlock()
	var s *store
	if register {
		if a.byEmail[email] != nil {
			w.WriteHeader(409)
			return
		}
		if len(a.spaces) >= 50000 {
			w.WriteHeader(503)
			return
		}
		dir := filepath.Join(a.dir, randomHex(16))
		var err error
		if err = os.Mkdir(dir, 0700); err != nil {
			w.WriteHeader(500)
			return
		}
		if s, err = a.open(dir); err != nil {
			w.WriteHeader(500)
			return
		}
		user = &account{profile: profile{Email: email, Space: s.head.Space}, Salt: salt, Hash: hash, dir: dir}
	} else if user == nil || subtle.ConstantTimeCompare([]byte(hash), []byte(user.Hash)) != 1 {
		w.WriteHeader(401)
		return
	}
	token := randomHex(32)
	now := time.Now()
	sessions := []session{{digest(token), now.Add(lifetime)}}
	for _, old := range user.Sessions {
		if old.Expires.After(now) && len(sessions) < 20 {
			sessions = append(sessions, old)
		}
	}
	if user.persistSessions(sessions) != nil {
		w.WriteHeader(500)
		return
	}
	if register {
		if err := a.mount(user, s); err != nil {
			w.WriteHeader(500)
			return
		}
	}
	delete(a.attempts, "email:"+email)
	http.SetCookie(w, sessionCookie(user.Space+"."+token, int(lifetime.Seconds())))
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(user.profile)
}
func sessionCookie(value string, age int) *http.Cookie {
	return &http.Cookie{Name: cookieName, Value: value, Path: "/", HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode, MaxAge: age}
}
func (a *accounts) current(r *http.Request, logout bool) (*account, error) {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return nil, nil
	}
	space, token, _ := strings.Cut(c.Value, ".")
	if space != r.Header.Get("X-Wengu-Space") || !hashPattern.MatchString(token) {
		return nil, nil
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	u := a.spaces[space]
	if u == nil {
		return nil, nil
	}
	hash := digest(token)
	for i, s := range u.Sessions {
		if time.Now().Before(s.Expires) && subtle.ConstantTimeCompare([]byte(s.Digest), []byte(hash)) == 1 {
			if logout {
				return u, u.persistSessions(append(u.Sessions[:i:i], u.Sessions[i+1:]...))
			}
			return u, nil
		}
	}
	return nil, nil
}
func (a *accounts) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	if a.relay != "" {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Wengu-Relay")), []byte(a.relay)) != 1 {
			w.WriteHeader(403)
			return
		}
		ip = r.Header.Get("X-Wengu-Client")
	}
	if origin := r.Header.Get("Origin"); origin != "" && origin != a.origin {
		w.WriteHeader(403)
		return
	}
	path := r.URL.Path
	if strings.HasPrefix(path, "/api/v1/auth/") {
		if r.Method != "POST" || r.Header.Get("Origin") != a.origin || r.Header.Get("Content-Type") != "application/json" {
			w.WriteHeader(403)
			return
		}
		switch path {
		case "/api/v1/auth/register", "/api/v1/auth/login":
			a.login(w, r, strings.HasSuffix(path, "/register"), ip)
			return
		case "/api/v1/auth/logout":
			u, err := a.current(r, true)
			if err != nil {
				w.WriteHeader(500)
				return
			}
			if u != nil {
				http.SetCookie(w, sessionCookie("", -1))
			}
			w.WriteHeader(204)
			return
		default:
			w.WriteHeader(404)
			return
		}
	}
	u, _ := a.current(r, false)
	if u == nil {
		w.WriteHeader(401)
		return
	}
	if !u.pace(w, r) {
		return
	}
	if r.Method == "PUT" || r.Method == "POST" {
		select {
		case a.uploads <- struct{}{}:
			defer func() { <-a.uploads }()
		case <-r.Context().Done():
			return
		case <-time.After(5 * time.Second):
			w.WriteHeader(429)
			return
		}
	}
	u.api.ServeHTTP(w, r)
}

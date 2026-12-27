package main

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	protectedPath   = "/.well-known/oauth-protected-resource"
	issuerPath      = "/.well-known/oauth-authorization-server"
	authorizePath   = "/oauth/authorize"
	connectionsPath = "/oauth/connections"
	tokenPath       = "/oauth/token"
	revokePath      = "/oauth/revoke"
)

func remotePath(p string) bool {
	switch p {
	case "/mcp", protectedPath, protectedPath + "/mcp", issuerPath, authorizePath, connectionsPath, tokenPath, revokePath:
		return true
	}
	return false
}

type remote struct {
	origin, relay, soloSpace, ownerKey string
	accounts                           *accounts
	auth                               *sql.DB
	index                              *learningIndex
	limitMu                            sync.Mutex
	limits                             rateBuckets
	formSecret                         string
	tools                              http.Handler
	clients                            map[string]publicClient
}

type grant struct{ id, space, scope string }
type grantKey struct{}

func mountRemote(next http.Handler, dir string, a *accounts, space, key string) http.Handler {
	origin := os.Getenv("WENGU_MCP_ORIGIN")
	if origin == "" {
		return next
	}
	m, err := openRemote(dir, origin, a, space, key, os.Getenv("WENGU_MCP_CLIENTS"))
	if err != nil {
		log.Fatal(err)
	}
	return m.routes(next)
}

func (m *remote) routes(next http.Handler) http.Handler {
	const relayPrefix = "/api/agent"
	relay := http.StripPrefix(relayPrefix, m)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if p, ok := strings.CutPrefix(r.URL.Path, relayPrefix); m.relay != "" && ok && remotePath(p) {
			relay.ServeHTTP(w, r)
			return
		}
		if remotePath(r.URL.Path) {
			m.ServeHTTP(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func openRemote(dir, origin string, a *accounts, space, key, clients string) (*remote, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() == "" || origin != u.Scheme+"://"+u.Host || u.Scheme != "https" && !(u.Scheme == "http" && u.Hostname() == "localhost") || a != nil && a.origin != origin {
		return nil, errors.New("invalid WENGU_MCP_ORIGIN (expected canonical HTTPS origin)")
	}
	m := &remote{formSecret: randomHex(32), origin: origin, accounts: a, soloSpace: space, ownerKey: key}
	if a != nil {
		m.relay = a.relay
	}
	m.limits = make(rateBuckets)
	if err = m.configureClients(clients); err != nil {
		return nil, err
	}
	// Keep delegations outside sync.sqlite. Restoring a sync backup must never restore a revoked grant.
	path, err := filepath.Abs(filepath.Join(dir, "oauth.sqlite"))
	if err != nil {
		return nil, err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = f.Close(); err != nil {
		return nil, err
	}
	dsn := url.URL{Scheme: "file", Path: filepath.ToSlash(path), RawQuery: "_pragma=busy_timeout(3000)&_pragma=foreign_keys(ON)"}
	m.auth, err = sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, err
	}
	m.auth.SetMaxOpenConns(1)
	if _, err = m.auth.Exec(authSchema); err != nil {
		m.auth.Close()
		return nil, err
	}
	m.index, err = openLearningIndex(dir)
	if err != nil {
		m.auth.Close()
		return nil, err
	}
	m.tools = m.toolServer()
	return m, nil
}

func (m *remote) allowed(key string, n int) bool {
	m.limitMu.Lock()
	defer m.limitMu.Unlock()
	return m.limits.allow(key, n, time.Minute)
}
func (m *remote) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "same-origin")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
	h.Set("X-Frame-Options", "DENY")
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	if m.relay != "" {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Wengu-Relay")), []byte(m.relay)) != 1 {
			w.WriteHeader(403)
			return
		}
		ip = r.Header.Get("X-Wengu-Client")
	} else if r.Host != strings.SplitN(m.origin, "://", 2)[1] {
		w.WriteHeader(403)
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" && origin != m.origin {
		w.WriteHeader(403)
		return
	}
	p := r.URL.Path
	if p == "/mcp" {
		if !m.allowed("rpc:"+ip, 600) {
			w.WriteHeader(429)
			return
		}
		m.serveTools(w, r)
		return
	}
	if r.Method == http.MethodGet {
		switch p {
		case protectedPath, protectedPath + "/mcp":
			replyJSON(w, 200, object{"resource": m.origin + "/mcp", "authorization_servers": []string{m.origin}, "scopes_supported": scopes, "bearer_methods_supported": []string{"header"}})
			return
		case issuerPath:
			replyJSON(w, 200, object{
				"issuer": m.origin, "authorization_endpoint": m.origin + authorizePath, "token_endpoint": m.origin + tokenPath, "revocation_endpoint": m.origin + revokePath,
				"grant_types_supported": []string{"authorization_code", "refresh_token"}, "response_types_supported": []string{"code"}, "token_endpoint_auth_methods_supported": []string{"none"}, "revocation_endpoint_auth_methods_supported": []string{"none"},
				"scopes_supported": scopes, "code_challenge_methods_supported": []string{"S256"}, "authorization_response_iss_parameter_supported": true, "client_id_metadata_document_supported": true,
			})
			return
		}
	}
	if !m.allowed("ip:"+ip, 120) {
		w.WriteHeader(429)
		return
	}
	if r.Method == http.MethodPost {
		r.Body = http.MaxBytesReader(w, r.Body, 16384)
		if strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]) != "application/x-www-form-urlencoded" || r.ParseForm() != nil {
			w.WriteHeader(400)
			return
		}
		for k, vs := range r.PostForm {
			if len(vs) > 1 && k != "scope_choice" {
				w.WriteHeader(400)
				return
			}
		}
		switch p {
		case tokenPath:
			m.exchange(w, r)
			return
		case revokePath:
			m.revoke(w, r)
			return
		}
	}
	if (p == authorizePath || p == connectionsPath) && (r.Method == "GET" || r.Method == "POST") {
		if r.Method == "POST" && r.Header.Get("Origin") != m.origin {
			w.WriteHeader(403)
			return
		}
		m.consent(w, r, ip)
		return
	}
	w.WriteHeader(405)
}

func (m *remote) serveTools(w http.ResponseWriter, r *http.Request) {
	scheme, value, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	ok := strings.EqualFold(scheme, "Bearer")
	var g grant
	if ok && hashPattern.MatchString(value) {
		var client, callback string
		err := m.auth.QueryRowContext(r.Context(), `SELECT id,space,scope,client,callback FROM grants WHERE access=? AND issuer=? AND access_until>unixepoch() AND expires>unixepoch()`, digest(value), m.origin).Scan(&g.id, &g.space, &g.scope, &client, &callback)
		if m.clients[client].Redirect != callback || (m.accounts == nil && g.space != m.soloSpace) {
			g = grant{}
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			w.WriteHeader(503)
			return
		}
	}
	if g.id == "" {
		h := `Bearer resource_metadata="` + m.origin + protectedPath + `"`
		if ok {
			h += `, error="invalid_token"`
		}
		w.Header().Set("WWW-Authenticate", h)
		w.WriteHeader(401)
		return
	}
	if !m.allowed("grant:"+g.id, 120) {
		w.WriteHeader(429)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	m.tools.ServeHTTP(w, r.WithContext(context.WithValue(ctx, grantKey{}, g)))
}

type object = map[string]any

func replyJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

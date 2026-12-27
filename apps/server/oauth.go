package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
)

const authSchema = `
CREATE TABLE IF NOT EXISTS submitted_forms(hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS form_expiry ON submitted_forms(expires);
CREATE TABLE IF NOT EXISTS grants(
 id TEXT PRIMARY KEY, issuer TEXT NOT NULL, space TEXT NOT NULL, client TEXT NOT NULL, scope TEXT NOT NULL,
 created INTEGER NOT NULL, expires INTEGER NOT NULL, code TEXT UNIQUE, challenge TEXT, callback TEXT,
 access TEXT UNIQUE, access_until INTEGER, refresh TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS owners ON grants(issuer,space);
CREATE TABLE IF NOT EXISTS used_refresh(hash TEXT PRIMARY KEY, grant_id TEXT REFERENCES grants(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS family ON used_refresh(grant_id);
`
const notesScope = "notes.read"
const reviewsScope = "reviews.read"
const bothScopes = notesScope + " " + reviewsScope

var scopes = []string{notesScope, reviewsScope}
var verifierPattern = regexp.MustCompile(`^[a-zA-Z0-9._~-]{43,128}$`)
var challengePattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{43}$`)

// Pin the public ChatGPT client metadata and its issuer-aware callback. Never
// dereference a URL supplied by an OAuth request.
const chatClient = "https://chatgpt.com/oauth/client.json"
const chatRedirect = "https://chatgpt.com/connector_platform_oauth_redirect"

type publicClient struct {
	Name     string `json:"name"`
	Redirect string `json:"redirect_uri"`
}

func (m *remote) configureClients(raw string) error {
	m.clients = map[string]publicClient{}
	if raw != "" {
		if json.Unmarshal([]byte(raw), &m.clients) != nil || m.clients == nil {
			return errors.New("invalid WENGU_MCP_CLIENTS")
		}
		for id, c := range m.clients {
			u, e := url.Parse(c.Redirect)
			if id == "" || id == chatClient || c.Name == "" || e != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery || strings.Contains(c.Redirect, "#") {
				return errors.New("invalid MCP public client or redirect URI")
			}
		}
	}
	m.clients[chatClient] = publicClient{"ChatGPT", chatRedirect}
	return nil
}

func canonicalScope(raw string) string {
	var out []string
	for _, s := range strings.Fields(raw) {
		if !slices.Contains(scopes, s) {
			return ""
		}
		if !slices.Contains(out, s) {
			out = append(out, s)
		}
	}
	slices.Sort(out)
	return strings.Join(out, " ")
}
func scopeAllows(have, need string) bool { return need != "" && (have == bothScopes || have == need) }
func pkce(v string) string {
	sum := sha256.Sum256([]byte(v))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}
func (m *remote) exchange(w http.ResponseWriter, r *http.Request) {
	fail := func(code string) { replyJSON(w, 400, object{"error": code}) }
	f := r.PostForm
	client := f.Get("client_id")
	c, exists := m.clients[client]
	if !exists || r.Header.Get("Authorization") != "" || f.Has("client_secret") {
		fail("invalid_client")
		return
	}
	fresh := f.Get("grant_type") == "authorization_code"
	if !fresh && f.Get("grant_type") != "refresh_token" {
		fail("unsupported_grant_type")
		return
	}
	if (fresh || f.Has("resource")) && f.Get("resource") != m.origin+"/mcp" {
		fail("invalid_target")
		return
	}
	tx, err := m.auth.BeginTx(r.Context(), nil)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer tx.Rollback()
	var id, scope, callback string
	if fresh {
		v := f.Get("code_verifier")
		if !verifierPattern.MatchString(v) || f.Get("redirect_uri") != c.Redirect {
			fail("invalid_grant")
			return
		}
		err = tx.QueryRow(`SELECT id,scope,callback FROM grants WHERE issuer=? AND client=? AND code=? AND challenge=? AND expires>unixepoch()`, m.origin, client, digest(f.Get("code")), pkce(v)).Scan(&id, &scope, &callback)
	} else {
		hash := digest(f.Get("refresh_token"))
		err = tx.QueryRow(`SELECT id,scope,callback FROM grants WHERE issuer=? AND client=? AND refresh=? AND expires>unixepoch()`, m.origin, client, hash).Scan(&id, &scope, &callback)
		if err != nil {
			// A replay invalidates the entire rotated family.
			if _, e := tx.Exec("DELETE FROM grants WHERE issuer=? AND client=? AND id=(SELECT grant_id FROM used_refresh WHERE hash=?)", m.origin, client, hash); e != nil || tx.Commit() != nil {
				w.WriteHeader(503)
				return
			}
			fail("invalid_grant")
			return
		}
		if f.Has("scope") && canonicalScope(f.Get("scope")) != scope {
			fail("invalid_scope")
			return
		}
		if _, err = tx.Exec("INSERT INTO used_refresh VALUES(?,?)", hash, id); err != nil {
			w.WriteHeader(503)
			return
		}
	}
	if err != nil || callback != c.Redirect {
		fail("invalid_grant")
		return
	}
	access, refresh := randomHex(32), randomHex(32)
	_, err = tx.Exec(`UPDATE grants SET code=NULL,challenge=NULL,access=?,refresh=?,access_until=unixepoch()+3600,
 expires=CASE WHEN code IS NOT NULL THEN unixepoch()+2592000 ELSE expires END WHERE id=?`, digest(access), digest(refresh), id)
	if err != nil || tx.Commit() != nil {
		w.WriteHeader(503)
		return
	}
	replyJSON(w, 200, object{"access_token": access, "refresh_token": refresh, "expires_in": 3600, "token_type": "Bearer", "scope": scope})
}
func (m *remote) revoke(w http.ResponseWriter, r *http.Request) {
	v := digest(r.PostForm.Get("token"))
	if _, err := m.auth.ExecContext(r.Context(), "DELETE FROM grants WHERE issuer=? AND client=? AND (access=? OR refresh=?)", m.origin, r.PostForm.Get("client_id"), v, v); err != nil {
		w.WriteHeader(503)
		return
	}
	w.WriteHeader(200)
}

func (m *remote) owner(r *http.Request, ip string) (profile, bool) {
	if m.accounts == nil {
		key := r.PostForm.Get("owner_key")
		if key == "" || !m.allowed("owner:"+ip, 12) || subtle.ConstantTimeCompare([]byte(key), []byte(m.ownerKey)) != 1 {
			return profile{}, false
		}
		return profile{Space: m.soloSpace}, true
	}
	cookie, err := r.Cookie(cookieName)
	if err != nil {
		return profile{}, false
	}
	space, _, _ := strings.Cut(cookie.Value, ".")
	r.Header.Set("X-Wengu-Space", space)
	u, err := m.accounts.current(r, false)
	if err != nil || u == nil {
		return profile{}, false
	}
	return u.profile, true
}

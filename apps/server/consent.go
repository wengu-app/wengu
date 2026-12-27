package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"html/template"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const formCookie = "__Host-wengu-consent"

type connection struct{ ID, Name, Scope, Date string }
type consentPage struct {
	Manage, Login, Notes, Reviews, Self, Unlocked, Failed, Removed bool
	Name, Host, Nonce, Email, Request                              string
	Connections                                                    []connection
}

func (m *remote) consent(w http.ResponseWriter, r *http.Request, ip string) {
	manage := r.URL.Path == connectionsPath
	p := consentPage{Manage: manage, Self: m.accounts == nil, Host: strings.SplitN(m.origin, "://", 2)[1], Request: r.URL.RequestURI()}
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(r.URL.RawQuery) > 8192 {
		w.WriteHeader(400)
		return
	}
	for _, v := range query {
		if len(v) != 1 {
			w.WriteHeader(400)
			return
		}
	}
	clientID := query.Get("client_id")
	client, known := m.clients[clientID]
	scope := canonicalScope(query.Get("scope"))
	if !query.Has("scope") {
		scope = bothScopes
	}
	if !manage {
		if !known || query.Get("redirect_uri") != client.Redirect || query.Get("response_type") != "code" || query.Get("resource") != m.origin+"/mcp" || query.Get("code_challenge_method") != "S256" || !challengePattern.MatchString(query.Get("code_challenge")) || scope == "" {
			http.Error(w, "Invalid OAuth client, redirect, resource, scope or PKCE challenge.", 400)
			return
		}
		p.Name = client.Name
		p.Notes = scopeAllows(scope, notesScope)
		p.Reviews = scopeAllows(scope, reviewsScope)
	}
	user, valid := m.owner(r, ip)
	// SameSite=Strict excludes the account cookie on a cross-site navigation.
	// A same-site continuation obtains the current account before asking for consent.
	if !p.Self && !valid {
		p.Login = true
	}
	p.Email = user.Email
	bind := func(nonce, space string) string {
		mac := hmac.New(sha256.New, []byte(m.formSecret))
		mac.Write([]byte(nonce + "\n" + p.Request + "\n" + space))
		return hex.EncodeToString(mac.Sum(nil))
	}
	cookie := func(v string, age int) {
		http.SetCookie(w, &http.Cookie{Name: formCookie, Value: v, Path: "/", MaxAge: age, Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode})
	}
	if r.Method == "POST" {
		c, e := r.Cookie(formCookie)
		nonce := r.PostForm.Get("nonce")
		stamp, token, _ := strings.Cut(nonce, ".")
		expires, _ := strconv.ParseInt(stamp, 10, 64)
		identity := user.Space
		if p.Self {
			identity = ""
		}
		// A successful owner check binds the next management form to this one
		// browser, instance and request for five minutes.
		if p.Self && manage && e == nil && c.Value == bind(nonce, m.soloSpace) {
			user = profile{Space: m.soloSpace}
			valid = true
			identity = user.Space
		}
		if e != nil || expires <= time.Now().Unix() || !hashPattern.MatchString(token) || c.Value != bind(nonce, identity) {
			http.Error(w, "This page has expired. Open the connection again.", 403)
			return
		}
		// Consuming the browser cookie alone would allow concurrent copies of the
		// same approved form to create multiple grants.
		if _, err := m.auth.ExecContext(r.Context(), "DELETE FROM submitted_forms WHERE expires<=unixepoch()"); err != nil {
			w.WriteHeader(503)
			return
		}
		used, err := m.auth.ExecContext(r.Context(), "INSERT OR IGNORE INTO submitted_forms VALUES(?,?)", digest(nonce), expires)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if count, _ := used.RowsAffected(); count != 1 {
			http.Error(w, "This form has already been submitted.", 409)
			return
		}
		cookie("", -1)
		action := r.PostForm.Get("action")
		if !manage && action == "deny" {
			m.redirect(w, client, query, "error", "access_denied")
			return
		}
		if !valid {
			p.Failed = true
		} else if manage {
			if id := r.PostForm.Get("remove"); id != "" {
				if _, err := m.auth.Exec("DELETE FROM grants WHERE issuer=? AND space=? AND id=?", m.origin, user.Space, id); err != nil {
					w.WriteHeader(503)
					return
				}
				p.Removed = true
			}
		} else if action == "approve" {
			selected := canonicalScope(strings.Join(r.PostForm["scope_choice"], " "))
			if !scopeAllows(scope, selected) {
				http.Error(w, "Select at least one requested permission.", 400)
				return
			}
			code := randomHex(32)
			if _, err := m.auth.Exec("DELETE FROM grants WHERE expires<=unixepoch()"); err != nil {
				w.WriteHeader(503)
				return
			}
			_, err = m.auth.Exec(`INSERT INTO grants(id,issuer,space,client,scope,created,expires,code,challenge,callback)
 VALUES(?,?,?,?,?,unixepoch(),unixepoch()+120,?,?,?)`, randomHex(16), m.origin, user.Space, clientID, selected, digest(code), query.Get("code_challenge"), client.Redirect)
			if err != nil {
				w.WriteHeader(503)
				return
			}
			m.redirect(w, client, query, "code", code)
			return
		}
	}
	if manage && valid {
		p.Unlocked = true
		rows, err := m.auth.QueryContext(r.Context(), "SELECT id,client,scope,created FROM grants WHERE issuer=? AND space=? AND expires>unixepoch() ORDER BY created DESC", m.origin, user.Space)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer rows.Close()
		for rows.Next() {
			var c connection
			var id string
			var at int64
			if rows.Scan(&c.ID, &id, &c.Scope, &at) != nil {
				w.WriteHeader(503)
				return
			}
			c.Name = m.clients[id].Name
			if c.Name == "" {
				c.Name = id
			}
			c.Date = time.Unix(at, 0).UTC().Format("2006-01-02 15:04 UTC")
			c.Scope = strings.NewReplacer(notesScope, "卡片内容", reviewsScope, "学习记录").Replace(c.Scope)
			p.Connections = append(p.Connections, c)
		}
		if rows.Err() != nil {
			w.WriteHeader(503)
			return
		}
	}
	if !p.Login {
		p.Nonce = strconv.FormatInt(time.Now().Unix()+300, 10) + "." + randomHex(32)
		cookie(bind(p.Nonce, user.Space), 300)
	}
	// Keep the account address visible. Proxy email obfuscation otherwise
	// replaces it with a script the consent page intentionally cannot run.
	w.Header().Set("Cache-Control", "no-store, no-transform")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	consentTemplate.Execute(w, p)
}

func (m *remote) redirect(w http.ResponseWriter, c publicClient, q url.Values, key, value string) {
	params := url.Values{key: {value}, "iss": {m.origin}}
	if q.Has("state") {
		params.Set("state", q.Get("state"))
	}
	w.Header().Set("Location", c.Redirect+"?"+params.Encode())
	w.WriteHeader(303)
}

var consentTemplate = template.Must(template.New("consent").Parse(`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{if .Manage}}已授权应用{{else}}连接 {{.Name}}{{end}} · 温故</title>
<style>
:root{color-scheme:light dark;--paper:#f8f7f3;--ink:#252723;--dim:#626660;--line:#dadbd2;--accent:#275d4a;--action:#fff}
@media(prefers-color-scheme:dark){:root{--paper:#1c1e1d;--ink:#f5f4ed;--dim:#b1b5ae;--line:#3d433f;--accent:#a4d3ba;--action:#18221b}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.65 system-ui,sans-serif}
main{width:min(100% - 44px,460px);margin:clamp(40px,10vh,108px) auto 48px;overflow-wrap:anywhere}
header,.actions,.connection{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{margin-bottom:36px;font-size:13px;color:var(--dim)}header strong{font:600 20px Georgia,serif;color:var(--ink)}
h1{font-size:26px;letter-spacing:-.025em;line-height:1.35;margin:0 0 10px}
p,small{color:var(--dim)}p{margin:0 0 24px}small{display:block;font-size:13px}
section{border-bottom:1px solid var(--line);margin-bottom:22px}
label,.connection{display:flex;gap:14px;border-top:1px solid var(--line);padding:17px 0;cursor:pointer}
input[type=checkbox]{width:18px;height:18px;margin:4px 0;accent-color:var(--accent);flex-shrink:0}
input[type=password]{font:inherit;font-size:16px;border:1px solid var(--line);padding:11px;width:100%;background:transparent;color:inherit;border-radius:9px;margin:7px 0 20px}
button,a{color:var(--accent);font:inherit;font-weight:550}button{border:1px solid var(--line);background:transparent;cursor:pointer;border-radius:10px;padding:11px 18px}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--action);flex:1}
button:hover{opacity:.82}.actions{margin-top:24px}.connection button{flex:none;font-size:14px;color:#be5446;padding:7px 14px}
footer{font-size:13px;color:var(--dim);margin-top:26px}a{text-underline-offset:3px}b{font-weight:600}
</style>
<main><header><strong>温故 · Wengu</strong><span>{{.Host}}</span></header>
{{if .Login}}
<h1>确认温故账号</h1><p>已在这个浏览器登录温故？请继续确认当前账号。</p>
<a href="{{.Request}}">继续</a><footer>尚未登录？<a href="/#/login" target="_blank" rel="noopener">登录温故</a> 后回到此页，点击继续。</footer>
{{else}}
<h1>{{if .Manage}}已授权应用{{else}}允许 {{.Name}} 读取温故？{{end}}</h1>
<p>{{if .Email}}{{.Email}}{{else}}自托管资料库{{end}} · 所有卡组</p>
{{if .Failed}}<p role="alert">访问密钥不正确或尝试过于频繁，请稍后重试。</p>{{end}}
{{if .Removed}}<p role="status">已撤销连接，应用无法再读取新数据。</p>{{end}}
<form method="post">
<input type="hidden" name="nonce" value="{{.Nonce}}">
{{if .Unlocked}}
<section>{{range .Connections}}<div class="connection"><span><b>{{.Name}}</b><small>{{.Scope}} · {{.Date}}</small></span><button name="remove" value="{{.ID}}">撤销</button></div>{{else}}<p>还没有授权任何应用。</p>{{end}}</section>
<small>撤销后，该连接立即失效。已进入对话的内容由对应应用管理。</small>
{{else}}
{{if not .Manage}}
<section>
{{if .Notes}}<label><input type="checkbox" name="scope_choice" value="notes.read" checked><span><b>卡片内容</b><small>搜索笔记，查看题面、答案、标签和卡组名称。</small></span></label>{{end}}
{{if .Reviews}}<label><input type="checkbox" name="scope_choice" value="reviews.read" checked><span><b>学习记录</b><small>查看复习时间、个人评分、学习时长和统计。</small></span></label>{{end}}
</section>{{end}}
{{if .Self}}<b>服务器访问密钥</b><input aria-label="服务器访问密钥" name="owner_key" type="password" autocomplete="off" required><small>密钥仅用于在本站验证身份。</small>{{end}}
{{if not .Manage}}<footer>所选数据可发送给 {{.Name}}。应用无法修改卡片或代你评分。授权有效期 30 天，可随时撤销。</footer>{{end}}
<div class="actions">{{if not .Manage}}<button name="action" value="deny" formnovalidate>拒绝</button>{{end}}
<button name="action" value="approve" class="primary">{{if .Manage}}查看连接{{else}}允许访问{{end}}</button></div>
{{end}}</form><footer><a href="/">返回温故</a>{{if not .Manage}} · <a href="/oauth/connections">管理授权</a>{{end}}</footer>
{{end}}</main></html>`))

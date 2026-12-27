package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"golang.org/x/oauth2"
)

func mcpRequest(t *testing.T, m *remote, path string, form url.Values, cookies []*http.Cookie, want int) *httptest.ResponseRecorder {
	t.Helper()
	method := "GET"
	if form != nil {
		method = "POST"
	}
	r := httptest.NewRequest(method, m.origin+path, strings.NewReader(form.Encode()))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.Header.Set("Origin", m.origin)
	for _, c := range cookies {
		if c != nil {
			r.AddCookie(c)
		}
	}
	w := httptest.NewRecorder()
	m.ServeHTTP(w, r)
	if w.Code != want {
		t.Fatalf("%s got %d want %d: %.120s", method, w.Code, want, w.Body.String())
	}
	return w
}
func testRemote(t *testing.T, dir string, a *accounts, s *store) *remote {
	t.Helper()
	space := ""
	if s != nil {
		space = s.head.Space
	}
	m, err := openRemote(dir, testOrigin, a, space, randomHex(32), "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { m.auth.Close(); m.index.db.Close() })
	return m
}
func oauthGrant(t *testing.T, m *remote, d device, scope string) url.Values {
	t.Helper()
	verifier := randomHex(32)
	q := url.Values{"response_type": {"code"}, "client_id": {chatClient}, "redirect_uri": {chatRedirect}, "scope": {bothScopes}, "state": {"a+b/c"}, "resource": {testOrigin + "/mcp"}, "code_challenge": {pkce(verifier)}, "code_challenge_method": {"S256"}}
	path := authorizePath + "?" + q.Encode()
	cookies := []*http.Cookie{d.cookie}
	page := mcpRequest(t, m, path, nil, cookies, 200)
	if page.Header().Get("Cache-Control") != "no-store, no-transform" {
		t.Fatal("consent must preserve the account address")
	}
	nonce := regexp.MustCompile(`name="nonce" value="([^"]+)"`).FindStringSubmatch(page.Body.String())
	if len(nonce) != 2 {
		t.Fatal("missing consent")
	}
	data := url.Values{"nonce": {nonce[1]}, "scope_choice": strings.Fields(scope), "action": {"approve"}}
	if m.accounts == nil {
		data.Set("owner_key", m.ownerKey)
	}
	mcpRequest(t, m, path, data, cookies, 403)
	w := mcpRequest(t, m, path, data, append(cookies, page.Result().Cookies()...), 303)
	mcpRequest(t, m, path, data, append(cookies, page.Result().Cookies()...), 409)
	loc, e := url.Parse(w.Header().Get("Location"))
	if e != nil || loc.Query().Get("state") != "a+b/c" || loc.Query().Get("iss") != testOrigin || !strings.HasPrefix(loc.String(), chatRedirect+"?") {
		t.Fatal("invalid callback")
	}
	return url.Values{"client_id": {chatClient}, "redirect_uri": {chatRedirect}, "grant_type": {"authorization_code"}, "code": {loc.Query().Get("code")}, "code_verifier": {verifier}, "resource": {testOrigin + "/mcp"}}
}

type tokenPair struct {
	Access  string `json:"access_token"`
	Refresh string `json:"refresh_token"`
	Scope   string
}

func issue(t *testing.T, m *remote, form url.Values) tokenPair {
	t.Helper()
	var pair tokenPair
	if json.Unmarshal(mcpRequest(t, m, tokenPath, form, nil, 200).Body.Bytes(), &pair) != nil || pair.Access == "" || pair.Refresh == "" {
		t.Fatal("missing token")
	}
	return pair
}
func rpc(t *testing.T, m *remote, token, method string, params object, status int) string {
	t.Helper()
	body, _ := json.Marshal(object{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	r := httptest.NewRequest("POST", m.origin+"/mcp", strings.NewReader(string(body)))
	r.Header.Set("Authorization", "Bearer "+token)
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Accept", "application/json, text/event-stream")
	r.Header.Set("MCP-Protocol-Version", "2025-11-25")
	w := httptest.NewRecorder()
	m.ServeHTTP(w, r)
	if w.Code != status {
		t.Fatalf("RPC %s status %d: %s", method, w.Code, w.Body.String())
	}
	if status == 401 && !strings.Contains(w.Header().Get("WWW-Authenticate"), protectedPath) {
		t.Fatal("no discovery")
	}
	return w.Body.String()
}
func toolCall(t *testing.T, m *remote, tok, name string, args object) string {
	t.Helper()
	raw := rpc(t, m, tok, "tools/call", object{"name": name, "arguments": args}, 200)
	var reply struct {
		Result struct {
			Structured json.RawMessage `json:"structuredContent"`
		}
	}
	if json.Unmarshal([]byte(raw), &reply) != nil || reply.Result.Structured == nil {
		t.Fatalf("%s: %.600s", name, raw)
	}
	return string(reply.Result.Structured)
}
func TestRemoteOAuth(t *testing.T) {
	dir := t.TempDir()
	s, err := openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	m := testRemote(t, dir, nil, s)
	rpc(t, m, m.ownerKey, "tools/list", object{}, 401)
	for _, path := range []string{protectedPath, protectedPath + "/mcp", issuerPath} {
		mcpRequest(t, m, path, nil, nil, 200)
	}
	form := oauthGrant(t, m, device{}, reviewsScope)
	v := form.Get("code_verifier")
	form.Set("code_verifier", randomHex(32))
	mcpRequest(t, m, tokenPath, form, nil, 400)
	form.Set("code_verifier", v)
	form.Set("resource", testOrigin+"/api")
	mcpRequest(t, m, tokenPath, form, nil, 400)
	form.Set("resource", testOrigin+"/mcp")
	pair := issue(t, m, form)
	mcpRequest(t, m, tokenPath, form, nil, 400)
	if pair.Scope != reviewsScope {
		t.Fatal("scope escalation")
	}
	tools := rpc(t, m, pair.Access, "tools/list", object{}, 200)
	if !strings.Contains(tools, "list_reviews") || strings.Contains(tools, "get_note") {
		t.Fatal(tools)
	}
	denial := rpc(t, m, pair.Access, "tools/call", object{"name": "get_note", "arguments": object{"id": 1}}, 200)
	if strings.Contains(denial, "structuredContent") {
		t.Fatal("unapproved access")
	}
	refresh := url.Values{"grant_type": {"refresh_token"}, "client_id": {chatClient}, "refresh_token": {pair.Refresh}}
	next := issue(t, m, refresh)
	rpc(t, m, pair.Access, "tools/list", object{}, 401)
	rpc(t, m, next.Access, "tools/list", object{}, 200)
	mcpRequest(t, m, tokenPath, refresh, nil, 400)
	rpc(t, m, next.Access, "tools/list", object{}, 401)
}

func syncRows(t *testing.T, s *store, changes ...[]any) {
	t.Helper()
	b := Batch{V: 1, Space: s.head.Space, Base: s.head.Rev, Parent: s.head.Tip, ID: fmt.Sprintf("12345678-1234-1234-1234-%012d", s.head.Rev+1)}
	for _, c := range changes {
		raw, _ := json.Marshal(c)
		b.Changes = append(b.Changes, raw)
	}
	raw, _ := json.Marshal(b)
	if err := s.commit(b, raw); err != nil {
		t.Fatal(err)
	}
	s.head.Rev++
	s.head.Tip = b.ID
}
func ratingRow(at int64, ease, kind int) []any {
	return []any{"revlog", at, object{"id": at, "card_id": 51, "ease": ease, "kind": kind, "taken": 500, "ivl": 0, "last_ivl": -60}}
}
func fillLibrary(t *testing.T, s *store, text string) {
	t.Helper()
	at := time.Date(2025, 1, 1, 20, 0, 0, 0, time.UTC).UnixMilli()
	syncRows(t, s, []any{"collection", "config", object{"value": `{"rollover":4}`}},
		[]any{"note_types", 2, object{"data": `{"name":"Basic","kind":"normal","fields":[{"name":"Front"},{"name":"Back"}],"templates":[{"name":"Card 1","ord":0},{"name":"Reverse","ord":1}]}`}},
		[]any{"decks", 1, object{"name": "Tech::AI"}},
		[]any{"knowledge_points", 41, object{"note_type_id": 2, "fields": "<b>" + text + "</b>\x1fA &amp; B<script>hidden()</script>", "sort_field": text, "search_text": normalized(text), "tags": "subject::memory", "mtime": at / 1000}},
		[]any{"review_items", 51, object{"kp_id": 41, "deck_id": 1, "ord": 0, "type": 2, "queue": 2}},
		[]any{"review_items", 52, object{"kp_id": 41, "deck_id": 1, "ord": 1, "type": 0, "queue": -1}},
		ratingRow(at-1, 3, 1), ratingRow(at, 1, 1), ratingRow(at+60000, 3, 2), ratingRow(at+62000, 0, 5))
}
func TestReviewContentIsOptIn(t *testing.T) {
	dir := t.TempDir()
	s, err := openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	fillLibrary(t, s, "RAG <b>甲</b>")
	m := testRemote(t, dir, nil, s)
	for _, scope := range []string{reviewsScope, bothScopes, notesScope} {
		t.Run(scope, func(t *testing.T) {
			token := issue(t, m, oauthGrant(t, m, device{}, scope)).Access
			manifest := rpc(t, m, token, "tools/list", object{}, 200)
			if strings.Contains(manifest, "includeNotes") != (scope == bothScopes) || strings.Contains(manifest, "get_learning_context") != (scope == bothScopes) {
				t.Fatal("tool metadata does not match authorization")
			}
			if scope == notesScope {
				if strings.Contains(manifest, "list_reviews") {
					t.Fatal("review tool exposed without permission")
				}
				return
			}
			filter := object{"timeZone": "Asia/Singapore", "endDate": "2025-01-02", "limit": 1}
			page := toolCall(t, m, token, "list_reviews", filter)
			if strings.Contains(page, "excerpt") || strings.Contains(page, "noteId") || strings.Contains(page, "甲") {
				t.Fatal("default response leaked note content")
			}
			filter["includeNotes"] = true
			if scope == reviewsScope {
				denied := rpc(t, m, token, "tools/call", object{"name": "list_reviews", "arguments": filter}, 200)
				if strings.Contains(denied, "structuredContent") || strings.Contains(denied, "甲") {
					t.Fatal("unexpected content for reviews-only grant")
				}
				return
			}
			var first struct{ NextCursor string }
			if json.Unmarshal([]byte(page), &first) != nil || first.NextCursor == "" {
				t.Fatal("expected next page")
			}
			filter["cursor"] = first.NextCursor
			if strings.Contains(rpc(t, m, token, "tools/call", object{"name": "list_reviews", "arguments": filter}, 200), "structuredContent") {
				t.Fatal("a cursor cannot switch content mode")
			}
			delete(filter, "cursor")
			content := toolCall(t, m, token, "list_reviews", filter)
			if !strings.Contains(content, `"excerpt":"RAG 甲"`) || !strings.Contains(content, `"noteId":41`) || strings.Contains(content, "hidden") {
				t.Fatal("missing or unfiltered excerpt")
			}
		})
	}
}

func TestRemoteLearning(t *testing.T) {
	dir := t.TempDir()
	a, err := openAccounts(dir, testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	defer a.db.Close()
	m := testRemote(t, dir, a, nil)
	first := signedIn(t, a, "register", `{"email":"first@example.org","password":"sample-passphrase"}`)
	second := signedIn(t, a, "register", `{"email":"second@example.org","password":"sample-passphrase"}`)
	s := a.spaces[first.space].collection
	fillLibrary(t, s, "RAG 甲")
	fillLibrary(t, a.spaces[second.space].collection, "乙")
	one := issue(t, m, oauthGrant(t, m, first, bothScopes))
	two := issue(t, m, oauthGrant(t, m, second, notesScope))
	for _, tok := range []string{one.Access, two.Access, one.Access} {
		out := toolCall(t, m, tok, "get_note", object{"id": 41})
		if strings.Contains(out, "甲") != (tok == one.Access) || strings.Contains(out, "乙") != (tok == two.Access) || strings.Contains(out, "hidden") || strings.Contains(out, "suspended") {
			t.Fatal(out)
		}
	}
	notes := toolCall(t, m, one.Access, "search_notes", object{"text": "rag", "deck": "Tech", "tags": []string{"subject"}})
	if !strings.Contains(notes, `"total":1`) {
		t.Fatal(notes)
	}
	period := object{"timeZone": "Asia/Singapore", "endDate": "2025-01-02", "days": 2}
	summary := toolCall(t, m, one.Access, "get_study_summary", period)
	if !strings.Contains(summary, `"activeDays":2`) || !strings.Contains(summary, `"attempts":3`) {
		t.Fatal(summary)
	}
	period["limit"] = 2
	page := toolCall(t, m, one.Access, "list_reviews", period)
	var next struct{ NextCursor string }
	json.Unmarshal([]byte(page), &next)
	if next.NextCursor == "" || strings.Contains(page, "甲") {
		t.Fatal(page)
	}
	period["cursor"] = next.NextCursor
	last := toolCall(t, m, one.Access, "list_reviews", period)
	if strings.Contains(last, "nextCursor") || !strings.Contains(last, "2025-01-01") {
		t.Fatal(last)
	}
	delete(period, "cursor")
	delete(period, "limit")
	period["topics"] = []topic{{Name: "检索", Aliases: []string{"RAG"}}, {Name: "missing"}}
	check := func() string { return toolCall(t, m, one.Access, "get_learning_context", period) }
	out := check()
	for _, want := range []string{`"first":"again"`, `"last":"good"`, `"attempts":2`, `"status":"suspended"`, `"direction":"Reverse"`, `"matches":[]`} {
		if !strings.Contains(out, want) {
			t.Fatal(out)
		}
	}
	at := time.Date(2025, 1, 1, 20, 0, 0, 0, time.UTC).UnixMilli()
	syncRows(t, s, ratingRow(at+70000, 0, 4))
	if out = check(); strings.Contains(out, "again") || !strings.Contains(out, "resetAt") {
		t.Fatal(out)
	}
	syncRows(t, s, []any{"revlog", at + 70000, nil}, []any{"revlog", at, nil})
	if out = check(); strings.Contains(out, "resetAt") || strings.Contains(out, "again") || !strings.Contains(out, "good") {
		t.Fatal(out)
	}
	syncRows(t, s, []any{"knowledge_points", 41, nil})
	if out = check(); strings.Contains(out, "甲") || !strings.Contains(out, `"sourceRevision":4`) {
		t.Fatal(out)
	}
	mcpRequest(t, m, revokePath, url.Values{"client_id": {chatClient}, "token": {one.Access}}, nil, 200)
	rpc(t, m, one.Access, "tools/list", object{}, 401)
	if _, err = m.index.db.ExecContext(context.Background(), "DELETE FROM current_rows"); err == nil {
		t.Fatal("projection modified sync data")
	}
}

// The SDK exercises initialization, protocol negotiation, notifications and
// JSON decoding independently of the direct JSON-RPC fixtures above.
func TestRemoteSDK(t *testing.T) {
	dir := t.TempDir()
	s, err := openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	fillLibrary(t, s, "RAG")
	m := testRemote(t, dir, nil, s)
	pair := issue(t, m, oauthGrant(t, m, device{}, bothScopes))
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Host = strings.TrimPrefix(testOrigin, "https://")
		m.ServeHTTP(w, r)
	}))
	defer server.Close()
	client := mcp.NewClient(&mcp.Implementation{Name: "wengu-test", Version: "1"}, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	httpClient := server.Client()
	httpClient.Transport = &oauth2.Transport{Base: httpClient.Transport, Source: oauth2.StaticTokenSource(&oauth2.Token{AccessToken: pair.Access})}
	session, err := client.Connect(ctx, &mcp.StreamableClientTransport{Endpoint: server.URL + "/mcp", HTTPClient: httpClient}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	intro := session.InitializeResult()
	if intro.ServerInfo.Description == "" || intro.ServerInfo.Title == "" || len(intro.Instructions) > 512 || !strings.Contains(intro.Instructions, "Skip generic") {
		t.Fatal("missing or overly broad discovery metadata")
	}
	tools, err := session.ListTools(ctx, nil)
	if err != nil || len(tools.Tools) != 5 {
		t.Fatalf("tool discovery: %v", err)
	}
	for _, tool := range tools.Tools {
		if tool.Title == "" || tool.Description == "" || tool.Annotations == nil || !tool.Annotations.ReadOnlyHint {
			t.Fatalf("incomplete tool metadata for %s", tool.Name)
		}
	}
	result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "get_note", Arguments: object{"id": 41}})
	if err != nil || result.IsError || result.StructuredContent == nil {
		t.Fatalf("get_note: %v", err)
	}
}

func TestRemoteRouting(t *testing.T) {
	dir := t.TempDir()
	a, err := openAccounts(dir, testOrigin, randomHex(32))
	if err != nil {
		t.Fatal(err)
	}
	defer a.db.Close()
	m := testRemote(t, dir, a, nil)
	for _, test := range []struct {
		relay, origin string
		want          int
	}{
		{"", "", 403}, {a.relay, "https://other.example", 403}, {a.relay, "", 200},
	} {
		r := httptest.NewRequest("GET", "http://localhost"+issuerPath, nil)
		r.Header.Set("X-Wengu-Relay", test.relay)
		r.Header.Set("Origin", test.origin)
		w := httptest.NewRecorder()
		m.ServeHTTP(w, r)
		if w.Code != test.want {
			t.Fatalf("relay response %d, want %d", w.Code, test.want)
		}
	}
	hRelay := m.routes(http.NotFoundHandler())
	for _, tc := range []struct {
		path, secret string
		code         int
	}{
		{issuerPath, "", 403}, {issuerPath, a.relay, 200}, {"/mcp", a.relay, 401}, {"/other", a.relay, 404},
	} {
		r := httptest.NewRequest("GET", "http://localhost/api/agent"+tc.path, nil)
		r.Header.Set("X-Wengu-Relay", tc.secret)
		w := httptest.NewRecorder()
		hRelay.ServeHTTP(w, r)
		if w.Code != tc.code || strings.Contains(w.Body.String(), "/api/agent") {
			t.Fatal("wrong relay response", tc.path, w.Code)
		}
	}
	t.Setenv("WENGU_MCP_ORIGIN", "")
	h := mountRemote(http.NotFoundHandler(), dir, a, "", "")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", testOrigin+issuerPath, nil))
	if w.Code != 404 {
		t.Fatal("MCP unexpectedly enabled")
	}
}

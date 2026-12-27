package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/html"
	"golang.org/x/text/unicode/norm"
)

type noteSearch struct {
	Text   string   `json:"text,omitempty" jsonschema:"Short keywords from the material. All words must occur in the note fields. Omit unrelated chat text."`
	Tags   []string `json:"tags,omitempty" jsonschema:"Known tags only. Each must match a tag or a child tag."`
	Deck   string   `json:"deck,omitempty" jsonschema:"Exact deck name. Includes subdecks."`
	Limit  int      `json:"limit,omitempty" jsonschema:"Return 1 to 50 notes. Default 20."`
	Offset int      `json:"offset,omitempty" jsonschema:"Number of matches to skip. Start at zero."`
}
type noteID struct {
	ID int64 `json:"id" jsonschema:"Note ID such as search_notes.notes[].id or a result’s noteId. Never pass cardId."`
}
type noteRow struct {
	ID           int64
	Type         int64 `json:"note_type_id"`
	Tags, Fields string
	Sort         any `json:"sort_field"`
	Mtime        int64
}
type noteType struct {
	Name, Kind        string
	Fields, Templates []struct {
		Name string
		Ord  int
	}
}
type cardInfo struct {
	ID            int64  `json:"id"`
	Template      string `json:"template"`
	Deck          string `json:"deck"`
	State, Status string `json:"-"`
}

func plain(raw string, n int) string {
	z := html.NewTokenizer(strings.NewReader(raw))
	var b strings.Builder
	for b.Len() < n*4 {
		tok := z.Next()
		if tok == html.ErrorToken {
			break
		}
		switch tok {
		case html.TextToken:
			text := z.Text()
			b.Write(text[:min(len(text), n*4)])
		case html.StartTagToken, html.SelfClosingTagToken, html.EndTagToken:
			tag, _ := z.TagName()
			switch string(tag) {
			case "script", "style":
				if tok == html.StartTagToken {
					z.Next()
				}
			case "p", "br", "div", "li", "td", "tr":
				b.WriteByte(' ')
			case "img", "audio", "video":
				b.WriteString(" [media] ")
			}
		}
	}
	out := []rune(strings.Join(strings.Fields(b.String()), " "))
	if len(out) > n {
		return string(out[:n]) + "…"
	}
	return string(out)
}
func (s *snapshot) row(kind string, id int64, out any) error {
	var raw []byte
	err := s.tx.QueryRowContext(s.ctx, "SELECT value FROM current_rows WHERE space=? AND kind=? AND k=?", s.space, kind, strconv.FormatInt(id, 10)).Scan(&raw)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, out)
}
func (s *snapshot) note(id int64) (noteRow, noteType, error) {
	var n noteRow
	var t noteType
	if err := s.row("knowledge_points", id, &n); err != nil {
		return n, t, err
	}
	n.ID = id
	var model struct{ Data string }
	if err := s.row("note_types", n.Type, &model); err != nil {
		return n, t, err
	}
	err := json.Unmarshal([]byte(model.Data), &t)
	return n, t, err
}
func (s *snapshot) noteCards(id int64, t noteType, limit int) ([]cardInfo, error) {
	rows, err := s.tx.QueryContext(s.ctx, `SELECT c.id,c.ord,c.state,c.queue,coalesce(CAST(d.value AS TEXT)->>'name','')
 FROM temp.cards c LEFT JOIN current_rows d ON d.space=? AND d.kind='decks' AND d.k=CAST(c.deck AS TEXT)
 WHERE c.note=? ORDER BY c.ord,c.id LIMIT ?`, s.space, id, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []cardInfo{}
	for rows.Next() {
		var c cardInfo
		var ord, state, queue int
		if err = rows.Scan(&c.ID, &ord, &state, &queue, &c.Deck); err != nil {
			return nil, err
		}
		c.Template = fmt.Sprintf("#%d", ord+1)
		if t.Kind == "cloze" {
			c.Template = "c" + strconv.Itoa(ord+1)
		} else {
			for _, v := range t.Templates {
				if v.Ord == ord {
					c.Template = v.Name
					break
				}
			}
		}
		c.Status = "active"
		if queue == -1 {
			c.Status = "suspended"
		} else if queue == -2 || queue == -3 {
			c.Status = "buried"
		}
		if state >= 0 && state <= 3 {
			c.State = []string{"new", "learning", "review", "relearning"}[state]
		} else {
			c.State = "unknown"
		}
		out = append(out, c)
	}
	return out, rows.Err()
}
func (s *snapshot) getNote(in noteID) (object, error) {
	n, t, err := s.note(in.ID)
	if err == sql.ErrNoRows {
		return nil, queryError("No such note")
	}
	if err != nil {
		return nil, err
	}
	fields := map[string]string{}
	parts := strings.SplitN(n.Fields, "\x1f", 129)
	if len(parts) > 128 {
		return nil, queryError("Too many fields for remote access")
	}
	for i, v := range parts {
		key := fmt.Sprintf("Field %d", i+1)
		if i < len(t.Fields) {
			key = t.Fields[i].Name
		}
		fields[key] = plain(v, 16000)
	}
	cards, err := s.noteCards(in.ID, t, 201)
	if err != nil {
		return nil, err
	}
	return object{"id": in.ID, "noteType": t.Name, "fields": fields, "tags": strings.Fields(n.Tags), "cards": cards[:min(200, len(cards))], "cardsTruncated": len(cards) > 200, "modifiedAt": time.Unix(n.Mtime, 0).UTC()}, nil
}
func normalized(s string) string {
	return strings.ToLower(norm.NFC.String(strings.Join(strings.Fields(s), " ")))
}
func (s *snapshot) searchNotes(in noteSearch) (object, error) {
	if in.Limit == 0 {
		in.Limit = 20
	}
	if in.Limit < 1 || in.Limit > 50 || in.Offset < 0 || in.Offset > 1000000 || len(in.Tags) > 10 || len(in.Text) > 512 || len(strings.Fields(in.Text)) > 16 {
		return nil, queryError("Invalid search range, terms or tags")
	}
	where := []string{"EXISTS(SELECT 1 FROM temp.cards c WHERE c.note=n.id)"}
	var args []any
	for _, word := range strings.Fields(normalized(in.Text)) {
		where = append(where, "instr(n.text,?)>0")
		args = append(args, word)
	}
	for _, tag := range in.Tags {
		where = append(where, "(instr(' '||lower(n.tags)||' ',?)>0 OR instr(' '||lower(n.tags),?)>0)")
		v := " " + normalized(tag)
		args = append(args, v+" ", v+"::")
	}
	if in.Deck != "" {
		where = append(where, `EXISTS(SELECT 1 FROM temp.cards c JOIN current_rows d ON d.space=? AND d.kind='decks' AND d.k=CAST(c.deck AS TEXT) WHERE c.note=n.id AND instr(lower(CAST(d.value AS TEXT)->>'name')||'::',?)=1)`)
		args = append(args, s.space, normalized(in.Deck)+"::")
	}
	sqlFrom := " FROM temp.notes n WHERE " + strings.Join(where, " AND ")
	var total int
	if err := s.tx.QueryRowContext(s.ctx, "SELECT count(*)"+sqlFrom, args...).Scan(&total); err != nil {
		return nil, err
	}
	rows, err := s.tx.QueryContext(s.ctx, "SELECT n.id"+sqlFrom+" ORDER BY n.mtime DESC,n.id DESC LIMIT ? OFFSET ?", append(args, in.Limit, in.Offset)...)
	if err != nil {
		return nil, err
	}
	ids, err := collectIDs(rows)
	if err != nil {
		return nil, err
	}
	result := []object{}
	for _, id := range ids {
		n, t, e := s.note(id)
		if e != nil {
			return nil, e
		}
		cards, e := s.noteCards(id, t, 201)
		if e != nil {
			return nil, e
		}
		decks := []string{}
		seen := map[string]bool{}
		for _, c := range cards {
			if !seen[c.Deck] {
				seen[c.Deck] = true
				decks = append(decks, c.Deck)
			}
		}
		result = append(result, object{"id": id, "noteType": t.Name, "first": plain(fmt.Sprint(n.Sort), 200), "tags": strings.Fields(n.Tags), "decks": decks, "cards": min(200, len(cards)), "cardsTruncated": len(cards) > 200})
	}
	return object{"total": total, "offset": in.Offset, "notes": result}, nil
}
func collectIDs(rows *sql.Rows) ([]int64, error) {
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

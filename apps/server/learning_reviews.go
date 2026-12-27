package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // the self-hosted scratch image has no zoneinfo files
)

type StudyPeriod struct {
	TimeZone string `json:"timeZone" jsonschema:"Learner's IANA time zone for study-day boundaries, e.g. Asia/Singapore. Use a known zone."`
	Days     int    `json:"days,omitempty" jsonschema:"Number of study days including endDate. Use 1 for a single day or 7 for a week. Default 14, maximum 90."`
	EndDate  string `json:"endDate,omitempty" jsonschema:"Last study day (YYYY-MM-DD), inclusive. Omit for the current study day."`
}
type ReviewFilter struct {
	StudyPeriod
	CardID int64  `json:"cardId,omitempty" jsonschema:"Restrict to one review card ID, distinct from a note ID. Omit for all cards."`
	Limit  int    `json:"limit,omitempty" jsonschema:"Attempts per page, 1 to 100. Default 20."`
	Cursor string `json:"cursor,omitempty" jsonschema:"Pass nextCursor from the previous page with the same filters."`
}

// Register this input only when both notes.read and reviews.read were granted.
type reviewContentFilter struct {
	ReviewFilter
	IncludeNotes bool `json:"includeNotes,omitempty" jsonschema:"Set true only when identifying what was reviewed matters. Adds the current note ID and a short excerpt. Default false."`
}

type studyWindow struct {
	start, end time.Time
	roll       int
}

func (w studyWindow) date(ms int64) string {
	t := time.UnixMilli(ms).In(w.start.Location())
	if t.Hour() < w.roll {
		t = t.AddDate(0, 0, -1)
	}
	return t.Format(time.DateOnly)
}
func (w studyWindow) meta() object {
	return object{"timeZone": w.start.Location().String(), "rolloverHour": w.roll, "from": w.start, "until": w.end}
}
func (s *snapshot) period(p StudyPeriod) (studyWindow, error) {
	var w studyWindow
	loc, err := time.LoadLocation(p.TimeZone)
	if err != nil || p.TimeZone == "" || p.TimeZone == "Local" {
		return w, queryError("Provide an IANA timeZone such as Asia/Singapore")
	}
	if p.Days == 0 {
		p.Days = 14
	}
	if p.Days < 1 || p.Days > 90 {
		return w, queryError("days must be 1 to 90")
	}
	var raw string
	err = s.tx.QueryRowContext(s.ctx, `SELECT CAST(value AS TEXT)->>'value' FROM current_rows WHERE space=? AND kind='collection' AND k='"config"'`, s.space).Scan(&raw)
	if err != nil && err != sql.ErrNoRows {
		return w, err
	}
	var cfg struct{ Rollover *int }
	w.roll = 4
	if json.Unmarshal([]byte(raw), &cfg) == nil && cfg.Rollover != nil && *cfg.Rollover >= 0 && *cfg.Rollover < 24 {
		w.roll = *cfg.Rollover
	}
	t := s.now.In(loc)
	if p.EndDate != "" {
		t, err = time.ParseInLocation(time.DateOnly, p.EndDate, loc)
		if err != nil {
			return w, queryError("endDate must be YYYY-MM-DD")
		}
	} else if t.Hour() < w.roll {
		t = t.AddDate(0, 0, -1)
	}
	w.end = time.Date(t.Year(), t.Month(), t.Day()+1, w.roll, 0, 0, 0, loc)
	w.start = time.Date(t.Year(), t.Month(), t.Day()+1-p.Days, w.roll, 0, 0, 0, loc)
	return w, nil
}

var ratings = []string{"", "again", "hard", "good", "easy"}
var phases = []string{"learning", "review", "relearning", "filtered"}

type review struct {
	at, card, note               int64
	ease, kind, taken, ivl, prev int
}

func (r review) phase() string {
	if r.kind >= 0 && r.kind < len(phases) {
		return phases[r.kind]
	}
	return "other"
}
func interval(v int) object {
	if v < 0 {
		return object{"unit": "seconds", "value": -v}
	}
	return object{"unit": "days", "value": v}
}

// revlog may outlive the note, and also contains administrative actions.
func (s *snapshot) events(w studyWindow, card, before int64, limit int, each func(review)) error {
	q := `SELECT r.id,r.card,c.note,r.ease,r.kind,r.taken,r.ivl,r.prev FROM temp.reviews r
 JOIN temp.cards c ON c.id=r.card JOIN temp.notes n ON n.id=c.note
 WHERE r.ease BETWEEN 1 AND 4 AND r.kind NOT IN(4,5) AND r.id>=? AND r.id<?`
	args := []any{w.start.UnixMilli(), min(before, w.end.UnixMilli(), s.now.UnixMilli()+1)}
	if card != 0 {
		q += " AND r.card=?"
		args = append(args, card)
	}
	if limit > 0 {
		q += " ORDER BY r.id DESC LIMIT ?"
		args = append(args, limit)
	} else {
		q += " ORDER BY r.id"
	}
	rows, err := s.tx.QueryContext(s.ctx, q, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var r review
		if err = rows.Scan(&r.at, &r.card, &r.note, &r.ease, &r.kind, &r.taken, &r.ivl, &r.prev); err != nil {
			return err
		}
		each(r)
	}
	return rows.Err()
}
func (s *snapshot) listReviews(in ReviewFilter) (object, error) {
	return s.reviewsWithNotes(reviewContentFilter{ReviewFilter: in})
}

func (s *snapshot) reviewsWithNotes(in reviewContentFilter) (object, error) {
	if in.IncludeNotes && !scopeAllows(s.scope, notesScope) {
		return nil, queryError("insufficient_scope")
	}
	w, err := s.period(in.StudyPeriod)
	if err != nil {
		return nil, err
	}
	if in.Limit == 0 {
		in.Limit = 20
	}
	if in.CardID < 0 || in.Limit < 1 || in.Limit > 100 {
		return nil, queryError("Invalid cardId or limit")
	}
	before := w.end.UnixMilli()
	cursor := func(at int64) string {
		raw := fmt.Sprintf("%s/%t/%d/%d/%d/%d/%d", s.grantID, in.IncludeNotes, s.rev, in.CardID, w.start.UnixMilli(), w.end.UnixMilli(), at)
		return strconv.FormatInt(at, 10) + "." + digest(raw)
	}
	if in.Cursor != "" {
		a, _, _ := strings.Cut(in.Cursor, ".")
		before, err = strconv.ParseInt(a, 10, 64)
		if err != nil || in.Cursor != cursor(before) {
			return nil, queryError("Invalid cursor or changed library. Restart pagination.")
		}
	}
	result := w.meta()
	items := []object{}
	var last int64
	var noteIDs []int64
	err = s.events(w, in.CardID, before, in.Limit+1, func(r review) {
		if len(items) == in.Limit {
			result["nextCursor"] = cursor(last)
			return
		}
		last = r.at
		if in.IncludeNotes {
			noteIDs = append(noteIDs, r.note)
		}
		items = append(items, object{"cardId": r.card, "at": time.UnixMilli(r.at).UTC(), "studyDate": w.date(r.at), "rating": ratings[r.ease], "phase": r.phase(), "takenMs": r.taken, "interval": interval(r.ivl), "previousInterval": interval(r.prev)})
	})
	if err != nil {
		return nil, err
	}
	// Fetch excerpts only for the returned page and once per distinct note.
	excerpts := map[int64]string{}
	for i, id := range noteIDs {
		if _, ok := excerpts[id]; !ok {
			var n struct {
				Sort any `json:"sort_field"`
			}
			if err := s.row("knowledge_points", id, &n); err != nil {
				return nil, err
			}
			excerpts[id] = plain(fmt.Sprint(n.Sort), 120)
		}
		items[i]["noteId"] = id
		items[i]["excerpt"] = excerpts[id]
	}
	result["reviews"] = items
	return result, nil
}

type tally struct {
	Date     string         `json:"date,omitempty"`
	Attempts int            `json:"attempts"`
	Taken    int64          `json:"takenMs"`
	Ratings  map[string]int `json:"ratings"`
}

func (t *tally) add(r review) {
	if t.Ratings == nil {
		t.Ratings = map[string]int{}
	}
	t.Attempts++
	t.Taken += int64(r.taken)
	t.Ratings[ratings[r.ease]]++
}
func (s *snapshot) studySummary(in StudyPeriod) (object, error) {
	w, err := s.period(in)
	if err != nil {
		return nil, err
	}
	cards := map[int64]struct{}{}
	total := tally{Ratings: map[string]int{}}
	daily := []tally{}
	err = s.events(w, 0, w.end.UnixMilli(), 0, func(r review) {
		d := w.date(r.at)
		if len(daily) == 0 || daily[len(daily)-1].Date != d {
			daily = append(daily, tally{Date: d})
		}
		daily[len(daily)-1].add(r)
		total.add(r)
		cards[r.card] = struct{}{}
	})
	out := w.meta()
	out["totals"] = total
	out["activeDays"] = len(daily)
	out["distinctCards"] = len(cards)
	out["daily"] = daily
	return out, err
}

type topic struct {
	Name    string   `json:"name" jsonschema:"A short concept likely to appear in a card or tag, e.g. 动态规划. Avoid full user messages."`
	Aliases []string `json:"aliases,omitempty" jsonschema:"Up to three synonyms, abbreviations or translations of the same topic, e.g. dynamic programming."`
}

func (t topic) matchedFields(n noteRow, nt noteType) []string {
	aliases := append([]string{t.Name}, t.Aliases...)
	matched := []string{}
	check := func(name, value string) {
		value = normalized(value)
		for _, a := range aliases {
			if strings.Contains(value, normalized(a)) {
				matched = append(matched, name)
				return
			}
		}
	}
	check("tags", n.Tags)
	for i, field := range strings.SplitN(n.Fields, "\x1f", 129) {
		if i >= len(nt.Fields) {
			break
		}
		check(nt.Fields[i].Name, plain(field, 16000))
	}
	return matched
}

type contextFilter struct {
	StudyPeriod
	Topics []topic `json:"topics" jsonschema:"Group 1 to 5 relevant concepts in one call. Avoid speculative topics."`
	Limit  int     `json:"limitPerTopic,omitempty" jsonschema:"Return 1 to 8 candidate cards per topic. Default 3. Check relevance and truncation."`
}
type recallDay struct {
	Date       string `json:"date"`
	First      string `json:"first"`
	FirstPhase string `json:"firstPhase"`
	Last       string `json:"last"`
	Attempts   int    `json:"attempts"`
}

func (s *snapshot) evidence(w studyWindow, n noteRow, c cardInfo) (object, error) {
	var reset int64
	err := s.tx.QueryRowContext(s.ctx, `SELECT coalesce(max(id),0) FROM temp.reviews WHERE card=? AND kind=4 AND ease=0 AND ivl=0`, c.ID).Scan(&reset)
	if err != nil {
		return nil, err
	}
	out := object{"noteId": n.ID, "cardId": c.ID, "excerpt": plain(fmt.Sprint(n.Sort), 160), "direction": c.Template, "status": c.Status, "state": c.State}
	if reset > 0 {
		out["resetAt"] = time.UnixMilli(reset).UTC()
	}
	days := []recallDay{}
	err = s.events(w, c.ID, w.end.UnixMilli(), 0, func(r review) {
		if r.at <= reset {
			return
		}
		date := w.date(r.at)
		if len(days) == 0 || days[len(days)-1].Date != date {
			days = append(days, recallDay{Date: date, First: ratings[r.ease], FirstPhase: r.phase()})
		}
		day := &days[len(days)-1]
		day.Attempts++
		day.Last = ratings[r.ease]
		out["lastRatedAt"] = time.UnixMilli(r.at).UTC()
		if r.at/1000 < n.Mtime {
			out["mayReferToOlderContent"] = true
		}
	})
	out["reviewDays"] = days
	return out, err
}
func (s *snapshot) learningContext(in contextFilter) (object, error) {
	w, err := s.period(in.StudyPeriod)
	if err != nil {
		return nil, err
	}
	if in.Limit == 0 {
		in.Limit = 3
	}
	if in.Limit < 1 || in.Limit > 8 || len(in.Topics) < 1 || len(in.Topics) > 5 {
		return nil, queryError("Provide 1–5 topics and a limitPerTopic of 1–8")
	}
	var topics []object
	for _, t := range in.Topics {
		if len(t.Aliases) > 3 {
			return nil, queryError("Up to three aliases per topic")
		}
		var terms []string
		var args []any
		for _, a := range append([]string{t.Name}, t.Aliases...) {
			a = normalized(a)
			if a == "" || len(a) > 160 {
				return nil, queryError("Provide a short non-empty topic or alias")
			}
			terms = append(terms, "(instr(n.text,?)>0 OR instr(lower(n.tags),?)>0)")
			args = append(args, a, a)
		}
		rows, err := s.tx.QueryContext(s.ctx, "SELECT n.id FROM temp.notes n WHERE EXISTS(SELECT 1 FROM temp.cards WHERE note=n.id) AND ("+strings.Join(terms, " OR ")+") ORDER BY n.mtime DESC,n.id DESC LIMIT ?", append(args, in.Limit+1)...)
		if err != nil {
			return nil, err
		}
		ids, err := collectIDs(rows)
		if err != nil {
			return nil, err
		}
		matches := []object{}
		for _, id := range ids {
			n, nt, err := s.note(id)
			if err != nil {
				return nil, err
			}
			cards, err := s.noteCards(id, nt, in.Limit+1-len(matches))
			if err != nil {
				return nil, err
			}
			matched := t.matchedFields(n, nt)
			for _, c := range cards {
				entry, err := s.evidence(w, n, c)
				if err != nil {
					return nil, err
				}
				entry["matchedFields"] = matched
				matches = append(matches, entry)
			}
			if len(matches) > in.Limit {
				break
			}
		}
		topics = append(topics, object{"name": t.Name, "matches": matches[:min(len(matches), in.Limit)], "truncated": len(matches) > in.Limit})
	}
	out := w.meta()
	out["topics"] = topics
	return out, nil
}

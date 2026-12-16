import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { BrowseQuery, BrowseRow, DeckNode, Id, ItemFilter } from "@wengu/core";

import { currentPage, navigate, useApp } from "../lib/app.tsx";
import { formatNumber, noteSummary } from "../lib/format.ts";
import { useLang, useT, type MessageKey } from "../lib/i18n.ts";
import { deckOptions, Select } from "../ui/Select.tsx";
import { Icon } from "../ui/Icon.tsx";
import { PageHead } from "../ui/PageHead.tsx";
import { VirtualList, type VirtualListHandle } from "../ui/VirtualList.tsx";
import { flattenDecks, NoteEditor } from "./Editor.tsx";

const PAGE = 200;
const ROW_H = 84;
const STATES: ItemFilter[] = ["new", "learning", "review", "due", "suspended", "buried", "flagged"];

interface Filters {
  text: string;
  deckId: Id | null;
  tag: string;
  state: ItemFilter | "";
  noteTypeId: Id | null;
  sort: "created" | "modified" | "sortField";
}

interface BrowseSnapshot {
  filters: Filters;
  selected: Id | null;
  scroll: number;
  active: number;
  focus: "search" | "list";
  caret?: [number, number];
  expanded: boolean;
}

export function Browse(props: { initialDeckId: Id | null; initialNoteId: Id | null }) {
  const { db, drafts, noteTypes, version } = useApp();
  const t = useT();
  const lang = useLang();
  const [entry] = useState(currentPage);
  const [saved] = useState(() => entry.browse as BrowseSnapshot | undefined);
  const [filters, setFilters] = useState<Filters>(saved?.filters ?? { text: "", deckId: props.initialDeckId, tag: "", state: "", noteTypeId: null, sort: "created" });
  const [text, setText] = useState(filters.text);
  const [expanded, setExpanded] = useState(saved?.expanded ?? false);
  const [total, setTotal] = useState<number | null>(null);
  const [pages, setPages] = useState<Map<number, BrowseRow[]>>(new Map());
  const [selected, setSelected] = useState<Id | null>(props.initialNoteId ?? saved?.selected ?? null);
  const [activeIndex, setActiveIndex] = useState(saved?.active ?? -1);
  const [decks, setDecks] = useState<DeckNode[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const loading = useRef(new Set<number>());
  const generation = useRef(0);
  const list = useRef<VirtualListHandle>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void db.deckTree().then((tree) => setDecks(flattenDecks(tree)));
    void db.listTags().then(setTags);
  }, [db, version]);

  const focus = useRef(saved?.focus ?? "search");
  const caret = useRef(saved?.caret);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (total === null || restored.current) return;
    restored.current = true;
    const el = list.current?.element();
    if (!saved || props.initialNoteId !== null) return;
    if (el) el.scrollTop = saved.scroll;
    if (focus.current === "list" && el) el.focus({ preventScroll: true });
    else {
      const input = searchRef.current;
      input?.focus({ preventScroll: true });
      if (caret.current) input?.setSelectionRange(...caret.current);
    }
  }, [total, saved]);

  // Keep the list attached to its history entry without putting searches in URLs.
  useLayoutEffect(() => {
    const el = list.current?.element();
    const input = searchRef.current;
    const remember = () => {
      const scroll = el?.scrollTop ?? saved?.scroll ?? 0;
      entry.browse = { filters: { ...filters, text }, selected, active: activeIndex, scroll, expanded,
        focus: focus.current, caret: caret.current };
    };
    const rememberSearch = () => {
      focus.current = "search";
      caret.current = [input?.selectionStart ?? 0, input?.selectionEnd ?? 0];
      remember();
    };
    const rememberList = () => { focus.current = "list"; remember(); };
    remember();
    el?.addEventListener("scroll", remember);
    el?.addEventListener("focus", rememberList);
    input?.addEventListener("blur", rememberSearch);
    input?.addEventListener("select", rememberSearch);
    return () => {
      el?.removeEventListener("scroll", remember);
      el?.removeEventListener("focus", rememberList);
      input?.removeEventListener("blur", rememberSearch);
      input?.removeEventListener("select", rememberSearch);
    };
  }, [entry, filters, text, selected, activeIndex, total, saved, expanded]);

  const openRow = (id: Id, index: number) => {
    focus.current = "list";
    if (matchMedia("(max-width: 860px)").matches) {
      entry.browse = { filters: { ...filters, text }, selected: null, active: index,
        scroll: list.current?.element()?.scrollTop ?? 0, focus: "list", expanded };
      navigate({ name: "browse", deckId: props.initialDeckId, noteId: id });
      return;
    }
    setActiveIndex(index);
    setSelected(id);
  };

  // A desktop selection becomes a real history entry if the split pane collapses.
  useEffect(() => {
    const narrow = matchMedia("(max-width: 860px)");
    const sync = () => {
      if (narrow.matches && selected !== null && props.initialNoteId === null) {
        entry.browse = { filters: { ...filters, text }, selected: null, active: activeIndex,
          scroll: list.current?.element()?.scrollTop ?? 0, focus: "list", expanded };
        navigate({ name: "browse", deckId: props.initialDeckId, noteId: selected });
      }
    };
    sync();
    narrow.addEventListener("change", sync);
    return () => narrow.removeEventListener("change", sync);
  }, [selected, props.initialNoteId, props.initialDeckId, filters, text, activeIndex, expanded, entry]);

  // Debounced text search.
  useEffect(() => {
    const id = setTimeout(() => setFilters((f) => (f.text === text ? f : { ...f, text })), 150);
    return () => clearTimeout(id);
  }, [text]);

  const query = useMemo<BrowseQuery>(() => {
    const q: BrowseQuery = { sort: { by: filters.sort, direction: filters.sort === "sortField" ? "asc" : "desc" } };
    if (filters.text.trim()) q.text = filters.text.trim();
    if (filters.deckId !== null) q.deckId = filters.deckId;
    if (filters.tag) q.tags = [filters.tag];
    if (filters.state) q.state = filters.state;
    if (filters.noteTypeId !== null) q.noteTypeId = filters.noteTypeId;
    return q;
  }, [filters]);

  const selection = useRef(selected);
  useLayoutEffect(() => { selection.current = selected; }, [selected]);
  const fetchPage = useCallback(
    async (page: number, gen: number) => {
      // The worker runs one request at a time: never queue pages for a query that is no longer shown, and keep at
      // most two in flight (the range effect asks again when they land).
      if (gen !== generation.current || loading.current.has(page) || loading.current.size >= 2) return;
      loading.current.add(page);
      try {
        const checkNoteId = page === 0 ? selection.current ?? undefined : undefined;
        const r = await db.search({ ...query, checkNoteId, offset: page * PAGE, limit: PAGE });
        if (gen !== generation.current) return;
        if (r.noteMatches === false && selection.current === checkNoteId) {
          setSelected(null);
          setActiveIndex(-1);
        }
        setTotal(r.total);
        setPages((m) => new Map(m).set(page, r.rows));
      } finally {
        if (gen === generation.current) loading.current.delete(page);
      }
    },
    [db, query],
  );

  // Keep the restored position on mount and data refresh, but reset stale indices on a new search.
  const previousQuery = useRef(query);
  useEffect(() => {
    if (previousQuery.current !== query) {
      previousQuery.current = query;
      setActiveIndex(-1);
      list.current?.element()?.scrollTo(0, 0);
    }
    const gen = ++generation.current;
    loading.current.clear();
    setPages(new Map());
    void fetchPage(0, gen);
    return () => { generation.current++; };
  }, [fetchPage, version]);

  const onRange = useCallback(
    (start: number, end: number) => {
      for (let p = Math.floor(start / PAGE); p <= Math.floor(Math.max(start, end - 1) / PAGE); p++) {
        if (!pages.has(p)) void fetchPage(p, generation.current);
      }
    },
    [pages, fetchPage],
  );

  const rowAt = (i: number): BrowseRow | undefined => pages.get(Math.floor(i / PAGE))?.[i % PAGE];
  const deckName = useMemo(() => new Map(decks.map((d) => [d.id, d.name])), [decks]);

  const select = (i: number) => {
    if (total === null || i < 0 || i >= total) return;
    list.current?.scrollToIndex(i);
    const r = rowAt(i);
    if (r) openRow(r.id, i);
    else setActiveIndex(i);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target as HTMLElement).isContentEditable)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const hasFilters = filters.deckId !== null || filters.tag || filters.state || filters.noteTypeId !== null || filters.text;

  return (
    <div className={`page page-browse ${selected !== null ? "has-selection" : ""}`}>
      <PageHead title={t("nav.browse")} className="browse-page-head" actions={
        <button type="button" className="btn btn-ghost" onClick={() => navigate({ name: "make", deckId: filters.deckId })} aria-keyshortcuts="A" data-testid="add-note">
          <Icon name="plus" size={17} /> {t("nav.make")} <kbd aria-hidden="true">A</kbd>
        </button>
      } />
      <div className="browse-list-pane" aria-busy={text !== filters.text || !pages.has(0)}>
        <header className="browse-head">
          <div className="search">
            <Icon name="browse" />
            <input
              ref={searchRef}
              type="search"
              className="search-input"
              placeholder={t("browse.search")}
              aria-label={t("browse.search")}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  list.current?.element()?.focus();
                  select(Math.max(0, activeIndex));
                }
              }}
              aria-keyshortcuts="/"
              data-testid="browse-search"
            />
            <kbd aria-hidden="true">/</kbd>
          </div>
          <button className="btn btn-ghost filter-toggle" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
            <Icon name="filter" />{t("browse.openFilters")}
          </button>
          <div className={`filters ${expanded ? "expanded" : ""}`} role="group" aria-label={t("browse.filters")}>
            <Select size="sm" label={t("browse.deck")} data-testid="filter-deck" value={filters.deckId ?? 0}
              options={[{ value: 0, label: t("browse.anyDeck") }, ...deckOptions(decks)]}
              onChange={(v) => setFilters((f) => ({ ...f, deckId: v || null }))} />
            <Select size="sm" label={t("browse.state")} data-testid="filter-state" value={filters.state}
              options={[{ value: "" as ItemFilter | "", label: t("browse.anyState") }, ...STATES.map((s) => ({ value: s, label: t(`browse.state.${s}` as MessageKey) }))]}
              onChange={(v) => setFilters((f) => ({ ...f, state: v }))} />
            <Select size="sm" label={t("browse.noteType")} data-testid="filter-notetype" value={filters.noteTypeId ?? 0}
              options={[{ value: 0, label: t("browse.anyNoteType") }, ...noteTypes.map((n) => ({ value: n.id, label: n.name }))]}
              onChange={(v) => setFilters((f) => ({ ...f, noteTypeId: v || null }))} />
            <Select size="sm" label={t("browse.tag")} data-testid="filter-tag" value={filters.tag}
              options={[{ value: "", label: t("browse.anyTag") }, ...tags.map((tg) => ({ value: tg, label: tg }))]}
              onChange={(v) => setFilters((f) => ({ ...f, tag: v }))} />
            <Select size="sm" label={t("browse.sort")} data-testid="filter-sort" value={filters.sort}
              options={(["created", "modified", "sortField"] as const).map((s) => ({ value: s, label: t(`browse.sort.${s}`) }))}
              onChange={(v) => setFilters((f) => ({ ...f, sort: v }))} />
          </div>
          <div className="browse-meta">
            <span className="muted small" data-testid="browse-count" data-total={total ?? ""}>
              {total === null ? t("common.loading") : t("browse.count", { n: formatNumber(total, lang) })}
            </span>
            <span className="spacer" />
            {hasFilters && (
              <button
                type="button"
                className="btn btn-small btn-quiet"
                onClick={() => {
                  setText("");
                  setFilters((f) => ({ ...f, text: "", deckId: null, tag: "", state: "", noteTypeId: null }));
                }}
              >
                {t("browse.clear")}
              </button>
            )}
          </div>
        </header>
        {total === 0 ? (
          <p className="empty-line">{hasFilters ? t("browse.empty") : t("browse.emptyCollection")}</p>
        ) : (
          <VirtualList
            ref={list}
            className="browse-list"
            count={total ?? 0}
            rowHeight={ROW_H}
            onRange={onRange}
            label={t("browse.results")}
            activeId={activeIndex >= 0 ? `row-${activeIndex}` : undefined}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "j") {
                e.preventDefault();
                select(activeIndex + 1);
              } else if (e.key === "ArrowUp" || e.key === "k") {
                e.preventDefault();
                select(Math.max(0, activeIndex - 1));
              } else if (e.key === "Home") {
                e.preventDefault();
                select(0);
              } else if (e.key === "End" && total) {
                e.preventDefault();
                select(total - 1);
              }
            }}
            renderRow={(i) => {
              const r = rowAt(i);
              if (!r) return <div className="brow brow-skeleton" />;
              const isSel = r.id === selected;
              const summary = noteSummary(r.sortField);
              return (
                <div
                  id={`row-${i}`}
                  role="option"
                  aria-selected={isSel}
                  className={`brow${activeIndex === i ? " is-active" : ""} ${isSel ? "is-selected" : ""} ${r.suspended ? "is-suspended" : ""}`}
                  onClick={() => openRow(r.id, i)}
                  data-testid="browse-row"
                >
                  <span className="brow-main" title={summary}>{summary}</span>
                  <span className="brow-sub">
                    <span className="brow-deck">{(deckName.get(r.deckIds[0] ?? -1) ?? "").split("::").pop()}</span>
                    {drafts.notes.has(r.id) && <span className="unsaved">{t("editor.unsaved")}</span>}
                    <span className="brow-nt">{r.noteTypeName}</span>
                    {r.tags.slice(0, 3).map((tg) => (
                      <span key={tg} className="brow-tag">
                        #{tg}
                      </span>
                    ))}
                  </span>
                  <span className="brow-states">
                    {r.suspended && <span className="badge badge-muted">{t("status.suspended")}</span>}
                    {r.states.map((s) => (
                      <span key={s} className={`state-dot state-${s}`} title={t(`state.${s}` as MessageKey)} />
                    ))}
                  </span>
                </div>
              );
            }}
          />
        )}
      </div>
      <div className="browse-detail">
        {selected !== null ? (
          <>
            <NoteEditor key={selected} noteId={selected} full onDeleted={() => setSelected(null)} />
          </>
        ) : (
          <div className="empty-detail">
            <Icon name="notes" size={36} />
            <p>{t(total === 0 ? "browse.empty" : "browse.select")}</p>
            {total !== 0 && <span className="small">{t("browse.keys")}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

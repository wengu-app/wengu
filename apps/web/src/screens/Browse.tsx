import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { BrowseCounts, BrowseQuery, BrowseRow, DeckNode, Id } from "@wengu/core";

import { currentPage, makeTarget, navigate, useApp } from "../lib/app.tsx";
import { formatNumber, noteSummary } from "../lib/format.ts";
import { useLang, useT, type MessageKey } from "../lib/i18n.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Select } from "../ui/Select.tsx";
import { Icon } from "../ui/Icon.tsx";
import { VirtualList, type VirtualListHandle } from "../ui/VirtualList.tsx";
import { BrowseFilters, LEECH_TAG, type FilterChoice } from "./BrowseFilters.tsx";
import { visibleRoots } from "./Decks.tsx";
import { flattenDecks, NoteEditor } from "./Editor.tsx";

const PAGE = 200;
const ROW_H = 64;
const SORTS = ["created", "modified", "sortField"] as const;

interface Filters extends FilterChoice {
  text: string;
  sort: (typeof SORTS)[number];
}

interface BrowseSnapshot {
  filters: Filters;
  selected: Id | null;
  scroll: number;
  active: number;
  focus: "search" | "list";
  caret?: [number, number];
}

/** One state per row, in words: a note is suspended only when all its cards are, otherwise its most urgent card wins. */
function rowState(r: BrowseRow): "suspended" | "learning" | "review" | "new" | null {
  if (r.suspended) return "suspended";
  if (r.states.includes("learning") || r.states.includes("relearning")) return "learning";
  if (r.states.includes("review")) return "review";
  return r.states.includes("new") ? "new" : null;
}

export function Browse(props: { initialDeckId: Id | null; initialNoteId: Id | null }) {
  const { db, drafts, noteTypes, version } = useApp();
  const t = useT();
  const lang = useLang();
  const [entry] = useState(currentPage);
  const [saved] = useState(() => entry.browse as BrowseSnapshot | undefined);
  const [filters, setFilters] = useState<Filters>(saved?.filters ?? { text: "", deckId: props.initialDeckId, tag: "", state: "", noteTypeId: null, sort: "created" });
  const [text, setText] = useState(filters.text);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [counts, setCounts] = useState<BrowseCounts | null>(null);
  /** The first page of the current query failed: "timeout" when the worker stopped a slow query. */
  const [failure, setFailure] = useState<"timeout" | "error" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pages, setPages] = useState<Map<number, BrowseRow[]>>(new Map());
  const [selected, setSelected] = useState<Id | null>(props.initialNoteId ?? saved?.selected ?? null);
  const [activeIndex, setActiveIndex] = useState(saved?.active ?? -1);
  const [tree, setTree] = useState<DeckNode[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const loading = useRef(new Set<number>());
  const generation = useRef(0);
  const list = useRef<VirtualListHandle>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void db.deckTree().then((d) => setTree(visibleRoots(d)));
    void db.listTags().then(setTags);
  }, [db, version]);
  const decks = useMemo(() => flattenDecks(tree), [tree]);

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
      entry.browse = { filters: { ...filters, text }, selected, active: activeIndex, scroll, focus: focus.current, caret: caret.current };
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
  }, [entry, filters, text, selected, activeIndex, total, saved]);

  const openRow = (id: Id, index: number) => {
    focus.current = "list";
    if (matchMedia("(max-width: 860px)").matches) {
      entry.browse = { filters: { ...filters, text }, selected: null, active: index, scroll: list.current?.element()?.scrollTop ?? 0, focus: "list" };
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
        entry.browse = { filters: { ...filters, text }, selected: null, active: activeIndex, scroll: list.current?.element()?.scrollTop ?? 0, focus: "list" };
        navigate({ name: "browse", deckId: props.initialDeckId, noteId: selected });
      }
    };
    sync();
    narrow.addEventListener("change", sync);
    return () => narrow.removeEventListener("change", sync);
  }, [selected, props.initialNoteId, props.initialDeckId, filters, text, activeIndex, entry]);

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
        if (page === 0) setFailure(null);
      } catch (e) {
        if (gen === generation.current && page === 0) setFailure(e instanceof Error && e.name === "QueryTimeout" ? "timeout" : "error");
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
  }, [fetchPage, version, attempt]);

  // Filter counts after the first page (the worker answers in order), and again whenever the collection changes.
  const listReady = total !== null;
  useEffect(() => {
    if (!listReady) return;
    let live = true;
    db.browseCounts().then((c) => { if (live) setCounts(c); }, () => {});
    return () => { live = false; };
  }, [db, version, listReady]);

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
  const manyTypes = noteTypes.length > 1;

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

  // Add cards (A or the top bar) starts in the deck this list is filtered to.
  useEffect(() => {
    makeTarget.deckId = filters.deckId;
    return () => { makeTarget.deckId = null; };
  }, [filters.deckId]);
  const hasFilters = filters.deckId !== null || filters.tag || filters.state || filters.noteTypeId !== null || filters.text;

  // What the list shows, in words: "日语 / N2 词汇 · 新卡".
  const scope = [
    filters.deckId !== null && (deckName.get(filters.deckId) ?? "").split("::").join(" / "),
    filters.state && t(`browse.state.${filters.state}` as MessageKey),
    filters.tag && (filters.tag === LEECH_TAG ? t("browse.leech") : `#${filters.tag}`),
    filters.noteTypeId !== null && noteTypes.find((nt) => nt.id === filters.noteTypeId)?.name,
  ].filter(Boolean).join(" · ") || t("browse.allNotes");

  const choose = (patch: Partial<FilterChoice>) => setFilters((f) => ({ ...f, ...patch }));
  const filterList = (onChange: (patch: Partial<FilterChoice>) => void) => (
    <BrowseFilters tree={tree} counts={counts} tags={tags} choice={filters} onChange={onChange} />
  );

  return (
    <div className={`page page-browse ${selected !== null ? "has-selection" : ""}`}>
      <aside className="browse-side" aria-label={t("browse.filters")} data-testid="browse-filters">
        <h1 className="page-title browse-side-title">{t("nav.browse")}</h1>
        {filterList(choose)}
      </aside>
      <div className="browse-list-pane" aria-busy={text !== filters.text || !pages.has(0)}>
        <header className="browse-head">
          <h1 className="page-title browse-head-title">{t("nav.browse")}</h1>
          <div className="browse-search">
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
            <button type="button" className="btn btn-ghost filter-toggle" aria-haspopup="dialog" onClick={() => setFiltersOpen(true)} data-testid="filter-toggle">
              <Icon name="filter" />{t("browse.openFilters")}
            </button>
          </div>
          <div className="browse-meta">
            <span className="browse-scope" title={scope}>{scope}</span>
            <span className="browse-count" data-testid="browse-count" data-total={total ?? ""}>
              {failure ? "" : total === null ? t("common.loading") : t("browse.count", { n: formatNumber(total, lang) })}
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
            <Select className="btn btn-quiet btn-small browse-sort" label={t("browse.sort")} data-testid="filter-sort" value={filters.sort}
              options={SORTS.map((s) => ({ value: s, label: t(`browse.sort.${s}`) }))}
              onChange={(v) => setFilters((f) => ({ ...f, sort: v }))}>
              {t("browse.sortBy", { by: t(`browse.sort.${filters.sort}`) })}
              <Icon name="chevronDown" size={14} />
            </Select>
          </div>
        </header>
        {failure ? (
          <div className="browse-error" role="alert" data-testid="browse-error">
            <p>{t(failure === "timeout" ? "browse.timeout" : "browse.loadError")}</p>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => { setFailure(null); setAttempt((a) => a + 1); }}>
              {t("common.retry")}
            </button>
          </div>
        ) : total === 0 ? (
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
              const state = rowState(r);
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
                    {manyTypes && <span className="brow-nt">{r.noteTypeName}</span>}
                    {r.tags.slice(0, 3).map((tg) => (
                      <span key={tg} className="brow-tag">#{tg}</span>
                    ))}
                  </span>
                  {state && (
                    <span className="brow-state" data-queue={state === "suspended" ? undefined : state}>
                      {state === "suspended" ? <Icon name="pause" size={13} /> : <i className="state-dot" />}
                      {t(state === "suspended" ? "status.suspended" : `browse.state.${state}`)}
                    </span>
                  )}
                </div>
              );
            }}
          />
        )}
      </div>
      <div className="browse-detail">
        {selected !== null ? (
          <NoteEditor key={selected} noteId={selected} full onDeleted={() => setSelected(null)} />
        ) : (
          <div className="empty-detail">
            <Icon name="notes" size={36} />
            <p>{t(total === 0 ? "browse.empty" : "browse.select")}</p>
            {total !== 0 && <span className="small">{t("browse.keys")}</span>}
          </div>
        )}
      </div>
      <Dialog open={filtersOpen} title={t("browse.filters")} onClose={() => setFiltersOpen(false)} width="sm" className="browse-filters-dialog">
        {filtersOpen && filterList((patch) => { choose(patch); setFiltersOpen(false); })}
      </Dialog>
    </div>
  );
}


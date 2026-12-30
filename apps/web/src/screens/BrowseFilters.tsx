/**
 * The notes page's filters as a list: all notes, decks (a tree, folded like the home page), states, tags and note
 * types, each with its note count. One choice per group; choosing it again clears it. Shown beside the list on wide
 * screens and in a dialog on narrower ones.
 */
import { useState, type CSSProperties } from "react";
import type { BrowseCounts, DeckNode, Id, ItemFilter } from "@wengu/core";

import { useApp } from "../lib/app.tsx";
import { formatNumber } from "../lib/format.ts";
import { useLang, useT, type Lang, type MessageKey } from "../lib/i18n.ts";
import { updateSettings, useSettings } from "../lib/settings.ts";
import { Icon, type IconName } from "../ui/Icon.tsx";

export interface FilterChoice {
  deckId: Id | null;
  tag: string;
  state: ItemFilter | "";
  noteTypeId: Id | null;
}

/** The tag Anki and Wengu put on notes whose cards keep lapsing. */
export const LEECH_TAG = "leech";
/** Tags shown before “all tags”. */
const TAG_PREVIEW = 24;

type Mark = { queue: "new" | "learning" | "review" } | { icon: IconName };
const STATES: { state: ItemFilter; mark: Mark; rare?: boolean }[] = [
  { state: "due", mark: { icon: "refresh" } },
  { state: "new", mark: { queue: "new" } },
  { state: "learning", mark: { queue: "learning" } },
  { state: "review", mark: { queue: "review" } },
  { state: "suspended", mark: { icon: "pause" } },
  { state: "buried", mark: { icon: "bury" }, rare: true },
  { state: "flagged", mark: { icon: "flag" }, rare: true },
];

export function BrowseFilters(props: {
  tree: DeckNode[];
  counts: BrowseCounts | null;
  tags: string[];
  choice: FilterChoice;
  onChange(patch: Partial<FilterChoice>): void;
}) {
  const t = useT();
  const lang = useLang();
  const { noteTypes } = useApp();
  const settings = useSettings();
  const [allTags, setAllTags] = useState(false);
  const { choice, counts, onChange } = props;
  const none = choice.deckId === null && !choice.tag && !choice.state && choice.noteTypeId === null;

  const decks: { deck: DeckNode; depth: number; collapsed: boolean }[] = [];
  const walk = (nodes: DeckNode[], depth: number) => {
    for (const deck of nodes) {
      const collapsed = settings.collapsedDecks[String(deck.id)] ?? deck.collapsed;
      decks.push({ deck, depth, collapsed });
      if (!collapsed) walk(deck.children, depth + 1);
    }
  };
  walk(props.tree, 0);

  const leech = counts?.leech ?? 0;
  const states = STATES.filter((s) => !s.rare || (counts?.states[s.state] ?? 0) > 0 || choice.state === s.state);
  const tags = props.tags.filter((tg) => tg !== LEECH_TAG || leech === 0);
  const shownTags = allTags || tags.length <= TAG_PREVIEW ? tags : [
    ...tags.slice(0, TAG_PREVIEW),
    ...(choice.tag && tags.indexOf(choice.tag) >= TAG_PREVIEW ? [choice.tag] : []),
  ];

  return (
    <div className="bf" data-testid="filter-list">
      <div className="bf-group">
        <Item pressed={none} label={t("browse.allNotes")} count={counts?.notes} lang={lang} filter="all"
          onClick={() => onChange({ deckId: null, tag: "", state: "", noteTypeId: null })} />
      </div>

      {decks.length > 0 && (
        <section className="bf-group" aria-label={t("browse.deck")}>
          <h2 className="bf-h">{t("browse.deck")}</h2>
          {decks.map(({ deck, depth, collapsed }) => (
            <div className="bf-deck" key={deck.id} style={{ "--d": depth } as CSSProperties}>
              {deck.children.length > 0 ? (
                <button type="button" className="bf-twisty" aria-expanded={!collapsed}
                  aria-label={t(collapsed ? "decks.expand" : "decks.collapse", { name: deck.shortName })}
                  onClick={() => updateSettings((s) => ({ collapsedDecks: { ...s.collapsedDecks, [String(deck.id)]: !collapsed } }))}>
                  <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={14} />
                </button>
              ) : <span className="bf-twisty" aria-hidden="true" />}
              <Item pressed={choice.deckId === deck.id} label={deck.shortName} title={deck.name.split("::").join(" / ")}
                count={counts?.decks[deck.id]} lang={lang} filter={`deck:${deck.id}`}
                onClick={() => onChange({ deckId: choice.deckId === deck.id ? null : deck.id })} />
            </div>
          ))}
        </section>
      )}

      <section className="bf-group" aria-label={t("browse.state")}>
        <h2 className="bf-h">{t("browse.state")}</h2>
        {states.map(({ state, mark }) => (
          <Item key={state} pressed={choice.state === state} mark={mark} label={t(`browse.state.${state}` as MessageKey)}
            count={counts?.states[state]} lang={lang} filter={`state:${state}`}
            onClick={() => onChange({ state: choice.state === state ? "" : state })} />
        ))}
        {(leech > 0 || choice.tag === LEECH_TAG) && (
          <Item pressed={choice.tag === LEECH_TAG} mark={{ icon: "warning" }} label={t("browse.leech")} title={t("browse.leechHint")}
            count={counts?.leech} lang={lang} filter="leech"
            onClick={() => onChange({ tag: choice.tag === LEECH_TAG ? "" : LEECH_TAG })} />
        )}
      </section>

      {tags.length > 0 && (
        <section className="bf-group" aria-label={t("browse.tag")}>
          <h2 className="bf-h">{t("browse.tag")}</h2>
          <div className="bf-tags">
            {shownTags.map((tg) => (
              <button key={tg} type="button" className="chip bf-tag" aria-pressed={choice.tag === tg} title={tg} data-filter={`tag:${tg}`}
                data-testid="filter-item" onClick={() => onChange({ tag: choice.tag === tg ? "" : tg })}>
                {tg}
              </button>
            ))}
            {tags.length > TAG_PREVIEW && (
              <button type="button" className="bf-more" aria-expanded={allTags} onClick={() => setAllTags((v) => !v)}>
                {allTags ? t("browse.fewerTags") : t("browse.allTags", { n: formatNumber(tags.length, lang) })}
              </button>
            )}
          </div>
        </section>
      )}

      {noteTypes.length > 1 && (
        <section className="bf-group" aria-label={t("browse.noteType")}>
          <h2 className="bf-h">{t("browse.noteType")}</h2>
          {noteTypes.map((nt) => (
            <Item key={nt.id} pressed={choice.noteTypeId === nt.id} label={nt.name} count={counts?.noteTypes[nt.id] ?? (counts ? 0 : undefined)}
              lang={lang} filter={`type:${nt.id}`} onClick={() => onChange({ noteTypeId: choice.noteTypeId === nt.id ? null : nt.id })} />
          ))}
        </section>
      )}
    </div>
  );
}

function Item(props: {
  pressed: boolean; label: string; title?: string; count: number | undefined; lang: Lang; mark?: Mark; filter: string; onClick(): void;
}) {
  const { mark } = props;
  return (
    <button type="button" className="bf-item" aria-pressed={props.pressed} title={props.title} onClick={props.onClick}
      data-testid="filter-item" data-filter={props.filter}>
      {mark && (
        <span className="bf-mark" aria-hidden="true" data-queue={"queue" in mark ? mark.queue : undefined}>
          {"queue" in mark ? <i className="bf-dot" /> : <Icon name={mark.icon} size={14} />}
        </span>
      )}
      <span className="bf-name">{props.label}</span>
      {props.count !== undefined && <span className="bf-count">{formatNumber(props.count, props.lang)}</span>}
    </button>
  );
}

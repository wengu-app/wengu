import { accounts, startedKey } from "./lib/account.ts";
import { Account } from "./screens/Account.tsx";
import { useSyncState, useAutoSync } from "./lib/sync.ts";
import { DesktopUpdate } from "./ui/DesktopUpdate.tsx";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Id, WenguClient } from "@wengu/core";

import { AppProvider, backLabel, currentPage, goBack, makeTarget, navigate, parseRoute, routeHash, useApp, useRoute, type Route, type Toast } from "./lib/app.tsx";
import { useAgentBridge } from "./lib/agents.ts";
import { macDesktop, host, useDesktopCommands, useMacAction, useMacMenu } from "./lib/desktop.ts";
import { useLang, useT, type MessageKey } from "./lib/i18n.ts";
import { usePending } from "./lib/agentReview.ts";
import { AgentReview } from "./screens/AgentReview.tsx";
import { Browse } from "./screens/Browse.tsx";
import { DeckNameDialog } from "./screens/DeckNameDialog.tsx";
import { DeckPage } from "./screens/DeckPage.tsx";
import { Decks } from "./screens/Decks.tsx";
import { ExportDialog } from "./screens/ExportDialog.tsx";
import { ImportDialog, isAnkiFile } from "./screens/ImportDialog.tsx";
import { Make } from "./screens/Make.tsx";
import { Review } from "./screens/Review.tsx";
import { Settings } from "./screens/Settings.tsx";
import { Stats } from "./screens/Stats.tsx";
import { Welcome } from "./screens/Welcome.tsx";
import { ShortcutsDialog } from "./ui/Shortcuts.tsx";
import { BrandMark } from "./ui/BrandMark.tsx";
import { Icon, type IconName } from "./ui/Icon.tsx";

export function App({ db }: { db: WenguClient }) {
  const [importState, setImportState] = useState<{ open: boolean; file: File | null; key: number }>({ open: false, file: null, key: 0 });
  const [exportState, setExportState] = useState<{ open: boolean; deckId: Id | null }>({ open: false, deckId: null });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  const onImport = useCallback((file?: File) => {
    if (file) setImportState((s) => ({ open: true, file, key: s.key + 1 }));
    else fileInput.current?.click();
  }, []);
  const onExport = useCallback((deckId?: Id) => setExportState({ open: true, deckId: deckId ?? null }), []);
  useDesktopCommands(onImport, onExport);

  return (
    <AppProvider db={db} onImport={onImport} onExport={onExport} toasts={setToasts}>
      <Shell />
      <AgentBridge />
      <input
        ref={fileInput}
        type="file"
        accept=".wgpkg,.apkg,.colpkg"
        hidden
        data-testid="import-input"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (f) onImport(f);
        }}
      />
      <DropZone onFile={onImport} />
      <ImportDialog
        key={importState.key}
        open={importState.open}
        file={importState.file}
        onClose={() => setImportState((s) => ({ ...s, open: false }))}
      />
      <ExportDialog open={exportState.open} deckId={exportState.deckId} onClose={() => setExportState((s) => ({ ...s, open: false }))} />
      <Toasts toasts={toasts} />
    </AppProvider>
  );
}

function AgentBridge() {
  useAgentBridge();
  useAutoSync();
  return null;
}

const createDeck = { kind: "create" } as const;

function Shell() {
  const route = useRoute();
  const { info, db, changed } = useApp();
  const [creating, setCreating] = useState(false);
  const findPending = useRef(false);
  const t = useT();
  const empty = info.counts.knowledgePoints === 0 && info.counts.decks === 0;
  const [helpOpen, setHelpOpen] = useState(false);
  const focus = route.name === "review";
  const { config, restoring } = useSyncState();
  const [chosen, setChosen] = useState(() => localStorage.getItem(startedKey) === "1");
  const chooseLocal = () => {
    localStorage.setItem(startedKey, "1");
    setChosen(true);
  };
  useEffect(() => {
    if ((!empty || config) && !chosen) chooseLocal();
  }, [chosen, empty, config]);
  const signIn = accounts && !config && ["#/login", "#/register"].includes(location.hash);
  const server = !config && location.hash === "#/server";
  const first = !chosen && !config && empty;
  const gate = signIn || server || (route.name === "decks" && first) || (restoring && route.name !== "settings");

  const detail = signIn || server || route.name === "deck" || route.name === "settings" || route.name === "agent-review" ||
    route.name === "make" || (route.name === "browse" && (route.noteId !== null || route.deckId !== null));
  // Add cards starts in the deck in view: the open deck, or the deck a screen reports (the notes filter).
  const makeRoute = (): Route => {
    const current = parseRoute(location.hash);
    return { name: "make", deckId: current.name === "deck" ? current.deckId : makeTarget.deckId };
  };
  const make = routeHash(makeRoute());
  const lang = useLang();
  useMacMenu(lang, !gate && !focus);
  const focusSearch = () => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="browse-search"]');
    if (!input?.getClientRects().length) return false;
    input.focus();
    input.select();
    return true;
  };
  useMacAction(action => {
    switch (action) {
      case "settings": navigate({ name: "settings" }); break;
      case "newDeck": setCreating(true); break;
      case "make": if (route.name !== "make") navigate(makeRoute()); break;
      case "shortcuts": if (!focus) setHelpOpen(true); break;
      case "find":
        if (route.name === "browse" && focusSearch()) break;
        // A note occupies the whole pane in a narrow window. Reopen its list first.
        findPending.current = true;
        navigate({ name: "browse", deckId: route.name === "browse" ? route.deckId : null, noteId: null });
        break;
    }
  });
  useLayoutEffect(() => {
    if (route.name === "browse" && findPending.current) {
      findPending.current = false;
      focusSearch();
    }
  }, [route]);
  useLayoutEffect(() => {
    const main = document.getElementById("main");
    if (main && !currentPage().top) main.scrollTop = 0;
  }, [route]);
  // Escape also works inside editors. A modal, popover or IME gets first refusal.
  useEffect(() => {
    if (focus) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229) return;
      const tgt = e.target as HTMLElement | null;
      if (document.querySelector("dialog[open], .select-pop, .menu-list") || e.defaultPrevented) return;
      if (e.key === "Escape" && detail) {
        if (tgt instanceof HTMLInputElement && tgt.type === "search" && tgt.value) return;
        e.preventDefault();
        if (!e.repeat) goBack();
        return;
      }
      if (gate || tgt?.matches("input, textarea, select") || tgt?.isContentEditable) return;
      if (e.key === "?") {
        e.preventDefault();
        setHelpOpen(true);
        return;
      }
      if (e.key === "a" && route.name !== "make") {
        e.preventDefault();
        // A key can arrive after a link changed the hash but before the new screen mounted.
        navigate(makeRoute());
        return;
      }
      if (e.key !== "/") return;
      e.preventDefault();
      if (route.name !== "browse") navigate({ name: "browse", deckId: null, noteId: null });
      setTimeout(() => document.querySelector<HTMLInputElement>('[data-testid="browse-search"]')?.focus(), 0);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus, gate, route.name, detail]);

  return (
    <div className={`shell ${focus ? "shell-focus" : gate ? "shell-gate" : "shell-library"} view-${route.name}`} data-desktop={host.shell ? "" : undefined}>
      {!focus && (
        <header className="topbar">
          <nav className="topbar-in" aria-label={t("nav.main")}>
            {detail ? (
              <button type="button" className={`page-back ${gate ? "start-back" : ""}`} onClick={goBack}
                title={`${backLabel(t, first)} (Esc)`} aria-label={backLabel(t, first)} aria-keyshortcuts="Escape" data-testid="page-back">
                <Icon name="arrowLeft" size={20} />
                {/* The text stays short; the destination is in the name and tooltip. */}
                <span>{t("common.back")}</span>
                <kbd aria-hidden="true">Esc</kbd>
              </button>
            ) : <a className={t("app.name") === "Wengu" ? "brand brand-en" : "brand"} href={routeHash({ name: "decks" })} aria-current={route.name === "decks" ? "page" : undefined} aria-label={t("app.name")}>
              {t("app.name") === "Wengu" ? (
                <>
                  <BrandMark inline />
                  <span className="brand-name">engu</span>
                </>
              ) : (
                <>
                  <BrandMark />
                  <span className="brand-name">{t("app.name")}</span>
                </>
              )}
            </a>}
            {!gate && <div className="primary-nav">
              <NavLink route={{ name: "decks" }} icon="decks" label="nav.decks" active={route.name === "decks" || route.name === "deck"} />
              <NavLink route={{ name: "browse", deckId: null, noteId: null }} icon="notes" label="nav.browse" active={route.name === "browse"} />
              <NavLink route={{ name: "stats" }} icon="stats" label="nav.stats" active={route.name === "stats"} />
            </div>}
            {!gate && <div className="topbar-actions">
              {route.name !== "make" && (
                <a className="btn btn-ghost top-make" href={make} aria-keyshortcuts="A" aria-label={t("nav.make")} title={`${t("nav.make")} (A)`}
                  data-testid="add-note" onClick={(e) => { e.preventDefault(); navigate(makeRoute()); }}>
                  <Icon name="plus" size={16} />
                  <span className="btn-text">{t("nav.make")}</span>
                  <kbd aria-hidden="true">A</kbd>
                </a>
              )}
              {route.name !== "agent-review" && <ReviewBadge />}
              <DesktopUpdate />
              <a className="icon-btn top-link" aria-current={route.name === "settings" ? "page" : undefined}
                href="#/settings" aria-label={t("nav.settings")} title={macDesktop ? `${t("nav.settings")} (⌘,)` : t("nav.settings")}><Icon name="settings" size={20} /></a>
            </div>}
          </nav>
        </header>
      )}
      <main className="main" id="main">
        {signIn ? <Account /> : gate ? <Welcome first={first} server={server} chooseLocal={chooseLocal} /> :
          <Screen route={route} empty={empty} />}
      </main>
      {creating && <DeckNameDialog state={createDeck} onClose={() => setCreating(false)} onSubmit={async name => {
        const deckId = await db.createDeck(name);
        setCreating(false);
        await changed();
        navigate({ name: "deck", deckId });
      }} />}
      {helpOpen && <ShortcutsDialog open onClose={() => setHelpOpen(false)} />}
    </div>
  );
}

function NavLink({ route, icon, label, active }: { route: Route; icon: IconName; label: MessageKey; active: boolean }) {
  const t = useT();
  return (
    <a className="nav-link" href={routeHash(route)} aria-current={active ? "page" : undefined}>
      <Icon name={icon} size={19} />{t(label)}
    </a>
  );
}

function Screen({ route, empty }: { route: Route; empty: boolean }) {
  switch (route.name) {
    case "decks":
      return empty ? <Welcome /> : <Decks />;
    case "deck":
      return <DeckPage key={route.deckId} deckId={route.deckId} />;
    case "review":
      return <Review key={String(route.deckId)} deckId={route.deckId} onExit={goBack} />;
    case "browse":
      return <Browse key={routeHash(route)} initialDeckId={route.deckId} initialNoteId={route.noteId} />;
    case "make":
      return <Make key={String(route.deckId)} initialDeckId={route.deckId} />;
    case "stats":
      return <Stats />;
    case "settings":
      return <Settings />;
    case "agent-review":
      return <AgentReview />;
  }
}

/** Agent cards waiting for review: a count in the top bar that opens the review page. */
function ReviewBadge() {
  const t = useT();
  const count = usePending().length;
  if (!count) return null;
  return (
    <a className="btn btn-ghost top-review" href={routeHash({ name: "agent-review" })} data-testid="review-badge"
      title={t("agentReview.badgeTitle", { n: count })} aria-label={t("agentReview.badgeTitle", { n: count })}>
      <Icon name="check" size={16} />
      <span className="btn-text">{t("agentReview.badge")}</span>
      <span className="top-review-count">{count}</span>
    </a>
  );
}

function DropZone({ onFile }: { onFile(f: File): void }) {
  const t = useT();
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const f = Array.from(e.dataTransfer?.files ?? []).find(isAnkiFile) ?? e.dataTransfer?.files[0];
      if (f) onFile(f);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [onFile]);
  if (!over) return null;
  return (
    <div className="dropzone" aria-hidden="true">
      <div className="dropzone-inner">
        <Icon name="import" size={28} />
        <p>{t("import.dropHere")}</p>
      </div>
    </div>
  );
}

function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.message}</span>
          {t.secondary && (
            <button type="button" className="toast-action" onClick={t.secondary.run}>
              {t.secondary.label}
            </button>
          )}
          {t.action && (
            <button type="button" className="toast-action" onClick={t.action.run}>
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

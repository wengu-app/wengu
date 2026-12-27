import { host, type UpdateCheck, type UpdateState } from "../lib/desktop.ts";
import { reviewChatBridge } from "../lib/browserChat.ts";
import { useEffect, useRef, useState } from "react";
import { SyncSection } from "./SyncSection.tsx";
import { agentTag } from "../agent/run.ts";
import { agentName, forgetAgents, useAgents } from "../lib/agents.ts";
import { useKeepAll, usePending } from "../lib/agentReview.ts";
import { routeHash, useApp, usePageScroll } from "../lib/app.tsx";
import { formatDateTime, formatNumber } from "../lib/format.ts";
import { useLang, useT } from "../lib/i18n.ts";
import { updateSettings, useSettings, type LangPref, type ThemePref } from "../lib/settings.ts";
import { Icon } from "../ui/Icon.tsx";
import { maxCardText, type ReviewChatBridge } from "../lib/reviewChat.ts";
import { ChatApiDialog } from "./ChatApiDialog.tsx";
import { useChatAgents } from "../lib/useChatAgents.ts";
import { Select } from "../ui/Select.tsx";
import { modKey, ShortcutsDialog } from "../ui/Shortcuts.tsx";
import { PageHead } from "../ui/PageHead.tsx";

function Segmented<T extends string>(props: { label: string; value: T; options: { value: T; label: string }[]; onChange(v: T): void; testId?: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={props.label} data-testid={props.testId}>
      {props.options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={props.value === o.value} className={props.value === o.value ? "is-on" : ""} onClick={() => props.onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** One setting: its name and a line of explanation on the left, the control on the right. */
function Row(props: { label: string; hint?: string; children?: React.ReactNode; testId?: string }) {
  return (
    <div className="set-row" data-testid={props.testId}>
      <div className="set-text">
        <span className="set-name">{props.label}</span>
        {props.hint && <span className="set-hint">{props.hint}</span>}
      </div>
      {props.children && <div className="set-control">{props.children}</div>}
    </div>
  );
}

/** An on/off setting: a checkbox drawn as a switch. */
export function Switch(props: { label: string; checked: boolean; onChange(v: boolean): void; testId?: string }) {
  return (
    <input type="checkbox" role="switch" className="switch" aria-label={props.label} checked={props.checked} data-testid={props.testId} onChange={(e) => props.onChange(e.target.checked)} />
  );
}

export function Settings() {
  usePageScroll(true);
  const s = useSettings();
  const t = useT();
  const lang = useLang();
  const { info, openImport, openExport } = useApp();
  const n = (v: number) => formatNumber(v, lang);
  const [keysOpen, setKeysOpen] = useState(false);

  return (
    <div className="page page-settings">
      {keysOpen && <ShortcutsDialog open onClose={() => setKeysOpen(false)} />}
      <PageHead title={t("settings.title")} />

      <SyncSection />

      <section className="set-section">
        <h2 className="section-title">{t("settings.appearance")}</h2>
        <Row label={t("settings.theme")}>
          <Segmented<ThemePref>
            label={t("settings.theme")}
            value={s.theme}
            testId="theme-setting"
            onChange={(theme) => updateSettings({ theme })}
            options={[
              { value: "system", label: t("settings.theme.system") },
              { value: "light", label: t("settings.theme.light") },
              { value: "dark", label: t("settings.theme.dark") },
            ]}
          />
        </Row>
        <Row label={t("settings.language")}>
          <Segmented<LangPref>
            label={t("settings.language")}
            value={s.lang}
            testId="lang-setting"
            onChange={(l) => updateSettings({ lang: l })}
            options={[
              { value: "system", label: t("settings.language.system") },
              { value: "zh", label: "中文" },
              { value: "en", label: "English" },
            ]}
          />
        </Row>
      </section>

      <section className="set-section">
        <h2 className="section-title">{t("settings.review")}</h2>
        <Row label={t("settings.cardSize")}>
          <Segmented
            label={t("settings.cardSize")}
            value={s.cardSize}
            testId="card-size"
            options={(["regular", "large", "larger"] as const).map((value) => ({ value, label: t(`settings.${value}`) }))}
            onChange={(cardSize) => updateSettings({ cardSize })}
          />
        </Row>
        <Row label={t("settings.autoplay")} hint={t("settings.autoplayHint")}>
          <Switch label={t("settings.autoplay")} checked={s.autoplay} testId="autoplay-setting" onChange={(autoplay) => updateSettings({ autoplay })} />
        </Row>
        <Row label={t("settings.showIntervals")} hint={t("settings.showIntervalsHint")}>
          <Switch label={t("settings.showIntervals")} checked={s.showIntervals} testId="intervals-setting" onChange={(showIntervals) => updateSettings({ showIntervals })} />
        </Row>
        <Row label={t("keys.title")} hint={t("settings.keysHint")} testId="keys-setting">
          <button type="button" className="btn btn-ghost btn-small" aria-haspopup="dialog" onClick={() => setKeysOpen(true)}>
            {t("settings.keysOpen")}
          </button>
        </Row>
      </section>

      {/* Web uses API keys only. Incoming MCP connections require the desktop shell. */}
      {reviewChatBridge && <ChatSection bridge={reviewChatBridge} />}
      {host.shell?.agent && <AgentSection />}

      <section className="set-section">
        <h2 className="section-title">{t("settings.data")}</h2>
        <Row label={t("settings.transfer")} hint={t("settings.exportHint")}>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => openImport()}>
            <Icon name="import" /> {t("nav.import")}
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => openExport()}>
            <Icon name="export" /> {t("nav.export")}
          </button>
        </Row>
        <Row
          label={t("settings.storageTitle")}
          hint={`${t("settings.storage")} ${t("settings.counts", { notes: n(info.counts.knowledgePoints), cards: n(info.counts.reviewItems), reviews: n(info.counts.reviewLog), media: n(info.counts.media) })}`}
        />
      </section>

      {/* Only the desktop app updates itself; a browser always loads the latest web build. */}
      {host.shell?.checkForUpdates && <UpdateSection />}

      <details className="set-foot">
        <summary>{t("settings.details")}</summary>
        {t("settings.version", { sqlite: info.sqliteVersion, schema: info.schemaVersion, storage: info.storage })}
      </details>
    </div>
  );
}

function ChatSection({ bridge }: { bridge: ReviewChatBridge }) {
  const t = useT();
  const s = useSettings();
  return (
    <section className="set-section" data-testid="chat-settings">
      <h2 className="section-title">{t("chat.settings")}</h2>
      <Row label={t("chat.enabled")} hint={t("chat.enabledHint")}>
        <Switch label={t("chat.enabled")} checked={s.chatEnabled} testId="chat-enabled" onChange={chatEnabled => updateSettings({ chatEnabled })} />
      </Row>
      {s.chatEnabled && <ChatPreferences bridge={bridge} />}
    </section>
  );
}

/** The panel and the main settings page edit the same device preferences. */
export function ChatPreferences({ bridge, onApiChange }: { bridge: ReviewChatBridge; onApiChange?(): void }) {
  const t = useT();
  const s = useSettings();
  const { selected, options, apis, names, missingMessage, loading, refresh } = useChatAgents(bridge);
  const [apiOpen, setApiOpen] = useState(false);
  const [limit, setLimit] = useState(String(s.chatCardLimit));
  const missing = selected && !options.some(o => o.value === selected);
  const current = apis.find(api => api.provider === selected);
  const hint = loading ? t("common.loading") : !selected ? t("chat.none") : missing ? missingMessage(selected)
    : current ? current.baseUrl ?? t("chat.direct", { name: names[current.provider] }) : t("chat.detected");
  const saved = apis.map(api => names[api.provider] + (api.sessionOnly && host.shell ? t("chat.temporary") : "")).join(", ");
  return (
    <>
      {(host.shell || selected) && <Row label={t("chat.default")} hint={hint}>
        {selected && <Select data-testid="chat-default" label={t("chat.default")} className={missing ? "select-btn select-btn-sm" : "chat-default"} size="sm" value={selected}
          options={options} onChange={chatAgent => updateSettings({ chatAgent })}>
          {missing ? <>{t("chat.agent")} <Icon name="chevronDown" size={15} /></> : null}
        </Select>}
        {host.shell && <button type="button" className="icon-btn" disabled={loading} title={t("chat.refresh")} aria-label={t("chat.refresh")} onClick={refresh}>
          <Icon name="refresh" size={16} />
        </button>}
      </Row>}
      <Row label="API Key" hint={saved ? t(host.shell ? "chat.configured" : "chat.webConfigured", { names: saved }) : t("chat.providers")}>
        <button type="button" className="btn btn-small btn-ghost" data-testid="chat-api-manage" disabled={loading}
          aria-haspopup="dialog" onClick={() => setApiOpen(true)}>
          {t(saved ? "chat.manage" : "chat.addApi")}
        </button>
      </Row>
      {apiOpen && <ChatApiDialog bridge={bridge} apis={apis} onClose={changed => {
        setApiOpen(false);
        if (changed) { refresh(); onApiChange?.(); }
      }} />}
      <Row label={t("chat.shortcut")}>
        <Segmented label={t("chat.shortcut")} value={s.chatSendKey} onChange={chatSendKey => updateSettings({ chatSendKey })}
          options={[{ value: "enter", label: "Enter" }, { value: "modEnter", label: modKey("Enter") }]} />
      </Row>
      <Row label={t("chat.limitLabel")} hint={t("chat.limitHint")}>
        <input className="input chat-limit" aria-label={t("chat.limitLabel")} type="number" min={0} max={maxCardText}
          value={limit} onChange={e => {
            const { value, valueAsNumber } = e.currentTarget;
            setLimit(value);
            if (Number.isFinite(valueAsNumber)) updateSettings({ chatCardLimit: Math.min(maxCardText, Math.max(0, Math.floor(valueAsNumber))) });
          }}
          onBlur={() => setLimit(String(s.chatCardLimit))} />
      </Row>
      <label className="chat-instructions">
        <span className="set-name">{t("chat.instructions")}</span>
        <textarea className="input" rows={2} maxLength={2000} placeholder={t("chat.placeholder")} value={s.chatInstructions}
          onChange={e => updateSettings({ chatInstructions: e.currentTarget.value })} />
      </label>
    </>
  );
}

/**
 * Settings → Updates: checks on request and then drives the same download and restart as the top-bar update button,
 * following the shell's update state.
 */
function UpdateSection() {
  const t = useT();
  const desktop = host.shell!;
  const [state, setState] = useState<UpdateState>({ phase: "idle" });
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheck | null>(null);
  useEffect(() => desktop.onCommand((c) => {
    if (c.type === "update") setState(c.state);
  }), [desktop]);

  async function check() {
    setChecking(true);
    setResult(null);
    try {
      setResult(await desktop.checkForUpdates!());
    } catch (error) {
      setResult({ status: "failed", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setChecking(false);
    }
  }

  const phase = state.phase;
  const version = state.phase === "idle" ? "" : state.version;
  const status =
    phase === "available" ? t("settings.updates.available", { version })
    : phase === "downloading" ? t("settings.updates.downloading", { version })
    : phase === "ready" || phase === "installing" ? t("settings.updates.ready", { version })
    : phase === "error" ? t("settings.updates.downloadFailed", { version })
    : result?.status === "latest" ? t("settings.updates.latest")
    : result?.status === "unavailable" ? t("settings.updates.unavailable")
    : result?.status === "failed" ? t("settings.updates.failed", { message: result.message })
    : "";
  const hint = status || t("settings.updates.auto");

  let button: React.ReactNode;
  if (phase === "idle") {
    button = (
      <button type="button" className="btn btn-ghost btn-small" disabled={checking} aria-busy={checking || undefined} onClick={() => void check()}>
        <Icon name="refresh" /> {t(checking ? "settings.updates.checking" : "settings.updates.check")}
      </button>
    );
  } else {
    const solid = phase === "ready" || phase === "installing";
    const busy = phase === "downloading" || phase === "installing";
    const label = phase === "downloading" ? `${t("update.downloading")} ${Math.max(0, Math.min(100, Math.round(state.percent)))}%` : t(`update.${phase}`);
    button = (
      <button type="button" className={`btn btn-small ${solid ? "btn-primary" : "btn-ghost"}`} disabled={busy} aria-busy={busy || undefined}
        onClick={() => desktop.update?.(solid ? "install" : "download")}>
        <Icon name={solid ? "refresh" : phase === "error" ? "warning" : "update"} /> {label}
      </button>
    );
  }

  return (
    <section className="set-section">
      <h2 className="section-title">{t("settings.updates")}</h2>
      <div className="set-row" data-testid="update-setting">
        <div className="set-text">
          <span className="set-name">{desktop.version ? t("settings.updates.current", { version: desktop.version }) : t("settings.updates.app")}</span>
          <span className="set-hint" role="status">{hint}</span>
        </div>
        <div className="set-control">{button}</div>
      </div>
    </section>
  );
}

function AgentSetup() {
  const t = useT();
  const text = useRef<HTMLParagraphElement>(null);
  const prompt = t("settings.agents.prompt");
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (status !== "copied") return;
    const timer = setTimeout(() => setStatus("idle"), 2400);
    return () => clearTimeout(timer);
  }, [status]);
  async function copy() {
    try {
      // Electron denies clipboard permissions. Copy only the selected prompt on this click.
      const selection = window.getSelection();
      if (!selection || !text.current) throw new Error();
      selection.selectAllChildren(text.current);
      if (!document.execCommand("copy")) throw new Error();
      selection.removeAllRanges();
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <div className="agent-setup">
      <p ref={text} className="agent-prompt" data-testid="agent-prompt">{prompt}</p>
      <div className="agent-actions">
        <span className="set-hint" role="status">{t(status === "failed" ? "settings.agents.failed" : "settings.agents.hint")}</span>
        <button type="button" className="btn btn-primary btn-small" onClick={copy} data-testid="agent-copy" aria-live="polite">
          <Icon size={16} name={status === "copied" ? "check" : "copy"} />
          {t(status === "copied" ? "settings.agents.copied" : "settings.agents.copy")}
        </button>
      </div>
    </div>
  );
}

export function AgentSection({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const lang = useLang();
  const s = useSettings();
  const agents = useAgents();
  const pending = usePending();
  const keepAll = useKeepAll();
  const bridge = host.shell?.agent;

  return (
    <section className="set-section" data-testid="agent-settings">
      {!compact && <h2 className="section-title">{t("settings.agents")}</h2>}
      {!bridge ? (
        <p className="set-intro">{t("settings.agents.desktopOnly")}</p>
      ) : (
        <>
          <Row label={t("settings.agents.allow")} hint={t("settings.agents.allowHint")}>
            <Switch label={t("settings.agents.allow")} checked={s.agentAccess} testId="agent-access" onChange={(agentAccess) => updateSettings({ agentAccess })} />
          </Row>
          <Row label={t("settings.agents.review")} hint={t(s.agentReview === "auto" ? "settings.agents.reviewAutoHint" : "settings.agents.reviewAskHint")} testId="agent-review-setting">
            <Segmented<"ask" | "auto">
              label={t("settings.agents.review")}
              value={s.agentReview}
              onChange={(agentReview) => updateSettings({ agentReview })}
              options={[
                { value: "ask", label: t("settings.agents.reviewAsk") },
                { value: "auto", label: t("settings.agents.reviewAuto") },
              ]}
            />
          </Row>
          {pending.length > 0 && (
            <Row label={t("agentReview.badgeTitle", { n: pending.length })} hint={t("settings.agents.pendingHint")}>
              <button type="button" className="btn btn-quiet btn-small" onClick={() => void keepAll()}>{t("agentReview.keepAll")}</button>
              <a className="btn btn-ghost btn-small" href={routeHash({ name: "agent-review" })}>{t("agentReview.open")}</a>
            </Row>
          )}
          {s.agentAccess && <AgentSetup />}
          {agents.length > 0 && (
            <div className="agent-list">
              <h3 className="set-label">{t("settings.agents.seen")}</h3>
              <ul>
                {agents.map((a) => (
                  <li key={a.name} className="agent-row" data-testid="agent-row">
                    <div className="nt-info">
                      <span className="nt-name">
                        {agentName(a)}
                        {a.version && <span className="muted small"> {a.version}</span>}
                      </span>
                      <span className="small muted">
                        {t("settings.agents.activity", { time: formatDateTime(a.lastSeen, lang), added: formatNumber(a.notesAdded, lang), updated: formatNumber(a.notesUpdated, lang) })}
                      </span>
                    </div>
                    <code className="small">{agentTag(a)}</code>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn btn-ghost btn-small" onClick={forgetAgents}>
                {t("settings.agents.forget")}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

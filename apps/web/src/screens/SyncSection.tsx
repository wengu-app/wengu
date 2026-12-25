import { Icon } from "../ui/Icon.tsx";
import { useState } from "react";
import { accounts, auth, hosted, profile, switchProfile } from "../lib/account.ts";
import { useApp } from "../lib/app.tsx";
import { host } from "../lib/desktop.ts";
import { confirmAction, useT } from "../lib/i18n.ts";
import { disconnect, synchronize, useSyncState } from "../lib/sync.ts";
import { serverOrigin } from "../lib/syncTransport.ts";

export function SyncSection({ welcome = false }: { welcome?: boolean }) {
  const t = useT();
  const { db, changed, info, openExport } = useApp();
  const { status, config, time, mediaBytes } = useSyncState();
  const [token, setToken] = useState("");
  const [server, setServer] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const busy = status === "busy" || leaving;
  const localCount = info.counts.reviewItems;
  if (profile) {
    const logout = async () => {
      setLeaving(true);
      setLogoutError(false);
      try {
        if (!await synchronize(db, changed) && !await confirmAction(t, "account.pending", "account.logout")) return;
        const result = await auth("logout", {});
        if (!result.ok) throw new Error("Sign out failed");
        switchProfile(null);
      } catch { setLogoutError(true); }
      finally { setLeaving(false); }
    };
    return (
      <section className="set-section account-sync" data-testid="sync">
        <h2 className="section-title">{t("start.settings")}</h2>
        <div className="set-row">
          <div className="set-text">
            <span className="set-name">{profile.email}</span>
            <span className="set-hint">{mediaBytes == null ? t("start.quotaDefault") : t("start.quota", { n: (mediaBytes / 1_000_000).toFixed(1) })}</span>
            <span className="set-hint" role="status">
              {t(status === "large" || status === "attachmentLarge" ? `account.${status}` : `sync.${status}`, { time: new Date(time).toLocaleTimeString() })}
            </span>
          </div>
          <div className="set-control">
            <button className="btn btn-ghost btn-small" data-testid="sync-now" disabled={busy} onClick={() => void synchronize(db, changed)}>{t("sync.now")}</button>
            <button className="btn btn-quiet btn-small" data-testid="sign-out" disabled={busy} onClick={() => void logout()}>{t("account.logout")}</button>
          </div>
        </div>
        {logoutError && <p role="alert" className="error-text">{t("account.error")}</p>}
      </section>
    );
  }
  return (
    <section className={welcome ? "start-sync" : "set-section sync-section"} id="sync" data-testid="sync">
      {!welcome && <h2 className="section-title">{t("start.settings")}</h2>}
      {!config && !welcome && <div className="set-row">
        <div className="set-text">
          <span className="set-name">{t("start.count", { n: localCount })}</span>
          <span className="set-hint">{t(host.shell ? "start.stored" : "start.storedWeb")}</span>
        </div>
        <div className="set-control">
          {localCount > 0 && <button className="btn btn-ghost btn-small" onClick={() => openExport()}>{t("start.localExport")}</button>}
          {accounts && <a className="btn btn-primary btn-small" href="#/login">{t("start.login")}</a>}
        </div>
      </div>}
      {hosted && !config && <a className="start-link" href="#/server">{t("start.server")}</a>}
      {config ? (
        <div className="set-row">
          <div className="set-text">
            <span className="set-name">{new URL(config.server).host}</span>
            <span className="set-hint" role="status">{t(`sync.${status}`, { time: new Date(time).toLocaleTimeString() })}</span>
          </div>
          <div className="set-control">
            <button className="btn btn-quiet btn-small" disabled={busy} onClick={disconnect}>{t("sync.disconnect")}</button>
            <button className="btn btn-ghost btn-small" data-testid="sync-now" disabled={busy} onClick={() => void synchronize(db, changed)}>
              <Icon name="refresh" size={15} /> {t("sync.now")}
            </button>
          </div>
        </div>
      ) : !hosted && (
        <form className="sync-form" onSubmit={e => {
          e.preventDefault();
          try {
            const origin = serverOrigin(host.shell ? server.trim() : location.origin);
            setInvalid(false);
            void synchronize(db, changed, { server: origin, token: token.trim() }).then(() => setToken(""));
          } catch { setInvalid(true); }
        }}>
          {!welcome && <p className="set-intro">{t(host.shell ? "sync.intro" : "sync.web")}</p>}
          {host.shell && <label className="field">{t("sync.address")}
            <input type="url" className="input" placeholder="https://…" value={server} onChange={e => setServer(e.target.value)} data-testid="sync-url" required />
          </label>}
          <label className="field">
            <span className={welcome ? "sr-only" : undefined}>{t("sync.key")}</span>
            <input type="password" autoComplete="off" className="input" value={token} onChange={e => setToken(e.target.value)}
              placeholder={welcome ? t("sync.key") : undefined} pattern={String.raw`.*\S.*`} data-testid="sync-token" required />
          </label>
          <button className="btn btn-primary" disabled={busy || (!welcome && !token.trim())} data-testid="sync-connect">
            {t(busy ? "sync.busy" : localCount ? "start.send" : "sync.connect")}
          </button>
          {(invalid || status !== "idle" && !busy) && <span className="set-hint" role="alert">{t(invalid ? "sync.invalid" : `sync.${status}`)}</span>}
        </form>
      )}
    </section>
  );
}

import {Starter} from "./Starter.tsx";
import { useState } from "react";
import { connectWengu } from "@wengu/core";
import { accounts, hosted, profile } from "../lib/account.ts";
import { navigate, useApp } from "../lib/app.tsx";
import { host } from "../lib/desktop.ts";
import { confirmAction, opensDialog, useT } from "../lib/i18n.ts";
import { checkEmptyAccount, synchronize, useSyncState } from "../lib/sync.ts";
import { serverOrigin } from "../lib/syncTransport.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon, type IconName } from "../ui/Icon.tsx";
import cards from "../ui/welcome-cards.svg";
import { DeckNameDialog } from "./DeckNameDialog.tsx";
import { AgentSection } from "./Settings.tsx";
import { SyncSection } from "./SyncSection.tsx";

function Choice({ icon, title, hint, primary, action, id }: {
  icon: IconName; title: string; hint: string; primary?: boolean; action(): void; id?: string;
}) {
  return (
    <button type="button" data-testid={id} className={"start-choice" + (primary ? " primary" : "")} onClick={action}>
      <Icon name={icon} size={24} />
      <span><strong>{title}</strong><small>{hint}</small></span>
      <Icon name="chevronRight" size={17} />
    </button>
  );
}

function OpenServer() {
  const t = useT();
  const [invalid, setInvalid] = useState(false);
  return <form className="sync-form" onSubmit={e => {
    e.preventDefault();
    try {
      const origin = serverOrigin(String(new FormData(e.currentTarget).get("server")).trim());
      if (origin === location.origin) throw Error();
      location.assign(origin);
    } catch { setInvalid(true); }
  }}>
    <label className="field">{t("sync.address")}<input className="input" type="url" name="server" required placeholder="https://…" /></label>
    <button className="btn btn-primary">{t("start.otherServer")}</button>
    {invalid && <p role="alert">{t("sync.invalid")}</p>}
  </form>;
}

function CopyLocal() {
  const t = useT();
  const { db, changed, toast } = useApp();
  const { rev, status } = useSyncState();
  const [copying, setCopying] = useState(false);
  const n = Number(localStorage.getItem("wengu.localCount"));
  if (n <= 0 || rev !== 0 || !profile) return null;
  async function copy() {
    if (!await confirmAction(t, "start.confirm", "action.copy")) return;
    setCopying(true);
    const worker = new Worker(new URL("../db.worker.ts", import.meta.url), { type: "module" });
    try {
      const source = await connectWengu(worker, {});
      let archive: Blob;
      try {
        archive = await source.exportWgpkg({ scope: "backup", includeScheduling: true, includeMedia: true });
      } finally { await source.close(); }
      if (!await checkEmptyAccount(db, changed)) throw Error();
      const { knowledgePoints, decks } = (await db.info()).counts;
      if (knowledgePoints || decks) throw Error();
      const result = await db.importWgpkg(archive);
      await changed(true);
      if (result.warnings.length) toast(result.warnings.join(" · "));
      await synchronize(db, changed);
    } catch { toast(t("start.copyError")); }
    finally { worker.terminate(); setCopying(false); }
  }
  return <button className="btn btn-ghost" data-testid="copy-local" disabled={copying || status === "busy"} onClick={copy}>{t("start.copy", { n })}</button>;
}

const create = { kind: "create" } as const;
export function Welcome({ first = false, server = false, chooseLocal }: {
  first?: boolean; server?: boolean; chooseLocal?(): void;
}) {
  const { db, changed, openImport } = useApp();
  const t = useT();
  const [setup, setSetup] = useState(false);
  const [creating, setCreating] = useState(false);
  const { config, restoring, status } = useSyncState();
  const pending = status === "busy" || status === "idle";
  const local = <Choice icon="device" title={t("start.local")} hint={t("start.localHint")} id="start-local" action={() => {
    chooseLocal?.();
    navigate({ name: "decks" }, true);
  }} />;
  return (
    <div className="start-page" data-testid="welcome">
      <div className="start-inner">
        <img className="start-art" src={cards} alt="" width="190" height="101" />
        {restoring ? <>
          <h1>{t(pending ? "start.loading" : "start.failed")}</h1>
          {pending ? <p role="status">{t("start.fetch")}</p> : <>
            <p role="alert">{t(`sync.${status}`)}</p>
            <button className="btn btn-primary" onClick={() => void synchronize(db, changed)}>{t("common.retry")}</button>
            <a className="start-link" href="#/settings">{t("start.settings")}</a>
          </>}
        </> : server || (first && !accounts) ? <>
          <h1>{t(server ? "start.server" : "start.title")}</h1>
          <p>{t(hosted ? "start.serverWeb" : host.shell ? "start.serverHint" : "start.selfHint")}</p>
          {hosted ? <OpenServer /> : <SyncSection welcome />}
          {!server && local}
        </> : first ? <>
          <h1>{t("start.title")}</h1>
          <p>{t("start.intro")}</p>
          <Choice primary id="start-login" icon="cloud" title={t("start.login")} hint={t("start.loginHint")} action={() => location.hash = "#/login"} />
          {local}
          <a className="start-link" href="#/server">{t("start.server")}</a>
        </> : <>
          <h1>{t("start.first")}</h1>
          <p>{t(config ? "start.synced" : host.shell ? "start.stored" : "start.storedWeb")}</p>
          <CopyLocal />
          <Choice primary icon="edit" id="welcome-create-deck" title={t("start.make")} hint={t("start.makeHint")} action={() => setCreating(true)} />
          <Choice icon="import" title={t("start.import")} hint={t("start.importHint")} action={() => openImport()} />
          {!config && <a className="start-link" href={accounts ? "#/login" : "#/server"}>{t("start.existing")}</a>}
          {host.shell?.agent && <button className="start-link" onClick={() => setSetup(true)}>{opensDialog(t("start.agent"))}</button>}
          <DeckNameDialog state={creating ? create : null} onClose={() => setCreating(false)} onSubmit={async name => {
            const deckId = await db.createDeck(name);
            setCreating(false);
            navigate({ name: "make", deckId });
            await changed();
          }} />
          <Dialog open={setup} title={t("start.agent")} onClose={() => setSetup(false)}><AgentSection compact /></Dialog>
        </>}
        {import.meta.env.DEV&&<Starter/>}
      </div>
    </div>
  );
}

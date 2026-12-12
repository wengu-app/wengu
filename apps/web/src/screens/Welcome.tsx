import { profile } from "../lib/account.ts";
import { useSyncState } from "../lib/sync.ts";
import { host } from "../lib/desktop.ts";
import { useState } from "react";
import { navigate, routeHash, useApp } from "../lib/app.tsx";
import { useT } from "../lib/i18n.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/Icon.tsx";
import { CreateDeckButton } from "./DeckNameDialog.tsx";
import { AgentSection } from "./Settings.tsx";
import { SyncSection } from "./SyncSection.tsx";

export function Welcome() {
  const { openImport } = useApp();
  const t = useT();
  const [setup, setSetup] = useState(false);
  const { config, status, time } = useSyncState();
  if (profile && !time && (status === "idle" || status === "busy")) {
    return <div className="boot" aria-busy="true"><p className="boot-text">{t("sync.busy")}</p></div>;
  }
  const hasAgent = !!host.shell?.agent;
  const web = !host.shell;
  const createDeck = (
    <CreateDeckButton
      className={web ? "btn btn-quiet" : "btn btn-ghost btn-small"}
      testId="welcome-create-deck"
      onCreated={(deckId) => navigate({ name: "make", deckId })}
    />
  );
  return (
    <div className={web ? "welcome welcome-web" : "welcome"} data-testid="welcome">
      <div className="welcome-inner">
        <header className="welcome-head">
          <h1 className="welcome-title">{t(web ? "welcome.start" : "welcome.title")}</h1>
          {!web && createDeck}
        </header>
        {web && <SyncSection welcome />}
        <div className="welcome-options">
          <section className="welcome-option">
            <Icon name="import" size={28} />
            <h2>{t(web ? "welcome.importFile" : "welcome.import")}</h2>
            <p>{t(web ? "welcome.importFileHint" : "welcome.importHint")}</p>
            <button type="button" className="btn btn-ghost" onClick={() => openImport()}>{t("welcome.pick")}</button>
          </section>
          <section className="welcome-option">
            <Icon name="edit" size={28} />
            <h2>{t(web ? "welcome.firstCard" : "welcome.make")}</h2>
            <p>{t(hasAgent ? "welcome.agentHint" : "welcome.makeHint")}</p>
            <div className="welcome-actions">
              {hasAgent && <button type="button" className="btn btn-primary" onClick={() => setSetup(true)}>{t("welcome.connect")}</button>}
              <a className="btn btn-ghost" href={routeHash({ name: "make", deckId: null })}>{t("welcome.manual")}</a>
              {web && createDeck}
            </div>
          </section>
        </div>
        {!web && !config && <a className="btn btn-quiet welcome-sync" href="#/settings"><Icon name="refresh" size={16} />{t("sync.existing")}</a>}
      </div>
      <Dialog open={setup} title={t("welcome.connect")} onClose={() => setSetup(false)}>
        <AgentSection compact />
      </Dialog>
    </div>
  );
}

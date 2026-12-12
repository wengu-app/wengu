import { useEffect, useState } from "react";
import type { DeckNode, Id } from "@wengu/core";
import { useApp } from "../lib/app.tsx";
import { useT } from "../lib/i18n.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/Icon.tsx";

const create = { kind: "create" } as const;

export function CreateDeckButton({ onCreated, className, testId }: {
  onCreated(id: Id): void;
  className: string;
  testId: string;
}) {
  const t = useT();
  const { db, changed } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} data-testid={testId}>
        <Icon name="plus" size={15} /> {t("decks.create")}
      </button>
      <DeckNameDialog
        state={open ? create : null}
        onClose={() => setOpen(false)}
        onSubmit={async (name) => {
          const id = await db.createDeck(name);
          setOpen(false);
          onCreated(id);
          await changed();
        }}
      />
    </>
  );
}

export function DeckNameDialog(props: {
  state: { kind: "create" } | { kind: "rename"; deck: DeckNode } | null;
  onClose(): void;
  onSubmit(name: string): Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { state } = props;
  useEffect(() => {
    setName(state?.kind === "rename" ? state.deck.name : "");
    setError(null);
  }, [state]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = name.trim();
    if (!v || busy) return;
    setBusy(true);
    try {
      await props.onSubmit(v);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!state} locked={busy} title={t(state?.kind === "rename" ? "decks.renameTitle" : "decks.createTitle")} onClose={props.onClose} width="sm">
      <form onSubmit={submit} className="form">
        <label className="field">
          <span className="field-label">{t("decks.nameLabel")}</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          <span className="field-hint">{t("decks.nameHint")}</span>
        </label>
        {error && <p className="error-text">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={props.onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
            {t(state?.kind === "rename" ? "common.rename" : "common.create")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

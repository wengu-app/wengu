import { useMemo, useState } from "react";
import type { KnowledgePoint } from "@wengu/core";

import { chatEditDiff } from "../lib/chatEditDiff.ts";
import { chatOriginal, type CardEdit, type ChatEditAction } from "../lib/chatFields.ts";
import { useT } from "../lib/i18n.ts";
import { Icon } from "../ui/Icon.tsx";

function Comparison({ front, diff }: { front: boolean; diff: ReturnType<typeof chatEditDiff> }) {
  const t = useT();
  const append = diff.kind === "append";
  return (
    <section className="chat-edit-pair" data-kind={diff.kind}>
      <div className={append ? "chat-edit-retained" : "chat-edit-old"}>
        <h4><Icon name={append ? "equal" : "minus"} size={15} />{t(front ? "chat.originalFront" : "chat.originalBack")}</h4>
        <p dir="auto">{diff.before.map((part, i) => part.changed ? <del key={i}>{part.text}</del> : part.text)}</p>
      </div>
      <div className="chat-edit-new">
        <h4><Icon name="plus" size={15} />{t(append ? "chat.added" : front ? "chat.newFront" : "chat.newBack")}</h4>
        <p dir="auto">{diff.after.map((part, i) => part.changed ? <mark key={i}>{part.text}</mark> : part.text)}</p>
      </div>
    </section>
  );
}

export type EditView = "compare" | "preview" | "keep";

export function ChatEditPreview({ edit, current, mode, setMode, disabled, undoStepId, onChange }: {
  edit: CardEdit;
  current: KnowledgePoint;
  mode: EditView;
  setMode(mode: EditView): void;
  disabled: boolean;
  undoStepId: number | null;
  onChange(action: ChatEditAction): Promise<string | null>;
}) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const { base, changes } = edit;
  const rows = useMemo(() => changes.map(({ side, index, text }) => {
    const original = chatOriginal(base.fields[index]!);
    return { side, text, original, diff: chatEditDiff(original, text) };
  }), [base, changes]);
  const applied = changes.every(c => current.fields[c.index] === c.html);
  const editing = !applied && mode !== "keep";
  // Undo reloads the original fields into a fresh object. Other edits must invalidate this suggestion.
  const stale = current.id !== base.id || current.guid !== base.guid || current.noteTypeId !== base.noteTypeId ||
    current.fields.length !== base.fields.length || current.fields.some((field, i) => field !== base.fields[i]);
  const rich = changes.some(c => /<[a-z]/i.test(base.fields[c.index]!.replace(/<br\s*\/?>/gi, "")));
  const applyLabel = changes.length > 1 ? "chat.applyBoth" : changes[0]!.side === "front" ? "chat.applyFront" : "chat.applyBack";

  async function apply() {
    const fields = [...base.fields];
    for (const change of changes) fields[change.index] = change.html;
    setError(await onChange({ fields }));
  }

  async function undo() {
    if (undoStepId === null) return;
    const message = await onChange({ undoStepId });
    setError(message);
    if (!message) setMode("compare");
  }

  return (
    <article className="chat-edit">
      <div className="chat-edit-head">
        <h3><Icon name={editing ? "edit" : "card"} size={18} />
          {t(editing ? "chat.editTitle" : applied ? "chat.updatedCard" : "chat.originalCard")}
        </h3>
        {editing && <div className="chat-edit-tabs" role="group" aria-label={t("chat.editTitle")}>
          <button type="button" aria-pressed={mode === "compare"} onClick={() => setMode("compare")}>{t("chat.compare")}</button>
          <button type="button" aria-pressed={mode === "preview"} onClick={() => setMode("preview")}>{t("chat.preview")}</button>
        </div>}
      </div>
      {rows.map(({ side, text, original, diff }) => editing && mode === "compare"
        ? <Comparison key={side} front={side === "front"} diff={diff} />
        : <section key={side} className="chat-edit-final" data-side={side}>
            <h4>{t(side === "front" ? "chat.front" : "editor.side.answer")}</h4>
            <p dir="auto">{applied || mode === "preview" ? text : original}</p>
          </section>)}
      {rich && editing && !stale && <p className="small muted">{t("chat.editPlain")}</p>}
      {error && <p role="alert" className="error-text">{error}</p>}
      <div className="chat-edit-actions">
        {applied ? <>
          <span role="status" className="chat-edit-applied" data-testid="chat-edit-applied">
            <Icon name="check" size={15} />{t(changes.length > 1 ? "chat.appliedBoth" : "chat.applied")}
          </span>
          {undoStepId !== null && <button type="button" className="btn btn-quiet btn-small" disabled={disabled}
            onClick={() => void undo()}><Icon name="undo" size={15} />{t("common.undo")}</button>}
        </> : !editing ? <>
          <span role="status" className="muted"><Icon name="check" size={15} />{t("chat.kept")}</span>
          <button type="button" className="btn btn-quiet btn-small" onClick={() => setMode("compare")}>{t("chat.reopen")}</button>
        </> : stale ? <span className="muted">{t("chat.editStale")}</span> : <>
          <button type="button" className="btn btn-quiet btn-small" disabled={disabled}
            onClick={() => { setError(null); setMode("keep"); }}>{t("chat.keep")}</button>
          <button type="button" data-testid="chat-edit-apply" className="btn btn-primary btn-small" disabled={disabled}
            onClick={() => void apply()}><Icon name="check" size={15} />{t(applyLabel)}</button>
        </>}
      </div>
    </article>
  );
}

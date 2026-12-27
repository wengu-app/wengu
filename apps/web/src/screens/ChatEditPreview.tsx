import { useState } from "react";
import type { KnowledgePoint } from "@wengu/core";

import type { CardEdit } from "../lib/chatFields.ts";
import { useT } from "../lib/i18n.ts";
import { htmlToPlain } from "../lib/typeans.ts";
import { Icon } from "../ui/Icon.tsx";

export function ChatEditPreview({ edit, current, disabled, onApply }: {
  edit: CardEdit;
  current: KnowledgePoint;
  disabled: boolean;
  onApply(fields: string[]): Promise<string | null>;
}) {
  const t = useT();
  const [original, setOriginal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { base, changes } = edit;
  const applied = changes.every(c => current.fields[c.index] === c.html);
  const rich = changes.some(c => /<[a-z]/i.test(base.fields[c.index]!.replace(/<br\s*\/?>/gi, "")));
  const applyLabel = changes.length > 1 ? "chat.applyBoth" : changes[0]!.side === "front" ? "chat.applyFront" : "chat.applyBack";

  async function apply() {
    const fields = [...base.fields];
    for (const change of changes) fields[change.index] = change.html;
    setError(await onApply(fields));
  }

  return (
    <div className="chat-edit">
      {changes.map(({ side, index, text }) => (
        <div key={side}>
          <h3><Icon name="card" size={16} />{t(side === "front" ? "chat.newFront" : "chat.newBack")}</h3>
          {original && <p className="chat-edit-original" dir="auto">{htmlToPlain(base.fields[index]!)}</p>}
          <p dir="auto">{text}</p>
        </div>
      ))}
      {rich && !applied && <p className="small muted">{t("chat.editPlain")}</p>}
      {error && !applied && <p role="alert" className="error-text">{error}</p>}
      <div className="chat-edit-actions">
        <button type="button" className="btn btn-quiet btn-small" aria-expanded={original} onClick={() => setOriginal(!original)}>
          {t(original ? "chat.hideOriginal" : "chat.showOriginal")}
        </button>
        {applied ? <span className="chat-edit-applied" data-testid="chat-edit-applied"><Icon name="check" size={15} />{t("chat.applied")}</span>
          : current !== base ? <span className="muted">{t("chat.editStale")}</span>
          : <button type="button" data-testid="chat-edit-apply" className="btn btn-primary btn-small" disabled={disabled}
              onClick={() => void apply()}>{t(applyLabel)}</button>}
      </div>
    </div>
  );
}

import { useT, type MessageKey } from "../lib/i18n.ts";
import { Icon } from "../ui/Icon.tsx";

function suggestion(operation: "import" | "export", detail?: string): MessageKey {
  if (detail === undefined) return "import.wrongType";
  if (/QuotaExceededError|quota exceeded|disk (?:is )?full|SQLITE_FULL|no space left/i.test(detail)) return "transfer.space";
  if (operation === "import") {
    return /invalid zip|not an Anki package|collection\.anki|truncated|corrupt/i.test(detail) ? "import.unreadable" : "import.retry";
  }
  if (/缺少互动作品数据|缺少附件 [a-f0-9]{64}/.test(detail)) return "export.missingAssets";
  return /ZIP64|package would exceed/i.test(detail) ? "export.large" : "export.retry";
}

export function TransferError({ operation, detail }: { operation: "import" | "export"; detail?: string }) {
  const t = useT();
  return (
    <div className="callout callout-error" role="alert">
      <Icon name="warning" />
      <div>
        <p className="strong">{t(`${operation}.failed`)}</p>
        <p className="muted small">{t(suggestion(operation, detail))}</p>
        {detail && <details className="small muted break">
          <summary>{t("boot.details")}</summary>
          {detail}
        </details>}
      </div>
    </div>
  );
}

import { useId, useState } from "react";
import { host } from "../lib/desktop.ts";
import { useT } from "../lib/i18n.ts";
import {
  chatApis, isChatApi, normalizeApiBaseUrl,
  type ChatApi, type ChatApiStatus, type ChatConfigError, type ReviewChatBridge,
} from "../lib/reviewChat.ts";
import { updateSettings, useSettings } from "../lib/settings.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Select } from "../ui/Select.tsx";

const models: Record<ChatApi, string> = {
  openai: "gpt-5-mini",
  anthropic: "claude-haiku-5-5",
  google: "gemini-3.1-flash-lite",
  openrouter: "openai/gpt-5-mini",
  compatible: "",
};

interface Props {
  bridge: ReviewChatBridge;
  apis: ChatApiStatus[];
  onClose(changed: boolean): void;
}

export function ChatApiDialog({ bridge, apis, onClose }: Props) {
  const t = useT();
  const form = useId();
  const { chatAgent } = useSettings();
  const initial = isChatApi(chatAgent) ? chatAgent : apis[0]?.provider ?? "openai";
  const [provider, setProvider] = useState<ChatApi>(initial);
  const saved = apis.find(api => api.provider === provider);
  const [model, setModel] = useState(saved?.model ?? models[provider]);
  const [baseUrl, setBaseUrl] = useState(saved?.baseUrl ?? "");
  const [key, setKey] = useState("");
  const [error, setError] = useState<ChatConfigError | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const options = (Object.keys(chatApis) as ChatApi[]).map(value =>
    ({ value, label: value === "compatible" ? t("chat.compatible") : chatApis[value] }));
  const url = provider === "compatible" ? normalizeApiBaseUrl(baseUrl) : undefined;
  const reuse = saved && saved.baseUrl === url;

  function choose(next: ChatApi) {
    const entry = apis.find(api => api.provider === next);
    setProvider(next);
    setModel(entry?.model ?? models[next]);
    setBaseUrl(entry?.baseUrl ?? "");
    setKey("");
    setError(null);
  }

  async function submit() {
    if (busy) return;
    if (!removing) {
      if (url === null) return setError("apiUrl");
      if (!key.trim() && !reuse) return setError("apiKey");
      if (!model.trim()) return setError("apiModel");
    }
    setBusy(true);
    try {
      const failure = removing ? await bridge.removeApi(provider) :
        await bridge.saveApi({ provider, model: model.trim(), key: key.trim(), baseUrl: url ?? undefined });
      if (failure) return setError(failure);
      if (!removing) updateSettings({ chatAgent: provider });
      onClose(true);
    } catch {
      setError("apiStorage");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open width="sm" title={t(removing ? "chat.removeApi" : "chat.apiTitle")} locked={busy} onClose={() => onClose(false)}
      footer={<>
        {saved && !removing && <button type="button" className="btn btn-ghost btn-danger" disabled={busy}
          data-testid="api-remove" onClick={() => { setRemoving(true); setError(null); }}>{t("common.delete")}</button>}
        <span className="spacer" />
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => {
          if (removing) { setRemoving(false); setError(null); }
          else onClose(false);
        }}>{t("common.cancel")}</button>
        <button type="submit" form={form} data-testid={removing ? "api-confirm-remove" : "api-save"}
          className={removing ? "btn btn-danger-solid" : "btn btn-primary"} disabled={busy}>
          {t(removing ? "common.delete" : "chat.useApi")}
        </button>
      </>}>
      <form id={form} className="form chat-api-form" autoComplete="off" onSubmit={e => { e.preventDefault(); void submit(); }}>
        {removing ? <p>{t("chat.removeConfirm", { name: options.find(o => o.value === provider)!.label })}</p> : <>
          <div className="field">
            <span className="set-name">{t("chat.provider")}</span>
            <Select label={t("chat.provider")} data-testid="api-provider" value={provider} options={options} onChange={choose} disabled={busy} />
          </div>
          {provider === "compatible" && (
            <label className="field">
              <span className="set-name">Base URL</span>
              <input className="input" data-testid="api-base-url" value={baseUrl} spellCheck={false} autoCapitalize="off"
                maxLength={2048} placeholder="https://api.example.com/v1" onChange={e => {
                  setBaseUrl(e.currentTarget.value);
                  setKey("");
                  setError(null);
                }} />
              <span className="set-hint">{t(host.shell ? "chat.apiUrlHint" : "chat.webUrlHint")}</span>
            </label>
          )}
          <div className="field">
            <label className="set-name" htmlFor={form + "-key"}>API Key</label>
            <input id={form + "-key"} className="input" data-testid="api-key" type="password" autoComplete="new-password" spellCheck={false}
              aria-describedby={host.shell ? undefined : form + "-privacy"}
              maxLength={8192} value={key} placeholder={t(reuse ? "chat.keepKey" : "chat.enterKey")}
              onChange={e => { setKey(e.currentTarget.value); setError(null); }} />
            {!host.shell && <p className="set-hint" id={form + "-privacy"}>{t("chat.webPrivacy")}</p>}
          </div>
          <label className="field">
            <span className="set-name">{t("chat.model")}</span>
            <input className="input" data-testid="api-model" value={model} maxLength={256} spellCheck={false} autoCapitalize="off"
              placeholder={t("chat.modelHint")} onChange={e => { setModel(e.currentTarget.value); setError(null); }} />
          </label>
          <p className="set-hint">{t(!host.shell ? "chat.webBilling" : saved?.sessionOnly ? "chat.session" : "chat.apiPrivacy")}</p>
        </>}
        {error && <p role="alert" className="error-text">{t(!host.shell && error === "apiStorage" ? "chat.webStorage" : `chat.${error}`)}</p>}
      </form>
    </Dialog>
  );
}

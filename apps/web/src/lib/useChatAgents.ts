import { useEffect, useState } from "react";

import { useT } from "./i18n.ts";
import { chatAgents, chatApis, type ChatProvider, type ChatSources, type ReviewChatBridge } from "./reviewChat.ts";
import { useSettings } from "./settings.ts";

export function useChatAgents(bridge: ReviewChatBridge) {
  const { chatAgent } = useSettings();
  const t = useT();
  const [sources, setSources] = useState<ChatSources | null>(null);
  const [scan, setScan] = useState(0);
  useEffect(() => {
    let active = true;
    void bridge.list().then(list => { if (active) setSources(list); }, () => { if (active) setSources({ agents: [], apis: [] }); });
    return () => { active = false; };
  }, [bridge, scan]);

  const names = { ...chatAgents, ...chatApis, compatible: t("chat.compatible") };
  const apis = sources?.apis ?? [];
  const options: { value: ChatProvider; label: string; revision?: string }[] = [
    ...(sources?.agents ?? []).map(value => ({ value, label: names[value] })),
    ...apis.map(({ provider, model, revision }) => ({ value: provider, label: names[provider] + " · " + model, revision })),
  ];
  // Never silently substitute another service when the user's explicit choice disappears.
  const selected = options.length ? chatAgent ?? options[0]?.value : undefined;
  function missingMessage(id: ChatProvider) {
    return Object.hasOwn(names, id) ? t("chat.missing", { name: names[id] }) : t("chat.retired");
  }
  return { selected, options, names, apis, missingMessage, loading: !sources, refresh: () => { setSources(null); setScan(n => n + 1); } };
}

import { useState } from "react";
import { useApp } from "../lib/app.tsx";
import { useLang } from "../lib/i18n.ts";
export function Starter() {
  const { openImport, toast } = useApp(),
    lang = useLang();
  const [busy, setBusy] = useState(false);
  async function load() {
    setBusy(true);
    try {
      const r = await fetch(new URL("starter-10.wgpkg", document.baseURI));
      if (!r.ok) throw Error("starter-10.wgpkg");
      openImport(new File([await r.blob()], "starter-10.wgpkg"));
    } catch {
      toast(lang === "zh" ? "示例卡组加载失败" : "Could not load sample deck");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className="btn btn-ghost" disabled={busy} data-testid="starter-10" onClick={() => void load()}>
      {lang === "zh" ? "体验 10 张互动示例卡" : "Try 10 interactive cards"}
    </button>
  );
}

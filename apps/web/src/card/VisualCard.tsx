import { useEffect, useRef, useState } from "react";
import type { VisualPresentation, AnkiTemplatePresentation, Interaction } from "@wengu/core";
import { ArtifactHost, checkArtifact, type ArtifactTheme, type ArtifactPhase, type ShortcutKey } from "@wengu/runtime";
import { useApp } from "../lib/app.tsx";
import { useLang } from "../lib/i18n.ts";
import { useIsDark } from "../lib/settings.ts";
import { artifactVars, dark, light } from "../lib/theme.ts";
import { visualDelivery, loadArtifact } from "./visualLibs.ts";

interface Props {
  presentation: VisualPresentation;
  phase: ArtifactPhase;
  itemId: number;
  template?: AnkiTemplatePresentation | null;
  tags: string[];
  seed: string;
  onRequestReveal(): void;
  onResult?(result: Interaction, permitted: boolean): void;
  onShortcut(code: ShortcutKey): void;
  onReady?(): void;
  onSwitchToText(): void;
}
export function VisualCard(p: Props) {
  const { db } = useApp(),
    lang = useLang(),
    theme: ArtifactTheme = useIsDark() ? "dark" : "light";
  const latest = useRef<Props & { theme: ArtifactTheme }>({ ...p, theme });
  latest.current = { ...p, theme };
  const stage = useRef<HTMLDivElement>(null),
    host = useRef<ArtifactHost | null>(null);
  const [active, setActive] = useState(false),
    [finished, setFinished] = useState(false);
  const visual = p.presentation;
  useEffect(() => {
    let live = true;
    setFinished(false);
    setActive(false);
    void Promise.all([loadArtifact(db, visual), p.template ?? db.renderItem(p.itemId)])
      .then(([data, t]) => {
        if (!live) return;
        if (!checkArtifact(data.html).ok) throw Error("Invalid Artifact");
        const cb = latest.current;
        host.current = new ArtifactHost({
          container: stage.current!,
          title: visual.title,
          ...visualDelivery(),
          hostCspCheck: "off",
          timeoutMs: 12000,
          artifact: {
            ...data,
            phase: cb.phase,
            theme: cb.theme,
            themeTokens: artifactVars(cb.theme === "dark" ? dark : light),
            capabilities: visual.capabilities,
            seed: cb.seed,
            context: cb.onResult ? "review" : "preview",
            props: visual.props,
            note: { front: t.question, back: t.answer, tags: cb.tags, ord: visual.ord },
          },
          onEvent(e) {
            if (!live) return;
            const c = latest.current;
            switch (e.type) {
              case "ready":
                c.onReady?.();
                break;
              case "exit":
                setActive(false);
                break;
              case "shortcut":
                c.onShortcut(e.code);
                break;
              case "reveal-request":
                c.onRequestReveal();
                break;
              case "result":
                setActive(false);
                setFinished(true);
                if (c.onResult) c.onResult(e.result, host.current?.canAutoRate === true);
                else c.onRequestReveal();
                break;
              case "error":
              case "killed":
                console.warn("Artifact unavailable", e.type === "error" ? e.message : e.reason);
                c.onSwitchToText();
                break;
            }
          },
        });
      })
      .catch(() => {
        if (live) latest.current.onSwitchToText();
      });
    return () => {
      live = false;
      host.current?.destroy();
      host.current = null;
    };
  }, [db, visual.bundleId, JSON.stringify(visual.props), p.itemId, p.seed]);
  useEffect(() => {
    host.current?.setTheme(theme, artifactVars(theme === "dark" ? dark : light));
  }, [theme]);
  useEffect(() => {
    host.current?.setPhase(p.phase);
    if (p.phase === "reveal") setActive(false);
  }, [p.phase]);
  return (
    <div className="visual-card" data-testid="visual-card">
      <div ref={stage} className="visual-card-host" />
      {!!visual.capabilities.capturesKeys?.length && !finished && p.phase === "question" && (
        <div className="visual-card-bar">
          <button
            type="button"
            className={`chip visual-toggle${active ? " is-visual" : ""}`}
            aria-pressed={active}
            onClick={(e) => {
              e.currentTarget.blur();
              host.current?.focus(!active);
              setActive(!active);
            }}
          >
            {lang === "zh"
              ? active
                ? "退出交互 · Esc"
                : "进入交互 · 键盘"
              : active
                ? "Exit interaction · Esc"
                : "Enable keyboard"}
          </button>
        </div>
      )}
    </div>
  );
}

export function Poster({ hash }: { hash: string | null }) {
  const { db } = useApp();
  const [url, setUrl] = useState("");
  useEffect(() => {
    let live = true,
      src = "";
    setUrl("");
    if (hash)
      void db.visualBlob(hash).then((blob) => {
        if (live && blob) setUrl((src = URL.createObjectURL(blob)));
      });
    return () => {
      live = false;
      if (src) URL.revokeObjectURL(src);
    };
  }, [hash, db]);
  return url ? <img alt="" style={{ maxWidth: "100%", maxHeight: 180, objectFit: "contain" }} src={url} /> : null;
}

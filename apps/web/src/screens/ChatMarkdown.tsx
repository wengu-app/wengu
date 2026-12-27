import { memo, useEffect, useMemo, useState } from "react";
import MarkdownIt, { type Env } from "markdown-it";
import { tasklist } from "@mdit/plugin-tasklist";
import { tex } from "@mdit/plugin-tex";

import { useT, type Translate } from "../lib/i18n.ts";
import "../styles/chatMarkdown.css";

type Katex = typeof import("katex");
type Highlighter = typeof import("../lib/chatHighlight.ts");
interface MathEnv extends Env {
  hasMath?: boolean;
  katex?: Katex;
}
interface RenderEnv extends MathEnv {
  t: Translate;
  hasCode?: boolean;
  highlighter?: Highlighter;
}

// Replies are untrusted. Keep raw HTML inert and never fetch a model-supplied image.
const md = new MarkdownIt({ html: false, breaks: true, linkify: true })
  .use(tasklist, { label: false });
md.renderer.rules.fence = md.renderer.rules.code_block = (tokens, i, _opts, env) => {
  const { content, info } = tokens[i]!;
  return renderCode(content, info, env as RenderEnv);
};
// The TeX plugin wraps the fence rule to handle ```math before ordinary code.
md.use(tex, { delimiters: "all", mathFence: true, render: renderMath });
md.validateLink = url => /^(?:https?:\/\/|mailto:)/i.test(url);
md.renderer.rules.link_open = (tokens, i, options, _env, renderer) => {
  tokens[i]!.attrSet("target", "_blank");
  tokens[i]!.attrSet("rel", "noopener noreferrer");
  return renderer.renderToken(tokens, i, options);
};
md.renderer.rules.image = (tokens, i) => md.utils.escapeHtml(tokens[i]!.content);
md.renderer.rules.table_open = () => '<div class="chat-table"><table>';
md.renderer.rules.table_close = () => "</table></div>";

function renderCode(source: string, info: string, env: RenderEnv) {
  const name = info.trim().match(/^([\w.+#-]{1,36})(?:\s|$)/)?.[1] ?? "";
  const language = name.toLowerCase();
  let highlighted;
  if (language && !["text", "txt", "plaintext"].includes(language)) {
    env.hasCode = true;
    try {
      highlighted = env.highlighter?.highlightCode(source, language);
    } catch { /* A grammar failure should affect only this block. */ }
  }
  const label = md.utils.escapeHtml(highlighted?.label || name || env.t("chat.code"));
  const body = highlighted?.html ?? md.utils.escapeHtml(source);
  return `<div class="chat-code" dir="ltr"><div class="chat-code-head"><span>${label}</span>
    <button type="button" class="chat-copy" aria-live="polite">${env.t("chat.copyCode")}</button>
    </div><pre><code>${body}</code></pre></div>`;
}

async function copyCode(button: HTMLButtonElement, t: Translate) {
  const code = button.closest(".chat-code")?.querySelector("code");
  if (!code || button.dataset.status) return;
  const source = code.textContent;
  let copied = false;
  try {
    await navigator.clipboard.writeText(source);
    copied = true;
  } catch {
    // Electron denies the Clipboard API. Default selection copying drops the final newline.
    const write = (e: ClipboardEvent) => {
      e.preventDefault();
      if (!e.clipboardData) return;
      e.clipboardData.setData("text/plain", source);
      copied = true;
    };
    document.addEventListener("copy", write, { once: true });
    try { document.execCommand("copy"); } catch { /* Offer the selected text instead. */ }
    finally { document.removeEventListener("copy", write); }
    if (!copied && code.isConnected) window.getSelection()?.selectAllChildren(code);
  }
  button.dataset.status = copied ? "copied" : "failed";
  button.textContent = t(copied ? "chat.copied" : "chat.copyFailed");
  window.setTimeout(() => {
    delete button.dataset.status;
    button.textContent = t("chat.copyCode");
  }, 1800);
}

function renderMath(source: string, displayMode: boolean, env: MathEnv) {
  env.hasMath = true;
  const formula = source.trim();
  let body = md.utils.escapeHtml(formula);
  if (env.katex) {
    try {
      body = env.katex.renderToString(formula, {
        output: "mathml", displayMode, trust: false, maxExpand: 500, maxSize: 12,
      });
    } catch { /* Incomplete or unsupported TeX remains readable as text. */ }
  }
  return displayMode ? '<div class="chat-equation">' + body + "</div>" : body;
}

export default memo(function ChatMarkdown({ text }: { text: string }) {
  const t = useT();
  const [katex, setKatex] = useState<Katex>();
  const [highlighter, setHighlighter] = useState<Highlighter>();
  const { html, hasMath, hasCode } = useMemo(() => {
    const env: RenderEnv = { t, katex, highlighter };
    try {
      const html = md.render(text, env);
      return { html, hasMath: env.hasMath, hasCode: env.hasCode };
    } catch {
      return { html: null };
    }
  }, [text, katex, highlighter, t]);

  useEffect(() => {
    if (hasMath && !katex) void import("katex").then(setKatex, () => {});
  }, [hasMath, katex]);

  useEffect(() => {
    if (hasCode && !highlighter) void import("../lib/chatHighlight.ts").then(setHighlighter, () => {});
  }, [hasCode, highlighter]);

  if (html === null) return <>{text}</>;
  return <div className="chat-prose" dangerouslySetInnerHTML={{ __html: html }} onClick={e => {
    if (e.target instanceof HTMLButtonElement && e.target.matches(".chat-copy")) void copyCode(e.target, t);
  }} />;
});

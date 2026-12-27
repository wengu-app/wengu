import { memo, useEffect, useMemo, useState } from "react";
import MarkdownIt, { type Env } from "markdown-it";
import { tasklist } from "@mdit/plugin-tasklist";
import { tex } from "@mdit/plugin-tex";

import "../styles/chatMarkdown.css";

type Katex = typeof import("katex");
interface RenderEnv extends Env {
  hasMath?: boolean;
  katex?: Katex;
}

// Replies are untrusted. Keep raw HTML inert and never fetch a model-supplied image.
const md = new MarkdownIt({ html: false, breaks: true, linkify: true })
  .use(tasklist, { label: false })
  .use(tex, { delimiters: "all", mathFence: true, render: renderMath });
md.validateLink = url => /^(?:https?:\/\/|mailto:)/i.test(url);
md.renderer.rules.link_open = (tokens, i, options, _env, renderer) => {
  tokens[i]!.attrSet("target", "_blank");
  tokens[i]!.attrSet("rel", "noopener noreferrer");
  return renderer.renderToken(tokens, i, options);
};
md.renderer.rules.image = (tokens, i) => md.utils.escapeHtml(tokens[i]!.content);
md.renderer.rules.table_open = () => '<div class="chat-table"><table>';
md.renderer.rules.table_close = () => "</table></div>";

function renderMath(source: string, displayMode: boolean, env: RenderEnv) {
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
  const [katex, setKatex] = useState<Katex>();
  const { html, hasMath } = useMemo(() => {
    const env: RenderEnv = { hasMath: false, katex };
    try {
      const html = md.render(text, env);
      return { html, hasMath: env.hasMath };
    } catch {
      return { html: null, hasMath: false };
    }
  }, [text, katex]);

  useEffect(() => {
    if (hasMath && !katex) void import("katex").then(setKatex, () => {});
  }, [hasMath, katex]);

  if (html === null) return <>{text}</>;
  return <div className="chat-prose" dangerouslySetInnerHTML={{ __html: html }} />;
});

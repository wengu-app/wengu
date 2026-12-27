import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";

// Keep the grammars together in one lazy chunk. Use only explicit fence names and their aliases.
for (const [name, grammar] of Object.entries({ bash, cpp, css, go, java, javascript, json, python, rust, sql, typescript, xml })) {
  hljs.registerLanguage(name, grammar);
}
hljs.registerAliases("shell", { languageName: "bash" });

export function highlightCode(source: string, language: string) {
  const grammar = hljs.getLanguage(language);
  if (!grammar) return;
  const label = language === "html" || language === "xml" ? language.toUpperCase() : grammar.name;
  return { label, html: hljs.highlight(source, { language, ignoreIllegals: true }).value };
}

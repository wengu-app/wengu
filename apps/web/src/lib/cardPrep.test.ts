import { describe, expect, test } from "vitest";
import type { AnkiTemplatePresentation, NoteType } from "@wengu/core";
import { hasMath, prepareCard } from "./cardPrep.ts";
import { noteSummary } from "./format.ts";
import { DICTS, translator } from "./i18n.ts";
import { filterInlineStyle, isNeutralColor } from "../frame/sanitize.ts";

const nt: NoteType = {
  id: 1, name: "Basic (type)", kind: "normal", css: "", sortFieldIndex: 0, modifiedAt: 0,
  fields: ["Front", "Back"].map((name, ord) => ({ ord, name, rtl: false, fontName: "Arial", fontSize: 20, description: "", plainText: false, collapsed: false, sticky: false })),
  templates: [{ ord: 0, name: "Card 1", questionFormat: "{{Front}} {{type:Back}}", answerFormat: "{{Front}}<hr id=answer>{{type:Back}}" }],
};
const pres: AnkiTemplatePresentation = {
  kind: "anki-template", templateName: "Card 1", css: "", media: [], errors: [],
  question: "Q [anki:play:q:0] [[type:Back]]", answer: "Q<hr id=answer>[[type:Back]] [anki:play:a:0]",
  questionAvTags: [{ kind: "sound", filename: "a.mp3" }], answerAvTags: [{ kind: "sound", filename: "b.mp3" }],
};

describe("card preparation", () => {
  test("markers become elements; expected answer comes from the field", () => {
    const p = prepareCard({ presentation: pres, noteType: nt, analysis: { safe: true, reasons: [] }, fields: ["Q", "Paris &amp; co"], ord: 0, modeSetting: undefined, renderDefault: "auto", labels: { replay: "Play", typePlaceholder: "Type" } });
    expect(p.question).toContain('data-wg-play="q:0"');
    expect(p.question).toContain('<input id="typeans"');
    expect(p.answer).toContain('class="wg-typeans-result"');
    expect(p.answer).toContain('data-wg-play="a:0"');
    expect(p.expected).toBe("Paris & co");
    expect(p.decision.mode).toBe("wengu");
    expect(p.cardClass).toBe("card card1");
    expect(p.emphasis).toEqual({});
  });
  test("math detection", () => {
    expect(hasMath("Euler: \\(e^{i\\pi}\\)")).toBe(true);
    expect(hasMath('<img class=latex alt="x" src="latex-1.png">')).toBe(true);
    expect(hasMath("plain")).toBe(false);
  });
  test("Wengu-mode inline style filter keeps emphasis, drops the deck's fonts and greys", () => {
    expect(isNeutralColor("rgb(0, 0, 0)")).toBe(true);
    expect(isNeutralColor("#333")).toBe(true);
    expect(isNeutralColor("#c00")).toBe(false);
    expect(filterInlineStyle("font-family: Arial; font-size: 12px; color: rgb(0,0,0); font-weight: bold")).toBe("font-weight: bold");
    expect(filterInlineStyle("color: #c00; background-image: url(x.png)")).toBe("color: #c00");
  });
  test("both dictionaries have every string, with the same placeholders", () => {
    for (const [k, v] of Object.entries(DICTS.en)) {
      const zh = DICTS.zh[k as keyof typeof DICTS.en];
      expect(zh, k).toBeTruthy();
      const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(ph(zh), k).toEqual(ph(v));
    }
  });
});

test("list summaries unwrap clozes, hints and math delimiters without changing literal braces", () => {
  expect(noteSummary("{{c1::北京}}是中国的{{c2::首都::capital}}。")).toBe("北京是中国的首都。");
  expect(noteSummary("{{c1::outer {{c2::inner}} text}}")).toBe("outer inner text");
  expect(noteSummary(String.raw`\(E=mc^2\)`)).toBe("E=mc^2");
  expect(noteSummary("{{literal}}")).toBe("{{literal}}");
});

test("counted nouns follow the correct parameter, including already formatted counts", () => {
  const en = translator("en");
  expect(en("home.decksSum", { n: 1, cards: "1" })).toBe("1 · 1 card");
  expect(en("home.decksSum", { n: 1, cards: "1,000" })).toBe("1 · 1,000 cards");
  expect(en("browse.count", { n: "1" })).toBe("1 note");
  expect(en("browse.count", { n: 0 })).toBe("0 notes");
  expect(en("settings.counts", { notes: 1, cards: 2, reviews: 1, media: 0 })).toBe("1 note, 2 cards, 1 review, 0 media files.");
  expect(en("plan.limited", { n: 1 })).toContain("1 due card is");
  expect(translator("zh")("browse.count", { n: 1 })).toBe("1 条笔记");
});

test("list previews preserve grouping in nested fractions, roots, subscripts and clozes", () => {
  expect(noteSummary(String.raw`推导 {{c1::\(\frac{a_{1}+b^2}{\sqrt{c}} \leq \alpha\)::提示}}`)).toBe("推导 (a_1+b^2)/(√(c)) ≤ α");
  expect(noteSummary(String.raw`[latex]\frac{1}{\frac{2}{3}}[/latex]`)).toBe("1/(2/3)");
  expect(noteSummary(String.raw`\[\sum_{i=0}^{n} x_i\]`)).toBe("∑_(i=0)^n x_i");
  expect(noteSummary(String.raw`\(\unknown{xyz}\)`)).toBe(String.raw`\unknown{xyz}`);
  expect(noteSummary(String.raw`C:\text{files}  {{literal}}`)).toBe(String.raw`C:\text{files} {{literal}}`);
});

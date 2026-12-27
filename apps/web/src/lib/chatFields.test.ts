import type { NoteType } from "@wengu/core";
import { expect, test } from "vitest";

import { chatFieldHtml, chatFields, chatOriginal, proposedEdit } from "./chatFields.ts";
import { maxCardText } from "./reviewChat.ts";

const basic: NoteType = {
  id: 1, name: "Basic", kind: "normal", css: "", sortFieldIndex: 0, modifiedAt: 0,
  fields: ["Front", "Back"].map((name, ord) => ({
    name, ord, rtl: false, fontName: "", fontSize: 20, description: "", plainText: false, collapsed: false, sticky: false,
  })),
  templates: [
    { name: "Card 1", ord: 0, questionFormat: "{{Front}}", answerFormat: "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}" },
    { name: "Card 2", ord: 1, questionFormat: "{{Back}}", answerFormat: "{{FrontSide}}<hr id=answer>{{Front}}" },
  ],
};

test("edit comparisons preserve paragraphs, literal markup and entities as text", () => {
  expect(chatOriginal("<div><b>A</b>&nbsp;&amp; B</div><div>&lt;br&gt;<br><br>C</div>"))
    .toBe("A & B\n<br>\n\nC");
  expect(chatOriginal("&#99999999;")).toBe("&#99999999;");
});

test("chat edits target the displayed template, including the reverse and imported field order", () => {
  expect(chatFields(basic, 0, ["Q", "A"])).toEqual({ front: 0, back: 1 });
  expect(chatFields(basic, 1, ["Q", "A"])).toEqual({ front: 1, back: 0 });
  const imported = {
    ...basic,
    fields: ["答案", "备注", "问题"].map((name, ord) => ({ ...basic.fields[0]!, name, ord })),
    templates: [{ name: "中文", ord: 0, questionFormat: '<div class="q">{{ 问题 }}</div>', answerFormat: "{{问题}}<hr><p>{{答案}}</p>" }],
  };
  expect(chatFields(imported, 0, ["答案", "注", "<strong>问题</strong>"])).toEqual({ front: 2, back: 0 });
  imported.templates[0]!.answerFormat = "{{FrontSide}}<hr>{{答案}}<br>{{备注}}";
  expect(chatFields(imported, 0, ["答案", "注", "问题"])).toEqual({ front: 2 });
  const typing = { name: "Typing", ord: 0, questionFormat: "{{Front}}<br>{{type:Back}}", answerFormat: "{{FrontSide}}<hr>{{type:Back}}" };
  expect(chatFields({ ...basic, templates: [typing] }, 0, ["Q", "A"])).toEqual({ front: 0, back: 1 });
});

test("ambiguous templates, substitutions in attributes, scripts and clozes are not direct edits", () => {
  const values = ["Q", "A"];
  expect(chatFields(undefined, 0, values)).toEqual({});
  expect(chatFields(basic, 2, values)).toEqual({});
  expect(chatFields({ ...basic, kind: "cloze" }, 0, values)).toEqual({});
  for (const [questionFormat, answerFormat] of [
    ["{{Front}}{{Back}}", "{{Back}}"], ["{{Front}}", "{{Front}}"],
    ['<div title="{{Front}}">label</div>', "{{Back}}"], ["{{Front}}", "{{Back}}<script>run()</script>"],
    ['<div onclick="f()">{{Front}}</div>', "{{Back}}"], ["{{hint:Front}}", "{{Back}}"],
    ["{{Front}}", "{{text:Front}}{{Back}}"], ["{{Missing}}", "{{Back}}"],
  ] as const) {
    expect(chatFields({ ...basic, templates: [{ ord: 0, name: "x", questionFormat, answerFormat }] }, 0, values)).toEqual({});
  }
});

test("do not overwrite embedded content, even when the opposite side is editable", () => {
  for (const raw of ['<img src="a.jpg">', "[sound:a.mp3]", "<svg></svg>", '<a href="x">link</a>',
    '<span style="background:url(a)">x</span>', '<span hidden>private</span>', '<div style="display:none">detail</div>']) {
    expect(chatFields(basic, 0, [raw, "A"])).toEqual({ back: 1 });
    expect(chatFields(basic, 1, [raw, "A"])).toEqual({ front: 1 });
  }
});

test("a combined edit is atomic and only targets fields selected by the local template", () => {
  const base = { id: 1, guid: "test", noteTypeId: 1, fields: ["Q", "A"], tags: [], createdAt: 0, modifiedAt: 0 };
  const front = "```wengu-front\n2 < 3?\n```";
  const back = "```wengu-back\nYes\n```";
  const reply = front + "\n" + back;
  const reversed = chatFields(basic, 1, base.fields);
  expect(proposedEdit(reply, base, reversed)?.changes).toEqual([
    { side: "front", index: 1, text: "2 < 3?", html: "2 &lt; 3?" },
    { side: "back", index: 0, text: "Yes", html: "Yes" },
  ]);
  expect(proposedEdit(reply, base, { front: 1 })).toBeNull();
  expect(proposedEdit(reply.replace("Yes", "[sound:secret.wav]"), base, reversed)).toBeNull();
  expect(proposedEdit(front.replace("2 < 3?", "A"), base, reversed)).toBeNull();
});

test("chat edits encode plain text, keep line breaks, and reject Anki controls", () => {
  expect(chatFieldHtml('  1 < 2 && 4 > 3\r\n<img src="x">\n中文  ')).toBe("1 &lt; 2 &amp;&amp; 4 &gt; 3<br>&lt;img src=&quot;x&quot;&gt;<br>中文");
  expect(chatFieldHtml("😀")).toBe("😀");
  for (const text of ["   ", "x".repeat(maxCardText + 1), "X\x1fY", "\u0000", "[sound:x]", "[anki:play:q:0]", "[anki:tts lang=en]",
    "[[type:Back]]", "{{c1::hidden}}", "{{Back}}", "[latex]x[/latex]", "[$]x[/$]"]) {
    expect(chatFieldHtml(text)).toBeNull();
  }
});

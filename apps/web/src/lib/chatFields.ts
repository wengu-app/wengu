import type { KnowledgePoint, NoteType } from "@wengu/core";

import { analyseTemplateHtml } from "./renderMode.ts";
import { maxCardText, parseChatEdit, type ChatSide } from "./reviewChat.ts";
import { decodeEntities } from "./typeans.ts";

// Only unwrap presentation tags. A placeholder inside an attribute is not a text field.
const wrappers = /<\/?(?:div|p|span|section|center|br|hr|font|b|i|u|strong|em|small|sub|sup|h[1-6]|pre|code|blockquote)\b[^<>{}]*>/gi;
const special = /^(?:FrontSide|Tags|Type|Deck|Subdeck|Card|CardFlag|CardID)$/;
const ankiMarkup = /\{\{|\[\[type:|\[\/?(?:sound:|anki:|latex\]|[$]{1,2}\])/i;
const embeddedOrHidden = /url\s*\(|<[^<>]*\shidden\b|display\s*:\s*none|visibility\s*:\s*hidden/i;

/** One direct field per side. The answer may repeat the question before the answer field. */
export function chatFields(noteType: NoteType | undefined, ord: number, fields: readonly string[]): Partial<Record<ChatSide, number>> {
  if (!noteType || noteType.kind !== "normal" || fields.length !== noteType.fields.length) return {};
  const template = noteType.templates.find(t => t.ord === ord);
  if (!template) return {};
  // Shared fields can also be rendered by sibling cards. Do not feed text to scripts,
  // attributes, or filters that can reinterpret escaped HTML.
  for (const t of noteType.templates) {
    const html = t.questionFormat + "\n" + t.answerFormat;
    if (analyseTemplateHtml(html).length || /<[^>]*\{\{|\{\{(?!type:)[^{}]*:/.test(html)) return {};
  }

  const names = noteType.fields.map(f => f.name.toLowerCase());
  const index = (key: string) => special.test(key) ? -1 : names.indexOf(key.toLowerCase());
  if (new Set(names).size !== names.length) return {};
  const question = template.questionFormat.replace(wrappers, "").replace(/\{\{type:[^{}]+\}\}/g, "").trim();
  const answer = template.answerFormat.replace(wrappers, "").trim();
  const q = /^\{\{([^{}:#^/]+)\}\}$/.exec(question);
  if (!q) return {};
  const front = index(q[1]!.trim());
  const a = /^(?:\{\{([^{}:#^/]+)\}\}\s*)?\{\{(?:type:(?:nc:)?)?([^{}:#^/]+)\}\}$/.exec(answer);
  const prefix = a?.[1]?.trim();
  const back = a && (!prefix || prefix === "FrontSide" || index(prefix) === front) ? index(a[2]!.trim()) : -1;
  if (front < 0 || front === back) return {};

  // Replacing just one side must not discard media, links, or other embedded content.
  const result: Partial<Record<ChatSide, number>> = {};
  for (const side of ["front", "back"] as const) {
    const i = side === "front" ? front : back;
    if (i < 0) continue;
    const raw = fields[i]!;
    if (ankiMarkup.test(raw) || embeddedOrHidden.test(raw) || analyseTemplateHtml(raw).length) continue;
    if (!/<\/?[a-z!]/i.test(raw.replace(wrappers, ""))) result[side] = i;
  }
  return result;
}

/** The proposal is plain text. Anki consumes control markers even when HTML is escaped. */
export function chatFieldHtml(text: string): string | null {
  if (text.length > maxCardText || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cs}]/u.test(text) || ankiMarkup.test(text)) return null;
  const plain = text.trim();
  if (!plain) return null;
  return plain.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/\r\n?|\n/g, "<br>");
}

export interface CardEdit {
  base: KnowledgePoint;
  message: string;
  changes: { side: ChatSide; index: number; text: string; html: string }[];
}

export type ChatEditAction = { fields: string[] } | { undoStepId: number };
export type ChatEditResult = { error: string } | { undoStepId: number | null };

/** Keep line breaks when comparing an eligible text field with the proposed plain text. */
export function chatOriginal(html: string): string {
  return decodeEntities(html
    .replace(/<br\b[^>]*>|<\/(?:div|p|section|h[1-6]|pre|blockquote)>/gi, "\n")
    .replace(wrappers, ""))
    .replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n").trim();
}

/** Field indices come only from the local template, never from the model. */
export function proposedEdit(answer: string, base: KnowledgePoint, allowed: Partial<Record<ChatSide, number>>): CardEdit | null {
  const reply = parseChatEdit(answer);
  if (!reply) return null;
  const changes: CardEdit["changes"] = [];
  for (const side of ["front", "back"] as const) {
    const text = reply.fields[side];
    if (!text) continue;
    const index = allowed[side];
    const html = chatFieldHtml(text);
    if (index === undefined || !html) return null;
    if (html !== base.fields[index]) changes.push({ side, index, text, html });
  }
  return changes.length ? { base, message: reply.message, changes } : null;
}

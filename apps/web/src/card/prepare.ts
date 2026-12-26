import type { AnkiTemplatePresentation, Id, Presentation, ReviewCard, VisualPresentation } from "@wengu/core";

import type { AppContextValue } from "../lib/app.tsx";
import { prepareCard, type PreparedCard } from "../lib/cardPrep.ts";
import type { Translate } from "../lib/i18n.ts";
import type { FrameCard } from "./frameController.ts";

export function templateOf(p: Presentation): AnkiTemplatePresentation | null {
  return p.kind === "anki-template" ? p : null;
}

export function visualForItem(visuals: readonly VisualPresentation[], itemId: Id): VisualPresentation | null {
  return visuals.find((p) => p.reviewItemId === itemId) ?? visuals.find((p) => p.reviewItemId === null) ?? null;
}

export function visualOf(card: Pick<ReviewCard, "presentation" | "presentations">): VisualPresentation | null {
  if (card.presentation.kind === "visual-component") return card.presentation;
  return card.presentations.find((p): p is VisualPresentation => p.kind === "visual-component") ?? null;
}

export function ankiTemplateOf(card: Pick<ReviewCard, "presentation" | "presentations">): AnkiTemplatePresentation | null {
  if (card.presentation.kind === "anki-template") return card.presentation;
  return card.presentations.find((p): p is AnkiTemplatePresentation => p.kind === "anki-template") ?? null;
}

export function prepareFor(
  app: Pick<AppContextValue, "noteType" | "analysis">,
  t: Translate,
  presentation: AnkiTemplatePresentation,
  noteTypeId: Id,
  fields: readonly string[],
  ord: number,
): PreparedCard {
  return prepareCard({
    presentation,
    noteType: app.noteType(noteTypeId),
    analysis: app.analysis(noteTypeId),
    fields,
    ord,
    modeSetting: undefined,
    renderDefault: "auto",
    labels: { replay: t("review.replay"), typePlaceholder: t("review.typePlaceholder") },
  });
}

export function frameCard(p: PreparedCard, media: Record<string, Blob>, side: "question" | "answer"): FrameCard {
  return {
    // The Web always owns the card surface. Complex templates retain their internal
    // structure and behaviour inside the sandbox, including answer-hiding rules.
    mode: p.decision.mode === "original" ? "interactive" : "wengu",
    question: p.question,
    answer: p.answer,
    css: p.css,
    cardClass: p.cardClass,
    media,
    hasMath: p.hasMath,
    side,
    emphasis: p.emphasis,
  };
}

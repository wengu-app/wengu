import type { ReviewCard } from "@wengu/core";
import { formatDateTime, formatDays, formatPercent } from "../lib/format.ts";
import { useLang, useT, type MessageKey } from "../lib/i18n.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function CardInfo({ card, onClose }: { card: ReviewCard; onClose(): void }) {
  const t = useT();
  const lang = useLang();
  const { item, schedule } = card;
  const rows: [MessageKey, string | number][] = [
    ["browse.deck", card.deckName],
    ["browse.noteType", card.noteTypeName],
    ["browse.state", t(`state.${item.state}`)],
    ["editor.reps", item.reps],
    ["editor.lapses", item.lapses],
  ];
  if (item.lastReviewAt !== null) rows.push(["info.lastReview", formatDateTime(item.lastReviewAt, lang)]);
  if (item.intervalDays) rows.push(["editor.interval", formatDays(item.intervalDays, lang)]);
  if (schedule.memory) rows.push(
    ["editor.stability", formatDays(schedule.memory.stability, lang)],
    ["info.difficulty", schedule.memory.difficulty.toFixed(1) + " / 10"],
    ["info.recall", formatPercent(schedule.retrievability, lang)],
  );
  return (
    <Dialog open width="sm" title={t("review.info")} onClose={onClose}>
      <dl className="card-info" data-testid="card-info">
        {rows.map(([key, value]) => <div key={key}><dt>{t(key)}</dt><dd>{value}</dd></div>)}
      </dl>
    </Dialog>
  );
}

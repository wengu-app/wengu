import { useState } from "react";
import type { DeckNode } from "@wengu/core";
import { useApp } from "../lib/app.tsx";
import { useT } from "../lib/i18n.ts";
import { Dialog } from "../ui/Dialog.tsx";

export function StudyPlan({ deck, close }: { deck: DeckNode; close(): void }) {
  const t = useT();
  const { db, changed, toast } = useApp();
  const plan = deck.plan!;
  const [daily, setDaily] = useState(String(plan.newPerDay));
  const [reviews, setReviews] = useState(String(plan.reviewsPerDay));
  const [target, setTarget] = useState(String(plan.retentionPercent));
  // An unset override follows the daily setting, including changes made in this dialog.
  const [today, setToday] = useState(plan.newToday === plan.newPerDay || !plan.newToday ? undefined : String(plan.newToday));
  const [due, setDue] = useState(plan.reviewsToday === plan.reviewsPerDay ? undefined : String(plan.reviewsToday));
  const [only, setOnly] = useState(plan.newToday === 0 && plan.newPerDay > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await db.saveDeckPlan(deck.id, {
        ...plan, newPerDay: Number(daily), reviewsPerDay: Number(reviews), retentionPercent: Number(target),
        newToday: only ? 0 : Number(today ?? daily), reviewsToday: Number(due ?? reviews),
      });
      await changed();
      close();
      toast(t("common.saved"));
    } catch (e) {
      setError(e instanceof Error && e.message.includes("Study day changed") ? t("plan.expired") : t("plan.error"));
      setBusy(false);
    }
  };
  const field = (label: string, id: string, value: string, set: (s: string) => void, extra?: number, disabled = false) => {
    const pct = id === "retention";
    return (
      <div className="plan-field">
        <label htmlFor={"plan-" + id}>{label}</label>
        {extra && <button type="button" className="btn btn-small btn-quiet" data-testid={"plan-more-" + id}
          disabled={disabled || Number(value) >= 9999}
          onClick={() => set(String(Math.min(9999, Math.max(Number(value), id === "today-new" ? plan.newStudied : plan.reviewStudied) + extra)))}>
          +{extra}
        </button>}
        <input id={"plan-" + id} data-testid={"plan-" + id} className="mono" required type="number" inputMode="numeric"
          min={pct ? 70 : 0} max={pct ? 99 : 9999} step={1} disabled={disabled}
          value={value} onChange={e => set(e.target.value)} />
      </div>
    );
  };
  return (
    <Dialog open title={t("plan.title")} onClose={close} locked={busy} className="study-plan"
      footer={<>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={close}>{t("common.cancel")}</button>
        <button className="btn btn-primary" type="submit" form="study-plan" data-testid="save-plan" disabled={busy}>{t("common.save")}</button>
      </>}>
      <form id="study-plan" onSubmit={e => { e.preventDefault(); void submit(); }}>
        <p className="plan-name">{deck.name}</p>
        <section>
          <h3>{t("plan.daily")}</h3>
          {field(t("plan.new"), "new", daily, setDaily)}
          {field(t("plan.reviews"), "review", reviews, setReviews)}
          {field(t("plan.target"), "retention", target, setTarget)}
          <p>{t("plan.hint")}</p>
          {!!deck.children.length && <p>{t("plan.children")}</p>}
        </section>
        <section>
          <div className="plan-row">
            <h3>{t("plan.today")}</h3>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => { setToday(undefined); setDue(undefined); setOnly(false); }}>
              {t("plan.reset")}
            </button>
          </div>
          <p>{t("plan.studied", { n: plan.newStudied, r: plan.reviewStudied })}</p>
          <label className="plan-row">{t("plan.only")}
            <input type="checkbox" role="switch" className="switch" data-testid="plan-only" checked={only} onChange={e => setOnly(e.target.checked)} />
          </label>
          {field(t("plan.new"), "today-new", only ? "0" : today ?? daily, setToday, 10, only)}
          {field(t("plan.reviews"), "today-review", due ?? reviews, setDue, 50)}
          <p>{t("plan.tomorrow")}</p>
        </section>
        {error && <p role="alert">{error}</p>}
      </form>
    </Dialog>
  );
}

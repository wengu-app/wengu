import { useState } from "react";
import type { DeckNode } from "@wengu/core";
import { useApp } from "../lib/app.tsx";
import { useT } from "../lib/i18n.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/Icon.tsx";

const MAX = 9999;
const digits = (s: string) => s.replace(/\D/g, "").slice(0, 4);
const num = (s: string | undefined) => Number(s || 0);

/** A limit: − value +. `floor` is where + starts from (today's limits never go below what was already studied). */
function Stepper(props: {
  id: string; label: string; value: string; step: number; floor?: number; disabled?: boolean; changed?: boolean; set(v: string): void;
}) {
  const t = useT();
  const v = num(props.value);
  return (
    <div className="plan-step" data-changed={props.changed || undefined}>
      <button type="button" className="icon-btn" data-testid={"plan-less-" + props.id} disabled={props.disabled || v <= 0}
        aria-label={t("plan.less", { label: props.label, n: props.step })} onClick={() => props.set(String(Math.max(0, v - props.step)))}>
        <Icon name="minus" size={16} />
      </button>
      <input id={"plan-" + props.id} data-testid={"plan-" + props.id} className="mono" required type="text" inputMode="numeric"
        disabled={props.disabled} value={props.value} onChange={(e) => props.set(digits(e.target.value))} />
      <button type="button" className="icon-btn" data-testid={"plan-more-" + props.id} disabled={props.disabled || v >= MAX}
        aria-label={t("plan.more", { label: props.label, n: props.step })}
        onClick={() => props.set(String(Math.min(MAX, Math.max(v, props.floor ?? 0) + props.step)))}>
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}

/**
 * Deck study plan, layered like Anki's deck options: target retention is long-term and stands alone; the daily limits
 * have two scopes, every day and today only. The dialog opens on the scope in effect.
 */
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

  const todayNew = only ? 0 : num(today ?? daily);
  const todayReviews = num(due ?? reviews);
  const newChanged = todayNew !== num(daily);
  const reviewsChanged = todayReviews !== num(reviews);
  const adjusted = only || newChanged || reviewsChanged;
  const [tab, setTab] = useState<"daily" | "today">(adjusted ? "today" : "daily");
  const retention = num(target);
  const reset = () => { setToday(undefined); setDue(undefined); setOnly(false); };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await db.saveDeckPlan(deck.id, {
        ...plan, newPerDay: num(daily), reviewsPerDay: num(reviews), retentionPercent: retention,
        newToday: todayNew, reviewsToday: todayReviews,
      });
      await changed();
      close();
      toast(t("common.saved"));
    } catch (e) {
      setError(e instanceof Error && e.message.includes("Study day changed") ? t("plan.expired") : t("plan.error"));
      setBusy(false);
    }
  };
  const row = (label: string, control: React.ReactNode, note?: string) => (
    <div className="plan-row">
      <span className="plan-label">{label}{note && <small>{note}</small>}</span>
      {control}
    </div>
  );
  const undo = <button type="button" className="plan-undo" onClick={reset}>{t("plan.reset")}</button>;
  const tabButton = (id: "daily" | "today", label: string) => (
    <button type="button" role="tab" id={"plan-tab-" + id} aria-selected={tab === id} aria-controls="plan-panel"
      className={tab === id ? "is-on" : ""} data-testid={"plan-tab-" + id} onClick={() => setTab(id)}>
      {label}
      {id === "today" && adjusted && <i className="plan-dot" role="img" aria-label={t("plan.adjusted")} />}
    </button>
  );

  return (
    <Dialog open title={t("plan.title")} onClose={close} locked={busy} className="study-plan"
      footer={<>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={close}>{t("common.cancel")}</button>
        <button className="btn btn-primary" type="submit" form="study-plan" data-testid="save-plan" disabled={busy}>{t("common.save")}</button>
      </>}>
      <form id="study-plan" onSubmit={e => { e.preventDefault(); void submit(); }}>
        <p className="plan-name">{deck.name}</p>

        <section className="plan-ret">
          <div className="plan-ret-head">
            <label htmlFor="plan-retention">{t("plan.target")}</label>
            <output htmlFor="plan-retention">{retention}%</output>
          </div>
          <input id="plan-retention" data-testid="plan-retention" type="range" min={70} max={99} step={1}
            value={target} onChange={e => setTarget(e.target.value)} />
          <div className="plan-ret-scale" aria-hidden="true"><span>70%</span><span>99%</span></div>
          <p>{t(retention < 85 ? "plan.retLow" : retention <= 92 ? "plan.retMid" : "plan.retHigh")}</p>
        </section>

        <section className="plan-limits" aria-labelledby="plan-limits">
          <div className="plan-limits-head">
            <h3 id="plan-limits">{t("plan.limits")}</h3>
            <div className="seg" role="tablist" aria-labelledby="plan-limits">
              {tabButton("daily", t("plan.everyDay"))}
              {tabButton("today", t("plan.today"))}
            </div>
          </div>
          <div id="plan-panel" role="tabpanel" aria-labelledby={"plan-tab-" + tab}>
            {tab === "daily" ? (
              <>
                {row(t("plan.new"), <Stepper id="new" label={t("plan.new")} value={daily} step={5} set={setDaily} />)}
                {row(t("plan.reviews"), <Stepper id="review" label={t("plan.reviews")} value={reviews} step={50} set={setReviews} />)}
                {adjusted && (
                  <p className="plan-flag" data-testid="plan-flag">
                    <span>{only ? t("plan.flagOnly", { r: todayReviews }) : t("plan.flag", { n: todayNew, r: todayReviews })}</span>
                    {undo}
                  </p>
                )}
              </>
            ) : (
              <>
                <label className="plan-row">{t("plan.only")}
                  <input type="checkbox" role="switch" className="switch" data-testid="plan-only" checked={only} onChange={e => setOnly(e.target.checked)} />
                </label>
                {row(t("plan.new"),
                  <Stepper id="today-new" label={t("plan.new")} value={String(todayNew)} step={10} floor={plan.newStudied}
                    disabled={only} changed={newChanged} set={setToday} />,
                  newChanged ? t("plan.dailyValue", { n: num(daily) }) : undefined)}
                {row(t("plan.reviews"),
                  <Stepper id="today-review" label={t("plan.reviews")} value={String(todayReviews)} step={50} floor={plan.reviewStudied}
                    changed={reviewsChanged} set={setDue} />,
                  reviewsChanged ? t("plan.dailyValue", { n: num(reviews) }) : undefined)}
                <p className="plan-foot">
                  <span>{t("plan.studied", { n: plan.newStudied, r: plan.reviewStudied })}</span>
                  {adjusted && undo}
                </p>
              </>
            )}
          </div>
          {!!deck.children.length && <p>{t("plan.children")}</p>}
        </section>
        {error && <p role="alert">{error}</p>}
      </form>
    </Dialog>
  );
}

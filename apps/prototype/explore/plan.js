/*
 * 学习计划对话框的原型。V0 是现状截图，V1 是重做的一版。
 * 和现状一样的字段：每天的新卡上限、复习上限、目标记住率；今天的新卡上限、复习上限、今天只复习。
 * 数据取“日语”卡组（WG.data），今天已复习的张数取 perDeck 的作答次数。只用 tokens.css 和 app.css 的变量与组件。
 */
(function () {
  const { data, n, esc, icon } = WG;
  const deck = WG.flatDecks().find((d) => d.name === "日语");
  const plan = deck.plan;
  const reviewed = data.perDeck[deck.id]?.today.reviews ?? 0;
  const studied = { new: plan.newStudied, review: Math.max(plan.reviewStudied, reviewed) };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));

  /** Retention hint: what moving the target does, in words. */
  const retentionHint = (r) =>
    r < 85 ? "复习更少，忘得也更多。适合只想粗略记住的内容。"
      : r <= 92 ? "大多数人用这个范围。越高复习越频繁。"
        : "记得更牢，复习量会明显增加。适合考试前。";

  const stepper = (id, label, value, step) => `
    <div class="pl-step" role="group" aria-label="${esc(label)}">
      <button type="button" class="icon-btn" data-step="${id}" data-by="${-step}" aria-label="${esc(label)}减 ${step}">${icon("minus", 16)}</button>
      <input class="mono" id="pl-${id}" data-field="${id}" type="text" inputmode="numeric" value="${value}" aria-label="${esc(label)}">
      <button type="button" class="icon-btn" data-step="${id}" data-by="${step}" aria-label="${esc(label)}加 ${step}">${icon("plus", 16)}</button>
    </div>`;

  const css = `
    .pl-dialog { max-width: 440px; }
    .pl-dialog .dialog-head { align-items: flex-start; padding-top: var(--space-5); }
    .pl-title { display: grid; gap: var(--space-1); min-width: 0; }
    .pl-title span { color: var(--c-muted); font-size: var(--meta); font-weight: 400; }
    .pl-dialog .dialog-content { display: grid; gap: var(--gap-group); padding-top: var(--space-3); }
    .pl-dialog h3 { font-size: var(--ui); font-weight: 600; }
    .pl-group { display: grid; }
    .pl-group > h3 { margin-bottom: var(--space-1); color: var(--c-muted); font-size: var(--meta); font-weight: 500; }
    .pl-row { display: flex; align-items: center; justify-content: space-between; gap: var(--gap-field); min-height: var(--space-12); }
    .pl-row + .pl-row { border-top: 1px solid var(--c-line); }
    .pl-row label, .pl-row > span { font-size: var(--ui); }
    .pl-step { display: inline-flex; align-items: center; border: 1px solid var(--c-line-strong); border-radius: var(--r-sm); background: var(--c-surface); }
    .pl-step .icon-btn { width: 32px; height: 32px; border-radius: 0; color: var(--c-muted); }
    .pl-step input { width: 4ch; padding: 0; border: 0; background: none; color: var(--c-ink); font: inherit; font-size: var(--text); font-weight: 600; text-align: center; }
    .pl-step input:focus { outline: none; }
    .pl-step:focus-within { border-color: var(--c-ink); }
    .pl-ret { display: grid; gap: var(--space-2); padding-block: var(--space-3); border-top: 1px solid var(--c-line); }
    .pl-ret-head { display: flex; align-items: baseline; justify-content: space-between; font-size: var(--ui); }
    .pl-ret-head output { font-size: var(--text); font-weight: 600; }
    .pl-ret input[type=range] { width: 100%; margin: 0; accent-color: var(--c-ink); }
    .pl-ret-scale { display: flex; justify-content: space-between; color: var(--c-faint); font-size: 12px; }
    .pl-hint { color: var(--c-muted); font-size: var(--meta); line-height: 1.55; }
    .pl-today { display: grid; gap: var(--space-3); padding: var(--space-4); border-radius: var(--r-lg); background: var(--c-sunken); }
    .pl-today-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--gap-field); }
    .pl-today-head span { color: var(--c-muted); font-size: var(--meta); }
    .pl-limits { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--gap-panel); font-size: var(--ui); }
    .pl-limits b { font-size: var(--text); font-weight: 600; }
    .pl-limits small { margin-inline-start: var(--space-1); color: var(--c-faint); font-size: var(--meta); }
    .pl-chips { display: flex; flex-wrap: wrap; gap: var(--gap-label); }
    .pl-chips .btn { background: var(--c-surface); }
    .pl-dialog .pl-chips .btn[aria-pressed="true"] { background: var(--c-ink); border-color: var(--c-ink); color: var(--c-surface); }
    .pl-foot-note { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-1) var(--gap-field); color: var(--c-muted); font-size: var(--meta); }
    .pl-undo { padding: 0; border: 0; background: none; color: var(--c-ink); font: inherit; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
    .pl-undo[hidden] { display: none; }
    @media (hover: hover) {
      .pl-step .icon-btn:hover { color: var(--c-ink); }
      .pl-undo:hover { color: var(--c-accent); }
    }
    @media (max-width: 760px) {
      .pl-step .icon-btn { width: var(--touch-min); height: var(--touch-min); }
      .pl-chips .btn { min-height: var(--touch-min); }
    }`;

  function render() {
    return `<div class="page"></div>
      <dialog class="dialog dialog-md pl-dialog" aria-labelledby="pl-title">
        <div class="dialog-body">
          <header class="dialog-head">
            <h2 class="pl-title" id="pl-title">学习计划<span>${esc(deck.name)}</span></h2>
            <button type="button" class="icon-btn dialog-close" aria-label="关闭"><kbd aria-hidden="true">Esc</kbd>${icon("close")}</button>
          </header>
          <form class="dialog-content" id="pl-form" onsubmit="return false">
            <section class="pl-group" aria-labelledby="pl-daily">
              <h3 id="pl-daily">每天</h3>
              <div class="pl-row"><label for="pl-new">新卡上限</label>${stepper("new", "每天新卡上限", plan.newPerDay, 5)}</div>
              <div class="pl-row"><label for="pl-review">复习上限</label>${stepper("review", "每天复习上限", plan.reviewsPerDay, 50)}</div>
              <div class="pl-ret">
                <div class="pl-ret-head"><label for="pl-ret">目标记住率</label><output for="pl-ret" data-ret-out>${plan.retentionPercent}%</output></div>
                <input id="pl-ret" type="range" min="70" max="99" step="1" value="${plan.retentionPercent}">
                <div class="pl-ret-scale" aria-hidden="true"><span>70%</span><span>99%</span></div>
                <p class="pl-hint" data-ret-hint>${retentionHint(plan.retentionPercent)}</p>
              </div>
              ${deck.children.length ? `<p class="pl-hint">从这个卡组开始学时，上限包括 ${n(deck.children.length)} 个子卡组。</p>` : ""}
            </section>
            <section class="pl-today" aria-labelledby="pl-today">
              <header class="pl-today-head"><h3 id="pl-today">今天</h3><span>已学新卡 ${n(studied.new)} · 已复习 ${n(studied.review)}</span></header>
              <p class="pl-limits" data-limits></p>
              <div class="pl-chips">
                <button type="button" class="btn btn-ghost btn-small" data-more="new" aria-label="今天多学 10 张新卡">新卡 +10</button>
                <button type="button" class="btn btn-ghost btn-small" data-more="review" aria-label="今天多复习 50 张">复习 +50</button>
                <button type="button" class="btn btn-ghost btn-small" data-only aria-pressed="false">今天只复习</button>
              </div>
              <p class="pl-foot-note"><span>只改今天，明天恢复每天的计划。</span><button type="button" class="pl-undo" data-undo hidden>撤销今天的调整</button></p>
            </section>
          </form>
          <footer class="dialog-foot">
            <button type="button" class="btn btn-ghost">取消</button>
            <button type="submit" form="pl-form" class="btn btn-primary">保存</button>
          </footer>
        </div>
      </dialog>`;
  }

  function mount(main) {
    const dialog = main.querySelector("dialog");
    dialog.showModal();
    // Opened by page load, not by a click: no focus ring on the close button in the demo.
    document.activeElement?.blur();
    dialog.addEventListener("cancel", (e) => e.preventDefault());
    // Today's limits follow the daily ones until a chip changes them, like the current dialog.
    const s = { daily: { new: plan.newPerDay, review: plan.reviewsPerDay }, extra: { new: 0, review: 0 }, only: false };
    const today = () => ({ new: s.only ? 0 : Math.max(s.daily.new, studied.new) + s.extra.new, review: Math.max(s.daily.review, studied.review) + s.extra.review });
    const field = (k) => main.querySelector(`[data-field="${k}"]`);
    function paint() {
      const t = today();
      const note = (k) => (t[k] !== s.daily[k] ? `<small>每天 ${n(s.daily[k])}</small>` : "");
      main.querySelector("[data-limits]").innerHTML =
        `<span>新卡上限 <b>${n(t.new)}</b>${note("new")}</span><span>复习上限 <b>${n(t.review)}</b>${note("review")}</span>`;
      main.querySelector('[data-more="new"]').disabled = s.only;
      main.querySelector("[data-only]").setAttribute("aria-pressed", String(s.only));
      main.querySelector("[data-undo]").hidden = !(s.only || s.extra.new || s.extra.review);
    }
    main.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.step) {
        const k = b.dataset.step;
        s.daily[k] = clamp(s.daily[k] + Number(b.dataset.by), 0, 9999);
        field(k).value = s.daily[k];
      } else if (b.dataset.more) s.extra[b.dataset.more] += b.dataset.more === "new" ? 10 : 50;
      else if (b.hasAttribute("data-only")) s.only = !s.only;
      else if (b.hasAttribute("data-undo")) Object.assign(s, { extra: { new: 0, review: 0 }, only: false });
      paint();
    });
    main.addEventListener("change", (e) => {
      const k = e.target.dataset?.field;
      if (!k) return;
      s.daily[k] = clamp(e.target.value, 0, 9999);
      e.target.value = s.daily[k];
      paint();
    });
    const ret = main.querySelector("#pl-ret");
    ret.addEventListener("input", () => {
      main.querySelector("[data-ret-out]").textContent = `${ret.value}%`;
      main.querySelector("[data-ret-hint]").textContent = retentionHint(Number(ret.value));
    });
    paint();
  }

  /* V2–V4 share one state model -------------------------------------------------------------------------------
   * V2 两栏, V3 只给上限分标签页。daily: the everyday limits. today: an override per limit (null = follows daily). only: today reviews only.
   * ?demo=adjusted|only preloads a state and opens the today tab; ?tab=daily|today picks the tab. */
  const params = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
  const demo = params.get("demo");
  const startTab = params.get("tab") ?? (demo ? "today" : "daily");
  const newState = () => ({
    daily: { new: plan.newPerDay, review: plan.reviewsPerDay },
    today: demo === "adjusted" ? { new: plan.newPerDay + 10, review: plan.reviewsPerDay + 50 } : { new: null, review: null },
    only: demo === "only",
    tab: startTab,
  });
  const eff = (st, k) => (k === "new" && st.only ? 0 : st.today[k] ?? Math.max(st.daily[k], studied[k]));
  const isAdjusted = (st) => st.only || eff(st, "new") !== st.daily.new || eff(st, "review") !== st.daily.review;
  const getF = (st, f) => (f[0] === "d" ? st.daily[f.slice(2)] : eff(st, f.slice(2)));
  const setF = (st, f, v) => { if (f[0] === "d") st.daily[f.slice(2)] = v; else st.today[f.slice(2)] = v; };

  const head = `<header class="dialog-head">
      <h2 class="pl-title" id="pl-title">学习计划<span>${esc(deck.name)}</span></h2>
      <button type="button" class="icon-btn dialog-close" aria-label="关闭"><kbd aria-hidden="true">Esc</kbd>${icon("close")}</button>
    </header>`;
  const foot = `<footer class="dialog-foot"><button type="button" class="btn btn-ghost">取消</button><button type="submit" form="pl-form" class="btn btn-primary">保存</button></footer>`;
  const shell = (cls, body) => `<div class="page"></div>
    <dialog class="dialog dialog-md pl-dialog ${cls}" aria-labelledby="pl-title"><div class="dialog-body">${head}
      <form class="dialog-content" id="pl-form" onsubmit="return false">${body}</form>${foot}</div></dialog>`;
  const retBlock = (top = false) => `<div class="pl-ret${top ? " pl-ret-top" : ""}">
      <div class="pl-ret-head"><label for="pl-ret">目标记住率</label><output for="pl-ret" data-ret-out>${plan.retentionPercent}%</output></div>
      <input id="pl-ret" type="range" min="70" max="99" step="1" value="${plan.retentionPercent}">
      <div class="pl-ret-scale" aria-hidden="true"><span>70%</span><span>99%</span></div>
      <p class="pl-hint" data-ret-hint>${retentionHint(plan.retentionPercent)}</p>
    </div>`;
  const childHint = deck.children.length ? `<p class="pl-hint">从这个卡组开始学时，上限包括 ${n(deck.children.length)} 个子卡组。</p>` : "";
  const studiedText = `今天已学新卡 ${n(studied.new)} 张，已复习 ${n(studied.review)} 张`;
  const row = (label, f, stepBy, note = "") =>
    `<div class="pl-row"><span class="pl-label"><label for="pl-${f}">${label}</label>${note}</span>${stepper(f, `${f[0] === "t" ? "今天" : "每天"}${label}`, getF(newState(), f), stepBy)}</div>`;
  const noteOf = (k) => `<small class="pl-note" data-note="${k}" hidden></small>`;
  const onlyRow = `<label class="pl-row"><span>今天只复习</span><input type="checkbox" role="switch" class="switch" data-only></label>`;
  const undoLink = `<button type="button" class="pl-undo" data-undo hidden>撤销今天的调整</button>`;
  const tabs = (a, b) => `<div class="seg pl-tabs" role="tablist" aria-label="范围">
      <button type="button" role="tab" data-tab="daily">${a}</button>
      <button type="button" role="tab" data-tab="today">${b}<i class="pl-dot" data-dot hidden aria-label="今天调整过"></i></button>
    </div>`;

  const extraCss = `
    .pl-dialog [hidden] { display: none !important; }
    .pl-label { display: flex; align-items: baseline; gap: var(--space-2); min-width: 0; }
    .pl-note { color: var(--c-faint); font-size: var(--meta); }
    .pl-step:has(input:disabled) { opacity: .45; }
    .pl-step[data-diff] { border-color: var(--c-ink); }
    .pl-tabs { justify-self: start; }
    .pl-tabs button { min-width: 72px; }
    .pl-dot { display: inline-block; width: 6px; height: 6px; margin-inline-start: var(--space-2); border-radius: 50%; background: var(--c-accent); vertical-align: middle; translate: 0 -1px; }
    .pl-panel { display: grid; }
    .pl-ret-top { border-top: 0; padding-top: 0; }
    .pl-sub { display: flex; align-items: center; justify-content: space-between; gap: var(--gap-field); }
    .pl-sub h3 { font-size: var(--ui); font-weight: 600; }
    .pl-flag { margin-top: var(--space-2); padding: var(--space-2) var(--space-3); border-radius: var(--r-sm); background: var(--c-sunken); color: var(--c-muted); font-size: var(--meta); display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-1) var(--gap-field); }
    .pl-flag b { color: var(--c-ink); font-weight: 600; }
    @media (max-width: 760px) { .pl-tabs button { min-height: 36px; } }`;

  function mountShared(main, extra) {
    const dialog = main.querySelector("dialog");
    dialog.showModal();
    document.activeElement?.blur();
    dialog.addEventListener("cancel", (e) => e.preventDefault());
    const st = newState();
    const paint = () => {
      for (const el of main.querySelectorAll("[data-field]")) if (el !== document.activeElement) el.value = getF(st, el.dataset.field);
      for (const el of main.querySelectorAll('[data-field="t-new"], [data-step="t-new"]')) el.disabled = st.only;
      for (const el of main.querySelectorAll("[data-only]")) el.checked = st.only;
      for (const el of main.querySelectorAll("[data-tab]")) {
        const on = el.dataset.tab === st.tab;
        el.classList.toggle("is-on", on);
        el.setAttribute("aria-selected", String(on));
      }
      for (const el of main.querySelectorAll("[data-panel]")) el.hidden = el.dataset.panel !== st.tab;
      const adj = isAdjusted(st);
      for (const el of main.querySelectorAll("[data-dot], [data-undo]")) el.hidden = !adj;
      for (const k of ["new", "review"]) {
        const diff = eff(st, k) !== st.daily[k];
        for (const el of main.querySelectorAll(`[data-note="${k}"]`)) { el.textContent = `每天 ${n(st.daily[k])}`; el.hidden = !diff; }
        main.querySelector(`[data-field="t-${k}"]`)?.closest(".pl-step")?.toggleAttribute("data-diff", diff);
      }
      extra?.(main, st, adj);
    };
    main.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.step) setF(st, b.dataset.step, clamp(getF(st, b.dataset.step) + Number(b.dataset.by), 0, 9999));
      else if (b.dataset.tab) st.tab = b.dataset.tab;
      else if (b.hasAttribute("data-undo")) Object.assign(st, { today: { new: null, review: null }, only: false });
      else return;
      paint();
    });
    main.addEventListener("change", (e) => {
      const t = e.target;
      if (t.dataset?.field) setF(st, t.dataset.field, clamp(t.value, 0, 9999));
      else if (t.hasAttribute?.("data-only")) st.only = t.checked;
      else return;
      paint();
    });
    const ret = main.querySelector("#pl-ret");
    ret?.addEventListener("input", () => {
      main.querySelector("[data-ret-out]").textContent = `${ret.value}%`;
      main.querySelector("[data-ret-hint]").textContent = retentionHint(Number(ret.value));
    });
    paint();
  }

  const v2 = {
    id: 2,
    name: "左右两栏",
    idea: "目标记住率在最上面。下面两个上限排成表格，左栏是每天，右栏是今天，两栏一起看；今天和每天不同时，右栏的框描深。今天只复习放在今天那一栏。",
    css: css + extraCss + `
      .pl3-grid { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; column-gap: var(--gap-field); }
      .pl3-grid > * { display: flex; align-items: center; min-height: var(--space-12); border-top: 1px solid var(--c-line); font-size: var(--ui); }
      .pl3-grid > .pl3-h { min-height: var(--space-8); border-top: 0; color: var(--c-muted); font-size: var(--meta); justify-content: center; }
      .pl3-grid > .pl3-h:first-child { justify-content: flex-start; }
      .pl3-grid > .pl3-c { justify-content: center; }
      @media (max-width: 760px) {
        .pl3-grid { column-gap: var(--space-2); }
        .pl2 .pl-step .icon-btn { width: 30px; height: var(--touch-min); }
        .pl2 .pl-step input { width: 3.6ch; }
      }`,
    render: () => {
      const sp = (f, label, by) => stepper(f, label, getF(newState(), f), by);
      return shell("pl2", `
        ${retBlock(true)}
        <section class="pl3-grid" role="table" aria-label="每日上限">
          <span class="pl3-h" role="columnheader">每日上限</span><span class="pl3-h" role="columnheader">每天</span><span class="pl3-h" role="columnheader">今天</span>
          <span role="rowheader">新卡</span><span class="pl3-c">${sp("d-new", "每天新卡上限", 5)}</span><span class="pl3-c">${sp("t-new", "今天新卡上限", 10)}</span>
          <span role="rowheader">复习</span><span class="pl3-c">${sp("d-review", "每天复习上限", 50)}</span><span class="pl3-c">${sp("t-review", "今天复习上限", 50)}</span>
          <span role="rowheader">今天只复习</span><span class="pl3-c"></span><span class="pl3-c"><input type="checkbox" role="switch" class="switch" data-only aria-label="今天只复习"></span>
        </section>
        <p class="pl-foot-note"><span>${studiedText}。今天一栏明天恢复成每天的数。</span>${undoLink}</p>
        ${childHint}`);
    },
    mount: (main) => mountShared(main),
  };

  const v3 = {
    id: 3,
    name: "上限分标签页（Anki 式）",
    idea: "照 Anki 的卡组选项：目标记住率在最上面，不分标签页；只有“每日上限”这一组分“每天 | 仅今天”。今天调整过时，“仅今天”上有小圆点，每天页底部写“今天临时为……，明天恢复”。",
    css: css + extraCss,
    render: () => shell("pl4", `
      <section class="pl-group">${retBlock(true)}${childHint}</section>
      <section class="pl-group" aria-labelledby="pl4-limits">
        <div class="pl-sub"><h3 id="pl4-limits">每日上限</h3>${tabs("每天", "仅今天")}</div>
        <div class="pl-panel" data-panel="daily" role="tabpanel">
          ${row("新卡上限", "d-new", 5)}${row("复习上限", "d-review", 50)}
          <p class="pl-flag" data-flag hidden><span data-flag-text></span>${undoLink.replace("data-undo hidden", "data-undo")}</p>
        </div>
        <div class="pl-panel" data-panel="today" role="tabpanel">
          ${onlyRow}${row("新卡上限", "t-new", 10, noteOf("new"))}${row("复习上限", "t-review", 50, noteOf("review"))}
          <p class="pl-foot-note"><span>${studiedText}。明天恢复每天的数。</span>${undoLink}</p>
        </div>
      </section>`),
    mount: (main) => mountShared(main, (m, st, adj) => {
      m.querySelector("[data-flag]").hidden = !adj;
      m.querySelector("[data-flag-text]").innerHTML = st.only
        ? `今天只复习，复习上限 <b>${n(eff(st, "review"))}</b>，明天恢复。`
        : `今天临时为新卡 <b>${n(eff(st, "new"))}</b> · 复习 <b>${n(eff(st, "review"))}</b>，明天恢复。`;
    }),
  };

  WG.page({
    key: "plan",
    title: "学习计划",
    versions: [{
      id: 1,
      name: "重做",
      idea: "每天的两个上限用紧凑的加减框，记住率改成滑块并用一句话说明效果；“今天”只显示实际上限，用三个按钮调整（新卡 +10、复习 +50、今天只复习），不再重复一组输入框。",
      css,
      render,
      mount,
    }, v2, v3],
  });
})();

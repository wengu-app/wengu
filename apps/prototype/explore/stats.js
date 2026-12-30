/*
 * 统计页探索版本（第 5 步）。页面目的：回答四个问题：我记得牢吗（真实记住率与目标对比）？跟得上吗（逾期与积压）？
 * 接下来多忙（预测）？哪里需要处理（顽固卡、薄弱卡组）？不做连胜和徽章，学习用时不做主角。
 * 约定同 decks.js：只用 tokens.css 的变量和 app.css 的现有组件（.page .btn .seg .badge）；版本专属样式写在 css 字段里，
 * 类名以 .sN- 开头；数据只取 WG.data，派生数字的算法写在各版本的 idea 里。
 * 图表用 CSS 网格和内联 SVG；文字不放进会缩放的 SVG，字号始终是设计变量。
 */
(function () {
  const { data, n, esc, icon, totals, todayMs, todayLabel, pct } = WG;
  const S = data.stats;
  const DAY = 86400000;
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  const count = (s) => s.passed + s.failed;
  const rate = (s) => (count(s) ? s.passed / count(s) : null);
  const fmt = (o) => new Intl.DateTimeFormat("zh-CN", o);
  const fDay = fmt({ month: "long", day: "numeric" });
  const fNum = fmt({ month: "numeric", day: "numeric" });
  const fWd = fmt({ weekday: "short" });
  const fMon = fmt({ month: "short" });
  const at = (offset) => todayMs + offset * DAY;
  const dayText = (ms) => `${fDay.format(ms)} ${fWd.format(ms)}`;
  const pp = (x) => `${Math.abs(x * 100).toFixed(1)} 个百分点`;
  const pctInt = (r) => `${Math.round(r * 100)}%`;
  const round = (v) => n(Math.round(v));
  /** Share of a total; anything above zero but under 1% reads "<1%" rather than a misleading 0%. */
  const share = (v, total) => (!v || !total ? "0%" : v / total < 0.01 ? "<1%" : `${Math.round((v / total) * 100)}%`);

  /* History: one entry per day, the last one is today. ------------------------------------------------------------ */
  const hist = S.history;
  const T = hist.length - 1;
  const revs = hist.map((h) => h.reviews);
  const dayMs = (i) => hist[i].dayStartMs;
  const todayW = (new Date(todayMs).getDay() + 6) % 7; // Monday = 0
  const first = Math.max(0, revs.findIndex((v) => v > 0)); // the first study day inside the window
  const win = (days, end = T + 1) => revs.slice(Math.max(0, end - days), end);
  const activeDays = (a) => a.filter((v) => v > 0).length;
  const last30 = win(30), prev30 = win(30, T - 29), last7 = win(7), prev7 = win(7, T - 6);
  const avg30 = sum(last30) / 30, avgPrev30 = sum(prev30) / 30;
  /** Longest run of days without reviews, counted from the first study day; an unfinished today is not a break. */
  const gap = (() => {
    const end = revs[T] ? T : T - 1;
    let best = { len: 0, from: -1 }, run = 0;
    for (let i = first; i <= end; i++) {
      if (revs[i]) run = 0;
      else if (++run > best.len) best = { len: run, from: i - run + 1 };
    }
    return best;
  })();
  const gapText = gap.len ? `${fDay.format(dayMs(gap.from))}–${fDay.format(dayMs(gap.from + gap.len - 1))}` : "";
  const sinceStart = T - first + 1;

  /* Forecast: upcoming[0] is today (due reviews and learning cards, overdue included, no daily cap). ---------------- */
  const up = S.upcoming;
  const next7 = up.slice(1, 8), next30 = up.slice(1, 31);
  const freshToday = Math.max(0, up[0] - S.overdue);

  /* Decks, in the same pinyin order as the home page. ---------------------------------------------------------------- */
  const coll = new Intl.Collator("zh-Hans-CN", { numeric: true });
  const sortTree = (nodes) => [...nodes].sort((a, b) => coll.compare(a.shortName, b.shortName)).map((d) => ({ ...d, children: sortTree(d.children) }));
  const tree = sortTree(data.tree);
  const flatten = (nodes, depth = 0, out = []) => {
    for (const d of nodes) {
      out.push({ ...d, depth });
      flatten(d.children, depth + 1, out);
    }
    return out;
  };
  const decks = flatten(tree);
  const deckById = new Map(decks.map((d) => [d.id, d]));
  const per = (d) => data.perDeck[d.id];
  const goalOf = (d) => (d ? d.plan.retentionPercent / 100 : 0.9);
  const dueOf = (d) => d.counts.new + d.counts.learning + d.counts.review;
  const limited = sum(tree.map((d) => d.limitedReviews));
  const KINDS = ["last7Days", "last30Days", "mature30Days"];
  /** perDeck counts include sub-decks, so a deck's own answers are its numbers minus its direct children's. */
  const own = new Map(decks.map((d) => [d.id, Object.fromEntries(KINDS.map((k) => [k, d.children.reduce((o, c) => {
    const q = data.perDeck[c.id].retention[k];
    return { passed: o.passed - q.passed, failed: o.failed - q.failed };
  }, { passed: per(d).retention[k].passed, failed: per(d).retention[k].failed })]))]));
  const answered = decks.filter((d) => count(own.get(d.id).last30Days) > 0);
  const answers30 = sum(answered.map((d) => count(own.get(d.id).last30Days)));
  /** The collection's target: every deck's target weighted by its own answers in the last 30 days. */
  const goal = answers30 ? sum(answered.map((d) => count(own.get(d.id).last30Days) * goalOf(d))) / answers30 : 0.9;
  const goalLo = Math.min(...answered.map(goalOf)), goalHi = Math.max(...answered.map(goalOf));
  const goalRange = goalLo === goalHi ? pctInt(goalLo) : `${pctInt(goalLo)}–${pctInt(goalHi)}`;

  /* Retention. -------------------------------------------------------------------------------------------------------- */
  const R = S.retention;
  const r30 = rate(R.last30Days), r7 = rate(R.last7Days), rMature = rate(R.mature30Days);
  const young = { passed: R.last30Days.passed - R.mature30Days.passed, failed: R.last30Days.failed - R.mature30Days.failed };
  const trend = S.retentionTrend.map((t) => ({ ms: t.dayStartMs, passed: t.passed, total: t.passed + t.failed, rate: t.passed + t.failed ? t.passed / (t.passed + t.failed) : null }));
  const agg = (days) => ({ passed: sum(days.map((t) => t.passed)), failed: sum(days.map((t) => t.total - t.passed)) });
  /** Within one percentage point of the target counts as on target. */
  function versus(r, g) {
    const diff = r - g;
    if (Math.abs(diff) < 0.01) return { tone: "near", word: "接近", text: "接近目标", short: "接近目标", diff };
    return diff > 0
      ? { tone: "up", word: "高于", text: `高于目标 ${pp(diff)}`, short: `高于目标 ${(diff * 100).toFixed(1)}`, diff }
      : { tone: "down", word: "低于", text: `低于目标 ${pp(diff)}`, short: `低于目标 ${(-diff * 100).toFixed(1)}`, diff };
  }
  const plans = data.presets.map((p) => {
    const ds = decks.filter((d) => d.presetId === p.id);
    const add = (k) => ds.reduce((o, d) => ({ passed: o.passed + own.get(d.id)[k].passed, failed: o.failed + own.get(d.id)[k].failed }), { passed: 0, failed: 0 });
    const all = add("last30Days"), mature = add("mature30Days");
    const tops = ds.filter((d) => !ds.some((q) => q.children.some((c) => c.id === d.id)));
    return { p, goal: p.desiredRetention, names: tops.map((d) => d.name.split("::").join(" / ")), all, mature, young: { passed: all.passed - mature.passed, failed: all.failed - mature.failed } };
  }).filter((x) => x.names.length && count(x.all));
  const idlePlans = data.presets.filter((p) => !decks.some((d) => d.presetId === p.id));
  /** FSRS-6 default parameters; a preset still using them has never been optimized on its own reviews. */
  const FSRS6_DEFAULT = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542];
  const allDefault = data.presets.every((p) => p.fsrsParams.length === FSRS6_DEFAULT.length && p.fsrsParams.every((w, i) => Math.abs(w - FSRS6_DEFAULT[i]) < 1e-9));

  /* Memory: intervals, weak notes and a recall estimate for the sampled cards. -------------------------------------- */
  const IVL = ["1–6 天", "7–20 天", "21–59 天", "60–179 天", "180 天以上"];
  const ivl = S.intervals, ivlTotal = sum(ivl);
  const matureCards = ivl[2] + ivl[3] + ivl[4]; // interval 21 days and up
  const weak = data.weak;
  const leeches = weak.filter((w) => w.isLeech).length;
  const minLapses = weak.length ? Math.min(...weak.map((w) => w.maxLapses)) : 0;
  const leafName = (name) => name.split("::").at(-1);
  const stab = (s) => (s < 1 ? "不到 1 天" : `${n(Math.round(s))} 天`);
  const presetById = new Map(data.presets.map((p) => [p.id, p]));
  const weakIds = new Set(weak.map((w) => w.id));
  /** FSRS-6 forgetting curve R(t) = (1 + f·t/S)^(−w20), f = 0.9^(−1/w20) − 1, with the card's preset, at export time. */
  const recall = (item) => {
    const w = (presetById.get(deckById.get(item.deckId)?.presetId) ?? data.presets[0]).fsrsParams;
    const decay = w[20], f = Math.pow(0.9, -1 / decay) - 1;
    return Math.pow(1 + (f * Math.max(0, (data.generatedAt - item.lastReviewAt) / DAY)) / item.memory.stability, -decay);
  };
  const sample = data.details.map((note) => ({ note, item: note.items[0] })).filter(({ item }) => item?.state === "review" && item.memory && item.lastReviewAt);
  const belowNow = sample.filter(({ item }) => recall(item) < goalOf(deckById.get(item.deckId)));
  const belowWeak = belowNow.filter(({ note }) => weakIds.has(note.id)).length;
  const plainSample = sample.filter(({ note }) => !weakIds.has(note.id));

  /* Backlog arithmetic: each day, that day's fresh due cards plus N overdue ones, starting today. ------------------- */
  function clearing(extra) {
    const days = Math.ceil(S.overdue / extra);
    const loads = Array.from({ length: days }, (_, k) => (k === 0 ? freshToday : up[k]) + Math.min(extra, S.overdue - extra * k));
    return { days, lo: Math.min(...loads), hi: Math.max(...loads) };
  }

  /* Shared markup. ---------------------------------------------------------------------------------------------------- */
  const head = (title, sub = "", actions = "") => `<header class="page-head"><div class="page-head-text"><h1 class="page-title">${title}</h1>${sub ? `<p class="page-sub">${sub}</p>` : ""}</div>${actions ? `<div class="page-actions">${actions}</div>` : ""}</header>`;
  const scope = `<button type="button" class="btn btn-ghost">全部卡组${icon("chevronDown", 16)}</button>`;

  /** Column chart on a CSS grid. Heights are relative to the largest value shown. */
  function bars(p, vals, { axis = "", show = "all", avg = 0, label = "" } = {}) {
    const max = Math.max(1, ...vals);
    const peak = vals.indexOf(Math.max(...vals));
    const cols = vals.map((v, i) => `<div class="${p}-col${v ? "" : " is-zero"}" data-i="${i}"><span class="${p}-val">${show === "all" || (show === "peak" && i === peak) ? n(v) : ""}</span><i style="--v:${(v / max).toFixed(4)}"></i></div>`).join("");
    const line = avg ? `<div class="${p}-avg" style="--v:${(avg / max).toFixed(4)}" aria-hidden="true"><span>日均 ${round(avg)}</span></div>` : "";
    return `<div class="${p}" style="--n:${vals.length}"><div class="${p}-plot" role="img" aria-label="${esc(label)}">${line}${cols}</div>${axis ? `<div class="${p}-axis" aria-hidden="true">${axis}</div>` : ""}</div>`;
  }
  /** Axis labels placed under given columns: [{ i, a, b }]; the first and last of a long axis hug the edges. */
  const axis = (len, ticks) => ticks.map(({ i, a, b }) => {
    const cls = len > 7 && i === 0 ? "is-start" : len > 7 && i === len - 1 ? "is-end" : "is-mid";
    return `<span class="${cls}" style="grid-column:${i + 1};grid-row:1">${a}${b ? `<small>${b}</small>` : ""}</span>`;
  }).join("");
  const barCss = (p, h) => `
    .${p} { min-width: 0; }
    .${p}-plot { position: relative; display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); height: ${h}; border-bottom: 1px solid var(--c-line-strong); touch-action: pan-y; }
    .${p}-col { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 100%; min-width: 0; }
    .${p}-val { height: var(--space-6); line-height: var(--space-6); font-size: var(--meta); color: var(--c-muted); white-space: nowrap; }
    .${p}-col i { display: block; width: min(var(--space-8), 64%); height: calc((100% - var(--space-6)) * var(--v)); min-height: 2px; border-radius: calc(var(--r-sm) / 2) calc(var(--r-sm) / 2) 0 0; background: var(--forecast-bar); }
    .${p}-col.is-zero i { background: var(--c-line-strong); }
    .${p}-col.is-on i { background: var(--c-tea); }
    .${p}-col.is-on .${p}-val { color: var(--c-ink); font-weight: 600; }
    .${p}-avg { position: absolute; inset-inline: 0; bottom: calc((100% - var(--space-6)) * var(--v)); border-top: 1px dashed var(--c-line-strong); pointer-events: none; }
    .${p}-avg span { position: absolute; inset-inline-end: 0; bottom: var(--space-1); padding-inline: var(--space-1); font-size: var(--meta); line-height: 1.3; color: var(--c-muted); background: var(--chart-bg, var(--c-surface)); }
    .${p}-axis { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); margin-top: var(--space-2); font-size: var(--meta); line-height: 1.4; color: var(--c-muted); }
    .${p}-axis > span { display: grid; justify-items: center; white-space: nowrap; }
    .${p}-axis > .is-start { justify-self: start; justify-items: start; }
    .${p}-axis > .is-mid { justify-self: center; }
    .${p}-axis > .is-end { justify-self: end; justify-items: end; }
    .${p}-axis small { font-size: var(--meta); color: var(--c-faint); }`;

  /** Natural weeks (Monday first) ending with this week. Each column lists 7 history indexes, −1 outside the window. */
  function weekCols(weeks) {
    const monday = T - todayW;
    return Array.from({ length: weeks }, (_, k) => {
      const start = monday - (weeks - 1 - k) * 7;
      return Array.from({ length: 7 }, (_, r) => (start + r >= 0 && start + r <= T ? start + r : -1));
    });
  }
  /** Five levels on a square-root scale, as in the app, so light days stay visible next to busy ones. */
  const level = (v, max) => (v ? Math.min(4, Math.max(1, Math.ceil(4 * Math.sqrt(v / max)))) : 0);
  const levelRanges = (max) => [0, 1, 2, 3, 4].map((l) => {
    if (!l) return "0";
    const lo = Math.floor(max * ((l - 1) / 4) ** 2) + 1, hi = Math.floor(max * (l / 4) ** 2);
    return l === 4 ? `${lo}+` : lo >= hi ? `${hi}` : `${lo}–${hi}`;
  });
  /** Heatmap: rows are Monday to Sunday, columns are natural weeks, months above the first week that contains the 1st. */
  function heat(p, cols, { max, rows = ["一", "", "三", "", "五", "", "日"], label = "" }) {
    const marks = [];
    cols.forEach((col, c) => {
      const i = col.find((x) => x >= 0 && new Date(dayMs(x)).getDate() === 1);
      if (i !== undefined) marks.push([c, i]);
    });
    if (!marks.length || marks[0][0] > 2) {
      const i = cols[0].find((x) => x >= 0);
      if (i !== undefined) marks.unshift([0, i]);
    }
    const months = marks.filter(([c]) => c <= cols.length - 2).map(([c, i]) => `<span class="${p}-m" style="grid-column:${c + 2} / span ${Math.min(4, cols.length - c)}">${fMon.format(dayMs(i))}</span>`).join("");
    const labels = rows.map((t, r) => (t ? `<span class="${p}-d" style="grid-row:${r + 2}">${t}</span>` : "")).join("");
    const cells = cols.map((col, c) => col.map((i, r) => (i < 0 ? "" : `<i data-i="${i}" data-l="${level(revs[i], max)}" style="grid-area:${r + 2} / ${c + 2}"${i === T ? ' class="is-today"' : ""}></i>`)).join("")).join("");
    return `<div class="${p}" style="--cols:${cols.length}" role="group" aria-label="${esc(label)}">${months}${labels}${cells}</div>`;
  }
  const heatKey = (p) => `<span class="${p}-key" aria-hidden="true">少${[0, 1, 2, 3, 4].map((l) => `<i data-l="${l}"></i>`).join("")}多</span>`;
  const heatCss = (p, cell) => `
    .${p} { --cell: ${cell}; display: grid; grid-template-columns: auto repeat(var(--cols), minmax(0, var(--cell))); gap: var(--space-1); justify-content: start; touch-action: pan-y; }
    .${p}-m { grid-row: 1; font-size: var(--meta); line-height: 1.3; color: var(--c-faint); white-space: nowrap; }
    .${p}-d { grid-column: 1; align-self: center; height: 0; display: flex; align-items: center; padding-inline-end: var(--space-1); font-size: var(--meta); color: var(--c-faint); white-space: nowrap; }
    .${p} i, .${p}-key i { display: block; aspect-ratio: 1; border-radius: calc(var(--r-sm) / 3); background: var(--h0); }
    .${p} i[data-l="1"], .${p}-key i[data-l="1"] { background: var(--h1); }
    .${p} i[data-l="2"], .${p}-key i[data-l="2"] { background: var(--h2); }
    .${p} i[data-l="3"], .${p}-key i[data-l="3"] { background: var(--h3); }
    .${p} i[data-l="4"], .${p}-key i[data-l="4"] { background: var(--h4); }
    .${p} i.is-today { outline: 2px solid var(--c-accent); outline-offset: 1px; }
    .${p} i.is-on { outline: 2px solid var(--c-ink); outline-offset: 1px; }
    .${p}-key { display: inline-flex; align-items: center; gap: var(--space-1); font-size: var(--meta); color: var(--c-faint); }
    .${p}-key i { width: var(--space-3); }`;

  /** Line chart: the SVG only draws the path (non-scaling stroke); labels and dots are HTML so text keeps its size. */
  function line(p, vals, { lo, hi = 1, goal: g = null, goalText = "", ticks = [], label = "", x0 = "", x1 = "" }) {
    const N = vals.length;
    const X = (i) => (N > 1 ? (i / (N - 1)) * 100 : 50);
    const Y = (v) => ((hi - Math.min(hi, Math.max(lo, v))) / (hi - lo)) * 100;
    const pts = vals.map((v, i) => [i, v]).filter(([, v]) => v !== null);
    const d = pts.map(([i, v], k) => `${k ? "L" : "M"}${X(i).toFixed(2)} ${Y(v).toFixed(2)}`).join(" ");
    // The goal label sits at the right end; put it on the side of the dashed line that the recent days leave empty.
    const below = g !== null && !vals.slice(-Math.max(1, Math.ceil(N * 0.3))).some((v) => v !== null && v < g);
    return `<div class="${p}">
      <div class="${p}-plot" role="img" aria-label="${esc(label)}">
        ${ticks.map((v) => `<span class="${p}-tick" style="top:${Y(v).toFixed(2)}%"><em>${pctInt(v)}</em></span>`).join("")}
        ${g !== null ? `<div class="${p}-goal${below ? " is-below" : ""}" style="top:${Y(g).toFixed(2)}%"><span>${goalText}</span></div>` : ""}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>
        ${pts.map(([i, v]) => `<i data-i="${i}" style="left:${X(i).toFixed(2)}%;top:${Y(v).toFixed(2)}%"${i === N - 1 ? ' class="is-last"' : ""}></i>`).join("")}
      </div>
      ${x0 || x1 ? `<div class="${p}-x" aria-hidden="true"><span>${x0}</span><span>${x1}</span></div>` : ""}
    </div>`;
  }
  const lineLo = (vals, g) => Math.floor((Math.min(g, ...vals.filter((v) => v !== null)) - 0.02) * 20) / 20;
  const lineTicks = (lo) => Array.from({ length: Math.round((1 - lo) / 0.05) + 1 }, (_, k) => lo + k * 0.05);
  const lineCss = (p, h) => `
    .${p} { padding-inline-start: var(--space-10); min-width: 0; }
    .${p}-plot { position: relative; height: ${h}; touch-action: pan-y; }
    .${p}-plot svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
    .${p}-plot path { fill: none; stroke: var(--c-ink); stroke-width: 1.75; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
    .${p}-tick { position: absolute; inset-inline: 0; border-top: 1px solid var(--c-line); }
    .${p}-tick em { position: absolute; inset-inline-end: calc(100% + var(--space-2)); top: 0; transform: translateY(-50%); font-style: normal; font-size: var(--meta); line-height: 1; color: var(--c-faint); white-space: nowrap; }
    .${p}-goal { position: absolute; inset-inline: 0; border-top: 2px dashed var(--c-muted); }
    .${p}-goal span { position: absolute; inset-inline-end: 0; bottom: var(--space-1); padding-inline: var(--space-1); font-size: var(--meta); line-height: 1.3; color: var(--c-muted); background: var(--chart-bg, var(--c-surface)); white-space: nowrap; }
    .${p}-goal.is-below span { bottom: auto; top: var(--space-1); }
    .${p}-plot i { position: absolute; width: var(--space-2); height: var(--space-2); border-radius: var(--r-lg); background: var(--c-ink); transform: translate(-50%, -50%) scale(0); transition: transform var(--fast); pointer-events: none; }
    .${p}-plot i.is-last { transform: translate(-50%, -50%) scale(.75); }
    .${p}-plot i.is-on { transform: translate(-50%, -50%) scale(1.25); box-shadow: 0 0 0 2px var(--chart-bg, var(--c-surface)); }
    .${p}-x { display: flex; justify-content: space-between; gap: var(--gap-field); margin-top: var(--space-2); font-size: var(--meta); color: var(--c-faint); }`;

  /** Pointer and arrow-key readout over a plot. show(null) restores the default text. */
  function scrub(el, { at: indexAt, show, keys = { ArrowLeft: -1, ArrowRight: 1 }, valid = () => true, start }) {
    if (!el) return;
    let cur = null;
    const set = (i) => { cur = i; show(i); };
    const move = (e) => { const i = indexAt(e); if (i !== null && i !== cur) set(i); };
    el.tabIndex = 0;
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerdown", move);
    el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && document.activeElement !== el) set(null); });
    el.addEventListener("blur", () => set(null));
    el.addEventListener("keydown", (e) => {
      if (!(e.key in keys)) return;
      e.preventDefault();
      const i = cur === null ? start : cur + keys[e.key];
      if (valid(i)) set(i);
    });
    show(null);
  }
  function heatScrub(wrap, out, describe) {
    if (!wrap || !out) return;
    const cells = (i) => wrap.querySelectorAll(`i[data-i="${i}"]`);
    let on = null;
    scrub(wrap, {
      at: (e) => { const c = e.target.closest?.("i[data-i]"); return c && wrap.contains(c) ? Number(c.dataset.i) : null; },
      show: (i) => {
        if (on !== null) cells(on).forEach((c) => c.classList.remove("is-on"));
        on = i;
        if (i !== null && i !== T) cells(i).forEach((c) => c.classList.add("is-on"));
        out.textContent = describe(i);
      },
      keys: { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 },
      valid: (i) => cells(i).length > 0,
      start: T,
    });
  }
  function barScrub(plot, out, describe) {
    if (!plot || !out) return;
    const cols = [...plot.querySelectorAll("[data-i]")];
    scrub(plot, {
      at: (e) => { const r = plot.getBoundingClientRect(); return Math.min(cols.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * cols.length))); },
      show: (i) => { cols.forEach((c, k) => c.classList.toggle("is-on", k === i)); out.textContent = describe(i); },
      valid: (i) => i >= 0 && i < cols.length,
      start: 0,
    });
  }
  function lineScrub(plot, out, N, describe) {
    if (!plot || !out) return;
    const dots = [...plot.querySelectorAll("i[data-i]")];
    const idx = dots.map((d) => Number(d.dataset.i));
    const nearest = (x) => idx.reduce((b, i) => (Math.abs(i - x) < Math.abs(b - x) ? i : b), idx[0]);
    scrub(plot, {
      at: (e) => { const r = plot.getBoundingClientRect(); return nearest(((e.clientX - r.left) / r.width) * (N - 1)); },
      show: (i) => { dots.forEach((d) => d.classList.toggle("is-on", Number(d.dataset.i) === i)); out.textContent = describe(i); },
      valid: (i) => idx.includes(i),
      start: idx.at(-1),
    });
  }
  const trendText = (i) => { const t = trend[i]; return `${dayText(t.ms)} · ${pct(t.rate)}（${n(t.passed)} / ${n(t.total)}）`; };
  const forecastText = (vals, i) => `${dayText(at(i + 1))} · ${n(vals[i])} 张`;
  const sevenAxis = (vals, start = 1) => axis(vals.length, vals.map((_, i) => ({ i, a: i === 0 && start === 1 ? "明天" : fWd.format(at(i + start)), b: fNum.format(at(i + start)) })));
  const thirtyAxis = (len) => axis(len, [0, 7, 14, 21, len - 1].map((i) => ({ i, a: i === 0 ? "明天" : fNum.format(at(i + 1)) })));

  const versions = [];

  /* V1 ---------------------------------------------------------------------------------------------------------------- */
  versions.push({
    id: 1,
    name: "一句话总结",
    idea: "先用一段由数据生成的话回答记得牢吗、跟得上吗、明天多忙，再给三个大指标，图只留未来 7 天和近 13 周。目标记住率 = 各卡组的目标按该卡组近 30 天自己的答题数加权（父卡组的数减去子卡组，避免重复计入）；“今天要学”与首页同口径（新卡 + 学习中 + 上限内的复习）。",
    css: `${barCss("s1-b", "148px")}${heatCss("s1-h", "var(--space-6)")}
      .s1-page { display: grid; gap: var(--gap-section); }
      .s1-page > .page-head { margin: 0; align-items: baseline; }
      .s1-date { color: var(--c-muted); font-size: var(--ui); white-space: nowrap; }
      .s1-lead { max-width: 40em; font-size: var(--section); line-height: 1.8; text-wrap: pretty; }
      .s1-lead span { display: block; }
      .s1-lead b { font-weight: 650; }
      .s1-kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 0; border-block: 1px solid var(--c-line); }
      .s1-kpi { display: grid; align-content: start; gap: var(--gap-label); min-width: 0; padding: var(--space-6); }
      .s1-kpi:first-child { padding-inline-start: 0; }
      .s1-kpi + .s1-kpi { border-inline-start: 1px solid var(--c-line); }
      .s1-kpi dt { color: var(--c-muted); font-size: var(--ui); }
      .s1-kpi dd { margin: 0; }
      .s1-kpi .s1-num { display: flex; align-items: baseline; gap: var(--gap-inline); margin-block: var(--space-1) var(--space-2); white-space: nowrap; }
      .s1-num strong { font-size: var(--queue-size); font-weight: 600; line-height: 1.05; letter-spacing: -.03em; }
      .s1-num span { color: var(--c-muted); font-size: var(--text); }
      .s1-sub { color: var(--c-muted); font-size: var(--meta); line-height: 1.5; }
      .s1-up { color: var(--c-good); } .s1-down { color: var(--c-hard); } .s1-near { color: var(--c-muted); }
      .s1-charts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--gap-group); }
      .s1-panel { --chart-bg: var(--c-surface); display: grid; align-content: start; gap: var(--gap-group); min-width: 0; padding: var(--panel-inset); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); }
      .s1-panel > header { display: flex; align-items: baseline; justify-content: space-between; gap: var(--gap-label) var(--gap-field); flex-wrap: wrap; }
      .s1-panel h2 { font-size: var(--section); font-weight: 620; }
      .s1-panel > header span, .s1-note, .s1-read { color: var(--c-muted); font-size: var(--meta); }
      .s1-hfoot { display: flex; align-items: center; justify-content: space-between; gap: var(--gap-inline) var(--gap-field); flex-wrap: wrap; }
      .s1-read { min-height: 1.5em; }
      .s1-foot { color: var(--c-faint); font-size: var(--meta); }
      @media (max-width: 760px) {
        .s1-lead { font-size: var(--body); line-height: 1.75; }
        .s1-lead span { display: inline; }
        .s1-kpis { grid-template-columns: minmax(0, 1fr); }
        .s1-kpi, .s1-kpi:first-child { grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--gap-field); padding: var(--space-4) 0; }
        .s1-kpi + .s1-kpi { padding-inline-start: 0; border-inline-start: 0; border-top: 1px solid var(--c-line); }
        .s1-kpi dt, .s1-sub { grid-column: 1; }
        .s1-kpi .s1-num { grid-column: 2; grid-row: 1 / span 3; align-self: center; margin: 0; }
        .s1-num strong { font-size: var(--title); }
        .s1-num span { font-size: var(--meta); }
        .s1-charts { grid-template-columns: minmax(0, 1fr); }
      }`,
    render() {
      const t = versus(r30, goal);
      const cols = weekCols(13);
      const shown = cols.flat().filter((i) => i >= 0).map((i) => revs[i]);
      const lead = `<span>最近 30 天你记住了 <b>${pct(r30)}</b> 的复习，${t.word} <b>${pct(goal)}</b> 的目标。</span><span>今天要学 <b>${n(totals.due)}</b> 张${S.overdue ? `，到期的复习里有 <b>${n(S.overdue)}</b> 张已经逾期` : ""}；明天到期 <b>${n(up[1])}</b> 张。</span>`;
      return `<div class="page s1-page">
        <header class="page-head"><h1 class="page-title">统计</h1><span class="s1-date">${esc(todayLabel)} · 全部卡组</span></header>
        <p class="s1-lead">${lead}</p>
        <dl class="s1-kpis">
          <div class="s1-kpi"><dt>近 30 天记住率</dt><dd class="s1-num"><strong>${pct(r30)}</strong></dd><dd class="s1-sub">目标 ${pct(goal)}</dd><dd class="s1-sub s1-${t.tone}">${t.text}</dd></div>
          <div class="s1-kpi"><dt>今天待学</dt><dd class="s1-num"><strong>${n(totals.due)}</strong><span>张</span></dd><dd class="s1-sub">到期复习里逾期 ${n(S.overdue)} 张</dd>${limited ? `<dd class="s1-sub">另有 ${n(limited)} 张超出每日上限</dd>` : ""}</div>
          <div class="s1-kpi"><dt>近 30 天学习</dt><dd class="s1-num"><strong>${activeDays(last30)}</strong><span>/ 30 天</span></dd><dd class="s1-sub">复习 ${n(sum(last30))} 次</dd><dd class="s1-sub">日均 ${round(avg30)} 次</dd></div>
        </dl>
        <div class="s1-charts">
          <section class="s1-panel" aria-labelledby="s1-t1">
            <header><h2 id="s1-t1">未来 7 天</h2><span>共 ${n(sum(next7))} 张 · 日均 ${round(sum(next7) / 7)} 张</span></header>
            ${bars("s1-b", next7, { label: `未来 7 天每天到期的卡片，共 ${n(sum(next7))} 张`, axis: sevenAxis(next7) })}
            <p class="s1-note">到期的复习和学习中卡片，不含新卡。</p>
          </section>
          <section class="s1-panel" aria-labelledby="s1-t2">
            <header><h2 id="s1-t2">近 13 周</h2><span>${fDay.format(dayMs(cols[0].find((i) => i >= 0)))}起 · 复习 ${n(sum(shown))} 次 · 学习 ${activeDays(shown)} 天</span></header>
            ${heat("s1-h", cols, { max: Math.max(1, ...shown), label: "近 13 周每天的复习次数" })}
            <div class="s1-hfoot"><p class="s1-read" aria-live="polite"></p>${heatKey("s1-h")}</div>
          </section>
        </div>
        <p class="s1-foot">目标记住率：各卡组的目标（${goalRange}）按近 30 天的答题数加权。</p>
      </div>`;
    },
    mount(main) {
      heatScrub(main.querySelector(".s1-h"), main.querySelector(".s1-read"), (i) => (i === null || i === T ? `今天 · ${n(revs[T])} 次复习` : `${dayText(dayMs(i))} · ${n(revs[i])} 次复习`));
    },
  });

  /* V2 ---------------------------------------------------------------------------------------------------------------- */
  const advice = (d) => (d >= 0.03 ? "间隔偏短，复习比需要的多。想少复习，可以调低目标记住率。"
    : d >= 0.01 ? "略高，属于正常波动，保持即可。"
      : d > -0.01 ? "排期和实际一致，保持即可。"
        : "忘得比计划多。可以调高目标记住率，或先处理这里的顽固卡。");
  const adviceShort = (d) => (d >= 0.03 ? "复习偏多，可以调低目标" : d >= 0.01 ? "略高，正常波动" : d > -0.01 ? "排期准确" : "忘得比计划多，可以调高目标");
  versions.push({
    id: 2,
    name: "目标对照",
    idea: "记住率与目标是主角：按学习计划（预设）对照目标（desiredRetention）和实际。实际 = 属于该计划的卡组近 30 天自己的答题合计（父卡组减去子卡组）；偏离用百分点，相差不到 1 个百分点算接近目标；全部卡组的目标按答题数加权。成熟卡（间隔 21 天及以上）与新近卡（其余）分开；每日折线的参考线是加权目标，不写死 90%。",
    css: `${lineCss("s2-l", "180px")}
      .s2-page { display: grid; gap: var(--gap-section); }
      .s2-page > .page-head { margin: 0; }
      .s2-up { color: var(--c-good); } .s2-down { color: var(--c-hard); } .s2-near { color: var(--c-muted); }
      .s2-hero { display: grid; gap: var(--gap-panel); padding: var(--space-7) var(--space-8); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); }
      .s2-pair { display: flex; flex-wrap: wrap; gap: var(--gap-panel) var(--space-12); }
      .s2-pair > div { display: grid; gap: var(--gap-label); }
      .s2-pair span { color: var(--c-muted); font-size: var(--ui); }
      .s2-pair strong { font-size: var(--queue-size); font-weight: 600; line-height: 1.05; letter-spacing: -.03em; }
      .s2-pair .is-goal strong { color: var(--c-muted); font-weight: 500; }
      .s2-pair em { font-style: normal; color: var(--c-faint); font-size: var(--meta); }
      .s2-verdict { font-size: var(--body); line-height: 1.6; max-width: 40em; }
      .s2-verdict b { font-weight: 620; }
      .s2-sec { display: grid; gap: var(--gap-group); padding-top: var(--gap-panel); border-top: 1px solid var(--c-line); }
      .s2-h { display: flex; align-items: baseline; justify-content: space-between; gap: var(--gap-label) var(--gap-field); flex-wrap: wrap; }
      .s2-h h2 { font-size: var(--section); font-weight: 620; }
      .s2-h span { color: var(--c-muted); font-size: var(--meta); }
      .s2-grid { display: grid; grid-template-columns: minmax(0, 15em) minmax(0, 1fr) 7.5em; column-gap: var(--gap-panel); align-items: center; }
      .s2-axis { position: relative; grid-column: 2; height: 1.4em; font-size: var(--meta); color: var(--c-faint); }
      .s2-axis span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }
      .s2-axis span:first-child { transform: none; }
      .s2-axis span:last-child { transform: translateX(-100%); }
      .s2-rows { list-style: none; margin: 0; padding: 0; display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; }
      .s2-row { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; row-gap: var(--space-1); padding-block: var(--space-4); border-top: 1px solid var(--c-line); }
      .s2-name { display: grid; gap: 0; min-width: 0; }
      .s2-name b { font-weight: 600; margin-bottom: var(--space-1); }
      .s2-name span { color: var(--c-muted); font-size: var(--meta); line-height: 1.5; }
      .s2-name span + span { color: var(--c-faint); }
      .s2-track { position: relative; height: var(--space-6); }
      .s2-track::before { content: ""; position: absolute; inset-inline: 0; top: 50%; border-top: 1px solid var(--c-line-strong); }
      .s2-tk { position: absolute; top: 25%; bottom: 25%; border-inline-start: 1px solid var(--c-line); }
      .s2-seg { position: absolute; top: 50%; height: 3px; transform: translateY(-50%); background: currentColor; }
      .s2-goal { position: absolute; top: 0; bottom: 0; width: 2px; transform: translateX(-50%); background: var(--c-muted); }
      .s2-dot { position: absolute; top: 50%; width: var(--space-3); height: var(--space-3); border-radius: var(--r-lg); background: var(--c-ink); transform: translate(-50%, -50%); box-shadow: 0 0 0 2px var(--c-bg); }
      .s2-hero .s2-dot { box-shadow: 0 0 0 2px var(--c-surface); }
      .s2-val { display: grid; justify-items: end; align-self: center; gap: 0; }
      .s2-row .s2-track { align-self: center; }
      .s2-hscale { display: grid; gap: var(--space-1); padding-top: var(--gap-group); border-top: 1px solid var(--c-line); }
      .s2-hlabels { position: relative; height: 1.5em; font-size: var(--meta); }
      .s2-hlabels span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }
      .s2-hlabels .is-goal { color: var(--c-muted); }
      .s2-hlabels .is-real { font-weight: 600; }
      .s2-hlabels .is-l { transform: translateX(calc(-100% - var(--space-2))); }
      .s2-hlabels .is-r { transform: translateX(var(--space-2)); }
      .s2-axis.is-hero { grid-column: auto; }
      .s2-val b { font-size: var(--section); font-weight: 620; }
      .s2-val span { color: var(--c-muted); font-size: var(--meta); }
      .s2-say { grid-column: 2 / -1; color: var(--c-muted); font-size: var(--ui); line-height: 1.55; }
      .s2-say b { font-weight: 600; }
      .s2-legend { display: flex; flex-wrap: wrap; gap: var(--gap-inline) var(--gap-panel); color: var(--c-muted); font-size: var(--meta); }
      .s2-legend span { display: inline-flex; align-items: center; gap: var(--gap-inline); }
      .s2-legend i { display: inline-block; }
      .s2-legend .k-goal { width: 2px; height: var(--space-4); background: var(--c-muted); }
      .s2-legend .k-dot { width: var(--space-3); height: var(--space-3); border-radius: var(--r-lg); background: var(--c-ink); }
      .s2-table { width: 100%; border-collapse: collapse; font-size: var(--ui); table-layout: fixed; }
      .s2-table col.c-name { width: 34%; }
      .s2-table th, .s2-table td { padding: var(--space-3) var(--space-2); border-bottom: 1px solid var(--c-line); text-align: right; vertical-align: baseline; }
      .s2-table th:first-child { text-align: left; padding-inline-start: 0; }
      .s2-table thead th { color: var(--c-muted); font-size: var(--meta); font-weight: 500; }
      .s2-table tbody th { font-weight: 500; }
      .s2-table tbody tr:first-child > * { font-weight: 620; }
      .s2-table td small { display: block; color: var(--c-faint); font-size: var(--meta); font-weight: 400; }
      .s2-table .badge { margin-inline-start: var(--space-2); color: var(--c-hard); background: color-mix(in srgb, var(--c-hard) 11%, transparent); }
      .s2-note, .s2-foot { color: var(--c-muted); font-size: var(--ui); line-height: 1.6; }
      .s2-foot { color: var(--c-faint); font-size: var(--meta); }
      .s2-read { min-height: 1.5em; color: var(--c-muted); font-size: var(--meta); }
      .s2-chart { --chart-bg: var(--c-bg); }
      @media (max-width: 760px) {
        .s2-page .page-actions .btn { min-height: var(--touch-min); }
        .s2-hero { padding: var(--panel-inset); }
        .s2-pair { gap: var(--gap-panel); }
        .s2-pair > div { flex: 1 1 8em; }
        .s2-grid { grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--gap-field); }
        .s2-axis { grid-column: 1 / -1; }
        .s2-row { grid-template-columns: subgrid; }
        .s2-name { grid-column: 1; }
        .s2-val { grid-column: 2; grid-row: 1; }
        .s2-row .s2-track { grid-column: 1 / -1; grid-row: 2; }
        .s2-say { grid-column: 1 / -1; }
        .s2-table th, .s2-table td { padding-inline: var(--space-1); }
        .s2-table td small { display: none; }
        .s2-table .badge { display: block; margin: var(--space-1) 0 0; width: fit-content; margin-inline-start: auto; }
      }`,
    render() {
      const lo = Math.floor((Math.min(goal, r30, ...plans.flatMap((x) => [x.goal, rate(x.all)])) - 0.02) * 20) / 20;
      const X = (v) => (((Math.max(lo, Math.min(1, v)) - lo) / (1 - lo)) * 100).toFixed(2);
      const ticks = lineTicks(lo);
      const track = (g, r) => {
        const a = Math.min(g, r), b = Math.max(g, r);
        return `<div class="s2-track" role="img" aria-label="目标 ${pct(g)}，实际 ${pct(r)}">${ticks.map((v) => `<b class="s2-tk" style="left:${X(v)}%"></b>`).join("")}<i class="s2-seg s2-${versus(r, g).tone}" style="left:${X(a)}%;width:${(X(b) - X(a)).toFixed(2)}%"></i><i class="s2-goal" style="left:${X(g)}%"></i><i class="s2-dot" style="left:${X(r)}%"></i></div>`;
      };
      const overall = versus(r30, goal);
      const rows = [...plans].sort((a, b) => Math.abs(rate(b.all) - b.goal) - Math.abs(rate(a.all) - a.goal)).map((x) => {
        const r = rate(x.all), v = versus(r, x.goal);
        const decksLine = x.names.length === 1 && x.names[0] === x.p.name ? "" : `<span>${x.names.map(esc).join("、")}</span>`;
        return `<li class="s2-row">
          <div class="s2-name"><b>${esc(x.p.name)}</b>${decksLine}<span>${n(count(x.all))} 次复习</span></div>
          ${track(x.goal, r)}
          <div class="s2-val"><b>${pct(r)}</b><span>目标 ${pctInt(x.goal)}</span></div>
          <p class="s2-say"><b class="s2-${v.tone}">${v.text}</b> · ${adviceShort(v.diff)}</p>
        </li>`;
      }).join("");
      const heroScale = `<div class="s2-hscale">
        <div class="s2-hlabels" aria-hidden="true"><span class="is-goal ${r30 >= goal ? "is-l" : "is-r"}" style="left:${X(goal)}%">目标 ${pct(goal)}</span><span class="is-real ${r30 >= goal ? "is-r" : "is-l"}" style="left:${X(r30)}%">实际 ${pct(r30)}</span></div>
        ${track(goal, r30)}
        <div class="s2-axis is-hero" aria-hidden="true">${ticks.map((v) => `<span style="left:${X(v)}%">${pctInt(v)}</span>`).join("")}</div>
      </div>`;
      const youngLow = plans.filter((x) => count(x.young) && rate(x.young) < x.goal - 0.01);
      const cell = (s, g) => (count(s) ? `${pct(rate(s))}${rate(s) < g - 0.01 ? '<span class="badge">低于目标</span>' : ""}<small>${n(count(s))} 次</small>` : "—");
      const table = [
        `<tr><th scope="row">全部卡组</th><td>${pct(goal)}</td><td>${cell(R.mature30Days, goal)}</td><td>${cell(young, goal)}</td></tr>`,
        ...plans.map((x) => `<tr><th scope="row">${esc(x.p.name)}</th><td>${pctInt(x.goal)}</td><td>${cell(x.mature, x.goal)}</td><td>${cell(x.young, x.goal)}</td></tr>`),
      ].join("");
      const rates = trend.map((t) => t.rate);
      const llo = lineLo(rates, goal);
      const valid = trend.map((t, i) => [t, i]).filter(([t]) => t.rate !== null);
      const minDay = valid.reduce((b, c) => (c[0].rate < b[0].rate ? c : b))[1];
      const maxDay = valid.reduce((b, c) => (c[0].rate > b[0].rate ? c : b))[1];
      return `<div class="page s2-page">
        ${head("记住率与目标", "近 30 天，按学习计划对照你设的目标记住率", scope)}
        <section class="s2-hero" aria-label="全部卡组">
          <div class="s2-pair">
            <div><span>实际记住率</span><strong>${pct(r30)}</strong><em>${n(R.last30Days.passed)} / ${n(count(R.last30Days))} 次复习记住了</em></div>
            <div class="is-goal"><span>目标</span><strong>${pct(goal)}</strong><em>各计划 ${goalRange}，按答题数加权</em></div>
          </div>
          <p class="s2-verdict"><b class="s2-${overall.tone}">${overall.text}。</b>${advice(overall.diff)}</p>
          ${heroScale}
        </section>
        <section class="s2-sec" aria-labelledby="s2-t1">
          <header class="s2-h"><h2 id="s2-t1">各学习计划</h2><span>按偏离大小排序</span></header>
          <div class="s2-legend"><span><i class="k-goal"></i>目标</span><span><i class="k-dot"></i>近 30 天实际</span></div>
          <div class="s2-grid">
            <div class="s2-axis" aria-hidden="true">${ticks.map((v) => `<span style="left:${X(v)}%">${pctInt(v)}</span>`).join("")}</div>
            <ol class="s2-rows">${rows}</ol>
          </div>
        </section>
        <section class="s2-sec" aria-labelledby="s2-t2">
          <header class="s2-h"><h2 id="s2-t2">成熟卡与新近卡</h2><span>成熟卡指间隔 21 天及以上的卡</span></header>
          <table class="s2-table"><colgroup><col class="c-name"><col><col><col></colgroup><thead><tr><th scope="col">学习计划</th><th scope="col">目标</th><th scope="col">成熟卡</th><th scope="col">新近卡</th></tr></thead><tbody>${table}</tbody></table>
          ${youngLow.length ? `<p class="s2-note">${youngLow.map((x) => `${esc(x.p.name)}的新近卡只有 ${pct(rate(x.young))}，低于 ${pctInt(x.goal)} 的目标`).join("；")}：刚学会的内容还不稳，成熟以后记得住。可以检查学习步骤，或者把难记的卡拆开。</p>` : ""}
        </section>
        <section class="s2-sec s2-chart" aria-labelledby="s2-t3">
          <header class="s2-h"><h2 id="s2-t3">每日记住率</h2><span>近 30 天 · 虚线是目标 ${pct(goal)}</span></header>
          ${line("s2-l", rates, { lo: llo, goal, goalText: `目标 ${pct(goal)}`, ticks: lineTicks(llo), label: "近 30 天每天的记住率", x0: fDay.format(trend[0].ms), x1: "今天" })}
          <p class="s2-read" aria-live="polite" data-default="最低 ${esc(trendText(minDay))}；最高 ${esc(trendText(maxDay))}"></p>
        </section>
        <p class="s2-foot">${allDefault ? "各计划都还在用 FSRS-6 的默认参数，没有按你的复习记录优化过；实际记住率高于目标，可能与此有关。" : ""}${idlePlans.length ? `${idlePlans.map((p) => esc(p.name)).join("、")} 计划下没有可见的卡组，未列出。` : ""}</p>
      </div>`;
    },
    mount(main) {
      const out = main.querySelector(".s2-read");
      lineScrub(main.querySelector(".s2-l-plot"), out, trend.length, (i) => (i === null ? out.dataset.default : trendText(i)));
    },
  });

  /* V3 ---------------------------------------------------------------------------------------------------------------- */
  const calLevel = (v) => (!v ? 0 : v <= 25 ? 1 : v <= 50 ? 2 : v <= 100 ? 3 : 4);
  const clearText = (extra) => {
    const c = clearing(extra);
    return `<p class="s3-result"><strong>${n(c.days)}</strong> 天清完</p>
      <p class="s3-muted">${n(S.overdue)} ÷ ${n(extra)} ≈ ${(S.overdue / extra).toFixed(1)}，向上取整，从今天算起。这 ${n(c.days)} 天每天约 ${n(c.lo)}–${n(c.hi)} 张（当天到期 + ${n(extra)} 张）；你近 30 天平均每天作答 ${round(avg30)} 次。</p>`;
  };
  versions.push({
    id: 3,
    name: "负荷日历",
    idea: `把未来 30 天的到期量排成周一开头的月历，格子写日期和张数，底色按 4 档（≤25、26–50、51–100、100 以上）用 --forecast-bar 的浓淡区分；今天写“${n(up[0])}（含逾期 ${n(S.overdue)}）”。旁边是积压建议：每天在当天到期量之外多学 N 张，天数 = ⌈逾期 ÷ N⌉，并给出这几天每天的张数范围（今天按 ${n(up[0])} − ${n(S.overdue)} = ${n(freshToday)} 张新到期计）。`,
    css: `
      .s3-page { max-width: 1120px; display: grid; gap: var(--gap-section); }
      .s3-page > .page-head { margin: 0; }
      .s3-layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 22em); gap: var(--gap-section); align-items: start; }
      .s3-h { display: flex; align-items: baseline; justify-content: space-between; gap: var(--gap-label) var(--gap-field); flex-wrap: wrap; margin-bottom: var(--gap-group); }
      .s3-h h2 { font-size: var(--section); font-weight: 620; }
      .s3-h span { color: var(--c-muted); font-size: var(--meta); }
      .s3-cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--space-1); }
      .s3-wd { padding-block-end: var(--space-1); color: var(--c-faint); font-size: var(--meta); text-align: center; }
      .s3-day { position: relative; display: grid; align-content: space-between; gap: var(--space-1); min-width: 0; min-height: 88px; padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3); border-radius: var(--r-md); background: var(--c-surface); border: 1px solid var(--c-line); }
      .s3-day[data-l="1"] { background: color-mix(in srgb, var(--forecast-bar) 16%, var(--c-surface)); }
      .s3-day[data-l="2"] { background: color-mix(in srgb, var(--forecast-bar) 30%, var(--c-surface)); }
      .s3-day[data-l="3"] { background: color-mix(in srgb, var(--forecast-bar) 46%, var(--c-surface)); }
      .s3-day[data-l="4"] { background: color-mix(in srgb, var(--forecast-bar) 62%, var(--c-surface)); }
      .s3-day[data-l] { border-color: transparent; }
      .s3-day.is-off { background: transparent; border-style: dashed; border-color: var(--c-line); }
      .s3-day.is-off .s3-date { color: var(--c-faint); }
      .s3-day.is-today { outline: 2px solid var(--c-accent); outline-offset: -2px; }
      .s3-date { color: var(--c-muted); font-size: var(--meta); white-space: nowrap; }
      .s3-day.is-today .s3-date { color: var(--c-accent); font-weight: 600; }
      .s3-day strong { font-size: var(--section); font-weight: 620; line-height: 1.2; }
      .s3-od { font-size: var(--meta); color: var(--c-ink); white-space: nowrap; }
      .s3-short { display: none; }
      .s3-key { display: flex; flex-wrap: wrap; align-items: center; gap: var(--gap-inline) var(--gap-group); margin-top: var(--gap-group); color: var(--c-muted); font-size: var(--meta); }
      .s3-key span { display: inline-flex; align-items: center; gap: var(--gap-inline); }
      .s3-key i { width: var(--space-4); height: var(--space-4); border-radius: calc(var(--r-sm) / 2); background: var(--c-surface); border: 1px solid var(--c-line); }
      .s3-key i[data-l] { border-color: transparent; }
      .s3-key i[data-l="1"] { background: color-mix(in srgb, var(--forecast-bar) 16%, var(--c-surface)); }
      .s3-key i[data-l="2"] { background: color-mix(in srgb, var(--forecast-bar) 30%, var(--c-surface)); }
      .s3-key i[data-l="3"] { background: color-mix(in srgb, var(--forecast-bar) 46%, var(--c-surface)); }
      .s3-key i[data-l="4"] { background: color-mix(in srgb, var(--forecast-bar) 62%, var(--c-surface)); }
      .s3-note { margin-top: var(--gap-field); color: var(--c-faint); font-size: var(--meta); line-height: 1.6; }
      .s3-side { display: grid; gap: var(--gap-panel); padding: var(--panel-inset); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); }
      .s3-block { display: grid; gap: var(--gap-field); }
      .s3-block + .s3-block { padding-top: var(--gap-panel); border-top: 1px solid var(--c-line); }
      .s3-side h2 { font-size: var(--section); font-weight: 620; }
      .s3-side h3 { font-size: var(--text); font-weight: 600; }
      .s3-big { display: flex; align-items: baseline; gap: var(--gap-inline); }
      .s3-big strong, .s3-result strong { font-size: var(--queue-size); font-weight: 600; line-height: 1.05; letter-spacing: -.03em; }
      .s3-big span, .s3-result { color: var(--c-muted); font-size: var(--text); }
      .s3-result { display: flex; align-items: baseline; gap: var(--gap-inline); }
      .s3-result strong { color: var(--c-ink); }
      .s3-muted { color: var(--c-muted); font-size: var(--ui); line-height: 1.6; }
      .s3-out { display: grid; gap: var(--gap-inline); }
      .s3-seg { justify-self: start; }
      .s3-list { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
      .s3-list li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 6em) 2.5em; align-items: center; gap: var(--gap-field); font-size: var(--ui); }
      .s3-list span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .s3-list i { display: block; height: var(--space-2); border-radius: calc(var(--r-sm) / 2); background: var(--forecast-bar); }
      .s3-list b { text-align: right; font-weight: 600; }
      .s3-limit { display: grid; gap: var(--gap-field); justify-items: start; }
      @media (max-width: 1100px) { .s3-layout { grid-template-columns: minmax(0, 1fr); } }
      @media (max-width: 760px) {
        .s3-cal { gap: var(--space-1); }
        .s3-day { min-height: 60px; padding: var(--space-1) var(--space-2); border-radius: var(--r-sm); }
        .s3-day strong { font-size: var(--ui); }
        .s3-full, .s3-od, .s3-tag { display: none; }
        .s3-short { display: inline; }
        .s3-seg { justify-self: stretch; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
        .s3-seg button { height: var(--touch-min); }
        .s3-limit .btn { min-height: var(--touch-min); }
      }`,
    render() {
      const startO = -todayW, endO = 30 + (6 - ((todayW + 30) % 7));
      const wd = ["一", "二", "三", "四", "五", "六", "日"].map((d) => `<span class="s3-wd" aria-hidden="true"><span class="s3-full">周</span>${d}</span>`).join("");
      const cells = [];
      for (let o = startO; o <= endO; o++) {
        const dt = new Date(at(o)), D = dt.getDate(), M = dt.getMonth() + 1;
        const date = D === 1 || o === startO ? `<span class="s3-full">${M}月${D}日</span><span class="s3-short">${D === 1 ? `${M}月` : D}</span>` : `${D}`;
        if (o < 0 || o > 30) { cells.push(`<div class="s3-day is-off"><span class="s3-date">${date}</span></div>`); continue; }
        const v = up[o];
        const tag = o === 0 ? '<span class="s3-tag"> 今天</span>' : o === 1 ? '<span class="s3-tag"> 明天</span>' : "";
        cells.push(`<div class="s3-day${o === 0 ? " is-today" : ""}" data-l="${calLevel(v)}" aria-label="${esc(dayText(at(o)))}，${n(v)} 张${o === 0 && S.overdue ? `，含逾期 ${n(S.overdue)} 张` : ""}"><span class="s3-date">${date}${tag}</span><strong>${n(v)}</strong>${o === 0 && S.overdue ? `<span class="s3-od">含逾期 ${n(S.overdue)}</span>` : ""}</div>`);
      }
      const peak = next30.indexOf(Math.max(...next30));
      const backlog = tree.map((d) => ({ d, v: per(d).overdue })).filter((x) => x.v).sort((a, b) => b.v - a.v);
      const bmax = Math.max(1, ...backlog.map((x) => x.v));
      const capped = tree.filter((d) => d.limitedReviews > 0);
      const key = [["0", "没有"], ["1", "1–25"], ["2", "26–50"], ["3", "51–100"], ["4", "100 以上"]].map(([l, t]) => `<span><i${l === "0" ? "" : ` data-l="${l}"`}></i>${t}</span>`).join("");
      return `<div class="page s3-page">
        ${head("复习负荷", "未来 30 天每天要复习多少张，以及怎样消化逾期")}
        <div class="s3-layout">
          <section aria-labelledby="s3-t1">
            <header class="s3-h"><h2 id="s3-t1">${fDay.format(at(0))}–${fDay.format(at(30))}</h2><span>未来 30 天共 ${n(sum(next30))} 张，日均 ${round(sum(next30) / 30)} 张；最忙的是${peak === 0 ? "明天" : fDay.format(at(peak + 1))}，${n(next30[peak])} 张</span></header>
            <div class="s3-cal">${wd}${cells.join("")}</div>
            <div class="s3-key" aria-hidden="true">${key}</div>
            <p class="s3-note">格子里是当天到期的复习和学习中卡片，不含新卡，也不受每日上限截断，所以今天是 ${n(up[0])} 张（含逾期 ${n(S.overdue)} 张）。首页的“今天 ${n(totals.due)} 张”是新卡 ${n(totals.new)} + 学习中 ${n(totals.learning)} + 上限内的复习 ${n(totals.review)}。</p>
          </section>
          <aside class="s3-side" aria-label="积压">
            <section class="s3-block">
              <h2>积压</h2>
              <p class="s3-big"><strong>${n(S.overdue)}</strong><span>张复习已逾期</span></p>
              <p class="s3-muted">今天到期的 ${n(up[0])} 张里，${share(S.overdue, up[0])} 是之前没复习完的。</p>
            </section>
            <section class="s3-block">
              <h3>每天多学几张</h3>
              <div class="seg s3-seg" role="group" aria-label="每天多学的张数">${[20, 40, 60].map((v) => `<button type="button" data-n="${v}" class="${v === 40 ? "is-on" : ""}" aria-pressed="${v === 40}">${v} 张</button>`).join("")}</div>
              <div class="s3-out" data-clear aria-live="polite">${clearText(40)}</div>
            </section>
            <section class="s3-block">
              <h3>逾期在哪些卡组</h3>
              <ul class="s3-list">${backlog.map((x) => `<li><span>${esc(x.d.shortName)}</span><i style="width:${((x.v / bmax) * 100).toFixed(1)}%"></i><b>${n(x.v)}</b></li>`).join("")}</ul>
            </section>
            ${capped.map((d) => `<section class="s3-block s3-limit"><p class="s3-muted">${esc(d.shortName)} 今天到期 ${n(per(d).upcoming[0])} 张，每日上限 ${n(d.plan.reviewsPerDay)} 张，有 ${n(d.limitedReviews)} 张要排到明天以后。</p><button type="button" class="btn btn-ghost btn-small">今天加量 ${n(d.limitedReviews)} 张</button></section>`).join("")}
          </aside>
        </div>
      </div>`;
    },
    mount(main) {
      const seg = main.querySelector(".s3-seg");
      const out = main.querySelector("[data-clear]");
      seg?.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-n]");
        if (!b) return;
        seg.querySelectorAll("button").forEach((x) => { x.classList.toggle("is-on", x === b); x.setAttribute("aria-pressed", String(x === b)); });
        out.innerHTML = clearText(Number(b.dataset.n));
      });
    },
  });

  /* V4 ---------------------------------------------------------------------------------------------------------------- */
  const months = (() => {
    const out = [];
    for (let i = first; i <= T; i++) {
      const dt = new Date(dayMs(i)), key = `${dt.getFullYear()}-${dt.getMonth()}`;
      let m = out.at(-1);
      if (!m || m.key !== key) out.push((m = { key, ms: dayMs(i), reviews: 0, active: 0, days: 0 }));
      m.reviews += revs[i];
      m.days += 1;
      if (revs[i]) m.active += 1;
    }
    return out;
  })();
  versions.push({
    id: 4,
    name: "日历热力图",
    idea: "近 52 周的复习热力图做主角：行固定为周一到周日，列按自然周对齐（共 53 列，首尾两列不满），月份标在上方，约 12px 的方块，今天用朱印描边；手机上拆成三段。颜色按当天复习次数分 5 档（平方根刻度，图例写出每档范围）。下方汇总复习总次数、学习天数占比（从第一次复习那天算起）和最长中断天数，不显示连胜。悬停或点格子显示当天数字。",
    css: `${heatCss("s4-h", "var(--space-3)")}
      .s4-page { max-width: 1040px; display: grid; gap: var(--gap-section); }
      .s4-page > .page-head { margin: 0; }
      .s4-panel { display: grid; gap: var(--gap-group); padding: var(--panel-inset); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); min-width: 0; }
      .s4-bands { display: none; gap: var(--gap-group); --cell: var(--space-4); }
      .s4-bands .s4-h { --cell: var(--space-4); }
      .s4-foot { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--gap-inline) var(--gap-panel); min-height: var(--space-8); }
      .s4-read { font-size: var(--ui); font-weight: 500; }
      .s4-key { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--gap-field); color: var(--c-faint); font-size: var(--meta); }
      .s4-key span { display: inline-flex; align-items: center; gap: var(--space-1); }
      .s4-key i { display: block; width: var(--space-3); height: var(--space-3); border-radius: calc(var(--r-sm) / 3); background: var(--h0); }
      .s4-key i[data-l="1"] { background: var(--h1); } .s4-key i[data-l="2"] { background: var(--h2); } .s4-key i[data-l="3"] { background: var(--h3); } .s4-key i[data-l="4"] { background: var(--h4); }
      .s4-sum { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 0; }
      .s4-sum > div { display: grid; align-content: start; gap: var(--gap-label); padding-inline: var(--space-6); min-width: 0; }
      .s4-sum > div:first-child { padding-inline-start: 0; }
      .s4-sum > div + div { border-inline-start: 1px solid var(--c-line); }
      .s4-sum dt { color: var(--c-muted); font-size: var(--ui); }
      .s4-sum dd { margin: 0; color: var(--c-muted); font-size: var(--meta); line-height: 1.5; }
      .s4-sum dd.s4-n { color: var(--c-ink); font-size: var(--title); font-weight: 620; line-height: 1.3; }
      .s4-sum dd.s4-n small { font-size: var(--ui); font-weight: 400; color: var(--c-muted); margin-inline-start: var(--space-1); }
      .s4-sec { display: grid; gap: var(--gap-group); }
      .s4-sec h2 { font-size: var(--section); font-weight: 620; }
      .s4-months { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; gap: var(--space-2) var(--gap-field); margin: 0; font-size: var(--ui); }
      .s4-months dt { color: var(--c-muted); }
      .s4-months dd { margin: 0; }
      .s4-months .s4-bar i { display: block; height: var(--space-2); border-radius: calc(var(--r-sm) / 2); background: var(--h3); }
      .s4-months .s4-c { text-align: right; font-weight: 600; }
      .s4-months .s4-dd { text-align: right; color: var(--c-muted); font-size: var(--meta); }
      @media (max-width: 760px) {
        .s4-page .page-actions .btn { min-height: var(--touch-min); }
        .s4-wide { display: none; }
        .s4-bands { display: grid; }
        .s4-sum { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: var(--gap-panel); }
        .s4-sum > div { padding-inline: var(--space-3); }
        .s4-sum > div:nth-child(odd) { padding-inline-start: 0; border-inline-start: 0; }
      }`,
    render() {
      const cols = weekCols(53);
      const max = Math.max(1, ...revs);
      const ranges = levelRanges(max);
      const full = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
      const short = ["一", "二", "三", "四", "五", "六", "日"];
      const bands = [cols.slice(0, 18), cols.slice(18, 36), cols.slice(36)].map((b) => heat("s4-h", b, { max, rows: short, label: "复习热力图（分段）" })).join("");
      const total = sum(revs), act = activeDays(revs);
      const mmax = Math.max(1, ...months.map((m) => m.reviews));
      return `<div class="page s4-page">
        ${head("复习记录", `近 52 周每天的复习次数（${fDay.format(dayMs(0))}–今天）`, scope)}
        <section class="s4-panel" aria-label="复习热力图">
          <div class="s4-wide">${heat("s4-h", cols, { max, rows: full, label: "近 52 周每天的复习次数，行是周一到周日，列是自然周" })}</div>
          <div class="s4-bands">${bands}</div>
          <div class="s4-foot">
            <p class="s4-read" aria-live="polite"></p>
            <div class="s4-key" aria-label="颜色分档">${ranges.map((t, l) => `<span><i data-l="${l}"></i>${t}</span>`).join("")}<span>次</span></div>
          </div>
        </section>
        <dl class="s4-sum">
          <div><dt>复习</dt><dd class="s4-n">${n(total)}<small>次</small></dd><dd>近 52 周合计</dd></div>
          <div><dt>学习天数</dt><dd class="s4-n">${n(act)}<small>天</small></dd><dd>${fDay.format(dayMs(first))}开始学习以来 ${n(sinceStart)} 天里占 ${share(act, sinceStart)}，占 52 周的 ${share(act, hist.length)}</dd></div>
          <div><dt>最长中断</dt><dd class="s4-n">${n(gap.len)}<small>天</small></dd><dd>${gap.len ? gapText : "开始以来没有中断"}</dd></div>
          <div><dt>学习的日子</dt><dd class="s4-n">${round(act ? total / act : 0)}<small>次 / 天</small></dd><dd>平均每个学习日的复习次数</dd></div>
        </dl>
        <section class="s4-sec" aria-labelledby="s4-t1">
          <h2 id="s4-t1">按月</h2>
          <dl class="s4-months">${months.map((m) => `<dt>${fMon.format(m.ms)}</dt><dd class="s4-bar"><i style="width:${((m.reviews / mmax) * 100).toFixed(1)}%"></i></dd><dd class="s4-c">${n(m.reviews)} 次</dd><dd class="s4-dd">学习 ${n(m.active)} / ${n(m.days)} 天</dd>`).join("")}</dl>
        </section>
      </div>`;
    },
    mount(main) {
      const out = main.querySelector(".s4-read");
      const text = (i) => `${i === T ? "今天" : dayText(dayMs(i))} · ${revs[i] ? `${n(revs[i])} 次复习` : "没有复习"}`;
      const both = main.querySelector(".s4-panel");
      heatScrub(both, out, (i) => text(i ?? T));
    },
  });

  /* V5 ---------------------------------------------------------------------------------------------------------------- */
  versions.push({
    id: 5,
    name: "问答式单列",
    idea: "约 680px 的单栏，按四个问题排成四节：记得牢吗、跟得上吗、接下来多忙、坚持得怎么样。每节先给一句由数据生成的结论（大字），再给一张小图和一行说明。积压用“逾期张数”对比“近 30 天日均作答次数”判断是否跟得上；坚持只看学习天数和复习量，不算连胜。",
    css: `${lineCss("s5-l", "96px")}${barCss("s5-b", "104px")}${heatCss("s5-h", "var(--space-4)")}
      .s5-page { max-width: calc(680px + 2 * var(--gutter)); }
      .s5-l { padding-inline-start: 0; }
      .s5-page > .page-head { margin-bottom: var(--gap-section); }
      .s5-q { --chart-bg: var(--c-bg); display: grid; gap: var(--gap-group); padding-block: var(--space-8); border-top: 1px solid var(--c-line); }
      .s5-ask { display: flex; align-items: center; gap: var(--gap-inline); color: var(--c-muted); font-size: var(--ui); font-weight: 600; }
      .s5-ask b { display: inline-grid; place-items: center; width: var(--space-6); height: var(--space-6); border-radius: var(--r-lg); border: 1px solid var(--c-line-strong); color: var(--c-muted); font-size: var(--meta); font-weight: 600; }
      .s5-say { font-size: var(--title); font-weight: 620; line-height: 1.4; letter-spacing: -.012em; text-wrap: pretty; }
      .s5-viz { padding-block: var(--space-2); min-width: 0; }
      .s5-note { color: var(--c-muted); font-size: var(--ui); line-height: 1.65; }
      .s5-cmp { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--space-3) var(--gap-field); margin: 0; font-size: var(--ui); }
      .s5-cmp dt { color: var(--c-muted); }
      .s5-cmp dd { margin: 0; }
      .s5-cmp .s5-track i { display: block; height: var(--space-3); border-radius: calc(var(--r-sm) / 2); background: var(--forecast-bar); }
      .s5-cmp .s5-track i.is-tea { background: var(--c-tea); }
      .s5-cmp .s5-v { text-align: right; font-weight: 600; white-space: nowrap; }
      @media (max-width: 760px) {
        .s5-q { padding-block: var(--space-6); }
      }`,
    render() {
      const t = versus(r30, goal);
      const c = clearing(40);
      const peak = next7.indexOf(Math.max(...next7));
      const lateAvg = sum(up.slice(8, 31)) / 23;
      const cols = weekCols(13);
      const shown = cols.flat().filter((i) => i >= 0).map((i) => revs[i]);
      const rates = trend.map((x) => x.rate);
      const lo = lineLo(rates, goal);
      const capacity = Math.round(avg30);
      const cmax = Math.max(S.overdue, capacity, 1);
      const a30 = activeDays(last30), aP30 = activeDays(prev30);
      const delta = avgPrev30 ? (sum(last30) - sum(prev30)) / sum(prev30) : null;
      const qa = [
        {
          q: "记得牢吗？",
          say: `${r30 >= goal - 0.01 ? "记得牢。" : "比计划忘得多。"}近 30 天记住了 ${pct(r30)}，${t.tone === "near" ? "和目标基本一致" : `比目标${t.tone === "up" ? "高" : "低"} ${pp(t.diff)}`}。`,
          viz: line("s5-l", rates, { lo, goal, goalText: `目标 ${pct(goal)}`, label: "近 30 天每天的记住率", x0: fDay.format(trend[0].ms), x1: "今天" }),
          note: `成熟卡 ${pct(rMature)}，新近卡 ${pct(rate(young))}。目标按各卡组的目标（${goalRange}）以答题数加权。`,
        },
        {
          q: "跟得上吗？",
          say: S.overdue ? `${S.overdue <= capacity ? "有积压，但不到一天的量" : "积压超过一天的量"}：${n(S.overdue)} 张复习已经逾期。` : "跟得上，没有逾期的复习。",
          viz: `<dl class="s5-cmp"><dt>已逾期</dt><dd class="s5-track"><i class="is-tea" style="width:${((S.overdue / cmax) * 100).toFixed(1)}%"></i></dd><dd class="s5-v">${n(S.overdue)} 张</dd><dt>日均作答</dt><dd class="s5-track"><i style="width:${((capacity / cmax) * 100).toFixed(1)}%"></i></dd><dd class="s5-v">${n(capacity)} 次</dd></dl>`,
          note: `首页今天要学 ${n(totals.due)} 张：新卡 ${n(totals.new)}、学习中 ${n(totals.learning)}、复习中 ${n(totals.review)}${limited ? `，另有 ${n(limited)} 张超出每日上限` : ""}。每天在到期量之外多学 40 张，${n(c.days)} 天能清完逾期。`,
        },
        {
          q: "接下来多忙？",
          say: `${peak === 0 ? "明天" : fDay.format(at(peak + 1))}最忙，${n(next7[peak])} 张；之后会降到每天 ${round(lateAvg)} 张左右。`,
          viz: bars("s5-b", next30, { show: "peak", label: "未来 30 天每天到期的卡片", axis: thirtyAxis(30) }),
          note: `未来 7 天共 ${n(sum(next7))} 张，日均 ${round(sum(next7) / 7)} 张；第 8–30 天日均 ${round(lateAvg)} 张。只含到期的复习和学习中卡片，不含新卡。`,
        },
        {
          q: "坚持得怎么样？",
          say: a30 === 30 ? `每天都在学：近 30 天复习了 ${n(sum(last30))} 次。` : `近 30 天学了 ${n(a30)} 天，复习 ${n(sum(last30))} 次。`,
          viz: `${heat("s5-h", cols, { max: Math.max(1, ...shown), label: "近 13 周每天的复习次数" })}`,
          note: `${delta !== null ? `比前 30 天${delta >= 0 ? "多" : "少"} ${Math.round(Math.abs(delta) * 100)}%（前 30 天复习 ${n(sum(prev30))} 次，学了 ${n(aP30)} 天）。` : ""}${gap.len ? `开始以来最长中断 ${n(gap.len)} 天，在 ${gapText}。` : ""}`,
        },
      ];
      return `<div class="page s5-page">
        ${head("统计", `${esc(todayLabel)} · 全部卡组`)}
        ${qa.map((x, k) => `<section class="s5-q" aria-label="${x.q}"><p class="s5-ask"><b>${k + 1}</b>${x.q}</p><h2 class="s5-say">${x.say}</h2><div class="s5-viz">${x.viz}</div><p class="s5-note">${x.note}</p></section>`).join("")}
      </div>`;
    },
  });

  /* V6 ---------------------------------------------------------------------------------------------------------------- */
  const deckRows = decks.map((d) => {
    const p = per(d);
    const r30d = rate(p.retention.last30Days);
    return { d, due: dueOf(d), over: p.overdue, r7: rate(p.retention.last7Days), r30: r30d, n30: count(p.retention.last30Days), next: p.upcoming.slice(1, 8), next7: sum(p.upcoming.slice(1, 8)) };
  });
  const COLS6 = [
    { key: "name", label: "卡组", dir: 1 },
    { key: "due", label: "今天待学", dir: -1 },
    { key: "over", label: "逾期", dir: -1 },
    { key: "r7", label: "近 7 天", dir: 1 },
    { key: "r30", label: "近 30 天", dir: 1 },
    { key: "next7", label: "未来 7 天", dir: -1 },
  ];
  const spark = (vals, max) => `<span class="s6-spark" aria-hidden="true">${vals.map((v) => `<i style="--v:${(v / Math.max(1, max)).toFixed(3)}"></i>`).join("")}</span>`;
  function tableRows(key, dir) {
    const byId = new Map(deckRows.map((r) => [r.d.id, r]));
    const cmp = (a, b) => (key === "name" ? coll.compare(a.d.shortName, b.d.shortName) * dir : ((a[key] ?? -1) - (b[key] ?? -1)) * dir || coll.compare(a.d.shortName, b.d.shortName));
    const walk = (nodes, out = []) => {
      nodes.map((x) => byId.get(x.id)).sort(cmp).forEach((r) => { out.push(r); walk(r.d.children, out); });
      return out;
    };
    return walk(tree).map((r) => {
      const v = r.r30 === null ? null : versus(r.r30, goalOf(r.d));
      const max = Math.max(...r.next);
      return `<div class="s6-row${r.d.children.length ? " is-parent" : ""}" role="row" style="--depth:${r.d.depth}">
        <div class="s6-name" role="rowheader"><span>${esc(r.d.shortName)}</span></div>
        <div class="s6-c s6-due" role="cell" data-label="待学"><b>${n(r.due)}</b>${r.d.limitedReviews ? `<small>+${n(r.d.limitedReviews)} 超上限</small>` : ""}</div>
        <i class="s6-br" aria-hidden="true"></i>
        <div class="s6-c s6-over${r.over ? "" : " is-none"}" role="cell" data-label="逾期">${n(r.over)}</div>
        <div class="s6-c s6-r7" role="cell" data-label="7 天">${pct(r.r7)}</div>
        <div class="s6-c s6-r30" role="cell" data-label="30 天"><b>${pct(r.r30)}</b>${v ? `<small class="s6-${v.tone}">${v.short}</small>` : ""}</div>
        <div class="s6-c s6-next" role="cell" data-label="未来 7 天">${spark(r.next, max)}<b>${n(r.next7)}</b></div>
      </div>`;
    }).join("");
  }
  versions.push({
    id: 6,
    name: "卡组对比表",
    idea: "一张表比较所有卡组（子卡组缩进，父卡组含子卡组）：今天待学（与首页同口径，超出上限另注）、逾期、近 7 天和近 30 天记住率（与该卡组目标比，相差不到 1 个百分点算接近），以及未来 7 天的迷你柱（每行按自身最大值）。点表头排序，只在同级之间排，层级不打乱；底部是全部卡组的汇总行。",
    css: `
      .s6-page { max-width: 1080px; }
      .s6-page > .page-head { margin-bottom: var(--gap-panel); }
      .s6-c small.s6-down { color: var(--c-hard); font-weight: 600; }
      .s6-table { --cols: minmax(0, 1fr) 6.5em 4.5em 5.5em 9em 10.5em; background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); padding-inline: var(--panel-inset); }
      .s6-head, .s6-row, .s6-total { display: grid; grid-template-columns: var(--cols); align-items: center; column-gap: var(--gap-group); }
      .s6-head { min-height: var(--space-12); border-bottom: 1px solid var(--c-line-strong); }
      .s6-head > * { justify-self: end; }
      .s6-head > :first-child { justify-self: start; }
      .s6-head .btn { gap: var(--space-1); margin-inline: calc(-1 * var(--space-3)); }
      .s6-head .btn[aria-sort="none"] svg { opacity: 0; }
      .s6-head .btn[data-dir="1"] svg { transform: rotate(180deg); }
      .s6-head .btn[aria-sort]:not([aria-sort="none"]) { color: var(--c-ink); }
      .s6-row { min-height: var(--space-14); border-bottom: 1px solid var(--c-line); }
      .s6-name { min-width: 0; padding-inline-start: calc(var(--depth) * var(--tree-indent)); }
      .s6-name span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
      .s6-row.is-parent .s6-name span { font-weight: 620; }
      .s6-c { display: grid; justify-items: end; gap: 0; text-align: right; white-space: nowrap; }
      .s6-c b { font-weight: 600; }
      .s6-c small { font-size: var(--meta); color: var(--c-muted); }
      .s6-over.is-none, .s6-r7 { color: var(--c-muted); }
      .s6-next { display: flex; align-items: center; justify-content: flex-end; gap: var(--gap-field); }
      .s6-next b { min-width: 2.5em; }
      .s6-spark { display: flex; align-items: flex-end; gap: calc(var(--space-1) / 2); height: var(--space-6); width: 4.5em; }
      .s6-spark i { flex: 1; height: calc(100% * var(--v)); min-height: 1px; background: var(--forecast-bar); }
      .s6-total { min-height: var(--space-16); font-weight: 620; }
      .s6-total .s6-c small { font-weight: 400; }
      .s6-sortbar, .s6-br { display: none; }
      .s6-note { margin-top: var(--gap-group); color: var(--c-faint); font-size: var(--meta); line-height: 1.6; }
      @media (hover: hover) { .s6-row:hover { background: var(--hover); } }
      @media (max-width: 760px) {
        .s6-table { padding-inline: var(--space-4); }
        .s6-head { display: none; }
        .s6-sortbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--gap-inline); margin-bottom: var(--gap-group); color: var(--c-muted); font-size: var(--meta); }
        .s6-sortbar .seg button { height: var(--touch-min); }
        .s6-row, .s6-total { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-3); padding-block: var(--space-3); min-height: var(--touch-min); }
        .s6-name { flex: 1 1 0; }
        .s6-due { flex: none; display: flex; align-items: baseline; gap: var(--space-1); }
        .s6-due small { display: none; }
        .s6-br { display: block; flex-basis: 100%; height: 0; }
        .s6-over, .s6-r30 { display: flex; align-items: baseline; gap: var(--space-1); font-size: var(--meta); color: var(--c-muted); }
        .s6-over { padding-inline-start: calc(var(--depth, 0) * var(--tree-indent)); }
        .s6-c[data-label]::before { content: attr(data-label); color: var(--c-faint); }
        .s6-due::before { display: none; }
        .s6-due::after { content: "张"; color: var(--c-muted); font-size: var(--meta); }
        .s6-r30 b { color: var(--c-ink); }
        .s6-r7, .s6-next { display: none; }
      }`,
    render() {
      const t = versus(r30, goal);
      const max = Math.max(...next7);
      // Numeric columns are right-aligned, so their sort arrow goes before the label to keep the label on the column edge.
      const headCells = COLS6.map((c, k) => `<button type="button" class="btn btn-quiet btn-small" data-key="${c.key}" aria-sort="${k === 0 ? "ascending" : "none"}" data-dir="${k === 0 ? 1 : c.dir}">${k ? icon("chevronDown", 14) : ""}${c.label}${k ? "" : icon("chevronDown", 14)}</button>`).join("");
      return `<div class="page s6-page">
        ${head("卡组对比", "今天、逾期、记住率和未来 7 天，按卡组并排比较")}
        <div class="s6-sortbar"><span>排序</span><div class="seg" role="group" aria-label="排序">${[["name", "名称"], ["due", "待学"], ["over", "逾期"], ["r30", "30 天记住率"]].map(([k, l]) => `<button type="button" data-key="${k}" class="${k === "name" ? "is-on" : ""}" aria-pressed="${k === "name"}">${l}</button>`).join("")}</div></div>
        <div class="s6-table" role="table" aria-label="卡组对比">
          <div class="s6-head" role="row">${headCells}</div>
          <div class="s6-body" role="rowgroup">${tableRows("name", 1)}</div>
          <div class="s6-total" role="row">
            <div class="s6-name" role="rowheader"><span>全部卡组</span></div>
            <div class="s6-c s6-due" role="cell" data-label="待学"><b>${n(totals.due)}</b>${limited ? `<small>+${n(limited)} 超上限</small>` : ""}</div>
            <i class="s6-br" aria-hidden="true"></i>
            <div class="s6-c s6-over" role="cell" data-label="逾期">${n(S.overdue)}</div>
            <div class="s6-c s6-r7" role="cell" data-label="7 天">${pct(r7)}</div>
            <div class="s6-c s6-r30" role="cell" data-label="30 天"><b>${pct(r30)}</b><small class="s6-${t.tone}">${t.short}</small></div>
            <div class="s6-c s6-next" role="cell" data-label="未来 7 天">${spark(next7, max)}<b>${n(sum(next7))}</b></div>
          </div>
        </div>
        <p class="s6-note">记住率和目标比，目标是各卡组学习计划里的目标记住率；全部卡组的目标 ${pct(goal)} 按答题数加权。“今天待学”与首页一致，按每日上限截断；未来 7 天只含到期的复习和学习中卡片。</p>
      </div>`;
    },
    mount(main) {
      const body = main.querySelector(".s6-body");
      const headBtns = [...main.querySelectorAll(".s6-head .btn")];
      const segBtns = [...main.querySelectorAll(".s6-sortbar button")];
      let state = { key: "name", dir: 1 };
      const apply = () => {
        body.innerHTML = tableRows(state.key, state.dir);
        headBtns.forEach((b) => {
          const on = b.dataset.key === state.key;
          b.setAttribute("aria-sort", on ? (state.dir === 1 ? "ascending" : "descending") : "none");
          if (on) b.dataset.dir = String(state.dir);
        });
        segBtns.forEach((b) => { const on = b.dataset.key === state.key; b.classList.toggle("is-on", on); b.setAttribute("aria-pressed", String(on)); });
      };
      const pick = (key) => {
        const col = COLS6.find((c) => c.key === key);
        state = state.key === key ? { key, dir: -state.dir } : { key, dir: col.dir };
        apply();
      };
      headBtns.forEach((b) => b.addEventListener("click", () => pick(b.dataset.key)));
      segBtns.forEach((b) => b.addEventListener("click", () => pick(b.dataset.key)));
    },
  });

  /* V7 ---------------------------------------------------------------------------------------------------------------- */
  versions.push({
    id: 7,
    name: "精简仪表盘",
    idea: "只留 4 个指标和 2 个图，去掉学习时段、卡片集和记忆深度。每个指标带一个对比：记住率是近 7 天对近 30 天，日均复习是近 30 天对前 30 天（都取自 history），明天到期对未来 7 天日均；今天待学没有昨天的数据，改为写出构成和今天已作答次数。图是未来 30 天预测（虚线是日均）和近 26 周复习热力图（行周一到周日，列是自然周）。",
    css: `${barCss("s7-b", "168px")}${heatCss("s7-h", "var(--space-6)")}
      .s7-page > .page-head { margin-bottom: var(--gap-panel); }
      .s7-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--gap-group); margin: 0 0 var(--gap-group); }
      .s7-kpi { display: grid; align-content: start; gap: var(--gap-label); min-width: 0; padding: var(--panel-inset); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); }
      .s7-kpi dt { color: var(--c-muted); font-size: var(--ui); }
      .s7-kpi dd { margin: 0; color: var(--c-muted); font-size: var(--meta); line-height: 1.5; }
      .s7-kpi .s7-big { display: flex; align-items: baseline; gap: var(--space-1); margin-block: var(--space-1) var(--space-2); color: var(--c-ink); font-size: var(--queue-size); font-weight: 600; line-height: 1.05; letter-spacing: -.03em; white-space: nowrap; }
      .s7-big small { font-size: var(--text); font-weight: 400; color: var(--c-muted); letter-spacing: 0; }
      .s7-cmp b { color: var(--c-ink); font-weight: 600; }
      .s7-q { display: inline-flex; align-items: center; gap: var(--space-1); margin-inline-end: var(--space-2); }
      .s7-q::before { content: ""; width: var(--space-2); height: var(--space-2); border-radius: var(--r-lg); background: var(--q-mark); }
      .s7-q b { color: var(--c-ink); font-weight: 600; }
      .s7-card { --chart-bg: var(--c-surface); display: grid; gap: var(--gap-group); margin-bottom: var(--gap-group); padding: var(--panel-inset); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); min-width: 0; }
      .s7-card > header { display: flex; align-items: baseline; justify-content: space-between; gap: var(--gap-label) var(--gap-field); flex-wrap: wrap; }
      .s7-card h2 { font-size: var(--section); font-weight: 620; }
      .s7-card > header span, .s7-read { color: var(--c-muted); font-size: var(--meta); }
      .s7-read { min-height: 1.5em; }
      .s7-bands { display: grid; gap: var(--gap-group); }
      .s7-hm-foot { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--gap-inline) var(--gap-field); }
      .s7-phone { display: none; }
      @media (max-width: 1100px) { .s7-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      @media (max-width: 760px) {
        .s7-page .page-actions .btn { min-height: var(--touch-min); }
        .s7-kpis { gap: var(--gap-field); }
        .s7-kpi { padding: var(--space-4); }
        .s7-wide { display: none; }
        .s7-phone { display: grid; }
      }`,
    render() {
      const avg7 = sum(next7) / 7;
      const tomorrowVs = avg7 ? (up[1] - avg7) / avg7 : 0;
      const d7 = r7 - r30;
      const dAvg = avgPrev30 ? (avg30 - avgPrev30) / avgPrev30 : null;
      const cols = weekCols(26);
      const shown = cols.flat().filter((i) => i >= 0).map((i) => revs[i]);
      const max = Math.max(1, ...shown);
      const startMs = dayMs(cols[0].find((i) => i >= 0));
      const avgN = sum(next30) / 30;
      const peak = next30.indexOf(Math.max(...next30));
      return `<div class="page s7-page" data-default="${esc(`未来 30 天共 ${n(sum(next30))} 张；最多的是${peak === 0 ? "明天" : fDay.format(at(peak + 1))}，${n(next30[peak])} 张。`)}">
        ${head("统计", "", scope)}
        <dl class="s7-kpis">
          <div class="s7-kpi"><dt>近 30 天记住率</dt><dd class="s7-big">${(r30 * 100).toFixed(1)}<small>%</small></dd><dd class="s7-cmp">近 7 天 <b>${pct(r7)}</b>，${Math.abs(d7) < 0.0005 ? "持平" : `${d7 > 0 ? "高" : "低"} ${pp(d7)}`}</dd><dd>目标 ${pct(goal)}</dd></div>
          <div class="s7-kpi"><dt>今天待学</dt><dd class="s7-big">${n(totals.due)}<small>张</small></dd><dd>${[["new", "新卡"], ["learning", "学习中"], ["review", "复习中"]].map(([q, l]) => `<span class="s7-q" data-queue="${q}">${l} <b>${n(totals[q])}</b></span>`).join("")}</dd><dd class="s7-cmp">今天已作答 <b>${n(S.today.reviews)}</b> 次${limited ? `，另有 ${n(limited)} 张超出上限` : ""}</dd></div>
          <div class="s7-kpi"><dt>明天到期</dt><dd class="s7-big">${n(up[1])}<small>张</small></dd><dd class="s7-cmp">未来 7 天日均 <b>${round(avg7)}</b> 张，明天${tomorrowVs >= 0 ? "多" : "少"} ${Math.round(Math.abs(tomorrowVs) * 100)}%</dd></div>
          <div class="s7-kpi"><dt>近 30 天日均复习</dt><dd class="s7-big">${round(avg30)}<small>次</small></dd><dd class="s7-cmp">前 30 天 <b>${round(avgPrev30)}</b> 次${dAvg === null ? "" : `，${dAvg >= 0 ? "多" : "少"} ${Math.round(Math.abs(dAvg) * 100)}%`}</dd></div>
        </dl>
        <section class="s7-card" aria-labelledby="s7-t1">
          <header><h2 id="s7-t1">未来 30 天</h2><span>到期的复习和学习中卡片，不含新卡 · 虚线是日均 ${round(avgN)} 张</span></header>
          ${bars("s7-b", next30, { show: "peak", avg: avgN, label: "未来 30 天每天到期的卡片", axis: thirtyAxis(30) })}
          <p class="s7-read" aria-live="polite"></p>
        </section>
        <section class="s7-card" aria-labelledby="s7-t2">
          <header><h2 id="s7-t2">近 26 周</h2><span>${fDay.format(startMs)}起 · 复习 ${n(sum(shown))} 次 · 学习 ${activeDays(shown)} / ${shown.length} 天</span></header>
          <div class="s7-heat">
            <div class="s7-wide">${heat("s7-h", cols, { max, label: "近 26 周每天的复习次数" })}</div>
            <div class="s7-phone s7-bands">${[cols.slice(0, 13), cols.slice(13)].map((b) => heat("s7-h", b, { max, label: "近 26 周每天的复习次数（分段）" })).join("")}</div>
          </div>
          <div class="s7-hm-foot"><p class="s7-hread s7-read" aria-live="polite"></p>${heatKey("s7-h")}</div>
        </section>
      </div>`;
    },
    mount(main) {
      const out = main.querySelector(".s7-card .s7-read");
      const def = main.querySelector(".s7-page").dataset.default;
      barScrub(main.querySelector(".s7-b-plot"), out, (i) => (i === null ? def : forecastText(next30, i)));
      heatScrub(main.querySelector(".s7-heat"), main.querySelector(".s7-hread"), (i) => (i === null || i === T ? `今天 · ${n(revs[T])} 次复习` : `${dayText(dayMs(i))} · ${revs[i] ? `${n(revs[i])} 次复习` : "没有复习"}`));
    },
  });

  /* V8 ---------------------------------------------------------------------------------------------------------------- */
  const IVL_SAY = ["刚学会或刚忘过，几天内要再见", "还在巩固", "成熟，三周以上才降到 90%", "稳固，两个月以上", "长期记忆，半年以上"];
  /** A small beeswarm: in value order, each dot takes the first lane (0, 1, −1, 2, −2 …) where it clears the previous dot. */
  function swarm(vals, gapUnits) {
    const last = new Map();
    const out = new Array(vals.length);
    vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]).forEach(([v, i]) => {
      for (let k = 0; ; k++) {
        const lane = k % 2 ? (k + 1) / 2 : -k / 2;
        if (!last.has(lane) || v - last.get(lane) >= gapUnits) {
          last.set(lane, v);
          out[i] = lane;
          return;
        }
      }
    });
    return out;
  }
  versions.push({
    id: 8,
    name: "记忆稳定性",
    idea: `从 FSRS 的记忆模型看卡片：稳定性分布用复习间隔分档近似（目标 90% 时间隔等于稳定性）；“低于目标记住率”估算为已逾期的张数，因为到期日就是回忆概率降到目标的那天，再用笔记详情里 ${n(sample.length)} 张复习卡按 FSRS-6 遗忘曲线 R = (1 + f·t/S)^(−w20) 核对此刻有几张低于目标；难度只有样本（顽固卡 ${n(sample.length - plainSample.length)} 张 + 普通复习卡 ${n(plainSample.length)} 张），明确标成样本。每个指标配一句它是什么意思，顽固卡给数量和处理入口。`,
    css: `
      .s8-page { display: grid; gap: var(--gap-section); }
      .s8-page > .page-head { margin: 0; }
      .s8-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--gap-group); margin: 0; }
      .s8-fact { display: grid; align-content: start; gap: var(--gap-inline); padding: var(--panel-inset); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); min-width: 0; }
      .s8-fact dt { display: flex; align-items: center; gap: var(--gap-inline); color: var(--c-muted); font-size: var(--ui); }
      .s8-fact dd { margin: 0; }
      .s8-big { font-size: var(--title); font-weight: 620; line-height: 1.3; }
      .s8-big small { font-size: var(--ui); font-weight: 400; color: var(--c-muted); margin-inline-start: var(--space-1); }
      .s8-what { color: var(--c-muted); font-size: var(--ui); line-height: 1.6; }
      .s8-sec { display: grid; gap: var(--gap-group); }
      .s8-h { display: grid; gap: var(--gap-label); }
      .s8-h h2 { font-size: var(--section); font-weight: 620; }
      .s8-h p { color: var(--c-muted); font-size: var(--ui); line-height: 1.6; max-width: 44em; }
      .s8-ivl { list-style: none; margin: 0; padding: 0; display: grid; }
      .s8-ivl li { display: grid; grid-template-columns: minmax(0, 15em) minmax(0, 1fr) 3.5em 3em; align-items: center; gap: var(--gap-field) var(--gap-group); min-height: var(--space-14); padding-block: var(--space-2); border-top: 1px solid var(--c-line); font-size: var(--ui); }
      .s8-ivl li:last-child { border-bottom: 1px solid var(--c-line); }
      .s8-ivl .s8-name { display: grid; min-width: 0; }
      .s8-ivl .s8-name b { font-weight: 600; text-align: left; }
      .s8-ivl .s8-name span { color: var(--c-muted); font-size: var(--meta); }
      .s8-ivl .s8-bar i { display: block; height: var(--space-2); border-radius: calc(var(--r-sm) / 2); background: var(--forecast-bar); }
      .s8-ivl b { text-align: right; font-weight: 600; }
      .s8-ivl .s8-pc { text-align: right; color: var(--c-muted); font-size: var(--meta); }
      .s8-aside { color: var(--c-faint); font-size: var(--meta); line-height: 1.6; }
      .s8-strip { display: grid; gap: var(--gap-field); }
      .s8-srow { display: grid; grid-template-columns: 9em minmax(0, 1fr); align-items: center; gap: var(--gap-field); }
      .s8-srow > span { color: var(--c-muted); font-size: var(--ui); }
      .s8-dots { position: relative; height: calc(var(--lanes) * var(--space-3) + var(--space-2)); background: linear-gradient(var(--c-line-strong), var(--c-line-strong)) 0 50% / 100% 1px no-repeat; }
      .s8-dots i { position: absolute; width: var(--space-3); height: var(--space-3); border-radius: var(--r-lg); border: 1px solid var(--c-surface); background: color-mix(in srgb, var(--c-ink) 55%, var(--c-bg)); transform: translate(-50%, -50%); }
      .s8-dots.is-weak i { background: color-mix(in srgb, var(--c-hard) 80%, var(--c-bg)); }
      .s8-scale { position: relative; height: 1.4em; margin-inline-start: calc(9em + var(--gap-field)); color: var(--c-faint); font-size: var(--meta); }
      .s8-scale span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }
      .s8-scale span:first-child { transform: translateX(calc(-1 * var(--space-3) / 2)); }
      .s8-scale span:last-child { transform: translateX(calc(-100% + var(--space-3) / 2)); }
      .s8-weak { list-style: none; margin: 0; padding: 0; display: grid; }
      .s8-weak li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: var(--gap-group); min-height: var(--space-14); border-top: 1px solid var(--c-line); font-size: var(--ui); }
      .s8-weak li:last-child { border-bottom: 1px solid var(--c-line); }
      .s8-weak .s8-q { display: grid; min-width: 0; }
      .s8-weak .s8-q b { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--text); }
      .s8-weak .s8-q span { color: var(--c-muted); font-size: var(--meta); }
      .s8-weak .s8-m { color: var(--c-muted); white-space: nowrap; text-align: right; }
      .s8-weak .s8-m b { color: var(--c-ink); font-weight: 600; }
      .s8-act { display: flex; flex-wrap: wrap; align-items: center; gap: var(--gap-field); }
      @media (max-width: 760px) {
        .s8-page .page-actions .btn { min-height: var(--touch-min); }
        .s8-facts { grid-template-columns: minmax(0, 1fr); gap: var(--gap-field); }
        .s8-ivl li { grid-template-columns: minmax(0, 9em) minmax(0, 1fr) 2.8em 2.6em; gap: var(--gap-inline); }
        .s8-srow { grid-template-columns: minmax(0, 1fr); gap: var(--space-1); }
        .s8-scale { margin-inline-start: 0; }
        .s8-weak li { grid-template-columns: minmax(0, 1fr) auto; padding-block: var(--space-2); }
        .s8-weak .s8-m:last-child { display: none; }
        .s8-act .btn { min-height: var(--touch-min); }
      }`,
    render() {
      const imax = Math.max(1, ...ivl);
      // Difficulty 1–10 on a track inset by half a dot, so the dots at 1 and 10 stay inside.
      const dx = (v) => `calc(var(--space-3) / 2 + (100% - var(--space-3)) * ${((Math.min(10, Math.max(1, v)) - 1) / 9).toFixed(4)})`;
      const dots = (vals, cls) => {
        const lanes = swarm(vals, 0.3);
        const span = Math.max(0, ...lanes.map(Math.abs));
        return `<div class="s8-dots ${cls}" style="--lanes:${2 * span + 1}" data-vals="${esc(JSON.stringify(vals))}" role="img" aria-label="难度 ${vals.map((v) => v.toFixed(1)).join("、")}">${vals.map((v, k) => `<i style="left:${dx(v)};top:calc(50% + var(--space-3) * ${lanes[k]})"></i>`).join("")}</div>`;
      };
      const weakD = weak.map((w) => w.maxDifficulty), plainD = plainSample.map(({ item }) => item.memory.difficulty);
      const minWeakD = Math.min(...weakD);
      const allCards = S.totals.knowledgePoints;
      return `<div class="page s8-page">
        ${head("记忆稳定性", `用 FSRS 的记忆模型看 ${n(ivlTotal)} 张复习卡`, scope)}
        <dl class="s8-facts">
          <div class="s8-fact"><dt>成熟卡</dt><dd class="s8-big">${share(matureCards, ivlTotal)}<small>${n(matureCards)} 张</small></dd><dd class="s8-what">间隔 21 天及以上的复习卡。间隔近似记忆稳定性，越长越不容易忘，复习也越少。</dd></div>
          <div class="s8-fact"><dt>低于目标记住率 <span class="badge">估算</span></dt><dd class="s8-big">约 ${n(S.overdue)}<small>张</small></dd><dd class="s8-what">已过到期日的卡。到期日按目标记住率排定，过了这一天，记住的把握就低于目标。</dd></div>
          <div class="s8-fact"><dt>顽固卡</dt><dd class="s8-big">${n(weak.length)}<small>张</small></dd><dd class="s8-what">至少忘过 ${n(minLapses)} 次，其中 ${n(leeches)} 张已标记为 leech。再硬背收益很低，改写或拆开更有效。</dd></div>
        </dl>
        <section class="s8-sec" aria-labelledby="s8-t1">
          <div class="s8-h"><h2 id="s8-t1">稳定性分布</h2><p>记忆稳定性是记住率从刚复习完降到 90% 所需的天数。目标记住率为 90% 时，FSRS 给的间隔正好等于稳定性，所以这里按间隔分档；目标低于 90% 的卡组，间隔会比稳定性长一些。</p></div>
          <ul class="s8-ivl">${ivl.map((v, i) => `<li><span class="s8-name"><b>${IVL[i]}</b><span>${IVL_SAY[i]}</span></span><span class="s8-bar"><i style="width:${((v / imax) * 100).toFixed(1)}%"></i></span><b>${n(v)}</b><span class="s8-pc">${share(v, ivlTotal)}</span></li>`).join("")}</ul>
          <p class="s8-aside">另有新卡 ${n(S.totals.new)} 张（${share(S.totals.new, allCards)}）和学习中 ${n(S.totals.learning)} 张（${share(S.totals.learning, allCards)}）还没有稳定性，已暂停 ${n(S.totals.suspended)} 张不计入。</p>
        </section>
        <section class="s8-sec" aria-labelledby="s8-t2">
          <div class="s8-h"><h2 id="s8-t2">难度</h2><p>难度从 1 到 10，越难，每次复习后稳定性涨得越少。顽固卡的难度都在 ${minWeakD.toFixed(1)} 以上。全库的难度分布暂时没有数据，这里只画样本。</p></div>
          <div class="s8-strip">
            <div class="s8-srow"><span>顽固卡 ${n(weakD.length)} 张</span>${dots(weakD, "is-weak")}</div>
            <div class="s8-srow"><span>抽样复习卡 ${n(plainD.length)} 张</span>${dots(plainD, "")}</div>
            <div class="s8-scale" aria-hidden="true"><span style="left:${dx(1)}">1 容易</span><span style="left:${dx(4)}">4</span><span style="left:${dx(7)}">7</span><span style="left:${dx(10)}">10 难</span></div>
          </div>
          <p class="s8-aside">样本核对：抽样的 ${n(sample.length)} 张复习卡里，按 FSRS 遗忘曲线此刻有 ${n(belowNow.length)} 张记住的把握低于目标，其中 ${n(belowWeak)} 张是顽固卡。</p>
        </section>
        <section class="s8-sec" aria-labelledby="s8-t3">
          <div class="s8-h"><h2 id="s8-t3">最该处理的顽固卡</h2><p>按忘记次数排序。稳定性只有几天，说明每次复习后很快又忘。</p></div>
          <ul class="s8-weak">${weak.slice(0, 5).map((w) => `<li><span class="s8-q"><b>${esc(w.first)}</b><span>${esc(w.deckNames.map(leafName).join("、"))}</span></span><span class="s8-m">忘了 <b>${n(w.maxLapses)}</b> 次</span><span class="s8-m">稳定性 <b>${stab(w.minStability)}</b> · 难度 <b>${w.maxDifficulty.toFixed(1)}</b></span></li>`).join("")}</ul>
          <div class="s8-act"><button type="button" class="btn btn-primary">处理 ${n(weak.length)} 张顽固卡</button><span class="s8-aside">可以逐张改写、拆开或暂停。</span></div>
        </section>
      </div>`;
    },
    mount(main) {
      // Re-pack the dot strips for their real width, so dots only stack where they would touch.
      const strips = [...main.querySelectorAll(".s8-dots[data-vals]")];
      const pack = () => strips.forEach((el) => {
        const dots = [...el.querySelectorAll("i")];
        const size = dots[0]?.offsetWidth || 12;
        const unit = Math.max(1, (el.clientWidth - size) / 9);
        const lanes = swarm(JSON.parse(el.dataset.vals), (size + 1) / unit);
        el.style.setProperty("--lanes", String(2 * Math.max(0, ...lanes.map(Math.abs)) + 1));
        dots.forEach((d, k) => { d.style.top = `calc(50% + var(--space-3) * ${lanes[k]})`; });
      });
      pack();
      if (window.ResizeObserver) new ResizeObserver(pack).observe(main.querySelector(".s8-strip"));
    },
  });

  /* V9 ---------------------------------------------------------------------------------------------------------------- */
  const RANGES = [
    { days: 7, label: "7 天", name: "近 7 天", future: "未来 7 天" },
    { days: 30, label: "30 天", name: "近 30 天", future: "未来 30 天" },
    { days: 91, label: "3 个月", name: "近 3 个月", future: "未来 3 个月" },
    { days: 364, label: "1 年", name: "近 1 年", future: "未来 1 年" },
  ];
  const chunks = (a, size) => {
    const out = [];
    for (let e = a.length; e > 0; e -= size) out.unshift(a.slice(Math.max(0, e - size), e));
    return out;
  };
  function rangeBody(r) {
    const vals = win(r.days);
    const startI = T + 1 - vals.length;
    const act = activeDays(vals);
    const daily = r.days <= 30;
    const bvals = daily ? vals : chunks(vals, 7).map(sum);
    const bAxis = r.days === 7
      ? axis(7, vals.map((_, i) => ({ i, a: i === 6 ? "今天" : fWd.format(dayMs(startI + i)), b: fNum.format(dayMs(startI + i)) })))
      : daily ? axis(30, [0, 7, 14, 21, 29].map((i) => ({ i, a: i === 29 ? "今天" : fNum.format(dayMs(startI + i)) })))
        : axis(bvals.length, (r.days === 91 ? [0, 4, 8, 12] : [0, 13, 26, 39, 51]).map((k) => ({ i: k, a: fNum.format(dayMs(startI + k * 7)) })));
    const retDays = trend.slice(-Math.min(30, r.days));
    const rr = rate(agg(retDays));
    const short = r.days > 30;
    const rates = retDays.map((t) => t.rate);
    const lo = lineLo(rates, goal);
    const fvals = r.days === 7 ? next7 : next30;
    const fAxis = r.days === 7 ? sevenAxis(next7) : thirtyAxis(30);
    return `<p class="s9-range">${r.name}：${fDay.format(dayMs(startI))}–${fDay.format(dayMs(T))}${startI < first ? `（${fDay.format(dayMs(first))}开始学习）` : ""}</p>
      <dl class="s9-sum">
        <div><dt>复习</dt><dd class="s9-n">${n(sum(vals))}<small>次</small></dd><dd>日均 ${round(sum(vals) / vals.length)} 次</dd></div>
        <div><dt>学习天数</dt><dd class="s9-n">${n(act)}<small>/ ${n(vals.length)} 天</small></dd><dd>${share(act, vals.length)}</dd></div>
        <div><dt>记住率</dt><dd class="s9-n">${short ? "—" : pct(rr)}</dd><dd>${short ? `只有近 30 天数据：${pct(r30)}` : `目标 ${pct(goal)}，${versus(rr, goal).text}`}</dd></div>
        <div><dt>到期预测</dt><dd class="s9-n">${n(sum(fvals))}<small>张</small></dd><dd>${r.days > 30 ? "排期最多看未来 30 天" : `${r.future}，日均 ${round(sum(fvals) / fvals.length)} 张`}</dd></div>
      </dl>
      <section class="s9-card" aria-labelledby="s9-t1">
        <header><h2 id="s9-t1">复习次数</h2><span>${r.name} · ${daily ? "每天" : "每 7 天"}</span></header>
        ${bars("s9-b", bvals, { show: r.days === 7 ? "all" : "peak", label: `${r.name}的复习次数`, axis: bAxis })}
        <p class="s9-read s9-read-b" aria-live="polite"></p>
      </section>
      <div class="s9-two">
        <section class="s9-card" aria-labelledby="s9-t2">
          <header><h2 id="s9-t2">记住率</h2><span>${r.name}${short ? " · 只有近 30 天数据" : ""}</span></header>
          ${line("s9-l", rates, { lo, goal, goalText: `目标 ${pct(goal)}`, ticks: lineTicks(lo), label: `${short ? "近 30 天" : r.name}每天的记住率`, x0: fDay.format(retDays[0].ms), x1: "今天" })}
          <p class="s9-read s9-read-l" aria-live="polite"></p>
          ${short ? '<p class="s9-warn">记住率仅有近 30 天数据，图里是近 30 天。</p>' : ""}
        </section>
        <section class="s9-card" aria-labelledby="s9-t3">
          <header><h2 id="s9-t3">到期预测</h2><span>${r.future}${r.days > 30 ? " · 只有未来 30 天的排期" : ""}</span></header>
          ${bars("s9-f", fvals, { show: r.days === 7 ? "all" : "peak", label: `${r.future}每天到期的卡片`, axis: fAxis })}
          <p class="s9-read s9-read-f" aria-live="polite"></p>
          ${r.days > 30 ? '<p class="s9-warn">排期只算到未来 30 天，更远的到期量要等复习后才确定。</p>' : ""}
        </section>
      </div>`;
  }
  function rangeMount(main, r) {
    const vals = win(r.days);
    const startI = T + 1 - vals.length;
    const daily = r.days <= 30;
    const groups = daily ? null : chunks(vals, 7);
    barScrub(main.querySelector(".s9-b-plot"), main.querySelector(".s9-read-b"), (i) => {
      if (i === null) return `每格是${daily ? "一天" : " 7 天"}的复习次数，悬停或点按查看。`;
      if (daily) return `${dayText(dayMs(startI + i))} · ${n(vals[i])} 次复习`;
      const s = startI + i * 7;
      return `${fDay.format(dayMs(s))}–${fDay.format(dayMs(Math.min(T, s + 6)))} · ${n(sum(groups[i]))} 次复习`;
    });
    const retDays = trend.slice(-Math.min(30, r.days));
    const offset = trend.length - retDays.length;
    lineScrub(main.querySelector(".s9-l-plot"), main.querySelector(".s9-read-l"), retDays.length, (i) => (i === null ? `${r.days > 30 ? "近 30 天" : r.name}合计 ${pct(rate(agg(retDays)))}` : trendText(offset + i)));
    const fvals = r.days === 7 ? next7 : next30;
    barScrub(main.querySelector(".s9-f-plot"), main.querySelector(".s9-read-f"), (i) => (i === null ? `共 ${n(sum(fvals))} 张，不含新卡。` : forecastText(fvals, i)));
  }
  versions.push({
    id: 9,
    name: "统一时间范围",
    idea: "页首一个全局范围切换（7 天 / 30 天 / 3 个月 / 1 年，默认 30 天），汇总和所有图表一起变，每张卡的副标题写同一个范围。复习次数从 history 截取（7、30 天按天，3 个月和 1 年按每 7 天合计）；记住率从 retentionTrend 截取，超过 30 天时写明“记住率仅有近 30 天数据”；到期预测最多 30 天，超出时同样写明。",
    css: `${barCss("s9-b", "160px")}${barCss("s9-f", "140px")}${lineCss("s9-l", "140px")}
      .s9-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--gap-field) var(--gap-group); margin-bottom: var(--gap-group); }
      .s9-head .seg button { min-width: 4.5em; }
      .s9-range { margin-bottom: var(--gap-panel); color: var(--c-muted); font-size: var(--ui); }
      .s9-sum { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 0 0 var(--gap-section); }
      .s9-sum > div { display: grid; align-content: start; gap: var(--gap-label); padding-inline: var(--space-6); min-width: 0; }
      .s9-sum > div:first-child { padding-inline-start: 0; }
      .s9-sum > div + div { border-inline-start: 1px solid var(--c-line); }
      .s9-sum dt { color: var(--c-muted); font-size: var(--ui); }
      .s9-sum dd { margin: 0; color: var(--c-muted); font-size: var(--meta); line-height: 1.5; }
      .s9-sum .s9-n { color: var(--c-ink); font-size: var(--title); font-weight: 620; line-height: 1.3; white-space: nowrap; }
      .s9-n small { margin-inline-start: var(--space-1); color: var(--c-muted); font-size: var(--ui); font-weight: 400; }
      .s9-card { --chart-bg: var(--c-surface); display: grid; align-content: start; gap: var(--gap-group); min-width: 0; padding: var(--panel-inset); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); }
      .s9-card > header { display: flex; align-items: baseline; justify-content: space-between; gap: var(--gap-label) var(--gap-field); flex-wrap: wrap; }
      .s9-card h2 { font-size: var(--section); font-weight: 620; }
      .s9-card > header span, .s9-read { color: var(--c-muted); font-size: var(--meta); }
      .s9-read { min-height: 1.5em; }
      .s9-warn { padding: var(--space-2) var(--space-3); border-radius: var(--r-md); background: var(--c-sunken); color: var(--c-muted); font-size: var(--meta); }
      .s9-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--gap-group); margin-top: var(--gap-group); }
      @media (max-width: 760px) {
        .s9-head .seg { width: 100%; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
        .s9-head .seg button { height: var(--touch-min); min-width: 0; padding-inline: var(--space-1); }
        .s9-sum { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: var(--gap-panel); }
        .s9-sum > div { padding-inline: var(--space-3); }
        .s9-sum > div:nth-child(odd) { padding-inline-start: 0; border-inline-start: 0; }
        .s9-two { grid-template-columns: minmax(0, 1fr); }
      }`,
    render() {
      return `<div class="page s9-page">
        <header class="s9-head"><h1 class="page-title">统计</h1><div class="seg" role="group" aria-label="时间范围">${RANGES.map((r) => `<button type="button" data-days="${r.days}" class="${r.days === 30 ? "is-on" : ""}" aria-pressed="${r.days === 30}">${r.label}</button>`).join("")}</div></header>
        <div class="s9-body">${rangeBody(RANGES[1])}</div>
      </div>`;
    },
    mount(main) {
      const body = main.querySelector(".s9-body");
      const btns = [...main.querySelectorAll(".s9-head button")];
      rangeMount(main, RANGES[1]);
      btns.forEach((b) => b.addEventListener("click", () => {
        const r = RANGES.find((x) => x.days === Number(b.dataset.days));
        btns.forEach((x) => { x.classList.toggle("is-on", x === b); x.setAttribute("aria-pressed", String(x === b)); });
        body.innerHTML = rangeBody(r);
        rangeMount(main, r);
      }));
    },
  });

  /* V10 --------------------------------------------------------------------------------------------------------------- */
  versions.push({
    id: 10,
    name: "本周回顾",
    idea: "把统计和动作连起来：近 7 天对比前 7 天（复习次数、学习天数取自 history，记住率取自 retentionTrend 的两个 7 天），记住率最低的 3 个卡组（只比较没有子卡组的卡组，按近 30 天记住率从低到高，带目标和“去学习”），最常忘的 5 张卡（weak 前 5，带“编辑”“暂停”），以及下周预计（upcoming 第 1–7 天合计）和消化逾期的建议。",
    css: `${barCss("s10-b", "112px")}
      .s10-page { display: grid; gap: var(--gap-section); }
      .s10-page > .page-head { margin: 0; }
      .s10-up { color: var(--c-good); } .s10-down { color: var(--c-hard); } .s10-near { color: var(--c-muted); }
      .s10-cmp { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--gap-group); margin: 0; }
      .s10-cmp > div { display: grid; align-content: start; gap: var(--gap-label); padding: var(--panel-inset); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); min-width: 0; }
      .s10-cmp dt { color: var(--c-muted); font-size: var(--ui); }
      .s10-cmp dd { margin: 0; color: var(--c-muted); font-size: var(--meta); line-height: 1.5; }
      .s10-cmp .s10-n { display: flex; align-items: baseline; gap: var(--space-2); color: var(--c-ink); font-size: var(--title); font-weight: 620; line-height: 1.3; white-space: nowrap; }
      .s10-n small { color: var(--c-muted); font-size: var(--ui); font-weight: 400; }
      .s10-grid { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); grid-template-areas: "decks next" "cards next"; gap: var(--gap-section); align-items: start; }
      .s10-a-decks { grid-area: decks; } .s10-a-next { grid-area: next; } .s10-a-cards { grid-area: cards; }
      .s10-sec { display: grid; gap: var(--gap-field); min-width: 0; }
      .s10-h { display: flex; align-items: baseline; justify-content: space-between; gap: var(--gap-label) var(--gap-field); flex-wrap: wrap; }
      .s10-h h2 { font-size: var(--section); font-weight: 620; }
      .s10-h span { color: var(--c-muted); font-size: var(--meta); }
      .s10-list { list-style: none; margin: 0; padding: 0; display: grid; }
      .s10-list li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--gap-inline) var(--gap-group); min-height: var(--space-16); padding-block: var(--space-2); border-top: 1px solid var(--c-line); }
      .s10-decks li { grid-template-columns: minmax(0, 1fr) 6.5em 8em; }
      .s10-decks .s10-acts { justify-content: flex-end; }
      .s10-list li:last-child { border-bottom: 1px solid var(--c-line); }
      .s10-main { display: grid; gap: 0; min-width: 0; }
      .s10-main b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .s10-main span { color: var(--c-muted); font-size: var(--meta); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .s10-rate { display: grid; justify-items: end; white-space: nowrap; }
      .s10-rate b { font-size: var(--section); font-weight: 620; }
      .s10-rate span { font-size: var(--meta); }
      .s10-acts { display: flex; gap: var(--gap-inline); }
      .s10-cards li.is-paused .s10-main { opacity: .55; }
      .s10-cards li.is-paused .s10-main b { text-decoration: line-through; text-decoration-color: var(--c-faint); }
      .s10-next { display: grid; gap: var(--gap-group); padding: var(--panel-inset); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); --chart-bg: var(--c-surface); }
      .s10-big { display: flex; align-items: baseline; gap: var(--gap-inline); }
      .s10-big strong { font-size: var(--queue-size); font-weight: 600; line-height: 1.05; letter-spacing: -.03em; }
      .s10-big span { color: var(--c-muted); font-size: var(--text); }
      .s10-tip { display: grid; gap: var(--gap-inline); padding-top: var(--gap-group); border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: var(--ui); line-height: 1.6; }
      .s10-tip b { color: var(--c-ink); font-weight: 600; }
      .s10-tip .btn { justify-self: start; }
      .s10-muted { color: var(--c-muted); font-size: var(--ui); }
      @media (max-width: 900px) { .s10-grid { grid-template-columns: minmax(0, 1fr); grid-template-areas: "decks" "next" "cards"; } }
      @media (max-width: 760px) {
        .s10-cmp { grid-template-columns: minmax(0, 1fr); gap: 0; padding-inline: var(--space-4); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); }
        .s10-cmp > div { grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: var(--gap-field); padding: var(--space-3) 0; background: none; border: 0; border-radius: 0; }
        .s10-cmp > div + div { border-top: 1px solid var(--c-line); }
        .s10-cmp dt { grid-column: 1; }
        .s10-cmp .s10-n { grid-column: 2; grid-row: 1 / span 2; justify-self: end; }
        .s10-cmp dd:not(.s10-n) { grid-column: 1; }
        .s10-decks li { grid-template-columns: minmax(0, 1fr) auto; }
        .s10-decks .s10-rate { grid-column: 1; grid-row: 2; justify-items: start; grid-auto-flow: column; justify-content: start; gap: var(--space-2); align-items: baseline; }
        .s10-decks .s10-acts { grid-column: 2; grid-row: 1 / span 2; }
        .s10-cards .s10-acts { grid-column: 1 / -1; }
        .s10-acts .btn, .s10-tip .btn { min-height: var(--touch-min); }
      }`,
    render() {
      const range = (a, b) => `${fDay.format(dayMs(a))}–${fDay.format(dayMs(b))}`;
      const now = sum(last7), before = sum(prev7);
      const dRev = before ? (now - before) / before : null;
      const tNow = rate(agg(trend.slice(-7))), tBefore = rate(agg(trend.slice(-14, -7)));
      const dRet = tNow - tBefore;
      const leaves = decks.filter((d) => !d.children.length && count(per(d).retention.last30Days) > 0)
        .sort((a, b) => rate(per(a).retention.last30Days) - rate(per(b).retention.last30Days)).slice(0, 3);
      const c = clearing(20);
      const peak = next7.indexOf(Math.max(...next7));
      return `<div class="page s10-page">
        ${head("本周回顾", `近 7 天（${range(T - 6, T)}），对比前 7 天（${range(T - 13, T - 7)}）`)}
        <dl class="s10-cmp">
          <div><dt>复习次数</dt><dd class="s10-n">${n(now)}<small>次</small></dd><dd>前 7 天 ${n(before)} 次${dRev === null ? "" : `，${Math.abs(dRev) < 0.005 ? "持平" : `${dRev > 0 ? "多" : "少"} ${Math.round(Math.abs(dRev) * 100)}%`}`}</dd></div>
          <div><dt>学习天数</dt><dd class="s10-n">${n(activeDays(last7))}<small>/ 7 天</small></dd><dd>前 7 天学了 ${n(activeDays(prev7))} 天</dd></div>
          <div><dt>记住率</dt><dd class="s10-n">${pct(tNow)}</dd><dd>前 7 天 ${pct(tBefore)}，<span class="s10-${Math.abs(dRet) < 0.01 ? "near" : dRet > 0 ? "up" : "down"}">${Math.abs(dRet) < 0.0005 ? "持平" : `${dRet > 0 ? "高" : "低"} ${pp(dRet)}`}</span></dd></div>
        </dl>
        <div class="s10-grid">
          <section class="s10-sec s10-a-decks" aria-labelledby="s10-t1">
            <header class="s10-h"><h2 id="s10-t1">记住率最低的卡组</h2><span>近 30 天，只比较没有子卡组的卡组</span></header>
            <ul class="s10-list s10-decks">${leaves.map((d) => {
              const r = rate(per(d).retention.last30Days), v = versus(r, goalOf(d)), due = dueOf(d);
              const parent = d.name.includes("::") ? `${esc(d.name.split("::").slice(0, -1).join(" / "))} · ` : "";
              return `<li><span class="s10-main"><b>${esc(d.shortName)}</b><span>${parent}${n(count(per(d).retention.last30Days))} 次复习 · 目标 ${pctInt(goalOf(d))}</span></span><span class="s10-rate"><b>${pct(r)}</b><span class="s10-${v.tone}">${v.short}</span></span><span class="s10-acts">${due ? `<button type="button" class="btn btn-ghost btn-small">去学习 ${n(due)} 张</button>` : '<button type="button" class="btn btn-ghost btn-small" title="今天没有到期的卡">打开卡组</button>'}</span></li>`;
            }).join("")}</ul>
          </section>
          <section class="s10-next s10-a-next" aria-labelledby="s10-t2">
            <header class="s10-h"><h2 id="s10-t2">下周预计</h2><span>${fDay.format(at(1))}–${fDay.format(at(7))}</span></header>
            <p class="s10-big"><strong>${n(sum(next7))}</strong><span>张到期，日均 ${round(sum(next7) / 7)} 张</span></p>
            ${bars("s10-b", next7, { label: "未来 7 天每天到期的卡片", axis: sevenAxis(next7) })}
            <div class="s10-tip"><p>${peak === 0 ? "明天" : fDay.format(at(peak + 1))}最多，<b>${n(next7[peak])}</b> 张。另有 <b>${n(S.overdue)}</b> 张逾期：每天多学 ${n(20)} 张，${n(c.days)} 天能清完。</p><button type="button" class="btn btn-primary">开始学习<kbd aria-hidden="true">Space</kbd></button></div>
          </section>
          <section class="s10-sec s10-a-cards" aria-labelledby="s10-t3">
            <header class="s10-h"><h2 id="s10-t3">最常忘的 5 张卡</h2><span>共 ${n(weak.length)} 张顽固卡，按忘记次数排序</span></header>
            <ul class="s10-list s10-cards">${weak.slice(0, 5).map((w) => `<li data-id="${w.id}"><span class="s10-main"><b>${esc(w.first)}</b><span>${esc(w.deckNames.map(leafName).join("、"))} · 忘了 ${n(w.maxLapses)} 次，共复习 ${n(w.totalReps)} 次</span></span><span class="s10-acts"><button type="button" class="btn btn-ghost btn-small" data-act="edit">${icon("edit", 15)}编辑</button><button type="button" class="btn btn-quiet btn-small" data-act="pause" aria-pressed="false">${icon("pause", 15)}暂停</button></span></li>`).join("")}</ul>
            <p class="s10-muted">暂停的卡不再出现在复习里，改好后可以在笔记页恢复。</p>
          </section>
        </div>
      </div>`;
    },
    mount(main) {
      main.querySelector(".s10-cards")?.addEventListener("click", (e) => {
        const b = e.target.closest('button[data-act="pause"]');
        if (!b) return;
        const li = b.closest("li");
        const paused = !li.classList.contains("is-paused");
        li.classList.toggle("is-paused", paused);
        b.setAttribute("aria-pressed", String(paused));
        b.innerHTML = paused ? `${icon("undo", 15)}恢复` : `${icon("pause", 15)}暂停`;
      });
    },
  });

  WG.page({ key: "stats", title: "统计", versions });
})();

/*
 * 笔记页（浏览与编辑）探索版本。页面目的：找到并修好一张卡；整理一批卡（换卡组、加标签、暂停）；找出总是记不住的卡。
 * 约定同 decks.js：只用 tokens.css 的变量和 app.css 的现有组件；版本样式写在 css 字段，类名以 .nN- 开头，几个版本共用的以 .nx- 开头。
 * 数据只取 WG.data。列表用 details 里有完整卡片信息的 52 条（最近添加的 40 条和 12 条顽固卡，按创建时间倒序），
 * 顽固卡列表用 weak 的 30 条。标题里的总数来自全局统计（search.total、stats.totals、tree、perDeck）。
 */
(function () {
  const { data, n, esc, icon } = WG;

  /* ------------------------------------------------------------------------------------------ shared data */
  const DAY = 86400000;
  const TODAY = data.info.today; // scheduler day number of today
  const NOW = data.generatedAt; // export time, used as "now" for relative times
  const TOTAL = data.search.total;
  const T = data.stats.totals;
  const DUE_TODAY = data.stats.upcoming[0]; // reviews and learning cards due today, overdue included
  const WEAK_TOTAL = data.weak.length;
  const collator = new Intl.Collator("zh-Hans-CN", { numeric: true });
  const detailById = new Map(data.details.map((d) => [d.id, d]));
  const weakById = new Map(data.weak.map((w) => [w.id, w]));
  const sortTree = (nodes) => [...nodes].sort((a, b) => collator.compare(a.shortName, b.shortName)).map((d) => ({ ...d, children: sortTree(d.children) }));
  const flatTree = (nodes, depth = 0, out = []) => {
    for (const d of nodes) {
      out.push({ ...d, depth });
      flatTree(d.children, depth + 1, out);
    }
    return out;
  };
  /** Pinyin order, same as the decks page. */
  const DECKS = flatTree(sortTree(data.tree));
  const deckByName = new Map(DECKS.map((d) => [d.name, d]));
  const TAGS = [...data.tags].sort(collator.compare);
  const STATE = { new: "新卡", learning: "学习中", relearning: "重新学习", review: "复习中" };
  const QUEUE = { new: "new", learning: "learning", relearning: "learning", review: "review" };

  function makeNote(id, base) {
    const d = detailById.get(id);
    const item = d?.items[0] ?? null;
    return {
      id,
      front: base.front,
      back: d ? d.fields[1] : null,
      deck: base.deck,
      tags: base.tags,
      state: item?.state ?? base.state ?? null,
      suspended: item ? item.status === "suspended" : Boolean(base.suspended),
      // Anki note ids are creation times in milliseconds.
      createdAt: d?.createdAt ?? id,
      modifiedAt: d?.modifiedAt ?? base.modifiedAt ?? null,
      item,
      weak: weakById.get(id) ?? null,
    };
  }
  const RECENT = data.search.rows.map((r) => makeNote(r.id, { front: r.sortField, deck: WG.deckName(r.deckIds[0]), tags: r.tags, state: r.states[0], suspended: r.suspended, modifiedAt: r.modifiedAt }));
  const WEAK = data.weak.map((w) => makeNote(w.id, { front: w.first, deck: w.deckNames[0], tags: w.tags }));
  /** Notes whose cards we know in full, newest first. */
  const LOADED = [...RECENT.filter((x) => x.item), ...WEAK.filter((x) => x.item)].sort((a, b) => b.createdAt - a.createdAt);
  const BY_ID = new Map([...RECENT, ...WEAK].map((x) => [x.id, x]));
  const lapsesOf = (x) => x.item?.lapses ?? x.weak?.maxLapses ?? 0;

  /* ------------------------------------------------------------------------------------------ formatting */
  const trim = (v) => (v >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10));
  /** Same wording as formatDays in apps/web/src/lib/format.ts. */
  function span(days) {
    if (days < 1) {
      const h = days * 24;
      return h < 1 ? `${Math.max(1, Math.round(h * 60))} 分钟` : `${h.toFixed(h < 10 ? 1 : 0)} 小时`;
    }
    if (days < 30) return `${trim(days)} 天`;
    if (days < 365) return `${trim(days / 30.4)} 个月`;
    return `${trim(days / 365)} 年`;
  }
  const YEAR = new Date(NOW).getFullYear();
  const fmtYMD = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" });
  const fmtMD = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" });
  const fmtHM = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const longDate = (ms) => (new Date(ms).getFullYear() === YEAR ? fmtMD : fmtYMD).format(ms);
  const shortDate = (ms) => {
    const d = new Date(ms);
    return `${d.getFullYear() === YEAR ? "" : `${d.getFullYear()}/`}${d.getMonth() + 1}/${d.getDate()}`;
  };
  function ago(ms) {
    const diff = NOW - ms;
    if (diff < 60000) return "刚刚";
    if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
    if (ms >= WG.todayMs) return `${Math.floor(diff / 3600000)} 小时前`;
    if (ms >= WG.todayMs - DAY) return `昨天 ${fmtHM.format(ms)}`;
    const days = Math.ceil((WG.todayMs - ms) / DAY);
    if (days < 30) return `${days} 天前`;
    if (days < 365) return `${Math.floor(days / 30.4)} 个月前`;
    return `${Math.floor(days / 365)} 年前`;
  }
  /** When a card is due, in a short form for lists and a long one for details. */
  function due(x) {
    const it = x.item;
    if (!it) return null;
    if (it.due.kind === "new") return { kind: "new", short: "—", long: `排在新卡队列第 ${n(it.due.position + 1)} 位`, sort: Number.MAX_SAFE_INTEGER - 1e6 + it.due.position, days: null };
    if (it.due.kind === "time") {
      const m = Math.max(0, Math.round((it.due.at - NOW) / 60000));
      const text = m < 60 ? `${m} 分钟后` : `${Math.round(m / 60)} 小时后`;
      return { kind: "time", short: text, long: `${text}到期`, sort: it.due.at, days: 0 };
    }
    const days = it.due.day - TODAY;
    const shortText = days < 0 ? `逾期 ${-days} 天` : days === 0 ? "今天" : days === 1 ? "明天" : `${days} 天后`;
    const longText = days < 0 ? `已逾期 ${-days} 天` : days === 0 ? "今天到期" : days === 1 ? "明天到期" : `${longDate(it.due.at)}到期，${days} 天后`;
    return { kind: "day", short: shortText, long: longText, sort: it.due.at, days };
  }
  /** One status word for a row: 新卡, 学习中, 3 天后到期, 已暂停. */
  function status(x) {
    if (x.suspended) return "已暂停";
    const d = due(x);
    if (!d || x.state !== "review") return STATE[x.state] ?? "";
    if (d.days < 0) return `逾期 ${-d.days} 天`;
    if (d.days === 0) return "今天到期";
    if (d.days === 1) return "明天到期";
    return `${d.days} 天后到期`;
  }
  const short = (full) => String(full ?? "").split("::").pop();
  const path = (full) => String(full ?? "").split("::").map(esc).join('<span class="nx-sep" aria-hidden="true">›</span>');
  const tagText = (tags, max = 3) => tags.slice(0, max).map((t) => `#${esc(t)}`).join(" ");
  function stateTag(x) {
    if (x.suspended) return `<span class="nx-state is-paused">${icon("pause", 13)}已暂停</span>`;
    if (!x.state) return "";
    return `<span class="nx-state" data-queue="${QUEUE[x.state]}">${STATE[x.state]}</span>`;
  }
  function badge(x) {
    if (x.suspended) return '<span class="badge">已暂停</span>';
    return x.state ? `<span class="badge badge-${x.state}">${STATE[x.state]}</span>` : "";
  }

  /* ------------------------------------------------------------------------------------------ shared editor */
  const tools = '<span class="fe-tools" role="toolbar" aria-label="格式"><button type="button" class="tool" tabindex="-1" aria-label="粗体"><b>B</b></button><button type="button" class="tool" tabindex="-1" aria-label="斜体"><i>I</i></button><button type="button" class="tool" tabindex="-1" aria-label="下划线"><u>U</u></button></span>';
  const feField = (name, value) =>
    `<div class="fe"><div class="fe-head"><span class="fe-name">${name}</span>${tools}</div><div class="fe-rich" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${name}">${esc(value ?? "")}</div></div>`;
  const selectBtn = (label, value) =>
    `<button type="button" class="select-btn" aria-haspopup="listbox" aria-label="${esc(label)}：${esc(value)}"><span class="select-value">${esc(value)}</span>${icon("chevronDown", 16)}</button>`;
  function cardFacts(x) {
    const it = x.item;
    const m = it.memory;
    const rows = [
      ["间隔", it.intervalDays ? span(it.intervalDays) : "—"],
      ["稳定性", m ? span(m.stability) : "—"],
      ["难度", m ? `${m.difficulty.toFixed(1)} / 10` : "—"],
      ["复习", `${n(it.reps)} 次`],
      ["遗忘", `${n(it.lapses)} 次`],
      ["上次复习", it.lastReviewAt ? ago(it.lastReviewAt) : "—"],
    ];
    return rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("");
  }
  /** What the product's note editor shows, with the card's schedule in words. */
  function editorHTML(x, { head = true } = {}) {
    if (!x.item) return missingHTML(x);
    return `<div class="nx-editor">
      ${head ? `<header class="nx-dhead">
        <p class="nx-path" title="${esc(x.deck)}">${path(x.deck)}</p>
        <div class="nx-dacts">
          <button type="button" class="btn btn-ghost btn-small">${icon("pause", 15)}${x.suspended ? "恢复" : "暂停"}</button>
          <button type="button" class="icon-btn" aria-label="更多操作">${icon("more")}</button>
        </div>
      </header>` : ""}
      <div class="editor">
        <section class="editor-fields" aria-label="字段">
          ${feField("正面", x.front)}
          ${feField("背面", x.back)}
          <div class="nx-props">
            <label class="field"><span class="field-label">标签</span><input class="input" value="${esc(x.tags.join(" "))}" placeholder="用空格分隔"></label>
            <div class="field"><span class="field-label">卡组</span>${selectBtn("卡组", x.deck.replaceAll("::", " › "))}</div>
          </div>
        </section>
        <div class="editor-save"><span class="muted small nx-dirty" aria-live="polite"></span><button type="button" class="btn btn-primary nx-save" disabled>保存<kbd aria-hidden="true">⌘S</kbd></button></div>
        <section class="editor-section" aria-label="卡片">
          <h3 class="section-label">卡片</h3>
          <div class="item">
            <div class="item-main">${badge(x)}<span class="muted">${esc(due(x).long)}</span></div>
            <dl class="item-facts">${cardFacts(x)}</dl>
          </div>
        </section>
        <p class="nx-stamp">创建于 ${longDate(x.createdAt)} · 修改于 ${longDate(x.modifiedAt ?? x.createdAt)}</p>
      </div>
    </div>`;
  }
  /** Weak notes beyond the first twelve have no details in the data set. */
  function missingHTML(x) {
    const w = x.weak;
    return `<div class="nx-missing">
      <p class="nx-path">${path(x.deck)}</p>
      <p class="nx-mfront">${esc(x.front)}</p>
      ${w ? `<p class="muted">复习 ${n(w.totalReps)} 次，遗忘 ${n(w.maxLapses)} 次，稳定性 ${span(w.minStability)}，难度 ${w.maxDifficulty.toFixed(1)} / 10。</p>` : ""}
      <p class="nx-stamp">原型数据里没有这条笔记的背面和卡片详情。</p>
    </div>`;
  }
  /** Enables 保存 after an edit; ⌘S or Ctrl+S saves. Listeners live on <main>, which is replaced per version. */
  function bindEditor(main) {
    main.addEventListener("input", (e) => {
      const ed = e.target.closest(".nx-editor");
      if (!ed) return;
      const save = ed.querySelector(".nx-save");
      if (save) save.disabled = false;
      const note = ed.querySelector(".nx-dirty");
      if (note) note.textContent = "有未保存的修改";
    });
    main.addEventListener("click", (e) => {
      const save = e.target.closest(".nx-save");
      if (!save) return;
      save.disabled = true;
      const note = save.closest(".nx-editor")?.querySelector(".nx-dirty");
      if (note) note.textContent = "已保存";
    });
    main.addEventListener("keydown", (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "s") return;
      const ed = e.target.closest(".nx-editor");
      if (!ed) return;
      e.preventDefault();
      ed.querySelector(".nx-save")?.click();
    });
  }
  /** A document listener that removes itself once this version's <main> is gone. */
  function onDocKey(main, handler) {
    const fn = (e) => {
      if (!main.isConnected) return document.removeEventListener("keydown", fn);
      handler(e);
    };
    document.addEventListener("keydown", fn);
  }
  const typing = (t) => t instanceof HTMLElement && (t.matches("input, textarea, select") || t.isContentEditable);
  const searchBox = (cls = "") => `<div class="search ${cls}">${icon("browse")}<input type="search" class="search-input" placeholder="搜索笔记" aria-label="搜索笔记" aria-keyshortcuts="/"><kbd aria-hidden="true">/</kbd></div>`;

  /** Layout and pieces several versions share. Prefix .nx-. */
  const BASE = `
    .nx-split { max-width: 1500px; height: 100%; display: grid; min-height: 0; padding-block: var(--gap-panel); }
    .nx-detail { min-width: 0; min-height: 0; overflow-y: auto; padding: var(--panel-inset); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); }
    .nx-dhead { display: flex; align-items: center; justify-content: space-between; gap: var(--gap-field); min-height: var(--space-8); margin-bottom: var(--gap-group); }
    .nx-path { min-width: 0; color: var(--c-muted); font-size: var(--ui); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nx-sep { margin-inline: var(--space-1); color: var(--c-faint); }
    .nx-dacts { flex: none; display: flex; align-items: center; gap: var(--gap-inline); }
    .nx-props { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--gap-field); }
    .nx-props .select-btn { width: 100%; }
    .nx-editor .item-main { flex-wrap: wrap; font-size: var(--ui); }
    .nx-editor .item-facts { grid-template-columns: repeat(3, minmax(0, 1fr)); row-gap: var(--gap-inline); }
    .nx-stamp { color: var(--c-faint); font-size: var(--meta); }
    .nx-state { display: inline-flex; align-items: center; gap: var(--gap-inline); white-space: nowrap; }
    .nx-state[data-queue]::before { content: ""; flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--q-mark); }
    .nx-state.is-paused { gap: var(--gap-label); color: var(--c-faint); }
    .nx-1line { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nx-tags { color: var(--c-faint); }
    .nx-empty { display: grid; justify-items: center; gap: var(--gap-field); padding: var(--space-12) var(--space-4); color: var(--c-muted); font-size: var(--ui); text-align: center; }
    .nx-missing { display: grid; gap: var(--gap-field); }
    .nx-mfront { font-size: var(--section); font-weight: 620; overflow-wrap: anywhere; }
    @media (max-width: 760px) {
      .nx-split { padding-block: var(--page-inset) 0; }
      .nx-detail { display: none; }
    }`;

  const versions = [];

  /* V1 ---------------------------------------------------------------------------------------------------------- */
  const SORT1 = {
    front: { label: "正面", dir: 1, value: (x) => x.front, text: true },
    deck: { label: "卡组", dir: 1, value: (x) => x.deck, text: true },
    state: { label: "状态", dir: 1, value: (x) => (x.suspended ? 9 : { new: 0, learning: 1, relearning: 1, review: 2 }[x.state]) },
    due: { label: "到期", dir: 1, value: (x) => due(x).sort },
    ivl: { label: "间隔", dir: -1, value: (x) => x.item.intervalDays },
    lapses: { label: "遗忘", dir: -1, value: (x) => x.item.lapses },
    mod: { label: "修改", dir: -1, value: (x) => x.modifiedAt },
  };
  const PHONE_SORTS1 = [["mod", -1, "修改时间"], ["lapses", -1, "遗忘次数"], ["due", 1, "到期"]];
  function sorted1(list, { key, dir }) {
    const s = SORT1[key];
    return [...list].sort((a, b) => {
      const va = s.value(a), vb = s.value(b);
      const c = s.text ? collator.compare(va, vb) : va - vb;
      return c * dir || b.createdAt - a.createdAt;
    });
  }
  function row1(x, selected) {
    const d = due(x);
    const lapses = x.item.lapses;
    return `<tr data-id="${x.id}" aria-selected="${selected}">
      <td class="n1-c-front" title="${esc(x.front)}"><span class="n1-front">${esc(x.front)}</span></td>
      <td class="n1-c-deck n1-muted" title="${esc(x.deck)}">${esc(short(x.deck))}</td>
      <td class="n1-c-state">${stateTag(x)}</td>
      <td class="n1-c-due ${d.days !== null && d.days < 0 ? "n1-over" : d.kind === "new" ? "n1-faint" : ""}">${esc(d.short)}</td>
      <td class="n1-c-ivl is-num ${x.item.intervalDays ? "" : "n1-faint"}">${x.item.intervalDays ? span(x.item.intervalDays) : "—"}</td>
      <td class="n1-c-lapses is-num ${lapses ? "" : "n1-faint"}" ${lapses ? "" : "data-zero"}><span class="n1-label">遗忘 </span>${n(lapses)}<span class="n1-label"> 次</span></td>
      <td class="n1-c-mod n1-faint">${shortDate(x.modifiedAt)}</td>
    </tr>`;
  }
  versions.push({
    id: 1,
    name: "表格视图",
    idea: "可排序的表格：点表头按到期、间隔、遗忘次数或修改时间排序，行高 40px，一屏约 18 条；右侧默认打开第一条，不留空白。手机上退化为两行的列表。",
    css: BASE + `
      .n1-page { grid-template-columns: minmax(0, 1fr) minmax(360px, 32%); grid-template-rows: auto minmax(0, 1fr); gap: var(--gap-group) var(--gap-panel); }
      .n1-head { grid-column: 1 / -1; display: flex; align-items: center; flex-wrap: wrap; gap: var(--gap-field) var(--gap-group); }
      .n1-count { color: var(--c-faint); font-size: var(--ui); }
      .n1-tools { margin-inline-start: auto; display: flex; align-items: center; gap: var(--gap-inline); }
      .n1-tools .search { width: 320px; }
      .n1-sortbtn { display: none; }
      .n1-wrap { min-width: 0; min-height: 0; overflow: auto; }
      .n1-table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: var(--ui); }
      .n1-table th { position: sticky; top: 0; z-index: 1; height: var(--space-9); padding: 0; background: var(--c-bg); border-bottom: 1px solid var(--c-line-strong); color: var(--c-faint); font-size: var(--meta); font-weight: 500; text-align: start; }
      .n1-table th.n1-c-deck { width: 136px; }
      .n1-table th.n1-c-state { width: 88px; }
      .n1-table th.n1-c-due { width: 88px; }
      .n1-table th.n1-c-ivl { width: 80px; }
      .n1-table th.n1-c-lapses { width: 60px; }
      .n1-table th.n1-c-mod { width: 96px; }
      .n1-th { display: flex; align-items: center; gap: var(--gap-label); width: 100%; height: 100%; padding: 0 var(--space-2); border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
      .n1-th svg { flex: none; }
      th:not([aria-sort]) .n1-th svg { visibility: hidden; }
      th.is-num .n1-th { justify-content: flex-end; }
      th[aria-sort] .n1-th { color: var(--c-ink); font-weight: 600; }
      th[aria-sort="ascending"] .n1-th svg { transform: rotate(180deg); }
      .n1-table td { height: var(--space-10); padding: 0 var(--space-2); border-bottom: 1px solid var(--c-line); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .n1-table td.is-num { text-align: end; }
      .n1-table tbody tr { cursor: pointer; }
      .n1-front { display: block; font-weight: 550; overflow: hidden; text-overflow: ellipsis; }
      .n1-muted { color: var(--c-muted); }
      .n1-faint { color: var(--c-faint); }
      .n1-over { font-weight: 600; }
      .n1-label { display: none; }
      .n1-table tr[aria-selected="true"] td { background: color-mix(in srgb, var(--c-ink) 6%, transparent); }
      .n1-table tr[aria-selected="true"] td:first-child { box-shadow: inset 2px 0 0 var(--c-accent); }
      @media (hover: hover) {
        .n1-table tbody tr:hover td { background: var(--hover); }
        .n1-th:hover { color: var(--c-ink); }
      }
      @media (max-width: 1100px) {
        .n1-page { grid-template-columns: minmax(0, 1fr) minmax(320px, 36%); }
        .n1-table .n1-c-ivl, .n1-table .n1-c-mod { display: none; }
      }
      @media (max-width: 760px) {
        .n1-page { grid-template-columns: minmax(0, 1fr); row-gap: var(--gap-field); }
        .n1-head { row-gap: var(--gap-field); }
        .n1-sortbtn { display: inline-flex; margin-inline-start: auto; min-height: var(--touch-min); }
        .n1-tools { order: 3; width: 100%; margin: 0; }
        .n1-tools .search { flex: 1; width: auto; }
        .n1-tools .search-input { height: var(--touch-min); font-size: var(--body); }
        .n1-tools .btn { min-height: var(--touch-min); padding-inline: var(--space-3); }
        .n1-wrap { border-top: 1px solid var(--c-line); }
        .n1-table thead { display: none; }
        .n1-table, .n1-table tbody { display: block; }
        .n1-table tr { display: grid; grid-template-columns: auto auto auto minmax(0, 1fr) auto; gap: var(--gap-label) var(--gap-field); align-items: center; padding: var(--space-3) var(--space-1); border-bottom: 1px solid var(--c-line); }
        .n1-table td { display: block; height: auto; padding: 0; border: 0; }
        .n1-table tr[aria-selected="true"] td, .n1-table tr[aria-selected="true"] td:first-child { background: none; box-shadow: none; }
        .n1-table .n1-c-front { grid-column: 1 / 5; grid-row: 1; font-size: var(--text); }
        .n1-table .n1-c-state { grid-column: 5; grid-row: 1; font-size: var(--meta); }
        .n1-table .n1-c-deck { grid-column: 1; grid-row: 2; font-size: var(--meta); }
        .n1-table .n1-c-due { grid-column: 2; grid-row: 2; font-size: var(--meta); color: var(--c-muted); }
        .n1-table .n1-c-due.n1-faint { display: none; }
        .n1-table .n1-c-lapses { grid-column: 3; grid-row: 2; font-size: var(--meta); color: var(--c-muted); text-align: start; }
        .n1-table .n1-c-lapses[data-zero] { display: none; }
        .n1-label { display: inline; }
      }`,
    render() {
      const sort = { key: "mod", dir: -1 };
      const list = sorted1(LOADED, sort);
      const ths = Object.entries(SORT1).map(([key, s]) =>
        `<th scope="col" class="n1-c-${key} ${["ivl", "lapses"].includes(key) ? "is-num" : ""}" data-key="${key}" ${key === sort.key ? 'aria-sort="descending"' : ""}><button type="button" class="n1-th">${s.label}${icon("chevronDown", 14)}</button></th>`).join("");
      return `<div class="page nx-split n1-page">
        <header class="n1-head">
          <h1 class="page-title">笔记</h1>
          <span class="n1-count">${n(TOTAL)} 条</span>
          <button type="button" class="btn btn-quiet btn-small n1-sortbtn" data-phone-sort="0">按修改时间 ${icon("chevronDown", 14)}</button>
          <div class="n1-tools">${searchBox()}<button type="button" class="btn btn-ghost">${icon("filter")}筛选</button></div>
        </header>
        <div class="n1-wrap"><table class="n1-table" aria-label="笔记">
          <thead><tr>${ths}</tr></thead>
          <tbody>${list.map((x, i) => row1(x, i === 0)).join("")}</tbody>
        </table></div>
        <section class="nx-detail n1-detail" aria-label="笔记详情">${editorHTML(list[0])}</section>
      </div>`;
    },
    mount(main) {
      let sort = { key: "mod", dir: -1 };
      let selected = sorted1(LOADED, sort)[0].id;
      let phoneSort = 0;
      const tbody = main.querySelector(".n1-table tbody");
      const detail = main.querySelector(".n1-detail");
      const draw = () => {
        tbody.innerHTML = sorted1(LOADED, sort).map((x) => row1(x, x.id === selected)).join("");
        for (const th of main.querySelectorAll("th[data-key]")) {
          if (th.dataset.key === sort.key) th.setAttribute("aria-sort", sort.dir < 0 ? "descending" : "ascending");
          else th.removeAttribute("aria-sort");
        }
      };
      main.addEventListener("click", (e) => {
        const th = e.target.closest("th[data-key]");
        if (th) {
          const key = th.dataset.key;
          sort = sort.key === key ? { key, dir: -sort.dir } : { key, dir: SORT1[key].dir };
          return draw();
        }
        const phone = e.target.closest(".n1-sortbtn");
        if (phone) {
          phoneSort = (phoneSort + 1) % PHONE_SORTS1.length;
          const [key, dir, label] = PHONE_SORTS1[phoneSort];
          sort = { key, dir };
          phone.innerHTML = `按${label} ${icon("chevronDown", 14)}`;
          return draw();
        }
        const tr = e.target.closest(".n1-table tbody tr");
        if (tr) {
          selected = Number(tr.dataset.id);
          draw();
          detail.innerHTML = editorHTML(BY_ID.get(selected));
        }
      });
      bindEditor(main);
    },
  });

  /* Filters several versions share --------------------------------------------------------------------------- */
  const inDeck = (x, deck) => x.deck === deck.name || x.deck.startsWith(`${deck.name}::`);
  const deckById = (id) => DECKS.find((d) => String(d.id) === String(id));
  const isDueNow = (x) => Boolean(x.item) && x.item.due.kind !== "new" && !x.suspended && due(x).days <= 0;
  /** count is a collection-wide figure, or null when only the prototype's loaded notes could be counted. */
  const emptyHTML = (count, cls, message) =>
    `<div class="nx-empty"><p>${message ?? (count == null ? "原型数据里没有符合条件的笔记。" : count ? `这 ${n(count)} 条笔记不在原型数据里。` : "没有符合条件的笔记。")}</p><button type="button" class="btn btn-ghost btn-small ${cls}">查看全部笔记</button></div>`;
  const selectRow = (container, row) => {
    for (const r of container.querySelectorAll("[aria-selected]")) r.setAttribute("aria-selected", String(r === row));
  };

  /* V2 ---------------------------------------------------------------------------------------------------------- */
  function filter2(key) {
    const i = key.indexOf(":");
    const kind = i < 0 ? key : key.slice(0, i);
    const v = i < 0 ? "" : key.slice(i + 1);
    if (kind === "weak") return { list: WEAK, label: "顽固卡", count: WEAK_TOTAL };
    if (kind === "deck") {
      const d = deckById(v);
      return { list: LOADED.filter((x) => inDeck(x, d)), label: d.name.replaceAll("::", " › "), count: d.totalItems };
    }
    if (kind === "state") {
      if (v === "suspended") return { list: LOADED.filter((x) => x.suspended), label: "已暂停", count: T.suspended };
      return { list: LOADED.filter((x) => !x.suspended && QUEUE[x.state] === v), label: STATE[v], count: T[v] };
    }
    if (kind === "tag") return { list: LOADED.filter((x) => x.tags.includes(v)), label: `标签 ${v}`, count: null };
    if (kind === "type") return { list: LOADED, label: data.noteTypes.find((t) => String(t.id) === v)?.name ?? "", count: data.noteTypes.length === 1 ? TOTAL : null };
    return { list: LOADED, label: "全部笔记", count: TOTAL };
  }
  const dot2 = (q) => `<span class="n2-mark" aria-hidden="true"><i class="n2-dot" data-queue="${q}"></i></span>`;
  const mark2 = (name) => `<span class="n2-mark" aria-hidden="true">${icon(name, 15)}</span>`;
  const item2 = (key, label, count, { mark = "", depth = 0 } = {}) =>
    `<button type="button" class="n2-item" data-f="${esc(key)}" ${key === "all" ? 'aria-current="true"' : ""} ${depth ? `style="--d: ${depth}"` : ""}>${mark}<span class="n2-name">${esc(label)}</span>${count == null ? "" : `<span class="n2-c">${n(count)}</span>`}</button>`;
  function row2(x, selected, weakMode) {
    const side = weakMode
      ? `<span>遗忘 ${n(lapsesOf(x))} 次</span><span class="n2-sub">复习 ${n(x.weak.totalReps)} 次</span>`
      : `<span>${stateTag(x)}</span><span class="n2-sub">${x.state === "review" ? esc(status(x)) : ""}</span>`;
    return `<button type="button" class="n2-row" role="option" aria-selected="${selected}" data-id="${x.id}">
      <span class="n2-main"><span class="n2-front nx-1line">${esc(x.front)}</span><span class="n2-meta nx-1line">${esc(short(x.deck))}${x.tags.length ? `<span class="nx-tags">${tagText(x.tags)}</span>` : ""}</span></span>
      <span class="n2-aside">${side}</span>
    </button>`;
  }
  versions.push({
    id: 2,
    name: "三栏侧边栏",
    idea: "左侧常驻卡组树、状态、标签和笔记类型，每项带数量，点一下就筛选；中间列表，右侧详情。窄一些时先收起详情，手机上侧栏变成“筛选”面板。",
    css: BASE + `
      .n2-page { grid-template-columns: 240px minmax(0, 1fr) minmax(380px, 36%); column-gap: var(--gap-panel); }
      .n2-side { min-width: 0; min-height: 0; overflow-y: auto; display: grid; align-content: start; gap: var(--gap-group); margin-inline-start: calc(-1 * var(--space-2)); padding-inline-end: var(--space-2); }
      .n2-shead { display: flex; align-items: center; justify-content: space-between; padding-inline: var(--space-2); }
      .n2-close { display: none; }
      .n2-group { display: grid; }
      .n2-h { padding: 0 var(--space-2) var(--gap-label); color: var(--c-faint); font-size: var(--meta); font-weight: 500; letter-spacing: .06em; }
      .n2-item { display: flex; align-items: center; gap: var(--gap-inline); width: 100%; min-height: var(--space-8); padding: 0 var(--space-2) 0 calc(var(--space-2) + var(--d, 0) * var(--space-4)); border: 0; border-radius: var(--r-sm); background: none; color: var(--c-ink); font-size: var(--ui); text-align: start; cursor: pointer; }
      .n2-name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .n2-c { color: var(--c-faint); font-size: var(--meta); }
      .n2-mark { flex: none; display: grid; place-items: center; width: var(--space-4); color: var(--c-faint); }
      .n2-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--q-mark); }
      .n2-item[aria-current="true"] { background: var(--c-accent-soft); color: var(--c-accent); font-weight: 600; }
      .n2-item[aria-current="true"] :is(.n2-c, .n2-mark) { color: var(--c-accent); }
      .n2-tags { display: flex; flex-wrap: wrap; gap: var(--gap-label); padding-inline: var(--space-2); }
      .n2-tags .chip { cursor: pointer; background: none; }
      .n2-tags .chip[aria-current="true"] { color: var(--c-accent); border-color: var(--c-accent); background: var(--c-accent-soft); }
      .n2-list { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
      .n2-lhead { display: grid; gap: var(--gap-field); padding-bottom: var(--space-3); border-bottom: 1px solid var(--c-line); }
      .n2-mtitle { display: none; }
      .n2-search { display: flex; gap: var(--gap-inline); }
      .n2-search .search { flex: 1; min-width: 0; }
      .n2-filter { display: none; }
      .n2-meta-row { display: flex; align-items: center; gap: var(--gap-inline); min-width: 0; font-size: var(--ui); }
      .n2-scope { min-width: 0; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .n2-count { flex: none; color: var(--c-faint); }
      .n2-meta-row .btn { margin-inline-start: auto; flex: none; }
      .n2-rows { flex: 1; min-height: 0; overflow-y: auto; }
      .n2-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--gap-field); width: 100%; min-height: var(--space-14); padding: var(--space-2) var(--space-3); border: 0; border-bottom: 1px solid var(--c-line); background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
      .n2-main { display: grid; gap: var(--gap-label); min-width: 0; }
      .n2-front { font-weight: 550; }
      .n2-meta { display: flex; gap: var(--gap-inline); color: var(--c-faint); font-size: var(--meta); }
      .n2-aside { display: grid; justify-items: end; gap: var(--gap-label); color: var(--c-muted); font-size: var(--meta); white-space: nowrap; }
      .n2-sub { color: var(--c-faint); }
      .n2-row[aria-selected="true"] { background: color-mix(in srgb, var(--c-ink) 6%, transparent); box-shadow: inset 2px 0 0 var(--c-accent); }
      @media (hover: hover) {
        .n2-item:hover:not([aria-current="true"]), .n2-row:hover:not([aria-selected="true"]) { background: var(--hover); }
        .n2-tags .chip:hover:not([aria-current="true"]) { color: var(--c-ink); border-color: var(--c-line-strong); }
      }
      @media (max-width: 1100px) {
        .n2-page { grid-template-columns: 220px minmax(0, 1fr); }
        .n2-detail { display: none; }
      }
      @media (max-width: 760px) {
        .n2-page { grid-template-columns: minmax(0, 1fr); }
        .n2-side { display: none; }
        .n2-page.is-open .n2-side { display: grid; position: fixed; z-index: 40; inset: 0; margin: 0; padding: var(--space-4) var(--gutter) var(--space-8); background: var(--c-bg); }
        .n2-close { display: inline-flex; min-height: var(--touch-min); }
        .n2-item { min-height: var(--touch-min); }
        .n2-tags .chip { height: var(--touch-min); padding-inline: var(--space-3); }
        .n2-mtitle { display: block; }
        .n2-filter { display: inline-flex; min-height: var(--touch-min); padding-inline: var(--space-3); }
        .n2-search .search-input { height: var(--touch-min); font-size: var(--body); }
        .n2-row { padding-inline: var(--space-1); }
        .n2-meta-row .btn { min-height: var(--touch-min); }
      }`,
    render() {
      const states = [
        item2("state:new", "新卡", T.new, { mark: dot2("new") }),
        item2("state:learning", "学习中", T.learning, { mark: dot2("learning") }),
        item2("state:review", "复习中", T.review, { mark: dot2("review") }),
        item2("state:suspended", "已暂停", T.suspended, { mark: mark2("pause") }),
        item2("weak", "顽固卡", WEAK_TOTAL, { mark: mark2("warning") }),
      ].join("");
      return `<div class="page nx-split n2-page">
        <aside class="n2-side" aria-label="筛选">
          <div class="n2-shead"><h1 class="page-title">笔记</h1><button type="button" class="btn btn-ghost btn-small n2-close">完成</button></div>
          <div class="n2-group">${item2("all", "全部笔记", TOTAL)}</div>
          <section class="n2-group"><h2 class="n2-h">卡组</h2>${DECKS.map((d) => item2(`deck:${d.id}`, d.shortName, d.totalItems, { depth: d.depth })).join("")}</section>
          <section class="n2-group"><h2 class="n2-h">状态</h2>${states}</section>
          <section class="n2-group"><h2 class="n2-h">标签</h2><div class="n2-tags">${TAGS.map((t) => `<button type="button" class="chip" data-f="tag:${esc(t)}">${esc(t)}</button>`).join("")}</div></section>
          <section class="n2-group"><h2 class="n2-h">笔记类型</h2>${data.noteTypes.map((t) => item2(`type:${t.id}`, t.name, data.noteTypes.length === 1 ? TOTAL : null)).join("")}</section>
        </aside>
        <section class="n2-list" aria-label="笔记列表">
          <header class="n2-lhead">
            <h1 class="page-title n2-mtitle">笔记</h1>
            <div class="n2-search">${searchBox()}<button type="button" class="btn btn-ghost n2-filter" aria-expanded="false">${icon("filter")}筛选</button></div>
            <div class="n2-meta-row"><span class="n2-scope">全部笔记</span><span class="n2-count">${n(TOTAL)} 条</span><button type="button" class="btn btn-quiet btn-small">按创建时间 ↓</button></div>
          </header>
          <div class="n2-rows" role="listbox" aria-label="笔记">${LOADED.map((x, i) => row2(x, i === 0, false)).join("")}</div>
        </section>
        <section class="nx-detail n2-detail" aria-label="笔记详情">${editorHTML(LOADED[0])}</section>
      </div>`;
    },
    mount(main) {
      const page = main.querySelector(".n2-page");
      const rows = main.querySelector(".n2-rows");
      const detail = main.querySelector(".n2-detail");
      const toggle = main.querySelector(".n2-filter");
      const apply = (key) => {
        const f = filter2(key);
        for (const el of main.querySelectorAll("[data-f]")) {
          if (el.dataset.f === key) el.setAttribute("aria-current", "true");
          else el.removeAttribute("aria-current");
        }
        main.querySelector(".n2-scope").textContent = f.label;
        main.querySelector(".n2-count").textContent = f.count == null ? "" : `${n(f.count)} 条`;
        rows.innerHTML = f.list.length ? f.list.map((x, i) => row2(x, i === 0, key === "weak")).join("") : emptyHTML(f.count, "n2-all");
        rows.scrollTop = 0;
        detail.innerHTML = f.list.length ? editorHTML(f.list[0]) : "";
        page.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      };
      main.addEventListener("click", (e) => {
        const f = e.target.closest("[data-f]");
        if (f) return apply(f.dataset.f);
        if (e.target.closest(".n2-all")) return apply("all");
        if (e.target.closest(".n2-filter, .n2-close")) {
          const open = page.classList.toggle("is-open");
          toggle.setAttribute("aria-expanded", String(open));
          return;
        }
        const row = e.target.closest(".n2-row");
        if (row) {
          selectRow(rows, row);
          detail.innerHTML = editorHTML(BY_ID.get(Number(row.dataset.id)));
        }
      });
      bindEditor(main);
    },
  });

  /* V3 ---------------------------------------------------------------------------------------------------------- */
  const VIEWS3 = [
    { key: "all", label: "全部", count: TOTAL, chips: [] },
    { key: "due", label: "今天到期", count: DUE_TODAY, chips: [{ k: "due", label: "到期：今天及以前" }] },
    { key: "weak", label: "顽固卡", count: WEAK_TOTAL, chips: [{ k: "weak", label: "顽固卡" }] },
    { key: "suspended", label: "已暂停", count: T.suspended, chips: [{ k: "state", v: "suspended", label: "状态：已暂停" }] },
    { key: "recent", label: "最近添加", count: null, chips: [{ k: "added", label: "添加：30 天内" }] },
  ];
  const DEFAULT3 = [
    { k: "deck", v: deckByName.get("日语").id, label: "卡组：日语" },
    { k: "state", v: "new", label: "状态：新卡" },
  ];
  const ADD3 = [
    { k: "deck", v: deckByName.get("考研英语").id, label: "卡组：考研英语" },
    { k: "state", v: "review", label: "状态：复习中" },
    { k: "tag", v: "易错", label: "标签：易错" },
    { k: "lapses", label: "遗忘：至少 1 次" },
    { k: "due", label: "到期：今天及以前" },
  ];
  const SORTS3 = [
    { key: "created", label: "按创建时间 ↓", fn: (a, b) => b.createdAt - a.createdAt },
    { key: "due", label: "按到期 ↑", fn: (a, b) => (due(a)?.sort ?? Infinity) - (due(b)?.sort ?? Infinity) },
    { key: "lapses", label: "按遗忘次数 ↓", fn: (a, b) => lapsesOf(b) - lapsesOf(a) },
    { key: "front", label: "按正面 ↑", fn: (a, b) => collator.compare(a.front, b.front) },
  ];
  const sameChips = (a, b) => a.length === b.length && a.every((c) => b.some((d) => d.k === c.k && d.v === c.v));
  function match3(x, c) {
    if (c.k === "deck") return inDeck(x, deckById(c.v));
    if (c.k === "state") return c.v === "suspended" ? x.suspended : !x.suspended && QUEUE[x.state] === c.v;
    if (c.k === "tag") return x.tags.includes(c.v);
    if (c.k === "lapses") return lapsesOf(x) >= 1;
    if (c.k === "due") return isDueNow(x);
    if (c.k === "added") return x.createdAt >= WG.todayMs - 29 * DAY;
    return true;
  }
  /** Collection-wide counts where the statistics have them; null when only the loaded notes could be counted. */
  function count3(chips) {
    const kinds = chips.map((c) => c.k).sort().join(",");
    const deck = chips.find((c) => c.k === "deck");
    const state = chips.find((c) => c.k === "state");
    if (!kinds) return TOTAL;
    if (kinds === "deck") return deckById(deck.v).totalItems;
    if (kinds === "state") return T[state.v];
    if (kinds === "deck,state") return data.perDeck[deck.v]?.totals[state.v] ?? null;
    if (kinds === "due") return DUE_TODAY;
    // The weak list is complete, so any filter on it is exact too.
    if (chips.some((c) => c.k === "weak")) return null;
    // search.rows are the newest notes of the whole collection, so recent additions can be counted exactly.
    if (kinds === "added") return RECENT.filter((x) => match3(x, chips[0])).length;
    return null;
  }
  function run3(chips, sortKey) {
    const base = chips.some((c) => c.k === "weak") ? WEAK : LOADED;
    const list = base.filter((x) => chips.every((c) => c.k === "weak" || match3(x, c)));
    list.sort(SORTS3.find((s) => s.key === sortKey).fn);
    const exact = count3(chips);
    return { list, count: exact ?? (base === WEAK ? list.length : null), loaded: list.length };
  }
  const countHTML3 = (r) => (r.count == null ? `原型数据里有 <strong>${n(r.loaded)}</strong> 条` : `<strong>${n(r.count)}</strong> 条笔记`);
  const chip3 = (c, i) => `<span class="chip n3-chip">${esc(c.label)}<button type="button" class="icon-btn icon-btn-sm n3-x" data-i="${i}" aria-label="移除条件 ${esc(c.label)}">${icon("close", 14)}</button></span>`;
  function row3(x, selected) {
    const back = x.back ?? "";
    return `<button type="button" class="n3-row" role="option" aria-selected="${selected}" data-id="${x.id}">
      <span class="n3-main"><span class="n3-front nx-1line">${esc(x.front)}</span><span class="n3-back nx-1line">${back ? esc(back) : tagText(x.tags)}</span></span>
      <span class="n3-aside"><span class="nx-1line">${esc(short(x.deck))}</span>${x.state ? stateTag(x) : `<span>遗忘 ${n(lapsesOf(x))} 次</span>`}</span>
    </button>`;
  }
  versions.push({
    id: 3,
    name: "筛选片与视图",
    idea: "只有一个搜索框；条件以可删除的筛选片显示，“+ 筛选”再加；下面一行是保存的视图（今天到期、顽固卡、已暂停）。排序单独放在结果数右侧。",
    css: BASE + `
      .n3-page { grid-template-columns: minmax(0, 1fr) minmax(400px, 40%); column-gap: var(--gap-panel); }
      .n3-list { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
      .n3-head { display: grid; gap: var(--gap-field); }
      .n3-head .page-title { margin-bottom: var(--space-1); }
      .n3-head .search-input { height: var(--space-10); font-size: var(--text); }
      .n3-views { display: flex; flex-wrap: wrap; column-gap: var(--gap-panel); border-bottom: 1px solid var(--c-line); }
      .n3-view { position: relative; display: inline-flex; align-items: center; gap: var(--gap-inline); height: var(--space-10); padding: 0; border: 0; background: none; color: var(--c-muted); font-size: var(--ui); font-weight: 500; cursor: pointer; }
      .n3-view span { color: var(--c-faint); font-size: var(--meta); }
      .n3-view[aria-pressed="true"] { color: var(--c-accent); font-weight: 600; }
      .n3-view[aria-pressed="true"] span { color: var(--c-accent); }
      .n3-view[aria-pressed="true"]::after { content: ""; position: absolute; inset: auto 0 -1px; height: 2px; background: var(--c-accent); }
      .n3-chips { display: flex; flex-wrap: wrap; align-items: center; gap: var(--gap-inline); min-height: var(--space-8); }
      .n3-chip { gap: var(--gap-label); padding-inline-end: var(--space-1); color: var(--c-ink); background: var(--c-surface); border-color: var(--c-line-strong); }
      .n3-x { color: var(--c-faint); }
      .n3-meta { display: flex; align-items: center; gap: var(--gap-inline); padding-bottom: var(--space-2); border-bottom: 1px solid var(--c-line); }
      .n3-save { margin-inline-start: auto; }
      .n3-save[hidden] { display: none; }
      .n3-save[hidden] + .n3-menu { margin-inline-start: auto; }
      .n3-count { color: var(--c-muted); font-size: var(--ui); }
      .n3-count strong { color: var(--c-ink); font-weight: 600; }
      .n3-rows { flex: 1; min-height: 0; overflow-y: auto; }
      .n3-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--gap-group); width: 100%; min-height: var(--space-14); padding: var(--space-2) var(--space-3); border: 0; border-bottom: 1px solid var(--c-line); background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
      .n3-main { display: grid; gap: var(--gap-label); min-width: 0; }
      .n3-front { font-weight: 550; }
      .n3-back { color: var(--c-muted); font-size: var(--meta); }
      .n3-aside { display: grid; justify-items: end; gap: var(--gap-label); max-width: 160px; color: var(--c-muted); font-size: var(--meta); }
      .n3-row[aria-selected="true"] { background: color-mix(in srgb, var(--c-ink) 6%, transparent); box-shadow: inset 2px 0 0 var(--c-accent); }
      .n3-menu .menu-list { min-width: 220px; }
      @media (hover: hover) {
        .n3-row:hover:not([aria-selected="true"]) { background: var(--hover); }
        .n3-view:hover:not([aria-pressed="true"]) { color: var(--c-ink); }
      }
      @media (max-width: 760px) {
        .n3-page { grid-template-columns: minmax(0, 1fr); }
        .n3-head .search-input { height: var(--touch-min); font-size: var(--body); }
        .n3-views { column-gap: var(--gap-field); }
        .n3-view { height: var(--touch-min); font-size: var(--meta); }
        .n3-view[data-view="all"] span { display: none; }
        .n3-chip { height: var(--touch-min); padding-inline-start: var(--space-3); }
        .n3-x { width: var(--space-8); height: var(--space-8); }
        .n3-chips .btn, .n3-meta .btn { min-height: var(--touch-min); }
        .n3-row { padding-inline: var(--space-1); }
        .n3-aside { max-width: 112px; }
      }`,
    render() {
      const { list, count } = run3(DEFAULT3, "created");
      return `<div class="page nx-split n3-page">
        <section class="n3-list" aria-label="笔记列表">
          <header class="n3-head">
            <h1 class="page-title">笔记</h1>
            ${searchBox()}
            <nav class="n3-views" aria-label="保存的视图">${VIEWS3.map((v) => `<button type="button" class="n3-view" data-view="${v.key}" aria-pressed="false">${v.label}${v.count == null ? "" : `<span>${n(v.count)}</span>`}</button>`).join("")}</nav>
            <div class="n3-chips" role="group" aria-label="筛选条件">${DEFAULT3.map(chip3).join("")}
              <span class="menu n3-menu"><button type="button" class="btn btn-quiet btn-small n3-add" aria-haspopup="menu" aria-expanded="false">${icon("plus", 15)}筛选</button>
                <ul class="menu-list menu-start" role="menu" hidden>${ADD3.map((c, i) => `<li><button type="button" role="menuitem" data-add="${i}"><span>${esc(c.label)}</span></button></li>`).join("")}</ul></span>
            </div>
            <div class="n3-meta"><span class="n3-count">${countHTML3({ count, loaded: list.length })}</span>
              <button type="button" class="btn btn-quiet btn-small n3-save">${icon("pin", 15)}存为视图</button>
              <span class="menu n3-menu"><button type="button" class="btn btn-quiet btn-small n3-sort" aria-haspopup="menu" aria-expanded="false">${SORTS3[0].label}</button>
                <ul class="menu-list menu-end" role="menu" hidden>${SORTS3.map((s) => `<li><button type="button" role="menuitem" data-sort="${s.key}"><span>${s.label}</span></button></li>`).join("")}</ul></span>
            </div>
          </header>
          <div class="n3-rows" role="listbox" aria-label="笔记">${list.map((x, i) => row3(x, i === 0)).join("")}</div>
        </section>
        <section class="nx-detail n3-detail" aria-label="笔记详情">${editorHTML(list[0])}</section>
      </div>`;
    },
    mount(main) {
      let chips = [...DEFAULT3];
      let sortKey = "created";
      const rows = main.querySelector(".n3-rows");
      const detail = main.querySelector(".n3-detail");
      const closeMenus = () => {
        for (const m of main.querySelectorAll(".n3-menu .menu-list")) m.hidden = true;
        for (const b of main.querySelectorAll(".n3-menu [aria-expanded]")) b.setAttribute("aria-expanded", "false");
      };
      const draw = () => {
        const result = run3(chips, sortKey);
        const { list, count } = result;
        const view = VIEWS3.find((v) => sameChips(v.chips, chips));
        for (const b of main.querySelectorAll(".n3-view")) b.setAttribute("aria-pressed", String(b.dataset.view === view?.key));
        const box = main.querySelector(".n3-chips");
        for (const c of box.querySelectorAll(".n3-chip")) c.remove();
        box.insertAdjacentHTML("afterbegin", chips.map(chip3).join(""));
        main.querySelector(".n3-save").hidden = Boolean(view);
        main.querySelector(".n3-count").innerHTML = countHTML3(result);
        main.querySelector(".n3-sort").textContent = SORTS3.find((s) => s.key === sortKey).label;
        const onlyRecent = chips.length === 1 && chips[0].k === "added";
        rows.innerHTML = list.length ? list.map((x, i) => row3(x, i === 0)).join("") : emptyHTML(count, "n3-all", onlyRecent ? "最近 30 天没有添加笔记。" : undefined);
        rows.scrollTop = 0;
        detail.innerHTML = list.length ? editorHTML(list[0]) : "";
      };
      main.addEventListener("click", (e) => {
        const opener = e.target.closest(".n3-add, .n3-sort");
        if (opener) {
          const menu = opener.nextElementSibling;
          const open = menu.hidden;
          closeMenus();
          menu.hidden = !open;
          opener.setAttribute("aria-expanded", String(open));
          return;
        }
        const add = e.target.closest("[data-add]");
        const sort = e.target.closest("[data-sort]");
        closeMenus();
        if (add) {
          const c = ADD3[Number(add.dataset.add)];
          chips = [...chips.filter((x) => x.k !== c.k && x.k !== "weak"), c];
          return draw();
        }
        if (sort) {
          sortKey = sort.dataset.sort;
          return draw();
        }
        const x = e.target.closest(".n3-x");
        if (x) {
          chips = chips.filter((_, i) => i !== Number(x.dataset.i));
          return draw();
        }
        const view = e.target.closest(".n3-view");
        if (view) {
          chips = [...VIEWS3.find((v) => v.key === view.dataset.view).chips];
          if (view.dataset.view === "weak") sortKey = "lapses";
          return draw();
        }
        if (e.target.closest(".n3-all")) {
          chips = [];
          return draw();
        }
        const row = e.target.closest(".n3-row");
        if (row) {
          selectRow(rows, row);
          detail.innerHTML = editorHTML(BY_ID.get(Number(row.dataset.id)));
        }
      });
      bindEditor(main);
    },
  });

  /* V4 ---------------------------------------------------------------------------------------------------------- */
  function row4(x, selected, weakMode) {
    const it = x.item;
    const lapses = weakMode ? x.weak.maxLapses : it.lapses;
    const difficulty = weakMode ? x.weak.maxDifficulty : it.memory?.difficulty;
    const stability = weakMode ? x.weak.minStability : it.memory?.stability;
    const leech = weakMode ? x.weak.isLeech : x.tags.includes("leech");
    return `<button type="button" class="n4-row" role="option" aria-selected="${selected}" data-id="${x.id}">
      <span class="n4-main"><span class="n4-front nx-1line">${esc(x.front)}</span><span class="n4-meta nx-1line">${esc(short(x.deck))}${weakMode ? ` · 复习 ${n(x.weak.totalReps)} 次` : ` · ${esc(status(x))}`}</span></span>
      <span class="n4-lapses ${lapses ? "" : "is-zero"}"><strong>${n(lapses)}</strong><span>次</span></span>
      <span class="n4-num n4-c-diff">${difficulty == null ? "—" : difficulty.toFixed(1)}</span>
      <span class="n4-num n4-c-stab">${stability == null ? "—" : span(stability)}</span>
      <span class="n4-c-mark">${leech ? "leech" : ""}</span>
    </button>`;
  }
  function weakDetailHTML(x) {
    const w = x.weak;
    const d = due(x);
    const rate = Math.round((w.maxLapses / w.totalReps) * 100);
    return `<div class="n4-d">
      <header class="nx-dhead"><p class="nx-path" title="${esc(x.deck)}">${path(x.deck)}</p>${w.isLeech ? '<span class="badge">已标记 leech</span>' : ""}</header>
      <div class="n4-face">
        <p class="n4-q">${esc(x.front)}</p>
        ${x.back != null ? `<p class="n4-a">${esc(x.back)}</p>` : '<p class="n4-a n4-none">原型数据里没有这条笔记的背面。</p>'}
      </div>
      <dl class="n4-stats">
        <div><dt>遗忘</dt><dd><strong>${n(w.maxLapses)}</strong> 次</dd></div>
        <div><dt>复习</dt><dd><strong>${n(w.totalReps)}</strong> 次</dd></div>
        <div><dt>稳定性</dt><dd><strong>${span(w.minStability)}</strong></dd></div>
        <div><dt>难度</dt><dd><strong>${w.maxDifficulty.toFixed(1)}</strong> / 10</dd></div>
      </dl>
      <p class="n4-why">${n(w.totalReps)} 次复习里忘了 ${n(w.maxLapses)} 次（${rate}%），稳定性只有 ${span(w.minStability)}${d && d.kind === "day" ? `，${d.long}` : ""}。</p>
      <div class="n4-acts">
        <button type="button" class="btn btn-primary">${icon("chat", 16)}请助手改写</button>
        <button type="button" class="btn btn-ghost">${icon("edit", 16)}编辑</button>
        <button type="button" class="btn btn-ghost">${icon("pause", 16)}暂停</button>
      </div>
      <p class="nx-stamp">改写前会先给你看修改，确认后才保存。暂停后这张卡不再出现在复习里，可以随时恢复。</p>
      <p class="n4-tags">${tagText(x.tags, 6)}</p>
    </div>`;
  }
  const SUB4 = {
    weak: `这 ${n(WEAK_TOTAL)} 条笔记的卡片反复遗忘，按遗忘次数排列。改写、拆小，或者先暂停。`,
    all: `全部 ${n(TOTAL)} 条笔记，按创建时间排列。`,
  };
  versions.push({
    id: 4,
    name: "顽固卡优先",
    idea: "打开先看需要处理的 30 条顽固卡：遗忘次数是最醒目的数字，旁边是难度和稳定性；右侧说明这张卡为什么难，并给出改写、编辑、暂停三个操作。",
    css: BASE + `
      .n4-page { grid-template-columns: minmax(0, 1fr) minmax(400px, 38%); grid-template-rows: auto minmax(0, 1fr); gap: var(--gap-group) var(--gap-panel); }
      .n4-head { grid-column: 1 / -1; display: flex; align-items: flex-end; flex-wrap: wrap; gap: var(--gap-field) var(--gap-panel); }
      .n4-titles { flex: 1; min-width: 0; display: grid; gap: var(--gap-label); }
      .n4-sub { color: var(--c-muted); font-size: var(--ui); }
      .n4-head .seg b { margin-inline-start: var(--space-1); font-weight: 600; }
      .n4-head .search { width: 240px; }
      .n4-list { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
      .n4-cols, .n4-row { display: grid; grid-template-columns: minmax(0, 1fr) 72px 56px 72px 72px; align-items: center; column-gap: var(--gap-field); }
      .n4-cols { height: var(--space-9); padding-inline: var(--space-3); border-bottom: 1px solid var(--c-line-strong); color: var(--c-faint); font-size: var(--meta); }
      .n4-cols :nth-child(n+2):not(:last-child) { text-align: end; }
      .n4-rows { flex: 1; min-height: 0; overflow-y: auto; }
      .n4-row { width: 100%; min-height: var(--space-16); padding: var(--space-2) var(--space-3); border: 0; border-bottom: 1px solid var(--c-line); background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
      .n4-main { display: grid; gap: var(--gap-label); min-width: 0; }
      .n4-front { font-weight: 550; }
      .n4-meta { color: var(--c-faint); font-size: var(--meta); }
      .n4-lapses { display: flex; align-items: baseline; justify-content: flex-end; gap: var(--gap-label); color: var(--c-muted); font-size: var(--meta); }
      .n4-lapses strong { color: var(--c-ink); font-size: var(--title); font-weight: 650; line-height: 1; letter-spacing: -.02em; }
      .n4-lapses.is-zero strong { color: var(--c-faint); font-size: var(--section); font-weight: 500; }
      .n4-num { text-align: end; color: var(--c-muted); font-size: var(--ui); }
      .n4-c-mark { text-align: end; color: var(--c-faint); font-size: var(--meta); }
      .n4-row[aria-selected="true"] { background: color-mix(in srgb, var(--c-ink) 6%, transparent); box-shadow: inset 2px 0 0 var(--c-accent); }
      .n4-d { display: grid; gap: var(--gap-group); }
      .n4-d .nx-dhead { margin: 0; }
      .n4-face { display: grid; gap: var(--gap-field); padding: var(--space-6) var(--panel-inset); border: 1px solid var(--c-line); border-radius: var(--r-md); background: var(--c-bg); text-align: center; }
      .n4-q { font-size: var(--title); font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
      .n4-a { padding-top: var(--gap-field); border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: var(--body); overflow-wrap: anywhere; }
      .n4-none { font-size: var(--ui); color: var(--c-faint); }
      .n4-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 0; border: 1px solid var(--c-line); border-radius: var(--r-md); }
      .n4-stats > div { display: grid; gap: var(--gap-label); padding: var(--space-3) var(--space-4); }
      .n4-stats > div + div { border-inline-start: 1px solid var(--c-line); }
      .n4-stats dt { color: var(--c-faint); font-size: var(--meta); }
      .n4-stats dd { margin: 0; color: var(--c-muted); font-size: var(--meta); white-space: nowrap; }
      .n4-stats strong { color: var(--c-ink); font-size: var(--section); font-weight: 620; }
      .n4-why { font-size: var(--text); line-height: 1.6; }
      .n4-acts { display: flex; flex-wrap: wrap; gap: var(--gap-inline); }
      .n4-tags { color: var(--c-faint); font-size: var(--meta); }
      @media (hover: hover) { .n4-row:hover:not([aria-selected="true"]) { background: var(--hover); } }
      @media (max-width: 1100px) {
        .n4-cols, .n4-row { grid-template-columns: minmax(0, 1fr) 64px 56px; }
        .n4-c-stab, .n4-c-mark { display: none; }
      }
      @media (max-width: 760px) {
        .n4-page { grid-template-columns: minmax(0, 1fr); }
        .n4-head { align-items: stretch; }
        .n4-head .seg { width: 100%; }
        .n4-head .seg button { flex: 1; height: var(--space-9); }
        .n4-head .search { display: none; }
        .n4-cols, .n4-row { grid-template-columns: minmax(0, 1fr) 64px; padding-inline: var(--space-1); }
        .n4-c-diff { display: none; }
      }`,
    render() {
      return `<div class="page nx-split n4-page">
        <header class="n4-head">
          <div class="n4-titles"><h1 class="page-title">笔记</h1><p class="n4-sub">${SUB4.weak}</p></div>
          <div class="seg" role="tablist" aria-label="显示哪些笔记">
            <button type="button" role="tab" class="is-on" aria-selected="true" data-mode="weak">需要处理<b>${n(WEAK_TOTAL)}</b></button>
            <button type="button" role="tab" aria-selected="false" data-mode="all">全部<b>${n(TOTAL)}</b></button>
          </div>
          ${searchBox()}
        </header>
        <section class="n4-list" aria-label="笔记列表">
          <div class="n4-cols" aria-hidden="true"><span>笔记</span><span>遗忘</span><span class="n4-c-diff">难度</span><span class="n4-c-stab">稳定性</span><span class="n4-c-mark"></span></div>
          <div class="n4-rows" role="listbox" aria-label="顽固卡">${WEAK.map((x, i) => row4(x, i === 0, true)).join("")}</div>
        </section>
        <section class="nx-detail n4-detail" aria-label="笔记详情">${weakDetailHTML(WEAK[0])}</section>
      </div>`;
    },
    mount(main) {
      let mode = "weak";
      const rows = main.querySelector(".n4-rows");
      const detail = main.querySelector(".n4-detail");
      const show = (x) => (detail.innerHTML = mode === "weak" ? weakDetailHTML(x) : editorHTML(x));
      main.addEventListener("click", (e) => {
        const tab = e.target.closest("[data-mode]");
        if (tab) {
          mode = tab.dataset.mode;
          for (const b of main.querySelectorAll("[data-mode]")) {
            b.classList.toggle("is-on", b === tab);
            b.setAttribute("aria-selected", String(b === tab));
          }
          const list = mode === "weak" ? WEAK : LOADED;
          main.querySelector(".n4-sub").textContent = SUB4[mode];
          rows.setAttribute("aria-label", mode === "weak" ? "顽固卡" : "笔记");
          rows.innerHTML = list.map((x, i) => row4(x, i === 0, mode === "weak")).join("");
          rows.scrollTop = 0;
          return show(list[0]);
        }
        const row = e.target.closest(".n4-row");
        if (row) {
          selectRow(rows, row);
          show(BY_ID.get(Number(row.dataset.id)));
        }
      });
      bindEditor(main);
    },
  });

  /* V5 ---------------------------------------------------------------------------------------------------------- */
  const statusTag = (x) => (x.suspended ? stateTag(x) : `<span class="nx-state" data-queue="${QUEUE[x.state]}">${esc(status(x))}</span>`);
  function card5(x) {
    const width = [...x.front].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e7f ? 2 : 1), 0);
    const size = width <= 16 ? "is-short" : width <= 40 ? "is-mid" : "";
    return `<article class="n5-card" data-id="${x.id}">
      <button type="button" class="n5-face" aria-expanded="false" aria-label="${esc(x.front)}：显示背面">
        <span class="n5-front ${size}">${esc(x.front)}</span>
        <span class="n5-back"><span class="n5-mask">${icon("eye", 16)}显示背面</span><span class="n5-answer">${esc(x.back)}</span></span>
      </button>
      <footer class="n5-foot"><span class="n5-deck nx-1line" title="${esc(x.deck)}">${esc(short(x.deck))}</span>${statusTag(x)}<button type="button" class="icon-btn" aria-label="编辑：${esc(x.front)}">${icon("edit", 16)}</button></footer>
    </article>`;
  }
  versions.push({
    id: 5,
    name: "卡面网格",
    idea: "笔记以小卡片网格排开，上半是正面，下半的背面先遮住，点一下显示，像翻卡一样自测；底部一行是卡组和状态。适合扫一遍内容找写错的卡。",
    css: BASE + `
      .n5-page { max-width: 1500px; padding-top: 0; }
      .n5-bar { position: sticky; top: 0; z-index: 5; display: flex; flex-wrap: wrap; align-items: center; gap: var(--gap-field) var(--gap-group); padding-block: var(--page-inset) var(--gap-group); background: var(--c-bg); }
      .n5-title { display: flex; align-items: baseline; gap: var(--gap-field); }
      .n5-count { color: var(--c-faint); font-size: var(--ui); }
      .n5-tools { margin-inline-start: auto; display: flex; flex-wrap: wrap; align-items: center; gap: var(--gap-inline); }
      .n5-tools .search { width: 300px; }
      .n5-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(264px, 1fr)); gap: var(--gap-group); }
      .n5-card { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-height: 220px; background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); overflow: hidden; }
      .n5-face { display: grid; grid-template-rows: minmax(var(--space-16), 1fr) auto; gap: var(--gap-field); min-width: 0; padding: var(--space-5) var(--space-4) var(--space-4); border: 0; background: none; color: inherit; font: inherit; text-align: center; cursor: pointer; }
      .n5-front { align-self: center; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; font-size: var(--text); font-weight: 550; line-height: 1.5; }
      .n5-front.is-short { font-size: var(--title); font-weight: 600; line-height: 1.3; }
      .n5-front.is-mid { font-size: var(--section); font-weight: 600; line-height: 1.4; }
      .n5-back { display: grid; place-items: center; min-height: var(--space-14); padding: var(--space-2) var(--space-3); border-radius: var(--r-md); background: var(--c-sunken); }
      .n5-mask { display: inline-flex; align-items: center; gap: var(--gap-inline); color: var(--c-faint); font-size: var(--meta); }
      .n5-answer { display: none; overflow: hidden; overflow-wrap: anywhere; color: var(--c-ink); font-size: var(--ui); line-height: 1.5; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
      .n5-card.is-open .n5-back { background: none; border-top: 1px solid var(--c-line); border-radius: 0; }
      .n5-card.is-open .n5-mask { display: none; }
      .n5-card.is-open .n5-answer { display: -webkit-box; }
      .n5-foot { display: flex; align-items: center; gap: var(--gap-field); min-width: 0; min-height: var(--space-10); padding: 0 var(--space-1) 0 var(--space-4); border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: var(--meta); }
      .n5-deck { flex: 1; }
      @media (hover: hover) {
        .n5-card:hover { border-color: var(--c-line-strong); }
        .n5-face:hover .n5-mask { color: var(--c-ink); }
      }
      @media (max-width: 760px) {
        .n5-bar { padding-block: var(--page-inset) var(--gap-field); }
        .n5-tools { width: 100%; margin: 0; }
        .n5-tools .search { flex: 1 1 100%; width: auto; }
        .n5-tools .search-input { height: var(--touch-min); font-size: var(--body); }
        .n5-tools .btn { min-height: var(--touch-min); }
        .n5-tools .seg { margin-inline-end: auto; }
        .n5-tools .seg button { height: var(--space-9); }
        .n5-grid { grid-template-columns: minmax(0, 1fr); gap: var(--gap-field); }
        .n5-card { min-height: 0; }
        .n5-face { grid-template-rows: auto auto; padding-block: var(--space-4) var(--space-3); }
        .n5-foot .icon-btn { width: var(--touch-min); height: var(--touch-min); }
      }`,
    render() {
      return `<div class="page n5-page">
        <header class="n5-bar">
          <div class="n5-title"><h1 class="page-title">笔记</h1><span class="n5-count">${n(TOTAL)} 条</span></div>
          <div class="n5-tools">
            ${searchBox()}
            <button type="button" class="btn btn-ghost">${icon("filter")}筛选</button>
            <div class="seg" role="group" aria-label="背面">
              <button type="button" class="is-on" aria-pressed="true" data-backs="hide">遮住背面</button>
              <button type="button" aria-pressed="false" data-backs="show">显示背面</button>
            </div>
            <button type="button" class="btn btn-quiet btn-small">按创建时间 ↓</button>
          </div>
        </header>
        <div class="n5-grid">${LOADED.map(card5).join("")}</div>
      </div>`;
    },
    mount(main) {
      const setAll = (open) => {
        for (const card of main.querySelectorAll(".n5-card")) {
          card.classList.toggle("is-open", open);
          card.querySelector(".n5-face").setAttribute("aria-expanded", String(open));
        }
      };
      main.addEventListener("click", (e) => {
        const seg = e.target.closest("[data-backs]");
        if (seg) {
          for (const b of main.querySelectorAll("[data-backs]")) {
            b.classList.toggle("is-on", b === seg);
            b.setAttribute("aria-pressed", String(b === seg));
          }
          return setAll(seg.dataset.backs === "show");
        }
        const face = e.target.closest(".n5-face");
        if (face) {
          const open = face.closest(".n5-card").classList.toggle("is-open");
          face.setAttribute("aria-expanded", String(open));
        }
      });
    },
  });

  /* V6 ---------------------------------------------------------------------------------------------------------- */
  function editor6(x) {
    const it = x.item;
    const facts = it.reps ? ` · 复习 ${n(it.reps)} 次，遗忘 ${n(it.lapses)} 次` : "";
    return `<div class="n6-edit nx-editor">
      <div class="editor-fields n6-fields">${feField("正面", x.front)}${feField("背面", x.back)}</div>
      <div class="n6-props">
        <label class="field"><span class="field-label">标签</span><input class="input" value="${esc(x.tags.join(" "))}" placeholder="用空格分隔"></label>
        <div class="field"><span class="field-label">卡组</span>${selectBtn("卡组", x.deck.replaceAll("::", " › "))}</div>
      </div>
      <div class="editor-save n6-foot">
        <label class="check"><input type="checkbox" ${x.suspended ? "checked" : ""}>暂停这张卡</label>
        <span class="n6-facts">${badge(x)}<span>${esc(due(x).long)}${facts}</span></span>
        <span class="muted small nx-dirty" aria-live="polite"></span>
        <button type="button" class="btn btn-quiet n6-close">收起</button>
        <button type="button" class="btn btn-primary nx-save" disabled>保存<kbd aria-hidden="true">⌘S</kbd></button>
      </div>
    </div>`;
  }
  function row6(x, open) {
    return `<li class="n6-item ${open ? "is-open" : ""}" data-id="${x.id}">
      <button type="button" class="n6-row" aria-expanded="${open}">
        ${icon("chevronRight", 16, 'class="n6-chev"')}
        <span class="n6-front nx-1line">${esc(x.front)}</span>
        <span class="n6-deck nx-1line">${esc(short(x.deck))}</span>
        <span class="n6-status">${statusTag(x)}</span>
      </button>
      ${open ? editor6(x) : ""}
    </li>`;
  }
  versions.push({
    id: 6,
    name: "原地展开",
    idea: "单栏列表，点一行就在原处展开编辑区（正面、背面、标签、卡组、暂停），点的那一行和上面的行都不动，可以同时展开几条对照着改。适合中等宽度和平板。",
    css: BASE + `
      .n6-head { display: flex; align-items: baseline; gap: var(--gap-field); margin-bottom: var(--gap-group); }
      .n6-count { color: var(--c-faint); font-size: var(--ui); }
      .n6-bar { display: flex; gap: var(--gap-inline); margin-bottom: var(--gap-field); }
      .n6-bar .search { flex: 1; min-width: 0; }
      .n6-list { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--c-line); }
      .n6-item { border-bottom: 1px solid var(--c-line); }
      .n6-row { display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(0, 132px) 112px; align-items: center; gap: var(--gap-field); width: 100%; min-height: var(--space-12); padding: 0 var(--space-3) 0 var(--space-2); border: 0; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
      .n6-chev { color: var(--c-faint); transition: transform var(--fast); }
      .n6-front { font-weight: 550; }
      .n6-deck { color: var(--c-muted); font-size: var(--meta); text-align: end; }
      .n6-status { display: flex; justify-content: flex-end; color: var(--c-muted); font-size: var(--meta); }
      .n6-item.is-open { margin-block: var(--space-2); border: 1px solid var(--c-line-strong); border-radius: var(--r-lg); background: var(--c-surface); }
      .n6-item.is-open .n6-row { min-height: var(--space-14); }
      .n6-item.is-open .n6-chev { transform: rotate(90deg); color: var(--c-accent); }
      .n6-item.is-open .n6-front { font-size: var(--body); font-weight: 600; }
      .n6-edit { display: grid; gap: var(--gap-group); padding: 0 var(--panel-inset) var(--space-3); }
      .n6-fields { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
      .n6-props { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--gap-field); }
      .n6-props .select-btn { width: 100%; }
      .n6-foot { justify-content: flex-start; gap: var(--gap-inline) var(--gap-field); padding-top: var(--space-3); border-top: 1px solid var(--c-line); }
      .n6-facts { flex: 1; min-width: 0; display: flex; align-items: center; flex-wrap: wrap; gap: var(--gap-inline); color: var(--c-muted); font-size: var(--meta); }
      @media (hover: hover) { .n6-item:not(.is-open) .n6-row:hover { background: var(--hover); } }
      @media (max-width: 760px) {
        .n6-bar .search-input { height: var(--touch-min); font-size: var(--body); }
        .n6-bar .btn { min-height: var(--touch-min); padding-inline: var(--space-3); }
        .n6-row { grid-template-columns: auto minmax(0, 1fr) auto; min-height: var(--space-14); padding-inline: var(--space-1) var(--space-2); }
        .n6-deck { display: none; }
        .n6-item.is-open { margin-inline: calc(-1 * var(--space-2)); }
        .n6-edit { padding-inline: var(--space-3); }
        .n6-fields, .n6-props { grid-template-columns: minmax(0, 1fr); }
        .n6-facts { flex-basis: 100%; order: -1; }
        .n6-foot .check { flex: 1; min-height: var(--touch-min); align-items: center; }
        .n6-foot .btn { min-height: var(--touch-min); }
      }`,
    render() {
      return `<div class="page n6-page">
        <header class="n6-head"><h1 class="page-title">笔记</h1><span class="n6-count">${n(TOTAL)} 条</span></header>
        <div class="n6-bar">${searchBox()}<button type="button" class="btn btn-ghost">${icon("filter")}筛选</button><button type="button" class="btn btn-quiet">按创建时间 ↓</button></div>
        <ul class="n6-list" aria-label="笔记">${LOADED.map((x, i) => row6(x, i === 0)).join("")}</ul>
      </div>`;
    },
    mount(main) {
      const list = main.querySelector(".n6-list");
      const toggle = (li) => {
        const top = li.getBoundingClientRect().top;
        const open = !li.classList.contains("is-open");
        li.classList.toggle("is-open", open);
        li.querySelector(".n6-row").setAttribute("aria-expanded", String(open));
        if (open) li.insertAdjacentHTML("beforeend", editor6(BY_ID.get(Number(li.dataset.id))));
        else li.querySelector(".n6-edit")?.remove();
        // The open row's margin would nudge it; keep it where it was on screen.
        main.scrollTop += li.getBoundingClientRect().top - top;
      };
      main.addEventListener("click", (e) => {
        const row = e.target.closest(".n6-row, .n6-close");
        if (row) toggle(row.closest(".n6-item"));
      });
      bindEditor(main);
    },
  });

  /* V7 ---------------------------------------------------------------------------------------------------------- */
  const PICKED7 = [LOADED[0].id, LOADED[2].id, LOADED[11].id];
  function row7(x, checked, active) {
    return `<div class="n7-row ${checked ? "is-checked" : ""}" data-id="${x.id}" aria-current="${active}">
      <label class="check n7-check"><input type="checkbox" ${checked ? "checked" : ""} aria-label="选择：${esc(x.front)}"></label>
      <button type="button" class="n7-open">
        <span class="n7-front nx-1line">${esc(x.front)}</span>
        <span class="n7-deck nx-1line">${esc(short(x.deck))}</span>
        <span class="n7-status">${statusTag(x)}</span>
      </button>
    </div>`;
  }
  const countBy = (xs, key) => [...xs.reduce((m, x) => m.set(key(x), (m.get(key(x)) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);
  function summary7(ids, all) {
    // Selecting every result switches the summary to the collection's own totals.
    const xs = ids.map((id) => BY_ID.get(id));
    const decks = all ? sortTree(data.tree).map((d) => [d.name, d.totalItems]).sort((a, b) => b[1] - a[1]) : countBy(xs, (x) => x.deck);
    const states = all
      ? [["new", T.new], ["learning", T.learning], ["review", T.review], ["suspended", T.suspended]]
      : countBy(xs, (x) => (x.suspended ? "suspended" : QUEUE[x.state]));
    const total = all ? TOTAL : xs.length;
    const lapses = xs.reduce((s, x) => s + lapsesOf(x), 0);
    const max = Math.max(...decks.map((d) => d[1]));
    const label = { new: "新卡", learning: "学习中", review: "复习中", suspended: "已暂停" };
    const tags = all ? [] : countBy(xs.flatMap((x) => x.tags.map((t) => ({ t }))), (o) => o.t);
    return `<div class="n7-sum">
      <header class="n7-sumhead"><h2>已选 ${n(total)} 条笔记</h2><p>${all ? "全部结果" : `${n(total)} 张卡片，遗忘合计 ${n(lapses)} 次`}</p></header>
      <section class="n7-sec" aria-label="卡组分布"><h3 class="section-label">卡组</h3>
        <ul class="n7-bars">${decks.map(([name, c]) => `<li><span class="nx-1line" title="${esc(name)}">${path(name)}</span><span class="n7-track"><i style="width: ${Math.max(4, (c / max) * 100)}%"></i></span><b>${n(c)}</b></li>`).join("")}</ul>
      </section>
      <section class="n7-sec" aria-label="状态分布"><h3 class="section-label">状态</h3>
        <div class="n7-split">${states.filter(([, c]) => c).map(([s, c]) => `<i data-queue="${s}" style="flex-grow: ${c}"></i>`).join("")}</div>
        <ul class="n7-legend">${states.map(([s, c]) => `<li data-queue="${s}" ${c ? "" : "data-zero"}>${label[s]}<b>${n(c)}</b></li>`).join("")}</ul>
      </section>
      ${tags.length ? `<section class="n7-sec" aria-label="标签"><h3 class="section-label">标签</h3><p class="n7-tags">${tags.map(([t, c]) => `<span class="chip">${esc(t)}<b>${n(c)}</b></span>`).join("")}</p></section>` : ""}
      <p class="nx-stamp">批量操作对选中的 ${n(total)} 张卡片生效，做完可以撤销。</p>
    </div>`;
  }
  const bar7 = (count, all) => `<div class="n7-bar" role="toolbar" aria-label="批量操作">
      <label class="check n7-check"><input type="checkbox" class="n7-master" checked aria-label="取消全部选择"></label>
      <strong class="n7-n">已选 ${n(count)} 条</strong>
      <span class="n7-acts">
        <button type="button" class="btn btn-quiet btn-small" aria-label="移动到卡组">${icon("move", 15)}<span>移动到卡组</span></button>
        <button type="button" class="btn btn-quiet btn-small" aria-label="添加标签">${icon("plus", 15)}<span>添加标签</span></button>
        <button type="button" class="btn btn-quiet btn-small" aria-label="暂停">${icon("pause", 15)}<span>暂停</span></button>
        <button type="button" class="btn btn-quiet btn-small" aria-label="导出">${icon("export", 15)}<span>导出</span></button>
        <button type="button" class="btn btn-quiet btn-small btn-danger" aria-label="删除">${icon("trash", 15)}<span>删除</span></button>
      </span>
      <button type="button" class="btn btn-quiet btn-small n7-clear">取消选择</button>
    </div>
    <p class="n7-hint">${all ? `已选择全部 ${n(TOTAL)} 条结果。<button type="button" class="btn btn-quiet btn-small n7-some">只选勾选的笔记</button>` : `只勾选了这 ${n(count)} 条。<button type="button" class="btn btn-quiet btn-small n7-every">选择全部 ${n(TOTAL)} 条结果</button>`}</p>`;
  const idle7 = `<div class="n7-bar is-idle"><label class="check n7-check"><input type="checkbox" class="n7-master" aria-label="选择列表里的全部笔记"></label><span class="n7-n">${n(TOTAL)} 条笔记</span><button type="button" class="btn btn-quiet btn-small n7-sort">按创建时间 ↓</button></div>`;
  versions.push({
    id: 7,
    name: "批量操作",
    idea: "每行左侧有复选框，勾选后列表顶部换成操作栏：移动到卡组、添加标签、暂停、导出、删除，并可一键选中全部结果；右侧汇总所选笔记的卡组和状态分布。",
    css: BASE + `
      .n7-page { grid-template-columns: minmax(0, 1fr) minmax(340px, 32%); grid-template-rows: auto minmax(0, 1fr); gap: var(--gap-group) var(--gap-panel); }
      .n7-head { grid-column: 1 / -1; display: flex; align-items: center; gap: var(--gap-group); }
      .n7-head .search { margin-inline-start: auto; width: 360px; }
      .n7-list { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
      .n7-top { display: grid; gap: var(--gap-label); padding-bottom: var(--space-2); border-bottom: 1px solid var(--c-line-strong); }
      .n7-bar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--gap-inline); min-height: var(--space-12); padding: var(--space-1) var(--space-2) var(--space-1) 0; border-radius: var(--r-md); background: var(--c-surface); border: 1px solid var(--c-line-strong); }
      .n7-bar.is-idle { background: none; border-color: transparent; color: var(--c-muted); font-size: var(--ui); }
      .n7-n { font-size: var(--ui); }
      .n7-acts { display: flex; flex-wrap: wrap; gap: var(--gap-label); }
      .n7-clear, .n7-sort { margin-inline-start: auto; }
      .n7-hint { display: flex; align-items: center; flex-wrap: wrap; gap: var(--gap-label); padding-inline-start: var(--space-12); color: var(--c-muted); font-size: var(--meta); }
      .n7-hint .btn { padding-inline: var(--space-2); color: var(--c-ink); text-decoration: underline; text-underline-offset: 3px; }
      .n7-check { flex: none; justify-content: center; align-items: center; width: var(--space-12); align-self: stretch; }
      .n7-check input { margin: 0; }
      .n7-check input:indeterminate { background: var(--c-ink); border-color: var(--c-ink); }
      .n7-check input:indeterminate::before { content: ""; width: 8px; height: 2px; background: var(--c-bg); }
      .n7-rows { flex: 1; min-height: 0; overflow-y: auto; }
      .n7-row { display: flex; align-items: stretch; min-height: var(--space-12); border-bottom: 1px solid var(--c-line); }
      .n7-open { flex: 1; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 132px) 104px; align-items: center; gap: var(--gap-field); padding: 0 var(--space-3) 0 0; border: 0; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
      .n7-front { font-weight: 550; }
      .n7-deck { color: var(--c-muted); font-size: var(--meta); }
      .n7-status { display: flex; justify-content: flex-end; color: var(--c-muted); font-size: var(--meta); }
      .n7-row.is-checked { background: var(--c-accent-soft); }
      .n7-row[aria-current="true"]:not(.is-checked) { background: color-mix(in srgb, var(--c-ink) 6%, transparent); }
      .n7-sum { display: grid; gap: var(--gap-panel); }
      .n7-sumhead { display: grid; gap: var(--gap-label); }
      .n7-sumhead h2 { font-size: var(--section); font-weight: 620; }
      .n7-sumhead p { color: var(--c-muted); font-size: var(--ui); }
      .n7-sec { display: grid; gap: var(--gap-field); }
      .n7-bars { display: grid; gap: var(--gap-inline); margin: 0; padding: 0; list-style: none; font-size: var(--ui); }
      .n7-bars li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(64px, 30%) 3.5em; align-items: center; gap: var(--gap-field); }
      .n7-bars b { text-align: end; font-weight: 600; }
      .n7-track { height: 6px; border-radius: var(--r-sm); background: var(--c-sunken); overflow: hidden; }
      .n7-track i { display: block; height: 100%; background: color-mix(in srgb, var(--c-ink) 30%, transparent); }
      .n7-split { display: flex; gap: var(--space-1); height: 8px; border-radius: var(--r-sm); overflow: hidden; }
      .n7-split i { flex-basis: 0; min-width: 6px; background: var(--q-mark); }
      .n7-legend { display: flex; flex-wrap: wrap; gap: var(--gap-label) var(--gap-panel); margin: 0; padding: 0; list-style: none; color: var(--c-muted); font-size: var(--ui); }
      .n7-legend li { display: flex; align-items: center; gap: var(--gap-inline); }
      .n7-legend li::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--q-mark); }
      .n7-legend li[data-zero] { opacity: .55; }
      .n7-legend b { color: var(--c-ink); font-weight: 600; }
      .n7-tags { display: flex; flex-wrap: wrap; gap: var(--gap-label); }
      .n7-tags .chip { gap: var(--gap-inline); }
      .n7-tags b { color: var(--c-ink); font-weight: 600; }
      @media (hover: hover) { .n7-row:not(.is-checked):hover { background: var(--hover); } }
      @media (max-width: 1100px) { .n7-open { grid-template-columns: minmax(0, 1fr) 96px; } .n7-deck { display: none; } }
      @media (max-width: 760px) {
        .n7-page { grid-template-columns: minmax(0, 1fr); }
        .n7-head { flex-wrap: wrap; gap: var(--gap-field) var(--gap-inline); }
        .n7-head .page-title { flex-basis: 100%; }
        .n7-head .search { flex: 1; width: auto; margin: 0; }
        .n7-head .btn { min-height: var(--touch-min); padding-inline: var(--space-3); }
        .n7-head .search-input { height: var(--touch-min); font-size: var(--body); }
        .n7-bar { row-gap: 0; }
        .n7-acts { order: 3; width: 100%; justify-content: space-between; padding-inline: var(--space-1); }
        .n7-acts .btn { width: var(--touch-min); height: var(--touch-min); padding: 0; }
        .n7-acts .btn span { display: none; }
        .n7-bar .btn { min-height: var(--touch-min); }
        .n7-hint { padding-inline-start: var(--space-2); }
        .n7-row { min-height: var(--space-14); }
        .n7-check { width: var(--touch-min); }
      }`,
    render() {
      const picked = new Set(PICKED7);
      return `<div class="page nx-split n7-page">
        <header class="n7-head"><h1 class="page-title">笔记</h1>${searchBox()}<button type="button" class="btn btn-ghost">${icon("filter")}筛选</button></header>
        <section class="n7-list" aria-label="笔记列表">
          <div class="n7-top">${bar7(picked.size, false)}</div>
          <div class="n7-rows">${LOADED.map((x, i) => row7(x, picked.has(x.id), i === 0)).join("")}</div>
        </section>
        <section class="nx-detail n7-detail" aria-label="所选笔记">${summary7(PICKED7, false)}</section>
      </div>`;
    },
    mount(main) {
      let picked = new Set(PICKED7);
      let all = false;
      let active = LOADED[0].id;
      const top = main.querySelector(".n7-top");
      const rows = main.querySelector(".n7-rows");
      const detail = main.querySelector(".n7-detail");
      const draw = () => {
        if (!picked.size) all = false;
        top.innerHTML = picked.size ? bar7(all ? TOTAL : picked.size, all) : idle7;
        const master = top.querySelector(".n7-master");
        if (picked.size && picked.size < LOADED.length && !all) {
          master.checked = false;
          master.indeterminate = true;
        }
        for (const row of rows.querySelectorAll(".n7-row")) {
          const on = all || picked.has(Number(row.dataset.id));
          row.classList.toggle("is-checked", on);
          row.querySelector("input").checked = on;
          row.setAttribute("aria-current", String(Number(row.dataset.id) === active));
        }
        detail.innerHTML = picked.size >= 2 || all ? summary7([...picked], all) : editorHTML(BY_ID.get(picked.size ? [...picked][0] : active));
      };
      main.addEventListener("change", (e) => {
        if (e.target.matches(".n7-master")) picked = picked.size ? new Set() : new Set(LOADED.map((x) => x.id));
        else {
          const row = e.target.closest(".n7-row");
          if (!row) return;
          const id = Number(row.dataset.id);
          if (all) all = false;
          if (e.target.checked) picked.add(id);
          else picked.delete(id);
        }
        draw();
      });
      main.addEventListener("click", (e) => {
        if (e.target.closest(".n7-clear")) {
          picked = new Set();
          return draw();
        }
        if (e.target.closest(".n7-every, .n7-some")) {
          all = Boolean(e.target.closest(".n7-every"));
          return draw();
        }
        const open = e.target.closest(".n7-open");
        if (open) {
          active = Number(open.closest(".n7-row").dataset.id);
          if (picked.size < 2 && !all) picked = new Set();
          draw();
        }
      });
      draw();
      bindEditor(main);
    },
  });

  /* V8 ---------------------------------------------------------------------------------------------------------- */
  const time8 = (x, key) => (key === "review" ? x.item?.lastReviewAt ?? null : x.createdAt);
  /** Calendar groups relative to today's start (the scheduler day). Weeks start on Monday. */
  function groups8(list, key) {
    const t0 = WG.todayMs;
    const d0 = new Date(t0);
    const weekStart = t0 - ((d0.getDay() + 6) % 7) * DAY;
    const monthStart = t0 - (d0.getDate() - 1) * DAY;
    const groups = [["今天"], ["昨天"], ["本周"], ["本月"], ["更早"], ["从未复习"]].map(([label]) => ({ label, items: [] }));
    for (const x of list) {
      const ms = time8(x, key);
      const i = ms == null ? 5 : ms >= t0 ? 0 : ms >= t0 - DAY ? 1 : ms >= weekStart ? 2 : ms >= monthStart ? 3 : 4;
      groups[i].items.push(x);
    }
    for (const g of groups) g.items.sort((a, b) => (time8(b, key) ?? b.createdAt) - (time8(a, key) ?? a.createdAt));
    return groups.filter((g) => g.items.length);
  }
  function row8(x, selected, key) {
    const ms = time8(x, key);
    return `<button type="button" class="n8-row" role="option" aria-selected="${selected}" data-id="${x.id}">
      <span class="n8-main"><span class="n8-front nx-1line">${esc(x.front)}</span><span class="n8-meta nx-1line">${esc(short(x.deck))} · ${esc(status(x))}</span></span>
      <span class="n8-when">${ms == null ? "" : ago(ms)}</span>
    </button>`;
  }
  const list8 = (key, selectedId) =>
    groups8(LOADED, key).map((g) => `<section class="n8-group" aria-label="${g.label}"><h2 class="n8-gh">${g.label}<span>${n(g.items.length)}</span></h2>${g.items.map((x) => row8(x, x.id === selectedId, key)).join("")}</section>`).join("");
  versions.push({
    id: 8,
    name: "按时间分组",
    idea: "列表按今天、昨天、本周、本月、更早分组，组标题吸顶并带数量，行内是相对时间；可在“上次复习”和“添加时间”之间切换，刚复习完想改的卡就在最上面。",
    css: BASE + `
      .n8-page { grid-template-columns: minmax(0, 1fr) minmax(400px, 42%); grid-template-rows: auto minmax(0, 1fr); gap: var(--gap-group) var(--gap-panel); }
      .n8-head { grid-column: 1 / -1; display: flex; align-items: center; flex-wrap: wrap; gap: var(--gap-field) var(--gap-group); }
      .n8-count { color: var(--c-faint); font-size: var(--ui); }
      .n8-tools { margin-inline-start: auto; display: flex; align-items: center; gap: var(--gap-field); }
      .n8-tools .search { width: 320px; }
      .n8-tools .seg { flex-wrap: nowrap; }
      .n8-rows { min-width: 0; min-height: 0; overflow-y: auto; }
      .n8-group + .n8-group { margin-top: var(--gap-field); }
      .n8-gh { position: sticky; top: 0; z-index: 1; display: flex; align-items: baseline; gap: var(--gap-inline); padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--c-line-strong); background: var(--c-bg); font-size: var(--ui); font-weight: 600; }
      .n8-gh span { color: var(--c-faint); font-size: var(--meta); font-weight: 500; }
      .n8-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--gap-group); width: 100%; min-height: var(--space-14); padding: var(--space-2) var(--space-3); border: 0; border-bottom: 1px solid var(--c-line); background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
      .n8-main { display: grid; gap: var(--gap-label); min-width: 0; }
      .n8-front { font-weight: 550; }
      .n8-meta { color: var(--c-faint); font-size: var(--meta); }
      .n8-when { color: var(--c-muted); font-size: var(--meta); white-space: nowrap; }
      .n8-row[aria-selected="true"] { background: color-mix(in srgb, var(--c-ink) 6%, transparent); box-shadow: inset 2px 0 0 var(--c-accent); }
      @media (hover: hover) { .n8-row:hover:not([aria-selected="true"]) { background: var(--hover); } }
      @media (max-width: 1100px) { .n8-page { grid-template-columns: minmax(0, 1fr) minmax(320px, 40%); } .n8-tools .search { width: 220px; } }
      @media (max-width: 760px) {
        .n8-page { grid-template-columns: minmax(0, 1fr); }
        .n8-tools { width: 100%; margin: 0; flex-wrap: wrap; gap: var(--gap-field); }
        .n8-tools .search { width: 100%; }
        .n8-tools .search-input { height: var(--touch-min); font-size: var(--body); }
        .n8-tools .seg { width: 100%; }
        .n8-tools .seg button { flex: 1; height: var(--space-9); }
        .n8-gh, .n8-row { padding-inline: var(--space-1); }
      }`,
    render() {
      const first = groups8(LOADED, "review")[0].items[0];
      return `<div class="page nx-split n8-page">
        <header class="n8-head">
          <h1 class="page-title">笔记</h1><span class="n8-count">${n(TOTAL)} 条</span>
          <div class="n8-tools">
            ${searchBox()}
            <div class="seg" role="group" aria-label="分组依据">
              <button type="button" class="is-on" aria-pressed="true" data-group="review">上次复习</button>
              <button type="button" aria-pressed="false" data-group="added">添加时间</button>
            </div>
          </div>
        </header>
        <div class="n8-rows" role="listbox" aria-label="笔记">${list8("review", first.id)}</div>
        <section class="nx-detail n8-detail" aria-label="笔记详情">${editorHTML(first)}</section>
      </div>`;
    },
    mount(main) {
      const rows = main.querySelector(".n8-rows");
      const detail = main.querySelector(".n8-detail");
      main.addEventListener("click", (e) => {
        const seg = e.target.closest("[data-group]");
        if (seg) {
          for (const b of main.querySelectorAll("[data-group]")) {
            b.classList.toggle("is-on", b === seg);
            b.setAttribute("aria-pressed", String(b === seg));
          }
          const first = groups8(LOADED, seg.dataset.group)[0].items[0];
          rows.innerHTML = list8(seg.dataset.group, first.id);
          rows.scrollTop = 0;
          detail.innerHTML = editorHTML(first);
          return;
        }
        const row = e.target.closest(".n8-row");
        if (row) {
          selectRow(rows, row);
          detail.innerHTML = editorHTML(BY_ID.get(Number(row.dataset.id)));
        }
      });
      bindEditor(main);
    },
  });

  /* V9 ---------------------------------------------------------------------------------------------------------- */
  const STATES9 = [
    ["", "全部状态", () => true],
    ["new", "新卡", (x) => !x.suspended && x.state === "new"],
    ["learning", "学习中", (x) => !x.suspended && QUEUE[x.state] === "learning"],
    ["review", "复习中", (x) => !x.suspended && x.state === "review"],
    ["due", "今天到期", isDueNow],
    ["suspended", "已暂停", (x) => x.suspended],
  ];
  const MORE9 = ["标签", "笔记类型", "遗忘次数", "添加时间", "修改时间", "旗标"];
  function row9(x, selected) {
    return `<button type="button" class="n9-row" aria-selected="${selected}" data-id="${x.id}">
      <span class="n9-text"><span class="n9-front">${esc(x.front)}</span><span class="n9-dash" aria-hidden="true">—</span><span class="n9-back">${esc(x.back)}</span></span>
      <span class="n9-deck nx-1line" title="${esc(x.deck)}">${esc(short(x.deck))}</span>
      <span class="n9-status">${statusTag(x)}</span>
    </button>`;
  }
  const menu9 = (kind, label, items) => `<span class="menu n9-menu">
      <button type="button" class="select-btn n9-dd" data-dd="${kind}" aria-haspopup="menu" aria-expanded="false"><span class="select-value">${esc(label)}</span>${icon("chevronDown", 16)}</button>
      <ul class="menu-list menu-start" role="menu" hidden>${items}</ul></span>`;
  versions.push({
    id: 9,
    name: "紧凑单行",
    idea: "每条一行 40px：“正面 — 背面摘要”，右边是卡组和状态文字（新卡、3 天后到期、已暂停），一屏 19 条；筛选只留卡组和状态两个下拉，其余收进“更多筛选”。详情点开后从右侧滑出。",
    css: BASE + `
      .n9-page { grid-template-rows: auto minmax(0, 1fr); row-gap: var(--gap-field); padding-block: var(--space-4) 0; }
      .n9-bar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--gap-field) var(--gap-inline); }
      .n9-bar .page-title { margin-inline-end: var(--gap-field); }
      .n9-bar .search { width: 300px; }
      .n9-dd { min-width: 132px; }
      .n9-end { margin-inline-start: auto; display: flex; align-items: center; gap: var(--gap-inline); }
      .n9-count { color: var(--c-faint); font-size: var(--ui); }
      .n9-menu .menu-list { min-width: 200px; }
      .n9-menu .menu-list button[aria-checked="true"] { color: var(--c-accent); font-weight: 600; }
      .n9-menu .menu-list .n9-indent1 { padding-inline-start: var(--space-6); }
      .n9-menu .menu-list .n9-indent2 { padding-inline-start: var(--space-10); }
      .n9-rows { min-height: 0; overflow-y: auto; border-top: 1px solid var(--c-line-strong); }
      .n9-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 160px) 112px; align-items: center; gap: var(--gap-group); width: 100%; height: var(--space-10); padding: 0 var(--space-3); border: 0; border-bottom: 1px solid var(--c-line); background: none; color: inherit; font: inherit; font-size: var(--ui); text-align: start; cursor: pointer; }
      .n9-text { display: flex; align-items: baseline; gap: var(--gap-inline); min-width: 0; }
      .n9-front { flex: 0 1 auto; max-width: 65%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 550; }
      .n9-dash { flex: none; color: var(--c-faint); }
      .n9-back { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--c-muted); }
      .n9-deck { color: var(--c-muted); font-size: var(--meta); }
      .n9-status { display: flex; color: var(--c-muted); font-size: var(--meta); }
      .n9-row[aria-selected="true"] { background: color-mix(in srgb, var(--c-ink) 6%, transparent); box-shadow: inset 2px 0 0 var(--c-accent); }
      .n9-drawer { position: fixed; z-index: 30; top: var(--titlebar-h); right: 0; bottom: 0; width: min(480px, 100vw); overflow-y: auto; padding: var(--space-4) var(--panel-inset) var(--panel-inset); background: var(--c-surface); border-inline-start: 1px solid var(--c-line); box-shadow: var(--c-shadow); }
      .n9-dtop { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--gap-field); color: var(--c-muted); font-size: var(--ui); }
      @media (hover: hover) { .n9-row:hover:not([aria-selected="true"]) { background: var(--hover); } }
      @media (max-width: 1100px) { .n9-bar .search { width: 220px; } .n9-row { grid-template-columns: minmax(0, 1fr) minmax(0, 120px) 104px; } }
      @media (max-width: 760px) {
        .n9-page { padding-top: var(--page-inset); }
        .n9-bar .page-title { flex-basis: 100%; }
        .n9-bar .search { width: 100%; }
        .n9-bar .search-input { height: var(--touch-min); font-size: var(--body); }
        .n9-dd { min-width: 0; height: var(--touch-min); }
        .n9-bar .btn { min-height: var(--touch-min); }
        .n9-end { flex-basis: 100%; justify-content: space-between; margin: 0; }
        .n9-row { grid-template-columns: minmax(0, 1fr) auto; height: var(--touch-min); padding-inline: var(--space-1); }
        .n9-deck { display: none; }
        .n9-front { max-width: 60%; }
        .n9-drawer { top: 0; width: 100vw; }
      }`,
    render() {
      const deckItems = [`<li><button type="button" role="menuitemradio" aria-checked="true" data-deck=""><span>全部卡组</span></button></li>`,
        ...DECKS.map((d) => `<li><button type="button" role="menuitemradio" aria-checked="false" data-deck="${d.id}" class="${d.depth ? `n9-indent${Math.min(d.depth, 2)}` : ""}"><span>${esc(d.shortName)}</span></button></li>`)].join("");
      const stateItems = STATES9.map(([k, label]) => `<li><button type="button" role="menuitemradio" aria-checked="${k === ""}" data-state="${k}"><span>${label}</span></button></li>`).join("");
      const moreItems = MORE9.map((label) => `<li><button type="button" role="menuitem"><span>${label}</span>${icon("chevronRight", 14)}</button></li>`).join("");
      return `<div class="page nx-split n9-page">
        <header class="n9-bar">
          <h1 class="page-title">笔记</h1>
          ${searchBox()}
          ${menu9("deck", "全部卡组", deckItems)}
          ${menu9("state", "全部状态", stateItems)}
          <span class="menu n9-menu"><button type="button" class="btn btn-quiet n9-more" aria-haspopup="menu" aria-expanded="false">${icon("filter")}更多筛选</button><ul class="menu-list menu-start" role="menu" hidden>${moreItems}</ul></span>
          <span class="n9-end"><span class="n9-count">${n(TOTAL)} 条笔记</span><button type="button" class="btn btn-quiet btn-small">按创建时间 ↓</button></span>
        </header>
        <div class="n9-rows" aria-label="笔记">${LOADED.map((x) => row9(x, false)).join("")}</div>
        <aside class="n9-drawer" aria-label="笔记详情" hidden></aside>
      </div>`;
    },
    mount(main) {
      let deck = "";
      let state = "";
      const rows = main.querySelector(".n9-rows");
      const drawer = main.querySelector(".n9-drawer");
      const closeMenus = () => {
        for (const m of main.querySelectorAll(".n9-menu .menu-list")) m.hidden = true;
        for (const b of main.querySelectorAll(".n9-menu [aria-expanded]")) b.setAttribute("aria-expanded", "false");
      };
      const close = () => {
        drawer.hidden = true;
        for (const r of rows.querySelectorAll(".n9-row")) r.setAttribute("aria-selected", "false");
      };
      const draw = () => {
        const d = deck ? deckById(deck) : null;
        const test = STATES9.find(([k]) => k === state)[2];
        const list = LOADED.filter((x) => (!d || inDeck(x, d)) && test(x));
        const per = d ? data.perDeck[deck] : null;
        const known = !state ? (d ? d.totalItems : TOTAL) : !d ? { new: T.new, learning: T.learning, review: T.review, suspended: T.suspended, due: DUE_TODAY }[state] : (state === "due" ? per?.upcoming[0] : per?.totals[state]) ?? null;
        main.querySelector(".n9-count").textContent = known == null ? `原型数据里有 ${n(list.length)} 条` : `${n(known)} 条笔记`;
        rows.innerHTML = list.length ? list.map((x) => row9(x, false)).join("") : emptyHTML(known, "n9-all");
        close();
      };
      main.addEventListener("click", (e) => {
        const opener = e.target.closest(".n9-dd, .n9-more");
        if (opener) {
          const menu = opener.nextElementSibling;
          const open = menu.hidden;
          closeMenus();
          menu.hidden = !open;
          opener.setAttribute("aria-expanded", String(open));
          return;
        }
        const pick = e.target.closest("[data-deck], [data-state]");
        const inMenu = e.target.closest(".menu-list");
        closeMenus();
        if (pick) {
          const isDeck = pick.hasAttribute("data-deck");
          if (isDeck) deck = pick.dataset.deck;
          else state = pick.dataset.state;
          for (const b of pick.closest(".menu-list").querySelectorAll("button")) b.setAttribute("aria-checked", String(b === pick));
          pick.closest(".n9-menu").querySelector(".select-value").textContent = pick.textContent;
          return draw();
        }
        if (inMenu) return;
        if (e.target.closest(".n9-all")) {
          deck = "";
          state = "";
          for (const v of main.querySelectorAll(".n9-dd .select-value")) v.textContent = v.closest("[data-dd]").dataset.dd === "deck" ? "全部卡组" : "全部状态";
          return draw();
        }
        if (e.target.closest(".n9-x")) return close();
        const row = e.target.closest(".n9-row");
        if (row) {
          selectRow(rows, row);
          drawer.innerHTML = `<div class="n9-dtop"><span>笔记详情</span><button type="button" class="icon-btn n9-x" aria-label="关闭详情（Esc）">${icon("close")}</button></div>${editorHTML(BY_ID.get(Number(row.dataset.id)))}`;
          drawer.hidden = false;
        }
      });
      onDocKey(main, (e) => {
        if (e.key === "Escape" && !drawer.hidden) close();
      });
      bindEditor(main);
    },
  });

  /* V10 --------------------------------------------------------------------------------------------------------- */
  const SORTED10 = [...LOADED].sort((a, b) => due(a).sort - due(b).sort || b.createdAt - a.createdAt);
  function row10(x, selected) {
    return `<button type="button" class="n10-row" role="option" aria-selected="${selected}" data-id="${x.id}">
      <span class="n10-front nx-1line">${esc(x.front)}</span>
      <span class="n10-meta nx-1line">${esc(short(x.deck))}<span aria-hidden="true"> · </span>${esc(x.state === "review" ? `复习中 · ${status(x)}` : status(x))}</span>
    </button>`;
  }
  function history10(x) {
    const it = x.item;
    const d = due(x);
    const steps = [{ when: longDate(x.createdAt), what: "添加" }];
    if (it.lastReviewAt) steps.push({ when: longDate(it.lastReviewAt), what: `上次复习，第 ${n(it.reps)} 次${it.lapses ? `（其中忘记 ${n(it.lapses)} 次）` : ""}` });
    if (d.kind === "new") steps.push({ when: "还没复习过", what: d.long, next: true });
    else steps.push({ when: longDate(it.due.at), what: `${d.days < 0 ? `应复习，${d.long}` : "下次复习"}，间隔 ${span(it.intervalDays)}`, next: true });
    return `<ol class="n10-line">${steps.map((s) => `<li ${s.next ? 'class="is-next"' : ""}><span class="n10-when">${esc(s.when)}</span><span class="n10-what">${esc(s.what)}</span></li>`).join("")}</ol>`;
  }
  function read10(x) {
    const it = x.item;
    const m = it.memory;
    const facts = [
      ["稳定性", m ? span(m.stability) : "—"],
      ["难度", m ? `${m.difficulty.toFixed(1)} / 10` : "—"],
      ["到期", it.due.kind === "new" ? "新卡" : due(x).short === "今天" ? "今天" : due(x).short],
      ["上次复习", it.lastReviewAt ? ago(it.lastReviewAt) : "—"],
      ["复习", `${n(it.reps)} 次`],
      ["遗忘", `${n(it.lapses)} 次`],
    ];
    return `<div class="n10-read">
      <header class="n10-dhead">
        <div class="n10-titles"><p class="n10-kicker">这张卡</p><p class="nx-path" title="${esc(x.deck)}">${path(x.deck)}</p></div>
        <button type="button" class="btn btn-ghost n10-edit" aria-keyshortcuts="E">${icon("edit", 16)}编辑<kbd aria-hidden="true">E</kbd></button>
      </header>
      <div class="n10-face"><p class="n10-q">${esc(x.front)}</p><p class="n10-a">${esc(x.back)}</p></div>
      <section class="n10-sec" aria-label="记忆状态"><h3 class="section-label">记忆状态</h3>
        <dl class="n10-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
      </section>
      <section class="n10-sec" aria-label="历史"><h3 class="section-label">历史</h3>${history10(x)}</section>
      <p class="nx-stamp">${x.tags.length ? `${tagText(x.tags, 6)} · ` : ""}修改于 ${longDate(x.modifiedAt ?? x.createdAt)}</p>
    </div>`;
  }
  const edit10 = (x) => `<div class="n10-editing">
      <header class="n10-dhead">
        <div class="n10-titles"><p class="n10-kicker">编辑这张卡</p><p class="nx-path">${path(x.deck)}</p></div>
        <button type="button" class="btn btn-quiet n10-cancel">取消<kbd aria-hidden="true">Esc</kbd></button>
      </header>
      ${editorHTML(x, { head: false })}
    </div>`;
  versions.push({
    id: 10,
    name: "先读后改",
    idea: "右侧先显示只读的“这张卡”：卡面预览、记忆状态、一条迷你历史，确认问题后按 E 或点“编辑”才换成表单。左侧列表行高 56px，状态写成文字，按到期排序。",
    css: BASE + `
      .n10-page { grid-template-columns: minmax(340px, 34%) minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); gap: var(--gap-group) var(--gap-panel); }
      .n10-lhead { display: grid; gap: var(--gap-field); }
      .n10-tline { display: flex; align-items: baseline; gap: var(--gap-field); }
      .n10-count { color: var(--c-faint); font-size: var(--ui); }
      .n10-sortline { display: flex; align-items: center; justify-content: space-between; color: var(--c-muted); font-size: var(--meta); }
      .n10-list { grid-column: 1; min-width: 0; min-height: 0; overflow-y: auto; border-top: 1px solid var(--c-line-strong); }
      .n10-row { display: grid; align-content: center; gap: var(--gap-label); width: 100%; height: var(--space-14); padding: 0 var(--space-3); border: 0; border-bottom: 1px solid var(--c-line); background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
      .n10-front { font-weight: 550; }
      .n10-meta { color: var(--c-muted); font-size: var(--meta); }
      .n10-row[aria-selected="true"] { background: color-mix(in srgb, var(--c-ink) 6%, transparent); box-shadow: inset 2px 0 0 var(--c-accent); }
      .n10-detail { grid-column: 2; grid-row: 1 / -1; padding: var(--space-6) var(--space-8); }
      .n10-read, .n10-editing { display: grid; gap: var(--gap-panel); }
      .n10-dhead { display: flex; align-items: center; justify-content: space-between; gap: var(--gap-field); }
      .n10-titles { min-width: 0; display: grid; gap: var(--gap-label); }
      .n10-kicker { font-size: var(--section); font-weight: 620; }
      .n10-face { display: grid; gap: var(--gap-group); padding: var(--space-8) var(--space-6); border: 1px solid var(--c-line); border-radius: var(--r-lg); background: var(--c-bg); text-align: center; }
      .n10-q { font-size: var(--title); font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; }
      .n10-a { padding-top: var(--gap-group); border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: var(--body); line-height: 1.6; overflow-wrap: anywhere; }
      .n10-sec { display: grid; gap: var(--gap-field); }
      .n10-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--gap-group) var(--gap-panel); margin: 0; }
      .n10-facts dt { color: var(--c-faint); font-size: var(--meta); }
      .n10-facts dd { margin: var(--space-1) 0 0; font-size: var(--body); font-weight: 600; }
      .n10-line { display: grid; margin: 0; padding: 0; list-style: none; }
      .n10-line li { position: relative; display: grid; grid-template-columns: 8.5em minmax(0, 1fr); gap: var(--gap-field); padding: 0 0 var(--space-4) var(--space-6); font-size: var(--ui); }
      .n10-line li::before { content: ""; position: absolute; left: 0; top: var(--space-1); width: 9px; height: 9px; border-radius: 50%; background: var(--c-ink); }
      .n10-line li:not(:last-child)::after { content: ""; position: absolute; left: var(--space-1); top: var(--space-5); bottom: 0; width: 1px; background: var(--c-line-strong); }
      .n10-line li.is-next::before { background: var(--c-surface); border: 1.5px solid var(--c-muted); }
      .n10-line li:last-child { padding-bottom: 0; }
      .n10-when { color: var(--c-muted); font-variant-numeric: tabular-nums; }
      @media (hover: hover) { .n10-row:hover:not([aria-selected="true"]) { background: var(--hover); } }
      @media (max-width: 1100px) { .n10-detail { padding: var(--panel-inset); } .n10-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      @media (max-width: 760px) {
        .n10-page { grid-template-columns: minmax(0, 1fr); }
        .n10-lhead .search-input { height: var(--touch-min); font-size: var(--body); }
        .n10-sortline .btn { min-height: var(--touch-min); }
        .n10-row { padding-inline: var(--space-1); }
      }`,
    render() {
      const first = SORTED10[0];
      return `<div class="page nx-split n10-page">
        <header class="n10-lhead">
          <div class="n10-tline"><h1 class="page-title">笔记</h1><span class="n10-count">${n(TOTAL)} 条</span></div>
          ${searchBox()}
          <div class="n10-sortline"><span>逾期和今天到期的在前</span><button type="button" class="btn btn-quiet btn-small">按到期 ↑</button></div>
        </header>
        <div class="n10-list" role="listbox" aria-label="笔记">${SORTED10.map((x, i) => row10(x, i === 0)).join("")}</div>
        <section class="nx-detail n10-detail" aria-label="这张卡" data-mode="read">${read10(first)}</section>
      </div>`;
    },
    mount(main) {
      let current = SORTED10[0];
      const list = main.querySelector(".n10-list");
      const detail = main.querySelector(".n10-detail");
      const show = (mode) => {
        detail.dataset.mode = mode;
        detail.innerHTML = mode === "edit" ? edit10(current) : read10(current);
        if (mode === "edit") detail.querySelector(".fe-rich")?.focus();
      };
      main.addEventListener("click", (e) => {
        if (e.target.closest(".n10-edit")) return show("edit");
        if (e.target.closest(".n10-cancel")) return show("read");
        if (e.target.closest(".nx-save")) return setTimeout(() => show("read"), 400);
        const row = e.target.closest(".n10-row");
        if (row) {
          selectRow(list, row);
          current = BY_ID.get(Number(row.dataset.id));
          show("read");
        }
      });
      onDocKey(main, (e) => {
        if (e.key === "Escape" && detail.dataset.mode === "edit") show("read");
        else if (e.key.toLowerCase() === "e" && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target) && detail.dataset.mode === "read") {
          e.preventDefault();
          show("edit");
        }
      });
      bindEditor(main);
    },
  });

  WG.page({ key: "notes", title: "笔记", versions });
})();

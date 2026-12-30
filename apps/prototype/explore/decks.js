/*
 * 卡组页（首页）探索版本。页面目的：打开就知道今天要学多少、要多久，按空格开始；需要时挑一个卡组单独学。
 * 约定：只用 tokens.css 的变量和 app.css 的现有组件类（.page .btn .btn-primary kbd .icon-btn .badge）；
 * 版本专属样式写在 css 字段里，类名以 .dN- 开头；所有文字是中文；数据只取 WG.data（真实引擎算出的同一套数据）。
 */
(function () {
  const { data, n, esc, icon, dueOf, totals, todayLabel, secPerCard } = WG;
  const queues = [
    ["new", "新卡"],
    ["learning", "学习中"],
    ["review", "复习中"],
  ];
  const limited = data.tree.reduce((s, d) => s + d.limitedReviews, 0);
  /** Answers per card: new cards go through two learning steps, learning cards about one and a half. */
  const estimateMin = (c) => Math.max(1, Math.round(((c.review + c.learning * 1.5 + c.new * 3) * secPerCard) / 60));
  /** Pinyin order for Chinese names (the engine sorts by code point, which reads as random to Chinese users). */
  const collator = new Intl.Collator("zh-Hans-CN", { numeric: true });
  const sortTree = (nodes) => [...nodes].sort((a, b) => collator.compare(a.shortName, b.shortName)).map((d) => ({ ...d, children: sortTree(d.children) }));
  const tree = sortTree(data.tree);
  const flatSorted = (nodes = tree, depth = 0, out = []) => {
    for (const d of nodes) {
      out.push({ ...d, depth });
      flatSorted(d.children, depth + 1, out);
    }
    return out;
  };
  /** Quiet entries the home page lost when its bottom buttons were removed. */
  const deckActions = `<span class="dx-actions"><button type="button" class="btn btn-quiet btn-small">${icon("plus", 15)}新建卡组</button><button type="button" class="btn btn-quiet btn-small">${icon("import", 15)}导入</button></span>`;

  const versions = [];

  /* V1 ---------------------------------------------------------------------------------------------------------- */
  versions.push({
    id: 1,
    name: "时间预算优先",
    idea: "先说今天大约要多久，再说多少张；每个卡组也给出预计用时，超出上限的提示可以直接加量。按今天的平均作答时间估算，新卡按 3 次作答计。",
    css: `
      .d1-page { display: grid; gap: var(--gap-section); }
      .d1-today { display: grid; gap: var(--gap-panel); padding: var(--space-7) var(--space-8); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); }
      .d1-head { display: flex; align-items: baseline; gap: var(--gap-field); }
      .d1-head h1 { font-size: var(--section); font-weight: 620; }
      .d1-head span { color: var(--c-faint); font-size: var(--ui); }
      .d1-main { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: var(--gap-panel); }
      .d1-time { display: flex; align-items: baseline; gap: var(--gap-inline); }
      .d1-time strong { font-size: var(--queue-size); font-weight: 600; line-height: 1; letter-spacing: -.03em; }
      .d1-time span { color: var(--c-muted); font-size: var(--text); }
      .d1-split { margin-top: var(--gap-field); display: flex; flex-wrap: wrap; gap: var(--gap-label) var(--gap-panel); color: var(--c-muted); font-size: var(--ui); }
      .d1-split b { color: var(--c-ink); font-weight: 600; }
      .d1-split [data-queue]::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-inline-end: var(--space-2); background: var(--q-mark); }
      .d1-main .btn-primary { min-width: 216px; min-height: var(--space-12); font-size: var(--text); gap: var(--gap-group); }
      .d1-limit { display: flex; align-items: center; justify-content: space-between; gap: var(--gap-field); padding-top: var(--gap-field); border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: var(--ui); }
      .d1-list-head { display: flex; align-items: center; justify-content: space-between; gap: var(--gap-field); margin-bottom: var(--gap-inline); }
      .d1-list h2 { font-size: var(--section); font-weight: 620; }
      .dx-actions { display: flex; gap: var(--gap-label); }
      .d1-row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto var(--space-10); align-items: center; gap: var(--gap-group); min-height: var(--space-14); border-top: 1px solid var(--c-line); }
      .d1-list > .d1-row:last-child { border-bottom: 1px solid var(--c-line); }
      .d1-name { min-width: 0; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .d1-row[data-depth="1"] .d1-name { padding-inline-start: var(--tree-indent); }
      .d1-row[data-depth="2"] .d1-name { padding-inline-start: calc(2 * var(--tree-indent)); }
      .d1-cards { color: var(--c-muted); font-size: var(--ui); text-align: right; }
      .d1-mins { min-width: 6em; text-align: right; font-weight: 600; }
      .d1-idle .d1-name, .d1-idle .d1-mins { color: var(--c-faint); font-weight: 400; }
      @media (hover: hover) { .d1-row:hover { background: var(--hover); } .d1-row:hover .d1-name { color: var(--c-accent); } }
      @media (max-width: 760px) {
        .d1-today { padding: 0; background: none; border: 0; }
        .d1-main { grid-template-columns: minmax(0, 1fr); }
        .d1-main .btn-primary { width: 100%; min-width: 0; }
        .d1-row { grid-template-columns: minmax(0, 1fr) auto var(--touch-min); }
        .d1-cards { display: none; }
      }`,
    render() {
      const mins = estimateMin(totals);
      const rows = flatSorted().map((d) => {
        const due = dueOf(d);
        return `<div class="d1-row ${due ? "" : "d1-idle"}" data-depth="${Math.min(d.depth, 2)}">
          <span class="d1-name">${esc(d.shortName)}</span>
          <span class="d1-cards">${due ? `${n(due)} 张` : ""}</span>
          <span class="d1-mins">${due ? `约 ${estimateMin(d.counts)} 分钟` : "今天没有"}</span>
          <button class="icon-btn" aria-label="${esc(d.shortName)} 的操作">${icon("more")}</button>
        </div>`;
      }).join("");
      return `<div class="page d1-page">
        <section class="d1-today" aria-labelledby="d1-title">
          <header class="d1-head"><h1 id="d1-title">今日学习</h1><span>${esc(todayLabel)}</span></header>
          <div class="d1-main">
            <div>
              <p class="d1-time"><span>约</span><strong>${n(mins)}</strong><span>分钟</span></p>
              <p class="d1-split"><span>共 <b>${n(totals.due)}</b> 张</span>${queues.map(([q, label]) => `<span data-queue="${q}">${label} <b>${n(totals[q])}</b></span>`).join("")}</p>
            </div>
            <button type="button" class="btn btn-primary">开始学习<kbd aria-hidden="true">Space</kbd></button>
          </div>
          ${limited ? `<div class="d1-limit"><span>还有 ${n(limited)} 张到期卡超出今日上限，约 ${estimateMin({ new: 0, learning: 0, review: limited })} 分钟。</span><button type="button" class="btn btn-ghost btn-small">今天加量 ${n(limited)} 张</button></div>` : ""}
        </section>
        <section class="d1-list" aria-label="卡组"><header class="d1-list-head"><h2>卡组</h2>${deckActions}</header>${rows}</section>
      </div>`;
    },
  });

  /* Shared by V2–V10 ---------------------------------------------------------------------------------------------- */
  /** Answers given today and the time they took (stats.today), for the "already studied" line. */
  const answered = data.stats.today.reviews;
  const spentMin = Math.max(1, Math.round(data.stats.today.timeMs / 60000));
  const mins = estimateMin(totals);
  const limitMin = estimateMin({ new: 0, learning: 0, review: limited });
  const limitedNames = data.tree.filter((d) => d.limitedReviews > 0).map((d) => d.shortName);
  /** Prototype links go nowhere; returning false keeps the hash (and so the shown version). */
  const noop = `href="#" onclick="return false"`;
  const queueText = (c) => queues.filter(([q]) => c[q]).map(([q, label]) => `${label} ${n(c[q])}`).join(" · ");
  const segs = (c) => queues.filter(([q]) => c[q]).map(([q]) => `<i data-queue="${q}" style="flex-grow:${c[q]}"></i>`).join("");
  const more = (d, cls) => `<button type="button" class="icon-btn ${cls}" aria-label="${esc(d.shortName)} 的操作">${icon("more")}</button>`;
  const start = (cls) => `<button type="button" class="btn btn-primary ${cls}" aria-keyshortcuts="Space">开始学习<kbd aria-hidden="true">Space</kbd></button>`;
  /** The pinyin-sorted tree, flat, with each row's ancestors so a collapsed parent can hide its subtree. */
  const rowsWithPath = (nodes = tree, depth = 0, ancestors = [], out = []) => {
    for (const d of nodes) {
      out.push({ ...d, depth, ancestors, hasKids: d.children.length > 0 });
      rowsWithPath(d.children, depth + 1, [...ancestors, d.id], out);
    }
    return out;
  };
  const subtreeIds = (d) => [d.id, ...d.children.flatMap(subtreeIds)];
  /** A twisty without a resting background; rows carry data-ancestors so bindTwisties can hide subtrees. */
  const twisty = (d, cls) => d.hasKids
    ? `<button type="button" class="icon-btn icon-btn-sm ${cls}" data-toggle="${d.id}" data-name="${esc(d.shortName)}" aria-expanded="true" aria-label="折叠 ${esc(d.shortName)}">${icon("chevronDown", 15)}</button>`
    : `<span class="${cls}-space" aria-hidden="true"></span>`;
  function bindTwisties(main) {
    const closed = new Set();
    main.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-toggle]");
      if (!btn) return;
      const open = btn.getAttribute("aria-expanded") === "true";
      btn.setAttribute("aria-expanded", String(!open));
      btn.setAttribute("aria-label", `${open ? "展开" : "折叠"} ${btn.dataset.name}`);
      btn.innerHTML = icon(open ? "chevronRight" : "chevronDown", 15);
      if (open) closed.add(btn.dataset.toggle); else closed.delete(btn.dataset.toggle);
      for (const row of main.querySelectorAll("[data-ancestors]")) row.hidden = row.dataset.ancestors.split(" ").some((a) => closed.has(a));
    });
  }
  /** Style for the shared deckActions entry (V1 defines it only in its own css). */
  const actionsCss = `.dx-actions { display: flex; flex-wrap: wrap; gap: var(--gap-label); }`;
  const limitText = `还有 ${n(limited)} 张到期卡超出今日上限（${esc(limitedNames.join("、"))}），约 ${n(limitMin)} 分钟。`;
  const addMore = (k = limited, cls = "btn-ghost") => `<button type="button" class="btn ${cls} btn-small">今天加量 ${n(k)} 张</button>`;

  /* V2 ---------------------------------------------------------------------------------------------------------- */
  const maxDue = Math.max(...WG.flatDecks().map(dueOf));
  versions.push({
    id: 2,
    name: "负荷条",
    idea: `每个卡组一条横条表示今天的量，按新卡、学习中、复习中分段，条长按最多的卡组（${n(maxDue)} 张）归一化，子卡组的条更细；条右侧写总数，悬停或聚焦才显示三类明细；没有到期的卡组不画条，只写"今天没有"。今日面板保留现状结构，收紧行距，加上预计用时和今天已作答。`,
    css: `${actionsCss}
      .d2-page { display: grid; gap: var(--gap-section); }
      .d2-today {
        display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; column-gap: var(--gap-panel);
        grid-template-areas: "head head" "sum start" "bar bar" "legend legend" "limit limit";
        padding: var(--space-5) var(--space-6); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg);
      }
      .d2-head { grid-area: head; display: flex; align-items: baseline; gap: var(--gap-field); margin-bottom: var(--gap-field); }
      .d2-head h1 { font-size: var(--section); font-weight: 620; }
      .d2-head span { color: var(--c-faint); font-size: var(--ui); }
      .d2-sum { grid-area: sum; display: flex; align-items: baseline; flex-wrap: wrap; column-gap: var(--gap-inline); min-width: 0; }
      .d2-sum strong { font-size: var(--queue-size); font-weight: 600; line-height: 1; letter-spacing: -.03em; }
      .d2-sum span { color: var(--c-muted); }
      .d2-start { grid-area: start; min-width: 200px; height: var(--touch-min); font-size: var(--text); gap: var(--gap-group); }
      .d2-bar { grid-area: bar; display: flex; gap: calc(var(--space-1) / 2); height: 6px; margin-top: var(--gap-group); border-radius: var(--r-sm); overflow: hidden; }
      .d2-bar i, .d2-track i { flex-basis: 0; min-width: var(--space-1); background: var(--q-mark); }
      .d2-legend { grid-area: legend; display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--gap-label) var(--gap-panel); margin-top: var(--gap-inline); color: var(--c-muted); font-size: var(--ui); }
      .d2-legend b { margin-inline-start: var(--gap-label); color: var(--c-ink); font-weight: 600; }
      .d2-legend [data-queue]::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-inline-end: var(--space-2); background: var(--q-mark); }
      .d2-done { margin-inline-start: auto; color: var(--c-faint); }
      .d2-limit { grid-area: limit; display: flex; align-items: center; justify-content: space-between; gap: var(--gap-field); margin-top: var(--gap-group); padding-top: var(--gap-field); border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: var(--ui); }
      .d2-list-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--gap-label) var(--gap-field); margin-bottom: var(--gap-inline); }
      .d2-list-head h2 { font-size: var(--section); font-weight: 620; }
      .d2-scale { color: var(--c-faint); font-size: var(--meta); }
      .d2-list-head .dx-actions { margin-inline-start: auto; align-self: center; }
      .d2-rows { list-style: none; margin: 0; padding: 0; border-bottom: 1px solid var(--c-line); }
      .d2-row {
        position: relative; display: grid; grid-template-columns: 12em minmax(0, 1fr) var(--space-8); align-items: center;
        column-gap: var(--gap-group); min-height: var(--space-12); border-top: 1px solid var(--c-line);
      }
      .d2-name {
        min-width: 0; padding-inline-start: calc(var(--depth) * var(--tree-indent)); font-weight: 500; text-decoration: none;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .d2-name::after { content: ""; position: absolute; inset: 0; }
      .d2-idle .d2-name { color: var(--c-muted); }
      .d2-load { display: flex; align-items: center; gap: var(--gap-field); min-width: 0; }
      .d2-track { flex: none; display: flex; gap: calc(var(--space-1) / 2); width: calc(var(--w) * 55%); height: var(--space-2); border-radius: var(--r-sm); overflow: hidden; }
      .d2-row:not([data-depth="0"]) .d2-track { height: var(--space-1); }
      .d2-total { flex: none; font-weight: 600; }
      .d2-detail { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--c-muted); font-size: var(--meta); opacity: 0; transition: opacity var(--fast); }
      .d2-row:focus-within .d2-detail { opacity: 1; }
      .d2-none { color: var(--c-faint); font-size: var(--ui); }
      .d2-more { position: relative; z-index: 1; justify-self: end; }
      @media (hover: hover) {
        .d2-row:hover { background: var(--hover); }
        .d2-row:hover .d2-detail { opacity: 1; }
      }
      @media (hover: hover) and (min-width: 761px) {
        .d2-more { opacity: 0; transition: opacity var(--fast); }
        .d2-row:is(:hover, :focus-within) .d2-more { opacity: 1; }
      }
      @media (max-width: 760px) {
        .d2-today { padding: 0; background: none; border: 0; grid-template-columns: minmax(0, 1fr); grid-template-areas: "head" "sum" "bar" "legend" "start" "limit"; }
        .d2-head { justify-content: space-between; margin-bottom: var(--gap-inline); }
        .d2-head span { font-size: var(--meta); }
        .d2-legend { column-gap: var(--gap-group); }
        .d2-done { flex-basis: 100%; margin-inline-start: 0; font-size: var(--meta); }
        .d2-start { width: 100%; min-width: 0; margin-top: var(--gap-panel); }
        .d2-limit { flex-wrap: wrap; }
        .d2-scale { flex-basis: 100%; order: 3; }
        .d2-row {
          grid-template-columns: minmax(0, 1fr) var(--touch-min); grid-template-areas: "name more" "load more";
          row-gap: var(--space-1); column-gap: var(--gap-inline); min-height: 0; padding-block: var(--space-2);
        }
        .d2-name { grid-area: name; white-space: normal; overflow-wrap: anywhere; }
        .d2-load { grid-area: load; flex-wrap: wrap; row-gap: var(--space-1); padding-inline-start: calc(var(--depth) * var(--tree-indent)); }
        .d2-track { width: calc(var(--w) * 72%); }
        .d2-detail { display: none; }
        .d2-row:focus-within .d2-detail { display: block; flex-basis: 100%; }
        .d2-more { grid-area: more; width: var(--touch-min); height: var(--touch-min); }
      }`,
    render() {
      const rows = rowsWithPath().map((d) => {
        const due = dueOf(d);
        const load = due
          ? `<span class="d2-track" style="--w:${(due / maxDue).toFixed(3)}" aria-hidden="true">${segs(d.counts)}</span><b class="d2-total">${n(due)}</b><span class="d2-detail">${queueText(d.counts)}</span>`
          : `<span class="d2-none">今天没有</span>`;
        return `<li class="d2-row${due ? "" : " d2-idle"}" data-depth="${Math.min(d.depth, 2)}" style="--depth:${d.depth}">
          <a class="d2-name" ${noop} title="${esc(d.name)}">${esc(d.shortName)}</a>
          <span class="d2-load">${load}</span>
          ${more(d, "d2-more")}
        </li>`;
      }).join("");
      return `<div class="page d2-page">
        <section class="d2-today" aria-labelledby="d2-title">
          <header class="d2-head"><h1 id="d2-title">今日学习</h1><span>${esc(todayLabel)}</span></header>
          <p class="d2-sum"><strong>${n(totals.due)}</strong><span>张待学习 · 约 ${n(mins)} 分钟</span></p>
          ${start("d2-start")}
          <div class="d2-bar" aria-hidden="true">${segs(totals)}</div>
          <p class="d2-legend">${queues.map(([q, label]) => `<span data-queue="${q}">${label}<b>${n(totals[q])}</b></span>`).join("")}<span class="d2-done">今天已作答 ${n(answered)} 次 · 用时 ${n(spentMin)} 分钟</span></p>
          ${limited ? `<div class="d2-limit"><span>${limitText}</span>${addMore()}</div>` : ""}
        </section>
        <section aria-labelledby="d2-list-title">
          <header class="d2-list-head"><h2 id="d2-list-title">卡组</h2><span class="d2-scale">条长按今天最多的卡组（${n(maxDue)} 张）计</span>${deckActions}</header>
          <ul class="d2-rows" role="list">${rows}</ul>
        </section>
      </div>`;
    },
  });

  /* V3 ---------------------------------------------------------------------------------------------------------- */
  const byDue = (a, b) => dueOf(b) - dueOf(a) || collator.compare(a.shortName, b.shortName);
  /** A deck whose only due child holds all of its due cards shares one row with it: "医学 / 解剖学 / 上肢". */
  const chain = (d) => {
    const kids = d.children.filter((c) => dueOf(c) > 0);
    if (kids.length === 1 && dueOf(kids[0]) === dueOf(d)) {
      const [names, last] = chain(kids[0]);
      return [[d.shortName, ...names], last];
    }
    return [[d.shortName], d];
  };
  const checklist = (d, level, out) => {
    const [names, last] = chain(d);
    out.push({ d, names, level });
    for (const k of last.children.filter((c) => dueOf(c) > 0).sort(byDue)) checklist(k, level + 1, out);
    return out;
  };
  /** Decks with nothing due today whose parent does have cards due (or idle roots), shown by their full path. */
  const idleDecks = (nodes = data.tree, out = []) => {
    for (const d of nodes) {
      if (!dueOf(d)) out.push(d);
      else idleDecks(d.children, out);
    }
    return out.sort((a, b) => collator.compare(a.name, b.name));
  };
  /** First day after today with reviews due in this deck, from perDeck[id].upcoming (8 days). */
  const nextDue = (id) => {
    const up = data.perDeck[id]?.upcoming ?? [];
    const i = up.findIndex((v, day) => day > 0 && v > 0);
    if (i < 0) return "一周内没有到期";
    return `${i === 1 ? "明天" : WG.dayLabel(i)} ${n(up[i])} 张到期`;
  };
  versions.push({
    id: 3,
    name: "今日清单",
    idea: "只列今天有到期的卡组，按到期张数从多到少排，每行右侧一个学习按钮；子卡组只列有到期的，接在所属卡组下面，单线的子卡组链合并成一行（医学 / 解剖学 / 上肢）。超出上限的提示放进对应卡组那一行。没有到期的卡组收在底部，点开才显示，并写出下次到期（perDeck[id].upcoming 里明天起第一个非零的日子）。",
    css: `${actionsCss}
      .d3-page { display: grid; gap: var(--gap-section); }
      .d3-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "date date" "title start" "sub start"; align-items: end; column-gap: var(--gap-panel); row-gap: var(--gap-label); }
      .d3-date { grid-area: date; margin-bottom: var(--gap-inline); color: var(--c-faint); font-size: var(--ui); }
      .d3-title { grid-area: title; font-size: var(--title); font-weight: 650; line-height: 1.32; letter-spacing: -.018em; }
      .d3-title b { font-weight: 650; }
      .d3-sub { grid-area: sub; color: var(--c-muted); font-size: var(--ui); }
      .d3-start { grid-area: start; min-width: 200px; height: var(--touch-min); font-size: var(--text); gap: var(--gap-group); }
      .d3-list { list-style: none; margin: 0; padding: 0; border-bottom: 1px solid var(--c-line); }
      .d3-item {
        display: grid; grid-template-columns: minmax(0, 1fr) 5em 7em 4.5em; align-items: center; column-gap: var(--gap-group);
        min-height: var(--space-14); border-top: 1px solid var(--c-line);
      }
      .d3-item[data-level="1"] { min-height: var(--space-12); border-top-style: dashed; }
      .d3-name { min-width: 0; font-weight: 600; text-decoration: none; overflow-wrap: anywhere; }
      .d3-sep { color: var(--c-faint); font-weight: 400; }
      .d3-item[data-level="1"] .d3-name { padding-inline-start: var(--tree-indent); font-weight: 500; font-size: var(--ui); }
      .d3-count { text-align: end; }
      .d3-count b { font-weight: 600; }
      .d3-count span, .d3-time { color: var(--c-muted); font-size: var(--ui); }
      .d3-time { text-align: end; }
      .d3-item[data-level="1"] :is(.d3-count, .d3-time) { color: var(--c-muted); }
      .d3-item[data-level="1"] .d3-count b { font-weight: 500; }
      .d3-study { justify-self: end; }
      .d3-limit { display: flex; align-items: center; flex-wrap: wrap; gap: var(--gap-label) var(--gap-field); color: var(--c-muted); font-size: var(--meta); }
      @media (min-width: 761px) {
        .d3-meta { display: contents; }
        .d3-item:has(.d3-limit) { row-gap: var(--gap-inline); padding-block: var(--space-3); }
        .d3-item:has(.d3-limit) .d3-name { grid-area: 1 / 1; }
        .d3-item:has(.d3-limit) .d3-count { grid-area: 1 / 2 / 3 / 3; }
        .d3-item:has(.d3-limit) .d3-time { grid-area: 1 / 3 / 3 / 4; }
        .d3-item:has(.d3-limit) .d3-study { grid-area: 1 / 4 / 3 / 5; }
        .d3-limit { grid-area: 2 / 1; }
      }
      .d3-foot { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--gap-inline); margin-top: calc(var(--gap-field) - var(--gap-section)); }
      .d3-toggle { padding-inline: var(--space-2); margin-inline-start: calc(-1 * var(--space-2)); }
      .d3-toggle svg { transition: transform var(--fast); }
      .d3-toggle[aria-expanded="true"] svg { transform: rotate(180deg); }
      .d3-idle { order: 2; flex-basis: 100%; list-style: none; margin: 0; padding: 0; border-bottom: 1px solid var(--c-line); }
      .d3-idle[hidden] { display: none; }
      .d3-idle li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; column-gap: var(--gap-group); min-height: var(--space-12); border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: var(--ui); }
      .d3-idle a { min-width: 0; color: var(--c-ink); font-weight: 500; text-decoration: none; overflow-wrap: anywhere; }
      .d3-idle .d3-cards { color: var(--c-faint); }
      @media (hover: hover) { .d3-name:hover, .d3-idle a:hover { text-decoration: underline; } }
      @media (max-width: 760px) {
        .d3-head { grid-template-columns: minmax(0, 1fr); grid-template-areas: "date" "title" "sub" "start"; }
        .d3-start { width: 100%; min-width: 0; margin-top: var(--gap-group); }
        .d3-item { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "name study" "meta study"; row-gap: var(--space-1); column-gap: var(--gap-field); padding-block: var(--space-2); min-height: 0; }
        .d3-item[data-level="1"] { min-height: 0; }
        .d3-name { grid-area: name; }
        .d3-meta { grid-area: meta; display: flex; gap: var(--gap-inline); }
        .d3-item[data-level="1"] .d3-meta { padding-inline-start: var(--tree-indent); }
        .d3-study { grid-area: study; min-height: var(--touch-min); min-width: var(--touch-min); }
        .d3-item:has(.d3-limit) { grid-template-areas: "name study" "meta study" "limit limit"; padding-block: var(--space-2) var(--space-3); row-gap: var(--space-1); }
        .d3-limit { grid-area: limit; margin-top: var(--space-1); }
        .d3-idle li { grid-template-columns: minmax(0, 1fr) auto; row-gap: 0; padding-block: var(--space-2); }
        .d3-idle .d3-cards { grid-column: 1; grid-row: 2; }
        .d3-idle .d3-next { grid-column: 2; grid-row: 1 / 3; }
        .d3-foot .dx-actions { order: 3; }
      }`,
    render() {
      const roots = data.tree.filter((d) => dueOf(d) > 0).sort(byDue);
      const items = roots.flatMap((r) => checklist(r, 0, []));
      const idle = idleDecks();
      const rows = items.map(({ d, names, level }) => {
        const due = dueOf(d);
        const label = names.map(esc).join(`<span class="d3-sep"> / </span>`);
        return `<li class="d3-item" data-level="${Math.min(level, 1)}">
          <a class="d3-name" ${noop} title="${esc(d.name)}">${label}</a>
          <span class="d3-meta"><span class="d3-count"><b>${n(due)}</b><span> 张</span></span><span class="d3-time">约 ${n(estimateMin(d.counts))} 分钟</span></span>
          <button type="button" class="btn ${level ? "btn-quiet" : "btn-ghost"} btn-small d3-study" aria-label="学习 ${esc(names.join(" / "))}">学习</button>
          ${d.limitedReviews ? `<p class="d3-limit"><span>另有 ${n(d.limitedReviews)} 张到期卡超出今日上限，约 ${n(estimateMin({ new: 0, learning: 0, review: d.limitedReviews }))} 分钟。</span><button type="button" class="btn btn-ghost btn-small">今天加量 ${n(d.limitedReviews)} 张</button></p>` : ""}
        </li>`;
      }).join("");
      const idleRows = idle.map((d) => `<li><a ${noop}>${esc(d.name.split("::").join(" / "))}</a><span class="d3-cards">${n(d.totalItems)} 张卡片</span><span class="d3-next">${nextDue(d.id)}</span></li>`).join("");
      return `<div class="page d3-page">
        <header class="d3-head">
          <p class="d3-date">今日清单 · ${esc(todayLabel)}</p>
          <h1 class="d3-title"><b>${n(roots.length)}</b> 个卡组、共 <b>${n(totals.due)}</b> 张，约 <b>${n(mins)}</b> 分钟</h1>
          <p class="d3-sub">今天已作答 ${n(answered)} 次，用时 ${n(spentMin)} 分钟。下面按到期张数从多到少排。</p>
          ${start("d3-start")}
        </header>
        <ul class="d3-list" role="list" aria-label="今天要学的卡组">${rows}</ul>
        <div class="d3-foot">${idle.length ? `<button type="button" class="btn btn-quiet d3-toggle" aria-expanded="false" aria-controls="d3-idle">今天没有到期的卡组（${n(idle.length)}）${icon("chevronDown", 16)}</button>${deckActions}
          <ul class="d3-idle" id="d3-idle" role="list" hidden>${idleRows}</ul>` : `<span></span>${deckActions}`}</div>
      </div>`;
    },
    mount(main) {
      const btn = main.querySelector(".d3-toggle");
      btn?.addEventListener("click", () => {
        const open = btn.getAttribute("aria-expanded") !== "true";
        btn.setAttribute("aria-expanded", String(open));
        main.querySelector("#d3-idle").hidden = !open;
      });
    },
  });

  /* V4 ---------------------------------------------------------------------------------------------------------- */
  const stateBadge = (r) => {
    if (r.suspended) return `<span class="badge">已暂停</span>`;
    const s = r.states[0];
    const label = { new: "新卡", learning: "学习中", relearning: "学习中", review: "复习中" }[s] ?? "";
    return label ? `<span class="badge badge-${s === "relearning" ? "learning" : s}">${label}</span>` : "";
  };
  /** The right pane of V4 for one deck, or for every deck when id is "all". */
  function overview4(id) {
    const deck = id === "all" ? null : WG.deckById(Number(id));
    const counts = deck ? deck.counts : totals;
    const due = counts.new + counts.learning + counts.review;
    const pd = deck ? data.perDeck[deck.id] : null;
    const ids = deck ? new Set(subtreeIds(deck)) : null;
    const notes = data.search.rows.filter((r) => !ids || r.deckIds.some((x) => ids.has(x))).slice(0, 5);
    const lim = deck ? deck.limitedReviews : limited;
    const crumbs = deck ? deck.name.split("::").slice(0, -1) : [];
    const title = deck ? deck.shortName : "全部卡组";
    const sub = deck
      ? [deck.children.length ? `${n(deck.children.length)} 个子卡组` : "", `${n(deck.totalItems)} 张卡片`].filter(Boolean).join(" · ")
      : `${esc(todayLabel)} · ${n(data.tree.length)} 个卡组 · ${n(data.stats.totals.knowledgePoints)} 张卡片`;
    const facts = deck
      ? [["今天已作答", `${n(pd.today.reviews)} 次`], ["明天到期", `${n(pd.upcoming[1])} 张`], ["近 30 天记住率", WG.pct(pd.retention.last30Days.rate)]]
      : [["今天已作答", `${n(answered)} 次 · ${n(spentMin)} 分钟`], ["明天到期", `${n(data.stats.upcoming[1])} 张`], ["近 30 天记住率", WG.pct(data.stats.retention.last30Days.rate)]];
    const plan = deck?.plan;
    return `<header class="d4-head">
        <div class="d4-title">
          ${crumbs.length ? `<p class="d4-crumbs">${crumbs.map(esc).join(" / ")} /</p>` : ""}
          <h1 id="d4-title">${esc(title)}</h1>
          <p class="d4-sub">${sub}</p>
        </div>
        ${deck ? `<div class="d4-manage"><button type="button" class="btn btn-quiet btn-small">重命名</button><button type="button" class="btn btn-quiet btn-small">${icon("export", 15)}导出</button></div>` : ""}
      </header>
      ${due ? `<div class="d4-today">
          <p class="d4-sum"><strong>${n(due)}</strong><span>张待学习 · 约 ${n(estimateMin(counts))} 分钟</span></p>
          ${start("d4-start")}
          <div class="d4-bar" aria-hidden="true">${segs(counts)}</div>
          <p class="d4-legend">${queues.map(([q, label]) => `<span data-queue="${q}" ${counts[q] ? "" : "data-zero"}>${label}<b>${counts[q] ? n(counts[q]) : ""}</b></span>`).join("")}</p>
        </div>` : `<div class="d4-today d4-clear"><p class="d4-clear-title">今天没有要学的卡片</p><p class="d4-sub">${nextDue(deck.id)}。</p></div>`}
      ${lim ? `<p class="d4-limit"><span>还有 ${n(lim)} 张到期卡超出今日上限，约 ${n(estimateMin({ new: 0, learning: 0, review: lim }))} 分钟。</span>${addMore(lim)}</p>` : ""}
      <dl class="d4-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      ${plan ? `<section class="d4-plan" aria-label="学习计划"><h2>学习计划</h2><p>每天 ${n(plan.newPerDay)} 张新卡 · 复习上限 ${n(plan.reviewsPerDay)} 张 · 目标记住率 ${n(plan.retentionPercent)}%</p><button type="button" class="btn btn-ghost btn-small">调整</button></section>` : ""}
      <section class="d4-notes" aria-labelledby="d4-notes-title">
        <header><h2 id="d4-notes-title">最近添加的笔记</h2><a class="btn btn-quiet btn-small" ${noop}>在笔记中查看全部${icon("arrowRight", 15)}</a></header>
        ${notes.length ? `<ul role="list">${notes.map((r) => `<li><a ${noop} class="d4-note">${esc(r.sortField)}</a><span class="d4-note-deck">${esc(WG.deckById(r.deckIds[0])?.shortName ?? "")}</span>${stateBadge(r)}</li>`).join("")}</ul>` : `<p class="d4-sub">这个卡组还没有笔记。</p>`}
      </section>`;
  }
  versions.push({
    id: 4,
    name: "双栏",
    idea: "宽屏左边是卡组树（顶部是全部卡组，每项带今天的数量），右边是所选卡组的概览：待学总数和三类明细、开始学习、学习计划、近况、最近 5 条笔记和管理操作；点左边只换右边，不跳页。最近笔记取 search.rows 里属于该卡组或其子卡组的前 5 条。窄于 1100px 时并成一栏：概览在上，树在下。",
    css: `${actionsCss}
      .d4-page { max-width: 1200px; display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: var(--gap-section); align-items: start; }
      .d4-tree { position: sticky; top: var(--space-6); display: grid; gap: var(--gap-field); }
      .d4-tree ul { list-style: none; margin: 0; padding: var(--space-2) 0 0; border-top: 1px solid var(--c-line); display: grid; }
      .d4-item {
        display: flex; align-items: center; justify-content: space-between; gap: var(--gap-inline); width: 100%; min-height: var(--space-9);
        padding: 0 var(--space-3) 0 calc(var(--space-3) + var(--depth, 0) * var(--tree-indent));
        border: 0; border-radius: var(--r-md); background: none; color: var(--c-ink); font-size: var(--ui); text-align: start; cursor: pointer;
      }
      .d4-item span { min-width: 0; overflow-wrap: anywhere; }
      .d4-item b { flex: none; font-weight: 600; }
      .d4-item.is-idle span { color: var(--c-muted); }
      .d4-all { min-height: var(--space-10); font-weight: 600; }
      .d4-item[aria-current] { background: var(--c-accent-soft); color: var(--c-accent); }
      .d4-item[aria-current] span { color: var(--c-accent); }
      .d4-tree .dx-actions { padding-inline-start: var(--space-1); }
      .d4-panel { min-width: 0; display: grid; gap: var(--gap-panel); padding: var(--space-7) var(--space-8); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); }
      .d4-head { display: flex; align-items: start; justify-content: space-between; gap: var(--gap-field); }
      .d4-title { min-width: 0; }
      .d4-crumbs { color: var(--c-faint); font-size: var(--meta); }
      .d4-head h1 { font-size: var(--title); font-weight: 650; line-height: 1.32; letter-spacing: -.018em; overflow-wrap: anywhere; }
      .d4-sub { margin-top: var(--gap-label); color: var(--c-muted); font-size: var(--ui); }
      .d4-manage { display: flex; flex-wrap: wrap; gap: var(--gap-label); }
      .d4-today { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "sum start" "bar bar" "legend legend"; align-items: end; column-gap: var(--gap-panel); }
      .d4-sum { grid-area: sum; display: flex; align-items: baseline; flex-wrap: wrap; column-gap: var(--gap-inline); }
      .d4-sum strong { font-size: var(--queue-size); font-weight: 600; line-height: 1; letter-spacing: -.03em; }
      .d4-sum span { color: var(--c-muted); }
      .d4-start { grid-area: start; min-width: 200px; height: var(--touch-min); font-size: var(--text); gap: var(--gap-group); }
      .d4-bar { grid-area: bar; display: flex; gap: calc(var(--space-1) / 2); height: 6px; margin-top: var(--gap-panel); border-radius: var(--r-sm); overflow: hidden; }
      .d4-bar i { flex-basis: 0; min-width: var(--space-1); background: var(--q-mark); }
      .d4-legend { grid-area: legend; display: flex; flex-wrap: wrap; gap: var(--gap-label) var(--gap-panel); margin-top: var(--gap-field); color: var(--c-muted); font-size: var(--ui); }
      .d4-legend b { margin-inline-start: var(--gap-inline); color: var(--c-ink); font-weight: 600; }
      .d4-legend [data-queue]::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-inline-end: var(--space-2); background: var(--q-mark); }
      .d4-legend [data-zero] { opacity: .55; }
      .d4-clear { display: block; }
      .d4-clear-title { font-size: var(--section); font-weight: 620; }
      .d4-limit { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--gap-inline) var(--gap-field); color: var(--c-muted); font-size: var(--ui); }
      .d4-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--gap-group); margin: 0; padding-block: var(--space-4); border-block: 1px solid var(--c-line); }
      .d4-facts dt { color: var(--c-muted); font-size: var(--meta); }
      .d4-facts dd { margin: var(--gap-label) 0 0; font-weight: 600; }
      .d4-plan { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--gap-field) var(--gap-group); }
      .d4-plan h2, .d4-notes h2 { font-size: var(--text); font-weight: 600; }
      .d4-plan p { color: var(--c-muted); font-size: var(--ui); }
      .d4-notes header { display: flex; align-items: center; justify-content: space-between; gap: var(--gap-field); margin-bottom: var(--gap-inline); }
      .d4-notes header .btn { margin-inline-end: calc(-1 * var(--space-3)); }
      .d4-notes ul { list-style: none; margin: 0; padding: 0; }
      .d4-notes li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: var(--gap-field); min-height: var(--space-10); border-top: 1px solid var(--c-line); }
      .d4-note { min-width: 0; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .d4-note-deck { color: var(--c-faint); font-size: var(--meta); }
      @media (hover: hover) {
        .d4-item:not([aria-current]):hover { background: var(--hover); }
        .d4-note:hover { text-decoration: underline; }
      }
      @media (max-width: 1100px) {
        .d4-page { max-width: 920px; grid-template-columns: minmax(0, 1fr); }
        .d4-panel { order: -1; }
        .d4-tree { position: static; }
        .d4-tree ul { padding: 0; }
        .d4-tree li + li .d4-item { border-top: 1px solid var(--c-line); }
        .d4-item { width: calc(100% + 2 * var(--space-3)); margin-inline: calc(-1 * var(--space-3)); min-height: var(--touch-min); border-radius: 0; font-size: var(--text); }
        .d4-all { border-radius: var(--r-md); }
        .d4-tree .dx-actions { padding-inline-start: 0; margin-inline-start: calc(-1 * var(--space-3)); }
        .d4-panel[data-scope="all"] .d4-notes { display: none; }
      }
      @media (max-width: 760px) {
        .d4-panel { padding: 0; background: none; border: 0; }
        .d4-head { flex-wrap: wrap; }
        .d4-today { grid-template-columns: minmax(0, 1fr); grid-template-areas: "sum" "bar" "legend" "start"; }
        .d4-bar { margin-top: var(--gap-group); }
        .d4-legend { column-gap: var(--gap-group); margin-top: var(--gap-inline); }
        .d4-start { width: 100%; min-width: 0; margin-top: var(--gap-panel); }
        .d4-facts { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
        .d4-plan { grid-template-columns: minmax(0, 1fr) auto; }
        .d4-plan p { grid-column: 1 / -1; grid-row: 2; }
        .d4-notes li { grid-template-columns: minmax(0, 1fr) auto; }
        .d4-note-deck { display: none; }
      }`,
    render() {
      const items = rowsWithPath().map((d) => {
        const due = dueOf(d);
        return `<li><button type="button" class="d4-item${due ? "" : " is-idle"}" data-id="${d.id}" style="--depth:${d.depth}" title="${esc(d.name)}"><span>${esc(d.shortName)}</span><b>${due ? n(due) : ""}</b></button></li>`;
      }).join("");
      return `<div class="page d4-page">
        <nav class="d4-tree" aria-label="卡组">
          <button type="button" class="d4-item d4-all" data-id="all" aria-current="true"><span>全部卡组</span><b>${n(totals.due)}</b></button>
          <ul role="list">${items}</ul>
          ${deckActions}
        </nav>
        <section class="d4-panel" data-scope="all" aria-labelledby="d4-title">${overview4("all")}</section>
      </div>`;
    },
    mount(main) {
      const panel = main.querySelector(".d4-panel");
      main.querySelector(".d4-tree").addEventListener("click", (e) => {
        const item = e.target.closest(".d4-item");
        if (!item) return;
        main.querySelector(".d4-item[aria-current]")?.removeAttribute("aria-current");
        item.setAttribute("aria-current", "true");
        panel.dataset.scope = item.dataset.id === "all" ? "all" : "deck";
        panel.innerHTML = overview4(item.dataset.id);
        if (matchMedia("(max-width: 1100px)").matches) panel.scrollIntoView({ block: "start" });
      });
    },
  });

  /* V5 ---------------------------------------------------------------------------------------------------------- */
  versions.push({
    id: 5,
    name: "紧凑表格",
    idea: "照 Anki 的高密度表格：行高 40px，列为卡组、新卡、学习中、复习中、卡片总数（totalItems），零值留空，表头吸顶，父卡组可折叠；今日信息压成表格上方一行，'⋯'只在悬停或聚焦的行出现。给有几十个卡组的重度用户，一屏放得下更多行。",
    css: `${actionsCss}
      .d5-page { display: grid; gap: var(--gap-field); }
      .d5-strip { display: flex; align-items: center; flex-wrap: wrap; gap: var(--gap-field) var(--gap-panel); }
      .d5-sum { flex: 1; min-width: 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--gap-label) var(--gap-group); color: var(--c-muted); font-size: var(--ui); }
      .d5-sum h1 { font-size: var(--section); font-weight: 620; color: var(--c-ink); }
      .d5-sum b { margin-inline-start: var(--gap-label); color: var(--c-ink); font-weight: 600; }
      .d5-sum [data-queue]::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; vertical-align: middle; margin-inline-end: var(--space-2); translate: 0 calc(var(--space-1) / -2); background: var(--q-mark); }
      .d5-start { gap: var(--gap-field); }
      .d5-meta { display: flex; align-items: center; flex-wrap: wrap; gap: var(--gap-label) var(--gap-field); min-height: var(--space-8); color: var(--c-muted); font-size: var(--meta); }
      .d5-meta .dx-actions { margin-inline-start: auto; }
      .d5-table { border-top: 1px solid var(--c-line-strong); border-bottom: 1px solid var(--c-line); font-size: var(--ui); }
      .d5-row {
        position: relative; display: grid; grid-template-columns: minmax(0, 1fr) repeat(3, var(--space-16)) calc(var(--space-16) + var(--space-4)) var(--space-8);
        align-items: center; column-gap: var(--gap-group); min-height: var(--space-10);
      }
      .d5-row[hidden] { display: none; }
      .d5-row + .d5-row { border-top: 1px solid var(--c-line); }
      .d5-header { position: sticky; top: 0; z-index: 2; min-height: var(--space-9); background: var(--c-bg); color: var(--c-muted); font-size: var(--meta); }
      .d5-header .d5-num[data-queue]::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; vertical-align: middle; margin-inline-end: var(--space-2); translate: 0 calc(var(--space-1) / -2); background: var(--q-mark); }
      .d5-name { display: flex; align-items: center; min-width: 0; padding-inline-start: calc(var(--depth, 0) * var(--tree-indent)); }
      .d5-twisty, .d5-twisty[aria-expanded="true"], .d5-twisty-space { flex: none; width: var(--space-6); height: var(--space-6); background: none; color: var(--c-faint); }
      .d5-twisty { position: relative; z-index: 1; }
      .d5-link { min-width: 0; font-weight: 500; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .d5-link::after { content: ""; position: absolute; inset: 0; }
      .d5-idle .d5-link { color: var(--c-muted); font-weight: 400; }
      .d5-num { text-align: end; }
      .d5-total { color: var(--c-faint); }
      .d5-act { display: flex; justify-content: flex-end; }
      .d5-more { position: relative; z-index: 1; }
      @media (hover: hover) {
        .d5-row:not(.d5-header):hover { background: var(--hover); }
        .d5-twisty:hover { background: var(--hover); color: var(--c-ink); }
      }
      @media (hover: hover) and (min-width: 761px) {
        .d5-more { opacity: 0; transition: opacity var(--fast); }
        .d5-row:is(:hover, :focus-within) .d5-more { opacity: 1; }
      }
      @media (max-width: 760px) {
        .d5-strip { gap: var(--gap-field); }
        .d5-start { width: 100%; min-height: var(--touch-min); }
        .d5-meta .dx-actions { margin-inline-start: calc(-1 * var(--space-3)); flex-basis: 100%; }
        .d5-row { grid-template-columns: minmax(0, 1fr) repeat(3, var(--space-10)) var(--touch-min); column-gap: var(--gap-inline); min-height: var(--touch-min); }
        .d5-header .d5-num[data-queue]::before, .d5-total { display: none; }
        .d5-link { white-space: normal; overflow-wrap: anywhere; padding-block: var(--space-2); }
        .d5-twisty, .d5-twisty[aria-expanded="true"] { width: var(--touch-min); height: var(--touch-min); margin-inline: calc(-1 * var(--space-3)) calc(-1 * var(--space-2)); }
        .d5-more { width: var(--touch-min); height: var(--touch-min); }
      }`,
    render() {
      const cell = (v) => (v ? n(v) : "");
      const rows = rowsWithPath().map((d) => `<div class="d5-row${dueOf(d) ? "" : " d5-idle"}" role="row" data-ancestors="${d.ancestors.join(" ")}" style="--depth:${d.depth}">
          <span role="cell" class="d5-name">${twisty(d, "d5-twisty")}<a class="d5-link" ${noop} title="${esc(d.name)}">${esc(d.shortName)}</a></span>
          ${queues.map(([q]) => `<span role="cell" class="d5-num">${cell(d.counts[q])}</span>`).join("")}
          <span role="cell" class="d5-num d5-total">${n(d.totalItems)}</span>
          <span role="cell" class="d5-act">${more(d, "d5-more")}</span>
        </div>`).join("");
      return `<div class="page d5-page">
        <section class="d5-strip" aria-labelledby="d5-title">
          <div class="d5-sum"><h1 id="d5-title">今天 ${n(totals.due)} 张</h1><span>约 ${n(mins)} 分钟</span>${queues.map(([q, label]) => `<span data-queue="${q}">${label}<b>${n(totals[q])}</b></span>`).join("")}</div>
          ${start("d5-start")}
        </section>
        <p class="d5-meta"><span>今天已作答 ${n(answered)} 次，用时 ${n(spentMin)} 分钟。</span>${limited ? `<span>${n(limited)} 张到期卡超出今日上限。</span>${addMore()}` : ""}${deckActions}</p>
        <div class="d5-table" role="table" aria-label="卡组">
          <div class="d5-row d5-header" role="row">
            <span role="columnheader" class="d5-name"><span class="d5-twisty-space" aria-hidden="true"></span>卡组</span>
            ${queues.map(([q, label]) => `<span role="columnheader" class="d5-num" data-queue="${q}">${label}</span>`).join("")}
            <span role="columnheader" class="d5-num d5-total">卡片总数</span>
            <span role="columnheader"><span class="sr-only">操作</span></span>
          </div>
          ${rows}
        </div>
      </div>`;
    },
    mount: bindTwisties,
  });

  /* V6 ---------------------------------------------------------------------------------------------------------- */
  versions.push({
    id: 6,
    name: "卡组磁贴",
    idea: "根卡组做成磁贴，宽屏三列、手机一列：卡组名、今天待学的大数字和预计用时、按三类分段的细条和明细、子卡组名（可点，带各自待学数）；顶部今日面板只剩一行总数和开始学习。超出上限的提示放进对应磁贴。磁贴只有文字，不加图标和插画。",
    css: `${actionsCss}
      .d6-page { display: grid; gap: var(--gap-section); }
      .d6-today { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--gap-field) var(--gap-panel); padding: var(--space-4) var(--space-4) var(--space-4) var(--space-6); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg); }
      .d6-line { min-width: 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--gap-label) var(--gap-group); color: var(--c-muted); font-size: var(--ui); }
      .d6-line h1 { color: var(--c-ink); font-size: var(--section); font-weight: 620; }
      .d6-start { min-width: 200px; height: var(--touch-min); font-size: var(--text); gap: var(--gap-group); }
      .d6-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--gap-field); margin-bottom: var(--gap-group); }
      .d6-head h2 { font-size: var(--section); font-weight: 620; }
      .d6-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--gap-group); }
      .d6-tile {
        position: relative; min-width: 0; display: flex; flex-direction: column; gap: var(--gap-inline);
        padding: var(--space-5); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg);
        transition: border-color var(--fast);
      }
      .d6-tile-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--gap-inline); min-height: var(--space-8); }
      .d6-tile h3 { min-width: 0; padding-top: var(--space-1); font-size: var(--text); font-weight: 600; overflow-wrap: anywhere; }
      .d6-link { text-decoration: none; }
      .d6-link::after { content: ""; position: absolute; inset: 0; border-radius: inherit; }
      .d6-more { position: relative; z-index: 1; flex: none; margin: 0 calc(-1 * var(--space-2)) 0 0; }
      .d6-due { display: flex; align-items: baseline; flex-wrap: wrap; column-gap: var(--gap-inline); margin-top: var(--gap-inline); }
      .d6-due strong { font-size: var(--queue-size); font-weight: 600; line-height: 1; letter-spacing: -.03em; }
      .d6-due span { color: var(--c-muted); font-size: var(--ui); }
      .d6-none { margin-top: var(--gap-inline); color: var(--c-faint); font-size: var(--section); }
      .d6-bar { display: flex; gap: calc(var(--space-1) / 2); height: 6px; margin-top: var(--gap-field); border-radius: var(--r-sm); overflow: hidden; }
      .d6-bar i { flex-basis: 0; min-width: var(--space-1); background: var(--q-mark); }
      .d6-split { display: flex; flex-wrap: wrap; gap: var(--gap-label) var(--gap-field); color: var(--c-muted); font-size: var(--meta); }
      .d6-split [data-queue]::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; vertical-align: middle; margin-inline-end: var(--space-1); translate: 0 calc(var(--space-1) / -2); background: var(--q-mark); }
      .d6-limit { position: relative; z-index: 1; display: flex; align-items: center; flex-wrap: wrap; gap: var(--gap-inline) var(--gap-field); margin-top: auto; padding-top: var(--gap-field); border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: var(--meta); }
      .d6-kids { margin-top: auto; padding-top: var(--gap-field); border-top: 1px solid var(--c-line); display: flex; flex-wrap: wrap; gap: var(--gap-label) var(--gap-group); font-size: var(--meta); }
      .d6-kid { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: var(--gap-label); min-height: var(--space-6); color: var(--c-muted); text-decoration: none; }
      .d6-kid b { color: var(--c-ink); font-weight: 600; }
      .d6-kid.is-idle { color: var(--c-faint); }
      @media (hover: hover) {
        .d6-tile:hover { border-color: var(--c-line-strong); }
        .d6-kid:hover { color: var(--c-ink); text-decoration: underline; }
      }
      @media (hover: hover) and (min-width: 761px) {
        .d6-more { opacity: 0; transition: opacity var(--fast); }
        .d6-tile:is(:hover, :focus-within) .d6-more { opacity: 1; }
      }
      @media (max-width: 1100px) { .d6-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      @media (max-width: 760px) {
        .d6-today { padding: 0; background: none; border: 0; }
        .d6-start { width: 100%; min-width: 0; }
        .d6-grid { grid-template-columns: minmax(0, 1fr); gap: var(--gap-field); }
        .d6-tile { padding: var(--space-4); }
        .d6-more { width: var(--touch-min); height: var(--touch-min); margin: calc(-1 * var(--space-2)) calc(-1 * var(--space-3)) 0 0; }
        .d6-kid { min-height: var(--touch-min); }
        .d6-kids { padding-top: 0; column-gap: var(--gap-panel); }
      }`,
    render() {
      const tiles = tree.map((d) => {
        const due = dueOf(d);
        const kids = d.children.map((k) => `<a class="d6-kid${dueOf(k) ? "" : " is-idle"}" ${noop} title="${esc(k.name)}">${esc(k.shortName)}${dueOf(k) ? `<b>${n(dueOf(k))}</b>` : ""}</a>`).join("");
        return `<article class="d6-tile" aria-labelledby="d6-t${d.id}">
          <header class="d6-tile-head"><h3 id="d6-t${d.id}"><a class="d6-link" ${noop}>${esc(d.shortName)}</a></h3>${more(d, "d6-more")}</header>
          ${due ? `<p class="d6-due"><strong>${n(due)}</strong><span>张 · 约 ${n(estimateMin(d.counts))} 分钟</span></p>
            <div class="d6-bar" aria-hidden="true">${segs(d.counts)}</div>
            <p class="d6-split">${queues.filter(([q]) => d.counts[q]).map(([q, label]) => `<span data-queue="${q}">${label} ${n(d.counts[q])}</span>`).join("")}</p>`
            : `<p class="d6-none">今天没有</p>`}
          ${d.limitedReviews ? `<p class="d6-limit"><span>另有 ${n(d.limitedReviews)} 张到期卡超出今日上限。</span>${addMore(d.limitedReviews)}</p>` : ""}
          ${kids ? `<nav class="d6-kids" aria-label="${esc(d.shortName)} 的子卡组">${kids}</nav>` : ""}
        </article>`;
      }).join("");
      return `<div class="page d6-page">
        <section class="d6-today" aria-labelledby="d6-title">
          <div class="d6-line"><h1 id="d6-title">今天 ${n(totals.due)} 张，约 ${n(mins)} 分钟</h1><span>${esc(todayLabel)} · 已作答 ${n(answered)} 次，用时 ${n(spentMin)} 分钟</span></div>
          ${start("d6-start")}
        </section>
        <section aria-labelledby="d6-decks">
          <header class="d6-head"><h2 id="d6-decks">卡组</h2>${deckActions}</header>
          <div class="d6-grid">${tiles}</div>
        </section>
      </div>`;
    },
  });

  /* V7 ---------------------------------------------------------------------------------------------------------- */
  /** Expected answers for the cards still due: the same weights as estimateMin (new 3, learning 1.5, review 1). */
  const leftAnswers = Math.round(totals.review + totals.learning * 1.5 + totals.new * 3);
  const donePct = Math.round((answered / (answered + leftAnswers)) * 100);
  versions.push({
    id: 7,
    name: "今日进度",
    idea: `把今天写成进度：已作答 ${n(answered)} 次、还剩 ${n(totals.due)} 张，进度条只用墨色和浅灰。比例按作答次数算，剩下的张数按新卡 3 次、学习中 1.5 次、复习中 1 次折成约 ${n(leftAnswers)} 次，所以已完成约 ${donePct}%；下面一行预告学完后明天有多少到期（stats.upcoming[1]）。卡组表沿用现状结构，零值留空，折叠按钮挂在左边距里、没有底色。`,
    css: `${actionsCss}
      .d7-page { display: grid; gap: var(--gap-section); }
      .d7-today {
        display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; column-gap: var(--gap-panel);
        grid-template-areas: "head head" "sum start" "bar bar" "scale scale" "after after" "limit limit";
        padding: var(--space-7) var(--space-8); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg);
      }
      .d7-head { grid-area: head; display: flex; align-items: baseline; gap: var(--gap-field); margin-bottom: var(--gap-panel); }
      .d7-head h1 { font-size: var(--section); font-weight: 620; }
      .d7-head span { color: var(--c-faint); font-size: var(--ui); }
      .d7-sum { grid-area: sum; display: flex; align-items: baseline; flex-wrap: wrap; column-gap: var(--gap-inline); min-width: 0; }
      .d7-sum strong { font-size: var(--queue-size); font-weight: 600; line-height: 1; letter-spacing: -.03em; }
      .d7-sum span { color: var(--c-muted); }
      .d7-start { grid-area: start; min-width: 216px; height: var(--touch-min); min-height: var(--space-12); font-size: var(--text); gap: var(--gap-group); }
      .d7-bar { grid-area: bar; height: var(--space-2); margin-top: var(--gap-panel); border-radius: var(--r-sm); background: color-mix(in srgb, var(--c-ink) 10%, var(--c-surface)); overflow: hidden; }
      .d7-bar i { display: block; height: 100%; background: var(--c-ink); }
      .d7-scale { grid-area: scale; display: flex; justify-content: space-between; flex-wrap: wrap; gap: var(--gap-label) var(--gap-group); margin-top: var(--gap-field); color: var(--c-muted); font-size: var(--ui); }
      .d7-scale b { color: var(--c-ink); font-weight: 600; }
      .d7-after { grid-area: after; margin-top: var(--gap-label); color: var(--c-faint); font-size: var(--meta); }
      .d7-limit { grid-area: limit; display: flex; align-items: center; justify-content: space-between; gap: var(--gap-field); margin-top: var(--gap-panel); padding-top: var(--gap-field); border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: var(--ui); }
      .d7-table { border-bottom: 1px solid var(--c-line); }
      .d7-row {
        position: relative; display: grid; grid-template-columns: minmax(0, 1fr) repeat(3, calc(var(--space-16) + var(--space-6))) var(--space-10);
        align-items: center; column-gap: var(--gap-group); min-height: var(--space-14);
      }
      .d7-row + .d7-row { border-top: 1px solid var(--c-line); }
      .d7-row[hidden] { display: none; }
      .d7-header { min-height: var(--space-10); color: var(--c-muted); font-size: var(--meta); }
      .d7-header h2 { color: var(--c-ink); font-size: var(--section); font-weight: 620; }
      .d7-header [data-queue]::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; vertical-align: middle; margin-inline-end: var(--space-2); translate: 0 calc(var(--space-1) / -2); background: var(--q-mark); }
      .d7-name { display: flex; align-items: center; min-width: 0; padding-inline-start: calc(var(--depth, 0) * var(--tree-indent)); }
      .d7-label { min-width: 0; display: grid; }
      .d7-link { min-width: 0; font-weight: 500; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .d7-link::after { content: ""; position: absolute; inset: 0; }
      .d7-idle .d7-link { color: var(--c-muted); }
      .d7-queues { display: none; }
      .d7-twisty, .d7-twisty[aria-expanded="true"] {
        position: absolute; z-index: 1; inset-inline-start: calc(var(--depth, 0) * var(--tree-indent) - var(--space-7));
        background: none; color: var(--c-faint);
      }
      .d7-twisty-space { display: none; }
      .d7-num { text-align: end; }
      .d7-act { display: flex; justify-content: flex-end; }
      .d7-more { position: relative; z-index: 1; }
      .d7-foot { margin-top: var(--gap-field); }
      .d7-foot .dx-actions { margin-inline-start: calc(-1 * var(--space-3)); }
      @media (hover: hover) {
        .d7-row:not(.d7-header):hover { background: var(--hover); }
        .d7-twisty:hover { background: var(--hover); color: var(--c-ink); }
      }
      @media (hover: hover) and (min-width: 761px) {
        .d7-more { opacity: 0; transition: opacity var(--fast); }
        .d7-row:is(:hover, :focus-within) .d7-more { opacity: 1; }
      }
      @media (max-width: 760px) {
        .d7-today { padding: 0; background: none; border: 0; grid-template-columns: minmax(0, 1fr); grid-template-areas: "head" "sum" "bar" "scale" "after" "start" "limit"; }
        .d7-head { justify-content: space-between; margin-bottom: var(--gap-group); }
        .d7-head span { font-size: var(--meta); }
        .d7-bar { margin-top: var(--gap-group); }
        .d7-scale { margin-top: var(--gap-inline); font-size: var(--meta); }
        .d7-start { width: 100%; min-width: 0; min-height: var(--touch-min); margin-top: var(--gap-panel); }
        .d7-limit { flex-wrap: wrap; margin-top: var(--gap-group); }
        .d7-row { grid-template-columns: minmax(0, 1fr) var(--touch-min); column-gap: var(--gap-inline); min-height: calc(var(--touch-min) + var(--gap-inline)); }
        .d7-num, .d7-header .d7-num { display: none; }
        .d7-link { white-space: normal; overflow-wrap: anywhere; }
        .d7-queues { display: block; color: var(--c-muted); font-size: var(--meta); }
        .d7-row { padding-block: var(--space-2); }
        .d7-twisty, .d7-twisty[aria-expanded="true"] { position: relative; inset-inline-start: auto; flex: none; width: var(--touch-min); height: var(--touch-min); margin-inline: calc(-1 * var(--space-3)) calc(-1 * var(--space-2)); }
        .d7-twisty-space { display: block; flex: none; width: var(--space-6); }
        .d7-more { width: var(--touch-min); height: var(--touch-min); }
      }`,
    render() {
      const cell = (v) => (v ? n(v) : "");
      const rows = rowsWithPath().map((d) => {
        const due = dueOf(d);
        return `<div class="d7-row${due ? "" : " d7-idle"}" role="row" data-ancestors="${d.ancestors.join(" ")}" style="--depth:${d.depth}">
          <span role="cell" class="d7-name">${twisty(d, "d7-twisty")}<span class="d7-label"><a class="d7-link" ${noop} title="${esc(d.name)}">${esc(d.shortName)}</a><span class="d7-queues">${due ? queueText(d.counts) : "今天没有"}</span></span></span>
          ${queues.map(([q]) => `<span role="cell" class="d7-num">${cell(d.counts[q])}</span>`).join("")}
          <span role="cell" class="d7-act">${more(d, "d7-more")}</span>
        </div>`;
      }).join("");
      return `<div class="page d7-page">
        <section class="d7-today" aria-labelledby="d7-title">
          <header class="d7-head"><h1 id="d7-title">今日进度</h1><span>${esc(todayLabel)}</span></header>
          <p class="d7-sum"><span>还剩</span><strong>${n(totals.due)}</strong><span>张 · 预计还需 ${n(mins)} 分钟</span></p>
          ${start("d7-start")}
          <div class="d7-bar" role="progressbar" aria-label="今天的进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${donePct}"><i style="width:${donePct}%"></i></div>
          <p class="d7-scale"><span><b>已作答 ${n(answered)} 次</b> · 用时 ${n(spentMin)} 分钟</span><span>已完成约 ${donePct}%</span></p>
          <p class="d7-after">学完后：明天 ${n(data.stats.upcoming[1])} 张到期。</p>
          ${limited ? `<div class="d7-limit"><span>${limitText}</span>${addMore()}</div>` : ""}
        </section>
        <section aria-label="卡组">
          <div class="d7-table" role="table" aria-label="卡组">
            <div class="d7-row d7-header" role="row">
              <span role="columnheader" class="d7-name"><span class="d7-twisty-space" aria-hidden="true"></span><h2>卡组</h2></span>
              ${queues.map(([q, label]) => `<span role="columnheader" class="d7-num" data-queue="${q}">${label}</span>`).join("")}
              <span role="columnheader"><span class="sr-only">操作</span></span>
            </div>
            ${rows}
          </div>
          <div class="d7-foot">${deckActions}</div>
        </section>
      </div>`;
    },
    mount: bindTwisties,
  });

  /* V8 ---------------------------------------------------------------------------------------------------------- */
  const week = data.stats.upcoming.slice(0, 7);
  const skipToday = data.stats.upcoming[0] + data.stats.upcoming[1];
  versions.push({
    id: 8,
    name: "一周负荷",
    idea: `今日面板右侧是今天起 7 天每天到期的复习（stats.upcoming，今天用茶褐色），并提示今天不学的后果：明天会有 ${n(skipToday)} 张，等于今天还到期的复习和学习中（upcoming[0] = ${n(data.stats.upcoming[0])}，含逾期和超出上限的）加上明天本来到期的（upcoming[1] = ${n(data.stats.upcoming[1])}），新卡不会累积所以不算。卡组表多一列"明天"（perDeck[id].upcoming[1]）。`,
    css: `${actionsCss}
      .d8-page { display: grid; gap: var(--gap-section); }
      .d8-today {
        display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-areas: "head week" "sum week" "legend week" "start week" "limit limit";
        column-gap: var(--space-10); padding: var(--space-7) var(--space-8); background: var(--c-surface); border: 1px solid var(--c-line); border-radius: var(--r-lg);
      }
      .d8-head { grid-area: head; display: flex; align-items: baseline; gap: var(--gap-field); margin-bottom: var(--gap-group); }
      .d8-head h1 { font-size: var(--section); font-weight: 620; }
      .d8-head span { color: var(--c-faint); font-size: var(--ui); }
      .d8-sum { grid-area: sum; display: flex; align-items: baseline; flex-wrap: wrap; column-gap: var(--gap-inline); }
      .d8-sum strong { font-size: var(--queue-size); font-weight: 600; line-height: 1; letter-spacing: -.03em; }
      .d8-sum span { color: var(--c-muted); }
      .d8-legend { grid-area: legend; display: flex; flex-wrap: wrap; gap: var(--gap-label) var(--gap-group); margin-top: var(--gap-field); color: var(--c-muted); font-size: var(--ui); }
      .d8-legend b { margin-inline-start: var(--gap-label); color: var(--c-ink); font-weight: 600; }
      .d8-legend [data-queue]::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-inline-end: var(--space-2); background: var(--q-mark); }
      .d8-done { flex-basis: 100%; color: var(--c-faint); font-size: var(--meta); }
      .d8-start { grid-area: start; justify-self: start; align-self: end; min-width: 216px; height: var(--touch-min); margin-top: var(--gap-panel); font-size: var(--text); gap: var(--gap-group); }
      .d8-week { grid-area: week; display: grid; align-content: start; gap: var(--gap-field); padding-inline-start: var(--space-10); border-inline-start: 1px solid var(--c-line); }
      .d8-week h2 { font-size: var(--ui); font-weight: 600; }
      .d8-week h2 span { margin-inline-start: var(--gap-inline); color: var(--c-faint); font-weight: 400; font-size: var(--meta); }
      .d8-cols { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); align-items: end; gap: var(--gap-inline); height: calc(var(--space-16) + var(--space-12)); list-style: none; margin: 0; padding: 0; }
      .d8-cols li { display: grid; grid-template-rows: auto 1fr; height: 100%; justify-items: center; align-items: end; gap: var(--space-1); min-width: 0; font-size: var(--meta); }
      .d8-cols b { font-weight: 600; }
      .d8-cols i { display: block; width: min(100%, var(--space-7)); height: calc(var(--h) * 100%); min-height: 2px; border-radius: var(--r-sm) var(--r-sm) 0 0; background: var(--forecast-bar); }
      .d8-cols .is-today i { background: var(--c-tea); }
      .d8-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--gap-inline); margin-top: calc(-1 * var(--space-2)); padding-top: var(--space-1); border-top: 1px solid var(--c-line-strong); color: var(--c-muted); font-size: var(--meta); text-align: center; }
      .d8-days .is-today { color: var(--c-ink); font-weight: 600; }
      .d8-skip { color: var(--c-muted); font-size: var(--ui); }
      .d8-skip b { color: var(--c-ink); font-weight: 600; }
      .d8-limit { grid-area: limit; display: flex; align-items: center; justify-content: space-between; gap: var(--gap-field); margin-top: var(--gap-panel); padding-top: var(--gap-field); border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: var(--ui); }
      .d8-table { border-bottom: 1px solid var(--c-line); }
      .d8-row {
        position: relative; display: grid; grid-template-columns: minmax(0, 1fr) repeat(3, calc(var(--space-16) + var(--space-4))) calc(var(--space-16) + var(--space-8)) var(--space-10);
        align-items: center; column-gap: var(--gap-group); min-height: var(--space-12);
      }
      .d8-row + .d8-row { border-top: 1px solid var(--c-line); }
      .d8-header { min-height: var(--space-10); color: var(--c-muted); font-size: var(--meta); }
      .d8-header h2 { color: var(--c-ink); font-size: var(--section); font-weight: 620; }
      .d8-header [data-queue]::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; vertical-align: middle; margin-inline-end: var(--space-2); translate: 0 calc(var(--space-1) / -2); background: var(--q-mark); }
      .d8-header .d8-next::before { content: ""; display: inline-block; width: 6px; height: 10px; vertical-align: middle; margin-inline-end: var(--space-2); translate: 0 calc(var(--space-1) / -2); background: var(--forecast-bar); }
      .d8-name { min-width: 0; padding-inline-start: calc(var(--depth, 0) * var(--tree-indent)); }
      .d8-link { display: block; font-weight: 500; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .d8-link::after { content: ""; position: absolute; inset: 0; }
      .d8-idle .d8-link { color: var(--c-muted); }
      .d8-num { text-align: end; }
      .d8-next { align-self: stretch; display: flex; align-items: center; justify-content: flex-end; padding-inline-start: var(--gap-group); border-inline-start: 1px solid var(--c-line); color: var(--c-muted); }
      .d8-today-col { display: none; }
      .d8-act { display: flex; justify-content: flex-end; }
      .d8-more { position: relative; z-index: 1; }
      .d8-foot { margin-top: var(--gap-field); }
      .d8-foot .dx-actions { margin-inline-start: calc(-1 * var(--space-3)); }
      @media (hover: hover) { .d8-row:not(.d8-header):hover { background: var(--hover); } }
      @media (hover: hover) and (min-width: 761px) {
        .d8-more { opacity: 0; transition: opacity var(--fast); }
        .d8-row:is(:hover, :focus-within) .d8-more { opacity: 1; }
      }
      @media (max-width: 1100px) {
        .d8-today { grid-template-columns: minmax(0, 1fr); grid-template-areas: "head" "sum" "legend" "start" "week" "limit"; }
        .d8-week { margin-top: var(--gap-panel); padding: var(--gap-group) 0 0; border-inline-start: 0; border-top: 1px solid var(--c-line); }
      }
      @media (max-width: 760px) {
        .d8-today { padding: 0; background: none; border: 0; }
        .d8-head { justify-content: space-between; }
        .d8-head span { font-size: var(--meta); }
        .d8-start { width: 100%; min-width: 0; }
        .d8-limit { flex-wrap: wrap; margin-top: var(--gap-group); }
        .d8-row { grid-template-columns: minmax(0, 1fr) var(--space-12) var(--space-12) var(--touch-min); column-gap: var(--gap-inline); min-height: calc(var(--touch-min) + var(--gap-inline)); }
        .d8-q { display: none; }
        .d8-today-col { display: block; }
        .d8-next { padding-inline-start: 0; border: 0; }
        .d8-link { white-space: normal; overflow-wrap: anywhere; }
        .d8-more { width: var(--touch-min); height: var(--touch-min); }
      }`,
    render() {
      const top = Math.max(...week);
      const cols = week.map((v, i) => `<li class="${i ? "" : "is-today"}" aria-label="${i === 0 ? "今天" : i === 1 ? "明天" : WG.dayLabel(i, { weekday: "short" })} ${n(v)} 张"><b>${n(v)}</b><i style="--h:${(v / top).toFixed(3)}"></i></li>`).join("");
      const days = week.map((_, i) => `<span class="${i ? "" : "is-today"}">${i === 0 ? "今天" : i === 1 ? "明天" : WG.dayLabel(i, { weekday: "short" })}</span>`).join("");
      const cell = (v) => (v ? n(v) : "");
      const rows = flatSorted().map((d) => {
        const due = dueOf(d);
        const next = data.perDeck[d.id]?.upcoming[1] ?? 0;
        return `<div class="d8-row${due ? "" : " d8-idle"}" role="row" style="--depth:${d.depth}">
          <span role="cell" class="d8-name"><a class="d8-link" ${noop} title="${esc(d.name)}">${esc(d.shortName)}</a></span>
          ${queues.map(([q]) => `<span role="cell" class="d8-num d8-q">${cell(d.counts[q])}</span>`).join("")}
          <span role="cell" class="d8-num d8-today-col">${cell(due)}</span>
          <span role="cell" class="d8-num d8-next">${cell(next)}</span>
          <span role="cell" class="d8-act">${more(d, "d8-more")}</span>
        </div>`;
      }).join("");
      return `<div class="page d8-page">
        <section class="d8-today" aria-labelledby="d8-title">
          <header class="d8-head"><h1 id="d8-title">今日学习</h1><span>${esc(todayLabel)}</span></header>
          <p class="d8-sum"><strong>${n(totals.due)}</strong><span>张待学习 · 约 ${n(mins)} 分钟</span></p>
          <p class="d8-legend">${queues.map(([q, label]) => `<span data-queue="${q}">${label}<b>${n(totals[q])}</b></span>`).join("")}<span class="d8-done">今天已作答 ${n(answered)} 次，用时 ${n(spentMin)} 分钟</span></p>
          ${start("d8-start")}
          <div class="d8-week">
            <h2>未来一周到期<span>只算复习和学习中</span></h2>
            <ol class="d8-cols" aria-label="每天到期的张数">${cols}</ol>
            <div class="d8-days" aria-hidden="true">${days}</div>
            <p class="d8-skip">今天不学，明天会有 <b>${n(skipToday)}</b> 张到期。</p>
          </div>
          ${limited ? `<div class="d8-limit"><span>${limitText}</span>${addMore()}</div>` : ""}
        </section>
        <section aria-label="卡组">
          <div class="d8-table" role="table" aria-label="卡组">
            <div class="d8-row d8-header" role="row">
              <span role="columnheader" class="d8-name"><h2>卡组</h2></span>
              ${queues.map(([q, label]) => `<span role="columnheader" class="d8-num d8-q" data-queue="${q}">${label}</span>`).join("")}
              <span role="columnheader" class="d8-num d8-today-col">今天</span>
              <span role="columnheader" class="d8-num d8-next">明天</span>
              <span role="columnheader"><span class="sr-only">操作</span></span>
            </div>
            ${rows}
          </div>
          <div class="d8-foot">${deckActions}</div>
        </section>
      </div>`;
    },
  });

  /* V9 ---------------------------------------------------------------------------------------------------------- */
  versions.push({
    id: 9,
    name: "键盘优先",
    idea: "顶部是'输入卡组名开始学习…'的过滤框，输入即按名称（含上级卡组名）过滤，Enter 学选中的那个；可见的前 9 个卡组行前标着数字键，按数字直接学它，空格学全部，↑↓ 选择、Enter 进入卡组页，/ 回到过滤框，Esc 清空；底部一行快捷键提示。触屏和窄屏隐藏键帽、序号和提示行，过滤框照常可用。",
    css: `${actionsCss}
      .d9-page { display: grid; gap: var(--gap-group); }
      .d9-today { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--gap-field) var(--gap-panel); }
      .d9-sum { min-width: 0; display: grid; gap: var(--gap-label); }
      .d9-sum h1 { font-size: var(--title); font-weight: 650; line-height: 1.32; letter-spacing: -.018em; }
      .d9-sum p { color: var(--c-muted); font-size: var(--ui); }
      .d9-start { min-width: 200px; height: var(--touch-min); font-size: var(--text); gap: var(--gap-group); }
      .d9-search { margin-top: var(--gap-field); }
      .d9-search .search-input { height: var(--touch-min); font-size: var(--text); }
      .d9-search .search-input::-webkit-search-cancel-button { appearance: none; }
      .d9-limit { display: flex; align-items: center; flex-wrap: wrap; gap: var(--gap-inline) var(--gap-field); color: var(--c-muted); font-size: var(--ui); }
      .d9-list-head { display: flex; align-items: baseline; gap: var(--gap-field); margin-top: var(--gap-field); }
      .d9-list-head h2 { font-size: var(--section); font-weight: 620; }
      .d9-list-head .d9-count { color: var(--c-faint); font-size: var(--meta); }
      .d9-list-head .dx-actions { margin-inline-start: auto; align-self: center; }
      .d9-rows { list-style: none; margin: calc(-1 * var(--space-2)) 0 0; padding: 0; border-bottom: 1px solid var(--c-line); }
      .d9-row {
        position: relative; display: grid; grid-template-columns: var(--space-6) minmax(0, 1fr) auto auto var(--space-8);
        align-items: center; column-gap: var(--gap-field); min-height: var(--space-12); padding-inline-start: var(--space-2); border-top: 1px solid var(--c-line);
      }
      .d9-row[hidden] { display: none; }
      .d9-key { justify-self: start; }
      .d9-row:not(.has-key) .d9-key { visibility: hidden; }
      .d9-name { min-width: 0; padding-inline-start: calc(var(--depth, 0) * var(--tree-indent)); font-weight: 500; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .d9-name::after { content: ""; position: absolute; inset: 0; }
      .d9-path { display: none; color: var(--c-faint); font-weight: 400; }
      .is-filtering .d9-name { padding-inline-start: 0; }
      .is-filtering .d9-path { display: inline; }
      .d9-due { color: var(--c-muted); font-size: var(--ui); text-align: end; }
      .d9-idle .d9-name { color: var(--c-muted); }
      .d9-idle .d9-due { color: var(--c-faint); }
      .d9-enter { display: inline-flex; align-items: center; gap: var(--gap-label); color: var(--c-faint); font-size: var(--meta); visibility: hidden; }
      .d9-more { position: relative; z-index: 1; justify-self: end; }
      .d9-row.is-sel { background: var(--hover); box-shadow: inset 2px 0 var(--c-accent); }
      .d9-row.is-sel .d9-name { color: var(--c-ink); }
      .d9-row.is-sel .d9-enter { visibility: visible; }
      .d9-empty { padding: var(--space-6) 0; color: var(--c-muted); font-size: var(--ui); }
      .d9-empty[hidden] { display: none; }
      .d9-status { min-height: var(--space-6); color: var(--c-accent); font-size: var(--ui); }
      .d9-keys { display: flex; flex-wrap: wrap; gap: var(--gap-inline) var(--gap-panel); padding-top: var(--gap-field); border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: var(--meta); }
      .d9-keys span { display: inline-flex; align-items: center; gap: var(--gap-label); }
      @media (hover: hover) { .d9-row:not(.is-sel):hover { background: var(--hover); } }
      @media (hover: hover) and (min-width: 761px) {
        .d9-more { opacity: 0; transition: opacity var(--fast); }
        .d9-row:is(:hover, :focus-within, .is-sel) .d9-more { opacity: 1; }
      }
      @media (pointer: coarse), (max-width: 760px) {
        .d9-key, .d9-enter, .d9-keys { display: none; }
        .d9-row { grid-template-columns: minmax(0, 1fr) auto var(--touch-min); padding-inline-start: 0; }
        .d9-row.is-sel { background: none; box-shadow: none; }
      }
      @media (max-width: 760px) {
        .d9-start { width: 100%; min-width: 0; }
        .d9-sum h1 { font-size: var(--section); }
        .d9-search { margin-top: 0; }
        .d9-row { column-gap: var(--gap-inline); min-height: calc(var(--touch-min) + var(--gap-inline)); }
        .d9-name { white-space: normal; overflow-wrap: anywhere; }
        .d9-more { width: var(--touch-min); height: var(--touch-min); }
        .d9-status:empty { display: none; }
      }`,
    render() {
      const rows = flatSorted().map((d, i) => {
        const due = dueOf(d);
        const path = d.name.split("::").slice(0, -1);
        return `<li class="d9-row${due ? "" : " d9-idle"}${i < 9 ? " has-key" : ""}${i === 0 ? " is-sel" : ""}" data-name="${esc(d.name.toLowerCase())}" data-label="${esc(d.name.split("::").join(" / "))}" style="--depth:${d.depth}">
          <kbd class="d9-key" aria-hidden="true">${i < 9 ? i + 1 : ""}</kbd>
          <a class="d9-name" ${noop} title="${esc(d.name)}">${path.length ? `<span class="d9-path">${esc(path.join(" / "))} / </span>` : ""}${esc(d.shortName)}</a>
          <span class="d9-due">${due ? `${n(due)} 张 · 约 ${n(estimateMin(d.counts))} 分钟` : "今天没有"}</span>
          <span class="d9-enter" aria-hidden="true"><kbd>Enter</kbd>进入</span>
          ${more(d, "d9-more")}
        </li>`;
      }).join("");
      const k = (s) => `<kbd>${s}</kbd>`;
      return `<div class="page d9-page">
        <section class="d9-today" aria-labelledby="d9-title">
          <div class="d9-sum"><h1 id="d9-title">今天 ${n(totals.due)} 张，约 ${n(mins)} 分钟</h1><p>${queueText(totals)} · 已作答 ${n(answered)} 次，用时 ${n(spentMin)} 分钟</p></div>
          ${start("d9-start")}
        </section>
        <label class="search d9-search">${icon("browse", 17)}<input class="search-input" type="search" placeholder="输入卡组名开始学习…" aria-label="输入卡组名开始学习" autocomplete="off" spellcheck="false"><kbd aria-hidden="true">/</kbd></label>
        ${limited ? `<p class="d9-limit"><span>${limitText}</span>${addMore()}</p>` : ""}
        <header class="d9-list-head"><h2>卡组</h2><span class="d9-count">${n(WG.flatDecks().length)} 个</span>${deckActions}</header>
        <ul class="d9-rows" role="list">${rows}</ul>
        <p class="d9-empty" hidden></p>
        <p class="d9-status" role="status" aria-live="polite"></p>
        <footer class="d9-keys" aria-label="快捷键">
          <span>${k("Space")}学全部</span><span>${k("1")}–${k("9")}学对应卡组</span><span>${k("↑")}${k("↓")}选择</span><span>${k("Enter")}进入卡组</span><span>${k("/")}过滤</span><span>${k("Esc")}清空</span>
        </footer>
      </div>`;
    },
    mount(main) {
      const input = main.querySelector(".d9-search input");
      const list = main.querySelector(".d9-rows");
      const rows = [...list.children];
      const empty = main.querySelector(".d9-empty");
      const status = main.querySelector(".d9-status");
      const count = main.querySelector(".d9-count");
      let sel = 0;
      const visible = () => rows.filter((r) => !r.hidden);
      const paint = (scroll = true) => {
        const vis = visible();
        sel = Math.max(0, Math.min(sel, vis.length - 1));
        rows.forEach((r) => r.classList.remove("is-sel"));
        vis.forEach((r, i) => {
          r.classList.toggle("has-key", i < 9);
          r.querySelector(".d9-key").textContent = i < 9 ? String(i + 1) : "";
        });
        vis[sel]?.classList.add("is-sel");
        if (scroll) vis[sel]?.scrollIntoView({ block: "nearest" });
        empty.hidden = vis.length > 0;
      };
      const filter = () => {
        const q = input.value.trim().toLowerCase();
        list.classList.toggle("is-filtering", Boolean(q));
        rows.forEach((r) => { r.hidden = Boolean(q) && !r.dataset.name.includes(q); });
        count.textContent = q ? `${n(visible().length)} / ${n(rows.length)} 个` : `${n(rows.length)} 个`;
        empty.textContent = `没有名称里含"${input.value.trim()}"的卡组。`;
        sel = 0;
        paint();
      };
      const say = (text) => { status.textContent = `${text}（原型里不跳转）`; };
      const study = (row) => say(row ? `开始学习「${row.dataset.label}」` : "开始学习全部卡组");
      const move = (step) => { sel += step; paint(); };
      input.addEventListener("input", filter);
      input.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(e.key === "ArrowDown" ? 1 : -1); }
        else if (e.key === "Enter") { e.preventDefault(); if (visible().length) study(visible()[sel]); }
        else if (e.key === "Escape") { e.preventDefault(); input.value = ""; filter(); input.blur(); }
      });
      list.addEventListener("click", (e) => {
        const row = e.target.closest(".d9-row");
        if (!row || e.target.closest(".d9-more")) return;
        sel = visible().indexOf(row);
        paint(false);
        say(`打开「${row.dataset.label}」的卡组页`);
      });
      main.querySelector(".d9-start").addEventListener("click", () => study(null));
      const onKey = (e) => {
        if (!main.isConnected) { removeEventListener("keydown", onKey); return; }
        if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
        const t = e.target;
        if (t instanceof HTMLElement && (t.matches("input, textarea, select") || t.isContentEditable)) return;
        const onControl = t instanceof HTMLElement && t.matches("button, a");
        if (e.key === " " && !onControl) { e.preventDefault(); study(null); }
        else if (/^[1-9]$/.test(e.key)) { const row = visible()[Number(e.key) - 1]; if (row) { sel = Number(e.key) - 1; paint(); study(row); } }
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(e.key === "ArrowDown" ? 1 : -1); }
        else if (e.key === "Enter" && !onControl) { const row = visible()[sel]; if (row) say(`打开「${row.dataset.label}」的卡组页`); }
        else if (e.key === "/") { e.preventDefault(); input.focus(); }
        else if (e.key === "Escape" && input.value) { input.value = ""; filter(); }
      };
      addEventListener("keydown", onKey);
      paint(false);
    },
  });

  /* V10 --------------------------------------------------------------------------------------------------------- */
  versions.push({
    id: 10,
    name: "一句话",
    idea: "首页只有一句话和一个按钮：今天有多少张、大约多久；已作答和超出上限各一句小字，加量是句子里的链接；卡组收在'按卡组学习'里，默认收起，展开后只有名称和待学数。不放比例条、三类明细和管理按钮，管理留给卡组页。",
    css: `${actionsCss}
      .d10-page { display: grid; gap: var(--gap-section); }
      .d10-hero { display: grid; justify-items: start; gap: var(--gap-group); padding-block: var(--space-16) var(--space-8); }
      .d10-date { color: var(--c-faint); font-size: var(--ui); }
      .d10-line { font-size: var(--title); font-weight: 600; line-height: 1.45; letter-spacing: -.018em; text-wrap: balance; }
      .d10-line b { font-weight: 650; }
      .d10-line span { display: inline-block; }
      .d10-start { min-width: 216px; height: var(--space-12); margin-top: var(--gap-field); font-size: var(--text); gap: var(--gap-group); }
      .d10-note { color: var(--c-muted); font-size: var(--ui); }
      .d10-more { color: var(--c-ink); font-weight: 500; text-decoration: underline; text-decoration-color: var(--c-line-strong); text-underline-offset: var(--space-1); }
      .d10-decks { display: grid; justify-items: start; gap: var(--gap-inline); padding-top: var(--gap-group); border-top: 1px solid var(--c-line); }
      .d10-toggle { margin-inline-start: calc(-1 * var(--space-4)); color: var(--c-ink); }
      .d10-toggle svg { transition: transform var(--fast); }
      .d10-toggle[aria-expanded="true"] svg { transform: rotate(180deg); }
      .d10-toggle span { color: var(--c-faint); font-weight: 400; }
      .d10-list { list-style: none; margin: 0; padding: 0; width: min(100%, 440px); }
      .d10-list[hidden] { display: none; }
      .d10-deck {
        display: flex; align-items: center; justify-content: space-between; gap: var(--gap-group); min-height: var(--space-10);
        padding-inline: calc(var(--space-3) + var(--depth, 0) * var(--tree-indent)) var(--space-3); margin-inline: calc(-1 * var(--space-3));
        border-radius: var(--r-md); text-decoration: none;
      }
      .d10-deck span { min-width: 0; overflow-wrap: anywhere; }
      .d10-deck b { flex: none; font-weight: 600; }
      .d10-deck.is-idle span { color: var(--c-muted); }
      .d10-foot { margin-top: calc(-1 * var(--gap-field)); }
      .d10-foot .dx-actions { margin-inline-start: calc(-1 * var(--space-3)); }
      @media (hover: hover) {
        .d10-deck:hover { background: var(--hover); }
        .d10-more:hover { text-decoration-color: currentColor; }
      }
      @media (max-width: 760px) {
        .d10-hero { padding-block: var(--space-8) var(--space-4); }
        .d10-start { width: 100%; min-width: 0; }
        .d10-deck { min-height: var(--touch-min); }
        .d10-toggle { min-height: var(--touch-min); }
      }`,
    render() {
      const list = flatSorted().map((d) => {
        const due = dueOf(d);
        return `<li><a class="d10-deck${due ? "" : " is-idle"}" ${noop} style="--depth:${d.depth}" title="${esc(d.name)}"><span>${esc(d.shortName)}</span><b>${due ? n(due) : ""}</b></a></li>`;
      }).join("");
      return `<div class="page d10-page">
        <section class="d10-hero" aria-labelledby="d10-title">
          <p class="d10-date">${esc(todayLabel)} · 已作答 ${n(answered)} 次，用时 ${n(spentMin)} 分钟</p>
          <h1 id="d10-title" class="d10-line"><span>今天有 <b>${n(totals.due)}</b> 张卡片要学，</span><span>大约 <b>${n(mins)}</b> 分钟。</span></h1>
          ${start("d10-start")}
          ${limited ? `<p class="d10-note">另有 ${n(limited)} 张到期卡超出今日上限，<a class="d10-more" ${noop}>今天加量 ${n(limited)} 张</a>。</p>` : ""}
        </section>
        <section class="d10-decks" aria-label="按卡组学习">
          <button type="button" class="btn btn-quiet d10-toggle" aria-expanded="false" aria-controls="d10-list">按卡组学习<span>${n(data.tree.length)} 个卡组</span>${icon("chevronDown", 16)}</button>
          <ul class="d10-list" id="d10-list" role="list" hidden>${list}</ul>
        </section>
        <footer class="d10-foot">${deckActions}</footer>
      </div>`;
    },
    mount(main) {
      const btn = main.querySelector(".d10-toggle");
      btn.addEventListener("click", () => {
        const open = btn.getAttribute("aria-expanded") !== "true";
        btn.setAttribute("aria-expanded", String(open));
        main.querySelector("#d10-list").hidden = !open;
      });
    },
  });

  /* V11 ---------------------------------------------------------------------------------------------------------
   * The current home page (same classes as Decks.tsx, same deck order) with one addition: a gray "已完成" segment at
   * the end of the queue bar and a matching item at the end of the legend. ?done=0|25|50|75|95|100 picks how far
   * through the day the demo is; the switcher at the bottom right changes it.
   * Day model: each deck starts the day with today's queues plus the cards already answered today (counted as reviews,
   * perDeck[id].today.reviews); at a fraction f every queue keeps round(start × (1 − f)) and the rest is done. */
  const STATES = [0, 25, 50, 75, 95, 100];
  /** The hub builder loads this file in Node, where there is no location. */
  const search = () => (typeof location === "undefined" ? "" : location.search);
  const doneParam = Number(new URLSearchParams(search()).get("done"));
  const doneFrac = (STATES.includes(doneParam) ? doneParam : 25) / 100;
  const startOf = (d) => ({ new: d.counts.new, learning: d.counts.learning, review: d.counts.review + (data.perDeck[d.id]?.today.reviews ?? 0) });
  const atState = (d) => {
    const st = startOf(d);
    return Object.fromEntries(queues.map(([q]) => [q, Math.round(st[q] * (1 - doneFrac))]));
  };
  const dayRoots = data.tree.map((d) => ({ start: startOf(d), now: atState(d) }));
  const dayTotal = dayRoots.reduce((sum, r) => sum + r.start.new + r.start.learning + r.start.review, 0);
  const left = Object.fromEntries(queues.map(([q]) => [q, dayRoots.reduce((sum, r) => sum + r.now[q], 0)]));
  const leftDue = left.new + left.learning + left.review;
  const doneCards = dayTotal - leftDue;
  const zero = `<span class="zero" aria-hidden="true">—</span><span class="sr-only">0</span>`;
  const stateBar = () => {
    if (new URLSearchParams(search()).has("clean")) return "";
    const links = STATES.map((k) => {
      const q = new URLSearchParams(search());
      q.set("done", String(k));
      return `<a class="xp-num v11-state" href="?${q}#11" ${k / 100 === doneFrac ? 'aria-current="true"' : ""}>${k}%</a>`;
    }).join("");
    return `<aside class="xp-switcher v11-states" aria-label="演示进度"><div class="xp-row"><strong class="xp-page">演示：今天完成了多少</strong></div><nav class="xp-nums">${links}</nav></aside>`;
  };
  versions.push({
    id: 11,
    name: "现状加已完成",
    idea: "只在现状上加一样东西：色条最后一段灰色表示今天已完成的卡，图例最后加“已完成 N”。还没开始（0%）和全部学完（100%）时不显示，和现状一样。右下角可以切换今天完成了 0%–100% 的几个中间状态。",
    css: `
      .v11 .deck-row[hidden] { display: none; }
      .v11 { --done: color-mix(in srgb, var(--c-ink) 30%, var(--c-surface)); }
      .v11 .queue-bar .v11-done { background: var(--done); }
      .v11 .queue-totals > .v11-done-item::before { background: var(--done); }
      .v11-states { left: auto; right: var(--space-4); width: auto; }
      .v11-state { min-width: 44px; }
      @media (max-width: 760px) { .v11-states { left: var(--space-2); right: var(--space-2); bottom: calc(var(--bottom-nav-height) + 120px); } }`,
    render() {
      const bar = `<div class="queue-bar" aria-hidden="true">${queues.filter(([q]) => left[q]).map(([q]) => `<i data-queue="${q}" style="flex-grow:${left[q]}"></i>`).join("")}${doneCards ? `<i class="v11-done" style="flex-grow:${doneCards}"></i>` : ""}</div>`;
      const legend = `<dl class="queue-totals">
          ${leftDue ? queues.map(([q, label]) => `<div data-queue="${q}"${left[q] ? "" : " data-zero"}><dt>${label}</dt><dd><strong>${n(left[q])}</strong></dd></div>`).join("") : ""}
          ${doneCards ? `<div class="v11-done-item"><dt>已完成</dt><dd><strong>${n(doneCards)}</strong></dd></div>` : ""}
        </dl>`;
      const queue = leftDue
        ? `<p class="queue-sum"><strong>${n(leftDue)}</strong><span>张待学习</span></p>
           <button type="button" class="btn btn-primary" aria-keyshortcuts="Space">开始学习<kbd aria-hidden="true">Space</kbd></button>
           ${bar}${legend}`
        : `<div class="queue-clear"><span class="queue-clear-mark" aria-hidden="true">${icon("check", 20)}</span><div><p class="queue-clear-title">${limited ? "今日计划已完成" : "今天的卡片都学完了"}</p><p class="queue-clear-next">明天预计到期 ${n(data.stats.upcoming[1])} 张</p></div></div>`;
      const rows = rowsWithPath(data.tree).map((d) => {
        const c = atState(d);
        const due = c.new + c.learning + c.review;
        return `<div class="deck-row ${due ? "" : "deck-idle"}" role="row" data-ancestors="${d.ancestors.join(" ")}">
          <span role="cell" class="deck-name-col" style="padding-inline-start:min(${d.depth} * var(--tree-indent), 25%)">
            ${twisty(d, "twisty")}<a class="deck-link" ${noop} title="${esc(d.name)}">${esc(d.shortName)}</a>
          </span>
          ${queues.map(([q]) => `<span role="cell" class="num">${c[q] ? n(c[q]) : zero}</span>`).join("")}
          <span role="cell" class="deck-actions-col"><div class="menu"><button type="button" class="icon-btn menu-trigger" aria-label="${esc(d.shortName)} 的操作">${icon("more")}</button></div></span>
        </div>`;
      }).join("");
      return `<div class="page page-home v11">
        <section class="study-overview" aria-labelledby="v11-title">
          <div class="study-queue">
            <header class="day-head"><h1 id="v11-title">今日学习</h1><span>${esc(todayLabel)}</span></header>
            ${queue}
          </div>
          ${limited ? `<div class="study-foot"><p class="plan-status">还有 ${n(limited)} 张到期卡超出今日上限。</p></div>` : ""}
        </section>
        <section class="deck-section">
          <div class="deck-table" role="table" aria-label="卡组">
            <div class="deck-row deck-header" role="row">
              <div role="columnheader" class="deck-name-col"><h2>卡组</h2></div>
              ${queues.map(([q, label]) => `<span role="columnheader" class="num" data-queue="${q}">${label}</span>`).join("")}
              <span role="columnheader" class="deck-actions-col"><span class="sr-only">更多</span></span>
            </div>
            ${rows}
          </div>
        </section>
      </div>${stateBar()}`;
    },
    mount: bindTwisties,
  });

  WG.page({ key: "decks", title: "卡组", versions });
})();

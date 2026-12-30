/*
 * Prototype frame for the design exploration of the three main pages (卡组、笔记、统计).
 *
 * Each page file calls WG.page({ key, title, versions }) once. A version is
 *   { id: 1, name: "短名", idea: "一句话说明它和别的版本哪里不同", css: "…", render(d) { return "<div class='page'>…</div>"; }, mount?(main, d) {} }
 * render() returns the inner HTML of <main id="main">; css is injected only while that version is shown.
 * Version 0 is always the current product, shown as a screenshot from the audit run.
 *
 * URL: decks.html#3 shows version 3. ?theme=dark switches to the dark palette. ?clean hides the switcher.
 * Keys: [ and ] for previous/next, \ toggles the switcher, . toggles light/dark.
 */
(function () {
  const PATHS = {
    notes: "M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h3",
    filter: "M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",
    arrowRight: "M4 12h16m-6-6 6 6-6 6",
    decks: "M4 7.5 12 4l8 3.5-8 3.5-8-3.5Z M4 12l8 3.5 8-3.5 M4 16.5 12 20l8-3.5",
    browse: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z M15.5 15.5 20 20",
    stats: "M5 20V11 M10 20V5 M15 20v-7 M20 20V8",
    settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5-2-3.4-2.3.9a7.5 7.5 0 0 0-2.6-1.5L14 2.6h-4l-.5 2.4a7.5 7.5 0 0 0-2.6 1.5l-2.3-.9-2 3.4 2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5 2 3.4 2.3-.9a7.5 7.5 0 0 0 2.6 1.5l.5 2.4h4l.5-2.4a7.5 7.5 0 0 0 2.6-1.5l2.3.9 2-3.4-2-1.5Z",
    import: "M12 4v11 M7.5 10.5 12 15l4.5-4.5 M4 15v4h16v-4",
    export: "M12 15V4 M7.5 8.5 12 4l4.5 4.5 M4 15v4h16v-4",
    chevronRight: "M9.5 6l6 6-6 6",
    chevronDown: "M6 9.5l6 6 6-6",
    chevronLeft: "M14.5 6l-6 6 6 6",
    plus: "M12 5v14 M5 12h14",
    minus: "M5 12h14",
    more: "M5 12h.25 M12 12h.25 M19 12h.25",
    refresh: "M20 4.5v5h-5 M19.6 9a8 8 0 1 0 .1 5.6",
    undo: "M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
    flag: "M5 21V4 M5 4h11l-2 4 2 4H5",
    edit: "M4 20h4L19 9l-4-4L4 16v4Z M13.5 6.5l4 4",
    pause: "M9 5v14 M15 5v14",
    info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 11v5 M12 8h.01",
    close: "M6 6l12 12 M18 6 6 18",
    check: "M5 12.5l4.5 4.5L19 7.5",
    play: "M7 4.5v15l12-7.5-12-7.5Z",
    keyboard: "M3 6.5h18v11H3z M7 10h.01 M11 10h.01 M15 10h.01 M7 14h10",
    arrowLeft: "M19 12H5 M11 6l-6 6 6 6",
    trash: "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13",
    eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
    move: "M4 12h16 M16 8l4 4-4 4",
    warning: "M12 4 2.5 20h19L12 4Z M12 10v4.5 M12 17.5h.01",
    pin: "M9 4h6 M10 4l-1 6-2.5 2.5V14h11v-1.5L15 10l-1-6 M12 14v6.5",
    card: "M4 5h16a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 20 19H4a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 4 5Z M7 10h10 M7 14h6",
    bury: "M12 7v5l3 2 M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z",
    chat: "M9 19H6l-3 2V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H9 M7.5 9h9 M7.5 13H14",
  };
  const SEAL = "M 6.22 50 L 38.84 50 L 71.32 171.23 A 4.75 4.75 0 0 0 80.5 171.23 L 102.1 90.62 A 36.25 36.25 0 0 1 172.13 90.62 L 184.61 137.23 A 4.75 4.75 0 0 0 193.79 137.23 L 217.16 50 L 249.78 50 L 224.22 145.38 A 36.25 36.25 0 0 1 154.19 145.38 L 141.7 98.77 A 4.75 4.75 0 0 0 132.52 98.77 L 110.92 179.38 A 36.25 36.25 0 0 1 40.89 179.38 Z";
  /* Copied from apps/web/src/lib/theme.ts (dark), which the app applies at runtime. */
  const DARK = {
    bg: "#18191c", surface: "#1f2024", sunken: "#25272c", raised: "#23252a", ink: "#e4e2dc", muted: "#a3a19a", faint: "#a19f98",
    line: "#2b2d33", "line-strong": "#3b3e46", accent: "#f18a6a", "accent-ink": "#18191c", "accent-soft": "rgba(212, 101, 69, 0.14)",
    again: "#ed837c", hard: "#c99647", good: "#70bd99", easy: "#89b5eb", newc: "#89b5eb", learn: "#ed837c", review: "#70bd99",
    focus: "#f18a6a", shadow: "0 0 0 1px #2b2d33, 0 16px 40px rgba(0, 0, 0, 0.45)", scrim: "rgba(0, 0, 0, 0.56)",
  };
  const PAGES = [
    { key: "decks", label: "卡组", icon: "decks", href: "decks.html" },
    { key: "notes", label: "笔记", icon: "notes", href: "notes.html" },
    { key: "stats", label: "统计", icon: "stats", href: "stats.html" },
  ];

  const data = window.WG_DATA;
  const nf = new Intl.NumberFormat("zh-CN");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const icon = (name, size = 18, extra = "") =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name === "more" ? 3.4 : 1.7}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" ${extra}><path d="${PATHS[name] ?? ""}"/></svg>`;
  const seal = (size = 22) => `<span class="seal" aria-hidden="true"><svg viewBox="0 0 256 256" width="${size}" height="${size}" fill="none"><path fill="currentColor" d="${SEAL}"/></svg></span>`;
  const dueOf = (d) => d.counts.new + d.counts.learning + d.counts.review;
  const flat = (nodes, depth = 0, out = []) => {
    for (const d of nodes) {
      out.push({ ...d, depth });
      flat(d.children, depth + 1, out);
    }
    return out;
  };
  const todayMs = data.stats.history.at(-1).dayStartMs;
  const todayLabel = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", weekday: "short" })
    .formatToParts(todayMs).map((p) => (p.type === "weekday" ? ` ${p.value}` : p.value)).join("");
  const totals = data.tree.reduce((s, d) => ({ new: s.new + d.counts.new, learning: s.learning + d.counts.learning, review: s.review + d.counts.review }), { new: 0, learning: 0, review: 0 });
  totals.due = totals.new + totals.learning + totals.review;
  const answers = data.stats.today.byRating.reduce((a, b) => a + b, 0);
  /** Average seconds per answer today, for time estimates. */
  const secPerCard = answers ? data.stats.today.timeMs / 1000 / answers : 9;

  window.WG = {
    data, esc, icon, seal, dueOf, totals, todayMs, todayLabel, secPerCard,
    n: (v) => nf.format(v),
    pct: (rate, digits = 1) => (rate === null || rate === undefined ? "—" : `${(rate * 100).toFixed(digits)}%`),
    minutes: (cards) => Math.max(1, Math.round((cards * secPerCard) / 60)),
    flatDecks: () => flat(data.tree),
    deckById: (id) => flat(data.tree).find((d) => d.id === id) ?? null,
    deckName: (id) => flat(data.tree).find((d) => d.id === id)?.name ?? "",
    /** Short date like 12/30 for an offset of days from today. */
    dayLabel: (offset, opts = { month: "numeric", day: "numeric" }) => new Intl.DateTimeFormat("zh-CN", opts).format(todayMs + offset * 86400000),
    page,
  };

  function topbar(active, version) {
    const nav = PAGES.map((p) =>
      `<a class="nav-link" href="${p.href}#${version}${location.search}" ${p.key === active ? 'aria-current="page"' : ""}>${icon(p.icon, 19)}${p.label}</a>`).join("");
    return `<header class="topbar"><nav class="topbar-in" aria-label="主导航">
      <a class="brand" href="index.html" aria-label="温故">${seal()}<span class="brand-name">温故</span></a>
      <div class="primary-nav">${nav}</div>
      <div class="topbar-actions">
        <a class="btn btn-ghost top-make" href="#" onclick="return false">${icon("plus", 16)}<span class="btn-text">制卡</span><kbd aria-hidden="true">A</kbd></a>
        <a class="icon-btn top-link" href="#" onclick="return false" aria-label="设置">${icon("settings", 20)}</a>
      </div></nav></header>`;
  }

  function page(spec) {
    const params = new URLSearchParams(location.search);
    const dark = params.get("theme") === "dark";
    const clean = params.has("clean");
    const versions = [{ id: 0, name: "现状", idea: "当前产品的真实截图（同一套数据），作为对照。" }, ...spec.versions].sort((a, b) => a.id - b.id);
    document.documentElement.lang = "zh-CN";
    if (dark) {
      document.documentElement.dataset.theme = "dark";
      for (const [k, v] of Object.entries(DARK)) document.documentElement.style.setProperty(`--c-${k}`, v);
    }
    const root = document.getElementById("root");
    const style = document.createElement("style");
    style.id = "xp-version-css";
    document.head.append(style);
    let hidden = clean;

    function current() {
      const id = Number(location.hash.replace(/^#v?/, "")) || 0;
      return versions.find((v) => v.id === id) ?? versions[0];
    }

    function switcher(v) {
      const i = versions.indexOf(v);
      const prev = versions[(i - 1 + versions.length) % versions.length];
      const next = versions[(i + 1) % versions.length];
      const nums = versions.map((x) => `<a href="#${x.id}" class="xp-num" ${x.id === v.id ? 'aria-current="true"' : ""} title="${esc(x.name)}">${x.id}</a>`).join("");
      const q = new URLSearchParams(location.search);
      if (dark) q.delete("theme"); else q.set("theme", "dark");
      const themeHref = `${location.pathname}${q.size ? `?${q}` : ""}#${v.id}`;
      return `<aside class="xp-switcher" aria-label="版本切换">
        <div class="xp-row">
          <strong class="xp-page">${esc(spec.title)}</strong>
          <a class="xp-arrow" href="#${prev.id}" aria-label="上一个版本">‹</a>
          <span class="xp-current">V${v.id} · ${esc(v.name)}</span>
          <a class="xp-arrow" href="#${next.id}" aria-label="下一个版本">›</a>
          <a class="xp-theme" href="${themeHref}">${dark ? "浅色" : "深色"}</a>
          <button type="button" class="xp-hide" aria-label="隐藏切换器（\\）">×</button>
        </div>
        <p class="xp-idea">${esc(v.idea)}</p>
        <nav class="xp-nums">${nums}</nav>
      </aside>`;
    }

    window.WG.versions = versions;

    function render() {
      const v = current();
      style.textContent = v.css ?? "";
      document.title = `${spec.title} V${v.id} · ${v.name} · 温故探索`;
      if (v.id === 0) {
        const phone = innerWidth <= 760;
        const file = `shots/current/${spec.key}-${phone ? "phone" : "desktop"}-${dark ? "dark" : "light"}.png`;
        root.innerHTML = `<div class="xp-shot"><img src="${file}" alt="当前产品截图" onerror="this.replaceWith(Object.assign(document.createElement('p'),{className:'xp-missing',textContent:'缺少截图 ${file}，先运行审查脚本。'}))"></div>`;
      } else {
        root.innerHTML = `<div class="shell shell-library view-${spec.key}">${topbar(spec.key, v.id)}<main class="main" id="main">${v.render(data)}</main></div>`;
        v.mount?.(document.getElementById("main"), data);
      }
      if (!hidden) root.insertAdjacentHTML("beforeend", switcher(v));
      root.querySelector(".xp-hide")?.addEventListener("click", () => { hidden = true; render(); });
    }

    addEventListener("hashchange", render);
    addEventListener("keydown", (e) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.matches("input, textarea, select") || t.isContentEditable)) return;
      const v = current();
      const i = versions.indexOf(v);
      if (e.key === "]") location.hash = `#${versions[(i + 1) % versions.length].id}`;
      else if (e.key === "[") location.hash = `#${versions[(i - 1 + versions.length) % versions.length].id}`;
      else if (e.key === "\\") { hidden = !hidden; render(); }
      else if (e.key === ".") root.querySelector(".xp-theme")?.click();
    });
    render();
  }
})();

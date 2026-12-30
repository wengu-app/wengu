/*
 * 选择页：三个页面各选一个底版、回答几个会改变实现的问题、勾选要修的问题，最后复制结果。
 * 版本名称和说明直接读三个页面的 versions；选择保存在本浏览器的 localStorage（wengu-explore-decisions-v1）。
 */
(function () {
  const esc = WG.esc;
  const SPECS = window.SPECS;
  const KEY = "wengu-explore-decisions-v1";
  const board = (name) => `shots/audit/${name}.png`;

  const PAGES = [
    {
      key: "decks", title: "卡组（首页）", rec: 11,
      reason: "<b>推荐 V11 现状加已完成</b>：布局保持现状，只在色条最后加一段灰色表示今天已完成的卡，图例最后加“已完成 N”。",
      groups: [
        { title: "现状加已完成（V11）", test: (id) => id === 0 || id === 11 },
        { title: "其他方向（V1–V10）", test: (id) => id > 0 && id < 11 },
      ],
      borrow: [
        { id: "d-time", from: 1, text: "每个卡组显示预计用时" },
        { id: "d-bar", from: 2, text: "用横条表示每个卡组今天的量" },
        { id: "d-collapse", from: 3, text: "今天没有到期的卡组收到底部" },
        { id: "d-split", from: 4, text: "宽屏左右两栏，点卡组不跳页" },
        { id: "d-progress", from: 7, text: "今天的进度条（已作答 / 剩余）" },
        { id: "d-phone", from: 7, text: "手机上卡组名占一行，数字写在名称下面" },
        { id: "d-week", from: 8, text: "未来 7 天的到期小柱图和“明天”一列" },
        { id: "d-keys", from: 9, text: "过滤框和数字键，快速学某个卡组" },
      ],
      recBorrow: ["d-phone"],
    },
    {
      key: "notes", title: "笔记", rec: 3,
      reason: "<b>推荐 V3 筛选片与视图</b>：一个搜索框加可删除的筛选标签，常用的“今天到期、顽固卡、已暂停”存成视图，排序独立放在结果数旁边。",
      borrow: [
        { id: "n-table", from: 1, text: "可切换成表格（按到期、间隔、遗忘次数排序）" },
        { id: "n-sidebar", from: 2, text: "左侧卡组、状态、标签侧栏" },
        { id: "n-weak", from: 4, text: "顽固卡视图和诊断，带“请助手改写”" },
        { id: "n-grid", from: 5, text: "卡面网格，点开看背面" },
        { id: "n-inline", from: 6, text: "在列表里原地展开编辑" },
        { id: "n-bulk", from: 7, text: "多选和批量操作（移动、加标签、暂停）" },
        { id: "n-group", from: 8, text: "按添加或复习时间分组" },
        { id: "n-rows", from: 10, text: "56px 两行的列表行，状态写成文字" },
        { id: "n-read", from: 10, text: "详情先显示卡片和记忆状态，按 E 再编辑" },
      ],
      recBorrow: ["n-weak", "n-bulk", "n-rows"],
    },
    {
      key: "stats", title: "统计", rec: 1,
      reason: "<b>推荐 V1 一句话总结</b>：先用一句话回答“记得牢吗、跟得上吗、明天多忙”，再给三个和首页同口径的大指标，下面只留未来 7 天和复习历史两张图。",
      borrow: [
        { id: "s-target", from: 2, text: "按学习计划对比实际记住率和目标" },
        { id: "s-calendar", from: 3, text: "未来 30 天负荷日历和清理逾期的建议" },
        { id: "s-qa", from: 5, text: "按四个问题分节" },
        { id: "s-decks", from: 6, text: "卡组对比表" },
        { id: "s-compare", from: 7, text: "每个指标带上一周期的对比" },
        { id: "s-fsrs", from: 8, text: "记忆稳定性和难度的解释" },
        { id: "s-range", from: 9, text: "全局时间范围切换（7 天 / 30 天 / 3 个月 / 1 年）" },
        { id: "s-act", from: 10, text: "“需要处理”：最常忘的卡、最弱的卡组，带操作" },
      ],
      recBorrow: ["s-act", "s-target"],
    },
  ];

  const QUESTIONS = [
    {
      id: "today", title: "首页和统计页的“今天”用哪个数？",
      why: "现在首页写“223 张待学习”（新卡 51 + 学习中 8 + 每日上限内的复习 164），统计页写“今天待复习 187 张，含逾期 119”（不含新卡、不受上限）。同一个“今天”出现两个数。",
      link: [board("stats-polish"), "看标注 1"],
      options: [
        { id: "home", text: "两页都用首页的数，逾期另写一行", note: "用户只需要记一个数。", rec: true },
        { id: "due", text: "统计页保留到期口径，在数字旁写清楚", note: "保留“到期”这个概念，但多一个要解释的数。" },
      ],
    },
    {
      id: "streak", title: "“连续 N 天”怎么处理？",
      why: "README 的原则写着不做连胜火焰和虚假徽章，统计页现在显示“连续 7 天”。",
      link: [board("stats-polish"), "看标注 5"],
      options: [
        { id: "neutral", text: "改成中性的“近 30 天学了 29 天”", note: "照样反映坚持，但断一天不会清零。", rec: true },
        { id: "remove", text: "删掉" },
        { id: "keep", text: "保留，并改掉 README 里的原则" },
      ],
    },
    {
      id: "lowfreq", title: "统计页的“学习时段、卡片集、记忆深度”怎么办？",
      why: "七张卡片现在一样大，这三张很少用来做决定，却占了半页。",
      link: [board("stats-polish"), "看标注 8"],
      options: [
        { id: "more", text: "收进“更多统计”，默认不展开", rec: true },
        { id: "remove", text: "删掉" },
        { id: "keep", text: "保持原样" },
      ],
    },
    {
      id: "heatmap", title: "复习热力图显示多长时间？",
      why: "代码是 13 周，README 和 DESIGN.md 写的是 28 周。无论选哪个，文档都会改成一致，行也会固定为周一到周日。",
      link: ["stats.html#4", "看 52 周的样子"],
      options: [
        { id: "13", text: "13 周（现在的长度）" },
        { id: "26", text: "26 周" },
        { id: "52", text: "桌面 52 周，手机只显示最近 13 周", note: "和 GitHub 贡献图一样能看出一整年的节奏。", rec: true },
      ],
    },
    {
      id: "time", title: "首页要不要显示预计用时（“约 46 分钟”）？",
      why: "按最近的平均作答时间估算，新卡按几次作答算。是估计值，会有误差。",
      link: ["decks.html#1", "看 V1 的样子"],
      options: [
        { id: "show", text: "显示，写成“约 N 分钟”", note: "Anki 主界面也会写今天学了多久。", rec: true },
        { id: "hide", text: "不显示，只写张数" },
      ],
    },
    {
      id: "sort", title: "卡组怎么排序？",
      why: "现在按字符编码排：英文在前，中文看起来是乱序。",
      link: [board("home-polish"), "看标注 4"],
      options: [
        { id: "pinyin", text: "按拼音排序，首页、下拉框、统计范围都用同一顺序", rec: true },
        { id: "keep", text: "保持现在的顺序" },
      ],
    },
    {
      id: "notesIdle", title: "桌面笔记页没选中笔记时，右侧显示什么？",
      why: "现在右侧约 60% 的宽度是一句“选择一条笔记”。",
      link: [board("notes-polish"), "看标注 6"],
      options: [
        { id: "first", text: "自动打开第一条", note: "打开就能看、能改。", rec: true },
        { id: "entries", text: "显示顽固卡、最近修改等入口" },
      ],
    },
    {
      id: "deckNotes", title: "单个卡组页底部的笔记列表留多少？",
      why: "现在列出 100 条，页面有 7,686px 长，和笔记页重复。",
      options: [
        { id: "ten", text: "只列 10 条，加“在笔记中查看全部”", rec: true },
        { id: "keep", text: "保持 100 条" },
        { id: "remove", text: "去掉，只留“在笔记中查看”入口" },
      ],
    },
    {
      id: "order", title: "上线顺序？",
      why: "修缺陷不需要等改版定稿；改版要按页面分 PR，每个附前后截图。",
      options: [
        { id: "fixFirst", text: "先修下面勾选的问题，再按页面做改版", note: "每一步都能单独上线，风险小。", rec: true },
        { id: "together", text: "每个页面的改版和修问题一起做" },
      ],
    },
  ];

  const FIXES = [
    { id: "p0-empty", level: "P0", text: "新用户有卡组没卡片时，首页不再显示“今天的卡片都学完了”，改成引导制卡和导入", ref: ["home-states", "3"] },
    { id: "p0-error", level: "P0", text: "首页读取失败、笔记搜索失败或超时时，显示错误和“重试”", ref: ["home-states", "2"] },
    { id: "p0-heatrows", level: "P0", text: "热力图的行固定为周一到周日，列按自然周对齐", ref: ["stats-polish", "4"] },
    { id: "p0-phone", level: "P0", text: "手机首页的数字不再在中间折行，卡组名不再被截短", ref: ["home-break", "1、2"] },
    { id: "p1-zero", level: "P1", page: "卡组", text: "0 留空，不再显示短横", ref: ["home-polish", "6"] },
    { id: "p1-twisty", level: "P1", page: "卡组", text: "折叠按钮去掉常驻灰底", ref: ["home-polish", "5"] },
    { id: "p1-more", level: "P1", page: "卡组", text: "“⋯”在桌面上悬停或聚焦时才显示", ref: ["home-polish", "7"] },
    { id: "p1-limit", level: "P1", page: "卡组", text: "“超出今日上限”旁边直接给“今天加量”", ref: ["home-polish", "2"] },
    { id: "p1-entries", level: "P1", page: "卡组", text: "首页补回新建卡组和导入入口", ref: ["home-polish", "3"] },
    { id: "p1-state", level: "P1", page: "笔记", text: "状态写成文字，不只靠彩色圆点", ref: ["notes-polish", "4"] },
    { id: "p1-filters", level: "P1", page: "笔记", text: "排序移出筛选栏，筛选文案统一成“全部…”", ref: ["notes-polish", "1、2"] },
    { id: "p1-type", level: "P1", page: "笔记", text: "只有一种笔记类型时，不在每行重复写类型名", ref: ["notes-polish", "3"] },
    { id: "p1-typing", level: "P1", page: "笔记", text: "输入搜索时列表不再闪成骨架行", ref: ["notes-states", "2"] },
    { id: "p1-noresult", level: "P1", page: "笔记", text: "没有结果时给“清除筛选”", ref: ["notes-states", "3"] },
    { id: "p1-long", level: "P1", page: "笔记", text: "长文字加省略号；字段很长时保存按钮不被推出屏幕", ref: ["notes-break", "1、4"] },
    { id: "p1-target", level: "P1", page: "统计", text: "记住率参考线用实际目标，不写死 90%", ref: ["stats-polish", "2"] },
    { id: "p1-units", level: "P1", page: "统计", text: "比率之差写成“百分点”，不足 1% 的非零值写成“<1%”", ref: ["stats-polish", "3、7"] },
    { id: "p1-hours", level: "P1", page: "统计", text: "“学习时段”的标题和高亮的柱子指向同一件事", ref: ["stats-polish", "6"] },
    { id: "p1-scope", level: "P1", page: "统计", text: "切换卡组范围时不再清空整页", ref: ["stats-states", "1"] },
    { id: "p1-empty", level: "P1", page: "统计", text: "空资料库只给一句话和下一步，不再满屏 0", ref: ["stats-states", "2"] },
    { id: "p1-big", level: "P1", page: "统计", text: "大数字不挤在一起、99.9999% 不显示成 100%、热力图按分位数分级", ref: ["stats-break", "1–5"] },
    { id: "p2-font", level: "P2", text: "28 处 11–12px 的文字统一到最小 13px", ref: ["stats-polish", "9"] },
    { id: "p2-tokens", level: "P2", text: "旗标颜色改成变量；悬停样式只在有鼠标的设备上生效" },
    { id: "p2-lint", level: "P2", text: "加样式检查：拦住硬编码颜色、刻度外的字号、触屏上残留的悬停样式" },
    { id: "p2-docs", level: "P2", text: "统一用词（“复习中”“笔记”），同步 README 和 DESIGN.md，删掉不再使用的代码" },
  ];

  const LEVELS = { P0: "P0 会误导或卡住用户", P1: "P1 明显的体验问题", P2: "P2 系统与一致性" };
  const REQUIRED = PAGES.length + QUESTIONS.length;

  const versionsOf = (key) => [{ id: 0, name: "保持现状", idea: "不做结构改版，只修下面勾选的问题。" }, ...SPECS[key].versions];
  const versionName = (key, id) => versionsOf(key).find((v) => v.id === id)?.name ?? "";

  const defaults = () => ({ base: {}, borrow: {}, q: {}, fix: Object.fromEntries(FIXES.map((f) => [f.id, f.level !== "P2"])), note: {} });
  let state = load();

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
      if (s) {
        const d = defaults();
        return { base: s.base ?? {}, borrow: s.borrow ?? {}, q: s.q ?? {}, fix: { ...d.fix, ...s.fix }, note: s.note ?? {} };
      }
    } catch {
      /* storage unavailable or corrupt: start fresh */
    }
    return defaults();
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* the page still works, the choices just do not persist */
    }
  }

  function card(p, v) {
    const shot = v.id === 0 ? `shots/current/${p.key}-desktop-light.png` : `shots/versions/${p.key}/v${v.id}-desktop.png`;
    const phone = v.id === 0 ? `shots/current/${p.key}-phone-light.png` : `shots/versions/${p.key}/v${v.id}-phone.png`;
    return `<label class="dc-card" title="${esc(v.idea)}">
      <input class="sr-only" type="radio" name="base-${p.key}" value="${v.id}">
      <span class="dc-thumb"><img loading="lazy" src="${shot}" alt="V${v.id} 桌面截图"></span>
      <span class="dc-name"><b>V${v.id}</b>${esc(v.name)}${v.id === p.rec ? '<span class="badge dc-rec">推荐</span>' : ""}</span>
      <span class="dc-idea">${esc(v.idea)}</span>
      <span class="dc-links">
        <a href="${p.key}.html#${v.id}" target="_blank" rel="noopener">打开原型</a>
        <a href="${shot}" target="_blank" rel="noopener">大图</a>
        <a href="${phone}" target="_blank" rel="noopener">手机</a>
      </span>
    </label>`;
  }

  function pageBox(p) {
    const borrow = p.borrow.map((b) => `<li><label class="dc-check" data-from="${b.from}">
        <input type="checkbox" data-borrow="${b.id}"><span>${esc(b.text)} <small>V${b.from}</small><small class="dc-incl" hidden>（已在底版里）</small></span>
      </label></li>`).join("");
    return `<section class="dc-box" id="dc-base-${p.key}" data-page="${p.key}">
      <header class="dc-box-head"><h3>${esc(p.title)}：选一个底版</h3><span class="dc-state" data-state="base-${p.key}"></span></header>
      <p class="dc-reason">${p.reason}</p>
      ${p.groups
        ? `<div role="radiogroup" aria-label="${esc(p.title)}的底版">${p.groups.map((g) => `<h4 class="dc-group">${esc(g.title)}</h4><div class="dc-grid">${versionsOf(p.key).filter((v) => g.test(v.id)).map((v) => card(p, v)).join("")}</div>`).join("")}</div>`
        : `<div class="dc-grid" role="radiogroup" aria-label="${esc(p.title)}的底版">${versionsOf(p.key).map((v) => card(p, v)).join("")}</div>`}
      <div class="dc-borrow"><h4>再从其他版本借哪些部分（可选）</h4><ul>${borrow}</ul></div>
    </section>`;
  }

  function questionBox(q, i) {
    const opts = q.options.map((o) => `<label class="dc-opt">
        <input type="radio" name="q-${q.id}" value="${o.id}">
        <span><span>${esc(o.text)}${o.rec ? ' <span class="badge dc-rec">推荐</span>' : ""}</span>${o.note ? `<small>${esc(o.note)}</small>` : ""}</span>
      </label>`).join("");
    const link = q.link ? ` <a href="${q.link[0]}" target="_blank" rel="noopener">${esc(q.link[1])}</a>` : "";
    return `<section class="dc-box dc-q" id="dc-q-${q.id}">
      <header class="dc-box-head"><h3>${i + 1}. ${esc(q.title)}</h3><span class="dc-state" data-state="q-${q.id}"></span></header>
      <p class="dc-why">${esc(q.why)}${link}</p>
      <div class="dc-opts" role="radiogroup" aria-label="${esc(q.title)}">${opts}</div>
    </section>`;
  }

  function fixesBox() {
    return Object.entries(LEVELS).map(([level, label]) => {
      const items = FIXES.filter((f) => f.level === level).map((f) => `<li><label class="dc-check">
          <input type="checkbox" data-fix="${f.id}"><span>${f.page ? `<small>${esc(f.page)}</small> ` : ""}${esc(f.text)}${f.ref ? `<a href="${board(f.ref[0])}" target="_blank" rel="noopener">看标注 ${esc(f.ref[1])}</a>` : ""}</span>
        </label></li>`).join("");
      return `<section><h4 class="dc-level">${esc(label)}</h4><ul>${items}</ul></section>`;
    }).join("");
  }

  function render() {
    const main = document.getElementById("dc");
    main.innerHTML = `
      <header class="dc-intro">
        <h1 class="page-title">改版要做的选择</h1>
        <p>需要你决定的有 ${REQUIRED} 件事：</p>
        <ol>
          <li><b>三个页面各选一个底版</b>：从 V0（保持现状）到 V10 里挑一个，可以再从其他版本借几个部分。</li>
          <li><b>回答 ${QUESTIONS.length} 个问题</b>：这些会直接改变要做的东西，每题都标了推荐项和依据。</li>
        </ol>
        <p>要修的问题已经按建议勾好（P0、P1 全选，P2 不选），想改再取消。选择会自动保存在这个浏览器里。选完点底部的“复制结果”，把文字发给我就行。</p>
        <div class="dc-tools">
          <a class="btn btn-ghost" href="index.html">所有版本</a>
          <button type="button" class="btn btn-ghost" data-act="rec">全部按推荐填好</button>
          <button type="button" class="btn btn-quiet" data-act="reset">清空</button>
        </div>
      </header>
      <section class="dc-sec"><header><h2>一、三个页面的底版</h2><p>点卡片选中；“打开原型”在新标签页里打开可交互的版本，“大图”和“手机”是截图。</p></header>
        ${PAGES.map(pageBox).join("")}
      </section>
      <section class="dc-sec"><header><h2>二、需要你拍板的问题</h2><p>每题选一个。</p></header>
        <div class="dc-qs">${QUESTIONS.map(questionBox).join("")}</div>
      </section>
      <section class="dc-sec"><header><h2>三、要修的问题</h2><p>这些不需要你设计，只需要决定修不修。“看标注”打开带红圈编号的截图。</p></header>
        <div class="dc-box dc-fixes">${fixesBox()}</div>
      </section>
      <section class="dc-sec"><header><h2>四、其他意见（可选）</h2><p>相当于文章第 12 步的反馈，想到什么写什么。</p></header>
        <div class="dc-box dc-notes">
          ${PAGES.map((p) => `<label>${esc(p.title)}<textarea class="input" data-note="${p.key}" placeholder="例如：V5 的表头太挤"></textarea></label>`).join("")}
          <label>整体<textarea class="input" data-note="all" placeholder="例如：先只改首页"></textarea></label>
        </div>
      </section>
      <section class="dc-sec" id="dc-result"><header><h2>结果</h2><p>随选择实时更新，可以直接复制。</p></header>
        <textarea class="input dc-out" readonly data-out aria-label="选择结果"></textarea>
      </section>`;
    document.getElementById("dc-bar").innerHTML = `<div class="dc-bar-in">
        <div class="dc-progress"><span data-progress></span><span class="dc-track" aria-hidden="true"><i data-track></i></span></div>
        <button type="button" class="btn btn-ghost" data-act="next">下一个没选的</button>
        <button type="button" class="btn btn-primary" data-act="copy">复制结果</button>
      </div>`;
    sync();
    update();
  }

  /** Puts the state into the inputs (after load, “按推荐填好” or “清空”). */
  function sync() {
    for (const p of PAGES) for (const el of document.getElementsByName(`base-${p.key}`)) el.checked = state.base[p.key] === Number(el.value);
    for (const q of QUESTIONS) for (const el of document.getElementsByName(`q-${q.id}`)) el.checked = state.q[q.id] === el.value;
    for (const el of document.querySelectorAll("[data-borrow]")) el.checked = !!state.borrow[el.dataset.borrow];
    for (const el of document.querySelectorAll("[data-fix]")) el.checked = !!state.fix[el.dataset.fix];
    for (const el of document.querySelectorAll("[data-note]")) el.value = state.note[el.dataset.note] ?? "";
  }

  const missing = () => [
    ...PAGES.filter((p) => state.base[p.key] === undefined).map((p) => `dc-base-${p.key}`),
    ...QUESTIONS.filter((q) => !state.q[q.id]).map((q) => `dc-q-${q.id}`),
  ];

  function update() {
    for (const p of PAGES) {
      const base = state.base[p.key];
      const box = document.getElementById(`dc-base-${p.key}`);
      for (const label of box.querySelectorAll(".dc-check")) {
        const included = Number(label.dataset.from) === base;
        label.classList.toggle("is-included", included);
        label.querySelector(".dc-incl").hidden = !included;
      }
      const el = document.querySelector(`[data-state="base-${p.key}"]`);
      el.textContent = base === undefined ? "还没选" : `已选 V${base} ${versionName(p.key, base)}`;
      el.classList.toggle("is-done", base !== undefined);
    }
    for (const q of QUESTIONS) {
      const el = document.querySelector(`[data-state="q-${q.id}"]`);
      el.textContent = state.q[q.id] ? "已选" : "还没选";
      el.classList.toggle("is-done", !!state.q[q.id]);
    }
    const done = REQUIRED - missing().length;
    document.querySelector("[data-progress]").textContent = done === REQUIRED ? `${REQUIRED} 件事都选好了，可以复制结果` : `已决定 ${done} / ${REQUIRED}`;
    document.querySelector("[data-track]").style.width = `${(done / REQUIRED) * 100}%`;
    document.querySelector('[data-act="next"]').hidden = done === REQUIRED;
    document.querySelector("[data-out]").value = summary();
  }

  function summary() {
    const lines = ["温故三个主页面改版：我的选择", "", "一、底版"];
    for (const p of PAGES) {
      const base = state.base[p.key];
      lines.push(`- ${p.title}：${base === undefined ? "（未选）" : `V${base} ${versionName(p.key, base)}`}`);
      const borrowed = p.borrow.filter((b) => state.borrow[b.id] && b.from !== base);
      if (borrowed.length) lines.push(`  借用：${borrowed.map((b) => `V${b.from} ${b.text}`).join("；")}`);
    }
    lines.push("", "二、问题");
    QUESTIONS.forEach((q, i) => {
      const o = q.options.find((x) => x.id === state.q[q.id]);
      lines.push(`${i + 1}. ${q.title} ${o ? o.text : "（未选）"}`);
    });
    lines.push("", "三、要修的问题");
    for (const level of Object.keys(LEVELS)) {
      const items = FIXES.filter((f) => f.level === level);
      const yes = items.filter((f) => state.fix[f.id]);
      if (yes.length === items.length) lines.push(`- ${level}：全部修`);
      else if (!yes.length) lines.push(`- ${level}：都不修`);
      else {
        lines.push(`- ${level} 修：${yes.map((f) => f.text).join("；")}`);
        lines.push(`  ${level} 不修：${items.filter((f) => !state.fix[f.id]).map((f) => f.text).join("；")}`);
      }
    }
    const notes = [...PAGES.map((p) => [p.title, state.note[p.key]]), ["整体", state.note.all]].filter(([, v]) => v && v.trim());
    if (notes.length) {
      lines.push("", "四、其他意见");
      for (const [k, v] of notes) lines.push(`- ${k}：${v.trim()}`);
    }
    return lines.join("\n");
  }

  function fillRecommended() {
    for (const p of PAGES) {
      state.base[p.key] = p.rec;
      for (const b of p.borrow) state.borrow[b.id] = p.recBorrow.includes(b.id);
    }
    for (const q of QUESTIONS) state.q[q.id] = q.options.find((o) => o.rec).id;
  }

  async function copy(button) {
    const text = summary();
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      const out = document.querySelector("[data-out]");
      out.focus();
      out.select();
      ok = document.execCommand?.("copy") ?? false;
    }
    button.textContent = ok ? "已复制" : "请手动复制下方文字";
    if (!ok) document.getElementById("dc-result").scrollIntoView({ behavior: "smooth" });
    setTimeout(() => { button.textContent = "复制结果"; }, 1800);
  }

  document.addEventListener("change", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement)) return;
    if (t.name.startsWith("base-")) state.base[t.name.slice(5)] = Number(t.value);
    else if (t.name.startsWith("q-")) state.q[t.name.slice(2)] = t.value;
    else if (t.dataset.borrow) state.borrow[t.dataset.borrow] = t.checked;
    else if (t.dataset.fix) state.fix[t.dataset.fix] = t.checked;
    else return;
    save();
    update();
  });
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLTextAreaElement) || !t.dataset.note) return;
    state.note[t.dataset.note] = t.value;
    save();
    document.querySelector("[data-out]").value = summary();
  });
  document.addEventListener("click", (e) => {
    const button = e.target instanceof Element ? e.target.closest("[data-act]") : null;
    if (!button) return;
    const act = button.dataset.act;
    if (act === "rec") {
      fillRecommended();
      save();
      sync();
      update();
    } else if (act === "reset") {
      if (!confirm("清空所有选择和意见？")) return;
      state = defaults();
      save();
      sync();
      update();
    } else if (act === "next") {
      const el = document.getElementById(missing()[0]);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("is-flash");
      setTimeout(() => el.classList.remove("is-flash"), 1600);
    } else if (act === "copy") {
      void copy(button);
    }
  });

  render();
})();

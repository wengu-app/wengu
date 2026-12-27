import { htmlToText } from "@wengu/anki";
import { normaliseTags, splitTags } from "../engine/text.js";
import { mimeType } from "../media/store.js";
import { encode, decode, DeviceMedia, readFile, writeFile } from "./bytes.js";
import { exchange, hydrate, type Reply } from "./exchange.js";
import { Engine } from "../engine/engine.js";
import { stockNoteType } from "../engine/defaults.js";
import { cardCount, isImageOcclusion } from "../make.js";
import { FIELD_SEP, noteTypeToPublic, type ItemRow } from "../engine/rows.js";
import { RATING_NAMES } from "../engine/scheduler.js";
import type { AnswerInput, BrowseQuery, DeckNode, DeckPlan, QueueCounts, Rating, StudyState } from "../types.js";
import { fixture } from "./fixture.js";

interface Edit {
  id: number;
  deckId: number;
  question: string;
  answer: string;
  note: string;
  suspended: boolean;
  typeId?: number;
  tags?: string;
  extra?: string[];
  rich?: boolean;
}

export type Command =
  | { op: "home" | "undo" | "restore" }
  | { op: "plan"; deckId: number; plan: DeckPlan }
  | { op: "stats"; deckId?: number }
  | { op: "rename" | "deleteDeck"; deckId: number; name?: string }
  | { op: "delete" | "unbury"; id: number }
  | { op: "review"; token: number; action: "bury" | "flag" | "suspend"; flag?: number }
  | { op: "draft"; card: Edit }
  | { op: "item"; id: number; deckId?: number; action: "move" | "resume" | "suspend" }
  | { op: "render"; id: number }
  | { op: "media"; name: string; body?: string }
  | { op: "hydrate"; batch: boolean }
  | { op: "resumeHydration"; response: Reply }
  | { op: "prune"; maxBytes?:number }
  | { op: "import"; body?: string; format?: string }
  | { op: "export"; format?: string; staged?: boolean; deckId?: number; scheduling?: boolean; media?: boolean }
  | { op: "sync"; space: string }
  | { op: "resume"; response: Reply }
  | { op: "open"; testing?: boolean }
  | { op: "head"; body: string; previous?: Head }
  | { op: "browse"; deckId?: number; query?: string; offset?: number; filter?: BrowseQuery }
  | { op: "create"; name: string }
  | { op: "save"; card: Edit }
  | { op: "start"; deckId?: number }
  | { op: "answer"; token: number; rating: Rating; takenMs: number; interaction?: AnswerInput["interaction"] };

interface Head { space: string; rev: number; tip: string }

// The native transport limits response size and keeps credentials out of JS.
function checkHead(body: string, previous?: Head): Head {
  const invalid = "未收到有效的温故资料库信息，请检查服务器地址和版本。";
  let head: Head;
  try { head = JSON.parse(body); } catch { throw Error(invalid); }
  const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
  if (!head || typeof head.space !== "string" || !head.space.trim() ||
      !Number.isSafeInteger(head.rev) || head.rev < 0 || typeof head.tip !== "string" ||
      (head.rev === 0 ? head.tip !== "" : !uuid.test(head.tip))) throw Error(invalid);
  const { space, rev, tip } = head;
  if (previous && (previous.space !== space || rev < previous.rev ||
      (rev === previous.rev && tip !== previous.tip))) {
    throw Error("服务器资料库已更换、回退或分叉。请核对资料库后再重新连接。");
  }
  return { space, rev, tip };
}

function counts(c: QueueCounts) {
  return { ...c, total: c.new + c.learning + c.review,
    minutes: Math.max(1, Math.round((25 * c.new + 10 * c.learning + 9 * c.review) / 60)) };
}

function text(value: string) {
  return value.replaceAll("<br>", "\n").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

function fields(input: string[], rich = false) {
  const result = input.map(value => {
    if (/[\u0000\u001f]/.test(value)) throw Error("卡片包含不支持的控制字符");
    if (rich) return value;
    return value.trim().replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replace(/\r?\n/g, "<br>");
  });
  if (!result[0]?.trim()) throw Error("请填写第一个字段");
  return result;
}

function content(raw: string[]) {
  const rich = raw.some(value => /<(?!br>)[a-z!/]|&(?!(?:amp|gt|lt);)\w+;|\[sound:/i.test(value));
  const list = rich ? raw : raw.map(text);
  return { question: list[0] ?? "", answer: list[1] ?? "", note: list[2] ?? "", extra: list.slice(3), rich };
}

const builtin = [
  { id: -1, name: "双面", fields: ["正面", "背面", "补充说明"], cloze: false },
  { id: -2, name: "双向", fields: ["正面", "背面"], cloze: false },
  { id: -3, name: "填空", fields: ["正文", "背面补充"], cloze: true },
];
const plain = (html: string) => htmlToText(html.replace(/<br\s*\/?>/gi, "\n")).trim();
const percent = (value: number | null) => value === null ? "—" : Math.round(value * 100) + "%";


function label(value: string) {
  const units: Record<string, string> = { s: "秒", m: "分钟", h: "小时", d: "天", mo: "个月", y: "年" };
  return value.replace(/[a-z]+$/, unit => " " + units[unit]);
}

export class MobileCollection {
  private sequence = 0;
  private session?: { deckId: number | null; itemId: number | null; token: number; done: number };
  constructor(private readonly e: Engine) {}

  private hydration?: ReturnType<typeof hydrate>;
  private async hydrateStep(response?:Reply) {
    if (!this.hydration) throw Error("附件下载会话已结束");
    const next=response?await this.hydration.next(response):await this.hydration.next();
    if (!next.done) return {request:next.value};
    this.hydration=undefined;
    return {};
  }
  private flow?: ReturnType<typeof exchange>;
  private template(id: number, key: number) {
    const kind = id === -3 ? "cloze" : id === -2 ? "basic-reversed" : "basic";
    const type = stockNoteType(kind, key, Math.floor(this.e.clock.now() / 1000));
    if (id === -1) {
      type.name = "温故 · 双面";
      type.fields.push({ ...type.fields[1]!, name: "Note", ord: 2 });
      type.templates[0]!.afmt += "{{#Note}}<br><br>{{Note}}{{/Note}}";
    }
    return type;
  }

  private draft(card: Edit) {
    const id = card.typeId || -1;
    const type = id < 0 ? this.template(id, id) : this.e.noteTypes.get(id);
    if (!type) throw Error("笔记类型不存在");
    const nt = noteTypeToPublic(type);
    const count = cardCount(nt, [card.question, card.answer, card.note, ...(card.extra ?? [])].slice(0, nt.fields.length));
    if (isImageOcclusion(nt)) return { count: 0, message: "图片遮罩笔记需要使用 Anki 编辑" };
    return { count, message: count ? `将生成 ${count} 张卡片` : nt.kind === "cloze" ? "请用 {{c1::内容}} 标记填空" : "没有可生成的卡片" };
  }

  private typeId(id: number) {
    const e = this.e;
    if (id > 0) {
      if (!e.noteTypes.has(id)) throw Error("笔记类型不存在");
      return id;
    }
    const type = this.template(id, e.newId("note_types"));
    const existing = [...e.noteTypes.values()].find(t => t.name === type.name && t.kind === type.kind &&
      t.fields.length === type.fields.length && t.templates.length === type.templates.length &&
      t.templates.every((tpl, index) => tpl.afmt === type.templates[index]?.afmt && tpl.qfmt === type.templates[index]?.qfmt));
    if (existing) return existing.id;
    e.saveNoteType(type);
    return type.id;
  }

  private initialize(testing: boolean) {
    const e = this.e;
    if (!testing || e.decks.size) return;
    e.db.transaction(() => {
      const noteTypeId = this.typeId(-1);
      for (const [name, notes] of Object.entries(fixture)) {
        const deckId = e.createDeck(name);
        e.addKnowledgePoints(notes.map(note => ({ noteTypeId, deckId, fields: fields(note) })));
      }
    });
  }

  private types() {
    return [...builtin, ...this.e.listNoteTypes().map(t => ({
      id: t.id, name: t.name, fields: t.fields.map(f => f.name), cloze: t.kind === "cloze",
    }))];
  }

  private home(createdId: number | null = null) {
    const state = this.e.study();
    const roots = this.e.deckTree();
    const flat: DeckNode[] = [];
    function visit(node: DeckNode) { flat.push(node); node.children.forEach(visit); }
    roots.forEach(visit);
    const symbols = ["character.ja", "textformat", "leaf", "building.columns"];
    const decks = flat.map(d => {
      const cover = Object.keys(fixture).indexOf(d.name) + 1;
      return { id: d.id, name: d.name, plan: d.plan, limitedReviews: d.limitedReviews, hasChildren: d.children.length > 0, counts: counts(d.counts), total: d.totalItems,
        cover, symbol: symbols[cover - 1] ?? "bookmark" };
    });
    if (!decks.length) decks.push({ id: 0, plan: null, limitedReviews: 0, hasChildren: false, name: "默认卡组", cover: 0, symbol: "bookmark", counts: counts(state.counts), total: 0 });
    return { decks, limitedReviews: roots.reduce((n, d) => n + d.limitedReviews, 0), createdId, types: this.types(), tags: this.e.listTags(), undo: this.e.undoInfo()?.label ?? null, total: roots.reduce((n, d) => n + d.totalItems, 0), counts: counts(state.counts),
      question: state.card ? plain(this.e.renderItem(state.card.item.id).question) : null, nextDue: state.nextLearningDueAt };
  }

  private browse(deckId?: number, query = "", offset = 0, filter: BrowseQuery = {}) {
    const e = this.e;
    const scope = deckId || filter.deckId || undefined;
    const page = e.search({ deckId: scope, text: query, offset, limit: 100, state: filter.state,
      tags: filter.tags, noteTypeId: filter.noteTypeId, sort: filter.sort ?? { by: "created", direction: "asc" } });
    const ids = page.rows.map(r => r.id);
    const now = e.timing();
    const rows = ids.length ? e.db.all<ItemRow & { fields:string; tags:string }>(
      `SELECT i.*, k.fields, k.tags FROM review_items i JOIN knowledge_points k ON i.kp_id=k.id
       WHERE k.id IN (${ids.map(() => "?").join(",")}) ORDER BY i.ord`, ids) : [];
    const allowed = scope ? new Set(e.subtree(scope)) : null;
    const cards = page.rows.flatMap(note => {
      const items = rows.filter(row => row.kp_id === note.id);
      const scoped = items.filter(r => !allowed || allowed.has(r.deck_id));
      const item = scoped.find(r => filter.state === "flagged" ? (r.flags & 7) !== 0 :
        filter.state === "buried" ? r.queue < -1 : filter.state === "suspended" ? r.queue === -1 :
        filter.state === "new" ? r.type === 0 : filter.state === "review" ? r.type === 2 :
        filter.state === "learning" ? r.type === 1 || r.type === 3 :
        filter.state === "due" ? r.queue > 0 && r.due <= ([1, 4].includes(r.queue) ? now.nowMs / 1000 : now.today) : true)
        ?? scoped[0] ?? items[0];
      if (!item) return [];
      const raw = item.fields.split(FIELD_SEP);
      return [{
        id: item.id, deckId: item.deck_id, ...content(raw), summary: plain(raw[0]!), subtitle: plain(raw[1] ?? ""),
        typeId: note.noteTypeId, tags: splitTags(item.tags).join(" "), suspended: item.queue === -1,
        buried: item.queue < -1, flag: item.flags & 7, items: items.map(r => this.itemInfo(r)),
        due: item.queue === 0 || (item.queue > 0 && item.due <= ([1, 4].includes(item.queue) ? now.nowMs / 1000 : now.today)),
      }];
    });
    const study = scope ? e.study(scope) : null;
    return { cards, total: page.total, nextDue: study?.nextLearningDueAt ?? null };
  }

  private itemInfo(row: ItemRow) {
    const due = row.queue === 0 ? "新卡" : row.queue < 0 ? row.queue === -1 ? "已暂停" : "已搁置" :
      [1,4].includes(row.queue) ? "学习中" : "间隔 " + row.ivl + " 天";
    return { id: row.id, deckId: row.deck_id, suspended: row.queue === -1, buried: row.queue < -1, label: `卡 ${row.ord + 1} · ${due} · 复习 ${row.reps} 次 · 遗忘 ${row.lapses} 次` };
  }

  private save(card: Edit) {
    const e = this.e;
    const row = card.id ? e.getItemRow(card.id) : null;
    const kp = row && e.getKpRow(row.kp_id);
    if (card.id && !kp) throw Error("未找到笔记");
    if (!kp) {
      const draft = this.draft(card);
      if (!draft.count) throw Error(draft.message);
    }
    const noteTypeId = kp?.note_type_id ?? this.typeId(card.typeId || -1);
    const type = e.noteTypes.get(noteTypeId)!;
    const deckId = card.deckId || e.createDeck("默认卡组");
    if (!e.decks.has(deckId)) throw Error("未找到卡组");
    const raw = [card.question, card.answer, card.note, ...(card.extra ?? [])];
    const values = fields(type.fields.map((_, i) => raw[i] ?? ""), card.rich);
    if (type.kind === "cloze" && !values.some(v => /\{\{c[1-9]\d*::.+?\}\}/s.test(v))) throw Error("请使用 {{c1::内容}} 标记填空");
    const tags = normaliseTags([card.tags ?? ""]);
    if (!row || !kp) {
      e.addKnowledgePoint({ deckId, noteTypeId, fields: values, tags });
      return;
    }
    if (kp.fields !== values.join(FIELD_SEP) || kp.tags !== tags.join(" ")) {
      e.updateKnowledgePoint({ id: row.kp_id, fields: values, tags });
    }
    if (row.deck_id !== deckId) e.moveItems([card.id], deckId);
    if ((row.queue === -1) !== card.suspended) e.setSuspended([card.id], card.suspended);
  }

  private report(deckId?: number) {
    const stats = this.e.stats({ historyDays: 112, days: 31, deckId: deckId || undefined });
    const since = stats.history[stats.history.length - 30]!.dayStartMs;
    const ratings = [0, 0, 0, 0];
    const ids = deckId ? this.e.subtree(deckId) : [];
    const scope = deckId ? " AND card_id IN (SELECT id FROM review_items WHERE deck_id IN (" + ids.map(() => "?").join(",") + "))" : "";
    for (const [ease, count] of this.e.db.values(
      "SELECT ease,count(*) FROM revlog WHERE id >= ? AND ease BETWEEN 1 AND 4" + scope + " GROUP BY ease", [since, ...ids]
    )) ratings[Number(ease) - 1] = Number(count);
    const total = stats.totals;
    return { today: stats.today.reviews, history: stats.history, rolloverHour: this.e.rolloverHour(), ratings,
      month: ratings.reduce((a,b) => a+b, 0), retention: percent(stats.retention.last30Days.rate),
      upcoming: stats.upcoming, lines: [
        `今日新学 ${stats.today.newItems} 张 · 用时 ${Math.round(stats.today.timeMs / 1000)} 秒`,
        `近 7 天记住率 ${percent(stats.retention.last7Days.rate)} · 成熟卡 ${percent(stats.retention.mature30Days.rate)}`,
        `笔记 ${total.knowledgePoints} · 新卡 ${total.new} · 学习中 ${total.learning} · 复习 ${total.review}`,
        `暂停 ${total.suspended} · 搁置 ${total.buried} · 逾期 ${stats.overdue}`,
        `未来 7 天 ${stats.upcoming.slice(1,8).reduce((a,b) => a+b,0)} 张 · 未来 30 天 ${stats.upcoming.slice(1).reduce((a,b) => a+b,0)} 张`
      ] };
  }

  private async render(id: number) {
    const e = this.e;
    const item = e.getItemRow(id);
    if (!item) throw Error("找不到卡片");
    const note = e.getKnowledgePoint(item.kp_id)!;
    const template = e.renderItem(id);
    const visual = e.listVisualCards(item.kp_id).find(p => p.ord === item.ord);
    const media: Record<string, { mime: string; data?: string; hash?:string }> = Object.create(null);
    for (const name of template.media) {
      const hash = e.db.value("SELECT hash FROM media WHERE name=?", [name]);
      if (typeof hash==="string" && e.media instanceof DeviceMedia && e.media.size(hash)>32768) {
        media[name]={mime:mimeType(name),hash};
        continue;
      }
      const bytes = typeof hash === "string" ? await e.media.bytes(hash) : null;
      if (bytes) media[name] = { mime: mimeType(name), data: encode(bytes) };
    }
    const files:Record<string,string>=Object.create(null);
    if(visual)for(const h of [visual.entryHash,...Object.values(visual.assets).map(a=>a.hash)]){
      if (e.media instanceof DeviceMedia) {
        if (await e.media.has(h)) {files[h]=h;e.markBlobUsed(h)}
        continue;
      }
      const data=await e.media.bytes(h);
      if(data)files[h]=encode(data);
    }
    const allowed=[...new Set([...Object.keys(files), ...Object.values(media).flatMap(v=>v.hash?[v.hash]:[])])];
    return { allowed, payload: JSON.stringify({ template, visual, files, native:e.media instanceof DeviceMedia, tags:note.tags, media, noteType: note.noteType, fields: note.fields, ord: item.ord }) };
  }

  private async step(response?: Reply) {
    if (!this.flow) throw Error("同步会话已过期");
    const step = response ? await this.flow.next(response) : await this.flow.next();
    if (!step.done) return { request: step.value };
    this.flow = undefined;
    this.session = undefined;
    return { head: step.value };
  }

  private show(state: StudyState, done: number) {
    const c = state.card;
    const token = ++this.sequence;
    this.session = { deckId: state.deckId, itemId: c?.item.id ?? null, token, done };
    const template = c && this.e.renderItem(c.item.id);
    const nt = c && this.e.noteTypes.get(c.knowledgePoint.noteTypeId);
    const info = c?.schedule;
    const memory = info?.memory;
    const raw = c && content(c.knowledgePoint.fields);
    const rich = !!(c && (nt?.name !== "温故 · 双面" || raw?.rich || c.presentation.kind === "artifact" || template?.media.length || /\\\(|\\\[/.test(template?.question ?? "")));
    return { token, done, limitedReviews: state.limitedReviews, rich, flag: c?.item.flag ?? 0, typeId: c?.knowledgePoint.noteTypeId ?? 0,
      why: info ? [
        info.presetName + " · 目标记住率 " + percent(info.desiredRetention),
        memory ? `稳定性 ${memory.stability.toFixed(2)} 天 · 难度 ${memory.difficulty.toFixed(2)}` : "新卡，尚无记忆数据",
        `间隔 ${info.elapsedDays} 天 · 当前回忆概率 ${percent(info.retrievability)}`,
        ...RATING_NAMES.map((name, i) => ["重来","困难","良好","简单"][i] + "  " + label(info.outcomes[name].label) +
          " · 稳定性 " + info.outcomes[name].memory.stability.toFixed(2) + " 天")
      ] : [], remaining: counts(state.counts).total, nextDue: state.nextLearningDueAt,
      canUndo: done > 0 && !!state.undoCode?.startsWith("answer-"),
      card: c ? { id: c.item.id, deckId: c.item.deckId, ...raw, typeId: c.knowledgePoint.noteTypeId, tags: c.knowledgePoint.tags.join(" "), suspended: false, due: true } : null,
      labels: c ? RATING_NAMES.map(name => label(c.schedule.outcomes[name].label)) : [] };
  }

  dispatch(cmd: Command): unknown {
    const e = this.e;
    if (cmd.op === "head") return checkHead(cmd.body, cmd.previous);
    const session = this.session;
    try {
      switch (cmd.op) {
        case "open": this.initialize(!!cmd.testing); return this.home();
        case "home": return this.home();
        case "plan":
          if (cmd.plan.day !== e.timing().today) throw Error("已进入新的学习日，请重新打开学习计划。");
          e.saveDeckPlan(cmd.deckId, cmd.plan);
          this.session = undefined;
          return this.home();
        case "browse": return this.browse(cmd.deckId, cmd.query, cmd.offset, cmd.filter);
        case "stats": return this.report(cmd.deckId);
        case "prune": return e.pruneBlobCache(cmd.maxBytes).then(freed=>({freed}));
        case "hydrate": this.hydration=hydrate(e,cmd.batch); return this.hydrateStep();
        case "resumeHydration": return this.hydrateStep(cmd.response);
        case "sync": this.flow = exchange(e, cmd.space); return this.step();
        case "resume": return this.step(cmd.response);
        case "draft": return this.draft(cmd.card);
        case "item": {
          if (!e.getItemRow(cmd.id)) throw Error("未找到卡片");
          if (cmd.action === "move") {
            if (!cmd.deckId || !e.decks.has(cmd.deckId)) throw Error("未找到卡组");
            e.moveItems([cmd.id], cmd.deckId);
          } else if (cmd.action === "suspend" || cmd.action === "resume") e.setSuspended([cmd.id], cmd.action === "suspend");
          else throw Error("未知操作");
          this.session = undefined;
          return this.home();
        }
        case "render": return this.render(cmd.id);
        case "media": return e.putMedia(cmd.name, cmd.body===undefined?readFile("transfer"):decode(cmd.body)).then(name => ({ name }));
        case "import": {
          const data=cmd.body===undefined?readFile("transfer"):decode(cmd.body);
          return (cmd.format==="wgpkg"?e.importWgpkg(data):e.importAnki(data)).then(result => {
            this.session = undefined;
            return { message: `新增 ${result.knowledgePoints.added} 条笔记、${result.reviewItems.added} 张卡片、${result.media.added} 个附件，更新 ${result.knowledgePoints.updated} 条笔记`,
              warnings: result.warnings };
          }).catch(error => { e.reload(); throw error; });
        }
        case "export": {
          const options={deckId:cmd.deckId||undefined, includeScheduling:cmd.scheduling, includeMedia:cmd.media};
          const native=cmd.format==="wgpkg";
          const data=native?e.exportWgpkg({...options,scope:cmd.scheduling===false?"share":"backup"})
            .then(async file=>new Uint8Array(await file.arrayBuffer())):e.exportApkg(options);
          return data.then(bytes=>{
            const warnings=native?[]:e.lastExportWarnings;
            if(cmd.staged){writeFile("transfer",bytes);return {warnings}}
            return {body:encode(bytes),warnings};
          });
        }
        case "restore": {
          if (!e.undo()) throw Error("没有可撤销的操作");
          this.session = undefined;
          return this.home();
        }
        case "rename": e.renameDeck(cmd.deckId, cmd.name ?? ""); return this.home();
        case "deleteDeck": e.deleteDeck(cmd.deckId); this.session = undefined; return this.home();
        case "delete": case "unbury": {
          const item = e.getItemRow(cmd.id);
          if (!item) throw Error("未找到卡片");
          if (cmd.op === "delete") e.deleteKnowledgePoints([item.kp_id]);
          else e.unbury([item.id]);
          this.session = undefined;
          return this.home();
        }
        case "review": {
          if (!session?.itemId || session.token !== cmd.token) throw Error("卡片已切换");
          if (cmd.action === "bury") e.bury([session.itemId]);
          else if (cmd.action === "suspend") e.setSuspended([session.itemId], true);
          else if (cmd.action === "flag") e.setFlag([session.itemId], cmd.flag ?? 0);
          else throw Error("未知操作");
          return this.show(e.study(session.deckId), session.done);
        }
        case "create": {
          const name = cmd.name.split("::").map(s => s.trim()).filter(Boolean).join("::");
          if (!name) throw Error("请输入卡组名称");
          if (e.deckIdByName(name) !== undefined) throw Error("已有同名卡组");
          this.session = undefined;
          return this.home(e.createDeck(name));
        }
        case "save":
          e.db.transaction(() => this.save(cmd.card));
          this.session = undefined;
          return this.home();
        case "start": return this.show(e.study(cmd.deckId || null), 0);
        case "answer": {
          if (!session?.itemId || cmd.token !== session.token || ![1,2,3,4].includes(cmd.rating) ||
              !Number.isFinite(cmd.takenMs)) throw Error("评分已失效，请重新开始复习");
          return this.show(e.answer({ itemId: session.itemId, rating: cmd.rating, deckId: session.deckId,
            takenMs: cmd.takenMs, interaction:cmd.interaction }), session.done + 1);
        }
        case "undo": {
          if (!session?.done || !e.undoInfo()?.code.startsWith("answer-")) throw Error("没有可撤销的评分");
          const restored = e.undo({ deckId: session.deckId });
          if (!restored) throw Error("无法撤销评分");
          return this.show(restored.state, session.done - 1);
        }
        default: throw Error("未知操作");
      }
    } catch (error) {
      // A failed multi-step edit may have populated in-memory caches before rollback.
      e.reload();
      throw error;
    }
  }
}

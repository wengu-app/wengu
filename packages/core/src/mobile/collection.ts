import { Engine } from "../engine/engine.js";
import { stockNoteType } from "../engine/defaults.js";
import { FIELD_SEP } from "../engine/rows.js";
import { RATING_NAMES } from "../engine/scheduler.js";
import type { DeckNode, QueueCounts, Rating, StudyState } from "../types.js";
import { fixture } from "./fixture.js";

interface Edit {
  id: number;
  deckId: number;
  question: string;
  answer: string;
  note: string;
  suspended: boolean;
}

export type Command =
  | { op: "home" | "stats" | "undo" }
  | { op: "open"; testing?: boolean }
  | { op: "head"; body: string; previous?: Head }
  | { op: "browse"; deckId?: number; query?: string; offset?: number }
  | { op: "create"; name: string }
  | { op: "save"; card: Edit }
  | { op: "start"; deckId?: number }
  | { op: "answer"; token: number; rating: Rating; takenMs: number };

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

function fields(input: string[]) {
  const result = input.map(value => {
    if (/[\u0000\u001f]/.test(value)) throw Error("卡片包含不支持的控制字符");
    return value.trim().replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replace(/\r?\n/g, "<br>");
  });
  if (!result[0] || !result[1]) throw Error("请填写正面和背面");
  return result;
}

function content(raw: string[]) {
  return { question: text(raw[0]!), answer: text(raw[1]!), note: text(raw[2] ?? "") };
}

function label(value: string) {
  const units: Record<string, string> = { s: "秒", m: "分钟", h: "小时", d: "天", mo: "个月", y: "年" };
  return value.replace(/[a-z]+$/, unit => " " + units[unit]);
}

export class MobileCollection {
  private sequence = 0;
  private session?: { deckId: number | null; itemId: number | null; token: number; done: number };
  constructor(private readonly e: Engine) {}

  private initialize(testing: boolean) {
    const e = this.e;
    if (e.getMeta("mobileNoteType")) return;
    e.db.transaction(() => {
      const id = e.newId("note_types");
      const type = stockNoteType("basic", id, Math.floor(e.clock.now() / 1000));
      type.name = "温故 · 双面";
      type.fields.push({ ...type.fields[1]!, name: "Note", ord: 2 });
      type.templates[0]!.afmt += "{{#Note}}<br><br>{{Note}}{{/Note}}";
      e.saveNoteType(type);
      e.setMeta("mobileNoteType", id);
      if (testing) {
        for (const [name, notes] of Object.entries(fixture)) {
          const deckId = e.createDeck(name);
          e.addKnowledgePoints(notes.map(note => ({ noteTypeId: id, deckId, fields: fields(note) })));
        }
      } else if (!e.decks.size) e.createDeck("默认卡组");
    });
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
      return { id: d.id, name: d.name, counts: counts(d.counts), total: d.totalItems,
        cover, symbol: symbols[cover - 1] ?? "bookmark" };
    });
    return { decks, createdId, total: roots.reduce((n, d) => n + d.totalItems, 0), counts: counts(state.counts),
      question: state.card ? content(state.card.knowledgePoint.fields).question : null, nextDue: state.nextLearningDueAt };
  }

  private browse(deckId?: number, query = "", offset = 0) {
    const e = this.e;
    const page = e.search({ deckId: deckId ?? undefined, text: query, offset, limit: 100, sort: { by: "created", direction: "asc" } });
    const ids = page.rows.map(r => r.id);
    const now = e.timing();
    const cards = ids.length ? e.db.all<{id:number; deck_id:number; fields:string; queue:number; due:number}>(
      `SELECT i.id, i.deck_id, k.fields, i.queue, i.due FROM review_items i JOIN knowledge_points k ON k.id=i.kp_id
       WHERE k.id IN (${ids.map(() => "?").join(",")}) ORDER BY k.id,i.ord`, ids
    ).map(row => ({
      id: row.id, deckId: row.deck_id, ...content(row.fields.split(FIELD_SEP)), suspended: row.queue === -1,
      due: row.queue === 0 || (row.queue > 0 && row.due <= ([1, 4].includes(row.queue) ? now.nowMs / 1000 : now.today)),
    })) : [];
    const study = deckId ? e.study(deckId) : null;
    return { cards, total: page.total, nextDue: study?.nextLearningDueAt ?? null };
  }

  private save(card: Edit) {
    const e = this.e;
    const values = fields([card.question, card.answer, card.note]);
    const noteTypeId = e.getMeta<number>("mobileNoteType")!;
    if (!e.decks.has(card.deckId)) throw Error("未找到卡组");
    if (!card.id) {
      e.addKnowledgePoint({ deckId: card.deckId, noteTypeId, fields: values });
      return;
    }
    const row = e.getItemRow(card.id);
    if (!row || e.getKpRow(row.kp_id)?.note_type_id !== noteTypeId) throw Error("无法编辑这张卡片");
    if (e.getKpRow(row.kp_id)!.fields !== values.join(FIELD_SEP)) e.updateKnowledgePoint({ id: row.kp_id, fields: values });
    if (row.deck_id !== card.deckId) e.moveItems([card.id], card.deckId);
    if ((row.queue === -1) !== card.suspended) e.setSuspended([card.id], card.suspended);
  }

  private report() {
    const stats = this.e.stats({ historyDays: 112 });
    const since = stats.history[82]!.dayStartMs;
    const ratings = [0, 0, 0, 0];
    for (const [ease, count] of this.e.db.values(
      "SELECT ease,count(*) FROM revlog WHERE id >= ? AND ease BETWEEN 1 AND 4 GROUP BY ease", [since]
    )) ratings[Number(ease) - 1] = Number(count);
    const rate = stats.retention.last30Days.rate;
    return { today: stats.today.reviews, history: stats.history, ratings,
      month: ratings.reduce((a,b) => a+b, 0), retention: rate === null ? "—" : Math.round(100 * rate) + "%" };
  }

  private show(state: StudyState, done: number) {
    const c = state.card;
    const token = ++this.sequence;
    this.session = { deckId: state.deckId, itemId: c?.item.id ?? null, token, done };
    return { token, done, remaining: counts(state.counts).total, nextDue: state.nextLearningDueAt,
      canUndo: done > 0 && !!state.undoCode?.startsWith("answer-"),
      card: c ? { id: c.item.id, deckId: c.item.deckId, ...content(c.knowledgePoint.fields), suspended: false, due: true } : null,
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
        case "browse": return this.browse(cmd.deckId, cmd.query, cmd.offset);
        case "stats": return this.report();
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
        case "start": return this.show(e.study(cmd.deckId ?? null), 0);
        case "answer": {
          if (!session?.itemId || cmd.token !== session.token || ![1,2,3,4].includes(cmd.rating) ||
              !Number.isFinite(cmd.takenMs)) throw Error("评分已失效，请重新开始复习");
          return this.show(e.answer({ itemId: session.itemId, rating: cmd.rating, deckId: session.deckId,
            takenMs: cmd.takenMs }), session.done + 1);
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

/**
 * Runs agent tool calls (see tools.ts) against the collection. Pure logic over the client API, so it runs the same in
 * the app and in tests (over a Node engine).
 */
import type {
  DeckNode,
  Id,
  ItemDue,
  NoteType,
  VisualLibraryId,
  WorkInput, VisualBinding,
  WenguClient,
} from "@wengu/core";
import { checkArtifact, versions } from "@wengu/runtime";

import type { VisualVerifier } from "../card/verifyVisual.ts";
import { DESIGN_STYLES, formatDesignGuide, inspectCardDesign, type DesignStyle } from "./designGuide.ts";
import type { AgentClient } from "./tools.ts";

export type AgentDb = Pick<
  WenguClient,
  | "deckTree"
  | "createDeck"
  | "listNoteTypes"
  | "createStockNoteType"
  | "search"
  | "listWeakNotes"
  | "getKnowledgePoint"
  | "addKnowledgePoints"
  | "updateKnowledgePoint"
  | "listVisualCards" | "saveVisualWork" | "listVisualWorks" | "bindVisualCards" | "removeVisualCard" | "visualBlob"
>;

/** What a call changed, for the app to refresh and tell the user. */
export type AgentChange =
  /** `pending`: the notes were added suspended and wait for the user's review (their ids). */
  | { kind: "add"; count: number; deck: string; undoStepId: number; pending?: Id[] }
  | { kind: "update"; id: Id }
  | { kind: "deck"; name: string; created: boolean }
  | { kind: "visual-set"; noteId: Id; title: string; replaced: boolean; undoStepId: number | null }
  | { kind: "visual-remove"; noteId?: Id; count: number };

export interface AgentRunOptions {
  verifyVisual?: VisualVerifier;
  /** The user reviews new notes first: add_notes adds them suspended until the user accepts each one. */
  review?: boolean;
}

export interface AgentOutcome {
  result: unknown;
  change?: AgentChange;
  /** Note types were created (the app reloads its list). */
  structure?: boolean;
}

/** An error the agent can act on (bad input); its message is returned as the tool result. */
export class AgentInputError extends Error {}

const fail = (msg: string): never => {
  throw new AgentInputError(msg);
};

/** The tag every note an agent adds gets: agent::<client name>, lower-case, without spaces or ::. */
export function agentTag(client: AgentClient): string {
  const slug = client.name
    .trim()
    .toLowerCase()
    .replace(/::+/g, "-")
    .replace(/[\s"]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `agent::${slug || "unknown"}`;
}

const STOCK: Record<string, "basic" | "basic-reversed" | "cloze"> = {
  basic: "basic",
  "basic (and reversed card)": "basic-reversed",
  cloze: "cloze",
};

function obj(args: unknown): Record<string, unknown> {
  if (args === undefined || args === null) return {};
  if (typeof args !== "object" || Array.isArray(args)) fail("arguments must be an object");
  return args as Record<string, unknown>;
}

function str(v: unknown, name: string): string {
  if (typeof v !== "string" || !v.trim()) fail(`${name} must be a non-empty string`);
  return (v as string).trim();
}

function int(v: unknown, name: string): number {
  const n = typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) fail(`${name} must be a non-negative integer`);
  return n as number;
}

function tagList(v: unknown, name: string): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((t) => typeof t !== "string")) fail(`${name} must be an array of strings`);
  return (v as string[]).flatMap((t) => t.split(/\s+/)).filter(Boolean);
}

function flatDecks(tree: DeckNode[]): DeckNode[] {
  const out: DeckNode[] = [];
  const walk = (ds: DeckNode[]) => {
    for (const d of ds) {
      out.push(d);
      walk(d.children);
    }
  };
  walk(tree);
  return out;
}

async function findDeck(db: AgentDb, ref: unknown, name: string): Promise<DeckNode> {
  const decks = flatDecks(await db.deckTree());
  if (typeof ref === "number" || (typeof ref === "string" && /^\d+$/.test(ref.trim()))) {
    const id = Number(ref);
    const d = decks.find((x) => x.id === id);
    if (d) return d;
  }
  const want = str(ref, name).toLowerCase();
  const d = decks.find((x) => x.name.toLowerCase() === want);
  if (!d) fail(`no deck named "${String(ref)}"; existing decks: ${decks.map((x) => x.name).join(", ") || "none"}`);
  return d!;
}

async function noteTypeFor(db: AgentDb, ref: unknown): Promise<{ nt: NoteType; created: boolean }> {
  const types = await db.listNoteTypes();
  const wanted = ref === undefined || ref === null || ref === "" ? "Basic" : ref;
  if (typeof wanted === "number" || /^\d+$/.test(String(wanted).trim())) {
    const nt = types.find((t) => t.id === Number(wanted));
    if (nt) return { nt, created: false };
  }
  const name = String(wanted).trim().toLowerCase();
  const found = types.find((t) => t.name.toLowerCase() === name);
  if (found) return { nt: found, created: false };
  const stock = STOCK[name];
  if (!stock) fail(`no note type "${String(wanted)}"; existing: ${types.map((t) => t.name).join(", ") || "none"}`);
  const id = await db.createStockNoteType(stock!);
  const nt = (await db.listNoteTypes()).find((t) => t.id === id);
  if (!nt) throw new Error("the new note type is missing");
  return { nt, created: true };
}

/** Field values in note-type order: from an array (as is) or an object by field name (others keep `base`). */
function fieldValues(nt: NoteType, input: unknown, base: string[], where: string): string[] {
  const names = nt.fields.map((f) => f.name);
  if (Array.isArray(input)) {
    if (input.some((v) => typeof v !== "string")) fail(`${where}fields must be strings`);
    if (input.length > names.length) fail(`${where}${input.length} fields given, "${nt.name}" has ${names.length}: ${names.join(", ")}`);
    return names.map((_, i) => (input[i] as string | undefined) ?? base[i] ?? "");
  }
  if (!input || typeof input !== "object") fail(`${where}fields must be an object (by field name) or an array`);
  const out = names.map((_, i) => base[i] ?? "");
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    let i = names.indexOf(k);
    if (i < 0) i = names.findIndex((n) => n.toLowerCase() === k.toLowerCase());
    if (i < 0) fail(`${where}"${nt.name}" has no field "${k}"; its fields are ${names.join(", ")}`);
    if (typeof v !== "string") fail(`${where}field "${k}" must be a string`);
    out[i] = v as string;
  }
  return out;
}

const dueText = (d: ItemDue): string | number => (d.kind === "new" ? "new" : new Date(d.at).toISOString());

function binding(args:Record<string,unknown>):VisualBinding{
  const props=obj(args.props);
  if(new TextEncoder().encode(JSON.stringify(props)).length>65536)fail("props exceed 64 KiB");
  return {kpId:int(args.noteId,"noteId"),ord:int(args.ord??0,"ord"),props,
    groupKey:args.groupKey?str(args.groupKey,"groupKey"):null,
    pinnedBundleId:args.pinnedBundleId?str(args.pinnedBundleId,"pinnedBundleId"):undefined};
}

export async function runAgentTool(
  db: AgentDb,
  tool: string,
  rawArgs: unknown,
  client: AgentClient,
  options: AgentRunOptions = {},
): Promise<AgentOutcome> {
  const args = obj(rawArgs);
  switch (tool) {
    case "list_decks": {
      const decks = flatDecks(await db.deckTree());
      return {
        result: decks
          .filter((d) => d.kind === "normal")
          .map((d) => ({ id: d.id, name: d.name, cards: d.totalItems, dueToday: d.counts })),
      };
    }

    case "list_note_types": {
      const types = await db.listNoteTypes();
      return {
        result: types.map((t) => ({
          id: t.id,
          name: t.name,
          kind: t.kind,
          fields: t.fields.map((f) => f.name),
          templates: t.templates.map((x) => x.name),
        })),
      };
    }

    case "search_notes": {
      const limit = args["limit"] === undefined ? 20 : Math.min(200, Math.max(1, int(args["limit"], "limit")));
      const offset = args["offset"] === undefined ? 0 : int(args["offset"], "offset");
      const tags = tagList(args["tags"], "tags");
      const text = args["text"] === undefined ? "" : String(args["text"]);
      const deck = args["deck"] === undefined ? undefined : await findDeck(db, args["deck"], "deck");
      const decks = new Map(flatDecks(await db.deckTree()).map((d) => [d.id, d.name]));
      const page = await db.search({ text, ...(deck ? { deckId: deck.id } : {}), ...(tags.length ? { tags } : {}), limit, offset });
      return {
        result: {
          total: page.total,
          offset: page.offset,
          notes: page.rows.map((r) => ({
            id: r.id,
            noteType: r.noteTypeName,
            first: r.sortField,
            tags: r.tags,
            decks: r.deckIds.map((id) => decks.get(id) ?? id),
            cards: r.itemCount,
          })),
        },
      };
    }

    case "get_note": {
      const id = int(args["id"], "id");
      const [kp, visuals] = await Promise.all([db.getKnowledgePoint(id), db.listVisualCards(id)]);
      if (!kp) fail(`no note ${String(args["id"])}`);
      const k = kp!;
      const includeSource = args["includeSource"] === true;
      return {
        result: {
          id: k.id,
          noteType: k.noteType.name,
          fields: Object.fromEntries(k.fieldNames.map((n, i) => [n, k.fields[i] ?? ""])),
          tags: k.tags,
          createdAt: new Date(k.createdAt).toISOString(),
          modifiedAt: new Date(k.modifiedAt).toISOString(),
          visualCards: await Promise.all(visuals.map(async v=>({...v,...(includeSource?{html:await (await db.visualBlob(v.entryHash))?.text()}:{} )}))),
          cards: k.items.map((it) => ({
            id: it.id,
            template: k.noteType.kind === "cloze" ? `c${it.ord + 1}` : (k.noteType.templates[it.ord]?.name ?? `#${it.ord + 1}`),
            deck: k.deckNames[it.deckId] ?? it.deckId,
            state: it.state,
            status: it.status,
            due: dueText(it.due),
            reviews: it.reps,
            lapses: it.lapses,
          })),
        },
      };
    }

    case "create_deck": {
      const name = str(args["name"], "name");
      const before = new Set(flatDecks(await db.deckTree()).map((d) => d.id));
      const id = await db.createDeck(name);
      const deck = flatDecks(await db.deckTree()).find((d) => d.id === id);
      const created = !before.has(id);
      return { result: { id, name: deck?.name ?? name, created }, change: { kind: "deck", name: deck?.name ?? name, created } };
    }

    case "add_notes": {
      const notes = args["notes"];
      if (!Array.isArray(notes) || notes.length === 0) fail("notes must be a non-empty array");
      if ((notes as unknown[]).length > 500) fail("at most 500 notes per call");
      const { nt, created } = await noteTypeFor(db, args["noteType"]);
      const tag = agentTag(client);
      const inputs = (notes as unknown[]).map((n, i) => {
        const where = `notes[${i}]: `;
        if (!n || typeof n !== "object" || Array.isArray(n)) fail(`${where}must be an object with fields`);
        const note = n as Record<string, unknown>;
        const fields = fieldValues(nt, note["fields"], [], where);
        if (fields.every((f) => !f.trim())) fail(`${where}all fields are empty`);
        const tags = [...new Set([...tagList(note["tags"], `${where}tags`), tag])];
        return { fields, tags };
      });
      // The deck is created only once the notes are known to be valid. It is created right away even when the
      // notes wait for review, so the agent can keep using it.
      let deck: DeckNode;
      const ref = args["deck"];
      try {
        deck = await findDeck(db, ref, "deck");
      } catch (e) {
        if (!(e instanceof AgentInputError) || typeof ref !== "string" || /^\d+$/.test(ref.trim())) throw e;
        const id = await db.createDeck(str(ref, "deck"));
        deck = flatDecks(await db.deckTree()).find((d) => d.id === id)!;
      }
      const review = options.review === true;
      let batch;
      try {
        batch = await db.addKnowledgePoints(
          inputs.map((x) => ({ noteTypeId: nt.id, deckId: deck.id, fields: x.fields, tags: x.tags, ...(review ? { suspended: true } : {}) })),
        );
      } catch (e) {
        // the engine's message names the note (e.g. "knowledge point 2: … no review items")
        throw new AgentInputError(e instanceof Error ? e.message : String(e));
      }
      const ids = batch.added.map((r) => r.id);
      return {
        result: {
          deck: { id: deck.id, name: deck.name },
          noteType: nt.name,
          tag,
          added: batch.added.map((r) => ({ id: r.id, cards: r.itemIds.length })),
          review: review ? "pending" : "accepted",
          ...(review
            ? {
                note: "The user reviews these notes in Wengu before studying them: they stay suspended until accepted, and rejected ones are deleted. You can still update them or attach visual cards meanwhile.",
              }
            : {}),
        },
        change: { kind: "add", count: batch.added.length, deck: deck.name, undoStepId: batch.undoStepId!, ...(review ? { pending: ids } : {}) },
        structure: created,
      };
    }

    case "update_note": {
      const id = int(args["id"], "id");
      const kp = await db.getKnowledgePoint(id);
      if (!kp) fail(`no note ${id}`);
      if (args["fields"] === undefined && args["tags"] === undefined) fail("give fields and/or tags to change");
      const fields = args["fields"] === undefined ? undefined : fieldValues(kp!.noteType, args["fields"], kp!.fields, "");
      const tags = args["tags"] === undefined ? undefined : tagList(args["tags"], "tags");
      const r = await db.updateKnowledgePoint({ id, ...(fields ? { fields } : {}), ...(tags ? { tags } : {}) });
      return { result: { id, addedCards: r.addedItemIds.length }, change: { kind: "update", id } };
    }

    case "list_weak_notes": {
      const deck = args["deck"] === undefined ? undefined : await findDeck(db, args["deck"], "deck");
      const limit = args["limit"] === undefined ? 20 : Math.min(200, Math.max(1, int(args["limit"], "limit")));
      const minLapses = args["minLapses"] === undefined ? undefined : int(args["minLapses"], "minLapses");
      let minDifficulty: number | undefined;
      if (args["minDifficulty"] !== undefined) {
        const d = args["minDifficulty"];
        if (typeof d !== "number" || !Number.isFinite(d) || d < 1 || d > 10) fail("minDifficulty must be between 1 and 10");
        minDifficulty = d as number;
      }
      let hasVisual: boolean | undefined;
      const rawHasVisual = args["hasVisual"];
      if (rawHasVisual !== undefined) {
        if (typeof rawHasVisual !== "boolean") fail("hasVisual must be a boolean");
        hasVisual = rawHasVisual as boolean;
      }
      const notes = await db.listWeakNotes({
        ...(deck ? { deckId: deck.id } : {}),
        ...(minLapses !== undefined ? { minLapses } : {}),
        ...(minDifficulty !== undefined ? { minDifficulty } : {}),
        ...(hasVisual !== undefined ? { hasVisual } : {}),
        limit,
      });
      return { result: { total: notes.length, notes } };
    }

    case "get_card_design_guide": {
      const rawStyle = args["style"] === undefined ? "all" : str(args["style"], "style").toLowerCase();
      if (!(DESIGN_STYLES as readonly string[]).includes(rawStyle)) {
        fail(`style must be one of: ${DESIGN_STYLES.join(", ")}`);
      }
      const style = rawStyle as DesignStyle;
      return {
        result: {
          uri: "wengu://guide/card-design",
          style,
          guide: formatDesignGuide(style),
        },
      };
    }

    case "list_visual_works":{
      const q=String(args.query??"").toLowerCase();
      return {result:(await db.listVisualWorks()).filter(w=>(w.title+" "+JSON.stringify(w.propsHint)).toLowerCase().includes(q))};
    }
    case "get_visual_work":{
      const work=(await db.listVisualWorks()).find(w=>w.workId===args.workId)??fail("Unknown work");
      return {result:{...work,html:await (await db.visualBlob(work.entryHash))?.text()}};
    }
    case "bind_visual_cards":{
      const workId=str(args.workId,"workId");
      if(!Array.isArray(args.cards)||!args.cards.length)return fail("Expected cards");
      const links=args.cards.map(c=>binding(obj(c)));
      const bound=await db.bindVisualCards(workId,links);
      return {result:{bound},change:{kind:"update",id:links[0]!.kpId}};
    }
    case "create_visual_work":
    case "update_visual_work":
    case "create_artifact_card":{
      const html=str(args.html,"html"), checked=checkArtifact(html);
      if(!checked.ok)fail("blocked-api: "+checked.errors.join(", "));
      const old=tool==="update_visual_work"?(await db.listVisualWorks()).find(w=>w.workId===args.workId)??fail("Unknown work"):undefined;
      const title=str(args.workTitle??args.title??old?.title??args.front??"Artifact","title").slice(0,200);
      const assets:NonNullable<WorkInput["assets"]>=Object.create(null);
      for(const [key,raw] of Object.entries(obj(args.assets))){
        const item=obj(raw);
        assets[key]={mime:str(item.mime,"mime"),data:Uint8Array.from(atob(str(item.base64,"base64")),c=>c.charCodeAt(0))};
      }
      const names=args.libraries??[];
      if(!Array.isArray(names)||names.some(k=>!Object.entries(versions).some(([id,v])=>k===id||k===id+"@"+v)))return fail("Unsupported library");
      const libraries=[...new Set([...names,...checked.libraries])] as VisualLibraryId[];
      const input:WorkInput={workId:old?.workId,title,html,assets,libraries,propsHint:obj(args.propsHint??old?.propsHint),capabilities:obj(args.capabilities??old?.capabilities)};
      await options.verifyVisual?.({...input,props:obj(args.props??args.propsHint)});
      const hints=inspectCardDesign(html);
      const hintField=hints.length?{designHints:hints}:{};
      if(tool!=="create_artifact_card"){
        const work=await db.saveVisualWork(input);
        return {result:{...work,...hintField},change:{kind:"update",id:0}};
      }
      const link=binding({...args,noteId:args.noteId??0});
      let created:AgentOutcome|undefined;
      if(args.noteId===undefined){
        if(link.ord||link.pinnedBundleId)fail("New cards require ord 0 and follow their work");
        created=await runAgentTool(db,"add_notes",{deck:args.deck??"Default",noteType:"Basic",notes:[{fields:[str(args.front,"front"),str(args.back,"back")],tags:args.tags}]},client,options);
        link.kpId=(created.result as {added:{id:number}[]}).added[0]!.id;
      }
      const noteId=link.kpId;
      if(!(await db.getKnowledgePoint(noteId))?.items.some(it=>it.ord===link.ord))fail("Unknown card ordinal");
      const replaced=(await db.listVisualCards(noteId)).some(c=>c.ord===link.ord);
      const work=await db.saveVisualWork(input);
      await db.bindVisualCards(work.workId,[link]);
      return {result:{...work,noteId,ord:link.ord,verified:true,replaced,...hintField},structure:created?.structure,
        change:created?.change??{kind:"visual-set",noteId,title,replaced,undoStepId:null}};
    }
    case "remove_visual_card":{
      const noteId=int(args.noteId,"noteId");
      const removed=await db.removeVisualCard(noteId,int(args.ord??0,"ord"));
      return {result:{removed},change:removed?{kind:"visual-remove",noteId,count:removed}:undefined};
    }

    default:
      return fail(`unknown tool ${tool}`);
  }
}

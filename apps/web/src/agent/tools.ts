/**
 * The tools that local agents (Claude Code, Codex, …) get through the desktop app's MCP bridge.
 *
 * Plain data only: `apps/desktop/scripts/build-mcp.mjs` embeds this list into the standalone `wengu-mcp` Go binary to
 * answer `tools/list` without the app, and the app runs the calls (`run.ts`). Names and schemas are the contract with agents; change them with care.
 */

export interface AgentToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false };
}

const read = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
/** `destructive`: the call can overwrite or remove what the user already has. */
const write = (idempotent: boolean, destructive = false) => ({ readOnlyHint: false, destructiveHint: destructive, idempotentHint: idempotent, openWorldHint: false }) as const;

const fieldsSchema = {
  description:
    "Field contents as HTML, either an object keyed by field name (see list_note_types; unknown names are an error, missing ones stay empty) or an array in field order.",
  oneOf: [
    { type: "object", additionalProperties: { type: "string" } },
    { type: "array", items: { type: "string" } },
  ],
};

const tagsSchema = {
  type: "array",
  items: { type: "string" },
  description: "Tags (no spaces; use :: for hierarchy, e.g. biology::cells).",
};

const string={type:"string"}, object={type:"object"}, integer={type:"integer",minimum:0};
const binding={noteId:integer,ord:integer,props:object,groupKey:string,pinnedBundleId:string};
const work={
  html:{type:"string",description:"Offline single HTML document. window.wengu provides phase, theme, props, note, random(), assetUrl(name), assetBytes(name), onPhaseChange, onThemeChange, requestReveal and reportInteraction. Use inline CSS and JS. No network. For grading, opt into capabilities.autoRate and call wengu.reportInteraction({outcome:'correct', autoRate:true}) during a review question. Use outcome 'incorrect' for a failed attempt."},
  libraries:{type:"array",items:string,description:"three, d3 or katex (optional exact version suffix)."},
  assets:{type:"object",additionalProperties:{type:"object",properties:{base64:string,mime:string},required:["base64","mime"]}},
  capabilities:{type:"object",properties:{autoRate:{type:"boolean"},preferredHeight:integer,capturesKeys:{type:"array",items:string}}},
  propsHint:object,
};
function artifactTool(name:string,description:string,properties:Record<string,unknown>,required:string[],annotations:AgentToolDef["annotations"]=write(false)):AgentToolDef{
  return {name,title:name.replaceAll("_"," "),description,inputSchema:{type:"object",properties,required,additionalProperties:false},annotations};
}
export const AGENT_TOOLS: AgentToolDef[] = [
  {
    name: "list_decks",
    title: "List decks",
    description: "Lists every deck in the user's Wengu (温故) collection with its id, full name (sub-decks separated by ::), number of cards and what is due today.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: read,
  },
  {
    name: "list_note_types",
    title: "List note types",
    description:
      'Lists note types (Anki "models"): their fields in order and card templates. A note of a type with two templates makes two review cards. "Cloze" types use {{c1::hidden text}} in their first field.',
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: read,
  },
  {
    name: "search_notes",
    title: "Search notes",
    description:
      "Searches notes (knowledge points) by text, deck and tags; use it to avoid adding duplicates. Returns each note's id, note type, first field as plain text, tags and decks.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Words that must all appear in the note's fields (case-insensitive, HTML ignored)." },
        deck: { type: "string", description: "Deck name (including its sub-decks) or numeric id." },
        tags: { type: "array", items: { type: "string" }, description: "Tags that must all be present (a tag also matches its children)." },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 20." },
        offset: { type: "integer", minimum: 0 },
      },
      additionalProperties: false,
    },
    annotations: read,
  },
  {
    name: "get_note",
    title: "Get a note",
    description:
      "Returns one note with all its fields (by name), tags, note type, attached interactive visual cards (`visualCards`), and its review cards (deck, state, due).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "integer" },
        includeSource: { type: "boolean", description: "When true, include full Artifact `html` and `props` of each visual card." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: read,
  },
  {
    name: "create_deck",
    title: "Create a deck",
    description: "Creates a deck (and missing parents for names like Parent::Child). Returns the existing deck if one has that name.",
    inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false },
    annotations: write(true),
  },
  {
    name: "add_notes",
    title: "Add notes",
    description:
      "Adds notes to a deck; Wengu makes their review cards and schedules them with FSRS. All notes are added in one step (the user can undo the whole batch), and nothing is added if one is invalid. " +
      "Fields are HTML. The app is offline: images or scripts from the web do not load. Every note also gets a tag naming the agent (agent::<name>) so the user can find what agents made. " +
      'By default the user reviews agent notes before studying them: the result says review "pending", the notes stay suspended until the user accepts each one, and rejected ones are deleted. A missing deck is still created at once. ' +
      'The user can choose in Wengu\'s settings to accept agent notes directly (review "accepted").',
    inputSchema: {
      type: "object",
      properties: {
        deck: { type: "string", description: "Deck name (created if missing; Parent::Child for sub-decks) or numeric id." },
        noteType: {
          type: "string",
          description: 'Note type name or numeric id (default "Basic": fields Front, Back). "Basic", "Basic (and reversed card)" and "Cloze" are created if the collection lacks them.',
        },
        notes: {
          type: "array",
          minItems: 1,
          maxItems: 500,
          items: {
            type: "object",
            properties: { fields: fieldsSchema, tags: tagsSchema },
            required: ["fields"],
            additionalProperties: false,
          },
        },
      },
      required: ["deck", "notes"],
      additionalProperties: false,
    },
    annotations: write(false),
  },
  {
    name: "update_note",
    title: "Update a note",
    description: "Changes a note's fields (only the ones given, by name or a full array) and/or replaces its tags. Review history is kept. The user can undo it.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "integer" }, fields: fieldsSchema, tags: tagsSchema },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: write(true, true),
  },
  {
    name: "list_weak_notes",
    title: "List weak notes / leeches",
    description:
      "Finds notes the learner repeatedly forgets or finds hard (high lapses, high FSRS difficulty, or tagged `leech`), " +
      "along with whether they already have an interactive visual card (`hasVisual`). Use this to target weak points for visual enhancement.",
    inputSchema: {
      type: "object",
      properties: {
        deck: { type: "string", description: "Filter by deck name (including sub-decks) or numeric id." },
        minLapses: { type: "integer", minimum: 0, description: "Minimum lapses count (default 2)." },
        minDifficulty: { type: "number", minimum: 1, maximum: 10, description: "Minimum FSRS difficulty 1-10 (default 7.5)." },
        hasVisual: { type: "boolean", description: "Filter to notes that already do (true) or do not yet (false) have a visual card." },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Maximum results (default 20)." },
      },
      additionalProperties: false,
    },
    annotations: read,
  },
  artifactTool(
    "get_card_design_guide",
    "Returns Wengu's visual card design guide: host --wg-* theme tokens, framed-canvas layout rules, seamless paper vs. custom-stage patterns, and reference skeletons. Call once before authoring your first interactive HTML card.",
    {
      style: {
        type: "string",
        enum: ["all", "paper", "stage", "3d"],
        description: 'Section to return: "paper" (seamless editorial), "stage" (custom-themed game/arena), "3d" (Three.js/GLB), or "all" (default).',
      },
    },
    [],
    read,
  ),
  artifactTool(
    "create_artifact_card",
    "Call get_card_design_guide once before authoring your first visual card. Attach an interactive HTML Artifact to noteId and ord, or create one Basic note using front, back and deck.",
    {...work,...binding,workTitle:string,front:string,back:string,deck:string,tags:{type:"array",items:string}},
    ["html"],
    // Replaces a visual card already bound to noteId and ord.
    write(false, true),
  ),
  artifactTool(
    "create_visual_work",
    "Call get_card_design_guide once before authoring your first visual card. Create reusable offline HTML and return workId and bundleId.",
    {...work,title:string},
    ["title","html"],
  ),
  artifactTool("update_visual_work","Publish a new bundle for all unpinned cards. Supply the complete HTML and assets.",{...work,title:string,workId:string},["workId","html"],write(false,true)),
  artifactTool("bind_visual_cards","Bind one or more notes by ordinal, with individual props.",{workId:string,cards:{type:"array",minItems:1,items:{type:"object",properties:binding,required:["noteId"]}}},["workId","cards"],write(false,true)),
  artifactTool("list_visual_works","Search reusable works by title and props hint.",{query:string},[],read),
  artifactTool("get_visual_work","Read work metadata and HTML.",{workId:string},["workId"],read),
  artifactTool("remove_visual_card","Remove only this binding. Text and review history are retained.",{noteId:integer,ord:integer},["noteId"],write(false,true)),
];

export const AGENT_TOOL_NAMES = new Set(AGENT_TOOLS.map((t) => t.name));

/** Server instructions shown to agents when they connect. */
export const AGENT_INSTRUCTIONS =
  "Wengu (温故) is the user's spaced-repetition app (compatible with Anki). These tools read and write the collection in the running desktop app.\n" +
  "- Before adding notes, call list_note_types to check fields and search_notes to avoid duplicates. Keep each note focused on one fact; use Cloze ({{c1::…}}) for in-sentence recall.\n" +
  "- Agent-added notes usually wait in Wengu's review queue before study; tell the user to accept them there.\n" +
  "- Before creating your first interactive visual card, call get_card_design_guide (or read resource wengu://guide/card-design).\n" +
  "- Visual card essentials: Wengu already draws the rounded card frame, top bar, and bottom Reveal/rating dock—never nest an outer card frame or duplicate Reveal/rating buttons.\n" +
  "- Use --wg-* host theme tokens (warm paper / matte charcoal) by default so cards blend seamlessly; for games or dark scenes, paint your custom theme full-bleed on body.\n" +
  "- Never spoil the answer in question phase; use wengu.onPhaseChange to reveal explanations in place, and always keep the text front/back self-contained.";

/** Who is calling: the agent's MCP clientInfo. */
export interface AgentClient {
  name: string;
  title?: string;
  version?: string;
}

/** A call relayed from `wengu-mcp` to the app. */
export interface AgentCall {
  id: number;
  tool: string;
  args: unknown;
  client: AgentClient;
}

/** The outcome of a call, without its id. */
export type AgentAnswer = { ok: true; result: unknown } | { ok: false; error: string };
export type AgentReply = { id: number } & AgentAnswer;

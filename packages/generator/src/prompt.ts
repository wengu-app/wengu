/**
 * The generation prompt. The system part is identical for every call (contract, libraries, sandbox rules, tokens,
 * teaching guidance, output format) so the provider can cache it; the knowledge point goes in the user message.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type {Mode} from './types.ts';
import { loadLibraries, RUNTIME_ROOT } from './libraries.ts';
import type { Message } from './provider/types.ts';
import type { Finding, KnowledgePoint, ModelOutput } from './types.ts';

/** The runtime's contract file, verbatim. It is written to be pasted into a prompt. */
export function contractText(): string {
  return readFileSync(path.join(RUNTIME_ROOT, 'src/component-api.ts'), 'utf8');
}

/** Single-source visual card design guide shared with MCP agents. */
export function designGuideText(): string {
  return readFileSync(path.join(RUNTIME_ROOT, 'card-design.md'), 'utf8')
    .replace(/<!--\s*section:[a-z0-9-]+\s*-->/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function librariesText(): string {
  const libs = loadLibraries();
  const three = libs.three!;
  const addons = Object.keys(three.modules)
    .filter((s) => s !== 'three')
    .sort();
  return [
    `- three ${three.version}: \`import * as THREE from 'three'\`. WebGL2. Addons, each importable by exactly this specifier:`,
    ...addons.map((a) => `    '${a}'`),
    `- d3 ${libs.d3!.version}: \`import * as d3 from 'd3'\` (the full d3 namespace: selection, scales, shapes, transitions, force, hierarchy, drag, zoom, ...).`,
    `- katex ${libs.katex!.version}: \`import katex from 'katex'\`; \`katex.render(tex, element, { throwOnError: false })\` or \`katex.renderToString(...)\`. Its CSS and fonts are injected for you.`,
    '- No library at all: plain DOM, SVG, Canvas 2D and Web Animations are always available and often the best choice.',
    'Nothing else can be imported: no other packages, no URLs, no relative paths. Import specifiers must match exactly.',
  ].join('\n');
}

export function systemPrompt(){
  return `Create one offline HTML Artifact. Return JSON with title, design, source (complete HTML with inline CSS and scripts), reviewTest.
The runtime provides window.wengu, as defined below. Follow the Wengu Visual Card Design Guide closely.
In review mode, include two paths calling wengu.reportInteraction with correct or incorrect after a user action.
Provide reviewTest.correct and reviewTest.incorrect arrays of concrete steps targeting your controls.

${designGuideText()}

${contractText()}
${librariesText()}`;
}

export function userPrompt(kp: KnowledgePoint, modes: Mode[]): string {
  const data = {
    id: kp.id,
    title: kp.title,
    subject: kp.subject,
    language: kp.language ?? 'zh-CN',
    content: kp.content,
    sources: kp.sources ?? [],
  };
  return `Knowledge point:
\`\`\`json
${JSON.stringify(data, null, 2)}
\`\`\`

Modes to implement: ${modes.map((m) => `"${m}"`).join(', ')}.
Write the component.`;
}

export function repairPrompt(findings: Finding[], attempt: number): string {
  const lines = findings.map((f) => `- [${f.stage}${f.where ? ` · ${f.where}` : ''}] ${f.code}: ${f.message}`);
  return `The self-check of attempt ${attempt} failed with these findings:
${lines.join('\n')}

Fix every finding. Keep what works; change what is needed (a different approach is fine if the current one cannot be
made to work). Return the complete output again, with the full HTML.`;
}

/** Conversation for an attempt: the task, plus (for a repair) the previous output and its findings. */
export function buildMessages(
  kp: KnowledgePoint,
  modes: Mode[],
  previous?: { output: ModelOutput | string; findings: Finding[]; attempt: number; earlier?: Finding[] },
): Message[] {
  const msgs: Message[] = [{ role: 'user', content: userPrompt(kp, modes) }];
  if (previous) {
    const prevText = typeof previous.output === 'string' ? previous.output : JSON.stringify(previous.output);
    msgs.push({ role: 'assistant', content: prevText });
    let text = repairPrompt(previous.findings, previous.attempt);
    if (previous.earlier?.length) {
      text += `\n\nEarlier attempts also failed on: ${[...new Set(previous.earlier.map((f) => f.code))].join(', ')}. Don't reintroduce those.`;
    }
    msgs.push({ role: 'user', content: text });
  }
  return msgs;
}

const nullable = (t: string) => ({ type: [t, 'null'] });

const STEP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['action', 'selector', 'x', 'y', 'x2', 'y2', 'value'],
  properties: {
    action: { type: 'string', enum: ['click', 'clickAt', 'fill', 'press', 'drag', 'wait'] },
    selector: nullable('string'),
    x: nullable('number'),
    y: nullable('number'),
    x2: nullable('number'),
    y2: nullable('number'),
    value: nullable('string'),
  },
};

export const OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'design', 'source', 'reviewTest'],
  properties: {
    title: { type: 'string' },
    design: { type: 'string' },
    source: { type: 'string' },
    reviewTest: {
      anyOf: [
        {
          type: 'object',
          additionalProperties: false,
          required: ['correct', 'incorrect'],
          properties: {
            correct: { type: 'array', items: STEP_SCHEMA },
            incorrect: { type: 'array', items: STEP_SCHEMA },
          },
        },
        { type: 'null' },
      ],
    },
  },
};

import {checkArtifact,type LibraryId} from '@wengu/runtime';
import type {Mode,ComponentManifest} from './types.ts';
import type { Candidate, Finding, KnowledgePoint, ModelOutput, ReviewStep, ReviewTest } from './types.ts';

const err = (code: string, message: string): Finding => ({ stage: 'static', severity: 'error', code, message });
const warn = (code: string, message: string): Finding => ({ stage: 'static', severity: 'warning', code, message });

// ------------------------------------------------------------------------------------------ model output

export function parseModelOutput(text: string): { ok: true; value: ModelOutput } | { ok: false; finding: Finding } {
  const fail = (message: string): { ok: false; finding: Finding } => ({
    ok: false,
    finding: { stage: 'parse', severity: 'error', code: 'output-invalid', message },
  });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    // Tolerate a fenced block around the JSON.
    const m = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
    try {
      raw = m ? JSON.parse(m[1]!) : undefined;
    } catch {
      raw = undefined;
    }
    if (raw === undefined) return fail(`output is not JSON: ${(e as Error).message}`);
  }
  if (typeof raw !== 'object' || raw === null) return fail('output is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.source !== 'string' || !o.source.trim()) return fail('output.source missing or empty');
  if (typeof o.title !== 'string' || !o.title.trim()) return fail('output.title missing');
  const reviewTest = o.reviewTest === null || o.reviewTest === undefined ? null : (o.reviewTest as ReviewTest);
  return {
    ok: true,
    value: { title: o.title.trim(), design: typeof o.design === 'string' ? o.design : '', source: o.source, reviewTest },
  };
}

// ------------------------------------------------------------------------------------------ manifest

export function manifestId(kpId: string): string {
  const slug = kpId
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/[.-]{2,}/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  return `gen.${slug || 'component'}`.slice(0, 128).replace(/[.-]+$/, '');
}

export function buildManifest(kp: KnowledgePoint, title: string, modes: Mode[], libraries: LibraryId[]): ComponentManifest {
  return {
    id: manifestId(kp.id),
    title: title.slice(0, 200),
    apiVersion: 2,
    libraries,
    knowledgePoints: [kp.id],
    sources: kp.sources ?? [],
    modes: [...modes],
  };
}

// ------------------------------------------------------------------------------------------ module checks

interface StaticCheckOptions {modes:Mode[];allowed:Map<string,LibraryId>}
export function analyzeModule(html:string,allowed:Map<string,LibraryId>){
  const {errors,libraries}=checkArtifact(html);
  if(!/<[a-z]/i.test(html))errors.push("Expected an HTML document");
  for(const id of libraries)if(!allowed.has(id))errors.push("Unavailable library "+id);
  return {info:{imports:libraries},findings:errors.map(e=>err("invalid-artifact",e))};
}
function checkStep(s: ReviewStep, i: number, which: string): string | null {
  const at = `${which}[${i}]`;
  const frac = (v: number | null) => typeof v === 'number' && v >= 0 && v <= 1;
  switch (s.action) {
    case 'click':
      return s.selector ? null : `${at}: click needs a selector`;
    case 'fill':
      return s.selector && s.value !== null ? null : `${at}: fill needs selector and value`;
    case 'clickAt':
      return frac(s.x) && frac(s.y) ? null : `${at}: clickAt needs x, y in [0,1]`;
    case 'drag':
      return frac(s.x) && frac(s.y) && frac(s.x2) && frac(s.y2) ? null : `${at}: drag needs x, y, x2, y2 in [0,1]`;
    case 'press':
      return s.value ? null : `${at}: press needs a key in value`;
    case 'wait':
      return s.value && Number(s.value) >= 0 && Number(s.value) <= 5000 ? null : `${at}: wait needs value 0..5000 (ms)`;
    default:
      return `${at}: unknown action ${String((s as { action: unknown }).action)}`;
  }
}

/** All static checks. Returns the candidate (with its manifest) when nothing blocks. */
export function staticCheck(
  kp: KnowledgePoint,
  output: ModelOutput,
  opts: StaticCheckOptions,
): { candidate: Candidate | null; findings: Finding[] } {
  const { info, findings } = analyzeModule(output.source, opts.allowed);
  const libraries = [...new Set((info?.imports ?? []).map((s) => opts.allowed.get(s)).filter((x): x is LibraryId => !!x))];
  const manifest = buildManifest(kp, output.title, opts.modes, libraries);
  if (opts.modes.includes('review')) {
    if (!/reportInteraction/.test(output.source)) findings.push(err('no-submit-result', 'review mode is requested but the module never calls wengu.reportInteraction'));
    const rt = output.reviewTest;
    if (!rt || !Array.isArray(rt.correct) || !Array.isArray(rt.incorrect) || rt.correct.length === 0 || rt.incorrect.length === 0) {
      findings.push(err('review-test-missing', 'reviewTest must give non-empty `correct` and `incorrect` step lists'));
    } else {
      const problems = [
        ...rt.correct.map((s, i) => checkStep(s, i, 'correct')),
        ...rt.incorrect.map((s, i) => checkStep(s, i, 'incorrect')),
      ].filter((x): x is string => !!x);
      for (const p of problems) findings.push(err('review-test-invalid', p));
    }
  }
  const blocking = findings.some((f) => f.severity === 'error');
  return {
    candidate: blocking ? null : { manifest, source: output.source, design: output.design, reviewTest: output.reviewTest },
    findings,
  };
}

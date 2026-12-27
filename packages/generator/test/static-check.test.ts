import { describe, expect, it } from 'vitest';
import { allowedSpecifiers } from '../src/libraries.ts';
import { analyzeModule, manifestId, parseModelOutput, staticCheck } from '../src/static-check.ts';
import type { KnowledgePoint, ModelOutput, ReviewStep } from '../src/types.ts';

const allowed = allowedSpecifiers();
const kp: KnowledgePoint = { id: 'test.angles', title: '角', subject: '数学', content: '...' };
const good = `<button id="opt-a">A</button><button id="opt-b">B</button>
<script>document.onclick=e=>wengu.reportInteraction({outcome:e.target.id==='opt-a'?'correct':'incorrect'})</script>`;
const click = (selector: string): ReviewStep => ({ action: 'click', selector, x: null, y: null, x2: null, y2: null, value: null });
const out = (source: string, extra: Partial<ModelOutput> = {}): ModelOutput => ({
  title: '角的大小',
  design: 'd',
  source,
  reviewTest: { correct: [click('#opt-a')], incorrect: [click('#opt-b')] },
  ...extra,
});
const codes = (fs: Array<{ code: string }>) => fs.map((f) => f.code);

describe('analyzeModule', () => {
  it('accepts HTML and deduplicates library imports and addons', () => {
    const r = analyzeModule(`<script type="module">
      import * as THREE from 'three';
      import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
      import * as d3 from 'd3';
      import katex from 'katex';
    </script>`, allowed);
    expect(r.findings).toEqual([]);
    expect(r.info.imports).toEqual(['three', 'd3', 'katex']);
  });

  it.each(['plain text', '<script>const =</script>', '<script src="x"></script>',
    '<script type="module">import x from "lodash"</script>',
    '<script>fetch("/x")</script>', '<iframe></iframe>'])('rejects %s', html => {
    expect(codes(analyzeModule(html, allowed).findings)).toContain('invalid-artifact');
  });
});

describe('staticCheck', () => {
  it('builds a valid manifest from the imports and the knowledge point', () => {
    const r = staticCheck(kp, out(good), { modes: ['learn', 'review'], allowed });
    expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(r.candidate?.manifest).toEqual({
      id: 'gen.test.angles',
      title: '角的大小',
      apiVersion: 2,
      libraries: [],
      knowledgePoints: ['test.angles'],
      sources: [],
      modes: ['learn', 'review'],
    });
  });

  it('derives libraries from imports', () => {
    const r = staticCheck(kp, out(`<script type="module">import * as d3 from 'd3';</script>${good}`), { modes: ['learn', 'review'], allowed });
    expect(r.candidate?.manifest.libraries).toEqual(['d3']);
  });

  it('requires reportInteraction and a review test when review mode is requested', () => {
    const r = staticCheck(kp, out('<p>Learn</p>', { reviewTest: null }), { modes: ['learn', 'review'], allowed });
    expect(r.candidate).toBeNull();
    expect(codes(r.findings)).toEqual(['no-submit-result', 'review-test-missing']);
  });

  it('does not require them for learn-only components', () => {
    const r = staticCheck(kp, out('<p>Learn</p>', { reviewTest: null }), { modes: ['learn'], allowed });
    expect(r.candidate).not.toBeNull();
  });

  it('validates review steps', () => {
    const bad: ReviewStep[] = [
      { action: 'clickAt', selector: null, x: 1.5, y: 0.2, x2: null, y2: null, value: null },
      { action: 'fill', selector: '#x', x: null, y: null, x2: null, y2: null, value: null },
    ];
    const r = staticCheck(kp, out(good, { reviewTest: { correct: bad, incorrect: [click('#b')] } }), { modes: ['learn', 'review'], allowed });
    expect(codes(r.findings)).toEqual(['review-test-invalid', 'review-test-invalid']);
  });

  it('makes manifest ids that the runtime accepts', () => {
    expect(manifestId('Physics/Kinematics: Projectile Motion!')).toBe('gen.physics-kinematics-projectile-motion');
    expect(manifestId('a..b--c')).toBe('gen.a-b-c');
  });
});

describe('parseModelOutput', () => {
  it('parses plain and fenced JSON', () => {
    const json = JSON.stringify(out(good));
    expect(parseModelOutput(json).ok).toBe(true);
    expect(parseModelOutput('Here you go:\n```json\n' + json + '\n```').ok).toBe(true);
  });

  it('reports missing source and non-JSON output', () => {
    const a = parseModelOutput(JSON.stringify({ title: 't', design: '', source: '', reviewTest: null }));
    expect(a.ok).toBe(false);
    const b = parseModelOutput('export function mount() {}');
    expect(b.ok ? '' : b.finding.code).toBe('output-invalid');
  });
});

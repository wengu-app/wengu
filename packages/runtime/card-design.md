# Wengu Visual Card Design Guide

Wengu (温故) is a quiet, low-glare spaced-repetition instrument designed for long daily study sessions.
The host already renders a framed exhibition card (`.paper`, 16px rounded frame on desktop / 12px on mobile), the top deck bar, and the bottom Reveal / FSRS rating dock. Your HTML Artifact renders **inside that frame**.

The goal of every visual card is **faster recall and deeper intuition**, never decorative clutter.

---

## 1. Choose One of Two Presentation Styles

You have full creative freedom. Pick the style that fits the knowledge point and the user's request:

- **`paper` (default — editorial & seamless)**:
  Use when the user does not ask for a special art direction (diagrams, formulas, physics/biology/math/language concepts, interactive graphs).
  Inherit Wengu's warm archival paper (light) and matte charcoal (dark) via `--wg-*` tokens. The card feels printed directly inside Wengu.
- **`stage` (custom world — games, dark scenes, bold themes)**:
  Use when the user asks for a mini-game, pixel art, space/astronomy scene, neon oscilloscope, or custom visual atmosphere.
  Paint your own full-bleed background directly on `body` (the sandbox propagates `body` background across the whole rounded frame cleanly). Keep typography crisp, contrast accessible, and controls self-evident.

---

## 2. Host Theme Tokens (`--wg-*`)

The sandbox automatically injects Wengu's live theme tokens onto `:root` and updates `data-theme="light" | "dark"` when the user switches theme:

| Token | Light (Warm Paper) | Dark (Matte Charcoal) | Intended Use |
|---|---|---|---|
| `--wg-bg` | `#fffefa` | `#1f2024` | Primary card canvas (matches host frame) |
| `--wg-surface` | `#f7f6f2` | `#25272c` | Subtle inset panel / diagram well |
| `--wg-sunken` | `#ece9e1` | `#18191c` | Recessed track / slider / code well |
| `--wg-text` | `#1d1c19` | `#e4e2dc` | Primary ink |
| `--wg-muted` | `#514f48` | `#a3a19a` | Secondary copy, captions, axis labels |
| `--wg-faint` | `#6c685f` | `#8c8a83` | Hairline annotations |
| `--wg-border` | `#e4e1d9` | `#2b2d33` | 1px structural rules and panel borders |
| `--wg-border-strong` | `#cdc9bf` | `#3b3e46` | Interactive button borders |
| `--wg-accent` | `#b84222` | `#f18a6a` | Wengu vermilion seal accent (or pick one calm discipline accent) |
| `--wg-accent-soft` | `rgba(184,66,34,0.09)` | `rgba(212,101,69,0.14)` | Active tint / wash |
| `--wg-success` | `#276e52` | `#70bd99` | Correct / positive state |
| `--wg-danger` | `#b54139` | `#ed837c` | Incorrect / warning highlight |
| `--wg-warning` | `#895917` | `#c99647` | Caution / secondary highlight |
| `--wg-info` | `#3d699e` | `#89b5eb` | Informational / secondary series |
| `--wg-font-sans` | System CJK + UI sans | Same | Body copy and controls |
| `--wg-font-serif` | Editorial serif + Songti | Same | Literary / vocabulary / display emphasis |
| `--wg-font-mono` | Tabular monospace | Same | Numbers, formulas, coordinates, headers |

If you choose a custom accent color for a subject (e.g., muted cobalt for physics, sage for algorithms), keep saturation restrained so it remains comfortable after 30 minutes of study, and always provide a dark-mode pair under `:root[data-theme=dark]`.

---

## 3. Non-Negotiable Rules

1. **No double-card nesting**: The host already draws the rounded card frame, border, and shadow. Never wrap your whole page in another floating card box with outer margins and drop shadows.
2. **No duplicate host chrome**: Never draw your own "Show Answer" button, FSRS rating buttons (Again / Hard / Good / Easy), or fake app navbar. If an interaction completes the question, call `wengu.requestReveal()` or `wengu.reportInteraction(...)`.
3. **Never spoil the answer in `question` phase**:
   - Check `wengu.phase` on boot and subscribe via `wengu.onPhaseChange(phase)`.
   - Reveal the explanation, answer highlight, or solution **in place** without resetting the user's current view or interactive state.
   - Do not read `wengu.note.back` before `reveal` (it is empty during `question`).
4. **Full-frame vertical rhythm & narrow-screen safety**:
   - The sandbox sets `html { height: 100%; }`. Use `body { margin: 0; min-height: 100%; display: flex; flex-direction: column; }` and `main { width: 100%; max-width: 860px; margin: auto; }` so short cards center calmly inside the frame while tall cards scroll naturally.
   - Keep layouts responsive down to `360px` wide (mobile phones) with zero horizontal overflow; avoid fixed pixel widths wider than `100%`.
5. **Offline & sandbox purity**:
   - Single self-contained HTML document with inline `<style>` and `<script>`. Zero external URLs (`http://`, `https://`, CDN fonts/scripts).
   - Built-in offline libraries: `three` (plus `three/addons/controls/OrbitControls.js`, `three/addons/loaders/GLTFLoader.js`, etc.), `d3`, and `katex` (CSS & fonts pre-injected).
   - Respect `@media (prefers-reduced-motion: reduce)`.
6. **Self-contained text fallback**:
   - Always supply clear plain-text `front` and `back` fields on the underlying note so the card remains fully reviewable in text mode, mobile fallback, and `.apkg` export.

---

## 4. Pedagogical Rhythm (One Intuition Per Card)

- **Question phase**: One sharp prompt (`h1`, ≤ 2 lines) + one focused interactive visual + at most 1–4 crisp controls + a quiet 1-line hint if needed.
- **Reveal phase**: The visual stays alive and highlights the causal mechanism (e.g., showing the force vector, snapping morphemes together, highlighting the exact phase); the footer swaps the hint for a concise explanation (`footer .answer`).
- **Auto-grading (optional)**: Only enable `capabilities.autoRate: true` for unambiguous quiz/game interactions where the user explicitly commits an answer. Call `wengu.reportInteraction({ outcome: "correct" | "incorrect", autoRate: true })` **only after a real user action** (the host ignores premature calls and always offers Undo).

<!-- section:paper -->
---

## 5. Reference Pattern: `paper` (Seamless Editorial Card)

```html
<!doctype html>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  * { box-sizing: border-box; }
  :root {
    --accent: var(--wg-accent);
    --wash: color-mix(in srgb, var(--accent) 6%, var(--wg-surface));
  }
  body {
    margin: 0; min-height: 100%; display: flex; flex-direction: column;
    background: var(--wg-bg); color: var(--wg-text);
    font: 15px/1.55 var(--wg-font-sans, system-ui, sans-serif);
  }
  main { width: 100%; max-width: 860px; margin: auto; padding: clamp(20px, 3.6vw, 34px) clamp(20px, 5vw, 48px); }
  .eyebrow { display: flex; justify-content: space-between; font: 600 11px/1.4 var(--wg-font-mono, monospace); letter-spacing: .12em; color: var(--wg-muted); }
  .eyebrow span:first-child { color: var(--accent); }
  h1 { font-size: clamp(19px, 3.2vw, 25px); line-height: 1.38; letter-spacing: -.025em; margin: 12px 0 18px; text-wrap: balance; }
  .stage { background: var(--wash); border: 1px solid var(--wg-border); border-radius: 14px; padding: 16px; }
  .controls { display: flex; justify-content: center; flex-wrap: wrap; gap: 8px; margin: 14px 0; }
  button { font: 500 14px/1.3 inherit; color: var(--wg-text); background: transparent; padding: 8px 14px; border: 1px solid var(--wg-border-strong); border-radius: 8px; cursor: pointer; }
  button:hover, button[aria-pressed="true"] { background: var(--wash); color: var(--accent); border-color: var(--accent); }
  footer { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--wg-border); font-size: 14px; color: var(--wg-muted); }
  [data-phase="question"] .answer, [data-phase="reveal"] .hint { display: none; }
  .answer { color: var(--wg-text); }
</style>
<main data-phase="question">
  <div class="eyebrow"><span>SUBJECT</span><span>SUBTOPIC</span></div>
  <h1>One crisp question?</h1>
  <div class="stage"><!-- SVG / Canvas / interactive visual --></div>
  <div class="controls"><!-- 1–4 focused controls --></div>
  <footer>
    <span class="hint">Short exploration hint.</span>
    <span class="answer"><strong>Core conclusion.</strong> Concise causal explanation.</span>
  </footer>
</main>
<script>
  const root = document.querySelector("main");
  const sync = (p) => { root.dataset.phase = p; };
  sync(wengu.phase);
  wengu.onPhaseChange(sync);
</script>
```

<!-- section:stage -->
---

## 6. Reference Pattern: `stage` (Custom-Themed Mini-Game / Interactive Arena)

Use when the card needs its own world or color mood (board games, retro arcade, dark lab, canvas simulations):

- Paint your full-bleed background directly on `body` (with both light and `:root[data-theme=dark]` palettes, or a deliberate dark stage with high-contrast text).
- If the game uses keyboard keys (`ArrowLeft`, `ArrowRight`, `ArrowUp`, `ArrowDown`, `Space`, `Enter`), declare `capabilities: { capturesKeys: [...], autoRate: true }`. The host renders a clean keyboard toggle bar at the bottom of the frame and releases focus back to Wengu automatically when the round ends or the user presses `Escape`.
- Always support mouse/touch clicks as well so mobile users can play effortlessly.
- Use `wengu.random()` instead of `Math.random()` so each review attempt is deterministic across flip/theme changes.

```js
// Submitting a game outcome (only after a real user click/key action):
wengu.reportInteraction({
  outcome: won ? "correct" : "incorrect",
  autoRate: true,
  response: { moves, choice },
});
```

<!-- section:3d -->
---

## 7. Reference Pattern: `3d` (Three.js & `.glb` Models)

- Use `libraries: ["three"]` and standard ESM imports:
  `import * as THREE from "three";`
  `import { OrbitControls } from "three/addons/controls/OrbitControls.js";`
  `import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";`
- Load attached `.glb` assets via `await new GLTFLoader().parseAsync(await wengu.assetBytes("model.glb"), "")` so shared 3D models are deduplicated across cards.
- Prefer `new THREE.WebGLRenderer({ alpha: true, antialias: true })` on a styled `.stage` container (with `ResizeObserver` updating camera aspect and renderer size) so the 3D scene integrates cleanly into both light and dark themes.
- Provide a one-click **Reset** button (`controls.reset()`) and keep `enablePan = false` unless panning is essential, so drag gestures feel predictable on touchscreens.
- When multiple cards query different aspects of the same 3D model, create **one** `visual_work` and call `bind_visual_cards` with per-card `props` (and optional `groupKey` to space sibling cards in the review queue).

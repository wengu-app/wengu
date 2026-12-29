/**
 * Colours and type of the app, one source for both the app page (CSS custom properties on :root) and the card frame.
 * Quiet, low-glare instrument palette: warm archival paper in light mode, matte charcoal in dark mode, with a single
 * restrained vermilion seal accent and muted semantic tones designed for multi-hour daily focus.
 */
export interface Palette {
  bg: string;
  surface: string;
  sunken: string;
  raised: string;
  ink: string;
  muted: string;
  faint: string;
  line: string;
  lineStrong: string;
  accent: string;
  accentInk: string;
  accentSoft: string;
  /** Rating / queue colours (muted for long sessions). */
  again: string;
  hard: string;
  good: string;
  easy: string;
  newc: string;
  learn: string;
  review: string;
  focus: string;
  shadow: string;
  scrim: string;
}

export const light: Palette = {
  bg: "#f6f6f4",
  surface: "#ffffff",
  sunken: "#efefec",
  raised: "#ffffff",
  ink: "#1c1c1a",
  muted: "#55544f",
  faint: "#73716b",
  line: "#e6e5e1",
  lineStrong: "#cfcec9",
  accent: "#b84222",
  accentInk: "#ffffff",
  accentSoft: "rgba(184, 66, 34, 0.09)",
  again: "#b54139",
  hard: "#895917",
  good: "#276e52",
  easy: "#3d699e",
  newc: "#3d699e",
  learn: "#b54139",
  review: "#276e52",
  focus: "#b84222",
  shadow: "0 0 0 1px #e6e5e1, 0 14px 36px rgba(24, 24, 22, 0.08)",
  scrim: "rgba(24, 22, 18, 0.32)",
};

export const dark: Palette = {
  bg: "#18191c",
  surface: "#1f2024",
  sunken: "#25272c",
  raised: "#23252a",
  ink: "#e4e2dc",
  muted: "#a3a19a",
  faint: "#a19f98",
  line: "#2b2d33",
  lineStrong: "#3b3e46",
  accent: "#f18a6a",
  accentInk: "#18191c",
  accentSoft: "rgba(212, 101, 69, 0.14)",
  again: "#ed837c",
  hard: "#c99647",
  good: "#70bd99",
  easy: "#89b5eb",
  newc: "#89b5eb",
  learn: "#ed837c",
  review: "#70bd99",
  focus: "#f18a6a",
  shadow: "0 0 0 1px #2b2d33, 0 16px 40px rgba(0, 0, 0, 0.45)",
  scrim: "rgba(0, 0, 0, 0.56)",
};

/** Muted editorial deck marker colours: each root deck gets one (by name), used for subtle dots and accents. */
export const DECK_COLORS: readonly [string, string][] = [
  ["#486b9e", "#36527a"],
  ["#3e7c73", "#2d5d56"],
  ["#9c5268", "#783c4e"],
  ["#6e5d96", "#534573"],
  ["#a86d3b", "#82522a"],
  ["#457c99", "#325c73"],
  ["#587d4b", "#405e36"],
  ["#8c5a84", "#6b4264"],
];

/** Colour of a deck, by the name of its root deck (so a deck and its subdecks share it everywhere). */
export function deckColor(deckName: string): [string, string] {
  const root = deckName.split("::")[0] ?? "";
  let h = 0;
  for (const ch of root) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return DECK_COLORS[h % DECK_COLORS.length]!;
}

export const fonts = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif',
  serif: '"Iowan Old Style", "Charter", "Georgia", "Noto Serif CJK SC", "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", serif',
  mono: '"SF Mono", "JetBrains Mono", ui-monospace, Menlo, Consolas, "Noto Sans Mono CJK SC", monospace',
};

function kebab(s: string): string {
  return s.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
}

/** `--c-bg`, `--c-accent-soft`, …, `--font-serif` for the app. */
export function appVars(p: Palette): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) out[`--c-${kebab(k)}`] = v;
  for (const [k, v] of Object.entries(fonts)) out[`--font-${k}`] = v;
  return out;
}

/** `--wg-…` variables for Wengu mode in the card frame. */
export function frameVars(p: Palette): Record<string, string> {
  return {
    "--wg-bg": p.surface,
    "--wg-surface": p.surface,
    "--wg-sunken": p.sunken,
    "--wg-ink": p.ink,
    "--wg-muted": p.muted,
    "--wg-line": p.line,
    "--wg-accent": p.accent,
    "--wg-accent-soft": p.accentSoft,
    "--wg-good": p.good,
    "--wg-again": p.again,
    "--wg-serif": fonts.serif,
    "--wg-sans": fonts.sans,
    "--wg-mono": fonts.mono,
  };
}

/** Semantic `--wg-*` design tokens injected into Artifact v2 sandboxes so cards inherit Wengu's palette seamlessly. */
export function artifactVars(p: Palette): Record<string, string> {
  return {
    "--wg-bg": p.surface,
    "--wg-surface": p.bg,
    "--wg-sunken": p.sunken,
    "--wg-text": p.ink,
    "--wg-muted": p.muted,
    "--wg-faint": p.faint,
    "--wg-border": p.line,
    "--wg-border-strong": p.lineStrong,
    "--wg-accent": p.accent,
    "--wg-accent-soft": p.accentSoft,
    "--wg-success": p.good,
    "--wg-danger": p.again,
    "--wg-warning": p.hard,
    "--wg-info": p.easy,
    "--wg-font-sans": fonts.sans,
    "--wg-font-serif": fonts.serif,
    "--wg-font-mono": fonts.mono,
    "--wg-radius": "10px",
  };
}

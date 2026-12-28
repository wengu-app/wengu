import cardDesignGuide from "../../../../packages/runtime/card-design.md?raw";

export const DESIGN_STYLES = ["all", "paper", "stage", "3d"] as const;
export type DesignStyle = (typeof DESIGN_STYLES)[number];

const SECTION_RE = /<!--\s*section:([a-z0-9-]+)\s*-->/gi;

/**
 * Slices `docs/card-design.md` into the shared core rules plus the requested style pattern (`paper`, `stage`, `3d`),
 * or strips section markers when returning the complete guide (`all`).
 */
export function formatDesignGuide(style: DesignStyle = "all", source: string = cardDesignGuide): string {
  const markers = [...source.matchAll(SECTION_RE)];
  if (!markers.length || style === "all") {
    return source.replace(SECTION_RE, "").replace(/\n{3,}/g, "\n\n").trim();
  }
  const core = source.slice(0, markers[0]!.index).trimEnd();
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i]!;
    if (m[1]?.toLowerCase() !== style) continue;
    const start = m.index! + m[0].length;
    const end = i + 1 < markers.length ? markers[i + 1]!.index! : source.length;
    return `${core}\n\n${source.slice(start, end).trim()}`.trim();
  }
  return source.replace(SECTION_RE, "").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Lightweight, non-blocking heuristics returned alongside visual card creation/updates so agents immediately spot
 * high-frequency visual or UX pitfalls even if they skipped reading the guide.
 */
export function inspectCardDesign(html: string): string[] {
  const hints: string[] = [];

  if (!/\bonPhaseChange\b|\bwengu\s*\.\s*phase\b/.test(html)) {
    hints.push(
      "No wengu.phase or wengu.onPhaseChange handling detected; reveal explanations or visual highlights in place on flip instead of keeping question and reveal identical.",
    );
  }

  if (!/--wg-[a-z0-9-]+/.test(html) && !/data-theme\s*=/.test(html) && !/\bonThemeChange\b/.test(html)) {
    hints.push(
      "No --wg-* host theme tokens or dark-theme rules detected; use --wg-bg/--wg-text/--wg-accent to match Wengu's warm paper/charcoal frame, or add :root[data-theme=dark] for custom-themed stages.",
    );
  }

  const buttonTexts = [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi)].map((m) =>
    m[1]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
  );
  const hasRevealBtn = buttonTexts.some((t) => /^(show answer|显示答案)$/i.test(t));
  const ratingWords = new Set(
    buttonTexts
      .map((t) => t.toLowerCase())
      .filter((t) => /^(again|hard|good|easy|重来|困难|良好|简单)$/.test(t)),
  );
  if (hasRevealBtn || ratingWords.size >= 3) {
    hints.push(
      "Detected Reveal or FSRS rating buttons inside the card HTML; Wengu already renders Reveal and rating controls outside the frame—call wengu.requestReveal() or wengu.reportInteraction() instead.",
    );
  }

  const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]!).join("\n");
  if (/(?:^|[;{\s])width\s*:\s*(?:[6-9]\d{2}|[1-9]\d{3,})px\b/i.test(styles)) {
    hints.push(
      "Found a large fixed pixel width (>=600px) in CSS; prefer fluid widths (width: 100%, max-width) so the card adapts cleanly to narrow mobile screens.",
    );
  }

  return hints;
}

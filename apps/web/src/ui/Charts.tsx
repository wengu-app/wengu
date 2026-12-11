/** Minimal, flat 2D charts for the home page and statistics: quiet bar chart with crisp hairline grid. */
import type { ReactNode } from "react";

export interface CuboidSeg {
  n: number;
  /** CSS colour of the segment. */
  color: string;
}

export interface CuboidCol {
  label: string;
  sub?: string;
  segs: CuboidSeg[];
  /** Lighter/muted tone for upcoming days. */
  faded?: boolean;
}

/**
 * Flat minimalist stacked bar chart (one column per day). Replaces chunky 3D cuboids with calm hairline typography
 * suitable for long daily study sessions.
 */
export function Cuboids({ cols, unitLabel, ariaLabel }: { cols: CuboidCol[]; unitLabel?: (n: number) => string; ariaLabel: string }) {
  const W = 640;
  const H = 188;
  const topPad = 24;
  const base = 142;
  const maxH = base - topPad;
  const slot = W / Math.max(1, cols.length);
  const w = Math.min(20, Math.max(6, slot * 0.44));
  const totals = cols.map((c) => c.segs.reduce((a, s) => a + s.n, 0));
  const maxVal = Math.max(4, ...totals);
  const fmt = unitLabel ?? ((n: number) => String(n));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="cuboids" role="img" aria-label={ariaLabel}>
      <line x1={0} y1={base} x2={W} y2={base} className="cb-axis" />
      <line x1={0} y1={topPad + maxH / 2} x2={W} y2={topPad + maxH / 2} className="cb-grid" />
      {cols.map((col, i) => {
        const tot = totals[i]!;
        const x0 = slot * i + (slot - w) / 2;
        const cx = x0 + w / 2;
        const barH = tot > 0 ? Math.max(4, (tot / maxVal) * maxH) : 0;
        const parts: ReactNode[] = [];
        let y = base;

        if (!tot) {
          parts.push(<rect key="empty" x={x0} y={base - 2} width={w} height={2} rx={1} className="cb-empty" />);
        } else {
          col.segs.forEach((seg, k) => {
            if (!seg.n) return;
            const h = (seg.n / tot) * barH;
            const yt = y - h;
            const isTop = k === col.segs.length - 1 || col.segs.slice(k + 1).every((s) => !s.n);
            parts.push(
              <rect
                key={`s${k}`}
                x={x0}
                y={yt}
                width={w}
                height={Math.max(1, h)}
                rx={isTop ? 2.5 : 0}
                style={{ fill: col.faded ? "var(--c-line-strong)" : seg.color }}
              />,
            );
            y = yt;
          });
          if (i === 0 || cols.length <= 16) {
            parts.push(
              <text key="n" x={cx} y={y - 7} className={`cb-n ${i === 0 ? "is-today" : ""}`}>
                {fmt(tot)}
              </text>,
            );
          }
        }

        if (col.label) {
          parts.push(
            <text key="day" x={cx} y={base + 18} className={`cb-day ${i === 0 ? "is-today" : ""}`}>
              {col.label}
            </text>,
          );
        }
        if (col.sub) {
          parts.push(
            <text key="sub" x={cx} y={base + 34} className="cb-sub">
              {col.sub}
            </text>,
          );
        }

        return (
          <g key={i} className="cb-col">
            <title>{`${col.label || col.sub || ""} · ${tot}`}</title>
            {parts}
          </g>
        );
      })}
    </svg>
  );
}

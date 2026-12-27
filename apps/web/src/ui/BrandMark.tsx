import { useId } from "react";

/**
 * Wengu brand mark ("Retention W").
 * - `inline`: tightly cropped optical W that substitutes the capital "W" in English "Wengu".
 * - default: bare vermilion symbol paired with Chinese "温故".
 * - `large`: vermilion squircle tile with irradiation-adjusted paper-white W for the boot screen.
 */
const SMALL_PATH =
  "M 6.22 50 L 38.84 50 L 71.32 171.23 A 4.75 4.75 0 0 0 80.5 171.23 L 102.1 90.62 A 36.25 36.25 0 0 1 172.13 90.62 L 184.61 137.23 A 4.75 4.75 0 0 0 193.79 137.23 L 217.16 50 L 249.78 50 L 224.22 145.38 A 36.25 36.25 0 0 1 154.19 145.38 L 141.7 98.77 A 4.75 4.75 0 0 0 132.52 98.77 L 110.92 179.38 A 36.25 36.25 0 0 1 40.89 179.38 Z";

const REVERSED_PATH =
  "M 9.67 52 L 37.42 52 L 70.03 173.71 A 6.6 6.6 0 0 0 82.78 173.71 L 104.85 91.36 A 33.4 33.4 0 0 1 169.37 91.36 L 182.33 139.71 A 6.6 6.6 0 0 0 195.08 139.71 L 218.58 52 L 246.33 52 L 220.97 146.64 A 33.4 33.4 0 0 1 156.44 146.64 L 143.49 98.29 A 6.6 6.6 0 0 0 130.74 98.29 L 108.67 180.64 A 33.4 33.4 0 0 1 44.14 180.64 Z";

export function BrandMark({ large, inline }: { large?: boolean; inline?: boolean }) {
  if (large) {
    return (
      <span className="seal seal-lg" aria-hidden="true">
        <svg viewBox="0 0 256 256" width="28" height="28" fill="none">
          <path fill="currentColor" d={REVERSED_PATH} />
        </svg>
      </span>
    );
  }
  if (inline) {
    return (
      <span className="seal seal-inline" aria-hidden="true">
        <svg viewBox="4 48 248 160" width="18.9" height="12.2" fill="none">
          <path fill="currentColor" d={SMALL_PATH} />
        </svg>
      </span>
    );
  }
  return (
    <span className="seal" aria-hidden="true">
      <svg viewBox="0 0 256 256" width="22" height="22" fill="none">
        <path fill="currentColor" d={SMALL_PATH} />
      </svg>
    </span>
  );
}

/** Trace the centerline inside the existing W silhouette. */
export function WaitingMark() {
  const clipId = useId();
  return (
    <svg className="seal-wait" aria-hidden="true" viewBox="4 46 248 164" width="19.5" height="13">
      <defs>
        <clipPath id={clipId}><path d={SMALL_PATH} /></clipPath>
      </defs>
      <path d={SMALL_PATH} fill="currentColor" opacity="0.29" />
      <path className="seal-trace" clipPath={`url(#${clipId})`} pathLength="100"
        fill="none" stroke="currentColor" strokeWidth="37" strokeLinecap="round"
        d="M18 34 56 175 Q75 219 97 175 L117 95 Q137 46 157 95 L169 142 Q187 186 211 142 L239 33" />
    </svg>
  );
}

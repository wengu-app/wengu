import { lcsMarks } from "./typeans.ts";

type Part = { text: string; changed: boolean };
type Diff = { kind: "rewrite" | "partial" | "append"; before: Part[]; after: Part[] };

const plain = (text: string): Part[] => [{ text, changed: false }];

function runs(words: string[], kept: boolean[]): Part[] {
  const parts: Part[] = [];
  for (let i = 0; i < words.length; i++) {
    const text = words[i]!;
    // Keep a replaced phrase together even if the words share a space.
    const changed = !kept[i] || (kept[i - 1] === false && kept[i + 1] === false && /^[ \t]+$/.test(text));
    const last = parts.at(-1);
    if (last?.changed === changed) last.text += text;
    else parts.push({ text, changed });
  }
  return parts;
}

/** Compare complete field replacements for display only. Keep both versions intact for saving. */
export function chatEditDiff(original: string, next: string): Diff {
  const rewrite: Diff = { kind: "rewrite", before: plain(original), after: plain(next) };
  if (!original || !next || original === next) return rewrite;
  if (next.startsWith(original)) {
    const tail = next.slice(original.length);
    if (tail.trim() && (/^\s/.test(tail) || /[。！？.!?]$/.test(original))) {
      return { kind: "append", before: plain(original), after: plain(tail.trimStart()) };
    }
  }

  // Word segmentation also keeps combining marks and emoji sequences intact.
  if (!Intl.Segmenter) return rewrite;
  const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
  const tokenize = (value: string) => Array.from(segmenter.segment(value), s => s.segment);
  const a = tokenize(original);
  const b = tokenize(next);
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }

  // Only compare the changed middle, with a fixed bound on the quadratic table.
  if ((endA - start + 1) * (endB - start + 1) > 1_000_000) return rewrite;
  const { inA, inB } = lcsMarks(a.slice(start, endA), b.slice(start, endB));
  const keptA = a.map((_, i) => i < start || i >= endA || inA[i - start]!);
  const keptB = b.map((_, i) => i < start || i >= endB || inB[i - start]!);
  // Scattered matches in a full rewrite are noise. Ignore spaces and punctuation in the score.
  const meaningful = (word: string) => /[\p{L}\p{N}\p{S}]/u.test(word);
  const common = a.filter((word, i) => keptA[i] && meaningful(word)).length;
  if (!common || 4 * common < a.filter(meaningful).length + b.filter(meaningful).length) return rewrite;
  const before = runs(a, keptA);
  const after = runs(b, keptB);
  if (before.length + after.length > 100) return rewrite;
  return { kind: "partial", before, after };
}

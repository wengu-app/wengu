import { expect, test } from "vitest";

import { chatEditDiff } from "./chatEditDiff.ts";

function highlights(original: string, next: string) {
  const { kind, before, after } = chatEditDiff(original, next);
  expect(kind).toBe("partial");
  expect(before.map(p => p.text).join("")).toBe(original);
  expect(after.map(p => p.text).join("")).toBe(next);
  return [before, after].map(parts => parts.filter(p => p.changed).map(p => p.text));
}

test("isolates the old and new wording in a Chinese question", () => {
  expect(highlights("网格回溯中，哪些格子要剪掉？", "网格回溯中，哪些格子应该直接跳过？"))
    .toEqual([["要剪掉"], ["应该直接跳过"]]);
  expect(highlights("检查格子与状态", "检查边界与方向")).toEqual([["格子", "状态"], ["边界", "方向"]]);
});

test("highlights whole phrases across lines and keeps grapheme clusters together", () => {
  expect(highlights("Use a red pen.\nThen draw two circles.", "Use a blue marker.\nThen draw three circles."))
    .toEqual([["red pen", "two"], ["blue marker", "three"]]);
  expect(highlights("Sign: 👩🏻‍💻", "Sign: 👩🏽‍💻")).toEqual([["👩🏻‍💻"], ["👩🏽‍💻"]]);
  expect(highlights("Accent: e\u0301", "Accent: e\u0300")).toEqual([["e\u0301"], ["e\u0300"]]);
});

test("shows a trailing addition once without losing the existing answer", () => {
  const original = "在当前路径中标记。";
  for (const separator of ["", " ", "\n\n"]) {
    expect(chatEditDiff(original, original + separator + "离开时撤销。\n再试下一个。")).toEqual({
      kind: "append",
      before: [{ text: original, changed: false }],
      after: [{ text: "离开时撤销。\n再试下一个。", changed: false }],
    });
  }
  expect(highlights("A single word", "A single wording")).toEqual([["word"], ["wording"]]);
});

test("does not highlight incidental matches or build a large diff for unrelated answers", () => {
  const old = "网格回溯中，哪些格子要剪掉？";
  const next = "在网格回溯（如单词搜索）中，为什么进入格子时要标记 visited，回溯时又要撤销标记？";
  expect(chatEditDiff(old, next)).toEqual({
    kind: "rewrite", before: [{ text: old, changed: false }], after: [{ text: next, changed: false }],
  });
  expect(chatEditDiff("x ".repeat(12000), "y ".repeat(12000)).kind).toBe("rewrite");
  const prefix = "a ".repeat(11990);
  expect(highlights(prefix + "old.", prefix + "new.")).toEqual([["old"], ["new"]]);
});

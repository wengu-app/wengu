import { expect, test } from "@playwright/test";
import { openApp } from "./helpers.ts";

test("the shared spacing scale resolves at both sides of each layout breakpoint", async ({ page }) => {
  await openApp(page, { lang: "zh" });
  for (const width of [320, 760, 761, 1100, 1101, 1440]) {
    await page.setViewportSize({ width, height: 840 });
    const values = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      const read = (name: string) => style.getPropertyValue("--" + name).trim();
      return {
        scale: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16].map(n => read("space-" + n)),
        gaps: ["label", "inline", "field", "group", "panel", "section"].map(role => read("gap-" + role)),
        edges: ["gutter", "panel-inset", "tree-indent"].map(read),
        queue: read("queue-gap"),
      };
    });
    expect(values.scale).toEqual(["4px", "8px", "12px", "16px", "20px", "24px", "28px", "32px", "36px", "40px", "48px", "56px", "64px"]);
    expect(values.gaps).toEqual(width <= 760
      ? ["4px", "8px", "12px", "12px", "16px", "24px"]
      : ["4px", "8px", "12px", "16px", "24px", "32px"]);
    expect(values.edges).toEqual(width <= 760
      ? ["16px", "16px", "16px"]
      : width <= 1100 ? ["32px", "20px", "24px"] : ["48px", "24px", "24px"]);
    expect(values.queue).toBe(values.gaps[4]);
  }
});

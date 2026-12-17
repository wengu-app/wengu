import { expect, test } from "@playwright/test";
import { writeAnkiPackage } from "@wengu/anki";
import { syntheticPackage } from "../../../../packages/core/bench/synthetic.ts";
import { importFixture, openApp } from "./helpers.ts";

test.use({ hasTouch: true });

test("both forecast views in statistics count the same seven future days, excluding today and overdue cards", async ({ page }) => {
  const pkg = syntheticPackage({ notes: 120, nowSecs: Math.floor(Date.now() / 1000) });
  // A library with scheduled cards but no review history.
  pkg.revlog = [];
  await openApp(page);
  await importFixture(page, {
    name: "forecast.apkg", mimeType: "application/octet-stream", buffer: Buffer.from(await writeAnkiPackage(pkg)),
  });
  const { upcoming, overdue } = await page.evaluate(() => window.__wenguDb!.stats({ days: 31 }));
  expect(overdue).toBeGreaterThan(0);
  const week = upcoming.slice(1, 8);
  const sum = (counts: number[]) => counts.reduce((a, b) => a + b, 0);
  await expect(page.locator(".review-charts")).toHaveCount(0);
  await page.locator('.primary-nav a[href="#/stats"]').click();
  const region = page.getByRole("region", { name: "Review forecast" });
  await expect(region.locator(".forecast-bars b")).toHaveText(week.map(String));
  await expect(region).toContainText(sum(week) + " cards due");
  await expect(page.getByRole("region", { name: "Review history" })).toContainText("Your review history will appear here");
  const slider = region.getByRole("slider");
  await expect(slider).toHaveAttribute("aria-orientation", "vertical");
  await slider.press("Home");
  await slider.press("ArrowDown");
  await expect(slider).toHaveAttribute("aria-valuenow", "1");
  await slider.press("End");
  await expect(slider).toHaveAttribute("aria-valuenow", "6");
  await slider.press("Home");
  await expect(slider).toHaveAttribute("aria-valuenow", "0");
  await region.locator(".forecast-bars > div").nth(2).hover();
  await expect(slider).toHaveAttribute("aria-valuenow", "2");
  await page.setViewportSize({ width: 390, height: 844 });
  await region.locator(".forecast-bars > div").nth(5).tap();
  await expect(slider).toHaveAttribute("aria-valuenow", "5");
  await expect(page.locator(".tiles-inline .tile-value")).toHaveText(
    [upcoming[0], sum(week), sum(upcoming.slice(1))].map(n => n + " cards"),
  );
  await expect(page.locator(".cb-col")).toHaveCount(31);
});

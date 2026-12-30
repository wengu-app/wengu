import { expect, test } from "@playwright/test";
import { writeAnkiPackage } from "@wengu/anki";
import { syntheticPackage } from "../../../../packages/core/bench/synthetic.ts";
import { importFixture, openApp } from "./helpers.ts";

test.use({ hasTouch: true });

test("unified forecast switches between 7-day and 30-day vertical column views while surfacing today's backlog separately", async ({ page }) => {
  const pkg = syntheticPackage({ notes: 120, nowSecs: Math.floor(Date.now() / 1000) });
  // A library with scheduled cards but no review history.
  pkg.revlog = [];
  await openApp(page);
  await importFixture(page, {
    name: "forecast.apkg", mimeType: "application/octet-stream", buffer: Buffer.from(await writeAnkiPackage(pkg)),
  });
  const { upcoming, overdue } = await page.evaluate(() => window.__wenguDb!.stats({ days: 31 }));
  // Today is the home page's number: every queue after the daily limits.
  const queue = await page.evaluate(async () => (await window.__wenguDb!.deckTree())
    .reduce((n, d) => n + d.counts.new + d.counts.learning + d.counts.review, 0));
  expect(queue).not.toBe(upcoming[0]);
  expect(overdue).toBeGreaterThan(0);
  const week = upcoming.slice(1, 8);
  const month = upcoming.slice(1, 31);
  const sum = (counts: number[]) => counts.reduce((a, b) => a + b, 0);

  await expect(page.locator(".stats-bento")).toHaveCount(0);
  await page.locator('.primary-nav a[href="#/stats"]').click();

  const region = page.getByRole("region", { name: "Review forecast" });
  await expect(region.getByTestId("forecast-today")).toHaveText(`${queue.toLocaleString("en")} cards`);
  await expect(region.getByTestId("forecast-overdue")).toContainText(`${overdue} overdue`);
  await expect(region.getByTestId("forecast-total")).toHaveText(`${sum(week)} cards`);
  await expect(region.locator(".forecast-col-val")).toHaveText(week.map(String));
  await expect(page.getByRole("region", { name: "Review history" })).toContainText("Your review history will appear here");

  const weekSlider = region.getByRole("slider");
  await expect(weekSlider).toHaveAttribute("aria-orientation", "horizontal");
  await weekSlider.press("Home");
  await weekSlider.press("ArrowRight");
  await expect(weekSlider).toHaveAttribute("aria-valuenow", "1");
  await weekSlider.press("End");
  await expect(weekSlider).toHaveAttribute("aria-valuenow", "6");
  await weekSlider.press("Home");
  await expect(weekSlider).toHaveAttribute("aria-valuenow", "0");
  await region.locator(".forecast-col").nth(2).hover();
  await expect(weekSlider).toHaveAttribute("aria-valuenow", "2");

  // Switch to 30-day view inside the same forecast section
  await region.getByRole("button", { name: "Next 30 days" }).click();
  await expect(region.getByTestId("forecast-total")).toHaveText(`${sum(month)} cards`);
  await expect(region.locator(".forecast-col")).toHaveCount(30);
  const monthSlider = region.getByRole("slider");
  await expect(monthSlider).toHaveAttribute("aria-orientation", "horizontal");
  await monthSlider.press("Home");
  await monthSlider.press("ArrowRight");
  await expect(monthSlider).toHaveAttribute("aria-valuenow", "1");
  await monthSlider.press("End");
  await expect(monthSlider).toHaveAttribute("aria-valuenow", "29");

  await page.setViewportSize({ width: 390, height: 844 });
  await region.locator(".forecast-col").nth(5).tap();
  await expect(monthSlider).toHaveAttribute("aria-valuenow", "5");

  await region.getByRole("button", { name: "Next 7 days" }).click();
  await region.locator(".forecast-col").nth(5).tap();
  await expect(region.getByRole("slider")).toHaveAttribute("aria-valuenow", "5");
});

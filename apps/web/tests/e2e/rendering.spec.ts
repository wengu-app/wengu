import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readAnkiPackage, writeAnkiPackage } from "@wengu/anki";
import { cardFrame, fixture, importFixture, openApp, openNote, pick, previewFrame, waitSide } from "./helpers.ts";

test("English uses Allo only for the wordmark, with stable UI type across languages", async ({ page }) => {
  await openApp(page, { lang: "zh" });
  await page.goto("./#/settings");
  const heading = page.locator(".page-title");
  const language = page.getByTestId("lang-setting");
  await expect(heading).not.toHaveCSS("font-family", /Allo/);
  await language.getByRole("radio", { name: "English" }).click();
  await expect(heading).not.toHaveCSS("font-family", /Allo/);
  await page.goto("./#/");
  const wordmark = page.locator(".brand-name");
  await expect(wordmark).toHaveCSS("font-family", /^"?Allo Friendly/);
  const loaded = await wordmark.evaluate(async (el) => {
    const { fontSize, fontWeight, fontFamily } = getComputedStyle(el);
    const faces = await document.fonts.load(`${fontWeight} ${fontSize} ${fontFamily}`, el.textContent!);
    return faces.some((face) => face.family.includes("Allo") && face.status === "loaded");
  });
  expect(loaded).toBe(true);
  await page.goto("./#/settings");
  await language.getByRole("radio", { name: "中文" }).click();
  await expect(heading).not.toHaveCSS("font-family", /Allo/);
});

test("Wengu mode: stock note types in Wengu typography; images, MathJax, furigana, cloze, audio", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __plays: string[] }).__plays = [];
    const orig = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      (window as unknown as { __plays: string[] }).__plays.push(this.currentSrc || this.src);
      return orig.call(this).catch(() => undefined);
    };
  });
  await openApp(page);
  await importFixture(page, "full-latest.apkg");

  await openNote(page, "capital", "France");
  const f = previewFrame(page);
  await expect(f.locator("body")).toHaveClass(/\bwg\b/);
  await expect(f.locator("#qa")).toContainText("What is the capital of France?");
  await expect(f.locator("#qa")).not.toHaveCSS("font-family", /arial|allo friendly/i);
  await page.getByRole("tab", { name: "Answer" }).click();
  await expect(f.locator("#qa hr#answer")).toHaveCount(1);
  await expect(f.locator("#qa")).toContainText("Paris");

  // image from the collection, as a blob: URL made inside the frame
  await openNote(page, "Which animal");
  const img = previewFrame(page).locator("#qa img");
  await expect(img).toHaveAttribute("src", /^blob:null\//);
  await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

  // MathJax (bundled) on a cloze card
  await openNote(page, "Euler");
  await expect(previewFrame(page).locator("#qa mjx-container").first()).toBeVisible({ timeout: 15_000 });
  await expect(previewFrame(page).locator("#qa .cloze")).toHaveCount(1);

  // [latex] without generated images: typeset by MathJax instead of a broken image
  await openNote(page, "LaTeX:");
  await expect(previewFrame(page).locator("#qa .wg-latex-fallback mjx-container").first()).toBeVisible({ timeout: 15_000 });

  // furigana and audio (vocab note type: Recognition / Production / Listening)
  const editor = await openNote(page, "好き", "猫");
  await page.getByRole("tab", { name: "Answer" }).click();
  await expect(previewFrame(page).locator("#qa ruby rt")).toHaveText("ねこ");
  await pick(editor.getByLabel("Cards").last(), "Listening");
  await page.getByRole("tab", { name: "Question" }).click();
  const play = previewFrame(page).locator("#qa button.replay-button");
  await expect(play).toHaveCount(1);
  await play.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __plays: string[] }).__plays.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { __plays: string[] }).__plays[0])).toMatch(/^blob:http/);
});

test("Web ignores legacy layout preferences and applies reading size in both themes", async ({ page }) => {
  await openApp(page, { settings: { renderDefault: "original" } });
  await importFixture(page, "full-latest.apkg");
  await page.goto("./#/settings");
  await expect(page.getByTestId("render-setting")).toHaveCount(0);
  await expect(page.getByTestId("nt-row")).toHaveCount(0);
  await openNote(page, "capital", "France");
  const f = previewFrame(page);
  await expect(f.locator("body")).toHaveClass(/\bwg\b/);
  await expect(f.locator("#qa")).not.toHaveCSS("font-family", /arial/i);
  const size = () => f.locator("body").evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.goto("./#/settings");
  await page.getByTestId("theme-setting").getByRole("radio", { name: "Dark" }).click();
  await page.getByTestId("card-size").getByRole("radio", { name: "Large", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await openNote(page, "capital", "France");
  await expect(f.locator("body")).toHaveClass(/nightMode/);
  await expect(f.locator("body")).toHaveCSS("background-color", "rgb(31, 32, 36)");
  expect(await size()).toBeCloseTo(normal * 1.2, 1);
});

test("Untrusted templates: interactive content stays sandboxed on a Wengu surface", async ({ page }) => {
  // A shared deck whose Basic template runs a script that tries to get out.
  const pkg = await readAnkiPackage(new Uint8Array(readFileSync(fixture("shared-latest.apkg"))));
  const basic = pkg.notetypes.find((n) => n.name === "Basic")!;
  basic.templates[0]!.qfmt = `<div class="front"><span style="font-size: 56px !important">{{Front}}</span></div><div class="secret">SECRET</div>
<script>
var d = document.body.dataset; d.ran = "1";
try { d.parent = parent.document.title ? "reachable" : "reachable"; } catch (e) { d.parent = "blocked"; }
try { localStorage.setItem("x", "1"); d.storage = "reachable"; } catch (e) { d.storage = "blocked"; }
try { indexedDB.open("x").onerror = function () { d.idb = "blocked"; }; d.idb = d.idb || "pending"; } catch (e) { d.idb = "blocked"; }
fetch(location.origin === "null" ? "http://localhost:5177/wengu/index.html" : "/wengu/index.html").then(function () { d.net = "reachable"; }, function () { d.net = "blocked"; });
var i = new Image(); i.onload = function () { d.img = "loaded"; }; i.onerror = function () { d.img = "blocked"; }; i.src = "http://localhost:5177/wengu/favicon.svg";
</script>`;
  basic.css += "\n.secret { display: none; } @media screen { .front { font: 42px Georgia; } }";
  const bytes = await writeAnkiPackage(pkg);
  await openApp(page);
  await importFixture(page, { name: "scripted.apkg", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });

  await page.goto("./#/settings");
  await expect(page.getByTestId("nt-row")).toHaveCount(0);

  await openNote(page, "capital", "France");
  const body = previewFrame(page).locator("body");
  await expect(body).toHaveClass(/wg-interactive card card1/);
  await expect(body).not.toHaveCSS("font-family", /arial/i);
  await expect(body).toHaveCSS("background-color", "rgb(255, 254, 250)");
  const prompt = previewFrame(page).locator(".front span");
  await expect(prompt).not.toHaveCSS("font-family", /Georgia/i);
  await expect(prompt).toHaveCSS("font-size", await body.evaluate(el => getComputedStyle(el).fontSize));
  await expect(body).toHaveAttribute("data-ran", "1");
  await expect(body).toHaveAttribute("data-parent", "blocked");
  await expect(body).toHaveAttribute("data-storage", "blocked");
  await expect(body).toHaveAttribute("data-net", "blocked");
  await expect(body).toHaveAttribute("data-img", "blocked");
  // the deck's own CSS still hides what it hides
  await expect(previewFrame(page).locator(".secret")).toBeHidden();

  // The same interactive template works in review without a user-facing mode.
  await page.goto("./#/review");
  for (let i = 0; i < 30; i++) {
    await expect(page.getByTestId("review")).toHaveAttribute("data-phase", "question");
    await waitSide(page, "question");
    if (await cardFrame(page).locator(".front").count()) break;
    await page.keyboard.press("Space");
    await page.keyboard.press("4");
    await page.waitForTimeout(50);
  }
  await expect(page.getByTestId("mode-note")).toHaveCount(0);
  await expect(page.getByTestId("mode-chip")).toHaveCount(0);
  await waitSide(page, "question");
  await expect(cardFrame(page).locator(".front span")).toHaveCSS("font-size", "19px");
  await expect(cardFrame(page).locator(".secret")).toBeHidden();
  await cardFrame(page).locator(".front").click();
  await waitSide(page, "answer");
});

test("Wengu typography: sans-serif body, short words centered, prose/cloze left-aligned without reveal jump", async ({ page }) => {
  await openApp(page);
  await importFixture(page, "full-latest.apkg");

  // Short vocabulary card (猫) stays centered on both sides in sans-serif typography.
  await openNote(page, "好き", "猫");
  const f = previewFrame(page);
  await expect(f.locator("body")).toHaveClass(/\bwg-center\b/);
  await expect(f.locator("#qa")).toHaveCSS("text-align", "center");
  await expect(f.locator("body")).not.toHaveCSS("font-family", /georgia|songti/i);
  await page.getByRole("tab", { name: "Answer" }).click();
  await expect(f.locator("body")).toHaveClass(/\bwg-center\b/);
  await expect(f.locator("#qa .wg-back")).toHaveCount(1);

  // Cloze sentence card stays left-aligned on both sides.
  await openNote(page, "Euler");
  await expect(f.locator("body")).not.toHaveClass(/\bwg-center\b/);
  await expect(f.locator("#qa")).toHaveCSS("text-align", "start");
  await page.getByRole("tab", { name: "Answer" }).click();
  await expect(f.locator("body")).not.toHaveClass(/\bwg-center\b/);
});

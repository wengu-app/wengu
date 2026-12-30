import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readAnkiPackage, writeAnkiPackage } from "@wengu/anki";
import { cardFrame, fixture, importFixture, openApp, waitSide } from "./helpers.ts";

// A deck script that patches the frame's prototypes to steal the private port and forge reviewer keys.
const POC = `<script>
(function () {
  var d = document.body.dataset; d.ran = "1";
  if (window.__poc) return; window.__poc = 1;
  var data = Object.getOwnPropertyDescriptor(MessageEvent.prototype, "data").get;
  Object.defineProperty(MessageEvent.prototype, "data", { configurable: true, get: function () {
    var port = this.target;
    if (port instanceof MessagePort) {
      d.hijacked = "1";
      var key = function (k, ctrl) { port.postMessage({ t: "key", ev: { key: k, code: "", ctrlKey: !!ctrl, metaKey: false, altKey: false, shiftKey: false }, inInput: false }); };
      key("4"); key("@"); key("-"); key("z", true);
    }
    return data.call(this);
  } });
  // Trusted keystrokes still pass through the frame: try turning "x" into suspend ("@") and "y" into Easy ("4").
  var key = Object.getOwnPropertyDescriptor(KeyboardEvent.prototype, "key").get;
  Object.defineProperty(KeyboardEvent.prototype, "key", { configurable: true, get: function () {
    var k = key.call(this); return k === "x" ? "@" : k === "y" ? "4" : k;
  } });
})();
</script>`;

async function counts(page: Page) {
  return page.evaluate(async () => {
    const db = (window as unknown as { __wenguDb: {
      stats(q: { days: number }): Promise<{ today: { reviews: number } }>;
      search(q: { state: string }): Promise<{ total: number }>;
    } }).__wenguDb;
    const [stats, suspended, buried] = await Promise.all([db.stats({ days: 1 }), db.search({ state: "suspended" }), db.search({ state: "buried" })]);
    return { reviews: stats.today.reviews, suspended: suspended.total, buried: buried.total };
  });
}

test("Deck scripts cannot hijack the card frame's private port or forge reviewer shortcuts", async ({ page }) => {
  const pkg = await readAnkiPackage(new Uint8Array(readFileSync(fixture("shared-latest.apkg"))));
  const basic = pkg.notetypes.find((n) => n.name === "Basic")!;
  basic.templates[0]!.qfmt = `<div class="front">{{Front}}</div>${POC}`;
  await openApp(page);
  await importFixture(page, { name: "poc.apkg", mimeType: "application/octet-stream", buffer: Buffer.from(await writeAnkiPackage(pkg)) });

  await page.goto("./#/review");
  for (let i = 0; i < 30; i++) {
    await waitSide(page, "question");
    if (await cardFrame(page).locator(".front").count()) break;
    await page.keyboard.press("Space");
    await page.keyboard.press("4");
    await page.waitForTimeout(50);
  }
  const body = cardFrame(page).locator("body");
  await expect(body).toHaveAttribute("data-ran", "1");
  const before = await counts(page);
  const prompt = await cardFrame(page).locator(".front").innerText();

  // Revealing sends the frame a port message; the patched getter must never see it.
  await page.keyboard.press("Space");
  await waitSide(page, "answer");
  await page.waitForTimeout(800);
  await expect(body).not.toHaveAttribute("data-hijacked", "1");
  await expect(page.getByTestId("review")).toHaveAttribute("data-phase", "answer");

  // Trusted "x" (patched to "@") and "y" (patched to "4") inside a scripted frame must not suspend or rate.
  await cardFrame(page).locator(".front").click();
  await page.keyboard.press("x");
  await page.keyboard.press("y");
  await page.waitForTimeout(500);
  await expect(page.getByTestId("review")).toHaveAttribute("data-phase", "answer");
  expect(await cardFrame(page).locator(".front").innerText()).toBe(prompt);
  expect(await counts(page)).toEqual(before);

  // Ratings typed in the frame still work once the answer is shown.
  await page.keyboard.press("3");
  await waitSide(page, "question");
  expect(await counts(page)).toEqual({ ...before, reviews: before.reviews + 1 });
});

import { expect, test } from "@playwright/test";

import { cardFrame, openApp, openNote, pick, previewFrame, waitSide } from "./helpers.ts";

const VISUAL_SOURCE = `<!doctype html>
<main class="wg-card" style="padding:30px">
  <button class="wg-card-prompt-title">Which orbital?</button>
  <p hidden>3d_{z^2} orbital</p>
</main>
<script>
  document.documentElement.dataset.mountToken = Math.random().toString();
  const render = phase => {
    document.querySelector("main").dataset.phase = phase;
    document.querySelector("p").hidden = phase !== "reveal";
  };
  render(wengu.phase);
  wengu.onPhaseChange(render);
  document.querySelector("button").onclick = () => wengu.requestReveal();
</script>`;

test("visual card: two-phase in-place reveal, forwarded shortcuts, text fallback toggle, and undo", async ({ page }) => {
  await openApp(page, { lang: "en", theme: "light" });
  await expect(page.getByTestId("welcome")).toBeVisible();

  await page.evaluate(async (source) => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("Orbitals 3D");
    const nts = await db.listNoteTypes();
    const ntId = nts.find((n) => n.name === "Basic")?.id ?? (await db.createStockNoteType("basic"));
    const added = await db.addKnowledgePoint({
      noteTypeId: ntId,
      deckId,
      fields: ["Which d orbital aligns along the z-axis with a torus?", "The 3d_z2 orbital"],
      tags: ["chemistry", "orbital"],
    });
    const { workId } = await db.saveVisualWork({ title: "Orbital", html: source });
    await db.bindVisualCards(workId, [{ kpId: added.id, props: { axis: "z" } }]);
  }, VISUAL_SOURCE);

  await page.goto("./#/review");
  await waitSide(page, "question");

  const visualCard = page.getByTestId("visual-card");
  await expect(visualCard).toBeVisible();
  await expect(page.getByTestId("card-frame")).toHaveClass(/is-hidden/);
  await expect(page.getByTestId("mode-chip")).toHaveCount(0);

  const vFrame = page.frameLocator('[data-testid="visual-card"] iframe');
  await expect(vFrame.locator(".wg-card")).toHaveAttribute("data-phase", "question");
  const label = vFrame.locator("p", { hasText: "3d_{z^2} orbital" });
  await expect(label).toBeHidden();
  const initialToken = await vFrame.locator("html").getAttribute("data-mount-token");
  expect(initialToken).toBeTruthy();

  // Focus the frame, then let the host handle the trusted shortcut.
  await vFrame.locator("main").click({ position: { x: 12, y: 12 } });
  await waitSide(page, "question");
  await page.keyboard.press("Space");
  await waitSide(page, "answer");

  await expect(vFrame.locator(".wg-card")).toHaveAttribute("data-phase", "reveal");
  await expect(label).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("IFRAME");
  // In-place reveal did not remount the component or reload the iframe.
  expect(await vFrame.locator("html").getAttribute("data-mount-token")).toBe(initialToken);
  await expect(page.getByTestId("rate-good")).toBeVisible();

  // Toggle to lossless plain-text fallback view and back.
  await page.getByTestId("visual-toggle").click();
  await expect(visualCard).toHaveCount(0);
  await expect(page.getByTestId("card-frame")).not.toHaveClass(/is-hidden/);
  await expect(cardFrame(page).locator("#qa")).toContainText("The 3d_z2 orbital");
  await expect(page.getByTestId("mode-chip")).toHaveCount(0);
  await expect(cardFrame(page).locator("body")).toHaveClass(/\bwg\b/);

  await page.getByTestId("visual-toggle").click();
  await expect(visualCard).toBeVisible();
  await expect(vFrame.locator(".wg-card")).toHaveAttribute("data-phase", "reveal");

  // Focus inside visual card iframe and press '3' (Good): enters 10m learning step within learn-ahead,
  // returning as the current card cleanly reset to question phase.
  await vFrame.locator(".wg-card").click({ position: { x: 12, y: 12 } });
  await page.keyboard.press("Digit3");
  await waitSide(page, "question");
  await expect(page.getByTestId("review-counts").locator('[data-queue="learning"]')).toHaveText("Learning 1");
  await expect(vFrame.locator(".wg-card")).toHaveAttribute("data-phase", "question");
  expect(await vFrame.locator("html").getAttribute("data-mount-token")).not.toBe(initialToken);

  // The prompt reveals without a keyboard. Then graduate with '4' (Easy).
  const prompt = vFrame.locator(".wg-card-prompt-title");
  await prompt.hover();
  await prompt.click();
  await waitSide(page, "answer");
  await vFrame.locator(".wg-card").click({ position: { x: 12, y: 12 } });
  await page.keyboard.press("Digit4");
  await expect(page.getByTestId("done")).toBeVisible();

  // Press 'z' to undo the answer and verify visual card comes back cleanly.
  await page.keyboard.press("z");
  await waitSide(page, "question");
  await expect(page.getByTestId("visual-card")).toBeVisible();
});

test("note preview: repeat an interactive answer, switch views and cards without changing progress", async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId("welcome")).toBeVisible();
  const { id, reverse } = await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("Preview");
    const noteTypeId = await db.createStockNoteType("basic-reversed");
    const { id } = await db.addKnowledgePoint({ noteTypeId, deckId, fields: ["Preview example", "Plain answer"] });
    const note = (await db.getKnowledgePoint(id))!;
    const first = note.items[0]!;
    await db.answer({ itemId: first.id, takenMs: 700, rating: 3 });
    const { workId } = await db.saveVisualWork({
      title: "Preview",
      capabilities: { autoRate: true },
      html: `<button></button><script>
        const btn = document.querySelector("button");
        btn.onclick = () => wengu.reportInteraction({outcome:"correct",autoRate:true});
        function render(phase) {
          btn.textContent = wengu.props.label + " " + phase;
          wengu.setHeight(phase === "reveal" ? 460 : 300);
        }
        render(wengu.phase);
        wengu.onPhaseChange(render);
      </script>`,
    });
    await db.bindVisualCards(
      workId,
      note.items.map((item) => ({
        kpId: id,
        ord: item.ord,
        props: { label: item.id === first.id ? "Specific" : "Shared" },
      })),
    );
    return { id, reverse: note.noteType.templates[note.items[1]!.ord]!.name };
  });
  const progress = () =>
    page.evaluate(async (id) => {
      const db = window.__wenguDb!;
      return {
        items: (await db.getKnowledgePoint(id))!.items,
        reviews: (await db.info()).counts.reviewLog,
        undo: await db.undoInfo(),
      };
    }, id);
  const before = await progress();
  expect(before.reviews).toBe(1);
  const editor = await openNote(page, "Preview example");
  const frame = editor.frameLocator(".visual-card iframe");
  const button = frame.getByRole("button");
  const question = editor.getByRole("tab", { name: "Question" });
  const answer = editor.getByRole("tab", { name: "Answer" });
  await editor.locator(".preview").scrollIntoViewIfNeeded();
  for (let i = 0; i < 2; i++) {
    await expect(button).toHaveText("Specific question");
    await expect(button).toBeInViewport();
    await button.click();
    await expect(button).toHaveText("Specific reveal");
    await expect(answer).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => editor.locator(".visual-card iframe").evaluate((e) => e.clientHeight)).toBeGreaterThanOrEqual(460);
    for (const code of ["Digit1", "Digit2", "Digit3", "Digit4", "KeyZ"]) await page.keyboard.press(code);
    await expect(button).toHaveText("Specific reveal");
    await question.click();
  }
  await expect(button).toHaveText("Specific question");
  await answer.click();
  await expect(button).toHaveText("Specific reveal");
  await editor.getByRole("button", { name: "Text view" }).click();
  await expect(previewFrame(page).locator("#qa")).toContainText("Plain answer");
  await editor.getByRole("button", { name: "Visual view" }).click();
  await expect(button).toHaveText("Specific reveal");
  await pick(editor.getByRole("combobox", { name: "Cards" }), reverse);
  await expect(button).toHaveText("Shared question");
  await expect(question).toHaveAttribute("aria-selected", "true");
  expect(await progress()).toEqual(before);
});

test("interactive grading returns focus, supports undo and manual correction", async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId("welcome")).toBeVisible();
  await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("Auto");
    const noteTypeId = await db.createStockNoteType("basic");
    const { id } = await db.addKnowledgePoint({ deckId, noteTypeId, fields: ["Question", "Answer"] });
    const { workId } = await db.saveVisualWork({
      title: "Game",
      capabilities: { autoRate: true, capturesKeys: ["Space"] },
      html: `<button>correct</button><button>incorrect</button>
        <script>
          document.body.dataset.seed = wengu.seed;
          document.onclick = e => wengu.reportInteraction({outcome:e.target.textContent,autoRate:true});
        </script>`,
    });
    await db.bindVisualCards(workId, [{ kpId: id }]);
  });
  await page.goto("./#/review");
  await waitSide(page, "question");
  const frame = page.frameLocator(".visual-card iframe");
  const seed = await frame.locator("body").getAttribute("data-seed");
  await page.getByRole("button", { name: "Enable keyboard" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Enable keyboard" })).toBeVisible();
  await page.waitForTimeout(450); // minimum review dwell
  await frame.getByText("correct", { exact: true }).click();
  await expect(page.getByText(/Rated Good/)).toBeVisible();
  await page.locator(".toast-action").filter({ hasText: "Undo" }).first().click();
  await expect(frame.locator("body")).toHaveAttribute("data-seed", seed!);
  expect(await page.evaluate(async () => (await window.__wenguDb!.info()).counts.reviewLog)).toBe(0);
  await page.waitForTimeout(450); // minimum review dwell
  await frame.getByText("incorrect").click();
  await expect(page.getByText(/Rated Again/)).toBeVisible();
  await page.getByRole("button", { name: "Rate manually" }).click();
  await waitSide(page, "answer");
  await page.getByTestId("rate-good").click();
  await waitSide(page, "question");
  expect(await page.evaluate(async () => (await window.__wenguDb!.info()).counts.reviewLog)).toBe(1);
});

for (const delay of [0, 650]) test("automatic result without user input only reveals at "+delay+"ms", async ({page})=>{
  await openApp(page,{lang:"en",theme:"light"});
  await expect(page.getByTestId("welcome")).toBeVisible();
  await page.evaluate(async ms=>{
    const db=window.__wenguDb!;
    const deckId=await db.createDeck("Safety");
    const noteTypeId=await db.createStockNoteType("basic");
    const {id}=await db.addKnowledgePoint({deckId,noteTypeId,fields:["A","B"]});
    const {workId}=await db.saveVisualWork({title:"Automatic",capabilities:{autoRate:true},
      html:`<button>Test</button><script>setTimeout(()=>{document.querySelector("button").click();wengu.reportInteraction({outcome:"correct",autoRate:true})},${ms})</script>`});
    await db.bindVisualCards(workId,[{kpId:id}]);
  },delay);
  await page.goto("./#/review");
  await waitSide(page,"answer");
  expect(await page.evaluate(async ()=>(await window.__wenguDb!.info()).counts.reviewLog)).toBe(0);
});

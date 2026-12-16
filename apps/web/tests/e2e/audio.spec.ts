import { expect, test, type Page } from "@playwright/test";
import { cardFrame, openApp, openNote, waitSide } from "./helpers.ts";

async function make(page: Page) {
  await openApp(page, { lang: "zh" });
  await page.getByTestId("start-local").click();
  await page.getByTestId("welcome-create-deck").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("日常英语");
  await dialog.getByRole("button", { name: "创建", exact: true }).click();
  await page.locator(".stock-card").first().click();
  await page.getByTestId("add-field-0").locator(".fe-rich").fill("How’s it going?");
  await page.getByTestId("add-field-1").locator(".fe-rich").fill("最近怎么样？");
  await page.getByTestId("add-field-0").locator(".fe-rich").click();
  await page.getByTestId("add-field-0").getByRole("button", { name: "添加音频" }).click();
}

test("upload, audition, save, replay and remove a sound tag", async ({ page }) => {
  await make(page);
  const dialog = page.getByRole("dialog");
  const file = page.getByTestId("audio-file");
  const insert = dialog.getByRole("button", { name: "插入音频" });
  await file.setInputFiles({ name: "bad.wav", mimeType: "audio/wav", buffer: Buffer.from("not audio") });
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(insert).toBeDisabled();
  await dialog.getByText("重新选择").click();
  const sample = new Int16Array(16000).map((_, i) => Math.sin(i / 15) * 12000);
  const buffer = Buffer.alloc(44 + sample.byteLength);
  buffer.write("RIFF"); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16000, 24); buffer.writeUInt32LE(32000, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write("data", 36);
  buffer.writeUInt32LE(sample.byteLength, 40); Buffer.from(sample.buffer).copy(buffer, 44);
  await file.setInputFiles({ name: "hello[1].wav", mimeType: "audio/wav", buffer });
  await insert.click();
  const field = page.getByTestId("add-field-0");
  await field.getByRole("button", { name: "播放 hello_1_.wav" }).click();
  await expect(field.locator(".fe-sound.is-playing")).toHaveCount(1);
  await field.getByRole("button", { name: "暂停 hello_1_.wav" }).click();
  await field.getByRole("button", { name: "播放 hello_1_.wav" }).click();
  await expect(field.locator(".fe-sound.is-playing")).toHaveCount(1);
  await field.getByTitle("HTML").click();
  await expect(field.locator("textarea")).toHaveValue("How’s it going?[sound:hello_1_.wav]");
  await page.getByTestId("add-note-submit").click();
  await expect(field.locator(".fe-rich")).toBeEmpty();
  await page.goto("./#/review");
  await waitSide(page, "question");
  await cardFrame(page).locator("#qa button.replay-button").click();
  const editor = await openNote(page, "going");
  await editor.getByRole("button", { name: "移除 hello_1_.wav" }).click();
  await editor.getByTestId("save-note").click();
  await expect(editor.getByTestId("save-note")).toBeDisabled();
  await page.reload();
  const saved = await openNote(page, "going");
  await expect(saved.locator(".fe-sound")).toHaveCount(0);
  await expect(saved.getByTestId("field-0").locator(".fe-rich")).toHaveText("How’s it going?");
});

test("record, discard, retry and insert audio on a narrow screen", async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, locale: "zh-CN", viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    const page = await ctx.newPage();
    await make(page);
    await page.evaluate(() => {
      const sources: MediaStream[] = [];
      MediaDevices.prototype.getUserMedia = async () => {
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        const dest = ctx.createMediaStreamDestination();
        osc.connect(dest);
        osc.start();
        sources.push(dest.stream);
        return dest.stream;
      };
      Object.assign(window, { sources });
    });
    const dialog = page.getByRole("dialog");
    const start = dialog.getByText("开始录音");
    const stopped = () => page.evaluate(() => (window as unknown as {sources: MediaStream[]}).sources.every(s => !s.active));
    await start.tap();
    await expect(dialog.getByText("00:00")).toBeVisible();
    await dialog.getByText("取消").tap();
    await expect.poll(stopped).toBe(true);
    await page.getByTestId("add-field-0").getByRole("button", { name: "添加音频" }).tap();
    await start.tap();
    await expect(dialog.getByText("00:01")).toBeVisible();
    if (process.env.WENGU_SHOTS) await page.screenshot({path:process.env.WENGU_SHOTS + "/record.png"});
    await dialog.getByText("结束录音").tap();
    await expect.poll(stopped).toBe(true);
    await dialog.getByText("插入音频").tap();
    const chip = page.locator(".fe-sound");
    await expect(chip).toHaveCount(1);
    if (process.env.WENGU_SHOTS) await page.screenshot({path:process.env.WENGU_SHOTS + "/inserted.png"});
    const name = await chip.getAttribute("data-wg-sound");
    expect(name).toMatch(/^voice-\d+\.wav$/);
    expect(await page.evaluate(async n => {
      const b = (await window.__wenguDb!.getMedia([n]))[n]!;
      const pcm = new Int16Array(await b.arrayBuffer(), 44);
      return b.type === "audio/wav" && pcm.length > 16000 && pcm.some(x => x > 1000);
    }, name!)).toBe(true);
  } finally { await ctx.close(); }
});

test("microphone denial still allows file upload", async ({ page }) => {
  await make(page);
  await page.evaluate(() => {
    MediaDevices.prototype.getUserMedia = async () => { throw new DOMException("blocked", "NotAllowedError"); };
  });
  const dialog = page.getByRole("dialog");
  await dialog.getByText("开始录音").click();
  await expect(dialog.getByRole("alert")).toContainText("允许使用麦克风");
  await expect(dialog.getByText("上传音频")).toBeEnabled();
});

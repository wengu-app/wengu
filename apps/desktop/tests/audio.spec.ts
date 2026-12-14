import { expect, test } from "@playwright/test";
import { launch, useTestSettings } from "./launch.ts";

test("only the editor can request microphone audio, never camera access", async () => {
  const app = await launch({ args: ["--use-fake-device-for-media-stream"] });
  try {
    const page = app.page;
    await useTestSettings(page);
    const blocked = () => page.evaluate(async () => {
      const denied = async (constraints: MediaStreamConstraints) => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia(constraints);
          stream.getTracks().forEach(t => t.stop());
          return false;
        } catch { return true; }
      };
      return [await denied({ video: true }), await denied({ audio: true })];
    });
    expect(await blocked()).toEqual([true, true]);
    await page.getByTestId("start-local").click();
    await page.getByTestId("welcome-create-deck").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox").fill("English");
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await page.locator(".stock-card").first().click();
    const front = page.getByTestId("add-field-0");
    await front.getByRole("button", { name: "Add audio" }).click();
    await dialog.getByText("Start recording").click();
    await expect(dialog.getByText("00:01")).toBeVisible({timeout: 6000});
    await dialog.getByText("Stop recording").click();
    await dialog.getByText("Insert audio").click();
    await expect(front.locator(".fe-sound")).toHaveCount(1);
    expect(await blocked()).toEqual([true, true]);
  } finally {
    await app.close();
  }
});

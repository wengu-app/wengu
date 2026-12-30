import {test,expect} from "@playwright/test";
import {mount,openHarness,componentFrame,events,waitForStatus} from "./helpers.ts";
import {checkArtifact} from "../src/static-check.ts";
test("Artifact lifecycle, trusted key forwarding, deterministic random and theme",async({page})=>{
  await openHarness(page);
  const html=`<div>Test</div><script>
  document.addEventListener('DOMContentLoaded',()=>document.body.dataset.dom='ok');
  window.addEventListener('load',()=>document.body.dataset.token=wengu.random());
  wengu.setHeight(410);
  wengu.onPhaseChange(()=>document.body.dataset.answer=wengu.note.back);
  window.dispatchEvent(new KeyboardEvent("keydown",{code:"Digit3"}))
  </script>`;
  await mount(page,{html});
  await waitForStatus(page,"ready");
  const body=componentFrame(page).locator("body");
  await expect(body).toHaveAttribute("data-dom","ok");
  const token=await body.getAttribute("data-token");
  expect(token).toBeTruthy();
  expect(await page.evaluate(()=>window.harness.iframeHeight())).toBe("410px");
  expect((await events(page)).filter(e=>e.type==="shortcut")).toHaveLength(0);
  await body.click();await page.keyboard.press("Space");
  await expect.poll(async()=> (await events(page)).filter(e=>e.type==="shortcut").length).toBe(1);
  await page.evaluate(()=>{window.harness.setTheme("dark");window.harness.setPhase("reveal")});
  await expect(body).toHaveAttribute("data-answer","back");
  await expect(componentFrame(page).locator("html")).toHaveAttribute("data-theme","dark");
  await mount(page,{html});await waitForStatus(page,"ready");
  await expect(componentFrame(page).locator("body")).toHaveAttribute("data-token",token!);
});
test("HTML policy checks events, inline scripts and remote styles",()=>{
  for(const html of ['<img src="https://invalid.example/">','<b onclick="fetch(1)">','<script>parent.postMessage(1)</script>','<style>@import "a"</style>'])expect(checkArtifact(html).ok).toBe(false);
  expect(checkArtifact('<script type="module">import * as D from "d3"</script>').libraries).toEqual(["d3"]);
});
test("A benign ResizeObserver loop does not fail the Artifact, other errors still do",async({page})=>{
  await openHarness(page);
  await mount(page,{html:`<div id="box">Resize</div><script>
  const box=document.getElementById("box");let n=0;
  new ResizeObserver(()=>{if(n++<5)box.style.width=(100+n*10)+"px"}).observe(box);
  dispatchEvent(new ErrorEvent("error",{message:"ResizeObserver loop limit exceeded"}));
  </script>`});
  await waitForStatus(page,"ready");
  await page.waitForTimeout(300);
  expect(await page.evaluate(()=>window.harness.status())).toBe("ready");
  expect((await events(page)).filter(e=>e.type==="error")).toHaveLength(0);
  await componentFrame(page).evaluate(()=>dispatchEvent(new ErrorEvent("error",{message:"boom"})));
  await waitForStatus(page,"error");
});

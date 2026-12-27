import type { WorkInput } from "@wengu/core";
import { ArtifactHost, checkArtifact } from "@wengu/runtime";
import { visualDelivery, loadVisualLibraries } from "./visualLibs.ts";
export type VisualVerifier = (input: WorkInput & { props: Record<string, unknown> }) => Promise<void>;
export const verifyVisualCard: VisualVerifier = async (input) => {
  const check = checkArtifact(input.html);
  if (!check.ok) throw Error(check.errors.join(", "));
  const libraries = await loadVisualLibraries(input.libraries ?? check.libraries);
  const assets = Object.fromEntries(
    Object.entries(input.assets ?? {}).map(([k, v]) => [k, new Blob([v.data as BlobPart], { type: v.mime })]),
  );
  const slot = document.createElement("div");
  slot.inert = true;
  // Chromium suspends animation frames in cross-origin frames outside the viewport.
  // Keep the verifier in view but inert and invisible, including to assistive tech.
  slot.style.cssText = "position:fixed;width:780px;left:0;top:0;opacity:0;pointer-events:none";
  document.body.append(slot);
  let host: ArtifactHost | undefined, timer: number | undefined, settle: number | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      timer = window.setTimeout(() => reject(Error("Artifact verification timed out")), 12000);
      host = new ArtifactHost({
        ...visualDelivery(),
        container: slot,
        hostCspCheck: "off",
        artifact: {
          html: input.html,
          props: input.props,
          context: "verify",
          phase: "question",
          theme: "light",
          seed: "verify",
          libraries,
          assets,
          capabilities: input.capabilities,
          note: { front: "Question", back: "Answer", tags: [], ord: 0 },
        },
        onEvent(e) {
          if (e.type === "ready") {
            host?.setTheme("dark");
            host?.setPhase("reveal");
          }
          if (e.type === "phase" && e.phase === "reveal") settle = window.setTimeout(resolve, 200);
          if (e.type === "killed" || e.type === "error") reject(Error(e.type === "error" ? e.message : e.reason));
        },
      });
    });
  } finally {
    clearTimeout(timer);
    clearTimeout(settle);
    host?.destroy();
    slot.remove();
  }
};

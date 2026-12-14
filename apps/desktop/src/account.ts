import { app, safeStorage } from "electron";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { officialOrigin, type AccountRequest } from "../../web/src/lib/syncTransport.ts";

// Keep the HttpOnly session in the main process. Never return cookie headers over IPC.
const file = () => path.join(app.getPath("userData"), "account-session");
let session: string | undefined;
function encryptedStorage() {
  return safeStorage.isEncryptionAvailable() &&
    (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text");
}

export function accountCookie(space?: string) {
  if (!space) return;
  if (!session && encryptedStorage()) {
    try { session = safeStorage.decryptString(readFileSync(file())); } catch { return; }
  }
  return session?.startsWith("__Host-wengu=" + space + ".") ? session : undefined;
}

export async function accountRequest(input: AccountRequest) {
  const { action, email, password, space } = input;
  if (action !== "register" && action !== "login" && action !== "logout") throw Error("Invalid account action");
  const logout = action === "logout";
  const cookie = logout ? accountCookie(space) : undefined;
  if (logout && !cookie) return { status: 204 };
  const headers = new Headers({ Origin: officialOrigin, "Content-Type": "application/json" });
  if (cookie && space) {
    headers.set("Cookie", cookie);
    headers.set("X-Wengu-Space", space);
  }
  const res = await fetch(officialOrigin + "/api/v1/auth/" + action, {
    method: "POST", headers, body: JSON.stringify(logout ? {} : { email, password }),
    signal: AbortSignal.timeout(20000), redirect: "error",
  });
  if (!res.ok && !(logout && res.status === 401)) return { status: res.status };
  if (logout) {
    session = undefined;
    rmSync(file(), { force: true });
    return { status: 204 };
  }
  const profile = await res.json() as { space: string; email: string };
  const value = res.headers.get("set-cookie")?.split(";")[0];
  if (!value || !/^__Host-wengu=[a-f0-9]{32}\.[a-f0-9]{64}$/.test(value) ||
      !value.startsWith("__Host-wengu=" + profile.space + ".") || typeof profile.email !== "string")
    throw Error("Invalid account session");
  if (encryptedStorage()) {
    const temp = file() + ".tmp";
    writeFileSync(temp, safeStorage.encryptString(value), { mode: 0o600 });
    renameSync(temp, file());
  } else {
    // Without a secure OS key store the session lasts only until quit.
    rmSync(file(), { force: true });
  }
  session = value;
  return { status: res.status, profile: { space: profile.space, email: profile.email } };
}

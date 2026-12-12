export const hosted = import.meta.env?.VITE_WENGU_OFFICIAL === "1";
const key = "wengu.account";
export type Profile = { email: string; space: string };

function load(): Profile | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    return saved && /^[a-f0-9]{32}$/.test(saved.space) ? saved : null;
  } catch { return null; }
}

// Cached identity selects an offline database. Only the HttpOnly cookie authenticates requests.
export const profile = hosted ? load() : null;
if (hosted) {
  const check = () => { if (load()?.space !== profile?.space) location.reload(); };
  window.addEventListener("storage", check);
  window.addEventListener("pageshow", check);
}
export function switchProfile(next: Profile | null) {
  if (next) localStorage.setItem(key, JSON.stringify(next));
  else localStorage.removeItem(key);
  history.replaceState(null, "", next ? "/" : "/#/login");
  location.reload();
}
export async function auth(action: "login" | "register" | "logout", data: Record<string,string>) {
  return fetch("/api/v1/auth/" + action, {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json", "X-Wengu-Space": profile?.space ?? "" },
    body: JSON.stringify(data), signal: AbortSignal.timeout(20000),
  });
}

export function sessionExpired() {
  if (load()?.space === profile?.space) switchProfile(null);
  else location.reload();
}

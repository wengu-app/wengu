import { useEffect, useState } from "react";
import { auth, switchProfile } from "../lib/account.ts";
import { useT } from "../lib/i18n.ts";
import { useApp } from "../lib/app.tsx";

type Field = "email" | "password";
type FormError = "taken" | "wrong" | "slow" | "error" |
  "emailMissing" | "emailInvalid" | "passwordMissing" | "passwordShort" | "passwordLong";

function errorField(error: FormError | null): Field | undefined {
  if (error === "taken" || error?.startsWith("email")) return "email";
  if (error?.startsWith("password")) return "password";
}

function validate(email: HTMLInputElement, password: string): FormError | null {
  if (!email.value) return "emailMissing";
  if (email.validity.typeMismatch || !email.value.split("@")[1]?.includes(".")) return "emailInvalid";
  if (!password) return "passwordMissing";
  if ([...password].length < 10) return "passwordShort";
  if (new TextEncoder().encode(password).length > 256) return "passwordLong";
  return null;
}

export function Account() {
  const t = useT();
  const { info } = useApp();
  const [signup, setSignup] = useState(location.hash === "#/register");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const field = errorField(error);
  const alert = error && <span id="account-error" role="alert" className="error-text">{t(`account.${error}`)}</span>;
  useEffect(() => {
    const change = () => { setSignup(location.hash === "#/register"); setError(null); };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  return (
    <div className="account-page">
      <div className="account-wrap">
        <a className="start-back" href="#/">{t("common.back")}</a>
        <section className="account-card">
          <h1>{t(signup ? "account.create" : "account.welcome")}</h1>
          <p>{t(info.counts.reviewItems ? "start.separate" : signup ? "account.intro" : "account.resume")}</p>
          <form key={String(signup)} noValidate onInput={() => setError(null)} onSubmit={async e => {
            e.preventDefault();
            if (busy) return;
            const form = e.currentTarget;
            const email = form.elements.namedItem("email") as HTMLInputElement;
            const passwordInput = form.elements.namedItem("password") as HTMLInputElement;
            const password = passwordInput.value;
            const problem = validate(email, password);
            if (problem) {
              setError(problem);
              (errorField(problem) === "email" ? email : passwordInput).focus();
              return;
            }
            setError(null); setBusy(true);
            try {
              const res = await auth(signup ? "register" : "login", {
                email: email.value.trim(), password,
              });
              if (!res.ok) {
                setError(res.status === 409 ? "taken" : res.status === 401 ? "wrong" :
                  res.status === 400 ? "emailInvalid" : res.status === 429 ? "slow" : "error");
                return;
              }
              const next = await res.json();
              localStorage.setItem("wengu.localCount", String(info.counts.reviewItems));
              switchProfile(next);
            } catch { setError("error"); }
            finally { setBusy(false); }
          }}>
            <label className="field">{t("account.email")}
              <input className="input" required name="email" type="email" autoComplete="email"
                aria-invalid={field === "email"} aria-describedby={field === "email" ? "account-error" : undefined}
                autoCapitalize="none" spellCheck={false} maxLength={254} placeholder="you@example.com" />
              {field === "email" && alert}
            </label>
            <label className="field">{t("account.password")}
              <input className="input" required name="password" type="password" autoComplete={signup ? "new-password" : "current-password"}
                aria-invalid={field === "password"} aria-describedby={field === "password" ? "account-error" : undefined}
                placeholder={t(signup ? "account.length" : "account.password")} />
              {field === "password" && alert}
            </label>
            {!field && alert}
            <button className="btn btn-primary" disabled={busy}>{t(busy ? "account.busy" : signup ? "account.signup" : "account.login")}</button>
          </form>
          <div className="account-switch">
            {t(signup ? "account.existing" : "account.new")}
            <button disabled={busy} type="button" onClick={() => {
              history.replaceState(null, "", signup ? "#/login" : "#/register");
              setSignup(!signup); setError(null);
            }}>{t(signup ? "account.login" : "account.signup")}</button>
          </div>
          <a className="start-link account-server" href="#/server">{t("start.server")}</a>
        </section>
        <p className="account-note">{t("account.notice")}</p>
      </div>
    </div>
  );
}

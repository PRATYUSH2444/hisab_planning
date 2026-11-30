import { api, signedIn, useConfig, useMe } from "@hisab/api-client";
import type { User } from "@hisab/contracts";
import { ArrowLeftIcon, EnvelopeSimpleIcon } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router";
import { inputClass } from "../components/controls";
import { ErrorNote, Loading } from "../components/feedback";
import { LanguageToggle } from "../components/LanguageToggle";
import { LogoMark } from "../components/Logo";
import { PrimaryButton } from "../components/Screen";
import { ThemeToggle } from "../components/ThemeToggle";

const CODE_LENGTH = 6;
const RESEND_SECONDS = 30;

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize(options: { client_id: string; callback: (response: { credential: string }) => void }): void;
          renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
        };
      };
    };
  }
}

let googleScript: Promise<void> | null = null;
function loadGoogleScript(): Promise<void> {
  googleScript ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      googleScript = null;
      reject(new Error("Google sign-in failed to load"));
    };
    document.head.append(script);
  });
  return googleScript;
}

function GoogleButton({ clientId, onCredential }: { clientId: string; onCredential: (c: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onCredential);
  cb.current = onCredential;

  useEffect(() => {
    let cancelled = false;
    void loadGoogleScript().then(() => {
      if (cancelled || !window.google || !ref.current) return;
      window.google.accounts.id.initialize({ client_id: clientId, callback: (r) => cb.current(r.credential) });
      ref.current.replaceChildren();
      window.google.accounts.id.renderButton(ref.current, {
        type: "standard",
        theme: "outline",
        size: "large",
        shape: "pill",
        text: "continue_with",
        width: String(Math.min(ref.current.offsetWidth || 320, 380)),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  return <div ref={ref} className="flex justify-center" />;
}

function CodeInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const setFrom = (index: number, typed: string) => {
    const digits = typed.replace(/\D/g, "");
    if (!digits) return;
    const next = (value.slice(0, index) + digits).slice(0, CODE_LENGTH);
    onChange(next);
    refs.current[Math.min(next.length, CODE_LENGTH - 1)]?.focus();
  };
  return (
    <div className="flex justify-between gap-2" role="group" aria-label={t("login.codeLabel")}>
      {Array.from({ length: CODE_LENGTH }, (_, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={value[i] ?? ""}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={t("login.digit", { n: i + 1 })}
          maxLength={CODE_LENGTH}
          onChange={(e) => setFrom(i, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Backspace") {
              e.preventDefault();
              const at = value[i] ? i : i - 1;
              if (at < 0) return;
              onChange(value.slice(0, at));
              refs.current[at]?.focus();
            }
          }}
          onFocus={(e) => e.target.select()}
          className="num h-14 w-full min-w-0 rounded-xl border border-line bg-surface text-center text-2xl font-bold text-ink focus:border-brand-600 focus:outline-none focus:ring-3 focus:ring-brand-100"
        />
      ))}
    </div>
  );
}

export function Login() {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const me = useMe();
  const config = useConfig();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [wait, setWait] = useState(0);
  const [devCode, setDevCode] = useState(false);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const lang = i18n.language;
  const google = useMutation({
    mutationFn: (credential: string) => api<User & { token?: string }>("POST", "/auth/google", { credential, lang }),
    onSuccess: signedIn,
  });
  const start = useMutation({
    mutationFn: () => api<{ devCode?: string }>("POST", "/auth/email/start", { email, lang }),
    onSuccess: (res) => {
      setStep("code");
      setCode(res.devCode ?? "");
      setDevCode(res.devCode !== undefined);
      setWait(RESEND_SECONDS);
    },
  });
  const verify = useMutation({
    mutationFn: () => api<User & { token?: string }>("POST", "/auth/email/verify", { email, code, lang }),
    onSuccess: signedIn,
  });

  if (me.data) {
    const next = params.get("next");
    const safe = next && next.startsWith("/") && !next.startsWith("//") && next !== "/login" ? next : "/";
    return <Navigate to={safe} replace />;
  }

  const submit = (run: () => void) => (e: FormEvent) => {
    e.preventDefault();
    run();
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <div className="mx-auto flex w-full max-w-sm items-center justify-end gap-2 px-5 pt-4">
        <ThemeToggle />
        <LanguageToggle />
      </div>
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-5 pb-10">
        <div className="mb-8 text-center">
          <LogoMark size={64} className="mx-auto mb-5 rounded-2xl shadow-float" />
          <h1 className="text-3xl font-extrabold tracking-tight text-brand-900">{t("app.name")}</h1>
          <p className="mt-2 text-sm text-muted">{t("app.tagline")}</p>
        </div>

        <div className="rounded-card border border-line bg-surface p-5 shadow-card">
          {config.isPending || me.isPending ? (
            <Loading className="py-8" />
          ) : step === "email" ? (
            <div className="space-y-5">
              {config.data?.googleClientId && (
                <div className="space-y-3">
                  <GoogleButton clientId={config.data.googleClientId} onCredential={(c) => google.mutate(c)} />
                  <ErrorNote error={google.error} />
                </div>
              )}
              {config.data?.googleClientId && config.data?.emailLogin && (
                <div className="flex items-center gap-3 text-sm text-muted">
                  <span className="h-px flex-1 bg-line" />
                  {t("login.or")}
                  <span className="h-px flex-1 bg-line" />
                </div>
              )}
              {config.data?.emailLogin && (
                <form onSubmit={submit(() => start.mutate())} className="space-y-3">
                  <label htmlFor="email" className="block px-1 text-sm font-semibold text-muted">
                    {t("login.emailLabel")}
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t("login.emailPlaceholder")}
                    className={inputClass}
                  />
                  <ErrorNote error={start.error} />
                  <PrimaryButton type="submit" disabled={start.isPending}>
                    <EnvelopeSimpleIcon size={20} weight="bold" />
                    {t("login.sendCode")}
                  </PrimaryButton>
                </form>
              )}
            </div>
          ) : (
            <form onSubmit={submit(() => verify.mutate())}>
              <button
                type="button"
                onClick={() => {
                  setStep("email");
                  verify.reset();
                }}
                className="-ml-1 mb-3 inline-flex items-center gap-1.5 rounded-lg px-1 py-1 text-sm font-semibold text-brand-700 hover:bg-brand-50"
              >
                <ArrowLeftIcon size={16} weight="bold" />
                {t("login.changeEmail")}
              </button>
              <h2 className="text-xl font-bold">{t("login.codeTitle")}</h2>
              <p className="mb-5 mt-1 text-sm text-muted">{devCode ? t("login.devCode") : t("login.codeSent", { email })}</p>
              <CodeInput value={code} onChange={setCode} />
              <div className="mt-5 space-y-3">
                <ErrorNote error={verify.error ?? start.error} />
                <PrimaryButton type="submit" disabled={code.length !== CODE_LENGTH || verify.isPending}>
                  {t("login.verify")}
                </PrimaryButton>
              </div>
              <p className="mt-4 text-center text-sm">
                {wait > 0 ? (
                  <span className="num text-muted">{t("login.resendIn", { seconds: wait })}</span>
                ) : (
                  <button
                    type="button"
                    disabled={start.isPending}
                    onClick={() => {
                      verify.reset();
                      start.mutate();
                    }}
                    className="font-semibold text-brand-700 hover:underline"
                  >
                    {t("login.resend")}
                  </button>
                )}
              </p>
            </form>
          )}
        </div>
        <p className="mt-6 text-center text-xs text-muted">{t("account.free")}</p>
      </main>
    </div>
  );
}

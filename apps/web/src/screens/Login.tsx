import { api, signedIn, useConfig, useMe, usePublicFriendInvite } from "@hisab/api-client";
import type { User } from "@hisab/contracts";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowsLeftRightIcon,
  CoffeeIcon,
  EnvelopeSimpleIcon,
  EyeIcon,
  EyeSlashIcon,
  HandCoinsIcon,
  LockKeyIcon,
  ReceiptIcon,
  SparkleIcon,
  UserCircleIcon,
  UserPlusIcon,
} from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router";
import { Segmented, inputClass } from "../components/controls";
import { ErrorNote } from "../components/feedback";
import { LanguageToggle } from "../components/LanguageToggle";
import { LogoMark } from "../components/Logo";
import { PrimaryButton } from "../components/Screen";
import { ThemeToggle } from "../components/ThemeToggle";
import { cn } from "../lib/format";

const CODE_LENGTH = 6;
const RESEND_SECONDS = 30;

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize(options: {
            client_id: string;
            callback: (response: { credential: string }) => void;
            ux_mode?: "popup" | "redirect";
            use_fedcm_for_prompt?: boolean;
            use_fedcm_for_button?: boolean;
            itp_support?: boolean;
          }): void;
          renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
        };
      };
    };
  }
}

let googleScript: Promise<void> | null = null;
function loadGoogleScript(): Promise<void> {
  if (typeof window !== "undefined" && window.google?.accounts?.id) {
    return Promise.resolve();
  }
  googleScript ??= new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => {
        googleScript = null;
        reject(new Error("Google sign-in failed to load"));
      }, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      googleScript = null;
      reject(new Error("Google sign-in failed to load"));
    };
    document.head.append(script);
  });
  return googleScript;
}

function GoogleButton({
  clientId,
  onCredential,
  busy = false,
}: {
  clientId: string;
  onCredential: (c: string) => void;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onCredential);
  cb.current = onCredential;

  useEffect(() => {
    let cancelled = false;
    void loadGoogleScript()
      .then(() => {
        if (cancelled || !window.google?.accounts?.id || !ref.current) return;
        window.google.accounts.id.initialize({
          client_id: clientId.trim(),
          callback: (r) => {
            if (r?.credential) cb.current(r.credential);
          },
          ux_mode: "popup",
          use_fedcm_for_prompt: true,
          use_fedcm_for_button: true,
          itp_support: true,
        });
        ref.current.replaceChildren();
        window.google.accounts.id.renderButton(ref.current, {
          type: "standard",
          theme: "outline",
          size: "large",
          shape: "rectangular",
          text: "continue_with",
          width: String(Math.min(ref.current.offsetWidth || 320, 380)),
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  return (
    <div className={cn("relative flex justify-center overflow-hidden rounded-md transition-opacity", busy && "pointer-events-none opacity-60")}>
      <div ref={ref} />
    </div>
  );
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
          className="num h-14 w-full min-w-0 rounded-md border border-line bg-surface text-center text-2xl font-bold text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-line"
        />
      ))}
    </div>
  );
}

type AuthFlow = "login" | "register" | "otp" | "reset";

export function Login() {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const me = useMe();
  const config = useConfig();

  const nextParam = params.get("next") ?? "";
  const modeParam = params.get("mode");
  const inviteTokenMatch = /^\/friend-invite\/([^/?#]+)/.exec(nextParam);
  const friendInvite = usePublicFriendInvite(inviteTokenMatch?.[1]);

  const [flow, setFlow] = useState<AuthFlow>(modeParam === "register" ? "register" : "login");
  const [otpStep, setOtpStep] = useState<"email" | "code">("email");

  const [name, setName] = useState("");
  const inviteNamePrefilledRef = useRef(false);
  useEffect(() => {
    if (!inviteNamePrefilledRef.current && friendInvite.data?.recipientName && !name) {
      setName(friendInvite.data.recipientName);
      inviteNamePrefilledRef.current = true;
    }
  }, [friendInvite.data?.recipientName, name]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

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

  const passwordSignIn = useMutation({
    mutationFn: () => api<User & { token?: string }>("POST", "/auth/login", { email, password, lang }),
    onSuccess: signedIn,
  });

  const passwordRegister = useMutation({
    mutationFn: () => api<User & { token?: string }>("POST", "/auth/register", { name, email, password, lang }),
    onSuccess: signedIn,
  });

  const startOtp = useMutation({
    mutationFn: () => api<{ devCode?: string }>("POST", "/auth/email/start", { email, lang }),
    onSuccess: (res) => {
      setOtpStep("code");
      setCode(res.devCode ?? "");
      setDevCode(res.devCode !== undefined);
      setWait(RESEND_SECONDS);
    },
  });

  const verifyOtp = useMutation({
    mutationFn: () => api<User & { token?: string }>("POST", "/auth/email/verify", { email, code, lang }),
    onSuccess: signedIn,
  });

  const resetPassword = useMutation({
    mutationFn: () =>
      api<User & { token?: string }>("POST", "/auth/password/reset", { email, code, newPassword: password, lang }),
    onSuccess: signedIn,
  });

  const demoLogin = useMutation({
    mutationFn: () => api<User & { token?: string }>("POST", "/auth/demo", { lang }),
    onSuccess: signedIn,
  });

  if (me.data) {
    const next = params.get("next");
    const safe = next && next.startsWith("/") && !next.startsWith("//") && next !== "/login" ? next : "/";
    return <Navigate to={safe} replace />;
  }

  const switchFlow = (nextFlow: AuthFlow) => {
    setFlow(nextFlow);
    setOtpStep("email");
    passwordSignIn.reset();
    passwordRegister.reset();
    startOtp.reset();
    verifyOtp.reset();
    resetPassword.reset();
    demoLogin.reset();
  };

  const fillDemoCredentials = () => {
    switchFlow("login");
    setEmail("demo@hisab.app");
    setPassword("HisabDemo2026");
  };

  const submit = (run: () => void) => (e: FormEvent) => {
    e.preventDefault();
    run();
  };

  const emailOtpEnabled = config.data?.emailLogin ?? false;

  const pillars = [
    { key: "plan", icon: CoffeeIcon },
    { key: "scan", icon: HandCoinsIcon },
    { key: "split", icon: ReceiptIcon },
    { key: "settle", icon: ArrowsLeftRightIcon },
  ] as const;

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-hidden bg-canvas text-ink">
      {/* Subtle monochrome atmospheric top glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,rgba(244,169,59,0.11),transparent_70%)] dark:bg-[radial-gradient(ellipse_at_top,rgba(244,169,59,0.14),transparent_70%)]"
      />

      <div className="relative mx-auto flex w-full max-w-md items-center justify-end gap-2 px-5 pt-4">
        <ThemeToggle />
        <LanguageToggle />
      </div>

      <main className="relative mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 pb-10 pt-2">
        {/* Hero Brand & Subtle 4-Pillar Strip */}
        <div className="mb-5 text-center">
          <LogoMark size={52} className="mx-auto mb-3.5 rounded-md border border-line/40 shadow-float" />
          <h1 className="text-3xl font-extrabold tracking-tight text-ink">
            {t("app.name").toLowerCase()}
            <span className="text-saffron-400">.</span>
          </h1>
          <p className="mx-auto mt-1.5 max-w-xs text-xs font-medium leading-relaxed text-muted">{t("app.tagline")}</p>
          <p className="mt-1.5 text-[11px] font-bold tracking-wide text-saffron-700">
            {t("finalSpec.onboarding.splashTagline")}
          </p>

          <div className="mt-5 grid grid-cols-4 gap-2">
            {pillars.map(({ key, icon: Glyph }) => (
              <div key={key} className="flex flex-col items-center gap-1.5 rounded-md border border-line bg-surface/80 px-1.5 py-2.5 shadow-card">
                <Glyph size={17} weight="duotone" className="text-saffron-400" />
                <span className="truncate text-[10px] font-bold tracking-tight text-ink">{t(`login.pillars.${key}`)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Friend Invite Context Banner when redirected from an invite link */}
        {friendInvite.data && friendInvite.data.status === "pending" && (
          <div className="mb-4 flex items-center gap-3 rounded-card border border-saffron-400/50 bg-saffron-100/50 p-3.5 shadow-card dark:bg-surface">
            <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-saffron-400 text-zinc-950">
              <UserPlusIcon size={20} weight="bold" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-extrabold text-ink">
                {t("finalSpec.friendsExtra.inviteBannerTitle", { name: friendInvite.data.senderName })}
              </p>
              <p className="mt-0.5 text-xs leading-snug text-muted">
                {t("finalSpec.friendsExtra.inviteBannerSub")}
                {friendInvite.data.recipientEmailHint ? ` (${friendInvite.data.recipientEmailHint})` : ""}
              </p>
            </div>
          </div>
        )}

        {/* Auth Card */}
        <div className="rounded-card border border-line bg-surface p-5 shadow-card">
          {config.isPending && (
            <div className="mb-4 flex items-center justify-center gap-2 rounded-md border border-line bg-canvas/70 px-3 py-2 text-xs font-medium text-muted">
              <span className="size-2 animate-pulse rounded-sm bg-saffron-400" />
              <span>{t("login.wakingServer")}</span>
            </div>
          )}

          {config.isError && (
            <div className="mb-4 flex items-center justify-between rounded-md border border-owe-300/60 bg-owe-50 px-3 py-2 text-xs font-medium text-owe-600">
              <span>{t("errors.load")}</span>
              <button type="button" onClick={() => void config.refetch()} className="font-bold underline">
                {t("common.retry")}
              </button>
            </div>
          )}

          {flow !== "otp" && flow !== "reset" ? (
            <div className="space-y-4">
              {config.data?.googleClientId && (
                <>
                  <div className="space-y-2.5">
                    <GoogleButton
                      clientId={config.data.googleClientId}
                      onCredential={(c) => google.mutate(c)}
                      busy={google.isPending}
                    />
                    <ErrorNote error={google.error} />
                  </div>
                  <div className="flex items-center gap-3 text-[11px] font-bold uppercase tracking-wider text-muted">
                    <span className="h-px flex-1 bg-line" />
                    {t("login.or")}
                    <span className="h-px flex-1 bg-line" />
                  </div>
                </>
              )}

              <Segmented
                label={t("login.signIn")}
                value={flow}
                onChange={(v) => switchFlow(v)}
                options={[
                  { value: "login", label: t("login.signIn") },
                  { value: "register", label: t("login.createAccount") },
                ]}
              />

              {flow === "login" ? (
                <form onSubmit={submit(() => passwordSignIn.mutate())} className="space-y-3.5">
                  <div>
                    <label htmlFor="login-email" className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[11px] font-bold uppercase tracking-wider text-muted">
                      <EnvelopeSimpleIcon size={13} weight="bold" />
                      {t("login.emailLabel")}
                    </label>
                    <input
                      id="login-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t("login.emailPlaceholder")}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between px-0.5">
                      <label htmlFor="login-password" className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">
                        <LockKeyIcon size={13} weight="bold" />
                        {t("login.passwordLabel")}
                      </label>
                      {emailOtpEnabled && (
                        <button
                          type="button"
                          onClick={() => switchFlow("reset")}
                          className="text-[11px] font-bold text-saffron-700 hover:underline"
                        >
                          {t("login.forgotPassword")}
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="login-password"
                        type={showPassword ? "text" : "password"}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={t("login.passwordPlaceholder")}
                        className={cn(inputClass, "pr-11")}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? t("login.hidePassword") : t("login.showPassword")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted transition hover:text-ink"
                      >
                        {showPassword ? <EyeSlashIcon size={18} weight="bold" /> : <EyeIcon size={18} weight="bold" />}
                      </button>
                    </div>
                  </div>

                  <ErrorNote error={passwordSignIn.error} />

                  <PrimaryButton type="submit" disabled={passwordSignIn.isPending || !email.trim() || !password}>
                    <LockKeyIcon size={17} weight="bold" />
                    {passwordSignIn.isPending ? t("login.signingIn") : t("login.signInButton")}
                  </PrimaryButton>
                </form>
              ) : (
                <form onSubmit={submit(() => passwordRegister.mutate())} className="space-y-3.5">
                  <div>
                    <label htmlFor="reg-name" className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[11px] font-bold uppercase tracking-wider text-muted">
                      <UserCircleIcon size={13} weight="bold" />
                      {t("login.nameLabel")}
                    </label>
                    <input
                      id="reg-name"
                      type="text"
                      required
                      maxLength={80}
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={t("login.namePlaceholder")}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="reg-email" className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[11px] font-bold uppercase tracking-wider text-muted">
                      <EnvelopeSimpleIcon size={13} weight="bold" />
                      {t("login.emailLabel")}
                    </label>
                    <input
                      id="reg-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t("login.emailPlaceholder")}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="reg-password" className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[11px] font-bold uppercase tracking-wider text-muted">
                      <LockKeyIcon size={13} weight="bold" />
                      {t("login.passwordLabel")}
                    </label>
                    <div className="relative">
                      <input
                        id="reg-password"
                        type={showPassword ? "text" : "password"}
                        required
                        minLength={8}
                        maxLength={128}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={t("login.passwordPlaceholder")}
                        className={cn(inputClass, "pr-11")}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? t("login.hidePassword") : t("login.showPassword")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted transition hover:text-ink"
                      >
                        {showPassword ? <EyeSlashIcon size={18} weight="bold" /> : <EyeIcon size={18} weight="bold" />}
                      </button>
                    </div>
                  </div>

                  <ErrorNote error={passwordRegister.error} />

                  <PrimaryButton type="submit" disabled={passwordRegister.isPending || !email.trim() || password.length < 8}>
                    <UserPlusIcon size={17} weight="bold" />
                    {passwordRegister.isPending ? t("login.creatingAccount") : t("login.createButton")}
                  </PrimaryButton>
                </form>
              )}

              {emailOtpEnabled && (
                <button
                  type="button"
                  onClick={() => switchFlow("otp")}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md border border-line bg-canvas/60 py-2.5 text-xs font-bold text-ink transition hover:border-ink/40"
                >
                  <SparkleIcon size={14} weight="bold" className="text-saffron-400" />
                  {t("login.useOtp")}
                </button>
              )}
            </div>
          ) : otpStep === "email" ? (
            <form onSubmit={submit(() => startOtp.mutate())} className="space-y-4">
              <button
                type="button"
                onClick={() => switchFlow("login")}
                className="-ml-1 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-bold text-ink hover:bg-canvas"
              >
                <ArrowLeftIcon size={15} weight="bold" />
                {t("login.backToSignIn")}
              </button>

              {flow === "reset" && (
                <div>
                  <h2 className="text-lg font-extrabold tracking-tight text-ink">{t("login.resetTitle")}</h2>
                </div>
              )}

              <div>
                <label htmlFor="otp-email" className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[11px] font-bold uppercase tracking-wider text-muted">
                  <EnvelopeSimpleIcon size={13} weight="bold" />
                  {t("login.emailLabel")}
                </label>
                <input
                  id="otp-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t("login.emailPlaceholder")}
                  className={inputClass}
                />
              </div>

              <ErrorNote error={startOtp.error} />

              <PrimaryButton type="submit" disabled={startOtp.isPending || !email.trim()}>
                <EnvelopeSimpleIcon size={17} weight="bold" />
                {flow === "reset" ? t("login.resetSendCode") : t("login.sendCode")}
              </PrimaryButton>
            </form>
          ) : flow === "reset" ? (
            <form onSubmit={submit(() => resetPassword.mutate())} className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  setOtpStep("email");
                  resetPassword.reset();
                }}
                className="-ml-1 inline-flex items-center gap-1 rounded-md px-1 py-1 text-sm font-semibold text-ink hover:bg-canvas"
              >
                <ArrowLeftIcon size={16} weight="bold" />
                {t("login.changeEmail")}
              </button>
              <div>
                <h2 className="text-xl font-bold">{t("login.resetTitle")}</h2>
                <p className="mt-1 text-sm text-muted">{devCode ? t("login.devCode") : t("login.codeSent", { email })}</p>
              </div>
              <CodeInput value={code} onChange={setCode} />
              <div>
                <label htmlFor="reset-password" className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[11px] font-bold uppercase tracking-wider text-muted">
                  <LockKeyIcon size={13} weight="bold" />
                  {t("login.newPasswordLabel")}
                </label>
                <div className="relative">
                  <input
                    id="reset-password"
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t("login.passwordPlaceholder")}
                    className={cn(inputClass, "pr-11")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? t("login.hidePassword") : t("login.showPassword")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted transition hover:text-ink"
                  >
                    {showPassword ? <EyeSlashIcon size={18} weight="bold" /> : <EyeIcon size={18} weight="bold" />}
                  </button>
                </div>
              </div>
              <ErrorNote error={resetPassword.error ?? startOtp.error} />
              <PrimaryButton type="submit" disabled={code.length !== CODE_LENGTH || password.length < 8 || resetPassword.isPending}>
                <LockKeyIcon size={17} weight="bold" />
                {t("login.resetConfirmBtn")}
              </PrimaryButton>
              <p className="text-center text-sm">
                {wait > 0 ? (
                  <span className="num text-muted">{t("login.resendIn", { seconds: wait })}</span>
                ) : (
                  <button
                    type="button"
                    disabled={startOtp.isPending}
                    onClick={() => {
                      resetPassword.reset();
                      startOtp.mutate();
                    }}
                    className="font-semibold text-ink hover:underline"
                  >
                    {t("login.resend")}
                  </button>
                )}
              </p>
            </form>
          ) : (
            <form onSubmit={submit(() => verifyOtp.mutate())}>
              <button
                type="button"
                onClick={() => {
                  setOtpStep("email");
                  verifyOtp.reset();
                }}
                className="-ml-1 mb-3 inline-flex items-center gap-1.5 rounded-md px-1 py-1 text-sm font-semibold text-ink hover:bg-canvas"
              >
                <ArrowLeftIcon size={16} weight="bold" />
                {t("login.changeEmail")}
              </button>
              <h2 className="text-xl font-bold">{t("login.codeTitle")}</h2>
              <p className="mb-5 mt-1 text-sm text-muted">{devCode ? t("login.devCode") : t("login.codeSent", { email })}</p>
              <CodeInput value={code} onChange={setCode} />
              <div className="mt-5 space-y-3">
                <ErrorNote error={verifyOtp.error ?? startOtp.error} />
                <PrimaryButton type="submit" disabled={code.length !== CODE_LENGTH || verifyOtp.isPending}>
                  {t("login.verify")}
                </PrimaryButton>
              </div>
              <p className="mt-4 text-center text-sm">
                {wait > 0 ? (
                  <span className="num text-muted">{t("login.resendIn", { seconds: wait })}</span>
                ) : (
                  <button
                    type="button"
                    disabled={startOtp.isPending}
                    onClick={() => {
                      verifyOtp.reset();
                      startOtp.mutate();
                    }}
                    className="font-semibold text-ink hover:underline"
                  >
                    {t("login.resend")}
                  </button>
                )}
              </p>
            </form>
          )}
        </div>

        {/* Try Hisab Instantly — Demo Card (hidden cleanly when DISABLE_DEMO_LOGIN=1) */}
        {config.data?.demoLogin && (
          <div className="mt-4 rounded-card border border-line bg-surface p-4 shadow-card space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-ink">
                  <SparkleIcon size={14} weight="fill" className="text-saffron-400" />
                  {t("login.tryDemo")}
                </p>
                <p className="mt-0.5 text-xs text-muted">{t("login.demoSubtitle")}</p>
              </div>
              <button
                type="button"
                disabled={demoLogin.isPending}
                onClick={() => demoLogin.mutate()}
                aria-label={t("login.demoButton")}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-ink bg-ink text-canvas transition hover:opacity-90 disabled:opacity-50"
              >
                <ArrowRightIcon size={16} weight="bold" />
              </button>
            </div>

            <div className="flex items-center justify-between rounded-md border border-line bg-canvas px-3 py-2 text-xs">
              <div className="num space-y-0.5 font-mono text-[11px] text-muted">
                <p>
                  <span className="font-semibold text-ink">Email:</span> demo@hisab.app
                </p>
                <p>
                  <span className="font-semibold text-ink">Pass:</span> HisabDemo2026
                </p>
              </div>
              <button
                type="button"
                onClick={fillDemoCredentials}
                className="rounded border border-line bg-surface px-2.5 py-1 text-[11px] font-bold text-ink transition hover:border-ink/40"
              >
                {t("login.fillDemo")}
              </button>
            </div>

            <ErrorNote error={demoLogin.error} />

            <button
              type="button"
              disabled={demoLogin.isPending}
              onClick={() => demoLogin.mutate()}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-line bg-canvas py-2.5 text-xs font-extrabold text-ink transition hover:border-ink hover:bg-ink hover:text-canvas disabled:opacity-50"
            >
              <SparkleIcon size={14} weight="bold" className="text-saffron-400" />
              {demoLogin.isPending ? t("login.demoStarting") : t("login.demoButton")}
            </button>
          </div>
        )}

        <p className="mt-5 text-center text-xs text-muted">{t("account.free")}</p>
      </main>
    </div>
  );
}

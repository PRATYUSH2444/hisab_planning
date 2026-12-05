import { useMe, useUpdateMe } from "@hisab/api-client";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CoffeeIcon,
  HandCoinsIcon,
  PiggyBankIcon,
  SparkleIcon,
  UsersThreeIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { cn } from "../lib/format";
import { LogoMark } from "./Logo";

const SESSION_SPLASH_KEY = "hisab_session_splash_seen";
const welcomeKeyFor = (uid: string) => `hisab_welcome_${uid}`;
const tourKeyFor = (uid: string) => `hisab_tour_${uid}`;

type OnboardingStage = "idle" | "splash" | "welcome" | "tour";

interface TourStepDef {
  id: string;
  target: string;
  titleKey: string;
  bodyKey: string;
}

const TOUR_STEPS: readonly TourStepDef[] = [
  { id: "mode", target: "mode-switch", titleKey: "finalSpec.onboarding.steps.modeTitle", bodyKey: "finalSpec.onboarding.steps.modeBody" },
  { id: "hero", target: "balance-hero", titleKey: "finalSpec.onboarding.steps.heroTitle", bodyKey: "finalSpec.onboarding.steps.heroBody" },
  { id: "quickTab", target: "quick-tab", titleKey: "finalSpec.onboarding.steps.quickTabTitle", bodyKey: "finalSpec.onboarding.steps.quickTabBody" },
  { id: "quickAdd", target: "quick-add", titleKey: "finalSpec.onboarding.steps.quickAddTitle", bodyKey: "finalSpec.onboarding.steps.quickAddBody" },
  { id: "friends", target: "friends-tab", titleKey: "finalSpec.onboarding.steps.friendsTitle", bodyKey: "finalSpec.onboarding.steps.friendsBody" },
  { id: "account", target: "account-tab", titleKey: "finalSpec.onboarding.steps.accountTitle", bodyKey: "finalSpec.onboarding.steps.accountBody" },
];

function useBodyLock(active: boolean) {
  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [active]);
}

function isFixedOrSticky(el: HTMLElement): boolean {
  let cur: HTMLElement | null = el;
  while (cur && cur !== document.body) {
    const pos = window.getComputedStyle(cur).position;
    if (pos === "fixed" || pos === "sticky") return true;
    cur = cur.parentElement;
  }
  return false;
}

function findVisibleTarget(targetAttr: string): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>(`[data-tour="${targetAttr}"]`);
  for (const el of nodes) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return el;
  }
  return null;
}

export function clearLocalOnboardingForReplay(userId: string) {
  try {
    localStorage.removeItem(welcomeKeyFor(userId));
    localStorage.removeItem(tourKeyFor(userId));
  } catch {}
}

function SplashScreen({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  useBodyLock(true);

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => doneRef.current(), prefersReduced ? 450 : 1150);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") doneRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="status"
      aria-label={t("app.name")}
      onClick={() => doneRef.current()}
      className="fixed inset-0 z-[120] flex cursor-pointer select-none flex-col items-center justify-center bg-canvas px-6 text-center text-ink"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(244,169,59,0.14),transparent_55%)]"
      />
      <div className="relative flex flex-col items-center gap-4">
        <div className="rounded-[20px] border border-line bg-surface p-3 shadow-float">
          <LogoMark size={54} />
        </div>
        <div>
          <p className="text-3xl font-extrabold tracking-tight text-ink">
            {t("app.name").toLowerCase()}
            <span className="text-saffron-400">.</span>
          </p>
          <p className="mt-1.5 text-sm font-medium text-muted">{t("finalSpec.onboarding.splashTagline")}</p>
        </div>
      </div>
      <p className="absolute bottom-[calc(2.25rem+env(safe-area-inset-bottom))] text-xs font-medium text-muted/80">
        {t("finalSpec.onboarding.tapAnywhere")}
      </p>
    </div>,
    document.body,
  );
}

function WelcomeSheet({ onComplete }: { onComplete: () => void }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const touchStartX = useRef<number | null>(null);
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;
  useBodyLock(true);

  const slides = useMemo(
    () => [
      {
        key: "everyday",
        icon: CoffeeIcon,
        title: t("finalSpec.onboarding.slides.everydayTitle"),
        body: t("finalSpec.onboarding.slides.everydayBody"),
      },
      {
        key: "groups",
        icon: UsersThreeIcon,
        title: t("finalSpec.onboarding.slides.groupsTitle"),
        body: t("finalSpec.onboarding.slides.groupsBody"),
      },
      {
        key: "collect",
        icon: PiggyBankIcon,
        title: t("finalSpec.onboarding.slides.collectTitle"),
        body: t("finalSpec.onboarding.slides.collectBody"),
      },
      {
        key: "fair",
        icon: HandCoinsIcon,
        title: t("finalSpec.onboarding.slides.fairTitle"),
        body: t("finalSpec.onboarding.slides.fairBody"),
      },
    ],
    [t],
  );

  const isLast = index === slides.length - 1;
  const active = slides[index]!;
  const IconComp = active.icon;

  const advance = useCallback(() => {
    if (isLast) completeRef.current();
    else setIndex((i) => Math.min(slides.length - 1, i + 1));
  }, [isLast, slides.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") completeRef.current();
      else if (e.key === "ArrowRight") advance();
      else if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [advance]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={active.title}
      className="fixed inset-0 z-[110] flex items-end justify-center p-4 sm:items-center"
    >
      <div
        aria-hidden="true"
        onClick={() => completeRef.current()}
        className="fixed inset-0 bg-black/75 backdrop-blur-md"
      />
      <div
        onTouchStart={(e) => {
          touchStartX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          if (touchStartX.current === null) return;
          const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
          touchStartX.current = null;
          if (dx < -45) advance();
          else if (dx > 45) setIndex((i) => Math.max(0, i - 1));
        }}
        className="relative z-10 w-full max-w-md overflow-hidden rounded-[24px] border border-line bg-surface p-6 text-ink shadow-float"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            {slides.map((s, i) => (
              <button
                key={s.key}
                type="button"
                aria-label={`${i + 1}`}
                onClick={() => setIndex(i)}
                className={cn(
                  "h-2 rounded-full transition-all",
                  i === index ? "w-6 bg-saffron-400" : "w-2 bg-line hover:bg-muted",
                )}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => completeRef.current()}
            className="rounded-md px-2 py-1 text-xs font-bold text-muted transition hover:bg-canvas hover:text-ink"
          >
            {t("finalSpec.onboarding.welcomeSkip")}
          </button>
        </div>

        <div className="mt-6 flex flex-col items-center text-center">
          <div className="inline-flex size-16 items-center justify-center rounded-[20px] border border-saffron-400/40 bg-saffron-100 text-saffron-700">
            <IconComp size={32} weight="duotone" />
          </div>
          <h2 className="mt-5 text-xl font-extrabold tracking-tight text-ink">{active.title}</h2>
          <p className="mt-2 min-h-[3rem] max-w-sm text-sm leading-relaxed text-muted">{active.body}</p>
        </div>

        <div className="mt-6 flex items-center gap-2.5">
          {index > 0 ? (
            <button
              type="button"
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-[14px] border border-line bg-canvas px-4 text-sm font-bold text-ink transition hover:border-ink/40"
            >
              <ArrowLeftIcon size={16} weight="bold" />
              {t("finalSpec.onboarding.welcomeBack")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={advance}
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[14px] bg-ink px-5 text-sm font-bold text-canvas transition hover:opacity-90 active:scale-[0.99]"
          >
            {isLast ? (
              <>
                <SparkleIcon size={17} weight="bold" className="text-saffron-400" />
                {t("finalSpec.onboarding.welcomeStartTour")}
              </>
            ) : (
              <>
                {t("finalSpec.onboarding.welcomeNext")}
                <ArrowRightIcon size={16} weight="bold" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function GuidedTour({ onFinish }: { onFinish: () => void }) {
  const { t } = useTranslation();
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const finishRef = useRef(onFinish);
  finishRef.current = onFinish;

  const activeStep = TOUR_STEPS[stepIdx] ?? null;

  const measureCurrent = useCallback(
    (scrollIfNeeded: boolean) => {
      if (!activeStep) return;
      const el = findVisibleTarget(activeStep.target);
      if (!el) {
        // Advance safely past any unavailable conditional target without trapping user
        if (stepIdx < TOUR_STEPS.length - 1) setStepIdx((i) => i + 1);
        else finishRef.current();
        return;
      }

      if (scrollIfNeeded && !isFixedOrSticky(el)) {
        const initial = el.getBoundingClientRect();
        const vh = window.innerHeight;
        if (initial.top < 72 || initial.bottom > vh - 180) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }

      const updateBox = () => {
        const box = el.getBoundingClientRect();
        if (box.width > 0 && box.height > 0) {
          setRect({ top: box.top, left: box.left, width: box.width, height: box.height });
        }
      };
      updateBox();
      if (scrollIfNeeded) {
        window.setTimeout(updateBox, 260);
      }
    },
    [activeStep, stepIdx],
  );

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("hisab:set-mode", { detail: "chhota" }));
    const raf = window.requestAnimationFrame(() => measureCurrent(true));
    const onViewport = () => measureCurrent(false);
    window.addEventListener("resize", onViewport);
    window.addEventListener("scroll", onViewport, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onViewport);
      window.removeEventListener("scroll", onViewport, true);
    };
  }, [measureCurrent]);

  const goNext = useCallback(() => {
    if (stepIdx >= TOUR_STEPS.length - 1) finishRef.current();
    else setStepIdx((i) => i + 1);
  }, [stepIdx]);

  const goBack = useCallback(() => {
    setStepIdx((i) => Math.max(0, i - 1));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finishRef.current();
      else if (e.key === "ArrowRight") goNext();
      else if (e.key === "ArrowLeft") goBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goBack, goNext]);

  if (typeof document === "undefined" || !activeStep || !rect) return null;

  const pad = 6;
  const spotTop = Math.max(4, rect.top - pad);
  const spotLeft = Math.max(4, rect.left - pad);
  const spotWidth = Math.min(window.innerWidth - 8, rect.width + pad * 2);
  const spotHeight = rect.height + pad * 2;
  const targetCenterX = spotLeft + spotWidth / 2;

  const cardWidth = Math.min(340, window.innerWidth - 24);
  const cardLeft = Math.max(12, Math.min(window.innerWidth - cardWidth - 12, targetCenterX - cardWidth / 2));
  const spaceBelow = window.innerHeight - (spotTop + spotHeight);
  const placeAbove = spaceBelow < 210 && spotTop > 200;
  const caretLeft = Math.max(20, Math.min(cardWidth - 28, targetCenterX - cardLeft - 7));

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={t(activeStep.titleKey as "app.name")} className="fixed inset-0 z-[95]">
      {/* Click-blocker overlay around the page while letting spotlight visual shine through */}
      <div
        aria-hidden="true"
        onClick={goNext}
        className="fixed inset-0 bg-transparent"
      />

      {/* Glowing Spotlight Cutout */}
      <div
        onClick={goNext}
        style={{
          top: spotTop,
          left: spotLeft,
          width: spotWidth,
          height: spotHeight,
          boxShadow: "0 0 0 9999px rgba(9, 9, 11, 0.72)",
        }}
        className="fixed cursor-pointer rounded-[16px] ring-2 ring-saffron-400 transition-all duration-200 ease-out"
      />

      {/* Floating Tour Guide Card */}
      <div
        style={{
          width: cardWidth,
          left: cardLeft,
          top: placeAbove ? undefined : Math.min(window.innerHeight - 196, spotTop + spotHeight + 14),
          bottom: placeAbove ? Math.max(16, window.innerHeight - spotTop + 14) : undefined,
        }}
        className="fixed z-10 rounded-[20px] border border-line bg-surface p-4 text-ink shadow-float transition-all duration-200"
      >
        <span
          aria-hidden="true"
          style={{ left: caretLeft }}
          className={cn(
            "absolute size-3.5 rotate-45 border-line bg-surface",
            placeAbove ? "-bottom-[7px] border-b border-r" : "-top-[7px] border-l border-t",
          )}
        />

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-saffron-700">
            {t("finalSpec.onboarding.tourStepOf", { current: stepIdx + 1, total: TOUR_STEPS.length })}
          </span>
          <button
            type="button"
            onClick={() => finishRef.current()}
            aria-label={t("finalSpec.onboarding.tourSkip")}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted transition hover:bg-canvas hover:text-ink"
          >
            <XIcon size={15} weight="bold" />
          </button>
        </div>

        <h3 className="mt-1.5 text-base font-extrabold text-ink">{t(activeStep.titleKey as "app.name")}</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted">{t(activeStep.bodyKey as "app.name")}</p>

        <div className="mt-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {TOUR_STEPS.map((s, i) => (
              <span
                key={s.id}
                className={cn("h-1.5 rounded-full transition-all", i === stepIdx ? "w-4 bg-saffron-400" : "w-1.5 bg-line")}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            {stepIdx > 0 && (
              <button
                type="button"
                onClick={goBack}
                className="rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-ink transition hover:border-ink/40"
              >
                {t("finalSpec.onboarding.tourBack")}
              </button>
            )}
            <button
              type="button"
              onClick={goNext}
              className="inline-flex items-center gap-1 rounded-md bg-ink px-3.5 py-1.5 text-xs font-bold text-canvas transition hover:opacity-90"
            >
              {stepIdx >= TOUR_STEPS.length - 1
                ? t("finalSpec.onboarding.tourFinish")
                : t("finalSpec.onboarding.tourNext")}
              {stepIdx < TOUR_STEPS.length - 1 && <ArrowRightIcon size={13} weight="bold" />}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function FirstRunOnboarding() {
  const { data: me } = useMe();
  const updateMe = useUpdateMe();
  const location = useLocation();
  const navigate = useNavigate();
  const [stage, setStage] = useState<OnboardingStage>("idle");
  const triggeredForUserRef = useRef<string | null>(null);

  const isReplay = new URLSearchParams(location.search).get("tour") === "1";

  useEffect(() => {
    if (!me?.id || location.pathname !== "/") return;

    if (isReplay) {
      clearLocalOnboardingForReplay(me.id);
      triggeredForUserRef.current = me.id;
      window.scrollTo({ top: 0, behavior: "smooth" });
      setStage("welcome");
      navigate("/", { replace: true });
      return;
    }

    if (triggeredForUserRef.current === me.id) return;

    let seenWelcomeLocal = false;
    let seenTourLocal = false;
    let seenSplashSession = false;
    try {
      seenWelcomeLocal = localStorage.getItem(welcomeKeyFor(me.id)) === "true";
      seenTourLocal = localStorage.getItem(tourKeyFor(me.id)) === "true";
      seenSplashSession = sessionStorage.getItem(SESSION_SPLASH_KEY) === "1";
    } catch {}

    // Already completed (on this browser OR another device via me.hasSeenTour) -> never auto-show again
    if (me.hasSeenTour || seenTourLocal) {
      triggeredForUserRef.current = me.id;
      return;
    }

    triggeredForUserRef.current = me.id;
    window.scrollTo({ top: 0 });
    if (!seenSplashSession) {
      try {
        sessionStorage.setItem(SESSION_SPLASH_KEY, "1");
      } catch {}
      setStage("splash");
    } else if (!seenWelcomeLocal) {
      setStage("welcome");
    } else {
      setStage("tour");
    }
  }, [isReplay, location.pathname, me?.hasSeenTour, me?.id, navigate]);

  const handleSplashDone = useCallback(() => {
    if (!me?.id) {
      setStage("idle");
      return;
    }
    let seenWelcome = false;
    try {
      seenWelcome = localStorage.getItem(welcomeKeyFor(me.id)) === "true";
    } catch {}
    setStage(seenWelcome ? "tour" : "welcome");
  }, [me?.id]);

  const handleWelcomeDone = useCallback(() => {
    if (!me?.id) {
      setStage("idle");
      return;
    }
    try {
      localStorage.setItem(welcomeKeyFor(me.id), "true");
    } catch {}
    setStage("idle");
    window.setTimeout(() => setStage("tour"), 180);
  }, [me?.id]);

  const handleTourFinish = useCallback(() => {
    setStage("idle");
    if (!me?.id) return;
    try {
      localStorage.setItem(welcomeKeyFor(me.id), "true");
      localStorage.setItem(tourKeyFor(me.id), "true");
    } catch {}
    if (!me.hasSeenTour) {
      updateMe.mutate({ hasSeenTour: true });
    }
  }, [me?.hasSeenTour, me?.id, updateMe]);

  if (stage === "splash") return <SplashScreen onDone={handleSplashDone} />;
  if (stage === "welcome") return <WelcomeSheet onComplete={handleWelcomeDone} />;
  if (stage === "tour") return <GuidedTour onFinish={handleTourFinish} />;
  return null;
}

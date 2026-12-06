import {
  ArrowDownIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckCircleIcon,
  ListIcon,
  QrCodeIcon,
  ReceiptIcon,
  ShieldCheckIcon,
  SparkleIcon,
  WifiHighIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { LanguageToggle } from "../components/LanguageToggle";
import { LogoMark } from "../components/Logo";
import { ThemeToggle } from "../components/ThemeToggle";
import { AnnouncementMarquee, CapabilityRibbon } from "../components/landing/AnnouncementMarquee";
import { InteractivePlayground } from "../components/landing/InteractivePlayground";
import {
  CapabilitiesBento,
  FaqAndFooter,
  TrustGuaranteesStrip,
  UseCasesShowcase,
} from "../components/landing/LandingSections";
import { AnimatedCounter, ScrollProgressBar, TiltSurface, TypewriterCycle } from "../components/landing/MotionPrimitives";
import { ScrollStoryStages } from "../components/landing/ScrollStoryStages";
import { LANDING_BRAND } from "../components/landing/brandConfig";
import { cn } from "../lib/format";

const HERO_PHRASES_EN = [
  "Goa trips",
  "₹20 chai tabs",
  "flatmate rent",
  "abroad travel & UPI",
  "friendly Udhaar",
] as const;

const HERO_PHRASES_HI = [
  "गोवा ट्रिप्स",
  "₹20 चाय टैब",
  "रूममेट किराया",
  "विदेश यात्रा और UPI",
  "दोस्ताना उधार",
] as const;

const HERO_VIEWS = [
  {
    id: "ledger",
    pillEn: "Balanced",
    pillHi: "बैलेंस",
    headerEn: "Goa Trip · ₹6,450",
    headerHi: "गोवा ट्रिप · ₹6,450",
    rows: [
      { who: "Rohan owes you", note: "Simplified across 5 bills", val: "+₹1,420", tone: "owed" as const },
      { who: "Ananya owes you", note: "Hotel + Airport Cab", val: "+₹2,180", tone: "owed" as const },
      { who: "You owe Kabir", note: "Settle via UPI", val: "-₹680", tone: "owe" as const },
    ],
  },
  {
    id: "upi",
    pillEn: "UPI Pay",
    pillHi: "UPI भुगतान",
    headerEn: "Pay ananya@okaxis",
    headerHi: "भुगतान ananya@okaxis",
    rows: [
      { who: "Pay via GPay / PhonePe", note: "Opens straight to your friend", val: "₹0 Fee", tone: "owed" as const },
      { who: "Transaction Ref", note: "Saved cleanly for both", val: "#50821499", tone: "neutral" as const },
      { who: "Payment Photo", note: "Private inside your split", val: "Attached", tone: "owed" as const },
    ],
  },
  {
    id: "offline",
    pillEn: "No Signal",
    pillHi: "बिना नेटवर्क",
    headerEn: "Keep Going Offline",
    headerHi: "बिना नेटवर्क जारी रखें",
    rows: [
      { who: "Saved Balances", note: "View anytime without signal", val: "Always Ready", tone: "owed" as const },
      { who: "New Bill & Photo", note: "Held safely on your phone", val: "Auto-Sync", tone: "neutral" as const },
      { who: "Edited Splits", note: "Updates when back online", val: "No Lost Data", tone: "owed" as const },
    ],
  },
] as const;

export function Landing() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [heroViewIdx, setHeroViewIdx] = useState(0);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = isHi
      ? `${LANDING_BRAND.wordmarkHi} — आसान साझा खर्च, उधार और UPI हिसाब`
      : `${LANDING_BRAND.name} — ${LANDING_BRAND.tagline}`;
    return () => {
      document.title = prevTitle;
    };
  }, [isHi]);

  const activeHero = HERO_VIEWS[heroViewIdx] ?? HERO_VIEWS[0]!;

  const navItems = [
    { href: "#capabilities", label: t("landing.nav.capabilities") },
    { href: "#workflows", label: t("landing.nav.workflows") },
    { href: "#playground", label: t("landing.nav.playground") },
    { href: "#use-cases", label: t("landing.nav.useCases") },
    { href: "#faq", label: t("landing.nav.faq") },
  ];

  return (
    <div id="top" className="min-h-dvh bg-canvas text-ink selection:bg-saffron-400 selection:text-zinc-950">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-ink focus:px-4 focus:py-2 focus:text-xs focus:font-bold focus:text-canvas"
      >
        {t("landing.skipToContent")}
      </a>

      <ScrollProgressBar />
      <AnnouncementMarquee />

      {/* Sticky Header */}
      <header className="sticky top-0 z-40 border-b border-line bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <a href="#top" className="flex shrink-0 items-center gap-2.5">
            <LogoMark size={30} className="rounded-md border border-line/40 shadow-card" />
            <span className="text-lg font-extrabold tracking-tight text-ink sm:text-xl">
              {isHi ? LANDING_BRAND.wordmarkHi : LANDING_BRAND.wordmark}
              <span className="text-saffron-400">.</span>
            </span>
          </a>

          <nav aria-label="Landing page sections" className="hidden items-center gap-6 lg:flex">
            {navItems.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="text-xs font-bold text-muted transition-colors hover:text-ink"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            <LanguageToggle />
            <Link
              to="/login"
              className="hidden min-h-[40px] items-center rounded-full border border-line bg-surface px-4 text-xs font-bold text-ink transition hover:border-ink/40 sm:inline-flex"
            >
              {t("landing.nav.signIn")}
            </Link>
            <Link
              to="/login?mode=register"
              className="hidden min-h-[40px] items-center gap-1.5 rounded-full bg-ink px-4 text-xs font-extrabold text-canvas shadow-card transition hover:opacity-90 active:scale-95 sm:inline-flex"
            >
              <span>{t("landing.nav.getStarted")}</span>
              <ArrowUpRightIcon size={14} weight="bold" className="text-saffron-400" />
            </Link>

            <button
              type="button"
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="inline-flex size-10 items-center justify-center rounded-md border border-line bg-surface text-ink lg:hidden"
            >
              {mobileMenuOpen ? <XIcon size={18} weight="bold" /> : <ListIcon size={18} weight="bold" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="border-t border-line bg-surface px-4 py-4 lg:hidden">
            <nav aria-label="Mobile sections" className="grid grid-cols-2 gap-2">
              {navItems.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex min-h-[42px] items-center rounded-lg border border-line bg-canvas px-3 text-xs font-bold text-ink"
                >
                  {item.label}
                </a>
              ))}
            </nav>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Link
                to="/login"
                className="flex min-h-[44px] items-center justify-center rounded-lg border border-line bg-surface text-xs font-bold text-ink"
              >
                {t("landing.nav.signIn")}
              </Link>
              <Link
                to="/login?mode=register"
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-ink text-xs font-extrabold text-canvas"
              >
                <span>{t("landing.nav.getStarted")}</span>
                <ArrowUpRightIcon size={14} weight="bold" className="text-saffron-400" />
              </Link>
            </div>
          </div>
        )}
      </header>

      <main id="main-content">
        {/* HERO SECTION */}
        <section className="relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[380px] bg-[radial-gradient(ellipse_at_top,rgba(244,169,59,0.14),transparent_68%)] dark:bg-[radial-gradient(ellipse_at_top,rgba(244,169,59,0.18),transparent_68%)]"
          />

          <div className="relative mx-auto grid max-w-6xl items-center gap-8 px-4 pb-10 pt-8 sm:px-6 sm:pb-16 sm:pt-14 lg:grid-cols-12 lg:gap-10">
            {/* Hero Left Copy */}
            <div className="lg:col-span-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold text-ink shadow-card">
                <SparkleIcon size={12} weight="fill" className="text-saffron-400" />
                <span>{t("landing.hero.eyebrow")}</span>
              </div>

              <h1 className="mt-4 text-3xl font-extrabold leading-[1.14] tracking-tight text-ink sm:text-5xl">
                {t("landing.hero.headlineLead")}{" "}
                <span className="block text-saffron-700">
                  <TypewriterCycle phrases={isHi ? HERO_PHRASES_HI : HERO_PHRASES_EN} />
                </span>
              </h1>

              <p className="mt-4 max-w-lg text-sm leading-relaxed text-muted sm:text-base">{t("landing.hero.subhead")}</p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link
                  to="/login?mode=register"
                  className="group inline-flex min-h-[46px] items-center gap-2 rounded-full bg-ink px-6 text-sm font-extrabold text-canvas shadow-float transition hover:-translate-y-0.5 hover:opacity-95 active:scale-95"
                >
                  <span>{t("landing.hero.primaryCta")}</span>
                  <ArrowRightIcon
                    size={16}
                    weight="bold"
                    className="text-saffron-400 transition-transform group-hover:translate-x-0.5"
                  />
                </Link>

                <a
                  href="#playground"
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-full border border-line bg-surface px-5 text-sm font-bold text-ink shadow-card transition hover:border-ink/45 active:scale-95"
                >
                  <span>{t("landing.hero.secondaryCta")}</span>
                  <ArrowDownIcon size={15} weight="bold" className="text-saffron-700" />
                </a>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2 text-xs font-semibold text-muted">
                <ShieldCheckIcon size={15} weight="fill" className="text-owed-700" />
                <span>{t("landing.hero.trustLine")}</span>
              </div>
            </div>

            {/* Hero Right: Compact Floating Preview Card */}
            <div className="lg:col-span-5">
              <TiltSurface className="animate-float-gentle rounded-card border border-line bg-surface p-4.5 shadow-float sm:p-5">
                <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
                  <div className="flex items-center gap-2">
                    <ReceiptIcon size={16} weight="duotone" className="text-saffron-400" />
                    <span className="text-xs font-extrabold text-ink">{isHi ? activeHero.headerHi : activeHero.headerEn}</span>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-owed-50 px-2 py-0.5 text-[10px] font-extrabold text-owed-700">
                    <WifiHighIcon size={11} weight="bold" />
                    Live
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-1.5" role="group" aria-label="Hero preview switcher">
                  {HERO_VIEWS.map((view, idx) => {
                    const active = idx === heroViewIdx;
                    return (
                      <button
                        key={view.id}
                        type="button"
                        onClick={() => setHeroViewIdx(idx)}
                        className={cn(
                          "min-h-[38px] rounded-lg border px-2 text-[11px] font-bold transition",
                          active ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-muted hover:text-ink",
                        )}
                      >
                        {isHi ? view.pillHi : view.pillEn}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 space-y-2">
                  {activeHero.rows.map((row) => (
                    <div
                      key={row.who}
                      className="flex items-center justify-between rounded-xl border border-line bg-canvas/85 px-3.5 py-2.5"
                    >
                      <div>
                        <p className="text-xs font-extrabold text-ink">{row.who}</p>
                        <p className="text-[11px] text-muted">{row.note}</p>
                      </div>
                      <span
                        className={cn(
                          "num text-xs font-extrabold",
                          row.tone === "owed"
                            ? "text-owed-700"
                            : row.tone === "owe"
                              ? "text-red-700 dark:text-owe-600"
                              : "text-ink",
                        )}
                      >
                        {row.val}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="receipt-divider mt-3.5 flex items-center justify-between pt-3 text-[11px] font-bold">
                  <span className="inline-flex items-center gap-1.5 text-muted">
                    <QrCodeIcon size={14} weight="bold" className="text-saffron-400" />
                    Direct UPI · ₹0 Fee
                  </span>
                  <Link to="/login" className="inline-flex items-center gap-1 text-ink underline-offset-2 hover:underline">
                    Open App <CheckCircleIcon size={13} weight="fill" className="text-owed-700" />
                  </Link>
                </div>
              </TiltSurface>
            </div>
          </div>

          {/* Clean 4-Metric Counter Bar (strictly consumer metrics) */}
          <div className="border-t border-line bg-surface/75">
            <div className="mx-auto grid max-w-6xl grid-cols-2 divide-x divide-y divide-line sm:grid-cols-4 sm:divide-y-0">
              {[
                { val: 160, suffix: "+", label: t("landing.stats.currenciesLabel") },
                { val: 4, suffix: "x", label: t("landing.stats.splitModesLabel") },
                { val: 7, suffix: "", label: t("landing.stats.undoLabel") },
                { val: 0, prefix: "₹", suffix: "", label: t("landing.stats.feesLabel") },
              ].map((stat) => (
                <div key={stat.label} className="px-4 py-4 text-center sm:px-6 sm:py-5">
                  <p className="text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
                    <AnimatedCounter target={stat.val} prefix={stat.prefix} suffix={stat.suffix} />
                  </p>
                  <p className="mt-0.5 text-xs font-semibold text-muted">{stat.label}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <CapabilityRibbon />
        <CapabilitiesBento />
        <ScrollStoryStages />
        <InteractivePlayground />
        <UseCasesShowcase />
        <TrustGuaranteesStrip />
        <FaqAndFooter />
      </main>
    </div>
  );
}

export default Landing;

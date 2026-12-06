import {
  AirplaneTiltIcon,
  ArrowUpRightIcon,
  ArrowsLeftRightIcon,
  BuildingsIcon,
  CaretDownIcon,
  ChartPieSliceIcon,
  CheckCircleIcon,
  CoffeeIcon,
  CurrencyCircleDollarIcon,
  HandCoinsIcon,
  HeartIcon,
  HouseIcon,
  LockKeyIcon,
  QrCodeIcon,
  ReceiptIcon,
  ShieldCheckIcon,
  SparkleIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { cn } from "../../lib/format";
import { LogoMark } from "../Logo";
import { RevealOnScroll, TiltSurface } from "./MotionPrimitives";
import { LANDING_BRAND } from "./brandConfig";

type CapCategory = "all" | "daily" | "groups";

const CAPABILITIES = [
  {
    id: "groups",
    cat: "groups" as const,
    icon: UsersThreeIcon,
    titleEn: "Trips & Group Splits",
    titleHi: "ट्रिप्स और ग्रुप बिल",
    lineEn: "Split equal, exact, % or shares — cut extra transfers automatically.",
    lineHi: "बराबर, सटीक या प्रतिशत में बांटें — फालतू भुगतान अपने आप कम हों।",
  },
  {
    id: "quicktab",
    cat: "daily" as const,
    icon: CoffeeIcon,
    titleEn: "₹20 Chai Quick Tabs",
    titleHi: "2-टैप चाय क्विक टैब",
    lineEn: "Log small chai, lunch, or cab splits in 2 taps — no group needed.",
    lineHi: "बिना कोई नया ग्रुप बनाए 2 टैप में चाय या कैब का हिसाब लिखें।",
  },
  {
    id: "flatmate",
    cat: "groups" as const,
    icon: HouseIcon,
    titleEn: "Roommates & Bills",
    titleHi: "रूममेट और बारी",
    lineEn: "Prorate mid-month move-ins, recurring rent & water-can turns.",
    lineHi: "कमरे का किराया, बिजली बिल और पानी की बारी साफ संभालें।",
  },
  {
    id: "udhaar",
    cat: "daily" as const,
    icon: HandCoinsIcon,
    titleEn: "Udhaar & Chillar Maaf",
    titleHi: "उधार और चिल्लर माफ",
    lineEn: "Track lent money, partial repays, polite reminders & small waivers.",
    lineHi: "आंशिक किस्त, विनम्र रिमाइंडर और छोटे बचे रुपये माफ करें।",
  },
  {
    id: "ocr",
    cat: "daily" as const,
    icon: ReceiptIcon,
    titleEn: "Bill Scan & Dish Claim",
    titleHi: "रसीद स्कैन और डिश क्लेम",
    lineEn: "Snap restaurant receipts so everyone taps only the dishes they ate.",
    lineHi: "बिल की फोटो से हर कोई सिर्फ अपनी खाई हुई डिश चुन सकता है।",
  },
  {
    id: "fxupi",
    cat: "groups" as const,
    icon: QrCodeIcon,
    titleEn: "Offline, SMS & UPI Settle",
    titleHi: "ऑफलाइन, SMS और UPI",
    lineEn: "Log offline, paste bank SMS alerts, and pay straight via UPI or QR.",
    lineHi: "बिना इंटरनेट लिखें, बैंक SMS से जोड़ें और सीधे UPI से निपटाएं।",
  },
];

export function CapabilitiesBento() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const [filter, setFilter] = useState<CapCategory>("all");

  const visible = CAPABILITIES.filter((c) => filter === "all" || c.cat === filter);

  return (
    <section id="capabilities" aria-labelledby="capabilities-heading" className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-20">
      <RevealOnScroll className="mb-6 flex flex-col justify-between gap-4 md:flex-row md:items-end sm:mb-8">
        <div className="max-w-xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
            <ChartPieSliceIcon size={13} weight="bold" className="text-saffron-400" />
            {t("landing.sections.capabilitiesTag")}
          </span>
          <h2 id="capabilities-heading" className="mt-2.5 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
            {t("landing.sections.capabilitiesTitle")}
          </h2>
          <p className="mt-1.5 text-sm text-muted">{t("landing.sections.capabilitiesSub")}</p>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter features">
          {(
            [
              { id: "all", en: "All", hi: "सभी" },
              { id: "daily", en: "Daily & Friends", hi: "दैनिक और दोस्त" },
              { id: "groups", en: "Trips & Flats", hi: "ट्रिप्स और फ्लैट" },
            ] as const
          ).map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setFilter(btn.id)}
              className={cn(
                "min-h-[40px] rounded-full border px-4 text-xs font-bold transition",
                filter === btn.id ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted hover:text-ink",
              )}
            >
              {isHi ? btn.hi : btn.en}
            </button>
          ))}
        </div>
      </RevealOnScroll>

      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((cap, idx) => {
          const Icon = cap.icon;
          return (
            <RevealOnScroll key={cap.id} delayMs={idx * 45}>
              <TiltSurface className="h-full rounded-card border border-line bg-surface p-5 shadow-card">
                <div className="flex items-start gap-3.5">
                  <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-saffron-400">
                    <Icon size={22} weight="duotone" />
                  </span>
                  <div>
                    <h3 className="text-base font-extrabold tracking-tight text-ink">
                      {isHi ? cap.titleHi : cap.titleEn}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted sm:text-[13px]">
                      {isHi ? cap.lineHi : cap.lineEn}
                    </p>
                  </div>
                </div>
              </TiltSurface>
            </RevealOnScroll>
          );
        })}
      </div>
    </section>
  );
}

const USE_CASES = [
  {
    id: "trip",
    icon: AirplaneTiltIcon,
    tabEn: "Trips",
    tabHi: "ट्रिप्स",
    titleEn: "Goa weekends to Tokyo in JPY",
    titleHi: "गोवा से विदेश यात्रा तक",
    pointsEn: [
      "Add friends by name before they even sign up",
      "Keep stays, food spots & shared bills in one trip",
      "Cut back-and-forth payments into one tap",
    ],
  },
  {
    id: "flat",
    icon: BuildingsIcon,
    tabEn: "Flatmates",
    tabHi: "फ्लैटमेट्स",
    titleEn: "Fair rent & automatic home bills",
    titleHi: "किराया और मासिक घर बिल",
    pointsEn: [
      "Split uneven rooms & mid-month move-outs fairly",
      "Repeat Wi-Fi, maid & electricity every month",
      "Rotate water-can & grocery turns cleanly",
    ],
  },
  {
    id: "daily",
    icon: CoffeeIcon,
    tabEn: "Daily Chai",
    tabHi: "रोज़ की चाय",
    titleEn: "Sort ₹20 snacks without group clutter",
    titleHi: "बिना ग्रुप बनाए छोटे खर्च",
    pointsEn: [
      "Record chai, snacks, or rides in 3 seconds",
      "Both friends see the exact same clear total",
      "Waive tiny remainders anytime with Chillar Maaf",
    ],
  },
  {
    id: "couple",
    icon: HeartIcon,
    tabEn: "Couples",
    tabHi: "निजी बजट",
    titleEn: "Shared groceries + personal budgets",
    titleHi: "साझा घर + मासिक सीमा",
    pointsEn: [
      "See what you truly spend each month by category",
      "Set simple Food, Travel & Shopping caps",
      "Get gentle alerts before overspending",
    ],
  },
];

export function UseCasesShowcase() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const [selectedId, setSelectedId] = useState(USE_CASES[0]!.id);
  const current = USE_CASES.find((u) => u.id === selectedId) ?? USE_CASES[0]!;
  const Icon = current.icon;

  return (
    <section id="use-cases" aria-labelledby="use-cases-heading" className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-20">
      <RevealOnScroll className="mb-6 max-w-xl">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
          <SparkleIcon size={12} weight="fill" className="text-saffron-400" />
          {t("landing.sections.useCasesTag")}
        </span>
        <h2 id="use-cases-heading" className="mt-2.5 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
          {t("landing.sections.useCasesTitle")}
        </h2>
        <p className="mt-1.5 text-sm text-muted">{t("landing.sections.useCasesSub")}</p>
      </RevealOnScroll>

      {/* Clean horizontal pill tabs on all screen sizes */}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4" role="tablist" aria-label="Real life scenarios">
        {USE_CASES.map((u) => {
          const TabIcon = u.icon;
          const active = u.id === current.id;
          return (
            <button
              key={u.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedId(u.id)}
              className={cn(
                "flex min-h-[46px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-extrabold transition sm:text-sm",
                active ? "border-ink bg-ink text-canvas shadow-card" : "border-line bg-surface text-ink hover:border-ink/40",
              )}
            >
              <TabIcon size={18} weight={active ? "fill" : "duotone"} className={active ? "text-saffron-400" : "text-muted"} />
              <span>{isHi ? u.tabHi : u.tabEn}</span>
            </button>
          );
        })}
      </div>

      <RevealOnScroll className="rounded-card border border-line bg-surface p-5 shadow-card sm:p-7">
        <div className="flex flex-col justify-between gap-5 md:flex-row md:items-center">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-saffron-400">
                <Icon size={22} weight="duotone" />
              </span>
              <h3 className="text-lg font-extrabold tracking-tight text-ink sm:text-xl">
                {isHi ? current.titleHi : current.titleEn}
              </h3>
            </div>

            <ul className="space-y-2">
              {current.pointsEn.map((p) => (
                <li key={p} className="flex items-center gap-2.5 text-xs font-medium text-ink sm:text-sm">
                  <CheckCircleIcon size={16} weight="fill" className="shrink-0 text-owed-700" />
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </div>

          <Link
            to="/login?mode=register"
            className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 rounded-full bg-ink px-5 text-xs font-extrabold text-canvas transition hover:opacity-90"
          >
            <span>Try {current.tabEn}</span>
            <ArrowUpRightIcon size={15} weight="bold" className="text-saffron-400" />
          </Link>
        </div>
      </RevealOnScroll>
    </section>
  );
}

/** Consumer-friendly Trust & Privacy strip (zero backend/developer terminology). */
export function TrustGuaranteesStrip() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";

  const cards = [
    {
      icon: CurrencyCircleDollarIcon,
      titleEn: "Pay Straight, Zero Fees",
      titleHi: "शून्य अतिरिक्त शुल्क",
      bodyEn: "Use your own UPI ID, QR code, or cash directly between friends.",
      bodyHi: "दोस्त सीधे आपकी UPI ID, QR या कैश से बिना किसी शुल्क के भुगतान करें।",
    },
    {
      icon: LockKeyIcon,
      titleEn: "Private Receipt Photos",
      titleHi: "निजी बिल और प्रमाण",
      bodyEn: "Only people inside that split or settlement can view uploaded proofs.",
      bodyHi: "अपलोड की गई रसीद सिर्फ उस हिसाब में शामिल लोग ही देख सकते हैं।",
    },
    {
      icon: ShieldCheckIcon,
      titleEn: "7-Day Mistake Undo",
      titleHi: "7-दिन Undo सुरक्षा",
      bodyEn: "Deleted a group or payment by mistake? Bring it back in one tap.",
      bodyHi: "गलती से कुछ हट गया? एक टैप में 7 दिनों के भीतर वापस लाएं।",
    },
  ];

  return (
    <section aria-labelledby="trust-heading" className="border-y border-line bg-surface/65 py-12 sm:py-18">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <RevealOnScroll className="mb-6 max-w-xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
            <ShieldCheckIcon size={13} weight="bold" className="text-saffron-400" />
            {t("landing.sections.trustTag")}
          </span>
          <h2 id="trust-heading" className="mt-2.5 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
            {t("landing.sections.trustTitle")}
          </h2>
          <p className="mt-1.5 text-sm text-muted">{t("landing.sections.trustSub")}</p>
        </RevealOnScroll>

        <div className="grid gap-3.5 sm:grid-cols-3">
          {cards.map((c, idx) => {
            const CIcon = c.icon;
            return (
              <RevealOnScroll key={c.titleEn} delayMs={idx * 50}>
                <div className="h-full rounded-card border border-line bg-surface p-5 shadow-card">
                  <CIcon size={22} weight="duotone" className="text-saffron-400" />
                  <h3 className="mt-3 text-sm font-extrabold text-ink">{isHi ? c.titleHi : c.titleEn}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-muted">{isHi ? c.bodyHi : c.bodyEn}</p>
                </div>
              </RevealOnScroll>
            );
          })}
        </div>
      </div>
    </section>
  );
}

const FAQS = [
  {
    qEn: "Do payments go through a middleman or extra fee?",
    qHi: "क्या पेमेंट पर कोई अतिरिक्त चार्ज लगता है?",
    aEn: "No. You pay straight to your friend's UPI ID, QR code picture, or in cash—zero platform fees.",
    aHi: "नहीं। आप सीधे दोस्त की UPI ID, QR या कैश से भुगतान करते हैं — कोई शुल्क नहीं।",
  },
  {
    qEn: "Does it still work when my phone has no signal?",
    qHi: "क्या यह बिना नेटवर्क के भी चलता है?",
    aEn: "Yes. Check balances, add bills, and attach photos offline—everything saves safely and syncs when signal returns.",
    aHi: "हाँ। बिना इंटरनेट भी हिसाब देखें और नए बिल लिखें — नेटवर्क आते ही सब ऑटो-सेव हो जाता है।",
  },
  {
    qEn: "Can we split foreign travel bills and settle in INR?",
    qHi: "क्या विदेश यात्रा के बिल रुपये में सेटल हो सकते हैं?",
    aEn: "Yes. Log expenses across 160+ currencies and settle in INR via UPI at the daily rate or any rate you agree on.",
    aHi: "हाँ। 160+ मुद्राओं में बिल लिखें और अपनी सहमति के रेट पर रुपये में सेटल करें।",
  },
  {
    qEn: "Do I have to connect my bank password to import SMS alerts?",
    qHi: "क्या SMS जोड़ने के लिए बैंक लॉगिन देना होगा?",
    aEn: "Never. Just copy and paste payment SMS messages when you want—no bank logins or permissions needed.",
    aHi: "बिल्कुल नहीं। जब चाहें बस पेमेंट SMS कॉपी-पेस्ट करें — किसी पासवर्ड की ज़रूरत नहीं।",
  },
];

export function FaqAndFooter() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const [openIdx, setOpenIdx] = useState<number | null>(0);

  return (
    <>
      <section id="faq" aria-labelledby="faq-heading" className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-20">
        <RevealOnScroll className="mb-6 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
            {t("landing.sections.faqTag")}
          </span>
          <h2 id="faq-heading" className="mt-2.5 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
            {t("landing.sections.faqTitle")}
          </h2>
        </RevealOnScroll>

        <div className="space-y-2.5">
          {FAQS.map((item, idx) => {
            const isOpen = openIdx === idx;
            return (
              <div key={item.qEn} className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenIdx(isOpen ? null : idx)}
                  className="flex min-h-[54px] w-full items-center justify-between gap-4 px-5 py-3.5 text-left"
                >
                  <span className="text-sm font-extrabold text-ink">{isHi ? item.qHi : item.qEn}</span>
                  <CaretDownIcon
                    size={17}
                    weight="bold"
                    className={cn("shrink-0 text-muted transition-transform duration-200", isOpen && "rotate-180 text-ink")}
                  />
                </button>
                {isOpen && (
                  <div className="border-t border-line/70 px-5 py-3.5 text-xs leading-relaxed text-muted sm:text-sm">
                    {isHi ? item.aHi : item.aEn}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section aria-label="Start workspace" className="mx-auto max-w-6xl px-4 pb-12 sm:px-6 sm:pb-16">
        <RevealOnScroll>
          <div className="relative overflow-hidden rounded-card border border-line bg-ink px-6 py-9 text-canvas shadow-float sm:px-10 sm:py-12">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-10 -top-10 size-56 rounded-full bg-saffron-400/20 blur-3xl"
            />
            <div className="relative z-10 flex flex-col items-start justify-between gap-5 lg:flex-row lg:items-center">
              <div className="max-w-xl">
                <h2 className="text-2xl font-extrabold tracking-tight text-canvas sm:text-3xl">
                  {t("landing.finalCta.title")}
                </h2>
                <p className="mt-1.5 text-sm text-canvas/80">{t("landing.finalCta.subtitle")}</p>
              </div>

              <div className="flex flex-wrap gap-3">
                <Link
                  to="/login?mode=register"
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-saffron-400 px-6 text-sm font-extrabold text-zinc-950 shadow-card transition hover:brightness-105 active:scale-95"
                >
                  <span>{t("landing.finalCta.primary")}</span>
                  <ArrowUpRightIcon size={16} weight="bold" />
                </Link>
                <a
                  href="#top"
                  className="inline-flex min-h-[46px] items-center justify-center rounded-full border border-canvas/30 px-5 text-sm font-bold text-canvas transition hover:border-canvas"
                >
                  {t("landing.finalCta.secondary")}
                </a>
              </div>
            </div>
          </div>
        </RevealOnScroll>
      </section>

      <footer className="border-t border-line bg-surface py-10">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-col justify-between gap-8 sm:flex-row sm:items-start">
            <div>
              <div className="flex items-center gap-2.5">
                <LogoMark size={28} className="rounded-md border border-line/40" />
                <span className="text-lg font-extrabold tracking-tight text-ink">
                  {isHi ? LANDING_BRAND.wordmarkHi : LANDING_BRAND.wordmark}
                  <span className="text-saffron-400">.</span>
                </span>
              </div>
              <p className="mt-2 max-w-xs text-xs text-muted">{t("landing.footer.summary")}</p>
            </div>

            <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs font-bold text-muted">
              <a href="#capabilities" className="hover:text-ink">
                {t("landing.nav.capabilities")}
              </a>
              <a href="#workflows" className="hover:text-ink">
                {t("landing.nav.workflows")}
              </a>
              <a href="#playground" className="hover:text-ink">
                {t("landing.nav.playground")}
              </a>
              <a href="#use-cases" className="hover:text-ink">
                {t("landing.nav.useCases")}
              </a>
              <a href="#faq" className="hover:text-ink">
                {t("landing.nav.faq")}
              </a>
            </div>

            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="inline-flex min-h-[40px] items-center rounded-full border border-line bg-canvas px-4 text-xs font-bold text-ink"
              >
                {t("landing.nav.signIn")}
              </Link>
              <Link
                to="/login?mode=register"
                className="inline-flex min-h-[40px] items-center rounded-full bg-ink px-4 text-xs font-extrabold text-canvas"
              >
                {t("landing.nav.getStarted")}
              </Link>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-5 text-xs text-muted">
            <span>
              © {new Date().getFullYear()} {LANDING_BRAND.name} · {t("landing.footer.copyright")}
            </span>
            <span>{isHi ? LANDING_BRAND.brandNoteHi : LANDING_BRAND.brandNoteEn}</span>
          </div>
        </div>
      </footer>
    </>
  );
}

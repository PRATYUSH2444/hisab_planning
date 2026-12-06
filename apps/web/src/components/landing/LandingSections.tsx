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
  DeviceMobileIcon,
  HandCoinsIcon,
  HeartIcon,
  HouseIcon,
  LockKeyIcon,
  QrCodeIcon,
  ReceiptIcon,
  ShieldCheckIcon,
  SparkleIcon,
  UsersThreeIcon,
  WifiSlashIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { cn } from "../../lib/format";
import { LogoMark } from "../Logo";
import { RevealOnScroll, TiltSurface } from "./MotionPrimitives";
import { LANDING_BRAND, MICROSERVICES_SPEC } from "./brandConfig";

type CapCategory = "all" | "groups" | "daily" | "infra";

const CAPABILITIES = [
  {
    id: "groups",
    cat: "groups" as const,
    icon: UsersThreeIcon,
    badgeEn: "Trips, Flats & Couples",
    badgeHi: "ट्रिप्स और फ्लैट्स",
    titleEn: "Smart Group Splits, Seat Claims & Debt Simplification",
    titleHi: "स्मार्ट ग्रुप स्प्लिट, सीट क्लेम और कर्ज सरलीकरण",
    descEn:
      "Split via Equal, Exact, Percent, or Shares across up to 50 seats. Add placeholder friends by name first—their seat auto-claims the second they register. Simplify complex trip webs into n-1 clean transfers, manage Shared Kitty pools, or rotate group invite links anytime.",
    descHi:
      "50 लोगों तक बराबर, सटीक, प्रतिशत या शेयर में बांटें। अभी नाम जोड़ें—साइन अप करते ही सीट ऑटो-क्लेम हो जाती है। लीक होने पर इनवाइट लिंक तुरंत रोटेट करें।",
    pillsEn: ["4 Split Modes", "n-1 Simplify", "Seat Auto-Claim", "Invite Rotate"],
  },
  {
    id: "flatmate",
    cat: "groups" as const,
    icon: HouseIcon,
    badgeEn: "Flats, PGs & Baari",
    badgeHi: "रूममेट और बारी",
    titleEn: "Rent Proration, Move-Out Math, Recurring Bills & Baari",
    titleHi: "किराया विभाजन, मूव-आउट और बारी ट्रैकर",
    descEn:
      "Roommates join mid-month? Prorate rent by room weight and exact stay days. Track recurring Wi-Fi/electricity/maid bills with editable schedules, or settle household duties cleanly with rotating Baari Turn Trackers.",
    descHi:
      "कमरे के वजन और रहने के दिनों के हिसाब से किराया बांटें। बिजली/वाई-फाई के आवर्ती बिल और पानी/सफाई की बारी ट्रैक करें।",
    pillsEn: ["Rent Weights", "Move-Out Prorate", "Editable Recurring", "Baari Rotation"],
  },
  {
    id: "quicktab",
    cat: "daily" as const,
    icon: CoffeeIcon,
    badgeEn: "Zero-Setup",
    badgeHi: "बिना ग्रुप",
    titleEn: "2-Tap Quick Tabs & Direct No-Group Splits",
    titleHi: "2-टैप क्विक टैब और डायरेक्ट स्प्लिट",
    descEn:
      "Shared a ₹20 cutting chai, auto ride, or quick coffee? Log it cleanly in 3 seconds without cluttering your Groups list. Includes symmetric counterparty feeds, dispute resolution, and 1-tap Repeat.",
    descHi:
      "₹20 की चाय या ऑटो का हिसाब बिना कोई नया ग्रुप बनाए 3 सेकंड में लिखें। दोनों दोस्तों को तुरंत साफ फीड दिखती है।",
    pillsEn: ["Zero Group Clutter", "Dispute Guard", "1-Tap Repeat"],
  },
  {
    id: "udhaar",
    cat: "daily" as const,
    icon: HandCoinsIcon,
    badgeEn: "P2P Loan Book",
    badgeHi: "उधार लेजर",
    titleEn: "Udhaar Ledger with Partial Repayments & Chillar Maaf",
    titleHi: "आंशिक भुगतान और चिल्लर माफ के साथ उधार",
    descEn:
      "Record friend-to-friend lending with due dates, mutual confirmation, partial repayments, full audit timeline, optional Auto-Remind cadences, and polite 1-tap Chillar Maaf waivers for tiny remainders.",
    descHi:
      "तारीख, आंशिक किस्त, आपसी पुष्टि और ऑटो-रिमाइंडर के साथ उधार संभालें। छोटे बचे रुपये 'चिल्लर माफ' से माफ करें।",
    pillsEn: ["Partial Repay", "Mutual Delete Guard", "3/7d Nudge Cap"],
  },
  {
    id: "collections",
    cat: "groups" as const,
    icon: SparkleIcon,
    badgeEn: "Money Pots",
    badgeHi: "कलेक्शन पॉट",
    titleEn: "Collections for Farewells, Birthdays & Shared Events",
    titleHi: "फेयरवेल, बर्थडे और इवेंट फंड कलेक्शन",
    descEn:
      "Create Surprise Gift pots (hidden from the honoree!), per-head target funds, pledge dates, co-treasurers, and transparent spend + leftover carryover or pro-rata refunds—each via a public status page.",
    descHi:
      "सरप्राइज गिफ्ट पॉट, प्रति व्यक्ति टारगेट, को-ट्रेजरर रोल और खर्च के बाद बचे पैसों का साफ रिफंड/कैरीओवर।",
    pillsEn: ["Surprise Mode", "Co-Treasurer", "Public Status Link"],
  },
  {
    id: "ocr",
    cat: "daily" as const,
    icon: ReceiptIcon,
    badgeEn: "Itemized OCR",
    badgeHi: "रसीद स्कैन",
    titleEn: "Dish Claim Receipt Scanner with Tax & Tip Proration",
    titleHi: "डिश क्लेम स्कैनर + टैक्स/टिप विभाजन",
    descEn:
      "Snap any restaurant bill: extract line items, share an interactive claim link so veg/non-veg friends tap only what they ordered, and let our core engine prorate GST, service tax, tips & discounts fairly down to 1 paisa.",
    descHi:
      "बिल फोटो से आइटम निकालें, क्लेम लिंक शेयर करें ताकि हर कोई अपनी डिश चुने, और GST/डिस्काउंट सटीकता से बंटे।",
    pillsEn: ["Tax/Tip Proration", "Discount Support", "Lock & Apply"],
  },
  {
    id: "fxupi",
    cat: "infra" as const,
    icon: QrCodeIcon,
    badgeEn: "160 Currencies",
    badgeHi: "160 मुद्राएं",
    titleEn: "Multi-Currency FX Settle + Direct UPI ID, QR & Proof Vault",
    titleHi: "FX मुद्रा सेटल + सीधे UPI ID, QR और प्रमाण वॉल्ट",
    descEn:
      "Zero payment gateway lock-in. Pay using friends' saved UPI IDs or uploaded QR images, attach UTR references + SHA-256 deduplicated screenshots, edit past settlements/dates, or settle foreign debts in INR at your agreed FX rate.",
    descHi:
      "कोई गेटवे कमीशन नहीं। दोस्त की UPI ID या QR फोटो पर भुगतान करें, UTR व स्क्रीनशॉट जोड़ें, और विदेशी हिसाब INR में सेटल करें।",
    pillsEn: ["160 Currencies", "Custom FX Settle", "SHA-256 Receipt Vault"],
  },
  {
    id: "offlinebudget",
    cat: "infra" as const,
    icon: WifiSlashIcon,
    badgeEn: "Offline 2.0 + Budgets",
    badgeHi: "ऑफलाइन + बजट",
    titleEn: "Offline-First Cold Launch, Batch SMS Import & Category Caps",
    titleHi: "ऑफलाइन लॉन्च, बैच SMS इम्पोर्ट और मासिक बजट",
    descEn:
      "Opens cold with zero signal, stages photos inside IndexedDB, retries or edits any failed queued mutation in the Sync Drawer, bulk-parses Bank/UPI SMS debit lines, and warns when monthly category caps (Food, Travel, Rent) are crossed.",
    descHi:
      "बिना इंटरनेट खुले, रसीद ऑफलाइन सेव करें, कई बैंक SMS एक साथ इम्पोर्ट करें और मासिक श्रेणी बजट पर अलर्ट पाएं।",
    pillsEn: ["IndexedDB Queue", "Batch SMS Import", "Category Caps"],
  },
];

export function CapabilitiesBento() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const [filter, setFilter] = useState<CapCategory>("all");

  const visible = CAPABILITIES.filter((c) => filter === "all" || c.cat === filter);

  return (
    <section id="capabilities" aria-labelledby="capabilities-heading" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
      <RevealOnScroll className="mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div className="max-w-2xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
            <ChartPieSliceIcon size={13} weight="bold" className="text-saffron-400" />
            {t("landing.sections.capabilitiesTag")}
          </span>
          <h2 id="capabilities-heading" className="mt-3 text-2xl font-extrabold tracking-tight text-ink sm:text-4xl">
            {t("landing.sections.capabilitiesTitle")}
          </h2>
          <p className="mt-2.5 text-sm leading-relaxed text-muted sm:text-base">{t("landing.sections.capabilitiesSub")}</p>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter capabilities">
          {(
            [
              { id: "all", en: "All 8 Suites", hi: "सभी 8 मॉड्यूल" },
              { id: "groups", en: "Groups & Pots", hi: "ग्रुप्स और पॉट्स" },
              { id: "daily", en: "Daily, Udhaar & OCR", hi: "दैनिक और उधार" },
              { id: "infra", en: "Offline, FX & Budgets", hi: "ऑफलाइन, FX और बजट" },
            ] as const
          ).map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setFilter(btn.id)}
              className={cn(
                "min-h-[40px] rounded-full border px-3.5 text-xs font-bold transition",
                filter === btn.id ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted hover:text-ink",
              )}
            >
              {isHi ? btn.hi : btn.en}
            </button>
          ))}
        </div>
      </RevealOnScroll>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {visible.map((cap, idx) => {
          const Icon = cap.icon;
          const isWide = idx === 0 || idx === 6;
          return (
            <RevealOnScroll key={cap.id} delayMs={idx * 45} className={cn(isWide && filter === "all" ? "md:col-span-2" : "")}>
              <TiltSurface className="h-full rounded-card border border-line bg-surface p-5 shadow-card">
                <div className="flex items-start justify-between gap-3">
                  <span className="inline-flex size-11 items-center justify-center rounded-xl border border-line bg-canvas text-ink">
                    <Icon size={22} weight="duotone" className="text-saffron-400" />
                  </span>
                  <span className="rounded-full border border-line bg-canvas px-2.5 py-1 text-[10px] font-extrabold tracking-wide text-muted uppercase">
                    {isHi ? cap.badgeHi : cap.badgeEn}
                  </span>
                </div>

                <h3 className="mt-4 text-base font-extrabold leading-snug tracking-tight text-ink">
                  {isHi ? cap.titleHi : cap.titleEn}
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-muted sm:text-[13px]">{isHi ? cap.descHi : cap.descEn}</p>

                <div className="mt-4 flex flex-wrap gap-1.5">
                  {cap.pillsEn.map((p) => (
                    <span
                      key={p}
                      className="rounded-md border border-line/80 bg-canvas/80 px-2 py-0.5 text-[10px] font-bold text-ink"
                    >
                      {p}
                    </span>
                  ))}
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
    tabEn: "Weekend & Abroad Trips",
    tabHi: "ट्रिप्स और विदेश यात्रा",
    titleEn: "From Goa villa bookings to Tokyo ramen paid in JPY",
    titleHi: "गोवा विला से टोक्यो रामेन (JPY) तक सब साफ",
    problemEn: "Four friends pay in cash, UPI, USD cards & EUR — then argue for two weeks on WhatsApp.",
    problemHi: "चार दोस्त अलग-अलग करेंसी में भुगतान करते हैं और बाद में व्हाट्सएप पर हिसाब उलझ जाता है।",
    stepsEn: [
      "Invite via link (plus placeholder seats for folks not yet online).",
      "Log Day-by-Day Stays & Food itinerary stops beside shared bills.",
      "Tap n-1 Simplify + settle cross-currency USD/JPY dues cleanly via INR UPI.",
    ],
    outcomeEn: "Cuts group settle transfers by ~65% with proof screenshots attached.",
  },
  {
    id: "flat",
    icon: BuildingsIcon,
    tabEn: "Flatmates & Hostels",
    tabHi: "फ्लैटमेट्स और हॉस्टल",
    titleEn: "Prorate uneven rooms, recurring Wi-Fi & chore Baari",
    titleHi: "कमरे के हिसाब से किराया, वाई-फाई बिल और बारी",
    problemEn: "One roommate takes the master balcony room, another moves out on the 18th, and nobody tracks water cans.",
    problemHi: "एक रूममेट बड़ा कमरा लेता है, कोई बीच महीने में छोड़ता है और राशन-पानी की बारी भूल जाते हैं।",
    stepsEn: [
      "Assign permanent Rent Weights + mid-month Move-Out stay-day proration.",
      "Schedule recurring monthly rent, maid, and electricity bills with instant edit controls.",
      "Track drinking water & grocery runs fairly using Baari Turn Trackers.",
    ],
    outcomeEn: "Month-end close takes 10 seconds instead of a 2-hour Sunday spreadsheet.",
  },
  {
    id: "daily",
    icon: CoffeeIcon,
    tabEn: "Colleagues & Daily Chai",
    tabHi: "दफ्तर और रोज़ की चाय",
    titleEn: "Log ₹20 chai or lunch cabs without creating 15 dead groups",
    titleHi: "बिना 15 बेकार ग्रुप बनाए ₹20 की चाय लिखें",
    problemEn: "Traditional apps force you to build a Group just to split a Tuesday auto ride or cutting chai.",
    problemHi: "बाकी ऐप्स में छोटे से ऑटो या चाय के लिए भी नया ग्रुप बनाना पड़ता है।",
    stepsEn: [
      "Open Quick Tab: tap friend -> ₹40 -> Chai -> Done in under 3 seconds.",
      "Or use Direct Split for ad-hoc lunch/uber bills with symmetric friend view.",
      "Paste end-of-day bank SMS lines in Batch Importer to split yesterday's swipes at once.",
    ],
    outcomeEn: "Keeps your Home & Friends list uncluttered while catching every tiny rupee.",
  },
  {
    id: "couple",
    icon: HeartIcon,
    tabEn: "Couples & Personal Caps",
    tabHi: "कपल और निजी बजट",
    titleEn: "Shared household harmony + private category caps",
    titleHi: "साझा घर खर्च + मासिक श्रेणी सीमा",
    problemEn: "Want shared grocery transparency while keeping individual monthly Food & Shopping caps visible.",
    problemHi: "साझा खर्च के साथ-साथ अपने निजी मासिक बजट पर भी नज़र रखना।",
    stepsEn: [
      "Track 50/50 or custom percentage home expenses + Shared Kitty jar.",
      "Inspect your true personal consumption via My Spend Insights + CSV export.",
      "Set per-category monthly rupee caps with home-screen overrun warning pills.",
    ],
    outcomeEn: "Both shared dues and personal category budgets live inside one login.",
  },
];

export function UseCasesShowcase() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const [selectedId, setSelectedId] = useState(USE_CASES[0]!.id);
  const current = USE_CASES.find((u) => u.id === selectedId) ?? USE_CASES[0]!;
  const Icon = current.icon;

  return (
    <section id="use-cases" aria-labelledby="use-cases-heading" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
      <RevealOnScroll className="mb-8 max-w-2xl">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
          <SparkleIcon size={12} weight="fill" className="text-saffron-400" />
          {t("landing.sections.useCasesTag")}
        </span>
        <h2 id="use-cases-heading" className="mt-3 text-2xl font-extrabold tracking-tight text-ink sm:text-4xl">
          {t("landing.sections.useCasesTitle")}
        </h2>
        <p className="mt-2.5 text-sm leading-relaxed text-muted sm:text-base">{t("landing.sections.useCasesSub")}</p>
      </RevealOnScroll>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:col-span-4 lg:grid-cols-1">
          {USE_CASES.map((u) => {
            const TabIcon = u.icon;
            const active = u.id === current.id;
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => setSelectedId(u.id)}
                className={cn(
                  "flex min-h-[48px] items-center gap-3 rounded-card border px-4 py-3 text-left transition-all",
                  active
                    ? "border-ink bg-ink text-canvas shadow-float"
                    : "border-line bg-surface text-ink hover:border-ink/40",
                )}
              >
                <TabIcon size={20} weight={active ? "fill" : "duotone"} className={active ? "text-saffron-400" : "text-muted"} />
                <span className="text-xs font-extrabold leading-snug sm:text-sm">{isHi ? u.tabHi : u.tabEn}</span>
              </button>
            );
          })}
        </div>

        <RevealOnScroll className="rounded-card border border-line bg-surface p-6 shadow-card lg:col-span-8 sm:p-8">
          <div className="flex items-start gap-3">
            <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-saffron-400">
              <Icon size={26} weight="duotone" />
            </span>
            <div>
              <h3 className="text-lg font-extrabold tracking-tight text-ink sm:text-2xl">
                {isHi ? current.titleHi : current.titleEn}
              </h3>
              <p className="mt-1.5 text-sm text-owe-600 font-semibold">
                {isHi ? current.problemHi : current.problemEn}
              </p>
            </div>
          </div>

          <div className="receipt-divider mt-5 pt-5">
            <p className="text-xs font-bold tracking-wider text-muted uppercase">How {LANDING_BRAND.name} solves it end-to-end</p>
            <ol className="mt-3 space-y-2.5">
              {current.stepsEn.map((s, idx) => (
                <li key={s} className="flex items-start gap-3 text-sm text-ink">
                  <span className="num inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-saffron-400 text-xs font-extrabold text-zinc-950">
                    {idx + 1}
                  </span>
                  <span className="pt-0.5 leading-relaxed">{s}</span>
                </li>
              ))}
            </ol>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-owed-300/40 bg-owed-50/40 px-4 py-3 dark:bg-canvas">
            <span className="inline-flex items-center gap-2 text-xs font-bold text-owed-700 sm:text-sm">
              <CheckCircleIcon size={18} weight="fill" />
              {current.outcomeEn}
            </span>
            <Link
              to="/login?mode=register"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-ink px-4 text-xs font-bold text-canvas transition hover:opacity-90"
            >
              <span>Try This Flow</span>
              <ArrowUpRightIcon size={14} weight="bold" />
            </Link>
          </div>
        </RevealOnScroll>
      </div>
    </section>
  );
}

export function MicroservicesStrip() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";

  return (
    <section
      id="architecture"
      aria-labelledby="architecture-heading"
      className="border-y border-line bg-surface/60 py-16 sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <RevealOnScroll className="mb-10 max-w-2xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
            <ShieldCheckIcon size={13} weight="bold" className="text-saffron-400" />
            {t("landing.sections.archTag")}
          </span>
          <h2 id="architecture-heading" className="mt-3 text-2xl font-extrabold tracking-tight text-ink sm:text-4xl">
            {t("landing.sections.archTitle")}
          </h2>
          <p className="mt-2.5 text-sm leading-relaxed text-muted sm:text-base">{t("landing.sections.archSub")}</p>
        </RevealOnScroll>

        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {MICROSERVICES_SPEC.map((svc, idx) => (
            <RevealOnScroll key={svc.id} delayMs={idx * 40} className={cn(idx === 3 ? "sm:col-span-2 lg:col-span-2" : "")}>
              <div className="flex h-full flex-col justify-between rounded-card border border-line bg-surface p-4.5 shadow-card transition hover:border-ink/35">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <code className="rounded-md bg-canvas px-2 py-0.5 text-[11px] font-extrabold text-ink">{svc.name}</code>
                    <span className="num text-[11px] font-bold text-saffron-700">{svc.port}</span>
                  </div>
                  <h3 className="mt-3 text-sm font-extrabold text-ink">{isHi ? svc.roleHi : svc.role}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">{isHi ? svc.detailHi : svc.detail}</p>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-line pt-2.5 text-[11px] font-bold text-owed-700">
                  <span>{svc.metric}</span>
                  <LockKeyIcon size={13} weight="bold" />
                </div>
              </div>
            </RevealOnScroll>
          ))}
        </div>

        {/* Security & Reliability Guarantees Row */}
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          {[
            {
              icon: CurrencyCircleDollarIcon,
              title: "No Gateway Middleman",
              body: "Direct P2P UPI deep-links, uploaded QR pictures & UTR proof receipts—100% free of transaction surcharges.",
            },
            {
              icon: DeviceMobileIcon,
              title: "Installable Web + PWA + Expo Mobile",
              body: "Shared TypeScript core & Zod contracts across web browsers, installable Android/iOS PWAs, and React Native.",
            },
            {
              icon: ShieldCheckIcon,
              title: "ACID + Idempotency + 7-Day Revert",
              body: "Offline retries never double-bill thanks to persisted idempotency keys and reversible 7-day soft-delete audit logs.",
            },
          ].map(({ icon: GIcon, title, body }) => (
            <div key={title} className="rounded-xl border border-line bg-canvas p-4">
              <div className="flex items-center gap-2 text-xs font-extrabold text-ink">
                <GIcon size={16} weight="duotone" className="text-saffron-400" />
                <span>{title}</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">{body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const FAQS = [
  {
    qEn: "Does Hisab process money through a payment gateway or hold funds?",
    qHi: "क्या हिसाब किसी पेमेंट गेटवे के ज़रिये पैसे रोकता या काटता है?",
    aEn: "No. Friends settle directly using your saved UPI ID, QR code image, cash, or bank transfer—then attach UTR numbers or payment screenshots as proof with zero gateway commissions.",
    aHi: "नहीं। दोस्त सीधे आपकी सेव की गई UPI ID, QR फोटो, कैश या बैंक से भुगतान करते हैं—शून्य गेटवे कमीशन के साथ।",
  },
  {
    qEn: "Does it actually work with zero mobile signal?",
    qHi: "क्या यह सचमुच बिना मोबाइल इंटरनेट के भी चलता है?",
    aEn: "Yes. Cached user & query state launches the app cold with zero network. Offline expenses, edits, settlements, Quick Tabs, and receipt images stage inside IndexedDB and sync automatically in sequence when back online.",
    aHi: "हाँ। ऐप बिना नेटवर्क के खुल जाता है, सभी खर्च व रसीद फोटो स्थानीय IndexedDB में सुरक्षित रहते हैं और नेटवर्क आते ही ऑटो-सिंक हो जाते हैं।",
  },
  {
    qEn: "How are cross-currency trips and USD-to-INR settlements handled?",
    qHi: "विदेशी मुद्रा (USD/EUR/JPY) का हिसाब INR में कैसे सेटल होता है?",
    aEn: "Log expenses in 160 ISO currencies, inspect approximate totals converted into your base currency via cached daily FX rates, or settle foreign debts in INR via UPI with an editable FX rate saved right on the settlement record.",
    aHi: "160 मुद्राओं में खर्च लिखें, कैश्ड FX दरों से कुल योग देखें, और कस्टम FX रेट के साथ सीधे INR UPI से सेटल करें।",
  },
  {
    qEn: "Can I import bank or UPI debit alerts without linking bank credentials?",
    qHi: "क्या बिना बैंक लॉगिन दिए SMS अलर्ट इम्पोर्ट किए जा सकते हैं?",
    aEn: "Yes. Copy-paste one or many SMS alerts into the Batch SMS Importer—debit lines are parsed locally for merchant, amount, currency, UTR ref & category and committed in one transaction.",
    aHi: "हाँ। बस अपने बैंक/UPI SMS कॉपी-पेस्ट करें—राशि, मर्चेंट, UTR और श्रेणी स्वतः निकल आती है।",
  },
  {
    qEn: "Are we locked into the name 'Hisab'?",
    qHi: "क्या बाद में ब्रांड नाम और डोमेन बदला जा सकता है?",
    aEn: "Not at all. Every title, canonical URL, manifest label, and UI wordmark is centralized cleanly so migrating to your final custom brand & domain requires one swap.",
    aHi: "बिल्कुल नहीं। सभी शीर्षक, कैनोनिकल URL और ब्रांड नाम एक केंद्रीय कॉन्फ़िग से नियंत्रित होते हैं।",
  },
];

export function FaqAndFooter() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const [openIdx, setOpenIdx] = useState<number | null>(0);

  return (
    <>
      <section id="faq" aria-labelledby="faq-heading" className="mx-auto max-w-4xl px-4 py-16 sm:px-6 sm:py-24">
        <RevealOnScroll className="mb-8 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
            {t("landing.sections.faqTag")}
          </span>
          <h2 id="faq-heading" className="mt-3 text-2xl font-extrabold tracking-tight text-ink sm:text-4xl">
            {t("landing.sections.faqTitle")}
          </h2>
        </RevealOnScroll>

        <div className="space-y-3">
          {FAQS.map((item, idx) => {
            const isOpen = openIdx === idx;
            return (
              <div key={item.qEn} className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenIdx(isOpen ? null : idx)}
                  className="flex min-h-[56px] w-full items-center justify-between gap-4 px-5 py-4 text-left"
                >
                  <span className="text-sm font-extrabold text-ink sm:text-base">{isHi ? item.qHi : item.qEn}</span>
                  <CaretDownIcon
                    size={18}
                    weight="bold"
                    className={cn("shrink-0 text-muted transition-transform duration-200", isOpen && "rotate-180 text-ink")}
                  />
                </button>
                {isOpen && (
                  <div className="border-t border-line/70 px-5 py-4 text-xs leading-relaxed text-muted sm:text-sm">
                    {isHi ? item.aHi : item.aEn}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Final Conversion Block */}
      <section aria-label="Start workspace" className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
        <RevealOnScroll>
          <div className="relative overflow-hidden rounded-card border border-line bg-ink px-6 py-10 text-canvas shadow-float sm:px-12 sm:py-14">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-12 -top-12 size-64 rounded-full bg-saffron-400/20 blur-3xl"
            />
            <div className="relative z-10 flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-center">
              <div className="max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-saffron-400 px-3 py-1 text-[11px] font-extrabold text-zinc-950 uppercase">
                  <ArrowsLeftRightIcon size={12} weight="bold" />
                  100% Free Core Ledger
                </span>
                <h2 className="mt-3 text-2xl font-extrabold tracking-tight text-canvas sm:text-3xl">
                  {t("landing.finalCta.title")}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-canvas/80">{t("landing.finalCta.subtitle")}</p>
              </div>

              <div className="flex flex-wrap gap-3">
                <Link
                  to="/login?mode=register"
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-full bg-saffron-400 px-6 text-sm font-extrabold text-zinc-950 shadow-card transition hover:brightness-105 active:scale-95"
                >
                  <span>{t("landing.finalCta.primary")}</span>
                  <ArrowUpRightIcon size={16} weight="bold" />
                </Link>
                <a
                  href="#top"
                  className="inline-flex min-h-[48px] items-center justify-center rounded-full border border-canvas/30 px-5 text-sm font-bold text-canvas transition hover:border-canvas"
                >
                  {t("landing.finalCta.secondary")}
                </a>
              </div>
            </div>
          </div>
        </RevealOnScroll>
      </section>

      {/* Structured Single-Page Footer (zero broken links) */}
      <footer className="border-t border-line bg-surface py-12">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid gap-8 md:grid-cols-12">
            <div className="md:col-span-5">
              <div className="flex items-center gap-2.5">
                <LogoMark size={30} className="rounded-md border border-line/40" />
                <span className="text-xl font-extrabold tracking-tight text-ink">
                  {(isHi ? LANDING_BRAND.wordmarkHi : LANDING_BRAND.wordmark)}
                  <span className="text-saffron-400">.</span>
                </span>
              </div>
              <p className="mt-3 max-w-sm text-xs leading-relaxed text-muted">{t("landing.footer.summary")}</p>
              <p className="mt-2.5 text-[11px] font-semibold text-saffron-700">
                {isHi ? LANDING_BRAND.nameNoticeHi : LANDING_BRAND.nameNotice}
              </p>
            </div>

            <div className="md:col-span-2">
              <p className="text-xs font-extrabold tracking-wider text-ink uppercase">{t("landing.footer.navHeading")}</p>
              <ul className="mt-3 space-y-2 text-xs font-semibold text-muted">
                <li>
                  <a href="#capabilities" className="hover:text-ink">
                    {t("landing.nav.capabilities")}
                  </a>
                </li>
                <li>
                  <a href="#workflows" className="hover:text-ink">
                    {t("landing.nav.workflows")}
                  </a>
                </li>
                <li>
                  <a href="#playground" className="hover:text-ink">
                    {t("landing.nav.playground")}
                  </a>
                </li>
                <li>
                  <a href="#use-cases" className="hover:text-ink">
                    {t("landing.nav.useCases")}
                  </a>
                </li>
              </ul>
            </div>

            <div className="md:col-span-3">
              <p className="text-xs font-extrabold tracking-wider text-ink uppercase">{t("landing.footer.stackHeading")}</p>
              <ul className="mt-3 space-y-2 text-xs font-semibold text-muted">
                <li>
                  <a href="#architecture" className="hover:text-ink">
                    7 TypeScript Hono Services
                  </a>
                </li>
                <li>
                  <a href="#architecture" className="hover:text-ink">
                    Neon PostgreSQL 18+ ACID Ledger
                  </a>
                </li>
                <li>
                  <a href="#playground" className="hover:text-ink">
                    160-Currency Minor-Unit Math
                  </a>
                </li>
                <li>
                  <a href="#faq" className="hover:text-ink">
                    {t("landing.nav.faq")}
                  </a>
                </li>
              </ul>
            </div>

            <div className="md:col-span-2">
              <p className="text-xs font-extrabold tracking-wider text-ink uppercase">{t("landing.footer.launchHeading")}</p>
              <div className="mt-3 flex flex-col gap-2">
                <Link
                  to="/login?mode=register"
                  className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-ink px-3 text-xs font-bold text-canvas transition hover:opacity-90"
                >
                  {t("landing.nav.getStarted")}
                </Link>
                <Link
                  to="/login"
                  className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-line bg-canvas px-3 text-xs font-bold text-ink transition hover:border-ink/40"
                >
                  {t("landing.nav.signIn")}
                </Link>
              </div>
            </div>
          </div>

          <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6 text-xs text-muted">
            <span>
              © {new Date().getFullYear()} {LANDING_BRAND.name} · {t("landing.footer.copyright")}
            </span>
            <span>English / हिन्दी · Paper Light &amp; Obsidian Dark</span>
          </div>
        </div>
      </footer>
    </>
  );
}

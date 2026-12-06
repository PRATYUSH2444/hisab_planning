import { ArrowRightIcon, BroadcastIcon, SparkleIcon } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

/** Continuous top announcement bar with pause-on-hover infinite marquee. */
export function AnnouncementMarquee() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const items = t("landing.announcement.items")
    .split("·")
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <div
      role="region"
      aria-label={isHi ? "नवीनतम अपडेट सूचना पट्टी" : "Product release announcement bar"}
      className="marquee-track relative overflow-hidden border-b border-line bg-ink text-canvas"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-3 py-2 sm:px-6">
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-saffron-400 px-2.5 py-0.5 text-[10px] font-extrabold tracking-wider text-zinc-950 uppercase">
          <BroadcastIcon size={12} weight="bold" className="animate-pulse" />
          {t("landing.announcement.badge")}
        </span>

        <div className="relative min-w-0 flex-1 overflow-hidden">
          <div className="animate-marquee flex w-max items-center gap-6 whitespace-nowrap text-xs font-semibold">
            {[...items, ...items].map((text, i) => (
              <span key={`${text}-${i}`} className="inline-flex items-center gap-2 text-canvas/90">
                <SparkleIcon size={12} weight="fill" className="text-saffron-400" />
                <span>{text}</span>
              </span>
            ))}
          </div>
        </div>

        <Link
          to="/login"
          className="hidden shrink-0 items-center gap-1 rounded-full border border-canvas/25 px-3 py-1 text-[11px] font-bold text-canvas transition hover:border-saffron-400 hover:text-saffron-400 sm:inline-flex"
        >
          <span>{t("landing.announcement.cta")}</span>
          <ArrowRightIcon size={12} weight="bold" />
        </Link>
      </div>
    </div>
  );
}

const RIBBON_TOP_EN = [
  "₹10 Chai Quick Tab (2-tap)",
  "Group Trips & Day Itinerary",
  "Flatmate Baari & Rent Proration",
  "160 ISO 4217 Currencies",
  "Zero Gateway Commissions",
  "1-Tap Mutual Udhaar Book",
  "Collections & Farewell Pots",
  "Dish Claim OCR Split",
];

const RIBBON_TOP_HI = [
  "₹10 चाय क्विक टैब (2-टैप)",
  "ग्रुप ट्रिप और डे प्लान",
  "फ्लैटमेट बारी और किराया विभाजन",
  "160 अंतरराष्ट्रीय मुद्राएं",
  "शून्य गेटवे कमीशन",
  "1-टैप उधार लेजर",
  "कलेक्शन और फेयरवेल फंड",
  "रसीद आइटम क्लेम OCR",
];

const RIBBON_BOTTOM_EN = [
  "Cold Launch Offline 2.0",
  "IndexedDB Receipt Staging",
  "Batch Bank & UPI SMS Parser",
  "Monthly Category Budgets",
  "Custom FX Rate Settle via INR UPI",
  "Chillar Maaf Balance Waiver",
  "HMAC-Signed Private Receipt Vault",
  "7-Day Instant Activity Undo",
];

const RIBBON_BOTTOM_HI = [
  "बिना नेटवर्क ऑफलाइन 2.0",
  "IndexedDB रसीद स्टेजिंग",
  "बैच बैंक और UPI SMS पार्सर",
  "मासिक श्रेणी बजट सीमा",
  "कस्टम FX रेट से INR UPI सेटल",
  "चिल्लर माफ सुविधा",
  "निजी साइन की गई रसीद वॉल्ट",
  "7-दिन तुरंत Undo सुरक्षा",
];

/** Dual counter-moving capability marquee ribbons creating tactile kinetic motion. */
export function DualCapabilityRibbons() {
  const { i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const top = isHi ? RIBBON_TOP_HI : RIBBON_TOP_EN;
  const bottom = isHi ? RIBBON_BOTTOM_HI : RIBBON_BOTTOM_EN;

  return (
    <div aria-hidden="true" className="marquee-track space-y-2.5 overflow-hidden border-y border-line bg-surface/65 py-4 backdrop-blur-xs">
      <div className="animate-marquee-slow flex w-max items-center gap-3 whitespace-nowrap">
        {[...top, ...top, ...top].map((label, i) => (
          <span
            key={`t-${i}`}
            className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-1.5 text-xs font-bold text-ink shadow-card"
          >
            <span className="size-1.5 rounded-full bg-saffron-400" />
            {label}
          </span>
        ))}
      </div>

      <div className="animate-marquee-reverse flex w-max items-center gap-3 whitespace-nowrap">
        {[...bottom, ...bottom, ...bottom].map((label, i) => (
          <span
            key={`b-${i}`}
            className="inline-flex items-center gap-2 rounded-full border border-line bg-canvas px-4 py-1.5 text-xs font-semibold text-muted"
          >
            <span className="size-1.5 rounded-full bg-owed-300" />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

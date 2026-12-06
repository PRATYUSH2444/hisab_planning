import { ArrowRightIcon, BroadcastIcon, SparkleIcon } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

/** Moving consumer-friendly announcement bar at the very top of the page. */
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
      aria-label={isHi ? "मुख्य अपडेट पट्टी" : "Product highlights"}
      className="marquee-track relative overflow-hidden border-b border-line bg-ink text-canvas"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-2.5 px-3 py-2 sm:px-6">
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

const MOMENTS_EN = [
  "₹20 Chai Tabs",
  "Goa Trips",
  "Flatmate Rent",
  "1-Tap UPI Pay",
  "Dinner Bill Scan",
  "Udhaar Book",
  "Farewell Pots",
  "Works Offline",
  "160+ Currencies",
  "Zero Extra Fees",
];

const MOMENTS_HI = [
  "₹20 चाय टैब",
  "गोवा ट्रिप",
  "रूममेट किराया",
  "1-टैप UPI",
  "बिल स्कैन",
  "उधार किताब",
  "ग्रुप फंड",
  "बिना इंटरनेट भी",
  "160+ मुद्राएं",
  "शून्य शुल्क",
];

/** Single clean moving ribbon highlighting everyday moments without mobile clutter. */
export function CapabilityRibbon() {
  const { i18n } = useTranslation();
  const labels = i18n.language === "hi" ? MOMENTS_HI : MOMENTS_EN;

  return (
    <div aria-hidden="true" className="marquee-track overflow-hidden border-y border-line bg-surface/70 py-3.5">
      <div className="animate-marquee-slow flex w-max items-center gap-2.5 whitespace-nowrap">
        {[...labels, ...labels, ...labels].map((label, i) => (
          <span
            key={`${label}-${i}`}
            className="inline-flex items-center gap-2 rounded-full border border-line bg-canvas px-3.5 py-1.5 text-xs font-bold text-ink"
          >
            <span className="size-1.5 rounded-full bg-saffron-400" />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

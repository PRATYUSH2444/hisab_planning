import {
  ArrowsLeftRightIcon,
  CameraIcon,
  CheckCircleIcon,
  CurrencyInrIcon,
  ReceiptIcon,
  SparkleIcon,
  WifiSlashIcon,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/format";
import { RevealOnScroll } from "./MotionPrimitives";

interface StageSpec {
  id: string;
  step: string;
  chipEn: string;
  chipHi: string;
  titleEn: string;
  titleHi: string;
  lineEn: string;
  lineHi: string;
}

const STAGES: StageSpec[] = [
  {
    id: "capture",
    step: "01",
    chipEn: "Snap or Log",
    chipHi: "जोड़ें",
    titleEn: "Add a bill even with zero signal",
    titleHi: "बिना नेटवर्क भी खर्च तुरंत लिखें",
    lineEn: "Photo receipts, ₹20 chai tabs, or pasted SMS alerts wait safely until online.",
    lineHi: "रसीद फोटो, चाय टैब या SMS अलर्ट नेटवर्क आते ही अपने आप जुड़ जाते हैं।",
  },
  {
    id: "split",
    step: "02",
    chipEn: "Fair Split",
    chipHi: "सही बंटवारा",
    titleEn: "Turn messy group bills into minimum transfers",
    titleHi: "उलझे बिलों को सबसे कम पेमेंट में बदलें",
    lineEn: "Split equally, by dish, or by share — and skip back-and-forth payments.",
    lineHi: "बराबर, डिश या शेयर के अनुसार बांटें — बार-बार पैसे भेजने की झंझट खत्म।",
  },
  {
    id: "fx",
    step: "03",
    chipEn: "Any Currency",
    chipHi: "कोई भी मुद्रा",
    titleEn: "Travel abroad & settle in Rupees",
    titleHi: "विदेश खर्च करें, रुपये में निपटाएं",
    lineEn: "See your total in one currency and settle USD or EUR bills in INR anytime.",
    lineHi: "अपनी पसंद के रेट पर विदेशी हिसाब सीधे रुपये में सेटल करें।",
  },
  {
    id: "settle",
    step: "04",
    chipEn: "1-Tap UPI",
    chipHi: "सीधा UPI",
    titleEn: "Pay direct via UPI & save proof",
    titleHi: "सीधे UPI से भरें और प्रमाण रखें",
    lineEn: "Uses your own UPI ID or QR picture — zero platform fees, 7-day Undo safety.",
    lineHi: "अपनी UPI ID या QR फोटो इस्तेमाल करें — शून्य शुल्क और 7-दिन सुधार सुरक्षा।",
  },
];

/** Concise scroll-linked multi-view showcase on desktop, compact pill-switcher on mobile. */
export function ScrollStoryStages() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const [activeIdx, setActiveIdx] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number((entry.target as HTMLElement).dataset.stageIndex ?? "0");
            if (Number.isInteger(idx)) setActiveIdx(idx);
          }
        }
      },
      { rootMargin: "-35% 0px -45% 0px", threshold: 0.05 },
    );
    refs.current.forEach((el) => {
      if (el) obs.observe(el);
    });
    return () => obs.disconnect();
  }, []);

  const current = STAGES[activeIdx] ?? STAGES[0]!;

  return (
    <section id="workflows" aria-labelledby="story-heading" className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-20">
      <RevealOnScroll className="mb-6 max-w-xl sm:mb-10">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
          <SparkleIcon size={12} weight="fill" className="text-saffron-400" />
          {t("landing.sections.storyTag")}
        </span>
        <h2 id="story-heading" className="mt-2.5 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
          {t("landing.sections.storyTitle")}
        </h2>
        <p className="mt-1.5 text-sm text-muted">{t("landing.sections.storySub")}</p>
      </RevealOnScroll>

      {/* Mobile compact horizontal step selector (eliminates vertical card stacking clutter on phones) */}
      <div className="mb-4 grid grid-cols-2 gap-2 lg:hidden" role="tablist" aria-label="Workflow steps">
        {STAGES.map((stage, i) => {
          const active = i === activeIdx;
          return (
            <button
              key={stage.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveIdx(i)}
              className={cn(
                "flex min-h-[44px] items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-extrabold transition",
                active ? "border-ink bg-ink text-canvas shadow-card" : "border-line bg-surface text-ink",
              )}
            >
              <span className={cn("num text-[11px]", active ? "text-saffron-400" : "text-muted")}>{stage.step}</span>
              <span className="truncate">{isHi ? stage.chipHi : stage.chipEn}</span>
            </button>
          );
        })}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-12 lg:gap-10">
        {/* Desktop Left Rail: Compact crisp cards */}
        <div className="hidden space-y-3 lg:col-span-5 lg:block">
          {STAGES.map((stage, i) => {
            const active = i === activeIdx;
            return (
              <button
                key={stage.id}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                type="button"
                data-stage-index={i}
                onClick={() => setActiveIdx(i)}
                className={cn(
                  "block w-full rounded-card border p-4 text-left transition-all duration-300",
                  active
                    ? "border-saffron-400/70 bg-surface shadow-float"
                    : "border-line bg-surface hover:border-ink/35",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      "num inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold",
                      active ? "bg-ink text-canvas" : "bg-canvas text-muted",
                    )}
                  >
                    <span>{stage.step}</span>
                    <span>·</span>
                    <span>{isHi ? stage.chipHi : stage.chipEn}</span>
                  </span>
                  <span
                    className={cn("size-2 rounded-full transition-transform", active ? "scale-125 bg-saffron-400" : "bg-line")}
                  />
                </div>
                <h3 className="mt-2.5 text-base font-extrabold tracking-tight text-ink">
                  {isHi ? stage.titleHi : stage.titleEn}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">{isHi ? stage.lineHi : stage.lineEn}</p>
              </button>
            );
          })}
        </div>

        {/* Right (and main view on Mobile): Clean morphing preview card */}
        <div className="lg:sticky lg:top-24 lg:col-span-7">
          <div className="rounded-card border border-line bg-surface p-5 shadow-float sm:p-6">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <p className="text-[11px] font-extrabold tracking-wide text-saffron-700 uppercase">
                  {current.step} · {isHi ? current.chipHi : current.chipEn}
                </p>
                <h3 className="mt-0.5 text-base font-extrabold text-ink sm:text-lg">
                  {isHi ? current.titleHi : current.titleEn}
                </h3>
              </div>
              <div className="hidden items-center gap-1.5 sm:flex">
                {STAGES.map((st, idx) => (
                  <button
                    key={st.id}
                    type="button"
                    aria-label={`Preview step ${idx + 1}`}
                    onClick={() => setActiveIdx(idx)}
                    className={cn("h-2 rounded-full transition-all", idx === activeIdx ? "w-6 bg-saffron-400" : "w-2 bg-line")}
                  />
                ))}
              </div>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-muted lg:hidden">{isHi ? current.lineHi : current.lineEn}</p>

            <div className="mt-4">
              {activeIdx === 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-xl border border-saffron-400/40 bg-saffron-100/40 px-3.5 py-2.5 dark:bg-canvas">
                    <span className="inline-flex items-center gap-2 text-xs font-bold text-ink">
                      <WifiSlashIcon size={16} weight="bold" className="text-saffron-700" />
                      {isHi ? "ऑफलाइन सेव तैयार" : "Saved offline · Ready to sync"}
                    </span>
                    <span className="num rounded-full bg-ink px-2 py-0.5 text-[10px] font-bold text-canvas">2 saved</span>
                  </div>

                  <div className="rounded-xl border border-line bg-canvas p-4">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="inline-flex items-center gap-2 text-ink">
                        <CameraIcon size={16} weight="duotone" className="text-saffron-400" />
                        Dinner Bill Photo.jpg
                      </span>
                      <span className="text-owed-700">₹1,840</span>
                    </div>
                    <p className="mt-2 text-xs text-muted">
                      {isHi ? "4 दोस्तों में बराबर बंटा — ₹460 प्रत्येक।" : "Split evenly among 4 friends · ₹460 each"}
                    </p>
                  </div>
                </div>
              )}

              {activeIdx === 1 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-xl border border-line bg-canvas p-3.5">
                    <div>
                      <p className="text-[11px] font-semibold text-muted">{isHi ? "पहले" : "Before"}</p>
                      <p className="num text-base font-extrabold text-red-700 dark:text-owe-600">7 payments</p>
                    </div>
                    <ArrowsLeftRightIcon size={20} weight="bold" className="text-saffron-400" />
                    <div className="text-right">
                      <p className="text-[11px] font-semibold text-muted">{isHi ? "अब" : "Simplified"}</p>
                      <p className="num text-base font-extrabold text-owed-700">Just 2 transfers</p>
                    </div>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    {[
                      { from: "Rohan → Ananya", amt: "₹1,450" },
                      { from: "Kabir → You", amt: "₹620" },
                    ].map((row) => (
                      <div key={row.from} className="flex items-center justify-between rounded-xl border border-line bg-canvas px-3.5 py-2.5">
                        <span className="text-xs font-bold text-ink">{row.from}</span>
                        <span className="num text-sm font-extrabold text-owed-700">{row.amt}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeIdx === 2 && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-line bg-canvas p-4">
                    <p className="text-[11px] font-bold text-muted uppercase">Foreign Bill</p>
                    <p className="num mt-1 text-xl font-extrabold text-ink">$118.50 USD</p>
                    <p className="mt-1 text-xs text-muted">Tokyo &amp; Airport Trip</p>
                  </div>
                  <div className="rounded-xl border border-saffron-400/50 bg-saffron-100/35 p-4 dark:bg-canvas">
                    <p className="text-[11px] font-bold text-saffron-700 uppercase">Settled via UPI</p>
                    <p className="num mt-1 text-xl font-extrabold text-owed-700">₹10,072 INR</p>
                    <p className="mt-1 text-xs text-muted">At your agreed ₹85/USD rate</p>
                  </div>
                </div>
              )}

              {activeIdx === 3 && (
                <div className="space-y-3">
                  <div className="rounded-xl border border-owed-300/40 bg-owed-50/40 p-4 dark:bg-canvas">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="inline-flex items-center gap-1.5 text-owed-700">
                        <CurrencyInrIcon size={15} weight="bold" />
                        Direct to ananya@okaxis
                      </span>
                      <span className="text-ink">₹0 Extra Fee</span>
                    </div>
                    <p className="num mt-1.5 text-lg font-extrabold text-ink">₹2,150 paid · Proof attached</p>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-xs font-bold">
                    <span className="inline-flex items-center gap-2 text-ink">
                      <ReceiptIcon size={15} weight="duotone" className="text-saffron-400" />
                      Deleted something by mistake?
                    </span>
                    <span className="inline-flex items-center gap-1 text-owed-700">
                      <CheckCircleIcon size={14} weight="fill" />
                      7-Day Undo
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

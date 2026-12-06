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
  tagEn: string;
  tagHi: string;
  titleEn: string;
  titleHi: string;
  descEn: string;
  descHi: string;
  highlightEn: string;
  highlightHi: string;
}

const STAGES: StageSpec[] = [
  {
    id: "capture",
    step: "01",
    tagEn: "Capture Offline or On the Move",
    tagHi: "ऑफलाइन या चलते-फिरते रिकॉर्ड",
    titleEn: "Snap a bill, paste bank SMS, or tap a ₹20 Quick Tab in 2 seconds.",
    titleHi: "रसीद फोटो लें, बैंक SMS पेस्ट करें, या 2 सेकंड में क्विक टैब लिखें।",
    descEn:
      "Underground metro or high-altitude trek with zero network? Photos stage safely inside local IndexedDB storage while splits queue up cleanly with idempotency protection.",
    descHi:
      "नेटवर्क नहीं है? बिल की फोटो स्थानीय IndexedDB में सुरक्षित सेव होती है और इंटरनेट आते ही ऑटो-सिंक हो जाती है।",
    highlightEn: "Offline-first launch · Blob pre-sync staging",
    highlightHi: "ऑफलाइन-फर्स्ट लॉन्च · ऑटो रसीद सिंक",
  },
  {
    id: "split",
    step: "02",
    tagEn: "Zero-Friction Math Engine",
    tagHi: "सटीक और आसान विभाजन",
    titleEn: "Equal, Exact, Percent, Shares, Dish Claim, or n-1 Debt Simplification.",
    titleHi: "बराबर, सटीक, प्रतिशत, शेयर या हर डिश का अलग क्लेम।",
    descEn:
      "No penny drift ever. Every amount is calculated in exact 64-bit integer minor units and simplified across the group—turning 11 confusing dues into 3 clean transfers.",
    descHi:
      "एक पैसे की भी गड़बड़ी नहीं। 11 उलझे भुगतानों को समूह में केवल 3 आसान ट्रांसफर में बदला जाता है।",
    highlightEn: "64-bit integer accounting · Zero rounding loss",
    highlightHi: "पूर्णांक लेखा · 0% राउंडिंग अंतर",
  },
  {
    id: "fx",
    step: "03",
    tagEn: "160 Currencies & Mutual Udhaar",
    tagHi: "160 मुद्राएं और आपसी उधार",
    titleEn: "Owe $48 USD or ¥6,200 JPY? Preview & settle cleanly in INR via UPI.",
    titleHi: "$48 USD या ¥6,200 JPY बाकी है? सीधे INR UPI से कस्टम रेट पर सेटल करें।",
    descEn:
      "Cached daily FX benchmarks convert your hero balance automatically while preserving an editable rate directly on every settlement, plus 1-to-1 Udhaar tracking with waivers and cooldown nudges.",
    descHi:
      "रोज़ाना कैश्ड FX दरों से कुल बैलेंस दिखता है और सेटल करते समय आप अपनी सहमति की दर दर्ज कर सकते हैं।",
    highlightEn: "Custom settlement FX · Udhaar + Chillar Maaf",
    highlightHi: "कस्टम FX दर · चिल्लर माफ सपोर्ट",
  },
  {
    id: "settle",
    step: "04",
    tagEn: "Direct UPI Settle & Vault Proof",
    tagHi: "सीधा UPI भुगतान और प्रमाण वॉल्ट",
    titleEn: "Zero gateway cuts. Launch any UPI app, scan QR, and archive UTR proofs.",
    titleHi: "शून्य गेटवे चार्ज। किसी भी UPI ऐप से भुगतान कर रसीद व UTR सेव करें।",
    descEn:
      "Friends pay straight to your saved UPI ID or QR image—never routing money through a middleman—and lock SHA-256 deduplicated payment screenshots inside a private, HMAC-signed proof vault.",
    descHi:
      "दोस्त सीधे आपकी UPI ID या QR पर भुगतान करते हैं और स्क्रीनशॉट व UTR नंबर सुरक्षित वॉल्ट में जुड़ जाते हैं।",
    highlightEn: "Signed HMAC URLs · 7-day 1-tap Undo",
    highlightHi: "साइन की गई निजी रसीद · 7-दिन Undo",
  },
];

/** Scroll-synchronized narrative sections paired with a sticky morphing phone/ledger preview. */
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
    <section id="workflows" aria-labelledby="story-heading" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
      <RevealOnScroll className="mb-10 max-w-2xl">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
          <SparkleIcon size={12} weight="fill" className="text-saffron-400" />
          {t("landing.sections.storyTag")}
        </span>
        <h2 id="story-heading" className="mt-3 text-2xl font-extrabold tracking-tight text-ink sm:text-4xl">
          {t("landing.sections.storyTitle")}
        </h2>
        <p className="mt-2.5 text-sm leading-relaxed text-muted sm:text-base">{t("landing.sections.storySub")}</p>
      </RevealOnScroll>

      <div className="grid items-start gap-8 lg:grid-cols-12 lg:gap-10">
        {/* Left: Scroll-observed interactive stage cards */}
        <div className="space-y-4 lg:col-span-6">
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
                  "group block w-full rounded-card border p-5 text-left transition-all duration-300",
                  active
                    ? "border-saffron-400/70 bg-surface shadow-float"
                    : "border-line bg-surface hover:border-ink/35",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      "num inline-flex items-center gap-2 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold",
                      active ? "bg-ink text-canvas" : "bg-canvas text-muted",
                    )}
                  >
                    <span>STEP {stage.step}</span>
                    <span>·</span>
                    <span>{isHi ? stage.tagHi : stage.tagEn}</span>
                  </span>
                  <span
                    className={cn(
                      "size-2.5 rounded-full transition-transform",
                      active ? "scale-125 bg-saffron-400" : "bg-line",
                    )}
                  />
                </div>
                <h3 className="mt-3 text-base font-extrabold tracking-tight text-ink sm:text-lg">
                  {isHi ? stage.titleHi : stage.titleEn}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{isHi ? stage.descHi : stage.descEn}</p>
                <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-owed-700">
                  <CheckCircleIcon size={14} weight="fill" />
                  {isHi ? stage.highlightHi : stage.highlightEn}
                </p>
              </button>
            );
          })}
        </div>

        {/* Right: Sticky multi-view architectural viewport reacting to scroll / tap */}
        <div className="lg:sticky lg:top-24 lg:col-span-6">
          <div className="overflow-hidden rounded-card border border-line bg-surface p-5 shadow-float sm:p-6">
            {/* Simulated Device Status Header */}
            <div className="flex items-center justify-between border-b border-line pb-3.5">
              <div className="flex items-center gap-2">
                <span className="size-2.5 rounded-full bg-saffron-400" />
                <span className="text-xs font-extrabold tracking-wide text-ink uppercase">
                  {isHi ? `व्यू ${current.step} · लाइव प्रीव्यू` : `View ${current.step} · Live Ledger State`}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {STAGES.map((st, idx) => (
                  <button
                    key={st.id}
                    type="button"
                    aria-label={`Preview step ${idx + 1}`}
                    onClick={() => setActiveIdx(idx)}
                    className={cn(
                      "h-2 rounded-full transition-all",
                      idx === activeIdx ? "w-6 bg-saffron-400" : "w-2 bg-line hover:bg-muted",
                    )}
                  />
                ))}
              </div>
            </div>

            {/* Dynamic Morphing Stage Viewport */}
            <div className="mt-5 min-h-[290px] transition-all duration-300">
              {activeIdx === 0 && (
                <div className="space-y-3.5 animate-[fadeIn_0.25s_ease-out]">
                  <div className="flex items-center justify-between rounded-xl border border-saffron-400/40 bg-saffron-100/40 px-3.5 py-2.5 dark:bg-canvas">
                    <span className="inline-flex items-center gap-2 text-xs font-bold text-ink">
                      <WifiSlashIcon size={16} weight="bold" className="text-saffron-700" />
                      {isHi ? "ऑफलाइन मोड सक्रिय — स्थानीय रूप से सहेजा जा रहा है" : "Offline Launch Active · Staging Locally"}
                    </span>
                    <span className="num rounded-full bg-ink px-2 py-0.5 text-[10px] font-bold text-canvas">2 queued</span>
                  </div>

                  <div className="rounded-xl border border-line bg-canvas p-4">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-sm font-bold text-ink">
                        <CameraIcon size={18} weight="duotone" className="text-saffron-400" />
                        Goa Villa Dinner Receipt.jpg
                      </span>
                      <span className="text-[11px] font-bold text-owed-700">IndexedDB Ready</span>
                    </div>
                    <div className="receipt-divider mt-3 pt-3 font-mono text-xs text-muted">
                      <p className="text-ink">“INR 1,840.00 debited to Fisherman Cove via UPI Ref 50821499”</p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <span className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink">
                          Amount: ₹1,840
                        </span>
                        <span className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink">
                          Category: Food
                        </span>
                        <span className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-owed-700">
                          Auto-Sync Armed
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeIdx === 1 && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between rounded-xl border border-line bg-canvas p-3.5">
                    <div>
                      <p className="text-xs font-semibold text-muted">{isHi ? "सरलीकरण से पहले" : "Before Simplification"}</p>
                      <p className="num text-lg font-extrabold text-owe-600">7 separate payments</p>
                    </div>
                    <ArrowsLeftRightIcon size={20} weight="bold" className="text-saffron-400" />
                    <div className="text-right">
                      <p className="text-xs font-semibold text-muted">{isHi ? "Hisab n-1 के बाद" : "After n-1 Simplify"}</p>
                      <p className="num text-lg font-extrabold text-owed-700">2 crisp transfers</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {[
                      { from: "Rohan", to: "Ananya", amt: "₹1,450.00", mode: "Equal + Tax Proration" },
                      { from: "Kabir", to: "You", amt: "₹620.00", mode: "Dish Claim · 3 items" },
                    ].map((row) => (
                      <div key={row.from} className="flex items-center justify-between rounded-xl border border-line bg-surface px-3.5 py-2.5">
                        <div>
                          <p className="text-sm font-bold text-ink">
                            {row.from} <span className="text-muted">→</span> {row.to}
                          </p>
                          <p className="text-[11px] text-muted">{row.mode}</p>
                        </div>
                        <span className="num text-sm font-extrabold text-owed-700">{row.amt}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeIdx === 2 && (
                <div className="space-y-3.5">
                  <div className="rounded-xl border border-line bg-canvas p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold tracking-wide text-muted uppercase">Cross-Currency Hero Net</span>
                      <span className="rounded-full bg-owed-50 px-2.5 py-0.5 text-[11px] font-bold text-owed-700">
                        FX Rate Lock
                      </span>
                    </div>
                    <p className="num mt-2 text-2xl font-extrabold text-ink">Est. Net +₹14,280.00</p>
                    <p className="mt-1 text-xs text-muted">Combines +₹4,200 INR &amp; +$118.50 USD @ custom 1 USD = ₹85.06</p>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-line bg-surface p-3">
                      <p className="text-[11px] font-semibold text-muted">Original IOU</p>
                      <p className="num mt-1 text-base font-extrabold text-ink">$118.50 USD</p>
                    </div>
                    <div className="rounded-xl border border-saffron-400/50 bg-saffron-100/30 p-3 dark:bg-surface">
                      <p className="text-[11px] font-semibold text-saffron-700">Settled via UPI</p>
                      <p className="num mt-1 text-base font-extrabold text-ink">₹10,079.61 INR</p>
                    </div>
                  </div>
                </div>
              )}

              {activeIdx === 3 && (
                <div className="space-y-3.5">
                  <div className="rounded-xl border border-owed-300/40 bg-owed-50/40 p-4 dark:bg-surface">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-xs font-bold text-owed-700">
                        <CurrencyInrIcon size={16} weight="bold" />
                        Direct P2P UPI · 0% Gateway Fee
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-ink">UTR #4391084421</span>
                    </div>
                    <p className="mt-2 text-lg font-extrabold text-ink">₹2,150.00 settled to ananya@okaxis</p>
                    <p className="mt-1 text-xs text-muted">Verified payment screenshot hashed &amp; archived in Receipt Vault.</p>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-line bg-canvas px-4 py-3">
                    <span className="inline-flex items-center gap-2 text-xs font-bold text-ink">
                      <ReceiptIcon size={16} weight="duotone" className="text-saffron-400" />
                      Audit Trail &amp; 7-Day Revert
                    </span>
                    <span className="rounded-md bg-ink px-2.5 py-1 text-[11px] font-bold text-canvas">Undo Ready</span>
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

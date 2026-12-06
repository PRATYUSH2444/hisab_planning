import {
  convertMinorAmount,
  formatMoney,
  getFxRate,
  netBalances,
  pairwiseDebts,
  parseBatchPaymentAlerts,
  simplifyDebts,
} from "@hisab/core";
import {
  ArrowsLeftRightIcon,
  CheckIcon,
  CurrencyDollarIcon,
  DeviceMobileIcon,
  LightningIcon,
  SparkleIcon,
  TerminalWindowIcon,
} from "@phosphor-icons/react";
import { useMemo, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/format";
import { RevealOnScroll, ShimmerLoader } from "./MotionPrimitives";

type LabTab = "simplify" | "fx" | "sms";

const SAMPLE_SMS = [
  "INR 480.00 debited from A/c **4821 on 06-12-26 to Blue Tokai Coffee Ref 5341982012",
  "Paid Rs. 1,420.50 to Uber India via UPI Ref 5341982904",
  "Sent ₹650 to Zomato Order using GPay Ref 9912340112",
].join("\n");

/**
 * Interactive in-browser sandbox executing REAL @hisab/core math algorithms cleanly
 * (zero fake calculations): Group n-1 Simplifier, FX Settlement Converter, and Batch SMS Parser.
 */
export function InteractivePlayground() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const [tab, setTab] = useState<LabTab>("simplify");
  const [simulating, setSimulating] = useState(false);

  // Tab 1: Live simplifyDebts state (amounts in INR major units for editing, converted to minor paise)
  const [hotelInr, setHotelInr] = useState(4800);
  const [dinnerInr, setDinnerInr] = useState(1800);
  const [cabInr, setCabInr] = useState(960);
  const [simplifiedMode, setSimplifiedMode] = useState(true);

  // Interactive swipe-to-settle gesture slider (0 -> 100%)
  const [swipePct, setSwipePct] = useState(0);
  const [settledSuccess, setSettledSuccess] = useState(false);

  // Tab 2: Live FX settlement converter state
  const [owedCurrency, setOwedCurrency] = useState<"USD" | "EUR" | "JPY" | "AED" | "GBP" | "SGD">("USD");
  const [owedMajor, setOwedMajor] = useState(48);
  const [customRateInput, setCustomRateInput] = useState<string>("");

  // Tab 3: Live Batch SMS Parser state
  const [smsText, setSmsText] = useState(SAMPLE_SMS);

  const switchTab = (next: LabTab) => {
    if (next === tab) return;
    setTab(next);
    setSimulating(true);
    window.setTimeout(() => setSimulating(false), 260);
  };

  // Real @hisab/core debt calculation
  const splitAnalysis = useMemo(() => {
    const members = ["Aarav", "Rohan", "Ananya", "Kabir"];
    const splitBill = (payer: string, totalMajor: number) => {
      const totalMinor = Math.max(400, Math.round(totalMajor * 100));
      const base = Math.floor(totalMinor / members.length);
      let rem = totalMinor - base * members.length;
      const owed: Record<string, number> = {};
      for (const m of members) {
        owed[m] = base + (rem > 0 ? 1 : 0);
        if (rem > 0) rem -= 1;
      }
      return { paid: { [payer]: totalMinor }, owed };
    };
    const expenses = [
      splitBill("Aarav", hotelInr),
      splitBill("Rohan", dinnerInr),
      splitBill("Ananya", cabInr),
    ];
    const simplified = simplifyDebts(netBalances(expenses, []));
    const pairwise = pairwiseDebts(expenses, []);
    return { simplified, pairwise, expenses };
  }, [cabInr, dinnerInr, hotelInr]);

  const activeTransfers = simplifiedMode ? splitAnalysis.simplified : splitAnalysis.pairwise;

  // Real @hisab/core FX calculation
  const fxCalc = useMemo(() => {
    const defaultRate = getFxRate(owedCurrency, "INR") ?? 85;
    const customParsed = Number(customRateInput);
    const effectiveRate = customRateInput.trim() && Number.isFinite(customParsed) && customParsed > 0 ? customParsed : defaultRate;
    const digits = owedCurrency === "JPY" ? 0 : 2;
    const owedMinor = Math.round(Math.max(0, owedMajor) * 10 ** digits);
    const inrMinor = convertMinorAmount(owedMinor, owedCurrency, "INR", effectiveRate);
    return { defaultRate, effectiveRate, owedMinor, inrMinor };
  }, [customRateInput, owedCurrency, owedMajor]);

  // Real @hisab/core Batch SMS extraction
  const parsedAlerts = useMemo(() => parseBatchPaymentAlerts(smsText, "INR"), [smsText]);

  const handleSliderMove = (e: PointerEvent<HTMLInputElement>) => {
    const v = Number((e.currentTarget as HTMLInputElement).value);
    setSwipePct(v);
    if (v >= 92 && !settledSuccess) {
      setSettledSuccess(true);
      setSwipePct(100);
    }
  };

  return (
    <section id="playground" aria-labelledby="playground-heading" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
      <RevealOnScroll className="mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div className="max-w-2xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
            <TerminalWindowIcon size={13} weight="bold" className="text-saffron-400" />
            {t("landing.sections.playgroundTag")}
          </span>
          <h2 id="playground-heading" className="mt-3 text-2xl font-extrabold tracking-tight text-ink sm:text-4xl">
            {t("landing.sections.playgroundTitle")}
          </h2>
          <p className="mt-2.5 text-sm leading-relaxed text-muted sm:text-base">{t("landing.sections.playgroundSub")}</p>
        </div>

        {/* Mode Selector Pills */}
        <div role="tablist" aria-label="Interactive math engines" className="flex flex-wrap gap-2">
          {(
            [
              { id: "simplify", icon: ArrowsLeftRightIcon, en: "Debt Simplifier", hi: "कर्ज़ सरलीकरण" },
              { id: "fx", icon: CurrencyDollarIcon, en: "FX UPI Converter", hi: "FX मुद्रा सेटल" },
              { id: "sms", icon: DeviceMobileIcon, en: "Batch SMS Parser", hi: "बैच SMS पार्सर" },
            ] as const
          ).map(({ id, icon: Icon, en, hi }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => switchTab(id)}
                className={cn(
                  "inline-flex min-h-[42px] items-center gap-2 rounded-full border px-4 py-2 text-xs font-bold transition-all active:scale-95",
                  active
                    ? "border-ink bg-ink text-canvas shadow-card"
                    : "border-line bg-surface text-muted hover:border-ink/40 hover:text-ink",
                )}
              >
                <Icon size={15} weight={active ? "bold" : "regular"} />
                <span>{isHi ? hi : en}</span>
              </button>
            );
          })}
        </div>
      </RevealOnScroll>

      <RevealOnScroll className="rounded-card border border-line bg-surface p-5 shadow-float sm:p-7">
        {simulating ? (
          <div className="py-12">
            <ShimmerLoader label={isHi ? "@hisab/core गणना इंजन लोड हो रहा है..." : "Initializing @hisab/core financial engine…"} />
          </div>
        ) : null}

        {!simulating && tab === "simplify" && (
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Inputs */}
            <div className="space-y-4 lg:col-span-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-ink">
                  {isHi ? "4 दोस्तों की गोवा ट्रिप खर्च" : "4-Friend Weekend Ledger Inputs"}
                </h3>
                <span className="rounded-md bg-canvas px-2 py-0.5 text-[11px] font-bold text-muted">4-way split</span>
              </div>

              {[
                { label: "Aarav paid Hotel (₹)", val: hotelInr, set: setHotelInr, min: 400, max: 12000 },
                { label: "Rohan paid Dinner (₹)", val: dinnerInr, set: setDinnerInr, min: 200, max: 8000 },
                { label: "Ananya paid Cabs (₹)", val: cabInr, set: setCabInr, min: 100, max: 5000 },
              ].map((item) => (
                <div key={item.label} className="rounded-xl border border-line bg-canvas p-3">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <label className="text-ink">{item.label}</label>
                    <span className="num text-ink">₹{item.val.toLocaleString("en-IN")}</span>
                  </div>
                  <input
                    type="range"
                    aria-label={item.label}
                    min={item.min}
                    max={item.max}
                    step={40}
                    value={item.val}
                    onChange={(e) => {
                      setSettledSuccess(false);
                      setSwipePct(0);
                      item.set(Number(e.target.value));
                    }}
                    className="mt-2 w-full accent-saffron-400"
                  />
                </div>
              ))}

              {/* Interactive Gesture Slider */}
              <div className="rounded-xl border border-saffron-400/50 bg-saffron-100/35 p-3.5 dark:bg-canvas">
                <div className="flex items-center justify-between text-xs font-bold text-ink">
                  <span>{settledSuccess ? "Instant UPI Settlement Logged!" : "Gesture Demo: Slide right to simulate settle →"}</span>
                  <span className="num">{swipePct}%</span>
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <input
                    type="range"
                    aria-label="Slide to simulate settlement"
                    min={0}
                    max={100}
                    value={swipePct}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setSwipePct(val);
                      if (val >= 92) {
                        setSettledSuccess(true);
                        setSwipePct(100);
                      } else {
                        setSettledSuccess(false);
                      }
                    }}
                    onPointerUp={handleSliderMove}
                    className="w-full accent-owed-300"
                  />
                  {settledSuccess && (
                    <button
                      type="button"
                      onClick={() => {
                        setSettledSuccess(false);
                        setSwipePct(0);
                      }}
                      className="min-h-[36px] shrink-0 rounded-md border border-line bg-surface px-2.5 text-[11px] font-bold text-ink"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Live Output */}
            <div className="flex flex-col justify-between rounded-xl border border-line bg-canvas p-4 sm:p-5 lg:col-span-7">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                  <div>
                    <p className="text-xs font-bold tracking-wide text-muted uppercase">
                      Live Engine: <code className="text-ink">@hisab/core simplifyDebts()</code>
                    </p>
                    <p className="mt-0.5 text-sm font-extrabold text-ink">
                      {simplifiedMode
                        ? `${splitAnalysis.simplified.length} optimized transfers (down from ${splitAnalysis.pairwise.length} pairwise)`
                        : `${splitAnalysis.pairwise.length} pairwise transfers`}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSimplifiedMode((s) => !s)}
                    className="min-h-[40px] rounded-full border border-line bg-surface px-3.5 text-xs font-bold text-ink transition hover:border-ink/50"
                  >
                    {simplifiedMode ? "Compare Pairwise Mode" : "Switch to n-1 Simplify"}
                  </button>
                </div>

                <div className="mt-4 space-y-2.5">
                  {activeTransfers.length === 0 ? (
                    <p className="py-8 text-center text-sm font-semibold text-owed-700">Everyone is 100% squared up!</p>
                  ) : (
                    activeTransfers.map((tr, idx) => (
                      <div
                        key={`${tr.from}-${tr.to}-${idx}`}
                        className={cn(
                          "flex items-center justify-between rounded-xl border bg-surface px-4 py-3 transition-all",
                          settledSuccess ? "border-owed-300/60 opacity-65" : "border-line shadow-card",
                        )}
                      >
                        <div className="flex items-center gap-2.5 text-sm font-bold text-ink">
                          <span className="inline-flex size-7 items-center justify-center rounded-full bg-canvas text-xs font-extrabold">
                            {tr.from[0]}
                          </span>
                          <span>{tr.from}</span>
                          <span className="text-xs text-muted">pays</span>
                          <span>{tr.to}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={cn("num text-sm font-extrabold", settledSuccess ? "line-through text-muted" : "text-owed-700")}>
                            {formatMoney(tr.amount, "INR", i18n.language)}
                          </span>
                          {settledSuccess && <CheckIcon size={16} weight="bold" className="text-owed-700" />}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-muted">
                <span>Total Pool: {formatMoney((hotelInr + dinnerInr + cabInr) * 100, "INR", i18n.language)}</span>
                <span className="font-semibold text-ink">Zero floating-point rounding bugs — 100% paise accurate</span>
              </div>
            </div>
          </div>
        )}

        {!simulating && tab === "fx" && (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-6">
              <h3 className="text-sm font-extrabold text-ink">
                {isHi ? "विदेशी बिल चुनें और कस्टम FX रेट टेस्ट करें" : "Choose Foreign Currency Balance & Editable UPI Settle Rate"}
              </h3>

              <div className="flex flex-wrap gap-2">
                {(["USD", "EUR", "JPY", "AED", "GBP", "SGD"] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      setOwedCurrency(code);
                      setCustomRateInput("");
                    }}
                    className={cn(
                      "min-h-[40px] rounded-full border px-3.5 text-xs font-extrabold transition",
                      owedCurrency === code ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-ink hover:border-ink/40",
                    )}
                  >
                    {code}
                  </button>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block rounded-xl border border-line bg-canvas p-3">
                  <span className="text-xs font-bold text-muted">Amount owed ({owedCurrency})</span>
                  <input
                    type="number"
                    min={1}
                    max={1000000}
                    value={owedMajor}
                    onChange={(e) => setOwedMajor(Math.max(1, Number(e.target.value) || 0))}
                    className="num mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm font-bold text-ink"
                  />
                </label>

                <label className="block rounded-xl border border-line bg-canvas p-3">
                  <span className="text-xs font-bold text-muted">Custom rate (1 {owedCurrency} → INR)</span>
                  <input
                    type="number"
                    step="0.01"
                    placeholder={String(fxCalc.defaultRate)}
                    value={customRateInput}
                    onChange={(e) => setCustomRateInput(e.target.value)}
                    className="num mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm font-bold text-ink"
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-saffron-400/50 bg-canvas p-5 lg:col-span-6">
              <div>
                <p className="text-xs font-bold tracking-wide text-saffron-700 uppercase">Live convertMinorAmount() Output</p>
                <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <p className="text-xs text-muted">Original Ledger Debt</p>
                    <p className="num text-2xl font-extrabold text-ink">{formatMoney(fxCalc.owedMinor, owedCurrency, i18n.language)}</p>
                  </div>
                  <ArrowsLeftRightIcon size={20} weight="bold" className="text-saffron-400" />
                  <div className="sm:text-right">
                    <p className="text-xs text-muted">Settle Instantly via UPI (INR)</p>
                    <p className="num text-2xl font-extrabold text-owed-700">{formatMoney(fxCalc.inrMinor, "INR", i18n.language)}</p>
                  </div>
                </div>
              </div>

              <div className="mt-5 rounded-xl border border-line bg-surface p-3.5 text-xs text-muted">
                Stored cleanly on settlement record:{" "}
                <code className="font-semibold text-ink">
                  {`{ paidCurrency: "INR", paidAmount: ${fxCalc.inrMinor}, fxRate: ${fxCalc.effectiveRate} }`}
                </code>
              </div>
            </div>
          </div>
        )}

        {!simulating && tab === "sms" && (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-6">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-ink">
                  {isHi ? "बैंक या UPI SMS अलर्ट लाइनें पेस्ट करें" : "Paste Multiple Bank / UPI Debit SMS Lines"}
                </h3>
                <button
                  type="button"
                  onClick={() => setSmsText(SAMPLE_SMS)}
                  className="min-h-[36px] rounded-full border border-line bg-canvas px-3 text-[11px] font-bold text-ink hover:border-ink/40"
                >
                  Load Samples
                </button>
              </div>
              <textarea
                aria-label="Bank and UPI SMS alert lines"
                rows={5}
                value={smsText}
                onChange={(e) => setSmsText(e.target.value)}
                className="w-full rounded-xl border border-line bg-canvas p-3 font-mono text-xs leading-relaxed text-ink focus:border-ink focus:outline-none"
              />
              <p className="text-[11px] text-muted">
                Credit/refund alerts are automatically skipped so you never split incoming transfers by accident.
              </p>
            </div>

            <div className="rounded-xl border border-line bg-canvas p-4 lg:col-span-6">
              <div className="flex items-center justify-between border-b border-line pb-2.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink">
                  <LightningIcon size={15} weight="fill" className="text-saffron-400" />
                  Parsed Transactions ({parsedAlerts.length})
                </span>
                <span className="text-[11px] font-semibold text-owed-700">Auto-Deduplicated</span>
              </div>

              <div className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
                {parsedAlerts.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted">Type or paste any debit SMS above (e.g. “Paid Rs. 320 to Chai Point”).</p>
                ) : (
                  parsedAlerts.map((item) => (
                    <div key={item.id} className="flex items-center justify-between rounded-xl border border-line bg-surface px-3.5 py-2.5">
                      <div className="min-w-0 pr-3">
                        <p className="truncate text-sm font-bold text-ink">{item.merchant}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                          <span className="rounded bg-canvas px-1.5 py-0.5 font-semibold capitalize text-ink">{item.category}</span>
                          {item.reference && <span>UTR {item.reference}</span>}
                        </p>
                      </div>
                      <span className="num shrink-0 text-sm font-extrabold text-ink">
                        {formatMoney(item.amountMinor, item.currency, i18n.language)}
                      </span>
                    </div>
                  ))
                )}
              </div>
              <p className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-muted">
                <SparkleIcon size={12} weight="fill" className="text-saffron-400" />
                In-app, click once to log all parsed rows 50/50 with a friend or 100% into your monthly budget.
              </p>
            </div>
          </div>
        )}
      </RevealOnScroll>
    </section>
  );
}

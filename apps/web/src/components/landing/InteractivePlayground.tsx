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
  TerminalWindowIcon,
} from "@phosphor-icons/react";
import { useMemo, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/format";
import { RevealOnScroll, ShimmerLoader } from "./MotionPrimitives";

type LabTab = "simplify" | "fx" | "sms";

const SAMPLE_SMS = [
  "INR 480.00 debited to Blue Tokai Coffee Ref 5341982012",
  "Paid Rs. 1,420.50 to Uber India via UPI Ref 5341982904",
  "Sent ₹650 to Zomato using GPay Ref 9912340112",
].join("\n");

/** Interactive calculator powered by live app logic, phrased in clear everyday words. */
export function InteractivePlayground() {
  const { t, i18n } = useTranslation();
  const isHi = i18n.language === "hi";
  const [tab, setTab] = useState<LabTab>("simplify");
  const [simulating, setSimulating] = useState(false);

  const [hotelInr, setHotelInr] = useState(4800);
  const [dinnerInr, setDinnerInr] = useState(1800);
  const [cabInr, setCabInr] = useState(960);
  const [simplifiedMode, setSimplifiedMode] = useState(true);

  const [swipePct, setSwipePct] = useState(0);
  const [settledSuccess, setSettledSuccess] = useState(false);

  const [owedCurrency, setOwedCurrency] = useState<"USD" | "EUR" | "JPY" | "AED" | "GBP" | "SGD">("USD");
  const [owedMajor, setOwedMajor] = useState(48);
  const [customRateInput, setCustomRateInput] = useState<string>("");

  const [smsText, setSmsText] = useState(SAMPLE_SMS);

  const switchTab = (next: LabTab) => {
    if (next === tab) return;
    setTab(next);
    setSimulating(true);
    window.setTimeout(() => setSimulating(false), 240);
  };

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
    return {
      simplified: simplifyDebts(netBalances(expenses, [])),
      pairwise: pairwiseDebts(expenses, []),
    };
  }, [cabInr, dinnerInr, hotelInr]);

  const activeTransfers = simplifiedMode ? splitAnalysis.simplified : splitAnalysis.pairwise;

  const fxCalc = useMemo(() => {
    const defaultRate = getFxRate(owedCurrency, "INR") ?? 85;
    const customParsed = Number(customRateInput);
    const effectiveRate =
      customRateInput.trim() && Number.isFinite(customParsed) && customParsed > 0 ? customParsed : defaultRate;
    const digits = owedCurrency === "JPY" ? 0 : 2;
    const owedMinor = Math.round(Math.max(0, owedMajor) * 10 ** digits);
    const inrMinor = convertMinorAmount(owedMinor, owedCurrency, "INR", effectiveRate);
    return { defaultRate, effectiveRate, owedMinor, inrMinor };
  }, [customRateInput, owedCurrency, owedMajor]);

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
    <section id="playground" aria-labelledby="playground-heading" className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-20">
      <RevealOnScroll className="mb-6 flex flex-col justify-between gap-4 md:flex-row md:items-end sm:mb-8">
        <div className="max-w-xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold tracking-wider text-saffron-700 uppercase shadow-card">
            <TerminalWindowIcon size={13} weight="bold" className="text-saffron-400" />
            {t("landing.sections.playgroundTag")}
          </span>
          <h2 id="playground-heading" className="mt-2.5 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
            {t("landing.sections.playgroundTitle")}
          </h2>
          <p className="mt-1.5 text-sm text-muted">{t("landing.sections.playgroundSub")}</p>
        </div>

        <div role="tablist" aria-label="Interactive calculators" className="flex flex-wrap gap-2">
          {(
            [
              { id: "simplify", icon: ArrowsLeftRightIcon, en: "Trip Split", hi: "ट्रिप स्प्लिट" },
              { id: "fx", icon: CurrencyDollarIcon, en: "Travel to INR", hi: "विदेशी मुद्रा" },
              { id: "sms", icon: DeviceMobileIcon, en: "SMS Reader", hi: "SMS रीडर" },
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

      <RevealOnScroll className="rounded-card border border-line bg-surface p-4 shadow-float sm:p-6">
        {simulating && (
          <div className="py-10">
            <ShimmerLoader label={isHi ? "हिसाब तैयार हो रहा है…" : "Calculating…"} />
          </div>
        )}

        {!simulating && tab === "simplify" && (
          <div className="grid gap-5 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-ink">{isHi ? "4 दोस्तों की ट्रिप" : "4 Friends · Weekend Trip"}</h3>
                <span className="rounded-md bg-canvas px-2 py-0.5 text-[11px] font-bold text-muted">Move sliders</span>
              </div>

              {[
                { label: "Aarav paid Hotel", val: hotelInr, set: setHotelInr, min: 400, max: 12000 },
                { label: "Rohan paid Dinner", val: dinnerInr, set: setDinnerInr, min: 200, max: 8000 },
                { label: "Ananya paid Cabs", val: cabInr, set: setCabInr, min: 100, max: 5000 },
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

              <div className="rounded-xl border border-saffron-400/50 bg-saffron-100/35 p-3 dark:bg-canvas">
                <div className="flex items-center justify-between text-xs font-bold text-ink">
                  <span>{settledSuccess ? "Paid via UPI!" : "Slide right to mark settled →"}</span>
                  <span className="num">{swipePct}%</span>
                </div>
                <div className="mt-2 flex items-center gap-2.5">
                  <input
                    type="range"
                    aria-label="Slide to simulate payment"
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

            <div className="flex flex-col justify-between rounded-xl border border-line bg-canvas p-4 sm:p-5 lg:col-span-7">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                  <div>
                    <p className="text-xs font-extrabold text-ink">
                      {simplifiedMode
                        ? `${splitAnalysis.simplified.length} simple transfers (saves extra steps)`
                        : `${splitAnalysis.pairwise.length} separate person-to-person dues`}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSimplifiedMode((s) => !s)}
                    className="min-h-[40px] rounded-full border border-line bg-surface px-3.5 text-xs font-bold text-ink transition hover:border-ink/50"
                  >
                    {simplifiedMode ? "Compare Without Simplify" : "Simplify Transfers"}
                  </button>
                </div>

                <div className="mt-3.5 space-y-2.5">
                  {activeTransfers.length === 0 ? (
                    <p className="py-8 text-center text-sm font-semibold text-owed-700">Everyone is settled!</p>
                  ) : (
                    activeTransfers.map((tr, idx) => (
                      <div
                        key={`${tr.from}-${tr.to}-${idx}`}
                        className={cn(
                          "flex items-center justify-between rounded-xl border bg-surface px-4 py-3 transition-all",
                          settledSuccess ? "border-owed-300/60" : "border-line shadow-card",
                        )}
                      >
                        <div className="flex items-center gap-2 text-sm font-bold text-ink">
                          <span className="inline-flex size-7 items-center justify-center rounded-full bg-canvas text-xs font-extrabold">
                            {tr.from[0]}
                          </span>
                          <span>
                            {tr.from} <span className="text-xs font-normal text-muted">pays</span> {tr.to}
                          </span>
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

              <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs text-muted">
                <span>Trip Total: {formatMoney((hotelInr + dinnerInr + cabInr) * 100, "INR", i18n.language)}</span>
                <span className="font-semibold text-ink">100% accurate to ₹1</span>
              </div>
            </div>
          </div>
        )}

        {!simulating && tab === "fx" && (
          <div className="grid gap-5 lg:grid-cols-12">
            <div className="space-y-3.5 lg:col-span-6">
              <h3 className="text-sm font-extrabold text-ink">
                {isHi ? "विदेशी बिल को रुपये (INR) में बदलें" : "Pick currency & set your own agreed rate"}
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
                  <span className="text-xs font-bold text-muted">Amount ({owedCurrency})</span>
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
                  <span className="text-xs font-bold text-muted">Rate (1 {owedCurrency} in ₹)</span>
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
                <p className="text-xs font-bold tracking-wide text-saffron-700 uppercase">Travel Currency to INR</p>
                <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <p className="text-xs text-muted">Original Bill</p>
                    <p className="num text-2xl font-extrabold text-ink">{formatMoney(fxCalc.owedMinor, owedCurrency, i18n.language)}</p>
                  </div>
                  <ArrowsLeftRightIcon size={20} weight="bold" className="text-saffron-400" />
                  <div className="sm:text-right">
                    <p className="text-xs text-muted">Pay via UPI (INR)</p>
                    <p className="num text-2xl font-extrabold text-owed-700">{formatMoney(fxCalc.inrMinor, "INR", i18n.language)}</p>
                  </div>
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-line bg-surface p-3 text-xs text-muted">
                Recorded transparently at <strong className="text-ink">1 {owedCurrency} = ₹{fxCalc.effectiveRate}</strong>.
              </div>
            </div>
          </div>
        )}

        {!simulating && tab === "sms" && (
          <div className="grid gap-5 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-6">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-ink">
                  {isHi ? "बैंक या UPI SMS पेस्ट करें" : "Paste Bank / UPI Alert Messages"}
                </h3>
                <button
                  type="button"
                  onClick={() => setSmsText(SAMPLE_SMS)}
                  className="min-h-[38px] rounded-full border border-line bg-canvas px-3 text-[11px] font-bold text-ink"
                >
                  Load Samples
                </button>
              </div>
              <textarea
                aria-label="Payment SMS messages"
                rows={4}
                value={smsText}
                onChange={(e) => setSmsText(e.target.value)}
                className="w-full rounded-xl border border-line bg-canvas p-3 text-xs leading-relaxed text-ink focus:border-ink focus:outline-none"
              />
              <p className="text-[11px] text-muted">No bank passwords needed. Reads amounts, stores &amp; categories cleanly.</p>
            </div>

            <div className="rounded-xl border border-line bg-canvas p-4 lg:col-span-6">
              <div className="flex items-center justify-between border-b border-line pb-2.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink">
                  <LightningIcon size={15} weight="fill" className="text-saffron-400" />
                  Ready to Split ({parsedAlerts.length})
                </span>
                <span className="text-[11px] font-semibold text-owed-700">Auto-sorted</span>
              </div>

              <div className="mt-3 max-h-48 space-y-2 overflow-y-auto pr-1">
                {parsedAlerts.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted">Paste any debit alert above (e.g. “Paid Rs. 320 to Chai Point”).</p>
                ) : (
                  parsedAlerts.map((item) => (
                    <div key={item.id} className="flex items-center justify-between rounded-xl border border-line bg-surface px-3.5 py-2.5">
                      <div className="min-w-0 pr-3">
                        <p className="truncate text-sm font-bold text-ink">{item.merchant}</p>
                        <p className="mt-0.5 text-[11px] capitalize text-muted">{item.category}</p>
                      </div>
                      <span className="num shrink-0 text-sm font-extrabold text-ink">
                        {formatMoney(item.amountMinor, item.currency, i18n.language)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </RevealOnScroll>
    </section>
  );
}

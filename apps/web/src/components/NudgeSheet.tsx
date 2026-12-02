import { useCreatePayLink, useLogNudge } from "@hisab/api-client";
import {
  buildWhatsAppUrl,
  formatMoney,
  renderNudgeMessage,
  type NudgeLang,
  type NudgeScenario,
  type NudgeTone,
} from "@hisab/core";
import {
  ArrowsClockwiseIcon,
  BellIcon,
  CheckIcon,
  CopyIcon,
  LinkSimpleIcon,
  WhatsappLogoIcon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Sheet } from "./feedback";
import { Segmented } from "./controls";
import { PrimaryButton } from "./Screen";

const SCENARIOS: NudgeScenario[] = ["friendly_ask", "gentle_second", "final_headsup", "thank_you"];
const TONES: NudgeTone[] = ["friendly", "funny", "formal"];
const LANGS: NudgeLang[] = ["en", "hi", "hinglish"];

export function NudgeSheet({
  open,
  onClose,
  friendKey,
  friendName,
  currency,
  amountMinor,
  context,
  lastNudgeAt,
}: {
  open: boolean;
  onClose: () => void;
  friendKey: string;
  friendName: string;
  currency: string;
  amountMinor: number;
  context?: string;
  lastNudgeAt: number | null;
}) {
  const { t, i18n } = useTranslation();
  const logNudge = useLogNudge();
  const createPayLink = useCreatePayLink();

  const [scenario, setScenario] = useState<NudgeScenario>(() => (lastNudgeAt ? "gentle_second" : "friendly_ask"));
  const [tone, setTone] = useState<NudgeTone>("friendly");
  const [nudgeLang, setNudgeLang] = useState<NudgeLang>(() => (i18n.language === "hi" ? "hi" : "en"));
  const [seed, setSeed] = useState(0);
  const [payLinkUrl, setPayLinkUrl] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);

  const amountText = formatMoney(Math.abs(amountMinor), currency, nudgeLang === "hi" ? "hi" : "en");
  const nudgedWithin24h = Boolean(lastNudgeAt && Date.now() - lastNudgeAt < 24 * 60 * 60 * 1000);

  // Automatically prepare a Pay Link when opening for ask/reminder so recipients can settle with 1 tap
  useEffect(() => {
    if (!open || payLinkUrl || amountMinor <= 0 || scenario === "thank_you") return;
    if (createPayLink.isPending) return;
    createPayLink.mutate(
      { friendKey, currency, amount: amountMinor },
      {
        onSuccess: (res) => {
          const origin = typeof window !== "undefined" ? window.location.origin : "";
          setPayLinkUrl(`${origin}${res.url}`);
        },
      },
    );
  }, [open, friendKey, currency, amountMinor, scenario]);

  useEffect(() => {
    if (!open) return;
    setMessage(
      renderNudgeMessage({
        scenario,
        tone,
        lang: nudgeLang,
        friendName,
        amountText,
        context,
        payLink: scenario === "thank_you" ? null : payLinkUrl,
        seed,
      }),
    );
  }, [open, scenario, tone, nudgeLang, friendName, amountText, context, payLinkUrl, seed]);

  const recordNudge = (channel: "whatsapp" | "copy" | "remind_later") => {
    logNudge.mutate({
      friendKey,
      scenario,
      tone,
      lang: nudgeLang,
      channel,
      currency,
      amount: Math.abs(amountMinor) > 0 ? Math.abs(amountMinor) : undefined,
      remindLaterHours: channel === "remind_later" ? 24 : undefined,
    });
  };

  const handleCopy = async () => {
    await navigator.clipboard?.writeText(message).catch(() => {});
    recordNudge("copy");
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleWhatsApp = () => {
    recordNudge("whatsapp");
    window.open(buildWhatsAppUrl(message), "_blank", "noopener,noreferrer");
    onClose();
  };

  const handleRemindLater = () => {
    recordNudge("remind_later");
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("nudge.title")}>
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-extrabold tracking-tight text-ink">{t("nudge.title")}</h2>
          <p className="text-xs text-muted">{t("nudge.subtitle")}</p>
        </div>

        {nudgedWithin24h && (
          <div className="flex items-start justify-between gap-3 rounded-md border border-saffron-400/50 bg-saffron-100/70 p-3 text-xs font-semibold text-saffron-700">
            <p className="flex-1">{t("nudge.softGuard24h", { name: friendName })}</p>
            <button
              type="button"
              onClick={handleRemindLater}
              className="inline-flex shrink-0 items-center gap-1 rounded bg-ink px-2.5 py-1.5 text-[11px] font-bold text-canvas"
            >
              <BellIcon size={12} weight="bold" />
              {t("nudge.remindLater")}
            </button>
          </div>
        )}

        <div>
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">{t("nudge.scenario")}</p>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {SCENARIOS.map((sc) => (
              <button
                key={sc}
                type="button"
                onClick={() => setScenario(sc)}
                className={
                  scenario === sc
                    ? "rounded-md bg-ink px-2.5 py-2 text-xs font-bold text-canvas"
                    : "rounded-md border border-line bg-canvas px-2.5 py-2 text-xs font-semibold text-muted hover:text-ink"
                }
              >
                {t(`nudge.scenarios.${sc}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">{t("nudge.tone")}</p>
            <Segmented
              label={t("nudge.tone")}
              value={tone}
              onChange={setTone}
              options={TONES.map((tn) => ({ value: tn, label: t(`nudge.tones.${tn}`) }))}
            />
          </div>
          <div>
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">{t("nudge.language")}</p>
            <Segmented
              label={t("nudge.language")}
              value={nudgeLang}
              onChange={setNudgeLang}
              options={LANGS.map((lg) => ({ value: lg, label: t(`nudge.langs.${lg}`) }))}
            />
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">
              {payLinkUrl && (
                <>
                  <LinkSimpleIcon size={12} weight="bold" className="text-owed-700" />
                  {t("friends.payLinkReady")}
                </>
              )}
            </span>
            <button
              type="button"
              onClick={() => setSeed((s) => s + 1)}
              className="inline-flex items-center gap-1 text-xs font-bold text-ink hover:underline"
            >
              <ArrowsClockwiseIcon size={13} weight="bold" />
              {t("nudge.rotate")}
            </button>
          </div>
          <textarea
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            className="w-full rounded-md border border-line bg-canvas p-3 text-sm leading-relaxed text-ink focus:border-ink focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md border border-line bg-canvas px-4 text-sm font-bold text-ink transition hover:border-ink"
          >
            {copied ? <CheckIcon size={18} weight="bold" className="text-owed-700" /> : <CopyIcon size={18} weight="bold" />}
            {copied ? t("nudge.copied") : t("nudge.copy")}
          </button>
          <PrimaryButton onClick={handleWhatsApp}>
            <WhatsappLogoIcon size={18} weight="bold" />
            {t("nudge.whatsapp")}
          </PrimaryButton>
        </div>
      </div>
    </Sheet>
  );
}

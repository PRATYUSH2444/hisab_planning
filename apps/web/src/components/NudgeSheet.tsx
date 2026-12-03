import { useCreatePayLink, useLogNudge, usePeopleNudge } from "@hisab/api-client";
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
  ChatTextIcon,
  CheckIcon,
  CopyIcon,
  LinkSimpleIcon,
  WhatsappLogoIcon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, MetaChip, Segmented } from "./controls";
import { ErrorNote, Sheet, showSnackbar } from "./feedback";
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
  nudgeCount7d = 0,
  nudgeCap7d = 3,
  autoRemindEveryDays = null,
  friendPhone = null,
}: {
  open: boolean;
  onClose: () => void;
  friendKey: string;
  friendName: string;
  currency: string;
  amountMinor: number;
  context?: string;
  lastNudgeAt: number | null;
  nudgeCount7d?: number;
  nudgeCap7d?: number;
  autoRemindEveryDays?: number | null;
  friendPhone?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const logNudge = useLogNudge();
  const peopleNudge = usePeopleNudge(friendKey);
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
  const remaining7d = Math.max(0, nudgeCap7d - nudgeCount7d);
  const capReached = remaining7d === 0;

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

  const sendTrackedNudge = (channel: "whatsapp" | "sms" | "copy", onDone?: () => void) => {
    if (capReached || peopleNudge.isPending) return;
    peopleNudge.mutate(
      {
        tone,
        scenario,
        lang: nudgeLang,
        channel,
        currency,
        amountMinor: Math.abs(amountMinor) > 0 ? Math.abs(amountMinor) : undefined,
      },
      {
        onSuccess: (res) => {
          onDone?.();
          if (channel === "whatsapp") {
            const url = res.whatsappUrl ?? buildWhatsAppUrl(message);
            window.open(url, "_blank", "noopener,noreferrer");
            onClose();
          } else if (channel === "sms") {
            const digits = (friendPhone ?? "").replace(/\D/g, "");
            const url = res.smsUrl ?? (digits ? `sms:${digits}?body=${encodeURIComponent(message)}` : `sms:?body=${encodeURIComponent(message)}`);
            window.open(url, "_self");
            onClose();
          } else {
            showSnackbar({ message: t("nudge.copied") });
          }
        },
      },
    );
  };

  const handleCopy = async () => {
    await navigator.clipboard?.writeText(message).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
    sendTrackedNudge("copy");
  };

  const handleWhatsApp = () => sendTrackedNudge("whatsapp");
  const handleSms = () => sendTrackedNudge("sms");

  const handleScheduleEvery3Days = () => {
    peopleNudge.mutate(
      { tone, lang: nudgeLang, channel: "schedule", autoEveryDays: 3 },
      {
        onSuccess: () => {
          showSnackbar({ message: t("friendsDetail.nudgeScheduledToast") });
        },
      },
    );
  };

  const handleRemindLater = () => {
    logNudge.mutate({
      friendKey,
      scenario,
      tone,
      lang: nudgeLang,
      channel: "remind_later",
      currency,
      amount: Math.abs(amountMinor) > 0 ? Math.abs(amountMinor) : undefined,
      remindLaterHours: 24,
    });
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("nudge.title")}>
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-ink">{t("nudge.title")}</h2>
            <p className="text-xs text-muted">{t("nudge.subtitle")}</p>
          </div>
          <MetaChip tone={capReached ? "coral" : "amber"}>
            {capReached
              ? t("friendsDetail.nudgeCapReached")
              : t("friendsDetail.nudgeCapLeft", { remaining: remaining7d, cap: nudgeCap7d })}
          </MetaChip>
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

        <ErrorNote error={peopleNudge.error ?? logNudge.error} />

        <div className="flex items-center justify-between gap-2 rounded-[14px] border border-line bg-canvas px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-ink">
            <BellIcon size={18} weight="regular" className="text-saffron-400" />
            <span>{t("friendsDetail.nudgeAutoLabel")}</span>
          </div>
          <Button
            variant="secondary"
            disabled={peopleNudge.isPending || Boolean(autoRemindEveryDays)}
            onClick={handleScheduleEvery3Days}
            className="min-h-10 px-3 text-xs"
          >
            {autoRemindEveryDays ? t("friendsDetail.nudgeAutoActive") : t("friendsDetail.nudgeAutoEnable")}
          </Button>
        </div>

        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              disabled={capReached || peopleNudge.isPending}
              onClick={handleCopy}
              icon={copied ? <CheckIcon size={20} weight="regular" /> : <CopyIcon size={20} weight="regular" />}
            >
              {copied ? t("nudge.copied") : t("nudge.copy")}
            </Button>
            <Button
              variant="secondary"
              disabled={capReached || peopleNudge.isPending}
              onClick={handleSms}
              icon={<ChatTextIcon size={20} weight="regular" />}
            >
              {t("friendsDetail.nudgeSms")}
            </Button>
          </div>
          <PrimaryButton disabled={capReached || peopleNudge.isPending} onClick={handleWhatsApp}>
            <WhatsappLogoIcon size={20} weight="regular" />
            <span>{t("nudge.whatsapp")}</span>
          </PrimaryButton>
        </div>
      </div>
    </Sheet>
  );
}

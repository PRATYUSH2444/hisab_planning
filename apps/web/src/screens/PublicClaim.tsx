import { ApiError, usePublicLink, useSubmitPublicDishClaim } from "@hisab/api-client";
import type { PublicClaimDetail } from "@hisab/contracts";
import { formatMoney } from "@hisab/core";
import { CheckCircleIcon, CheckIcon, LockIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import { LanguageToggle } from "../components/LanguageToggle";
import { LogoMark } from "../components/Logo";
import { ThemeToggle } from "../components/ThemeToggle";
import { Card, PrimaryButton } from "../components/Screen";
import { inputClass } from "../components/controls";
import { ErrorNote } from "../components/feedback";
import { cn } from "../lib/format";

export default function PublicClaim() {
  const { token } = useParams();
  const { t, i18n } = useTranslation();
  const linkQuery = usePublicLink(token);
  const submit = useSubmitPublicDishClaim(token ?? "");

  const [selectedMemberId, setSelectedMemberId] = useState<string>("");
  const [customName, setCustomName] = useState<string>("");
  const [pickedItems, setPickedItems] = useState<Set<string>>(new Set());
  const [savedMsg, setSavedMsg] = useState(false);

  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  const data = linkQuery.data as PublicClaimDetail | undefined;

  const claimantKey = selectedMemberId || (customName.trim() ? `guest:${customName.trim().toLowerCase()}` : "");
  const claimantName =
    (data?.members.find((m) => m.id === selectedMemberId)?.name ?? customName.trim()) || "";

  useEffect(() => {
    if (!data || !claimantKey) return;
    const prev = data.selections.find((s) => s.claimantKey === claimantKey);
    if (prev) setPickedItems(new Set(prev.itemIds));
  }, [claimantKey, data?.sessionId]);

  const toggleItem = (id: string) => {
    setSavedMsg(false);
    setPickedItems((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="min-h-dvh bg-canvas px-4 py-6">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <LogoMark size={28} />
            <span className="font-extrabold tracking-tight text-ink">Hisab</span>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <LanguageToggle />
          </div>
        </header>

        {linkQuery.isPending && (
          <Card className="p-8 text-center">
            <p className="text-base font-extrabold text-ink">{t("publicPay.waking")}</p>
            <p className="mt-1 text-xs text-muted">{t("publicPay.wakingHint")}</p>
          </Card>
        )}

        {linkQuery.isError && (
          <Card className="p-8 text-center space-y-2">
            <WarningCircleIcon size={36} weight="duotone" className="mx-auto text-owe-600" />
            <p className="text-base font-extrabold text-ink">
              {linkQuery.error instanceof ApiError && linkQuery.error.status === 404
                ? t("publicPay.notFoundTitle")
                : t("publicPay.waking")}
            </p>
            <PrimaryButton onClick={() => void linkQuery.refetch()}>{t("common.retry")}</PrimaryButton>
          </Card>
        )}

        {data && data.kind === "claim" && data.status !== "active" && (
          <Card className="p-8 text-center">
            <p className="text-base font-extrabold text-ink">
              {data.status === "revoked" ? t("publicPay.revokedTitle") : t("publicPay.expiredTitle")}
            </p>
          </Card>
        )}

        {data && data.kind === "claim" && data.status === "active" && (
          <Card className="p-5 space-y-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-muted">
                {data.tripName} · {data.date}
              </p>
              <h1 className="mt-1 text-xl font-extrabold text-ink">{data.merchant}</h1>
              <p className="text-xs text-muted">{t("finalSpec.claim.claimSessionHint")}</p>
            </div>

            {data.locked && (
              <div className="flex items-center gap-2 rounded-md border border-owed-300/40 bg-owed-50 px-3 py-2 text-xs font-bold text-owed-700">
                <LockIcon size={15} />
                {t("finalSpec.claim.lockedBanner")}
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-muted">{t("finalSpec.claim.whoAreYou")}</p>
              <div className="flex flex-wrap gap-1.5">
                {data.members.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    disabled={data.locked}
                    onClick={() => {
                      setSelectedMemberId(m.id);
                      setCustomName("");
                    }}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-xs font-bold",
                      selectedMemberId === m.id ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-ink",
                    )}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
              <input
                disabled={data.locked}
                value={customName}
                onChange={(e) => {
                  setCustomName(e.target.value);
                  if (e.target.value) setSelectedMemberId("");
                }}
                placeholder={t("finalSpec.claim.yourNamePlaceholder")}
                className={inputClass}
              />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-muted">{t("finalSpec.claim.tapDishes")}</p>
              <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-canvas">
                {data.items.map((item, idx) => {
                  const id = item.id ?? `item_${idx}`;
                  const mine = pickedItems.has(id);
                  const whoClaimed = data.selections.filter((s) => s.itemIds.includes(id)).map((s) => s.claimantName);
                  return (
                    <button
                      key={id}
                      type="button"
                      disabled={data.locked || !claimantKey}
                      onClick={() => toggleItem(id)}
                      className={cn(
                        "flex w-full items-center gap-3 px-3.5 py-3 text-left transition",
                        mine ? "bg-saffron-100/60" : "hover:bg-surface",
                      )}
                    >
                      <span
                        className={cn(
                          "inline-flex size-5 shrink-0 items-center justify-center rounded border",
                          mine ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-transparent",
                        )}
                      >
                        <CheckIcon size={12} weight="bold" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold text-ink">{item.name}</span>
                        {whoClaimed.length > 0 && (
                          <span className="block truncate text-[11px] text-muted">{whoClaimed.join(", ")}</span>
                        )}
                      </span>
                      <span className="num text-sm font-extrabold text-ink">
                        {formatMoney(item.priceMinor, data.currency, i18n.language)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {savedMsg && (
              <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-owed-700">
                <CheckCircleIcon size={16} weight="bold" />
                {t("finalSpec.claim.savedToast")}
              </div>
            )}

            <ErrorNote error={submit.error} />

            {!data.locked && (
              <PrimaryButton
                disabled={!claimantKey || !claimantName || submit.isPending}
                onClick={() =>
                  submit.mutate(
                    { claimantKey, claimantName, itemIds: [...pickedItems] },
                    { onSuccess: () => setSavedMsg(true) },
                  )
                }
              >
                {t("finalSpec.claim.saveClaims")}
              </PrimaryButton>
            )}
          </Card>
        )}

        <p className="text-center text-[11px] font-semibold text-muted">{t("publicPay.poweredBy")}</p>
      </div>
    </div>
  );
}

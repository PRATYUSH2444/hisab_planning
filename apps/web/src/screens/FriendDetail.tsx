import {
  ApiError,
  useChillarMaaf,
  useConfirmPayClaim,
  useCreatePayLink,
  useFriendDetail,
  useRejectPayClaim,
  useSettleAllFriend,
  useUser,
} from "@hisab/api-client";
import { formatMoney, minorDigits, suggestBaariPayer } from "@hisab/core";
import {
  ArrowsLeftRightIcon,
  BellRingingIcon,
  CaretRightIcon,
  CheckIcon,
  CoffeeIcon,
  CopyIcon,
  HandCoinsIcon,
  LinkSimpleIcon,
  ShareNetworkIcon,
  SparkleIcon,
  UsersThreeIcon,
  XIcon,
} from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { Avatar } from "../components/Avatar";
import { ChaiTabSheet } from "../components/ChaiTabSheet";
import { NudgeSheet } from "../components/NudgeSheet";
import { ConfirmSheet, ErrorNote, LoadError, Loading } from "../components/feedback";
import { Card, Screen, SectionTitle } from "../components/Screen";
import { buildWhatsAppShareUrl, cn, firstName, relativeTime } from "../lib/format";

export function FriendDetail() {
  const { key } = useParams();
  const decodedKey = key ? decodeURIComponent(key) : undefined;
  const { t, i18n } = useTranslation();
  const me = useUser();
  const friendQuery = useFriendDetail(decodedKey);
  const createPayLink = useCreatePayLink();
  const confirmClaim = useConfirmPayClaim();
  const rejectClaim = useRejectPayClaim();
  const chillarMaaf = useChillarMaaf();
  const settleAll = useSettleAllFriend();

  const [generatedLink, setGeneratedLink] = useState<{ url: string; currency: string; amount: number } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [nudgeOpen, setNudgeOpen] = useState(false);
  const [chaiOpen, setChaiOpen] = useState(false);
  const [settleAllConfirm, setSettleAllConfirm] = useState(false);
  const [chillarMsg, setChillarMsg] = useState<string | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState<string | null>(null);

  if (friendQuery.isPending) return <Screen back="/friends"><Loading /></Screen>;
  if (friendQuery.isError) {
    if (friendQuery.error instanceof ApiError && friendQuery.error.status === 404) {
      return <Screen back="/friends"><p className="px-6 py-16 text-center text-muted">{t("friends.empty")}</p></Screen>;
    }
    return <Screen back="/friends"><LoadError error={friendQuery.error} onRetry={() => void friendQuery.refetch()} /></Screen>;
  }

  const friend = friendQuery.data;
  const netEntries = Object.entries(friend.nets);
  const activeEntry =
    (selectedCurrency ? netEntries.find(([c]) => c === selectedCurrency) : undefined) ??
    netEntries.find(([c]) => c === me.currency) ??
    netEntries[0] ??
    ([me.currency, 0] as const);
  const activeCur = activeEntry[0];
  const activeVal = activeEntry[1];
  const primaryOwed = activeVal > 0 ? activeEntry : netEntries.find(([, v]) => v > 0) ?? ([me.currency, 0] as const);
  const positiveCurrency = primaryOwed[0];
  const positiveAmount = primaryOwed[1];
  const hasPositiveOwed = netEntries.some(([, v]) => v > 0);
  const firstNegativeGroup = friend.groups.find((g) => g.currency === activeCur && g.netMinor < 0) ?? friend.groups.find((g) => g.netMinor < 0);
  const firstPositiveGroup = friend.groups.find((g) => g.currency === activeCur && g.netMinor > 0) ?? friend.groups.find((g) => g.netMinor > 0);

  const handleGeneratePayLink = () => {
    const cur = positiveAmount > 0 ? positiveCurrency : activeCur;
    const amt = positiveAmount > 0 ? positiveAmount : undefined;
    createPayLink.mutate(
      { friendKey: friend.friendKey, currency: cur, amount: amt },
      {
        onSuccess: (res) => {
          const full = `${window.location.origin}${res.url}`;
          setGeneratedLink({ url: full, currency: cur, amount: amt ?? 0 });
        },
      },
    );
  };

  const handleCopyPayLink = async () => {
    if (!generatedLink) return;
    await navigator.clipboard?.writeText(generatedLink.url).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const newLoanSearch = new URLSearchParams({
    name: friend.name,
    ...(friend.email ? { email: friend.email } : {}),
    ...(friend.userId ? { userId: friend.userId } : {}),
  }).toString();

  return (
    <Screen back="/friends">
      {/* Header Summary */}
      <Card className="p-4">
        <div className="flex items-center gap-3.5">
          <Avatar id={friend.userId || friend.friendKey} name={friend.name} avatar={friend.avatar} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-extrabold tracking-tight text-ink">{friend.name}</h1>
            {friend.email && <p className="truncate text-xs text-muted">{friend.email}</p>}
            {friend.lastNudgeAt && (
              <p className="mt-0.5 text-[11px] font-semibold text-muted">
                {t("friends.lastNudged", { when: relativeTime(friend.lastNudgeAt, i18n.language) })}
              </p>
            )}
          </div>
        </div>

        <div className="mt-4 rounded-md border border-line bg-canvas p-3">
          {netEntries.length === 0 ? (
            <p className="text-sm font-bold text-muted">{t("friends.settled")}</p>
          ) : (
            <div className="flex flex-wrap gap-4">
              {netEntries.map(([cur, val]) => (
                <div key={cur}>
                  <span className={cn("block text-[11px] font-bold uppercase", val > 0 ? "text-owed-700" : "text-owe-600")}>
                    {val > 0 ? t("friends.owesYou") : t("friends.youOwe")}
                  </span>
                  <span className={cn("num text-2xl font-extrabold", val > 0 ? "text-owed-700" : "text-owe-600")}>
                    {formatMoney(Math.abs(val), cur, i18n.language)}
                  </span>
                </div>
              ))}
            </div>
          )}
          {(() => {
            const netMain = friend.nets[me.currency] ?? netEntries[0]?.[1] ?? 0;
            const baari = suggestBaariPayer({
              memberIds: [me.id, friend.friendKey],
              netByMember: { [me.id]: netMain, [friend.friendKey]: -netMain },
            });
            if (!baari) return null;
            const baariName = baari.memberId === me.id ? t("common.you") : firstName(friend.name);
            return (
              <p className="mt-2 flex items-center gap-1 text-[11px] font-semibold text-muted">
                <SparkleIcon size={12} weight="fill" className="text-saffron-400" />
                {t("finalSpec.friendsExtra.baariHint", { name: baariName })}
              </p>
            );
          })()}
        </div>

        {netEntries.length > 1 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {netEntries.map(([cur]) => (
              <button
                key={cur}
                type="button"
                onClick={() => setSelectedCurrency(cur)}
                className={cn(
                  "rounded-md border px-2.5 py-1 text-xs font-bold",
                  activeCur === cur ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-muted hover:text-ink",
                )}
              >
                {cur}
              </button>
            ))}
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          {hasPositiveOwed && (
            <>
              <button
                type="button"
                disabled={createPayLink.isPending}
                onClick={handleGeneratePayLink}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-ink px-3 py-2.5 text-xs font-bold text-canvas transition hover:opacity-90"
              >
                <LinkSimpleIcon size={15} weight="bold" />
                {t("friends.payLink")}
              </button>
              <button
                type="button"
                onClick={() => setNudgeOpen(true)}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-saffron-400 bg-saffron-100 px-3 py-2.5 text-xs font-bold text-saffron-700 transition hover:opacity-90"
              >
                <BellRingingIcon size={15} weight="bold" />
                {t("friends.nudge")}
              </button>
            </>
          )}
          {netEntries.some(([, v]) => v !== 0) && (
            <button
              type="button"
              disabled={settleAll.isPending}
              onClick={() => setSettleAllConfirm(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-ink bg-ink px-3 py-2.5 text-xs font-bold text-canvas hover:opacity-90"
            >
              <ArrowsLeftRightIcon size={15} weight="bold" />
              {t("finalSpec.friendsExtra.settleAll")}
            </button>
          )}
          {(() => {
            const small = activeVal !== 0 && Math.abs(activeVal) <= 100 * 10 ** minorDigits(activeCur)
              ? activeEntry
              : netEntries.find(([c, v]) => v !== 0 && Math.abs(v) <= 100 * 10 ** minorDigits(c));
            if (!small) return null;
            return (
              <button
                type="button"
                disabled={chillarMaaf.isPending}
                onClick={() =>
                  chillarMaaf.mutate(
                    { friendKey: friend.friendKey, currency: small[0] },
                    {
                      onSuccess: (res) =>
                        setChillarMsg(
                          res.requiresOtherConfirmation
                            ? t("finalSpec.friendsExtra.chillarMaafSent")
                            : t("finalSpec.friendsExtra.chillarMaafApplied"),
                        ),
                    },
                  )
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-saffron-400/60 bg-saffron-100/70 px-3 py-2.5 text-xs font-bold text-saffron-700"
              >
                {t("finalSpec.friendsExtra.chillarMaaf")}
              </button>
            );
          })()}
          {firstNegativeGroup && (
            <Link
              to={`/trips/${firstNegativeGroup.tripId}/settle?from=${firstNegativeGroup.myMemberId}&to=${firstNegativeGroup.friendMemberId}&amount=${Math.abs(firstNegativeGroup.netMinor)}&currency=${firstNegativeGroup.currency}`}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-ink px-3 py-2.5 text-xs font-bold text-canvas"
            >
              {t("trips.settleUp")}
            </Link>
          )}
          {firstPositiveGroup && !firstNegativeGroup && (
            <Link
              to={`/trips/${firstPositiveGroup.tripId}/settle?from=${firstPositiveGroup.friendMemberId}&to=${firstPositiveGroup.myMemberId}&amount=${Math.abs(firstPositiveGroup.netMinor)}&currency=${firstPositiveGroup.currency}`}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2.5 text-xs font-bold text-ink"
            >
              {t("trips.settleUp")}
            </Link>
          )}
          <Link
            to={`/loans/new?${newLoanSearch}`}
            className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2.5 text-xs font-bold text-ink hover:border-ink/40"
          >
            <HandCoinsIcon size={15} weight="bold" />
            {t("friends.newUdhaar")}
          </Link>
          <button
            type="button"
            onClick={() => setChaiOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2.5 text-xs font-bold text-ink hover:border-ink/40"
          >
            <CoffeeIcon size={15} weight="bold" />
            {t("chai.title")}
          </button>
        </div>
        {chillarMsg && (
          <p className="mt-2 text-xs font-bold text-owed-700">{chillarMsg}</p>
        )}
        <div className="mt-2 empty:hidden">
          <ErrorNote error={chillarMaaf.error ?? settleAll.error ?? createPayLink.error} />
        </div>
      </Card>

      {(() => {
        const settleEntry = activeVal !== 0 ? activeEntry : netEntries.find(([c]) => c === me.currency) ?? netEntries[0];
        if (!settleEntry) return null;
        return (
          <ConfirmSheet
            open={settleAllConfirm}
            onClose={() => setSettleAllConfirm(false)}
            title={t("finalSpec.friendsExtra.settleAllConfirm", {
              name: friend.name,
              amount: formatMoney(Math.abs(settleEntry[1]), settleEntry[0], i18n.language),
            })}
            onConfirm={() => {
              settleAll.mutate(
                { friendKey: friend.friendKey, currency: settleEntry[0] },
                { onSuccess: () => setSettleAllConfirm(false) },
              );
            }}
          />
        );
      })()}

      {/* Generated Pay Link Card */}
      {generatedLink && (
        <Card className="mt-4 space-y-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-extrabold text-ink">{t("friends.payLinkReady")}</p>
              <p className="text-xs text-muted">{t("friends.payLinkHint")}</p>
            </div>
            <button type="button" onClick={() => setGeneratedLink(null)} className="text-muted hover:text-ink">
              <XIcon size={16} />
            </button>
          </div>
          <div className="flex items-center gap-3 rounded-md border border-line bg-canvas p-3">
            <div className="rounded bg-white p-1.5">
              <QRCodeSVG value={generatedLink.url} size={72} />
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="truncate font-mono text-xs text-ink">{generatedLink.url}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCopyPayLink}
                  className="inline-flex items-center gap-1 rounded bg-ink px-2.5 py-1.5 text-xs font-bold text-canvas"
                >
                  {copiedLink ? <CheckIcon size={13} weight="bold" /> : <CopyIcon size={13} weight="bold" />}
                  {copiedLink ? t("friends.copiedPayLink") : t("friends.copyPayLink")}
                </button>
                <a
                  href={buildWhatsAppShareUrl(
                    `${t("friends.payLink")} · ${friend.name}: ${generatedLink.url}`,
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded bg-[#25D366] px-2.5 py-1.5 text-xs font-bold text-zinc-950"
                >
                  {t("finalSpec.chrome.whatsappShare")}
                </a>
                {"share" in navigator && (
                  <button
                    type="button"
                    onClick={() => void navigator.share({ url: generatedLink.url, title: t("friends.payLink") }).catch(() => {})}
                    className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2.5 py-1.5 text-xs font-bold text-ink"
                  >
                    <ShareNetworkIcon size={13} weight="bold" />
                    {t("trips.share")}
                  </button>
                )}
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* Pending Pay Claims awaiting payee confirmation */}
      {friend.pendingClaims.length > 0 && (
        <section>
          <SectionTitle>{t("friends.pendingClaims")}</SectionTitle>
          <Card className="divide-y divide-line overflow-hidden">
            {friend.pendingClaims.map((claim) => (
              <div key={claim.id} className="space-y-2.5 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-extrabold text-ink">
                      {t("friends.claimedPaid", {
                        name: claim.fromName,
                        amount: formatMoney(claim.amount, claim.currency, i18n.language),
                      })}
                    </p>
                    <p className="text-xs text-muted">
                      {t(`settle.methods.${claim.method}`)}
                      {claim.reference ? ` · ${claim.reference}` : ""}
                      {claim.note ? ` · ${claim.note}` : ""}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={rejectClaim.isPending}
                    onClick={() => rejectClaim.mutate(claim.id)}
                    className="rounded-md border border-line bg-canvas px-3 py-2 text-xs font-bold text-owe-600 hover:bg-owe-50"
                  >
                    {t("friends.notReceived")}
                  </button>
                  <button
                    type="button"
                    disabled={confirmClaim.isPending}
                    onClick={() => confirmClaim.mutate(claim.id)}
                    className="inline-flex items-center justify-center gap-1 rounded-md bg-ink px-3 py-2 text-xs font-bold text-canvas"
                  >
                    <CheckIcon size={14} weight="bold" />
                    {t("friends.confirmReceived")}
                  </button>
                </div>
              </div>
            ))}
          </Card>
        </section>
      )}

      {/* Breakdown by Groups & Udhaar Loans */}
      <section>
        <SectionTitle>{t("friends.breakdown")}</SectionTitle>
        {friend.groups.length === 0 && friend.loans.length === 0 ? (
          <Card className="p-4 text-center text-sm text-muted">{t("friends.settled")}</Card>
        ) : (
          <Card className="divide-y divide-line overflow-hidden">
            {friend.groups.map((g) => (
              <Link
                key={`${g.tripId}-${g.currency}`}
                to={`/trips/${g.tripId}`}
                className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-canvas/70"
              >
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
                  <UsersThreeIcon size={18} weight="duotone" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-ink">{g.tripName}</p>
                  <p className="text-xs text-muted">{t("friends.groupLabel")}</p>
                </div>
                <span className={cn("num text-sm font-extrabold", g.netMinor > 0 ? "text-owed-700" : "text-owe-600")}>
                  {g.netMinor > 0 ? "+" : "-"}
                  {formatMoney(Math.abs(g.netMinor), g.currency, i18n.language)}
                </span>
                <CaretRightIcon size={15} className="text-muted" />
              </Link>
            ))}

            {friend.loans.map((l) => (
              <Link
                key={l.loanId}
                to={`/loans/${l.loanId}`}
                className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-canvas/70"
              >
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
                  <HandCoinsIcon size={18} weight="duotone" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-bold text-ink">{l.note || t("friends.udhaarLabel")}</p>
                    {!l.confirmed && (
                      <span className="rounded border border-saffron-400/50 bg-saffron-100 px-1.5 py-0.5 text-[10px] font-bold text-saffron-700">
                        {t("udhaar.notConfirmed")}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted">
                    {t("friends.udhaarLabel")}
                    {l.dueDate ? ` · ${l.dueDate}` : ""}
                  </p>
                </div>
                <span className={cn("num text-sm font-extrabold", l.netMinor >= 0 ? "text-owed-700" : "text-owe-600")}>
                  {l.netMinor >= 0 ? "+" : "-"}
                  {formatMoney(Math.abs(l.netMinor), l.currency, i18n.language)}
                </span>
                <CaretRightIcon size={15} className="text-muted" />
              </Link>
            ))}
          </Card>
        )}
      </section>

      <NudgeSheet
        open={nudgeOpen}
        onClose={() => setNudgeOpen(false)}
        friendKey={friend.friendKey}
        friendName={friend.name}
        currency={positiveCurrency}
        amountMinor={positiveAmount}
        context={friend.groups[0]?.tripName || t("friends.udhaarLabel")}
        lastNudgeAt={friend.lastNudgeAt}
      />

      <ChaiTabSheet
        open={chaiOpen}
        onClose={() => setChaiOpen(false)}
        defaultFriend={{ name: friend.name, email: friend.email, userId: friend.userId }}
      />
    </Screen>
  );
}

import { useClaimSession, useDeleteClaimSession, useLockClaimSession, useTrip } from "@hisab/api-client";
import { formatMoney } from "@hisab/core";
import { CheckIcon, CopyIcon, LockIcon, TrashIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { inputClass } from "../components/controls";
import { ConfirmSheet, ErrorNote, LoadError, Loading } from "../components/feedback";
import { Card, PrimaryButton, Screen } from "../components/Screen";

export function HostClaimSession() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const sessionQuery = useClaimSession(id);
  const sess = sessionQuery.data;
  const tripQuery = useTrip(sess?.tripId);
  const lock = useLockClaimSession();
  const deleteSess = useDeleteClaimSession();
  const [copied, setCopied] = useState(false);
  const [paidByMemberId, setPaidByMemberId] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const members = tripQuery.data?.members ?? [];
  useEffect(() => {
    if (!paidByMemberId && tripQuery.data?.myMemberId) {
      setPaidByMemberId(tripQuery.data.myMemberId);
    }
  }, [paidByMemberId, tripQuery.data?.myMemberId]);

  const publicPath = params.get("url");
  const fullUrl = publicPath ? `${window.location.origin}${publicPath}` : null;

  if (sessionQuery.isPending) return <Screen back="/"><Loading /></Screen>;
  if (sessionQuery.isError || !sess) {
    return <Screen back="/"><LoadError error={sessionQuery.error} onRetry={() => void sessionQuery.refetch()} /></Screen>;
  }

  const copyLink = async () => {
    if (!fullUrl) return;
    await navigator.clipboard?.writeText(fullUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <Screen back={`/trips/${sess.tripId}`}>
      <Card className="p-4 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-muted">{t("finalSpec.claim.claimSessionTitle")}</p>
            <h1 className="text-xl font-extrabold text-ink">{sess.merchant}</h1>
            <p className="text-xs text-muted">{t("finalSpec.claim.claimSessionHint")}</p>
          </div>
          {!sess.locked && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="rounded-md p-2 text-muted hover:bg-owe-50 hover:text-owe-600"
              aria-label={t("common.delete")}
            >
              <TrashIcon size={17} />
            </button>
          )}
        </div>

        {fullUrl ? (
          <div className="flex items-center gap-2 rounded-md border border-line bg-canvas p-2.5">
            <input readOnly value={fullUrl} className="min-w-0 flex-1 bg-transparent font-mono text-xs text-ink focus:outline-none" />
            <button
              type="button"
              onClick={() => void copyLink()}
              className="inline-flex items-center gap-1 rounded bg-ink px-2.5 py-1 text-xs font-bold text-canvas"
            >
              {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
              {copied ? t("friends.copiedPayLink") : t("friends.copyPayLink")}
            </button>
          </div>
        ) : null}

        <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-canvas">
          {sess.items.map((item, idx) => {
            const itemId = item.id ?? `item_${idx}`;
            const claimants = sess.selections.filter((s) => s.itemIds.includes(itemId)).map((s) => s.claimantName);
            return (
              <div key={itemId} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-ink">{item.name}</p>
                  <p className="truncate text-xs text-muted">
                    {claimants.length > 0 ? claimants.join(", ") : "Unclaimed (splits equally on lock)"}
                  </p>
                </div>
                <span className="num text-sm font-extrabold text-ink">
                  {formatMoney(item.priceMinor, sess.currency, i18n.language)}
                </span>
              </div>
            );
          })}
        </div>

        {!sess.locked && members.length > 0 && (
          <div>
            <label htmlFor="claim-payer" className="mb-1 block text-xs font-bold uppercase tracking-wider text-muted">
              {t("expense.paidBy")}
            </label>
            <select
              id="claim-payer"
              value={paidByMemberId}
              onChange={(e) => setPaidByMemberId(e.target.value)}
              className={inputClass}
            >
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <ErrorNote error={lock.error ?? deleteSess.error} />

        {sess.locked ? (
          <PrimaryButton onClick={() => navigate(`/trips/${sess.tripId}`)}>
            {t("finalSpec.claim.lockedBanner")}
          </PrimaryButton>
        ) : (
          <PrimaryButton
            disabled={lock.isPending}
            onClick={() =>
              lock.mutate(
                { id: sess.id, paidByMemberId: paidByMemberId || undefined },
                { onSuccess: () => navigate(`/trips/${sess.tripId}`, { replace: true }) },
              )
            }
          >
            <LockIcon size={16} weight="bold" />
            {t("finalSpec.claim.lockAndApply")}
          </PrimaryButton>
        )}
      </Card>

      <ConfirmSheet
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={t("common.delete")}
        onConfirm={() => deleteSess.mutate(sess.id, { onSuccess: () => navigate(`/trips/${sess.tripId}`, { replace: true }) })}
      />
    </Screen>
  );
}

import {
  useConfirmCollectionContribution,
  useConfirmLoan,
  useConfirmPayClaim,
  useConfirmRepayment,
  useFriendLedgers,
  useTodayFeed,
  useTrips,
  useUser,
} from "@hisab/api-client";
import { parseOneLineExpense, formatMoney } from "@hisab/core";
import {
  BellIcon,
  CheckIcon,
  DiceFiveIcon,
  LightningIcon,
  MagnifyingGlassIcon,
  SparkleIcon,
  UsersIcon,
  UsersThreeIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Avatar } from "./Avatar";
import { inputClass } from "./controls";
import { Sheet } from "./feedback";
import { PrimaryButton } from "./Screen";
import { cn } from "../lib/format";

export function GlobalSearchSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const friends = useFriendLedgers();
  const trips = useTrips();
  const [query, setQuery] = useState("");

  const q = query.trim().toLowerCase();
  const matchingFriends = useMemo(() => {
    if (!q) return (friends.data ?? []).slice(0, 5);
    return (friends.data ?? []).filter(
      (f) => f.name.toLowerCase().includes(q) || (f.email ?? "").toLowerCase().includes(q),
    );
  }, [friends.data, q]);

  const matchingTrips = useMemo(() => {
    if (!q) return (trips.data ?? []).slice(0, 5);
    return (trips.data ?? []).filter(
      (g) => g.name.toLowerCase().includes(q) || (g.destination ?? "").toLowerCase().includes(q),
    );
  }, [trips.data, q]);

  return (
    <Sheet open={open} onClose={onClose} label={t("finalSpec.chrome.searchTitle")}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-ink">{t("finalSpec.chrome.searchTitle")}</h2>
          <button type="button" onClick={onClose} className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-ink">
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        <div className="relative">
          <MagnifyingGlassIcon size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("finalSpec.chrome.searchPlaceholder")}
            className={cn(inputClass, "pl-9")}
          />
        </div>

        {matchingFriends.length === 0 && matchingTrips.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted">{t("finalSpec.chrome.searchEmpty")}</p>
        ) : (
          <div className="space-y-3">
            {matchingFriends.length > 0 && (
              <div>
                <p className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-muted">{t("nav.friends")}</p>
                <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-canvas">
                  {matchingFriends.map((f) => {
                    const entry = Object.entries(f.nets)[0];
                    return (
                      <button
                        key={f.friendKey}
                        type="button"
                        onClick={() => {
                          onClose();
                          navigate(`/friends/${encodeURIComponent(f.friendKey)}`);
                        }}
                        className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-surface"
                      >
                        <Avatar id={f.userId ?? f.friendKey} name={f.name} avatar={f.avatar} size="sm" />
                        <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink">{f.name}</span>
                        {entry && (
                          <span className={cn("num text-xs font-extrabold", entry[1] > 0 ? "text-owed-700" : "text-owe-600")}>
                            {formatMoney(entry[1], entry[0], i18n.language, { signed: true })}
                          </span>
                        )}
                        <UsersIcon size={14} className="text-muted" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {matchingTrips.length > 0 && (
              <div>
                <p className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-muted">{t("nav.groups")}</p>
                <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-canvas">
                  {matchingTrips.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate(`/trips/${g.id}`);
                      }}
                      className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-surface"
                    >
                      <span className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface text-ink">
                        <UsersThreeIcon size={16} weight="duotone" />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink">{g.name}</span>
                      <span className="text-[11px] font-semibold uppercase text-muted">{g.currency}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}

export function NotificationsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const today = useTodayFeed();
  const confirmClaim = useConfirmPayClaim();
  const confirmLoan = useConfirmLoan();
  const confirmRepayment = useConfirmRepayment();

  const items = today.data ?? [];

  return (
    <Sheet open={open} onClose={onClose} label={t("finalSpec.chrome.notificationsTitle")}>
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink">
            <BellIcon size={18} weight="bold" className="text-saffron-400" />
            {t("finalSpec.chrome.notificationsTitle")}
          </h2>
          <button type="button" onClick={onClose} className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-ink">
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        {items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">{t("finalSpec.chrome.notificationsEmpty")}</p>
        ) : (
          <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-canvas">
            {items.map((item) => {
              const target = item.collectionId
                ? `/collections/${item.collectionId}`
                : item.friendKey
                  ? `/friends/${encodeURIComponent(item.friendKey)}`
                  : item.loanId
                    ? `/loans/${item.loanId}`
                    : item.tripId
                      ? `/trips/${item.tripId}`
                      : "/friends";

              const isClaim = item.kind === "pay_claim_confirm" || item.kind === "chillar_maaf_confirm";
              return (
                <div key={item.id} className="flex items-center gap-3 px-3.5 py-3">
                  <Link to={target} onClick={onClose} className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-ink">{item.title}</p>
                    <p className="truncate text-xs text-muted">{item.subtitle}</p>
                  </Link>
                  {isClaim && item.claimId ? (
                    <button
                      type="button"
                      onClick={() => confirmClaim.mutate(item.claimId!)}
                      className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
                    >
                      {t("today.confirm")}
                    </button>
                  ) : item.kind === "collection_claim_confirm" && item.collectionId && item.claimId ? (
                    <CollectionConfirmMini collectionId={item.collectionId} contribId={item.claimId} />
                  ) : item.kind === "loan_confirm_needed" && item.loanId ? (
                    <button
                      type="button"
                      onClick={() => confirmLoan.mutate(item.loanId!)}
                      className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
                    >
                      {t("today.confirm")}
                    </button>
                  ) : item.kind === "repayment_confirm_needed" && item.repaymentId ? (
                    <button
                      type="button"
                      onClick={() => confirmRepayment.mutate(item.repaymentId!)}
                      className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
                    >
                      {t("today.confirm")}
                    </button>
                  ) : (
                    <Link to={target} onClick={onClose} className="shrink-0 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink">
                      {t("today.review")}
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Sheet>
  );
}

function CollectionConfirmMini({ collectionId, contribId }: { collectionId: string; contribId: string }) {
  const { t } = useTranslation();
  const confirm = useConfirmCollectionContribution(collectionId);
  return (
    <button
      type="button"
      disabled={confirm.isPending}
      onClick={() => confirm.mutate(contribId)}
      className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
    >
      {t("today.confirm")}
    </button>
  );
}

export function OneLineEntrySheet({
  open,
  onClose,
  tripId,
}: {
  open: boolean;
  onClose: () => void;
  tripId?: string;
}) {
  const { t, i18n } = useTranslation();
  const me = useUser();
  const trips = useTrips();
  const navigate = useNavigate();
  const [text, setText] = useState("");

  const parsed = useMemo(() => parseOneLineExpense(text, me.currency), [text, me.currency]);
  const fallbackTripId = tripId ?? (trips.data ?? [])[0]?.id;

  const handleGo = () => {
    if (!parsed) return;
    onClose();
    if (fallbackTripId) {
      const qs = new URLSearchParams({
        desc: parsed.description,
        amt: String(parsed.amountMinor),
        cat: parsed.category,
      }).toString();
      navigate(`/trips/${fallbackTripId}/expenses/new?${qs}`);
    } else {
      navigate(`/expense/new?desc=${encodeURIComponent(parsed.description)}`);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("finalSpec.quickAdd.oneLineLabel")}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink">
              <LightningIcon size={18} weight="fill" className="text-saffron-400" />
              {t("finalSpec.quickAdd.oneLineLabel")}
            </h2>
            <p className="text-xs text-muted">{t("finalSpec.quickAdd.oneLineHint")}</p>
          </div>
          <button type="button" onClick={onClose} className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-ink">
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("finalSpec.quickAdd.oneLinePlaceholder")}
          className={inputClass}
        />

        {parsed && (
          <div className="rounded-card border border-line bg-canvas p-3.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-extrabold text-ink">{parsed.description}</span>
              <span className="num text-base font-extrabold text-saffron-500">
                {formatMoney(parsed.amountMinor, parsed.currency, i18n.language)}
              </span>
            </div>
            <p className="text-xs text-muted">
              {t(`categories.${parsed.category}`)}
              {parsed.friendNames.length > 0 ? ` · With: ${parsed.friendNames.join(", ")}` : ""}
            </p>
          </div>
        )}

        <PrimaryButton disabled={!parsed} onClick={handleGo}>
          <SparkleIcon size={16} weight="bold" />
          {t("finalSpec.quickAdd.oneLineBtn")}
        </PrimaryButton>
      </div>
    </Sheet>
  );
}

export function BillRouletteSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const me = useUser();
  const friends = useFriendLedgers();
  const [selected, setSelected] = useState<string[]>([]);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<string | null>(null);

  const candidates = useMemo(() => {
    const names = [me.name, ...(friends.data ?? []).map((f) => f.name)];
    return [...new Set(names)].slice(0, 12);
  }, [me.name, friends.data]);

  const activePool = selected.length >= 2 ? selected : candidates.slice(0, 4);

  const toggle = (name: string) => {
    setWinner(null);
    setSelected((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  };

  const spin = () => {
    if (activePool.length < 2 || spinning) return;
    setSpinning(true);
    setWinner(null);
    let step = 0;
    const targetIdx = Math.floor(Math.random() * activePool.length);
    const totalSteps = 10 + targetIdx;
    const timer = setInterval(() => {
      const idx = step % activePool.length;
      setWinner(activePool[idx]!);
      step += 1;
      if (step > totalSteps) {
        clearInterval(timer);
        setWinner(activePool[targetIdx]!);
        setSpinning(false);
      }
    }, 95);
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("finalSpec.quickAdd.rouletteTitle")}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink">
              <DiceFiveIcon size={20} weight="duotone" className="text-saffron-400" />
              {t("finalSpec.quickAdd.rouletteTitle")}
            </h2>
            <p className="text-xs text-muted">{t("finalSpec.quickAdd.rouletteSub")}</p>
          </div>
          <button type="button" onClick={onClose} className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-ink">
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {candidates.map((name) => {
            const isPicked = activePool.includes(name);
            const isWinner = winner === name;
            return (
              <button
                key={name}
                type="button"
                onClick={() => toggle(name)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition",
                  isWinner
                    ? "border-saffron-400 bg-saffron-400 text-zinc-950 scale-105 shadow-md"
                    : isPicked
                      ? "border-ink bg-ink text-canvas"
                      : "border-line bg-surface text-muted",
                )}
              >
                {isPicked && <CheckIcon size={12} weight="bold" />}
                {name}
              </button>
            );
          })}
        </div>

        {winner && !spinning && (
          <div className="rounded-card border border-saffron-400/60 bg-saffron-100/70 p-4 text-center">
            <p className="text-base font-extrabold text-saffron-700">
              {t("finalSpec.quickAdd.rouletteWinner", { name: winner })}
            </p>
          </div>
        )}

        <PrimaryButton disabled={activePool.length < 2 || spinning} onClick={spin}>
          <DiceFiveIcon size={18} weight="bold" />
          {t("finalSpec.quickAdd.rouletteSpin")}
        </PrimaryButton>
      </div>
    </Sheet>
  );
}

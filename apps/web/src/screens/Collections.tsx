import {
  useAddCollectionContribution,
  useCloseCollection,
  useCollection,
  useCollections,
  useConfirmCollectionContribution,
  useCreateCollection,
  useCreateCollectionGroup,
  useDeleteCollection,
  useDeleteCollectionContribution,
  useRejectCollectionContribution,
  useShareCollectionLink,
  useTrips,
  useUpdateCollection,
  useUser,
} from "@hisab/api-client";
import { COLLECTION_MODES, PAYMENT_METHODS, type CollectionMode, type PaymentMethod } from "@hisab/contracts";
import { formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  CaretRightIcon,
  CheckCircleIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  DownloadSimpleIcon,
  HandCoinsIcon,
  LockIcon,
  PencilSimpleIcon,
  PlusIcon,
  ShareNetworkIcon,
  TrashIcon,
  UsersThreeIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { Field, Segmented, inputClass } from "../components/controls";
import { ConfirmSheet, EmptyState, ErrorNote, LoadError, Loading, Sheet } from "../components/feedback";
import { Card, PrimaryButton, Screen } from "../components/Screen";
import { cn, methodsForCurrency } from "../lib/format";

function timelineLabel(
  startDate: string | null,
  deadline: string | null,
  t: (key: string, opts?: Record<string, string>) => string,
): string | null {
  if (startDate && deadline) return t("finalSpec.collections.dateWindow", { start: startDate, end: deadline });
  if (deadline) return t("finalSpec.collections.activeUntil", { date: deadline });
  if (startDate) return startDate;
  return null;
}

export function Collections() {
  const { t, i18n } = useTranslation();
  const me = useUser();
  const navigate = useNavigate();
  const cols = useCollections();
  const trips = useTrips();
  const create = useCreateCollection();
  const [newOpen, setNewOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<CollectionMode>("per_head");
  const [currency, setCurrency] = useState(me.currency);
  const [amountText, setAmountText] = useState("");
  const [startDate, setStartDate] = useState("");
  const [deadline, setDeadline] = useState("");
  const [tripId, setTripId] = useState("");

  const parsedAmt = parseAmount(amountText, currency);

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    create.mutate(
      {
        title: title.trim(),
        description: description.trim() || null,
        mode,
        currency,
        perHeadAmount: mode === "per_head" ? parsedAmt : null,
        targetAmount: mode === "target_split" ? parsedAmt : null,
        startDate: startDate || null,
        deadline: deadline || null,
        tripId: tripId || null,
      },
      {
        onSuccess: (res) => {
          setNewOpen(false);
          setTitle("");
          setDescription("");
          setAmountText("");
          setStartDate("");
          setDeadline("");
          setTripId("");
          navigate(`/collections/${res.collection.id}`);
        },
      },
    );
  };

  return (
    <Screen back="/">
      <Card className="mb-4 p-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="min-w-0 truncate text-xl font-extrabold tracking-tight text-ink">
            {t("finalSpec.collections.title")}
          </h1>
          <button
            type="button"
            onClick={() => setNewOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-ink px-3 py-2 text-xs font-bold text-canvas transition hover:opacity-90"
          >
            <PlusIcon size={14} weight="bold" />
            {t("finalSpec.collections.newBtn")}
          </button>
        </div>
        <p className="mt-1 text-xs text-muted">{t("finalSpec.collections.subtitle")}</p>
      </Card>

      {cols.isPending && <Loading />}
      {cols.isError && <LoadError error={cols.error} onRetry={() => void cols.refetch()} />}

      {cols.data && cols.data.length === 0 && (
        <EmptyState
          title={t("finalSpec.collections.title")}
          text={t("finalSpec.collections.empty")}
          action={
            <button
              type="button"
              onClick={() => setNewOpen(true)}
              className="inline-flex h-11 items-center gap-2 rounded-md bg-ink px-5 text-sm font-bold text-canvas"
            >
              <PlusIcon size={16} weight="bold" />
              {t("finalSpec.collections.newBtn")}
            </button>
          }
        />
      )}

      {(cols.data ?? []).length > 0 && (
        <div className="space-y-2.5">
          {(cols.data ?? []).map((col) => {
            const pct = col.targetAmount ? Math.min(100, Math.round((col.collectedMinor / col.targetAmount) * 100)) : null;
            const paidCount = col.contributions.filter((c) => !c.isSpend && c.status === "confirmed").length;
            const dateText = timelineLabel(col.startDate, col.deadline, t);
            const isOwner = col.canManage !== false;
            return (
              <Link key={col.id} to={`/collections/${col.id}`} className="block">
                <Card className="p-4 transition hover:border-ink/40">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-base font-extrabold text-ink">{col.title}</p>
                        <span className="rounded bg-canvas px-1.5 py-0.5 text-[10px] font-bold uppercase text-muted">
                          {isOwner ? t("finalSpec.collections.organiserChip") : t("finalSpec.collections.contributorChip")}
                        </span>
                        {col.status === "closed" && (
                          <span className="rounded bg-owe-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-owe-600">
                            {t("finalSpec.collections.closedBadge")}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-muted">
                        {paidCount} paid
                        {col.pendingMinor > 0 ? ` · ${formatMoney(col.pendingMinor, col.currency, i18n.language)} pending` : ""}
                        {col.spentMinor > 0 ? ` · ${formatMoney(col.spentMinor, col.currency, i18n.language)} spent` : ""}
                        {col.tripName ? ` · ${col.tripName}` : ""}
                        {dateText ? ` · ${dateText}` : ""}
                      </p>
                      {!isOwner && (col.viewerPaidMinor ?? 0) > 0 && (
                        <p className="mt-1 text-xs font-semibold text-owed-700">
                          {t("finalSpec.collections.yourContribution", {
                            amount: formatMoney(col.viewerPaidMinor!, col.currency, i18n.language),
                          })}
                        </p>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="num text-base font-extrabold text-owed-700">
                        {formatMoney(col.collectedMinor, col.currency, i18n.language)}
                      </p>
                      {col.mode === "per_head" && col.perHeadAmount ? (
                        <p className="num text-[11px] text-muted">
                          {formatMoney(col.perHeadAmount, col.currency, i18n.language)} / head
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {pct !== null && (
                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
                      <div className="h-full rounded-full bg-saffron-400" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </Card>
              </Link>
            );
          })}
        </div>
      )}

      <Sheet open={newOpen} onClose={() => setNewOpen(false)} label={t("finalSpec.collections.newBtn")}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("finalSpec.collections.newBtn")}</h2>
            <button type="button" onClick={() => setNewOpen(false)} className="text-muted hover:text-ink">
              <XIcon size={18} weight="bold" />
            </button>
          </div>
          <Field label={t("finalSpec.collections.titleLabel")} htmlFor="col-title">
            <input
              id="col-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("finalSpec.collections.titlePlaceholder")}
              className={inputClass}
            />
          </Field>
          <Field label={t("finalSpec.collections.descriptionLabel")} htmlFor="col-desc">
            <input
              id="col-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("finalSpec.collections.descriptionPlaceholder")}
              className={inputClass}
            />
          </Field>
          <Segmented
            label={t("finalSpec.collections.modeLabel")}
            value={mode}
            onChange={setMode}
            options={COLLECTION_MODES.map((m) => ({
              value: m,
              label:
                m === "per_head"
                  ? t("finalSpec.collections.modePerHead")
                  : m === "target_split"
                    ? t("finalSpec.collections.modeTargetSplit")
                    : t("finalSpec.collections.modeOpen"),
            }))}
          />
          {mode !== "open" && (
            <div className="flex items-center gap-2">
              <CurrencyPicker value={currency} onChange={setCurrency} />
              <input
                inputMode={minorDigits(currency) > 0 ? "decimal" : "numeric"}
                value={amountText}
                onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
                placeholder={
                  mode === "per_head"
                    ? t("finalSpec.collections.perHeadAmount")
                    : t("finalSpec.collections.targetAmount")
                }
                className={inputClass}
              />
            </div>
          )}
          <div className="grid grid-cols-2 gap-2.5">
            <Field label={t("finalSpec.collections.startDate")} htmlFor="col-start">
              <input id="col-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputClass} />
            </Field>
            <Field label={t("finalSpec.collections.endDate")} htmlFor="col-deadline">
              <input id="col-deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={inputClass} />
            </Field>
          </div>
          {(trips.data ?? []).length > 0 && (
            <Field label={t("finalSpec.collections.linkGroup")} htmlFor="col-trip">
              <select id="col-trip" value={tripId} onChange={(e) => setTripId(e.target.value)} className={inputClass}>
                <option value="">{t("finalSpec.collections.noGroup")}</option>
                {(trips.data ?? []).map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <ErrorNote error={create.error} />
          <PrimaryButton type="submit" disabled={!title.trim() || create.isPending}>
            {t("finalSpec.collections.newBtn")}
          </PrimaryButton>
        </form>
      </Sheet>
    </Screen>
  );
}

export function CollectionDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const colQuery = useCollection(id);
  const trips = useTrips();
  const shareLink = useShareCollectionLink();
  const addEntry = useAddCollectionContribution(id ?? "");
  const confirm = useConfirmCollectionContribution(id ?? "");
  const reject = useRejectCollectionContribution(id ?? "");
  const delEntry = useDeleteCollectionContribution(id ?? "");
  const closePot = useCloseCollection(id ?? "");
  const updateCol = useUpdateCollection(id ?? "");
  const deleteCol = useDeleteCollection();
  const createGroup = useCreateCollectionGroup();

  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [filterTab, setFilterTab] = useState<"all" | "paid" | "spent">("all");
  const [entryMode, setEntryMode] = useState<"cash" | "spend" | null>(null);
  const [entryName, setEntryName] = useState("");
  const [entryAmt, setEntryAmt] = useState("");
  const [entryNote, setEntryNote] = useState("");
  const [entryMethod, setEntryMethod] = useState<PaymentMethod>("cash");

  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editStartDate, setEditStartDate] = useState("");
  const [editDeadline, setEditDeadline] = useState("");
  const [editTripId, setEditTripId] = useState("");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  if (colQuery.isPending) return <Screen back="/collections"><Loading /></Screen>;
  if (colQuery.isError) return <Screen back="/collections"><LoadError error={colQuery.error} onRetry={() => void colQuery.refetch()} /></Screen>;

  const col = colQuery.data;
  const canManage = col.canManage !== false;
  const remaining = Math.max(0, col.collectedMinor - col.spentMinor);
  const pct = col.targetAmount ? Math.min(100, Math.round((col.collectedMinor / col.targetAmount) * 100)) : null;
  const dateText = timelineLabel(col.startDate, col.deadline, t);

  const visibleEntries = col.contributions.filter((c) => {
    if (filterTab === "paid") return !c.isSpend;
    if (filterTab === "spent") return c.isSpend;
    return true;
  });

  const handleShare = () => {
    shareLink.mutate(col.id, {
      onSuccess: (res) => setShareUrl(`${window.location.origin}${res.url}`),
    });
  };

  const handleWhatsAppShare = () => {
    const openWa = (url: string) => {
      const amountLine =
        col.mode === "per_head" && col.perHeadAmount
          ? ` (${formatMoney(col.perHeadAmount, col.currency, i18n.language)}/person)`
          : col.targetAmount
            ? ` (Goal: ${formatMoney(col.targetAmount, col.currency, i18n.language)})`
            : "";
      const text = `Contribute to *${col.title}*${amountLine} on Hisab:\n${url}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    };
    if (shareUrl) {
      openWa(shareUrl);
      return;
    }
    shareLink.mutate(col.id, {
      onSuccess: (res) => {
        const full = `${window.location.origin}${res.url}`;
        setShareUrl(full);
        openWa(full);
      },
    });
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    await navigator.clipboard?.writeText(shareUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleExportCsv = () => {
    const header = "Date,Type,Name,Amount,Method,Status,Note";
    const lines = col.contributions.map((c) =>
      [
        new Date(c.createdAt).toISOString().slice(0, 10),
        c.isSpend ? "SPEND" : "CONTRIBUTION",
        `"${c.contributorName.replace(/"/g, '""')}"`,
        (c.amount / 10 ** minorDigits(col.currency)).toFixed(minorDigits(col.currency)),
        c.method,
        c.status,
        `"${(c.note ?? "").replace(/"/g, '""')}"`,
      ].join(","),
    );
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${col.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const submitManual = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseAmount(entryAmt, col.currency);
    if (!parsed || !entryName.trim() || !entryMode) return;
    addEntry.mutate(
      {
        contributorName: entryName.trim(),
        amount: parsed,
        method: entryMethod,
        note: entryNote.trim() || null,
        isSpend: entryMode === "spend",
      },
      {
        onSuccess: () => {
          setEntryMode(null);
          setEntryName("");
          setEntryAmt("");
          setEntryNote("");
        },
      },
    );
  };

  const actionError =
    shareLink.error ??
    confirm.error ??
    reject.error ??
    closePot.error ??
    delEntry.error ??
    deleteCol.error ??
    createGroup.error;

  const availMethods: readonly PaymentMethod[] = methodsForCurrency(col.currency).includes("cash")
    ? (["cash", ...PAYMENT_METHODS.filter((m) => m !== "cash")] as const)
    : PAYMENT_METHODS;

  return (
    <Screen back="/collections">
      <Card className="mb-4 p-4 space-y-3">
        {/* Line 1 & 2 header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h1 className="text-xl font-extrabold tracking-tight text-ink">{col.title}</h1>
              <span className="rounded bg-canvas px-1.5 py-0.5 text-[10px] font-bold uppercase text-muted">
                {canManage ? t("finalSpec.collections.organiserChip") : t("finalSpec.collections.contributorChip")}
              </span>
              {col.status === "closed" && (
                <span className="rounded bg-owe-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-owe-600">
                  {t("finalSpec.collections.closedBadge")}
                </span>
              )}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
              <span>
                {t(`finalSpec.collections.${col.mode === "per_head" ? "modePerHead" : col.mode === "target_split" ? "modeTargetSplit" : "modeOpen"}`)}
                {col.mode === "per_head" && col.perHeadAmount
                  ? ` (${formatMoney(col.perHeadAmount, col.currency, i18n.language)})`
                  : ""}
              </span>
              {dateText && (
                <span className="inline-flex items-center gap-1">
                  · <ClockIcon size={12} /> {dateText}
                </span>
              )}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {canManage && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditTitle(col.title);
                    setEditDesc(col.description ?? "");
                    setEditStartDate(col.startDate ?? "");
                    setEditDeadline(col.deadline ?? "");
                    setEditTripId(col.tripId ?? "");
                    setEditOpen(true);
                  }}
                  className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-canvas text-muted hover:text-ink"
                  aria-label={t("common.save")}
                >
                  <PencilSimpleIcon size={14} weight="bold" />
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteOpen(true)}
                  className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-canvas text-muted hover:text-owe-600"
                  aria-label={t("common.delete")}
                >
                  <TrashIcon size={14} weight="bold" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-bold text-ink"
            >
              <DownloadSimpleIcon size={14} />
              CSV
            </button>
          </div>
        </div>

        {col.description && (
          <p className="rounded-md border border-line bg-canvas/70 px-3 py-2 text-xs text-ink">{col.description}</p>
        )}

        {col.tripId && (
          <Link
            to={`/trips/${col.tripId}`}
            className="flex items-center justify-between gap-2 rounded-md border border-line bg-canvas px-3 py-2 text-xs font-bold text-ink transition hover:border-ink"
          >
            <span className="inline-flex items-center gap-1.5">
              <UsersThreeIcon size={15} weight="duotone" />
              {col.tripName || t("finalSpec.collections.openGroupBtn")}
            </span>
            <CaretRightIcon size={14} className="text-muted" />
          </Link>
        )}

        {/* 4-box stats */}
        <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
          <div className="rounded-md border border-line bg-canvas p-2.5">
            <p className="text-[10px] font-bold uppercase text-muted">{t("finalSpec.collections.collected")}</p>
            <p className="num text-base font-extrabold text-owed-700">{formatMoney(col.collectedMinor, col.currency, i18n.language)}</p>
          </div>
          <div className="rounded-md border border-line bg-canvas p-2.5">
            <p className="text-[10px] font-bold uppercase text-muted">{t("finalSpec.collections.pending")}</p>
            <p className="num text-base font-extrabold text-ink">{formatMoney(col.pendingMinor, col.currency, i18n.language)}</p>
          </div>
          <div className="rounded-md border border-line bg-canvas p-2.5">
            <p className="text-[10px] font-bold uppercase text-muted">{t("finalSpec.collections.spent")}</p>
            <p className="num text-base font-extrabold text-owe-600">{formatMoney(col.spentMinor, col.currency, i18n.language)}</p>
          </div>
          <div className="rounded-md border border-line bg-canvas p-2.5">
            <p className="text-[10px] font-bold uppercase text-muted">{t("finalSpec.collections.leftInPot")}</p>
            <p className="num text-base font-extrabold text-ink">{formatMoney(remaining, col.currency, i18n.language)}</p>
          </div>
        </div>

        {pct !== null && (
          <div className="space-y-1">
            <div className="h-2 w-full overflow-hidden rounded-full bg-canvas">
              <div className="h-full rounded-full bg-saffron-400" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-right text-[11px] font-semibold text-muted">{pct}% of target</p>
          </div>
        )}

        {canManage && (
          <div className="flex flex-wrap gap-2">
            {col.status === "open" && (
              <>
                <button
                  type="button"
                  disabled={shareLink.isPending}
                  onClick={handleShare}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-ink px-3 py-2 text-xs font-bold text-canvas"
                >
                  <ShareNetworkIcon size={14} weight="bold" />
                  {t("finalSpec.collections.shareLink")}
                </button>
                <button
                  type="button"
                  disabled={shareLink.isPending}
                  onClick={handleWhatsAppShare}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-owed-700"
                >
                  <ShareNetworkIcon size={14} weight="bold" />
                  {t("finalSpec.collections.shareWhatsApp")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode("cash");
                    setEntryName("");
                    setEntryAmt(col.perHeadAmount ? String(col.perHeadAmount / 10 ** minorDigits(col.currency)) : "");
                    setEntryNote("");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-ink"
                >
                  <HandCoinsIcon size={14} weight="bold" />
                  {t("finalSpec.collections.addCash")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode("spend");
                    setEntryName("");
                    setEntryAmt("");
                    setEntryNote("");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-ink"
                >
                  {t("finalSpec.collections.logSpend")}
                </button>
              </>
            )}
            {!col.tripId && (
              <button
                type="button"
                disabled={createGroup.isPending}
                onClick={() =>
                  createGroup.mutate(col.id, {
                    onSuccess: (res) => navigate(`/trips/${res.tripId}`),
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-ink"
              >
                <UsersThreeIcon size={14} weight="bold" />
                {t("finalSpec.collections.createGroupBtn")}
              </button>
            )}
            {col.status === "open" && (
              <button
                type="button"
                disabled={closePot.isPending}
                onClick={() => closePot.mutate()}
                className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-3 py-2 text-xs font-bold text-owe-600"
              >
                <LockIcon size={13} />
                {t("finalSpec.collections.closePot")}
              </button>
            )}
          </div>
        )}

        {shareUrl && (
          <div className="flex items-center gap-2 rounded-md border border-line bg-canvas p-2.5">
            <input readOnly value={shareUrl} className="min-w-0 flex-1 bg-transparent font-mono text-xs text-ink focus:outline-none" />
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex shrink-0 items-center gap-1 rounded bg-ink px-2.5 py-1 text-xs font-bold text-canvas"
            >
              {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
              {copied ? t("friends.copiedPayLink") : t("friends.copyPayLink")}
            </button>
          </div>
        )}
        <ErrorNote error={actionError} />
      </Card>

      <div className="mb-2.5">
        <Segmented
          label={t("finalSpec.collections.title")}
          value={filterTab}
          onChange={setFilterTab}
          options={[
            { value: "all", label: `${t("finalSpec.collections.tabAll")} (${col.contributions.length})` },
            {
              value: "paid",
              label: `${t("finalSpec.collections.tabContributors")} (${col.contributions.filter((c) => !c.isSpend).length})`,
            },
            {
              value: "spent",
              label: `${t("finalSpec.collections.tabSpends")} (${col.contributions.filter((c) => c.isSpend).length})`,
            },
          ]}
        />
      </div>

      <Card className="divide-y divide-line overflow-hidden">
        {visibleEntries.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-muted">
            {filterTab === "spent" ? t("finalSpec.collections.noSpendsYet") : t("finalSpec.collections.noContributorsYet")}
          </p>
        ) : (
          visibleEntries.map((c) => (
            <div key={c.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-ink">
                  {c.isSpend ? `Spent: ${c.contributorName}` : c.contributorName}
                </p>
                <p className="text-xs text-muted">
                  {c.method.toUpperCase()}
                  {c.reference ? ` · ${c.reference}` : ""}
                  {c.note ? ` · ${c.note}` : ""}
                  {c.status === "pending" ? ` · ${t("finalSpec.collections.pending")}` : ""}
                  {c.status === "rejected" ? " · Rejected" : ""}
                </p>
              </div>
              <span className={cn("num text-sm font-extrabold", c.isSpend ? "text-owe-600" : "text-owed-700")}>
                {c.isSpend ? "-" : "+"}
                {formatMoney(c.amount, col.currency, i18n.language)}
              </span>
              {canManage && c.status === "pending" ? (
                <div className="flex gap-1">
                  <button
                    type="button"
                    disabled={confirm.isPending}
                    onClick={() => confirm.mutate(c.id)}
                    className="inline-flex size-8 items-center justify-center rounded-md bg-ink text-canvas"
                    aria-label={t("finalSpec.collections.confirmPaid")}
                  >
                    <CheckCircleIcon size={16} weight="bold" />
                  </button>
                  <button
                    type="button"
                    disabled={reject.isPending}
                    onClick={() => reject.mutate(c.id)}
                    className="inline-flex size-8 items-center justify-center rounded-md border border-line text-muted hover:text-owe-600"
                    aria-label={t("finalSpec.collections.rejectPaid")}
                  >
                    <XIcon size={14} weight="bold" />
                  </button>
                </div>
              ) : canManage ? (
                <button
                  type="button"
                  disabled={delEntry.isPending}
                  onClick={() => delEntry.mutate(c.id)}
                  className="inline-flex size-7 items-center justify-center rounded text-muted hover:text-owe-600"
                  aria-label={t("common.delete")}
                >
                  <TrashIcon size={14} />
                </button>
              ) : null}
            </div>
          ))
        )}
      </Card>

      <Sheet open={Boolean(entryMode)} onClose={() => setEntryMode(null)} label="Collection Entry">
        <form onSubmit={submitManual} className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">
              {entryMode === "spend" ? t("finalSpec.collections.logSpend") : t("finalSpec.collections.addCash")}
            </h2>
            <button type="button" onClick={() => setEntryMode(null)} className="text-muted hover:text-ink">
              <XIcon size={18} weight="bold" />
            </button>
          </div>
          <input
            required
            value={entryName}
            onChange={(e) => setEntryName(e.target.value)}
            placeholder={entryMode === "spend" ? "What was bought / ordered?" : "Contributor's name"}
            className={inputClass}
          />
          <input
            required
            inputMode={minorDigits(col.currency) > 0 ? "decimal" : "numeric"}
            value={entryAmt}
            onChange={(e) => setEntryAmt(e.target.value.replace(/[^\d.,]/g, ""))}
            placeholder={`${col.currency} amount`}
            className={inputClass}
          />
          <input
            value={entryNote}
            onChange={(e) => setEntryNote(e.target.value)}
            placeholder="Note / breakdown (optional, shown to contributors)"
            className={inputClass}
          />
          <div className="grid grid-cols-4 gap-1.5">
            {availMethods.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setEntryMethod(m)}
                className={cn(
                  "rounded-md border py-2 text-xs font-bold",
                  entryMethod === m ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-muted",
                )}
              >
                {t(`settle.methods.${m}`)}
              </button>
            ))}
          </div>
          <ErrorNote error={addEntry.error} />
          <PrimaryButton type="submit" disabled={addEntry.isPending}>
            {t("common.save")}
          </PrimaryButton>
        </form>
      </Sheet>

      <Sheet open={editOpen} onClose={() => setEditOpen(false)} label={t("finalSpec.collections.title")}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!editTitle.trim()) return;
            updateCol.mutate(
              {
                title: editTitle.trim(),
                description: editDesc.trim() || null,
                startDate: editStartDate.trim() || null,
                deadline: editDeadline.trim() || null,
                tripId: editTripId || null,
              },
              { onSuccess: () => setEditOpen(false) },
            );
          }}
          className="space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("finalSpec.collections.title")}</h2>
            <button type="button" onClick={() => setEditOpen(false)} className="text-muted hover:text-ink">
              <XIcon size={18} weight="bold" />
            </button>
          </div>
          <Field label={t("finalSpec.collections.titleLabel")} htmlFor="edit-col-title">
            <input id="edit-col-title" required value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className={inputClass} />
          </Field>
          <Field label={t("finalSpec.collections.descriptionLabel")} htmlFor="edit-col-desc">
            <input id="edit-col-desc" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-2.5">
            <Field label={t("finalSpec.collections.startDate")} htmlFor="edit-col-start">
              <input id="edit-col-start" type="date" value={editStartDate} onChange={(e) => setEditStartDate(e.target.value)} className={inputClass} />
            </Field>
            <Field label={t("finalSpec.collections.endDate")} htmlFor="edit-col-deadline">
              <input id="edit-col-deadline" type="date" value={editDeadline} onChange={(e) => setEditDeadline(e.target.value)} className={inputClass} />
            </Field>
          </div>
          {(trips.data ?? []).length > 0 && (
            <Field label={t("finalSpec.collections.linkGroup")} htmlFor="edit-col-trip">
              <select id="edit-col-trip" value={editTripId} onChange={(e) => setEditTripId(e.target.value)} className={inputClass}>
                <option value="">{t("finalSpec.collections.noGroup")}</option>
                {(trips.data ?? []).map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <ErrorNote error={updateCol.error} />
          <PrimaryButton type="submit" disabled={!editTitle.trim() || updateCol.isPending}>
            {t("common.save")}
          </PrimaryButton>
        </form>
      </Sheet>

      <ConfirmSheet
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        title={`${t("common.delete")} ${col.title}?`}
        onConfirm={() => deleteCol.mutate(col.id, { onSuccess: () => navigate("/collections", { replace: true }) })}
      />
    </Screen>
  );
}

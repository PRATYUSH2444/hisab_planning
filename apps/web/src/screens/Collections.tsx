import {
  useAddCollectionContribution,
  useCloseCollection,
  useCollection,
  useCollections,
  useConfirmCollectionContribution,
  useCreateCollection,
  useDeleteCollection,
  useDeleteCollectionContribution,
  useRejectCollectionContribution,
  useShareCollectionLink,
  useUpdateCollection,
  useUser,
} from "@hisab/api-client";
import { COLLECTION_MODES, type CollectionMode } from "@hisab/contracts";
import { formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  CheckCircleIcon,
  CheckIcon,
  CopyIcon,
  DownloadSimpleIcon,
  HandCoinsIcon,
  LockIcon,
  PencilSimpleIcon,
  PlusIcon,
  ShareNetworkIcon,
  TrashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { Field, Segmented, inputClass } from "../components/controls";
import { ConfirmSheet, EmptyState, ErrorNote, LoadError, Loading, Sheet } from "../components/feedback";
import { Card, PrimaryButton, Screen, SectionTitle } from "../components/Screen";
import { cn } from "../lib/format";

export function Collections() {
  const { t, i18n } = useTranslation();
  const me = useUser();
  const navigate = useNavigate();
  const cols = useCollections();
  const create = useCreateCollection();
  const [newOpen, setNewOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<CollectionMode>("per_head");
  const [currency, setCurrency] = useState(me.currency);
  const [amountText, setAmountText] = useState("");
  const [deadline, setDeadline] = useState("");

  const parsedAmt = parseAmount(amountText, currency);

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    create.mutate(
      {
        title: title.trim(),
        mode,
        currency,
        perHeadAmount: mode === "per_head" ? parsedAmt : null,
        targetAmount: mode === "target_split" ? parsedAmt : null,
        deadline: deadline || null,
      },
      {
        onSuccess: (res) => {
          setNewOpen(false);
          setTitle("");
          setAmountText("");
          navigate(`/collections/${res.collection.id}`);
        },
      },
    );
  };

  return (
    <Screen back="/">
      <div className="mb-3 flex items-center justify-between gap-2 px-1">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">{t("finalSpec.collections.title")}</h1>
          <p className="text-xs text-muted">{t("finalSpec.collections.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={() => setNewOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-2 text-xs font-bold text-canvas"
        >
          <PlusIcon size={14} weight="bold" />
          {t("finalSpec.collections.newBtn")}
        </button>
      </div>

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
        <Card className="divide-y divide-line overflow-hidden">
          {(cols.data ?? []).map((col) => {
            const pct = col.targetAmount ? Math.min(100, Math.round((col.collectedMinor / col.targetAmount) * 100)) : null;
            return (
              <Link
                key={col.id}
                to={`/collections/${col.id}`}
                className="block px-4 py-3.5 transition hover:bg-canvas/70"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate font-bold text-ink">{col.title}</p>
                  <span className="num text-sm font-extrabold text-owed-700">
                    {formatMoney(col.collectedMinor, col.currency, i18n.language)}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  {col.contributions.filter((c) => !c.isSpend && c.status === "confirmed").length} paid
                  {col.pendingMinor > 0 ? ` · ${formatMoney(col.pendingMinor, col.currency, i18n.language)} pending` : ""}
                  {col.status === "closed" ? ` · ${t("finalSpec.collections.closedBadge")}` : ""}
                </p>
                {pct !== null && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
                    <div className="h-full rounded-full bg-saffron-400" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </Link>
            );
          })}
        </Card>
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
          <Field label={t("finalSpec.collections.deadline")} htmlFor="col-deadline">
            <input id="col-deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={inputClass} />
          </Field>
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
  const shareLink = useShareCollectionLink();
  const addEntry = useAddCollectionContribution(id ?? "");
  const confirm = useConfirmCollectionContribution(id ?? "");
  const reject = useRejectCollectionContribution(id ?? "");
  const delEntry = useDeleteCollectionContribution(id ?? "");
  const closePot = useCloseCollection(id ?? "");
  const updateCol = useUpdateCollection(id ?? "");
  const deleteCol = useDeleteCollection();

  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [entryMode, setEntryMode] = useState<"cash" | "spend" | null>(null);
  const [entryName, setEntryName] = useState("");
  const [entryAmt, setEntryAmt] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDeadline, setEditDeadline] = useState("");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  if (colQuery.isPending) return <Screen back="/collections"><Loading /></Screen>;
  if (colQuery.isError) return <Screen back="/collections"><LoadError error={colQuery.error} onRetry={() => void colQuery.refetch()} /></Screen>;

  const col = colQuery.data;
  const remaining = Math.max(0, col.collectedMinor - col.spentMinor);
  const pct = col.targetAmount ? Math.min(100, Math.round((col.collectedMinor / col.targetAmount) * 100)) : null;

  const handleShare = () => {
    shareLink.mutate(col.id, {
      onSuccess: (res) => setShareUrl(`${window.location.origin}${res.url}`),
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
        method: "cash",
        isSpend: entryMode === "spend",
      },
      {
        onSuccess: () => {
          setEntryMode(null);
          setEntryName("");
          setEntryAmt("");
        },
      },
    );
  };

  return (
    <Screen back="/collections">
      <Card className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-xl font-extrabold text-ink">{col.title}</h1>
            <p className="text-xs text-muted">
              {col.status === "closed" ? t("finalSpec.collections.closedBadge") : t(`finalSpec.collections.${col.mode === "per_head" ? "modePerHead" : col.mode === "target_split" ? "modeTargetSplit" : "modeOpen"}`)}
              {col.deadline ? ` · Due ${col.deadline}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setEditTitle(col.title);
                setEditDeadline(col.deadline ?? "");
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

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-md border border-line bg-canvas p-2.5">
            <p className="text-[10px] font-bold uppercase text-muted">{t("finalSpec.collections.collected")}</p>
            <p className="num text-base font-extrabold text-owed-700">{formatMoney(col.collectedMinor, col.currency, i18n.language)}</p>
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
          <div className="h-2 w-full overflow-hidden rounded-full bg-canvas">
            <div className="h-full rounded-full bg-saffron-400" style={{ width: `${pct}%` }} />
          </div>
        )}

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
                onClick={() => setEntryMode("cash")}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-ink"
              >
                <HandCoinsIcon size={14} weight="bold" />
                {t("finalSpec.collections.addCash")}
              </button>
              <button
                type="button"
                onClick={() => setEntryMode("spend")}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-ink"
              >
                {t("finalSpec.collections.logSpend")}
              </button>
              <button
                type="button"
                disabled={closePot.isPending}
                onClick={() => closePot.mutate()}
                className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-3 py-2 text-xs font-bold text-owe-600"
              >
                <LockIcon size={13} />
                {t("finalSpec.collections.closePot")}
              </button>
            </>
          )}
        </div>

        {shareUrl && (
          <div className="flex items-center gap-2 rounded-md border border-line bg-canvas p-2.5">
            <input readOnly value={shareUrl} className="min-w-0 flex-1 bg-transparent font-mono text-xs text-ink focus:outline-none" />
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1 rounded bg-ink px-2.5 py-1 text-xs font-bold text-canvas"
            >
              {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
              {copied ? t("friends.copiedPayLink") : t("friends.copyPayLink")}
            </button>
          </div>
        )}
        <ErrorNote error={shareLink.error ?? confirm.error ?? reject.error ?? closePot.error ?? delEntry.error ?? deleteCol.error} />
        <ErrorNote error={shareLink.error ?? confirm.error ?? reject.error ?? closePot.error ?? delEntry.error ?? deleteCol.error} />
      </Card>

      <SectionTitle>{t("finalSpec.collections.collected")} ({col.contributions.length})</SectionTitle>
      <Card className="divide-y divide-line overflow-hidden">
        {col.contributions.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-muted">{t("finalSpec.collections.empty")}</p>
        ) : (
          col.contributions.map((c) => (
            <div key={c.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-ink">
                  {c.isSpend ? `Spent: ${c.contributorName}` : c.contributorName}
                </p>
                <p className="text-xs text-muted">
                  {c.method.toUpperCase()}
                  {c.reference ? ` · ${c.reference}` : ""}
                  {c.status === "pending" ? ` · ${t("finalSpec.collections.pending")}` : ""}
                  {c.status === "rejected" ? " · Rejected" : ""}
                </p>
              </div>
              <span className={cn("num text-sm font-extrabold", c.isSpend ? "text-owe-600" : "text-owed-700")}>
                {c.isSpend ? "-" : "+"}
                {formatMoney(c.amount, col.currency, i18n.language)}
              </span>
              {c.status === "pending" ? (
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => confirm.mutate(c.id)}
                    className="inline-flex size-8 items-center justify-center rounded-md bg-ink text-canvas"
                    aria-label={t("finalSpec.collections.confirmPaid")}
                  >
                    <CheckCircleIcon size={16} weight="bold" />
                  </button>
                  <button
                    type="button"
                    onClick={() => reject.mutate(c.id)}
                    className="inline-flex size-8 items-center justify-center rounded-md border border-line text-muted hover:text-owe-600"
                    aria-label={t("finalSpec.collections.rejectPaid")}
                  >
                    <XIcon size={14} weight="bold" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={delEntry.isPending}
                  onClick={() => delEntry.mutate(c.id)}
                  className="inline-flex size-7 items-center justify-center rounded text-muted hover:text-owe-600"
                  aria-label={t("common.delete")}
                >
                  <TrashIcon size={14} />
                </button>
              )}
            </div>
          ))
        )}
        <ErrorNote error={shareLink.error ?? confirm.error ?? reject.error ?? closePot.error ?? delEntry.error ?? deleteCol.error} />
      </Card>

      <Sheet open={Boolean(entryMode)} onClose={() => setEntryMode(null)} label="Collection Entry">
        <form onSubmit={submitManual} className="space-y-4">
          <h2 className="text-lg font-extrabold">
            {entryMode === "spend" ? t("finalSpec.collections.logSpend") : t("finalSpec.collections.addCash")}
          </h2>
          <input
            required
            value={entryName}
            onChange={(e) => setEntryName(e.target.value)}
            placeholder={entryMode === "spend" ? "What was bought from pot?" : "Friend's name"}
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
              { title: editTitle.trim(), deadline: editDeadline.trim() || null },
              { onSuccess: () => setEditOpen(false) },
            );
          }}
          className="space-y-4"
        >
          <h2 className="text-lg font-extrabold">{t("finalSpec.collections.title")}</h2>
          <Field label={t("finalSpec.collections.titleLabel")} htmlFor="edit-col-title">
            <input id="edit-col-title" required value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className={inputClass} />
          </Field>
          <Field label={t("finalSpec.collections.deadline")} htmlFor="edit-col-deadline">
            <input id="edit-col-deadline" type="date" value={editDeadline} onChange={(e) => setEditDeadline(e.target.value)} className={inputClass} />
          </Field>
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

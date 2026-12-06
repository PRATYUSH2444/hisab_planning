import {
  ApiError,
  useAddRepayment,
  useCancelDeleteLoan,
  useConfirmDeleteLoan,
  useConfirmLoan,
  useConfirmRepayment,
  useCreateLoan,
  useDeleteLoan,
  useForgiveLoan,
  useFriends,
  useLoan,
  useRejectLoan,
  useRejectRepayment,
  useResendLoanConfirm,
  useRevertLoan,
  useShareLoanLink,
  useUpdateLoan,
  useUser,
} from "@hisab/api-client";
import { PAYMENT_METHODS, type PaymentMethod } from "@hisab/contracts";
import { amountToText, formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  CheckCircleIcon,
  CheckIcon,
  ClockCounterClockwiseIcon,
  CopyIcon,
  EnvelopeIcon,
  HandCoinsIcon,
  HandshakeIcon,
  LinkSimpleIcon,
  PencilSimpleIcon,
  ReceiptIcon,
  ShareNetworkIcon,
  TrashIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { Field, Segmented, inputClass } from "../components/controls";
import { ConfirmSheet, ErrorNote, LoadError, Loading, PaymentProofPicker, ProofPreviewSheet, Sheet, showSnackbar } from "../components/feedback";
import { Card, PrimaryButton, Screen, SectionTitle } from "../components/Screen";
import { cn, todayIso } from "../lib/format";

export function NewLoan() {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const me = useUser();
  const navigate = useNavigate();
  const friends = useFriends();
  const create = useCreateLoan();

  const [direction, setDirection] = useState<"lent" | "borrowed">("lent");
  const [name, setName] = useState(params.get("name") ?? "");
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [userId, setUserId] = useState<string | null>(params.get("userId"));
  const [currency, setCurrency] = useState(me.currency);
  const [amountText, setAmountText] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState("");

  const amount = parseAmount(amountText, currency);
  const valid = name.trim().length > 0 && amount !== null && !create.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || amount === null) return;
    create.mutate(
      {
        direction,
        counterpartyName: name.trim(),
        counterpartyEmail: email.trim() || null,
        counterpartyUserId: userId || null,
        currency,
        principal: amount,
        note: note.trim() || null,
        date,
        dueDate: dueDate || null,
      },
      {
        onSuccess: (res) => {
          if (res?.offlineQueued) {
            showSnackbar({ message: t("offline.savedToast") });
            navigate("/friends", { replace: true });
            return;
          }
          navigate(
            `/loans/${res.id}?token=${encodeURIComponent(res.confirmToken)}${res.emailSent ? "&emailSent=1" : ""}`,
            { replace: true },
          );
        },
      },
    );
  };

  return (
    <Screen
      back="/friends"
      action={
        <div className="space-y-2">
          <ErrorNote error={create.error} />
          <PrimaryButton
            disabled={!valid}
            onClick={() => document.getElementById("udhaar-form")?.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }))}
          >
            <CheckIcon size={18} weight="bold" />
            {t("udhaar.save")}
            {amount !== null && <span className="num">· {formatMoney(amount, currency, i18n.language)}</span>}
          </PrimaryButton>
        </div>
      }
    >
      <h1 className="mb-4 px-1 text-2xl font-extrabold tracking-tight text-ink">{t("udhaar.newTitle")}</h1>

      <form id="udhaar-form" onSubmit={submit} className="space-y-4">
        <Segmented
          label={t("udhaar.newTitle")}
          value={direction}
          onChange={setDirection}
          options={[
            { value: "lent", label: t("udhaar.iLent") },
            { value: "borrowed", label: t("udhaar.iBorrowed") },
          ]}
        />

        <Card className="space-y-4 p-4">
          <div className="flex items-center justify-between">
            <label htmlFor="udhaar-amt" className="text-sm font-semibold text-muted">{t("udhaar.amount")}</label>
            <CurrencyPicker value={currency} onChange={setCurrency} />
          </div>
          <input
            id="udhaar-amt"
            inputMode={minorDigits(currency) > 0 ? "decimal" : "numeric"}
            placeholder="0"
            autoFocus
            value={amountText}
            onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
            className="num w-full bg-transparent text-5xl font-extrabold tracking-tight text-ink placeholder:text-line focus:outline-none"
          />
        </Card>

        {(friends.data ?? []).length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
            {(friends.data ?? []).map((f) => (
              <button
                key={`${f.name}-${f.email ?? ""}`}
                type="button"
                onClick={() => {
                  setName(f.name);
                  setEmail(f.email ?? "");
                  setUserId(f.userId);
                }}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1 text-xs font-bold transition",
                  name === f.name ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted hover:text-ink",
                )}
              >
                {f.name}
              </button>
            ))}
          </div>
        )}

        <Card className="space-y-3.5 p-4">
          <Field label={t("udhaar.who")}>
            <input
              required
              maxLength={80}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setUserId(null);
              }}
              placeholder={t("udhaar.whoPlaceholder")}
              className={inputClass}
            />
          </Field>
          <Field label={t("udhaar.emailOptional")}>
            <input
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setUserId(null);
              }}
              placeholder="friend@example.com"
              className={inputClass}
            />
          </Field>
          <Field label={t("udhaar.note")}>
            <input
              maxLength={240}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("udhaar.notePlaceholder")}
              className={inputClass}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("udhaar.date")}>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
            </Field>
            <Field label={t("udhaar.dueDate")}>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputClass} />
            </Field>
          </div>
        </Card>
      </form>
    </Screen>
  );
}

export function LoanDetail() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const me = useUser();
  const loanQuery = useLoan(id);
  const confirmLoan = useConfirmLoan();
  const rejectLoan = useRejectLoan();
  const updateLoan = useUpdateLoan(id ?? "");
  const addRepayment = useAddRepayment(id ?? "");
  const confirmRepayment = useConfirmRepayment();
  const rejectRepayment = useRejectRepayment();
  const forgive = useForgiveLoan();
  const delLoan = useDeleteLoan();
  const confirmDeleteLoan = useConfirmDeleteLoan();
  const cancelDeleteLoan = useCancelDeleteLoan();
  const revertLoan = useRevertLoan();
  const shareLoanLink = useShareLoanLink();
  const resendLoanConfirm = useResendLoanConfirm();

  const [repayOpen, setRepayOpen] = useState(false);
  const [repayAmountText, setRepayAmountText] = useState("");
  const [repayMethod, setRepayMethod] = useState<PaymentMethod>("upi");
  const [repayNote, setRepayNote] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [editNote, setEditNote] = useState("");
  const [editDueDate, setEditDueDate] = useState("");
  const [confirmForgive, setConfirmForgive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletedState, setDeletedState] = useState<"none" | "draft_undo" | "mutual_done">("none");
  const [mintedUrl, setMintedUrl] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [emailResent, setEmailResent] = useState(false);
  const [repayReference, setRepayReference] = useState("");
  const [repayProofKey, setRepayProofKey] = useState<string | null>(null);
  const [viewRepProofKey, setViewRepProofKey] = useState<string | null>(null);

  const freshToken = params.get("token");
  const initialEmailSent = params.get("emailSent") === "1";
  const confirmLink = mintedUrl ?? (freshToken ? `${window.location.origin}/loan/${freshToken}` : null);

  if (deletedState === "mutual_done") {
    return (
      <Screen back="/friends">
        <Card className="mt-8 space-y-4 p-6 text-center">
          <CheckCircleIcon size={40} weight="duotone" className="mx-auto text-owed-700" />
          <p className="text-base font-extrabold text-ink">{t("udhaar.deleteMutualDone")}</p>
          <PrimaryButton onClick={() => navigate("/friends", { replace: true })}>{t("nav.friends")}</PrimaryButton>
        </Card>
        <ProofPreviewSheet proofKey={viewRepProofKey} onClose={() => setViewRepProofKey(null)} />
    </Screen>
    );
  }

  if (deletedState === "draft_undo" && id) {
    return (
      <Screen back="/friends">
        <Card className="mt-8 space-y-3 p-6 text-center">
          <p className="font-bold text-ink">{t("udhaar.deleteLoan")}</p>
          <PrimaryButton
            onClick={() =>
              revertLoan.mutate(id, {
                onSuccess: () => {
                  setDeletedState("none");
                  void loanQuery.refetch();
                },
              })
            }
          >
            <ClockCounterClockwiseIcon size={18} weight="bold" />
            {t("udhaar.undoDelete")}
          </PrimaryButton>
        </Card>
        <ProofPreviewSheet proofKey={viewRepProofKey} onClose={() => setViewRepProofKey(null)} />
    </Screen>
    );
  }

  if (loanQuery.isPending && !loanQuery.data) return <Screen back="/friends"><Loading /></Screen>;
  if (loanQuery.isError && !loanQuery.data) {
    if (loanQuery.error instanceof ApiError && loanQuery.error.status === 404) {
      return <Screen back="/friends"><p className="px-6 py-16 text-center text-muted">{t("udhaar.noLoans")}</p></Screen>;
    }
    return <Screen back="/friends"><LoadError error={loanQuery.error} onRetry={() => void loanQuery.refetch()} /></Screen>;
  }

  const loan = loanQuery.data;
  const counterpartyName = loan.viewerRole === "lender" ? loan.borrowerName : loan.lenderName;
  const repayAmt = parseAmount(repayAmountText, loan.currency);
  const repayOverLimit = repayAmt !== null && repayAmt > loan.remainingMinor;
  const settledMinor = Math.min(loan.principal, loan.repaidMinor + loan.forgivenMinor);
  const progressPct = loan.principal > 0 ? Math.round((settledMinor / loan.principal) * 100) : 0;

  const isDraftOrRejected = !loan.confirmedByCounterparty || loan.status === "rejected";
  const isUnilateralDeletable = isDraftOrRejected
    ? loan.createdBy === me.id
    : loan.remainingMinor === 0;
  const canRequestOrDelete = isUnilateralDeletable || !loan.deleteRequestedBy;
  const pendingDeleteByMe = Boolean(loan.deleteRequestedBy && loan.deleteRequestedBy === me.id);
  const pendingDeleteByOther = Boolean(loan.deleteRequestedBy && loan.deleteRequestedBy !== me.id);

  const copyConfirmLink = async (url: string) => {
    await navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedToken(true);
    setTimeout(() => setCopiedToken(false), 1800);
  };

  const handleMintAndCopyLink = () => {
    if (confirmLink) {
      void copyConfirmLink(confirmLink);
      return;
    }
    shareLoanLink.mutate(loan.id, {
      onSuccess: (res) => {
        const full = `${window.location.origin}${res.url}`;
        setMintedUrl(full);
        void copyConfirmLink(full);
      },
    });
  };

  return (
    <Screen back="/friends">
      <div className="mb-3 flex items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">
            {loan.viewerRole === "lender"
              ? t("udhaar.roleLent", { name: counterpartyName })
              : t("udhaar.roleBorrowed", { name: counterpartyName })}
          </p>
          <h1 className="truncate text-2xl font-extrabold tracking-tight text-ink">{counterpartyName}</h1>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setEditNote(loan.note ?? "");
              setEditDueDate(loan.dueDate ?? "");
              setEditOpen(true);
            }}
            aria-label={t("udhaar.editDetails")}
            className="inline-flex size-9 items-center justify-center rounded-md border border-line bg-surface text-ink hover:border-ink/40"
          >
            <PencilSimpleIcon size={17} weight="bold" />
          </button>
          {canRequestOrDelete && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label={isUnilateralDeletable ? t("udhaar.deleteLoan") : t("udhaar.requestDelete")}
              className="inline-flex size-9 items-center justify-center rounded-md border border-line bg-surface text-owe-600 hover:bg-owe-50"
            >
              <TrashIcon size={17} weight="bold" />
            </button>
          )}
        </div>
      </div>

      {/* Mutual Deletion Banners */}
      {pendingDeleteByOther && (
        <Card className="mb-4 space-y-3 border-owe-600/50 bg-owe-50 p-4">
          <div className="flex items-start gap-2.5">
            <WarningCircleIcon size={20} weight="fill" className="mt-0.5 shrink-0 text-owe-600" />
            <p className="text-sm font-bold text-ink">
              {t("udhaar.deletePendingThem", { name: counterpartyName })}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={cancelDeleteLoan.isPending}
              onClick={() => cancelDeleteLoan.mutate(loan.id)}
              className="rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-ink"
            >
              {t("udhaar.keepActive")}
            </button>
            <button
              type="button"
              disabled={confirmDeleteLoan.isPending}
              onClick={() =>
                confirmDeleteLoan.mutate(loan.id, {
                  onSuccess: () => setDeletedState("mutual_done"),
                })
              }
              className="rounded-md bg-owe-600 px-3 py-2 text-xs font-bold text-white"
            >
              {t("udhaar.agreeDelete")}
            </button>
          </div>
        </Card>
      )}

      {pendingDeleteByMe && (
        <Card className="mb-4 flex items-center justify-between gap-3 border-saffron-400/60 bg-saffron-100/50 p-3.5">
          <p className="text-xs font-bold text-ink">
            {t("udhaar.deletePendingYou", { name: counterpartyName })}
          </p>
          <button
            type="button"
            disabled={cancelDeleteLoan.isPending}
            onClick={() => cancelDeleteLoan.mutate(loan.id)}
            className="shrink-0 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink"
          >
            {t("udhaar.withdrawDelete")}
          </button>
        </Card>
      )}

      {/* Confirmation banners */}
      {!loan.confirmedByCounterparty && loan.status === "pending_confirm" && loan.canConfirm && (
        <Card className="mb-4 space-y-3 border-saffron-400/60 bg-saffron-100/60 p-4">
          <p className="text-sm font-bold text-ink">
            {t("udhaar.confirmBanner", { creator: counterpartyName })}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={rejectLoan.isPending}
              onClick={() => rejectLoan.mutate(loan.id)}
              className="rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-owe-600"
            >
              {t("udhaar.rejectBtn")}
            </button>
            <button
              type="button"
              disabled={confirmLoan.isPending}
              onClick={() => confirmLoan.mutate(loan.id)}
              className="rounded-md bg-ink px-3 py-2 text-xs font-bold text-canvas"
            >
              {t("udhaar.confirmBtn")}
            </button>
          </div>
        </Card>
      )}

      {!loan.confirmedByCounterparty && loan.status === "pending_confirm" && !loan.canConfirm && (() => {
        const counterpartyEmail = loan.viewerRole === "lender" ? loan.borrowerEmail : loan.lenderEmail;
        return (
          <Card className="mb-4 space-y-2.5 border-saffron-400/50 bg-saffron-100/40 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded bg-saffron-400 px-2 py-0.5 text-[11px] font-extrabold text-zinc-950">
                {t("udhaar.notConfirmed")}
              </span>
              {(emailResent || initialEmailSent) && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-owed-700">
                  <CheckIcon size={12} weight="bold" />
                  {emailResent ? t("udhaar.resendConfirmSent") : t("udhaar.confirmEmailAutoSent")}
                </span>
              )}
            </div>
            <p className="text-xs text-muted">{t("udhaar.confirmHint")}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={shareLoanLink.isPending}
                onClick={handleMintAndCopyLink}
                className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
              >
                {copiedToken ? <CheckIcon size={13} weight="bold" /> : confirmLink ? <CopyIcon size={13} weight="bold" /> : <LinkSimpleIcon size={13} weight="bold" />}
                {copiedToken ? t("udhaar.copiedConfirmLink") : confirmLink ? t("udhaar.shareConfirmLink") : t("udhaar.shareAnytime")}
              </button>
              {counterpartyEmail && (
                <button
                  type="button"
                  disabled={resendLoanConfirm.isPending}
                  onClick={() =>
                    resendLoanConfirm.mutate(loan.id, {
                      onSuccess: () => setEmailResent(true),
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:border-ink/40"
                >
                  <EnvelopeIcon size={13} weight="bold" />
                  {t("udhaar.resendConfirmEmail")}
                </button>
              )}
              {confirmLink && "share" in navigator && (
                <button
                  type="button"
                  onClick={() => void navigator.share({ url: confirmLink, title: t("udhaar.title") }).catch(() => {})}
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink"
                >
                  <ShareNetworkIcon size={13} weight="bold" />
                  {t("trips.share")}
                </button>
              )}
            </div>
          </Card>
        );
      })()}

      <div className="mb-3 empty:hidden">
        <ErrorNote
          error={
            delLoan.error ??
            confirmDeleteLoan.error ??
            cancelDeleteLoan.error ??
            confirmLoan.error ??
            rejectLoan.error ??
            confirmRepayment.error ??
            rejectRepayment.error ??
            resendLoanConfirm.error ??
            forgive.error
          }
        />
      </div>

      {/* Main Balance Card */}
      <Card className="space-y-4 p-4">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-muted">{t("udhaar.remaining")}</p>
            <p
              className={cn(
                "num mt-1 text-4xl font-extrabold",
                loan.remainingMinor === 0
                  ? "text-muted"
                  : loan.viewerRole === "lender"
                    ? "text-owed-700"
                    : "text-owe-600",
              )}
            >
              {formatMoney(loan.remainingMinor, loan.currency, i18n.language)}
            </p>
          </div>
          <span
            className={cn(
              "rounded-md border px-2.5 py-1 text-xs font-bold uppercase",
              loan.status === "settled" || loan.status === "forgiven"
                ? "border-owed-300/40 bg-owed-50 text-owed-700"
                : loan.status === "rejected"
                  ? "border-owe-300/40 bg-owe-50 text-owe-600"
                  : loan.status === "pending_confirm"
                    ? "border-saffron-400/50 bg-saffron-100 text-saffron-700"
                    : "border-line bg-canvas text-ink",
            )}
          >
            {loan.status === "pending_confirm"
              ? t("udhaar.notConfirmed")
              : loan.status === "forgiven"
                ? t("udhaar.forgiven")
                : loan.status === "settled"
                  ? t("udhaar.settled")
                  : loan.status === "rejected"
                    ? t("udhaar.rejected")
                    : t("udhaar.confirmed")}
          </span>
        </div>

        {/* Settlement progress meter */}
        {loan.confirmedByCounterparty && loan.principal > 0 && (
          <div className="space-y-1">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas">
              <div className="h-full rounded-full bg-owed-700 transition-all" style={{ width: `${progressPct}%` }} />
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2 rounded-md border border-line bg-canvas p-3 text-center">
          <div>
            <p className="text-[10px] font-bold uppercase text-muted">{t("publicLoan.principal")}</p>
            <p className="num mt-0.5 text-sm font-extrabold text-ink">{formatMoney(loan.principal, loan.currency, i18n.language)}</p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase text-muted">{t("udhaar.repaid")}</p>
            <p className="num mt-0.5 text-sm font-extrabold text-owed-700">{formatMoney(loan.repaidMinor, loan.currency, i18n.language)}</p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase text-muted">{t("udhaar.forgivenLabel")}</p>
            <p className="num mt-0.5 text-sm font-extrabold text-muted">{formatMoney(loan.forgivenMinor, loan.currency, i18n.language)}</p>
          </div>
        </div>

        <div className="space-y-1 border-t border-line pt-3 text-xs text-muted">
          {loan.note && <p className="font-semibold text-ink">{loan.note}</p>}
          <p>
            {t("udhaar.date")}: {loan.date}
            {loan.dueDate ? ` · ${t("udhaar.dueDate")}: ${loan.dueDate}` : ""}
          </p>
        </div>

        {loan.confirmedByCounterparty && loan.remainingMinor > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setRepayAmountText(amountToText(loan.remainingMinor, loan.currency));
                setRepayOpen(true);
              }}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-ink px-4 py-2.5 text-xs font-bold text-canvas"
            >
              <HandCoinsIcon size={15} weight="bold" />
              {t("udhaar.logRepayment")}
            </button>
            {loan.viewerRole === "lender" && (
              <button
                type="button"
                onClick={() => setConfirmForgive(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-4 py-2.5 text-xs font-bold text-ink hover:border-ink"
              >
                <HandshakeIcon size={15} weight="bold" />
                {t("udhaar.forgiveBtn")}
              </button>
            )}
          </div>
        )}
      </Card>

      {/* Repayments */}
      {loan.repayments.length > 0 && (
        <section>
          <SectionTitle>{t("udhaar.repaid")}</SectionTitle>
          <Card className="divide-y divide-line overflow-hidden">
            {loan.repayments.map((rep) => (
              <div key={rep.id} className="space-y-2 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="num text-base font-extrabold text-ink">
                      {formatMoney(rep.amount, loan.currency, i18n.language)}
                    </p>
                    <p className="text-xs text-muted">
                      {rep.date} · {t(`settle.methods.${rep.method}`)}
                      {rep.reference ? ` · Ref: ${rep.reference}` : ""}
                      {rep.note ? ` · ${rep.note}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {rep.proofKey && (
                      <button
                        type="button"
                        onClick={() => setViewRepProofKey(rep.proofKey!)}
                        className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2 py-0.5 text-[11px] font-bold text-ink hover:border-ink/40"
                      >
                        <ReceiptIcon size={11} weight="bold" />
                        {t("friendsDetail.viewProof")}
                      </button>
                    )}
                    <span
                    className={cn(
                      "rounded px-2 py-0.5 text-[10px] font-bold uppercase",
                      rep.status === "confirmed"
                        ? "bg-owed-50 text-owed-700"
                        : rep.status === "pending"
                          ? "bg-saffron-100 text-saffron-700"
                          : "bg-owe-50 text-owe-600",
                    )}
                  >
                    {rep.status}
                  </span>
                  </div>
                </div>
                {rep.status === "pending" && loan.viewerRole === "lender" && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={rejectRepayment.isPending}
                      onClick={() => rejectRepayment.mutate(rep.id)}
                      className="rounded border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-owe-600"
                    >
                      {t("udhaar.rejectRepayment")}
                    </button>
                    <button
                      type="button"
                      disabled={confirmRepayment.isPending}
                      onClick={() => confirmRepayment.mutate(rep.id)}
                      className="rounded bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
                    >
                      {t("udhaar.confirmRepayment")}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </Card>
        </section>
      )}

      {/* Audit log */}
      {loan.events.length > 0 && (
        <section>
          <SectionTitle>{t("udhaar.history")}</SectionTitle>
          <Card className="divide-y divide-line overflow-hidden">
            {loan.events.map((ev) => (
              <div key={ev.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                <span className="font-semibold text-ink">
                  {ev.actorName} · {ev.type.replaceAll("_", " ")}
                </span>
                <span className="text-muted">{new Date(ev.createdAt).toLocaleDateString()}</span>
              </div>
            ))}
          </Card>
        </section>
      )}

      {/* Log Repayment Sheet */}
      <Sheet open={repayOpen} onClose={() => setRepayOpen(false)} label={t("udhaar.logRepayment")}>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("udhaar.logRepayment")}</h2>
            <button type="button" onClick={() => setRepayOpen(false)} className="text-muted hover:text-ink">
              <XIcon size={18} />
            </button>
          </div>
          <Field label={t("udhaar.amount")}>
            <input
              inputMode={minorDigits(loan.currency) > 0 ? "decimal" : "numeric"}
              value={repayAmountText}
              onChange={(e) => setRepayAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
              className={inputClass}
            />
          </Field>
          {repayOverLimit && <p className="text-xs font-semibold text-owe-600">{t("errors.overpayment_not_allowed")}</p>}
          <div className="grid grid-cols-4 gap-1.5">
            {PAYMENT_METHODS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setRepayMethod(m)}
                className={cn(
                  "rounded-md border py-2 text-xs font-bold",
                  repayMethod === m ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-muted",
                )}
              >
                {t(`settle.methods.${m}`)}
              </button>
            ))}
          </div>
          <Field label={t("settle.referenceLabel")}>
            <input value={repayReference} onChange={(e) => setRepayReference(e.target.value)} className={inputClass} />
          </Field>
          <PaymentProofPicker proofKey={repayProofKey} onChange={setRepayProofKey} disabled={addRepayment.isPending} />
          <Field label={t("udhaar.note")}>
            <input value={repayNote} onChange={(e) => setRepayNote(e.target.value)} className={inputClass} />
          </Field>
          {loan.viewerRole === "borrower" && (
            <p className="text-xs text-muted">{t("udhaar.repaymentPending")}</p>
          )}
          <ErrorNote error={addRepayment.error} />
          <PrimaryButton
            disabled={!repayAmt || repayOverLimit || addRepayment.isPending}
            onClick={() =>
              addRepayment.mutate(
                {
                  amount: repayAmt!,
                  date: todayIso(),
                  method: repayMethod,
                  reference: repayReference.trim() || null,
                  proofKey: repayProofKey,
                  note: repayNote.trim() || null,
                },
                {
                  onSuccess: () => {
                    setRepayOpen(false);
                    setRepayNote("");
                    setRepayReference("");
                    setRepayProofKey(null);
                  },
                },
              )
            }
          >
            {t("common.save")}
          </PrimaryButton>
        </div>
      </Sheet>

      {/* Edit Note / Due Date / Principal (if unconfirmed) Sheet */}
      <Sheet open={editOpen} onClose={() => setEditOpen(false)} label={t("udhaar.editDetails")}>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            updateLoan.mutate(
              { note: editNote.trim() || null, dueDate: editDueDate || null },
              { onSuccess: () => setEditOpen(false) },
            );
          }}
          className="space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("udhaar.editDetails")}</h2>
            <button type="button" onClick={() => setEditOpen(false)} className="text-muted hover:text-ink">
              <XIcon size={18} />
            </button>
          </div>
          <Field label={t("udhaar.note")}>
            <input value={editNote} onChange={(e) => setEditNote(e.target.value)} className={inputClass} />
          </Field>
          <Field label={t("udhaar.dueDate")}>
            <input type="date" value={editDueDate} onChange={(e) => setEditDueDate(e.target.value)} className={inputClass} />
          </Field>
          <ErrorNote error={updateLoan.error} />
          <PrimaryButton type="submit" disabled={updateLoan.isPending}>
            {t("common.save")}
          </PrimaryButton>
        </form>
      </Sheet>

      <ConfirmSheet
        open={confirmForgive}
        onClose={() => setConfirmForgive(false)}
        title={t("udhaar.forgiveConfirm", { amount: formatMoney(loan.remainingMinor, loan.currency, i18n.language) })}
        onConfirm={() => forgive.mutate(loan.id)}
      />

      <ConfirmSheet
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={
          isUnilateralDeletable
            ? t("udhaar.deleteLoanConfirm")
            : t("udhaar.deleteRequestConfirm", { name: counterpartyName })
        }
        onConfirm={() =>
          delLoan.mutate(loan.id, {
            onSuccess: (res) => {
              setConfirmDelete(false);
              if (!res.pendingMutualDelete) {
                setDeletedState(isUnilateralDeletable ? "draft_undo" : "mutual_done");
              }
            },
            onError: () => setConfirmDelete(false),
          })
        }
      />
      <ProofPreviewSheet proofKey={viewRepProofKey} onClose={() => setViewRepProofKey(null)} />
    </Screen>
  );
}

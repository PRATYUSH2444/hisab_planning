import {
  ApiError,
  useAddRepayment,
  useConfirmLoan,
  useConfirmRepayment,
  useCreateLoan,
  useDeleteLoan,
  useForgiveLoan,
  useFriends,
  useLoan,
  useRejectLoan,
  useRejectRepayment,
  useRevertLoan,
  useUser,
} from "@hisab/api-client";
import { PAYMENT_METHODS, type PaymentMethod } from "@hisab/contracts";
import { amountToText, formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  CheckIcon,
  ClockCounterClockwiseIcon,
  CopyIcon,
  HandCoinsIcon,
  HandshakeIcon,
  ShareNetworkIcon,
  TrashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { Field, Segmented, inputClass } from "../components/controls";
import { ConfirmSheet, ErrorNote, LoadError, Loading, Sheet } from "../components/feedback";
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
          navigate(`/loans/${res.id}?token=${encodeURIComponent(res.confirmToken)}`, { replace: true });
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
          <PrimaryButton disabled={!valid} onClick={() => document.getElementById("udhaar-form")?.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }))}>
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
  const loanQuery = useLoan(id);
  const confirmLoan = useConfirmLoan();
  const rejectLoan = useRejectLoan();
  const addRepayment = useAddRepayment(id ?? "");
  const confirmRepayment = useConfirmRepayment();
  const rejectRepayment = useRejectRepayment();
  const forgive = useForgiveLoan();
  const delLoan = useDeleteLoan();
  const revertLoan = useRevertLoan();

  const [repayOpen, setRepayOpen] = useState(false);
  const [repayAmountText, setRepayAmountText] = useState("");
  const [repayMethod, setRepayMethod] = useState<PaymentMethod>("upi");
  const [repayNote, setRepayNote] = useState("");
  const [confirmForgive, setConfirmForgive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletedUndo, setDeletedUndo] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);

  const freshToken = params.get("token");
  const confirmLink = freshToken ? `${window.location.origin}/loan/${freshToken}` : null;

  if (deletedUndo && id) {
    return (
      <Screen back="/friends">
        <Card className="mt-8 space-y-3 p-6 text-center">
          <p className="font-bold text-ink">{t("udhaar.deleteLoan")}</p>
          <PrimaryButton
            onClick={() =>
              revertLoan.mutate(id, {
                onSuccess: () => {
                  setDeletedUndo(false);
                  void loanQuery.refetch();
                },
              })
            }
          >
            <ClockCounterClockwiseIcon size={18} weight="bold" />
            {t("udhaar.undoDelete")}
          </PrimaryButton>
        </Card>
      </Screen>
    );
  }

  if (loanQuery.isPending) return <Screen back="/friends"><Loading /></Screen>;
  if (loanQuery.isError) {
    if (loanQuery.error instanceof ApiError && loanQuery.error.status === 404) {
      return <Screen back="/friends"><p className="px-6 py-16 text-center text-muted">{t("udhaar.noLoans")}</p></Screen>;
    }
    return <Screen back="/friends"><LoadError error={loanQuery.error} onRetry={() => void loanQuery.refetch()} /></Screen>;
  }

  const loan = loanQuery.data;
  const counterpartyName = loan.viewerRole === "lender" ? loan.borrowerName : loan.lenderName;
  const repayAmt = parseAmount(repayAmountText, loan.currency);
  const repayOverLimit = repayAmt !== null && repayAmt > loan.remainingMinor;

  const copyConfirmLink = async () => {
    if (!confirmLink) return;
    await navigator.clipboard?.writeText(confirmLink).catch(() => {});
    setCopiedToken(true);
    setTimeout(() => setCopiedToken(false), 1800);
  };

  return (
    <Screen back="/friends">
      <div className="mb-3 flex items-center justify-between px-1">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-muted">
            {loan.lenderName} → {loan.borrowerName}
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">{counterpartyName}</h1>
        </div>
        <button
          type="button"
          onClick={() => setConfirmDelete(true)}
          aria-label={t("udhaar.deleteLoan")}
          className="inline-flex size-9 items-center justify-center rounded-md text-owe-600 hover:bg-owe-50"
        >
          <TrashIcon size={19} weight="bold" />
        </button>
      </div>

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

      {!loan.confirmedByCounterparty && loan.status === "pending_confirm" && !loan.canConfirm && (
        <Card className="mb-4 space-y-2.5 border-saffron-400/50 bg-saffron-100/40 p-4">
          <div className="flex items-center gap-2">
            <span className="rounded bg-saffron-400 px-2 py-0.5 text-[11px] font-extrabold text-zinc-950">
              {t("udhaar.notConfirmed")}
            </span>
          </div>
          <p className="text-xs text-muted">{t("udhaar.confirmHint")}</p>
          {confirmLink && (
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={copyConfirmLink}
                className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
              >
                {copiedToken ? <CheckIcon size={13} weight="bold" /> : <CopyIcon size={13} weight="bold" />}
                {copiedToken ? t("udhaar.copiedConfirmLink") : t("udhaar.shareConfirmLink")}
              </button>
              {"share" in navigator && (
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
          )}
        </Card>
      )}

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
          <span className="rounded-md border border-line bg-canvas px-2.5 py-1 text-xs font-bold uppercase text-ink">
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

        {(loan.note || loan.dueDate) && (
          <div className="space-y-1 border-t border-line pt-3 text-xs text-muted">
            {loan.note && <p className="font-semibold text-ink">{loan.note}</p>}
            <p>
              {t("udhaar.date")}: {loan.date}
              {loan.dueDate ? ` · ${t("udhaar.dueDate")}: ${loan.dueDate}` : ""}
            </p>
          </div>
        )}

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
                      {rep.note ? ` · ${rep.note}` : ""}
                    </p>
                  </div>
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
                {rep.status === "pending" && loan.viewerRole === "lender" && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => rejectRepayment.mutate(rep.id)}
                      className="rounded border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-owe-600"
                    >
                      {t("udhaar.rejectRepayment")}
                    </button>
                    <button
                      type="button"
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
                { amount: repayAmt!, date: todayIso(), method: repayMethod, note: repayNote.trim() || null },
                { onSuccess: () => { setRepayOpen(false); setRepayNote(""); } },
              )
            }
          >
            {t("common.save")}
          </PrimaryButton>
        </div>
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
        title={t("udhaar.deleteLoanConfirm")}
        onConfirm={() =>
          delLoan.mutate(loan.id, {
            onSuccess: () => {
              setDeletedUndo(true);
            },
            onError: () => navigate("/friends"),
          })
        }
      />
    </Screen>
  );
}

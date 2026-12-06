import {
  fetchSignedReceiptUrl,
  useAddKittyEntry,
  useAdvanceTurn,
  useCreateRecurringBill,
  useCreateTurnTracker,
  useDeleteKittyEntry,
  useDeleteRecurringBill,
  useDeleteTurnTracker,
  useKitty,
  usePostRecurringBill,
  useRecurringBills,
  useRefundAllKitty,
  useToggleRecurringBill,
  useTurnTrackers,
  useUpdateRecurringBill,
  useUpdateTurnTracker,
  useWrapup,
} from "@hisab/api-client";
import { CATEGORIES, type Category, type TripDetail } from "@hisab/contracts";
import { amountToText, buildWhatsAppUrl, formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  ArrowsClockwiseIcon,
  CalendarCheckIcon,
  CheckIcon,
  CopyIcon,
  PauseIcon,
  PencilSimpleIcon,
  PiggyBankIcon,
  PlayIcon,
  PlusIcon,
  ReceiptIcon,
  ShareNetworkIcon,
  TrashIcon,
  VaultIcon,
  WhatsappLogoIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { inputClass } from "./controls";
import { ErrorNote, LoadError, Loading, Sheet } from "./feedback";
import { Card, PrimaryButton } from "./Screen";
import { cn, todayIso } from "../lib/format";

export type GroupToolMode = "recurring" | "turns" | "kitty" | "wrapup" | "vault" | null;

export function GroupToolsSheet({
  trip,
  mode,
  onClose,
}: {
  trip: TripDetail;
  mode: GroupToolMode;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const memberMap = new Map(trip.members.map((m) => [m.id, m.name]));
  const nameOf = (id: string) => (id === trip.myMemberId ? t("common.you") : memberMap.get(id) ?? "?");

  // Recurring state
  const recurring = useRecurringBills(mode === "recurring" ? trip.id : undefined);
  const createRec = useCreateRecurringBill(trip.id);
  const updateRec = useUpdateRecurringBill(trip.id);
  const postRec = usePostRecurringBill(trip.id);
  const toggleRec = useToggleRecurringBill(trip.id);
  const deleteRec = useDeleteRecurringBill(trip.id);
  const [editingRecId, setEditingRecId] = useState<string | null>(null);
  const [recTitle, setRecTitle] = useState("");
  const [recAmtText, setRecAmtText] = useState("");
  const [recCategory, setRecCategory] = useState<Category>("utilities");
  const [recCadence, setRecCadence] = useState<"monthly" | "weekly">("monthly");
  const [recVar, setRecVar] = useState(false);
  const [recDue, setRecDue] = useState(todayIso());
  const [recPaidBy, setRecPaidBy] = useState(trip.myMemberId);
  const [postVarId, setPostVarId] = useState<string | null>(null);
  const [postVarAmt, setPostVarAmt] = useState("");

  // Turn tracker state
  const turns = useTurnTrackers(mode === "turns" ? trip.id : undefined);
  const createTurn = useCreateTurnTracker(trip.id);
  const updateTurn = useUpdateTurnTracker(trip.id);
  const advanceTurn = useAdvanceTurn(trip.id);
  const deleteTurn = useDeleteTurnTracker(trip.id);
  const [editingTurnId, setEditingTurnId] = useState<string | null>(null);
  const [turnTitle, setTurnTitle] = useState("");
  const [turnMembers, setTurnMembers] = useState<Set<string>>(() => new Set(trip.members.map((m) => m.id)));

  // Kitty state
  const kitty = useKitty(mode === "kitty" ? trip.id : undefined);
  const addKitty = useAddKittyEntry(trip.id);
  const refundAll = useRefundAllKitty(trip.id);
  const delKitty = useDeleteKittyEntry(trip.id);
  const [kittyMember, setKittyMember] = useState(trip.myMemberId);
  const [kittyHolder, setKittyHolder] = useState(trip.kittyEntries?.[0]?.holderMemberId ?? trip.myMemberId);
  const [kittyAmtText, setKittyAmtText] = useState("");
  const [kittyNote, setKittyNote] = useState("");

  // Wrapup state
  const wrapup = useWrapup(trip.id, mode === "wrapup");
  const [wrapupCopied, setWrapupCopied] = useState(false);

  // Vault signed photo viewer
  const [vaultPhoto, setVaultPhoto] = useState<string | null>(null);
  const [vaultLoading, setVaultLoading] = useState(false);

  const pinnedExpenses = trip.expenses.filter((e) => e.receiptKey && e.pinTag);

  const handleAddRecurring = (e: FormEvent) => {
    e.preventDefault();
    const parsedAmt = recAmtText.trim() ? parseAmount(recAmtText, trip.currency) : null;
    if (!recTitle.trim()) return;
    if (!recVar && (!parsedAmt || parsedAmt <= 0)) return;
    const payload = {
      title: recTitle.trim(),
      category: recCategory,
      currency: trip.currency,
      amount: recVar ? null : parsedAmt,
      isVariable: recVar,
      cadence: recCadence,
      dayOfPeriod: Number(recDue.slice(8, 10)) || 1,
      paidByMember: recPaidBy,
      memberIds: trip.members.map((m) => m.id),
      nextDueDate: recDue,
    };
    const onDone = () => {
      setEditingRecId(null);
      setRecTitle("");
      setRecAmtText("");
    };
    if (editingRecId) {
      updateRec.mutate({ id: editingRecId, patch: payload }, { onSuccess: onDone });
    } else {
      createRec.mutate(payload, { onSuccess: onDone });
    }
  };

  const handleAddTurn = (e: FormEvent) => {
    e.preventDefault();
    const list = trip.members.map((m) => m.id).filter((id) => turnMembers.has(id));
    if (!turnTitle.trim() || list.length < 2) return;
    const onDone = () => {
      setEditingTurnId(null);
      setTurnTitle("");
    };
    if (editingTurnId) {
      updateTurn.mutate({ id: editingTurnId, patch: { title: turnTitle.trim(), memberIds: list } }, { onSuccess: onDone });
    } else {
      createTurn.mutate({ title: turnTitle.trim(), memberIds: list }, { onSuccess: onDone });
    }
  };

  const handleAddKitty = (e: FormEvent) => {
    e.preventDefault();
    const amt = parseAmount(kittyAmtText, trip.currency);
    if (!amt) return;
    const holder = kitty.data?.holderMemberId ?? kittyHolder;
    addKitty.mutate(
      {
        memberId: kittyMember,
        holderMemberId: holder,
        currency: trip.currency,
        amount: amt,
        kind: "deposit",
        note: kittyNote.trim() || null,
        date: todayIso(),
      },
      {
        onSuccess: () => {
          setKittyAmtText("");
          setKittyNote("");
        },
      },
    );
  };

  return (
    <Sheet open={mode !== null} onClose={onClose} label={trip.name}>
      {/* RECURRING FLAT & BIJLI AUTOPILOT */}
      {mode === "recurring" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-extrabold">
                <CalendarCheckIcon size={20} weight="duotone" className="text-saffron-400" />
                {t("phase5.recurringTitle")}
              </h2>
              <p className="text-xs text-muted">{t("phase5.recurringSub")}</p>
            </div>
            <button type="button" onClick={onClose} className="text-muted hover:text-ink"><XIcon size={18} /></button>
          </div>

          {recurring.isPending ? (
            <Loading />
          ) : (recurring.data ?? []).length === 0 ? (
            <p className="rounded-md border border-line bg-canvas p-4 text-center text-xs text-muted">
              {t("phase5.recurringEmpty")}
            </p>
          ) : (
            <Card className="divide-y divide-line overflow-hidden">
              {(recurring.data ?? []).map((bill) => (
                <div key={bill.id} className="space-y-2 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-ink">
                        {bill.title}
                        {bill.paused && <span className="ml-2 rounded bg-line px-1.5 py-0.5 text-[10px]">{t("phase5.paused")}</span>}
                      </p>
                      <p className="text-xs text-muted">
                        {bill.isVariable ? t("phase5.variableLabel") : bill.amount ? formatMoney(bill.amount, bill.currency, lang) : ""} ·{" "}
                        {t(bill.cadence === "monthly" ? "phase5.cadenceMonthly" : "phase5.cadenceWeekly")} ·{" "}
                        {t("phase5.nextDue", { date: bill.nextDueDate })} · {nameOf(bill.paidByMember)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRecId(bill.id);
                          setRecTitle(bill.title);
                          setRecAmtText(bill.amount ? amountToText(bill.amount, bill.currency) : "");
                          setRecCategory(bill.category);
                          setRecCadence(bill.cadence);
                          setRecVar(bill.isVariable);
                          setRecDue(bill.nextDueDate);
                          setRecPaidBy(bill.paidByMember);
                        }}
                        aria-label={t("phase5.recurringEdit")}
                        className="rounded border border-line p-1.5 text-ink hover:border-ink"
                      >
                        <PencilSimpleIcon size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleRec.mutate({ id: bill.id, paused: !bill.paused })}
                        aria-label={bill.paused ? t("phase5.resume") : t("phase5.pause")}
                        className="rounded border border-line p-1.5 text-ink hover:border-ink"
                      >
                        {bill.paused ? <PlayIcon size={13} /> : <PauseIcon size={13} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteRec.mutate(bill.id)}
                        className="rounded border border-line p-1.5 text-owe-600 hover:bg-owe-50"
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                  </div>
                  {postVarId === bill.id ? (
                    <div className="flex gap-2">
                      <input
                        inputMode={minorDigits(bill.currency) > 0 ? "decimal" : "numeric"}
                        value={postVarAmt}
                        onChange={(e) => setPostVarAmt(e.target.value.replace(/[^\d.,]/g, ""))}
                        placeholder={t("expense.amount")}
                        className={cn(inputClass, "py-1.5 text-xs")}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const amt = parseAmount(postVarAmt, bill.currency);
                          if (!amt) return;
                          postRec.mutate({ id: bill.id, amount: amt }, { onSuccess: () => setPostVarId(null) });
                        }}
                        className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
                      >
                        {t("common.save")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (bill.isVariable || !bill.amount) {
                          setPostVarId(bill.id);
                          setPostVarAmt("");
                        } else {
                          postRec.mutate({ id: bill.id });
                        }
                      }}
                      className="rounded border border-line bg-canvas px-2.5 py-1 text-[11px] font-bold text-ink hover:border-ink"
                    >
                      {t("phase5.postNow")}
                    </button>
                  )}
                </div>
              ))}
            </Card>
          )}

          <form onSubmit={handleAddRecurring} className="space-y-3 rounded-card border border-line bg-canvas p-3.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-extrabold uppercase tracking-wider text-muted">
                {editingRecId ? t("phase5.recurringEdit") : t("phase5.recurringAdd")}
              </p>
              {editingRecId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingRecId(null);
                    setRecTitle("");
                    setRecAmtText("");
                  }}
                  className="text-xs font-bold text-muted hover:text-ink"
                >
                  {t("common.cancel")}
                </button>
              )}
            </div>
            <input
              required
              value={recTitle}
              onChange={(e) => setRecTitle(e.target.value)}
              placeholder="Wi-Fi, Bai, Bijli Bill, Netflix…"
              className={inputClass}
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                inputMode={minorDigits(trip.currency) > 0 ? "decimal" : "numeric"}
                required={!recVar}
                value={recAmtText}
                onChange={(e) => setRecAmtText(e.target.value.replace(/[^\d.,]/g, ""))}
                placeholder={`${trip.currency} ${t("expense.amount")}`}
                className={inputClass}
              />
              <select value={recCadence} onChange={(e) => setRecCadence(e.target.value as "monthly" | "weekly")} className={inputClass}>
                <option value="monthly">{t("phase5.cadenceMonthly")}</option>
                <option value="weekly">{t("phase5.cadenceWeekly")}</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={recPaidBy} onChange={(e) => setRecPaidBy(e.target.value)} className={inputClass}>
                {trip.members.map((m) => (
                  <option key={m.id} value={m.id}>{nameOf(m.id)}</option>
                ))}
              </select>
              <input type="date" value={recDue} onChange={(e) => setRecDue(e.target.value)} className={inputClass} />
            </div>
            <select value={recCategory} onChange={(e) => setRecCategory(e.target.value as Category)} className={inputClass}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{t(`categories.${c}`)}</option>)}
            </select>
            <label className="flex items-center gap-2 text-xs font-semibold text-ink">
              <input type="checkbox" checked={recVar} onChange={(e) => setRecVar(e.target.checked)} className="size-4 accent-ink" />
              {recVar ? t("phase5.recurringVariable") : t("phase5.recurringFixed")}
            </label>
            <ErrorNote error={createRec.error ?? updateRec.error ?? postRec.error ?? toggleRec.error ?? deleteRec.error} />
            <PrimaryButton type="submit" disabled={!recTitle.trim() || (!recVar && !recAmtText.trim()) || createRec.isPending || updateRec.isPending}>
              <PlusIcon size={16} weight="bold" />
              {editingRecId ? t("common.save") : t("phase5.recurringAdd")}
            </PrimaryButton>
          </form>
        </div>
      )}

      {/* BAARI / TURN TRACKER */}
      {mode === "turns" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-extrabold">
                <ArrowsClockwiseIcon size={20} weight="duotone" className="text-saffron-400" />
                {t("phase5.turnsTitle")}
              </h2>
              <p className="text-xs text-muted">{t("phase5.turnsSub")}</p>
            </div>
            <button type="button" onClick={onClose} className="text-muted hover:text-ink"><XIcon size={18} /></button>
          </div>

          {turns.isPending ? (
            <Loading />
          ) : (turns.data ?? []).length === 0 ? (
            <p className="rounded-md border border-line bg-canvas p-4 text-center text-xs text-muted">{t("phase5.turnsEmpty")}</p>
          ) : (
            <Card className="divide-y divide-line overflow-hidden">
              {(turns.data ?? []).map((tr) => (
                <div key={tr.id} className="flex items-center justify-between gap-3 p-3.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-extrabold text-ink">{tr.title}</p>
                    <p className="text-xs font-bold text-saffron-700">
                      {t("phase5.nextTurn", { name: nameOf(tr.currentMemberId) })}
                    </p>
                    {tr.lastDoneBy && (
                      <p className="text-[11px] text-muted">{t("phase5.lastTurn", { name: nameOf(tr.lastDoneBy) })}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={advanceTurn.isPending}
                      onClick={() => advanceTurn.mutate(tr.id)}
                      className="rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas hover:opacity-90"
                    >
                      {t("phase5.passTurn")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTurnId(tr.id);
                        setTurnTitle(tr.title);
                        setTurnMembers(new Set(tr.memberIds));
                      }}
                      aria-label={t("phase5.turnsEdit")}
                      className="rounded border border-line p-1.5 text-ink hover:border-ink"
                    >
                      <PencilSimpleIcon size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteTurn.mutate(tr.id)}
                      className="rounded border border-line p-1.5 text-owe-600"
                    >
                      <TrashIcon size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </Card>
          )}

          <form onSubmit={handleAddTurn} className="space-y-3 rounded-card border border-line bg-canvas p-3.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-extrabold uppercase tracking-wider text-muted">
                {editingTurnId ? t("phase5.turnsEdit") : t("phase5.turnsAdd")}
              </p>
              {editingTurnId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingTurnId(null);
                    setTurnTitle("");
                  }}
                  className="text-xs font-bold text-muted hover:text-ink"
                >
                  {t("common.cancel")}
                </button>
              )}
            </div>
            <input
              required
              value={turnTitle}
              onChange={(e) => setTurnTitle(e.target.value)}
              placeholder="20L Water Can, Milk / Bread, Garbage…"
              className={inputClass}
            />
            <div className="flex flex-wrap gap-1.5">
              {trip.members.map((m) => {
                const active = turnMembers.has(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      const next = new Set(turnMembers);
                      if (active && next.size > 2) next.delete(m.id);
                      else next.add(m.id);
                      setTurnMembers(next);
                    }}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-xs font-bold",
                      active ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted",
                    )}
                  >
                    {nameOf(m.id)}
                  </button>
                );
              })}
            </div>
            <ErrorNote error={createTurn.error ?? updateTurn.error ?? advanceTurn.error ?? deleteTurn.error} />
            <PrimaryButton type="submit" disabled={!turnTitle.trim() || createTurn.isPending || updateTurn.isPending}>
              {editingTurnId ? t("common.save") : t("phase5.turnsAdd")}
            </PrimaryButton>
          </form>
        </div>
      )}

      {/* SQUAD GULLAK / KITTY POT */}
      {mode === "kitty" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-extrabold">
                <PiggyBankIcon size={20} weight="duotone" className="text-saffron-400" />
                {t("phase5.kittyTitle")}
              </h2>
              <p className="text-xs text-muted">{t("phase5.kittySub")}</p>
            </div>
            <button type="button" onClick={onClose} className="text-muted hover:text-ink"><XIcon size={18} /></button>
          </div>

          {kitty.isPending ? (
            <Loading />
          ) : (
            <>
              {Object.entries(kitty.data?.totalsByCurrency ?? {}).map(([cur, stats]) => (
                <Card key={cur} className="space-y-3 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-[11px] font-bold uppercase text-muted">{t("phase5.kittyInPot")}</p>
                      <p className="num text-3xl font-extrabold text-ink">{formatMoney(stats.remaining, cur, lang)}</p>
                    </div>
                    {stats.remaining > 0 && (
                      <button
                        type="button"
                        disabled={refundAll.isPending}
                        onClick={() => refundAll.mutate(cur)}
                        className="rounded-md bg-ink px-3 py-2 text-xs font-bold text-canvas"
                      >
                        {t("phase5.kittyReturnAll")}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 border-t border-line pt-2 text-xs text-muted">
                    <span>{t("phase5.kittyDeposited")}: <strong className="num text-ink">{formatMoney(stats.deposited, cur, lang)}</strong></span>
                    <span>{t("phase5.kittySpent")}: <strong className="num text-ink">{formatMoney(stats.spent, cur, lang)}</strong></span>
                  </div>
                </Card>
              ))}

              <form onSubmit={handleAddKitty} className="space-y-3 rounded-card border border-line bg-canvas p-3.5">
                <p className="text-xs font-extrabold uppercase tracking-wider text-muted">{t("phase5.kittyAdd")}</p>
                <div className="grid grid-cols-2 gap-2">
                  <select value={kittyMember} onChange={(e) => setKittyMember(e.target.value)} className={inputClass}>
                    {trip.members.map((m) => (
                      <option key={m.id} value={m.id}>{nameOf(m.id)}</option>
                    ))}
                  </select>
                  <select
                    value={kitty.data?.holderMemberId ?? kittyHolder}
                    disabled={Boolean(kitty.data?.holderMemberId)}
                    onChange={(e) => setKittyHolder(e.target.value)}
                    className={inputClass}
                  >
                    {trip.members.map((m) => (
                      <option key={m.id} value={m.id}>{t("phase5.kittyHolder")}: {nameOf(m.id)}</option>
                    ))}
                  </select>
                </div>
                <input
                  required
                  inputMode={minorDigits(trip.currency) > 0 ? "decimal" : "numeric"}
                  value={kittyAmtText}
                  onChange={(e) => setKittyAmtText(e.target.value.replace(/[^\d.,]/g, ""))}
                  placeholder={`${trip.currency} ${t("expense.amount")}`}
                  className={inputClass}
                />
                <input value={kittyNote} onChange={(e) => setKittyNote(e.target.value)} placeholder={t("udhaar.note")} className={inputClass} />
                <PrimaryButton type="submit" disabled={!kittyAmtText.trim() || addKitty.isPending}>
                  {t("phase5.kittyAdd")}
                </PrimaryButton>
              </form>

              {(kitty.data?.entries ?? []).length > 0 ? (
                <Card className="divide-y divide-line overflow-hidden">
                  {(kitty.data?.entries ?? []).map((k) => (
                    <div key={k.id} className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                      <div>
                        <p className="font-bold text-ink">
                          {nameOf(k.memberId)} → {nameOf(k.holderMemberId)} ({k.kind})
                        </p>
                        <p className="text-muted">{k.date}{k.note ? ` · ${k.note}` : ""}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={cn("num font-extrabold", k.kind === "deposit" ? "text-owed-700" : "text-muted")}>
                          {formatMoney(k.amount, k.currency, lang)}
                        </span>
                        <button type="button" onClick={() => delKitty.mutate(k.id)} className="text-owe-600"><TrashIcon size={13} /></button>
                      </div>
                    </div>
                  ))}
                </Card>
              ) : (
                <p className="text-center text-xs text-muted">{t("phase5.kittyEmpty")}</p>
              )}
            </>
          )}
        </div>
      )}

      {/* HISAB WRAP-UP SUMMARY */}
      {mode === "wrapup" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-extrabold">{t("phase5.wrapupTitle")}</h2>
              <p className="text-xs text-muted">{t("phase5.wrapupSub")}</p>
            </div>
            <button type="button" onClick={onClose} className="text-muted hover:text-ink"><XIcon size={18} /></button>
          </div>
          {wrapup.isPending ? (
            <Loading />
          ) : wrapup.isError ? (
            <LoadError error={wrapup.error} onRetry={() => void wrapup.refetch()} />
          ) : wrapup.data ? (
            <>
              <pre className="whitespace-pre-wrap rounded-card border border-line bg-canvas p-4 font-sans text-sm leading-relaxed text-ink">
                {wrapup.data.shareText}
              </pre>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard?.writeText(wrapup.data.shareText).catch(() => {});
                    setWrapupCopied(true);
                    setTimeout(() => setWrapupCopied(false), 1800);
                  }}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md border border-line bg-canvas px-4 text-sm font-bold text-ink"
                >
                  {wrapupCopied ? <CheckIcon size={17} className="text-owed-700" /> : <CopyIcon size={17} />}
                  {wrapupCopied ? t("phase5.wrapupCopied") : t("phase5.wrapupCopy")}
                </button>
                <PrimaryButton
                  onClick={() => window.open(buildWhatsAppUrl(wrapup.data.shareText), "_blank", "noopener,noreferrer")}
                >
                  <WhatsappLogoIcon size={18} weight="bold" />
                  {t("phase5.wrapupWhatsapp")}
                </PrimaryButton>
              </div>
              {"share" in navigator && (
                <button
                  type="button"
                  onClick={() => void navigator.share({ text: wrapup.data.shareText, title: wrapup.data.tripName }).catch(() => {})}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md border border-line py-2.5 text-xs font-bold text-ink"
                >
                  <ShareNetworkIcon size={15} />
                  {t("trips.share")}
                </button>
              )}
            </>
          ) : null}
        </div>
      )}

      {/* BILL & WARRANTY VAULT */}
      {mode === "vault" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-extrabold">
                <VaultIcon size={20} weight="duotone" className="text-saffron-400" />
                {t("phase5.vaultTitle")}
              </h2>
              <p className="text-xs text-muted">{t("phase5.vaultSub")}</p>
            </div>
            <button type="button" onClick={onClose} className="text-muted hover:text-ink"><XIcon size={18} /></button>
          </div>
          {pinnedExpenses.length === 0 ? (
            <p className="rounded-md border border-line bg-canvas p-5 text-center text-xs text-muted">
              {t("phase5.vaultEmpty")}
            </p>
          ) : (
            <Card className="divide-y divide-line overflow-hidden">
              {pinnedExpenses.map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-3 p-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-saffron-100 px-1.5 py-0.5 text-[10px] font-bold text-saffron-700">
                        {t(`phase5.pins.${e.pinTag!}`)}
                      </span>
                      <p className="truncate text-sm font-bold text-ink">{e.description}</p>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {e.date} · {formatMoney(e.amount, e.currency, lang)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!e.receiptKey) return;
                      setVaultLoading(true);
                      try {
                        const res = await fetchSignedReceiptUrl(e.receiptKey);
                        setVaultPhoto(res.url);
                      } finally {
                        setVaultLoading(false);
                      }
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-bold text-ink hover:border-ink"
                  >
                    <ReceiptIcon size={14} weight="bold" className="text-saffron-400" />
                    {t("friends.viewBillPhoto")}
                  </button>
                </div>
              ))}
            </Card>
          )}
          {vaultLoading && <Loading />}
          {vaultPhoto && (
            <div className="space-y-2 rounded-md border border-line bg-canvas p-2">
              <img src={vaultPhoto} alt={t("friends.billPhoto")} className="max-h-80 w-full object-contain" />
              <button type="button" onClick={() => setVaultPhoto(null)} className="w-full py-1 text-xs font-bold text-muted">
                {t("common.close")}
              </button>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}

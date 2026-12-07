import {
  ApiError,
  netShare,
  tripLedger,
  useAddItinerary,
  useAddMember,
  useAiChat,
  useDeleteItinerary,
  useDeleteSettlement,
  useDeleteTrip,
  useFriends,
  useKitty,
  useLeaveTrip,
  useMoveOutMember,
  useRecurringBills,
  useRemoveMember,
  useRotateInvite,
  useTrip,
  useTurnTrackers,
  useUpdateItinerary,
  useUpdateMember,
  useUpdateTrip,
} from "@hisab/api-client";
import { ITINERARY_TYPES, type AiCard, type Expense, type GroupType, type ItineraryType, type Member, type MoveOutResult, type Settlement, type TripDetail as Trip } from "@hisab/contracts";
import { GROUP_TYPES } from "@hisab/contracts";
import { amountToText, formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  ArrowRightIcon,
  ArrowsClockwiseIcon,
  ArrowsLeftRightIcon,
  CalendarCheckIcon,
  CheckIcon,
  CompassIcon,
  CopyIcon,
  DoorOpenIcon,
  DotsThreeOutlineIcon,
  DownloadSimpleIcon,
  MapPinIcon,
  PaperPlaneRightIcon,
  PencilSimpleIcon,
  PhoneIcon,
  PiggyBankIcon,
  PlusIcon,
  PrinterIcon,
  ReceiptIcon,
  ShareNetworkIcon,
  SparkleIcon,
  TrashIcon,
  UserPlusIcon,
  VaultIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { Avatar, AvatarStack } from "../components/Avatar";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { Field, Segmented, Switch, inputClass } from "../components/controls";
import { ConfirmSheet, EmptyState, ErrorNote, LoadError, Loading, ProofPreviewSheet, Sheet, showSnackbar } from "../components/feedback";
import { GroupToolsSheet, type GroupToolMode } from "../components/GroupToolsSheet";
import { CategoryIcon, GroupIcon } from "../components/icons";
import { Money, useMoney } from "../components/Money";
import { PlaceCard } from "../components/PlaceCard";
import { Card, PrimaryButton, Screen } from "../components/Screen";
import { buildWhatsAppShareUrl, cn, firstName, formatDateRange, formatDay, formatMonth } from "../lib/format";

export function useMemberName(trip: Trip) {
  const { t } = useTranslation();
  const byId = new Map(trip.members.map((m) => [m.id, m]));
  return (id: string) => (id === trip.myMemberId ? t("common.you") : firstName(byId.get(id)?.name ?? "?"));
}

function DateStack({ iso }: { iso: string }) {
  const { i18n } = useTranslation();
  const [day, month] = formatDay(iso, i18n.language).split(" ");
  return (
    <span className="w-10 shrink-0 rounded border border-line bg-canvas px-1 py-1 text-center text-[10px] font-bold uppercase leading-tight text-muted">
      <span className="num block text-base font-extrabold text-ink">{day}</span>
      <span className="block">{month}</span>
    </span>
  );
}

function ExpenseRow({ e, trip }: { e: Expense; trip: Trip }) {
  const { t } = useTranslation();
  const name = useMemberName(trip);
  const money = useMoney();
  const payers = e.shares.filter((s) => s.paid > 0);
  const single = payers[0]?.memberId ?? "";
  const share = netShare(e, trip.myMemberId);
  const payerText =
    payers.length <= 1
      ? single === trip.myMemberId
        ? t("trips.youPaid", { amount: money(e.amount, e.currency) })
        : t("trips.paidBy", { name: name(single), amount: money(e.amount, e.currency) })
      : t("trips.multiplePaid", { names: payers.map((p) => name(p.memberId)).join(", "), amount: money(e.amount, e.currency) });

  return (
    <li>
      <Link to={`${trip.isDirect ? "/direct" : "/trips"}/${trip.id}/expenses/${e.id}`} className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-canvas/70">
        <DateStack iso={e.date} />
        <CategoryIcon category={e.category} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate font-semibold text-ink">{e.description}</span>
            {e.receiptKey && <ReceiptIcon size={13} weight="bold" className="shrink-0 text-saffron-400" />}
            {e.fromKitty && (
              <span className="shrink-0 rounded bg-saffron-100 px-1.5 py-0.5 text-[10px] font-bold text-saffron-700">
                {t("phase5.chipGullak")}
              </span>
            )}
            {e.hiddenFromMember && (
              <span className="shrink-0 rounded border border-line bg-canvas px-1.5 py-0.5 text-[10px] font-bold text-ink">
                Shagun
              </span>
            )}
            {e.pinTag && (
              <span className="shrink-0 rounded border border-line bg-canvas px-1.5 py-0.5 text-[10px] font-bold text-muted">
                {t(`phase5.pins.${e.pinTag}`)}
              </span>
            )}
          </span>
          <span className="block truncate text-xs text-muted">{payerText}</span>
        </span>
        <span className="text-right">
          {!share ? (
            <span className="text-xs text-muted">{t("trips.notInvolved")}</span>
          ) : (
            <>
              <span className={cn("block text-[11px] font-semibold", share > 0 ? "text-owed-700" : "text-owe-600")}>
                {t(share > 0 ? "trips.youLent" : "trips.youBorrowed")}
              </span>
              <Money minor={share} currency={e.currency} tone="auto" className="text-sm font-extrabold" />
            </>
          )}
        </span>
      </Link>
    </li>
  );
}

function PaymentRow({ p, trip }: { p: Settlement; trip: Trip }) {
  const { t, i18n } = useTranslation();
  const name = useMemberName(trip);
  const money = useMoney();
  const remove = useDeleteSettlement(trip.id);
  const [confirm, setConfirm] = useState(false);
  const [viewProof, setViewProof] = useState<string | null>(null);

  return (
    <li className="flex items-center gap-3 py-2 pl-4 pr-2">
      <DateStack iso={p.date} />
      <span aria-hidden="true" className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border border-owed-300/30 bg-owed-50 text-owed-700">
        <ArrowsLeftRightIcon size={20} weight="bold" />
      </span>
      <span className="min-w-0 flex-1 text-sm text-muted">
        {t("trips.paymentRow", { from: name(p.from), to: name(p.to) })}
        {(p.reference || p.note || (p.paidCurrency && p.paidAmount)) && (
          <span className="block truncate text-xs">
            {[
              p.reference ? `${t("trips.refPrefix")}: ${p.reference}` : null,
              p.paidCurrency && p.paidAmount && p.fxRate
                ? `${formatMoney(p.paidAmount, p.paidCurrency, i18n.language)} @ ${p.fxRate}`
                : null,
              p.note,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
      </span>
      {p.proofKey && (
        <button
          type="button"
          onClick={() => setViewProof(p.proofKey!)}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-bold text-ink hover:border-ink/40"
        >
          <ReceiptIcon size={12} weight="bold" />
          {t("friendsDetail.viewProof")}
        </button>
      )}
      <Money minor={p.amount} currency={p.currency} className="text-sm font-semibold text-muted" />
      <Link
        to={`${trip.isDirect ? "/direct" : "/trips"}/${trip.id}/settle?edit=${p.id}`}
        aria-label={t("trips.editPayment")}
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted hover:bg-canvas hover:text-ink"
      >
        <PencilSimpleIcon size={16} />
      </Link>
      <button type="button" aria-label={t("trips.deletePayment")} onClick={() => setConfirm(true)} className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted hover:bg-owe-50 hover:text-owe-600">
        <TrashIcon size={18} />
      </button>
      <ConfirmSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t("trips.deletePaymentConfirm", { amount: money(p.amount, p.currency) })}
        onConfirm={() => remove.mutate(p.id)}
      />
      <ProofPreviewSheet proofKey={viewProof} onClose={() => setViewProof(null)} />
    </li>
  );
}

function PeopleSheet({
  trip,
  open,
  onClose,
  onOpenMoveOut,
}: {
  trip: Trip;
  open: boolean;
  onClose: () => void;
  onOpenMoveOut: () => void;
}) {
  const { t, i18n } = useTranslation();
  const add = useAddMember(trip.id);
  const remove = useRemoveMember(trip.id);
  const updateMember = useUpdateMember(trip.id);
  const friendsQuery = useFriends();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editWeight, setEditWeight] = useState("100");
  const [editDeposit, setEditDeposit] = useState("");
  const [editStayDays, setEditStayDays] = useState("");

  const existingNames = new Set(trip.members.map((m) => m.name.toLowerCase().trim()));
  const suggestions = (friendsQuery.data ?? []).filter((f) => !existingNames.has(f.name.toLowerCase().trim()));

  return (
    <Sheet open={open} onClose={onClose} label={t("trips.people")}>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-extrabold">{t("trips.people")}</h2>
        <button type="button" onClick={onClose} className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface">
          <XIcon size={20} weight="bold" />
        </button>
      </div>

      <Card className="p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate({ name: name.trim(), email: email.trim() || undefined }, { onSuccess: () => { setName(""); setEmail(""); } });
          }}
          className="space-y-3"
        >
          <p className="font-bold">{t("trips.addPerson")}</p>
          {suggestions.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {suggestions.map((f, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setName(f.name);
                    setEmail(f.email ?? "");
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line bg-canvas px-2.5 py-1 text-xs font-semibold"
                >
                  <Avatar id={f.userId ?? f.name} name={f.name} avatar={f.avatar} size="xs" />
                  {f.name}
                </button>
              ))}
            </div>
          )}
          <input required maxLength={60} placeholder={t("trips.personName")} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          <input type="email" placeholder={t("trips.personEmail")} value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
          <ErrorNote error={add.error} />
          <PrimaryButton type="submit" disabled={!name.trim() || add.isPending}>
            <UserPlusIcon size={18} weight="bold" />
            {t("trips.add")}
          </PrimaryButton>
        </form>
      </Card>

      <Card className="mt-4 overflow-hidden">
        <ul className="divide-y divide-line">
          {trip.members.map((m: Member) => (
            <li key={m.id} className="p-4">
              {editingId === m.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const depMinor = editDeposit.trim() ? parseAmount(editDeposit, trip.currency) ?? 0 : 0;
                    const wt = Math.max(1, Math.round(Number(editWeight) || 100));
                    const sDays = editStayDays.trim() ? Math.min(31, Math.max(0, Math.round(Number(editStayDays)))) : null;
                    updateMember.mutate(
                      {
                        memberId: m.id,
                        name: editName.trim(),
                        ...(m.userId === null ? { email: editEmail.trim() || null } : {}),
                        rentWeight: wt,
                        depositMinor: depMinor,
                        stayDays: sDays,
                      },
                      { onSuccess: () => setEditingId(null) },
                    );
                  }}
                  className="space-y-2"
                >
                  <input required value={editName} onChange={(e) => setEditName(e.target.value)} className={inputClass} />
                  {m.userId === null && (
                    <input type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} className={inputClass} />
                  )}
                  <div className="grid grid-cols-3 gap-2">
                    <label className="block space-y-0.5 text-[10px] font-bold uppercase text-muted">
                      <span>{t("finalSpec.flat.roomWeight")}</span>
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        value={editWeight}
                        onChange={(e) => setEditWeight(e.target.value)}
                        placeholder="100"
                        className={cn(inputClass, "py-1.5 text-xs")}
                      />
                    </label>
                    <label className="block space-y-0.5 text-[10px] font-bold uppercase text-muted">
                      <span>{t("finalSpec.flat.depositHeld")}</span>
                      <input
                        inputMode="decimal"
                        value={editDeposit}
                        onChange={(e) => setEditDeposit(e.target.value.replace(/[^\d.,]/g, ""))}
                        placeholder={trip.currency}
                        className={cn(inputClass, "py-1.5 text-xs")}
                      />
                    </label>
                    <label className="block space-y-0.5 text-[10px] font-bold uppercase text-muted">
                      <span>{t("finalSpec.flat.stayDays")}</span>
                      <input
                        type="number"
                        min={0}
                        max={31}
                        value={editStayDays}
                        onChange={(e) => setEditStayDays(e.target.value)}
                        placeholder="30"
                        className={cn(inputClass, "py-1.5 text-xs")}
                      />
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setEditingId(null)} className="px-3 py-1 text-xs font-semibold text-muted">
                      {t("common.cancel")}
                    </button>
                    <button type="submit" className="rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas">
                      {t("common.save")}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex items-center gap-3">
                  <Avatar id={m.id} name={m.name} avatar={m.avatar} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">
                      {m.name}
                      {m.id === trip.myMemberId && <span className="font-normal text-muted"> · {t("common.you")}</span>}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {m.userId === null ? (m.email ?? t("trips.notJoined")) : ""}
                      {(m.rentWeight && m.rentWeight !== 100) ? ` · wt ${m.rentWeight}` : ""}
                      {(m.depositMinor && m.depositMinor > 0) ? ` · dep ${formatMoney(m.depositMinor, trip.currency, i18n.language)}` : ""}
                    </span>
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(m.id);
                        setEditName(m.name);
                        setEditEmail(m.email ?? "");
                        setEditWeight(String(m.rentWeight ?? 100));
                        setEditDeposit(m.depositMinor ? amountToText(m.depositMinor, trip.currency) : "");
                        setEditStayDays(m.stayDays !== null && m.stayDays !== undefined ? String(m.stayDays) : "");
                      }}
                      className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-canvas hover:text-ink"
                    >
                      <PencilSimpleIcon size={16} />
                    </button>
                    {m.userId === null && (
                      <button type="button" onClick={() => remove.mutate(m.id)} className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-owe-50 hover:text-owe-600">
                        <TrashIcon size={16} />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>
      <div className="mt-2">
        <ErrorNote error={remove.error ?? updateMember.error} />
      </div>
      <button
        type="button"
        onClick={() => {
          onClose();
          onOpenMoveOut();
        }}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-md border border-line bg-canvas py-2.5 text-xs font-bold text-ink hover:border-ink"
      >
        <DoorOpenIcon size={15} weight="bold" />
        {t("finalSpec.flat.moveOutBtn")}
      </button>
    </Sheet>
  );
}

function TripView({ trip }: { trip: Trip }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const name = useMemberName(trip);
  const update = useUpdateTrip(trip.id);
  const deleteTrip = useDeleteTrip(trip.id);
  const leaveTrip = useLeaveTrip(trip.id);
  const rotateInvite = useRotateInvite(trip.id);
  const addItinerary = useAddItinerary(trip.id);
  const updateItinerary = useUpdateItinerary(trip.id);
  const delItinerary = useDeleteItinerary(trip.id);
  const aiChat = useAiChat(trip.id);
  const moveOut = useMoveOutMember(trip.id);
  const recurringQuery = useRecurringBills(trip.type === "home" ? trip.id : undefined);
  const turnsQuery = useTurnTrackers(trip.type === "home" ? trip.id : undefined);
  const kittyQuery = useKitty(trip.type === "home" ? trip.id : undefined);

  const [tab, setTab] = useState<"plan" | "ai" | "expenses" | "balances" | "bills">("expenses");
  const [moreOpen, setMoreOpen] = useState(false);
  const [toolMode, setToolMode] = useState<GroupToolMode>(null);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [moveOutOpen, setMoveOutOpen] = useState(false);
  const [moMemberId, setMoMemberId] = useState(trip.members[0]?.id ?? "");
  const [moRent, setMoRent] = useState("");
  const [moDays, setMoDays] = useState("15");
  const [moCycle, setMoCycle] = useState("30");
  const [moPreview, setMoPreview] = useState<MoveOutResult | null>(null);
  const [editGroupOpen, setEditGroupOpen] = useState(false);
  const [egName, setEgName] = useState(trip.name);
  const [egType, setEgType] = useState<GroupType>(trip.type);
  const [egCurrency, setEgCurrency] = useState(trip.currency);
  const [egDestination, setEgDestination] = useState(trip.destination ?? "");
  const [confirmDeleteTrip, setConfirmDeleteTrip] = useState(false);
  const [confirmLeaveTrip, setConfirmLeaveTrip] = useState(false);
  const [confirmRotateInvite, setConfirmRotateInvite] = useState(false);
  const [copied, setCopied] = useState(false);
  const [addStopOpen, setAddStopOpen] = useState(false);
  const [editingStopId, setEditingStopId] = useState<string | null>(null);
  const [stopTitle, setStopTitle] = useState("");
  const [stopDay, setStopDay] = useState(1);
  const [stopType, setStopType] = useState<ItineraryType>("explore");
  const [stopTime, setStopTime] = useState("");

  // AI Chat state
  const [chatInput, setChatInput] = useState("");
  const [messages, setMessages] = useState<{ role: "user" | "ai"; text: string; cards?: AiCard[] }[]>([
    { role: "ai", text: t("ai.welcome") },
  ]);

  const inviteLink = `${location.origin}/join/${trip.inviteToken}`;
  const handleCopy = () => {
    void navigator.clipboard.writeText(inviteLink).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const simplify = update.isPending ? (update.variables?.simplify ?? trip.simplify) : trip.simplify;
  const ledger = tripLedger(trip, simplify);
  const memberById = new Map(trip.members.map((m) => [m.id, m]));
  const totalSpent = trip.expenses.filter((e) => e.currency === trip.currency).reduce((s, e) => s + e.amount, 0);
  const budgetPct = trip.budgetMinor ? Math.min(100, Math.round((totalSpent / trip.budgetMinor) * 100)) : null;

  const entries = [
    ...trip.expenses.map((item) => ({ kind: "expense" as const, item })),
    ...trip.settlements.map((item) => ({ kind: "payment" as const, item })),
  ].sort((a, b) => b.item.date.localeCompare(a.item.date));

  const months = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = entry.item.date.slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), entry]);
  }

  const currencies = Object.keys(ledger.transfers).sort((a, b) => (a === trip.currency ? -1 : b === trip.currency ? 1 : a.localeCompare(b)));
  const totalTransfers = currencies.reduce((n, c) => n + ledger.transfers[c]!.length, 0);
  const totalRaw = currencies.reduce((n, c) => n + ledger.rawCount[c]!, 0);
  const mine = Object.entries(ledger.mine);
  const myOwe = currencies.flatMap((c) => ledger.transfers[c] ?? []).find((tr) => tr.from === trip.myMemberId);
  const tripBase = trip.isDirect ? `/direct/${trip.id}` : `/trips/${trip.id}`;
  const settleUrl = myOwe
    ? `${tripBase}/settle?from=${myOwe.from}&to=${myOwe.to}&amount=${myOwe.amount}&currency=${trip.currency}`
    : `${tripBase}/settle`;

  const sendAi = (e: FormEvent) => {
    e.preventDefault();
    const q = chatInput.trim();
    if (!q || aiChat.isPending) return;
    setChatInput("");
    setMessages((m) => [...m, { role: "user", text: q }]);
    aiChat.mutate(q, {
      onSuccess: (res) => setMessages((m) => [...m, { role: "ai", text: res.reply, cards: res.cards }]),
    });
  };

  // Group itinerary by day
  const days = new Map<number, typeof trip.itinerary>();
  for (const item of trip.itinerary) {
    days.set(item.dayNumber, [...(days.get(item.dayNumber) ?? []), item]);
  }

  return (
    <Screen back={trip.isDirect ? "/friends" : "/trips"} tabs addExpenseFor={tab === "ai" ? undefined : trip.id}>
      <div className="flex items-start gap-4 px-1">
        <GroupIcon type={trip.type} size="lg" />
        <div className="min-w-0 flex-1">
          {trip.isDirect && (
            <span className="mb-1 inline-flex items-center rounded-full border border-saffron-400/40 bg-saffron-100/80 px-2.5 py-0.5 text-[11px] font-bold text-saffron-700">
              {t("expense.directSplitBadge")}
            </span>
          )}
          <div className="flex items-center justify-between gap-2">
            <h1 className="truncate text-2xl font-extrabold tracking-tight">{trip.name}</h1>
            <div className="flex shrink-0 items-center gap-1">
              {!trip.isDirect && (
                <button
                  type="button"
                  onClick={() => {
                    setEgName(trip.name);
                    setEgType(trip.type);
                    setEgCurrency(trip.currency);
                    setEgDestination(trip.destination ?? "");
                    setEditGroupOpen(true);
                  }}
                  className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-canvas hover:text-ink"
                  aria-label={t("trips.editName")}
                >
                  <PencilSimpleIcon size={17} />
                </button>
              )}
              <button type="button" onClick={() => setConfirmDeleteTrip(true)} className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-owe-50 hover:text-owe-600">
                <TrashIcon size={18} />
              </button>
            </div>
          </div>
          <p className="text-sm text-muted">
            {trip.isDirect
              ? `${t("expense.noGroupNeeded")} · ${trip.currency}`
              : (
                <>
                  {t(`trips.types.${trip.type}`)} · {t("common.members", { count: trip.members.length })} · {trip.currency}
                  {trip.destination && ` · ${trip.destination}`}
                </>
              )}
          </p>
          {formatDateRange(trip.startDate, trip.endDate, i18n.language) && (
            <p className="mt-0.5 text-xs font-semibold text-ink">{formatDateRange(trip.startDate, trip.endDate, i18n.language)}</p>
          )}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <AvatarStack people={trip.members} />
            {!trip.isDirect && (
              <>
                <button type="button" onClick={() => setPeopleOpen(true)} className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:border-ink/40">
                  <UserPlusIcon size={14} weight="bold" />
                  {t("trips.invite")}
                </button>
                  <a
                    href={buildWhatsAppShareUrl(`${t("trips.shareText", { group: trip.name })}: ${inviteLink}`)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-md bg-[#25D366] px-2.5 py-1.5 text-xs font-bold text-zinc-950"
                  >
                    {t("trips.whatsappBtn")}
                  </a>
                <button
                  type="button"
                  onClick={() => ("share" in navigator ? void navigator.share({ text: t("trips.shareText", { group: trip.name }), url: inviteLink }).catch(() => undefined) : handleCopy())}
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:border-ink/40"
                >
                  <ShareNetworkIcon size={14} weight="bold" />
                  {t("trips.share")}
                </button>
                <button type="button" onClick={handleCopy} className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs font-bold text-muted hover:text-ink">
                  {copied ? <CheckIcon size={14} weight="bold" className="text-owed-700" /> : <CopyIcon size={14} weight="bold" />}
                  {copied ? t("trips.copied") : t("trips.copyLink")}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Summary & Budget Card */}
      <Card className="mt-5 space-y-3 p-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-md border border-line bg-canvas p-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted">{t("trips.totalSpending")}</p>
            <p className="num mt-1 text-xl font-extrabold text-ink">{formatMoney(totalSpent, trip.currency, i18n.language)}</p>
          </div>
          <div className="rounded-md border border-line bg-canvas p-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted">{t("trips.yourBalance")}</p>
            {mine.length === 0 ? (
              <p className="mt-1 text-sm font-bold text-muted">{trip.settlements.length > 0 ? t("balance.settled") : t("balance.noExpenses")}</p>
            ) : (
              mine.map(([cur, v]) => (
                <div key={cur}>
                  <span className={cn("text-[11px] font-bold", v > 0 ? "text-owed-700" : "text-owe-600")}>
                    {t(v > 0 ? "balance.getBack" : "balance.owe")}
                  </span>
                  <Money minor={Math.abs(v)} currency={cur} tone={v > 0 ? "owed" : "owe"} className="block text-xl font-extrabold" />
                </div>
              ))
            )}
          </div>
        </div>

        {trip.budgetMinor && budgetPct !== null && (
          <div className="space-y-1 pt-1">
            <div className="flex justify-between text-xs font-semibold text-muted">
              <span>{t("trips.budgetUsed", { spent: formatMoney(totalSpent, trip.currency, i18n.language), total: formatMoney(trip.budgetMinor, trip.currency, i18n.language) })}</span>
              <span className="num">{budgetPct}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded bg-line">
              <div className={cn("h-full rounded transition-all", budgetPct >= 95 ? "bg-owe-600" : "bg-ink")} style={{ width: `${budgetPct}%` }} />
            </div>
          </div>
        )}

          <div className="flex items-center justify-between border-t border-line pt-3">
            <span className="truncate text-xs text-muted">{myOwe ? t("trips.youOweTo", { name: name(myOwe.to) }) : t("trips.settleHelp")}</span>
            <Link to={settleUrl} className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-ink px-4 py-2 text-xs font-bold text-canvas hover:opacity-90">
              <ArrowsLeftRightIcon size={16} weight="bold" />
              {t("trips.settleUp")}
            </Link>
          </div>
      </Card>

      {/* Lightweight Desi-English Flat & Squad Quick Strip */}
      {!trip.isDirect && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] print:hidden">
          <button
            type="button"
            onClick={() => setToolMode("kitty")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-ink hover:border-ink"
          >
            <PiggyBankIcon size={15} weight="duotone" className="text-saffron-400" />
            {t("phase5.chipGullak")}
          </button>
          <button
            type="button"
            onClick={() => setToolMode("recurring")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-ink hover:border-ink"
          >
            <CalendarCheckIcon size={15} weight="duotone" className="text-saffron-400" />
            {t("phase5.chipFlatBills")}
          </button>
          <button
            type="button"
            onClick={() => setToolMode("turns")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-ink hover:border-ink"
          >
            <ArrowsClockwiseIcon size={15} weight="duotone" className="text-saffron-400" />
            {t("phase5.chipBaari")}
          </button>
          <button
            type="button"
            onClick={() => setToolMode("wrapup")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-ink hover:border-ink"
          >
            <ShareNetworkIcon size={15} weight="duotone" />
            {t("phase5.wrapupTitle")}
          </button>
          <button
            type="button"
            onClick={() => setToolMode("vault")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-bold text-ink hover:border-ink"
          >
            <VaultIcon size={15} weight="duotone" />
            {t("phase5.chipVault")}
          </button>
        </div>
      )}

      {/* Money-first Tabs + Group More Menu (Plan, AI, Explore) */}
      <div className="mt-5 flex items-center gap-2 print:hidden">
        <div className="flex-1">
          <Segmented
            label={trip.name}
            value={
              tab === "balances"
                ? "balances"
                : tab === "bills"
                  ? "bills"
                  : tab === "plan"
                    ? "plan"
                    : tab === "ai"
                      ? "ai"
                      : "expenses"
            }
            onChange={(v) => setTab(v as "plan" | "ai" | "expenses" | "balances" | "bills")}
            options={
              trip.type === "home"
                ? [
                    { value: "expenses", label: t("trips.tabs.expenses") },
                    { value: "balances", label: t("trips.tabs.balances") },
                    { value: "bills", label: t("finalSpec.flat.tabBills") },
                  ]
                : [
                    { value: "expenses", label: t("trips.tabs.expenses") },
                    { value: "balances", label: t("trips.tabs.balances") },
                  ]
            }
          />
        </div>
        {!trip.isDirect && (
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className={cn(
              "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md border px-3 text-xs font-bold transition",
              tab === "plan" || tab === "ai"
                ? "border-ink bg-ink text-canvas"
                : "border-line bg-surface text-ink hover:border-ink/40",
            )}
          >
            <DotsThreeOutlineIcon size={16} weight="bold" />
            {t("moreGroup.button")}
          </button>
        )}
      </div>

      {/* TAB: FLAT BILLS (home groups) */}
      {tab === "bills" && (
        <div className="mt-5 space-y-4">
          <Card className="space-y-3 p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-extrabold text-ink">{t("phase5.recurringTitle")}</p>
                <p className="text-xs text-muted">{t("phase5.recurringSub")}</p>
              </div>
              <button
                type="button"
                onClick={() => setToolMode("recurring")}
                className="rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
              >
                {t("common.edit")}
              </button>
            </div>
            {(recurringQuery.data ?? []).length === 0 ? (
              <p className="text-xs text-muted">{t("phase5.recurringEmpty")}</p>
            ) : (
              <div className="divide-y divide-line rounded-md border border-line bg-canvas">
                {(recurringQuery.data ?? []).map((b) => (
                  <div key={b.id} className="flex items-center justify-between px-3 py-2 text-xs">
                    <div>
                      <p className="font-bold text-ink">{b.title}</p>
                      <p className="text-muted">
                        {t("phase5.nextDue", { date: b.nextDueDate })} · {b.isVariable ? t("phase5.recurringVariable") : t("phase5.cadenceMonthly")}
                      </p>
                    </div>
                      <span className="num font-extrabold text-ink">
                        {b.amount ? formatMoney(b.amount, b.currency, i18n.language) : t("phase5.variableLabel")}
                      </span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="space-y-2.5 p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-extrabold text-ink">{t("phase5.turnsTitle")}</p>
              <button
                type="button"
                onClick={() => setToolMode("turns")}
                className="rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-ink"
              >
                {t("common.edit")}
              </button>
            </div>
            {(turnsQuery.data ?? []).length === 0 ? (
              <p className="text-xs text-muted">{t("phase5.turnsEmpty")}</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {(turnsQuery.data ?? []).map((tr) => (
                  <span key={tr.id} className="rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-ink">
                    {tr.title}: {tr.memberIds[tr.currentIndex] ? name(tr.memberIds[tr.currentIndex]!) : "?"}
                  </span>
                ))}
              </div>
            )}
          </Card>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setToolMode("kitty")}
              className="flex items-center justify-center gap-1.5 rounded-card border border-line bg-surface p-3 text-xs font-bold text-ink hover:border-ink"
            >
              <PiggyBankIcon size={16} weight="duotone" className="text-saffron-400" />
              {t("phase5.kittyTitle")}
              {kittyQuery.data?.totalsByCurrency[trip.currency]
                ? ` · ${formatMoney(kittyQuery.data.totalsByCurrency[trip.currency]!.remaining, trip.currency, i18n.language)}`
                : ""}
            </button>
            <button
              type="button"
              onClick={() => setMoveOutOpen(true)}
              className="flex items-center justify-center gap-1.5 rounded-card border border-line bg-surface p-3 text-xs font-bold text-ink hover:border-ink"
            >
              <DoorOpenIcon size={16} weight="bold" />
              {t("finalSpec.flat.moveOutBtn")}
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: PLAN */}
      {tab === "plan" && (
        <div className="mt-4 space-y-4">
          <div className="flex justify-between gap-2">
            <button
              type="button"
              onClick={() => setAddStopOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-4 py-2 text-xs font-bold text-ink hover:border-ink/40"
            >
              <PlusIcon size={14} weight="bold" />
              {t("plan.addStop")}
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("ai");
                setChatInput(`Plan a full day in ${trip.destination || trip.name}`);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-4 py-2 text-xs font-bold text-ink hover:border-ink/40"
            >
              <SparkleIcon size={14} weight="bold" className="text-saffron-400" />
              {t("plan.optimizeDay")}
            </button>
          </div>

          {trip.itinerary.length === 0 ? (
            <EmptyState title={t("plan.emptyTitle")} text={t("plan.emptyText")} />
          ) : (
            [...days.entries()].map(([day, items]) => (
              <section key={day} className="space-y-2">
                <h2 className="px-1 text-sm font-bold text-muted">{t("plan.day", { n: day })}</h2>
                <Card className="divide-y divide-line overflow-hidden">
                  {items.map((it) => (
                    <div key={it.id} className="flex items-start gap-3 p-4">
                      <span className="rounded border border-line bg-canvas px-2 py-1 text-[11px] font-bold uppercase text-ink">
                        {it.startTime || t(`plan.types.${it.type}`)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-bold">{it.title}</p>
                        {it.address && <p className="truncate text-xs text-muted">{it.address}</p>}
                        <div className="mt-2 flex gap-2">
                          {it.phone && (
                            <a href={`tel:${it.phone}`} className="inline-flex items-center gap-1 text-xs font-bold text-owed-700">
                              <PhoneIcon size={12} weight="bold" />
                              {t("plan.call")}
                            </a>
                          )}
                          {(it.lat || it.address) && (
                            <a
                              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(it.address || it.title)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-bold text-ink underline"
                            >
                              <MapPinIcon size={12} weight="bold" />
                              {t("plan.maps")}
                            </a>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStopId(it.id);
                            setStopTitle(it.title);
                            setStopDay(it.dayNumber);
                            setStopType(it.type);
                            setStopTime(it.startTime ?? "");
                            setAddStopOpen(true);
                          }}
                          className="text-muted hover:text-ink"
                          aria-label={t("plan.editStop")}
                        >
                          <PencilSimpleIcon size={16} />
                        </button>
                        <button type="button" onClick={() => delItinerary.mutate(it.id)} className="text-muted hover:text-owe-600">
                          <TrashIcon size={16} />
                        </button>
                      </div>
                    </div>
                  ))}
                </Card>
              </section>
            ))
          )}
        </div>
      )}

      {/* TAB 2: AI CHAT */}
      {tab === "ai" && (
        <div className="mt-4 space-y-3">
          <div className="space-y-3">
            {messages.map((msg, idx) => (
              <div key={idx} className={cn("space-y-2", msg.role === "user" ? "text-right" : "")}>
                <div
                  className={cn(
                    "inline-block max-w-[90%] rounded-md px-4 py-2.5 text-left text-sm",
                    msg.role === "user" ? "bg-ink text-canvas" : "border border-line bg-surface text-ink",
                  )}
                >
                  {msg.text}
                </div>
                {msg.cards?.map((card, cIdx) => {
                  if (card.kind === "places") {
                    return (
                      <div key={cIdx} className="space-y-2.5 text-left">
                        {card.items.map((pl) => (
                          <PlaceCard
                            key={pl.placeId}
                            place={pl}
                            onAddToPlan={(p) =>
                              addItinerary.mutate({
                                dayNumber: 1,
                                type: p.category,
                                title: p.name,
                                placeId: p.placeId,
                                address: p.address,
                                lat: p.lat,
                                lng: p.lng,
                                phone: p.phone,
                                priceEstimate: p.priceLabel,
                                rating: p.rating,
                              })
                            }
                            onLogExpense={(p) => navigate(`${tripBase}/expenses/new?desc=${encodeURIComponent(p.name)}`)}
                          />
                        ))}
                      </div>
                    );
                  }
                  if (card.kind === "itinerary") {
                    return (
                      <Card key={cIdx} className="space-y-3 p-4 text-left">
                        {card.days.map((d) => (
                          <div key={d.dayNumber} className="space-y-1.5">
                            <p className="text-xs font-bold uppercase text-muted">{t("plan.day", { n: d.dayNumber })}</p>
                            {d.items.map((it, i) => (
                              <p key={i} className="text-sm font-semibold">
                                • {it.startTime ? `${it.startTime} — ` : ""}
                                {it.title}
                              </p>
                            ))}
                          </div>
                        ))}
                        <PrimaryButton
                          onClick={async () => {
                            for (const d of card.days) {
                              for (const it of d.items) {
                                await addItinerary.mutateAsync({ ...it, dayNumber: d.dayNumber });
                              }
                            }
                            setTab("plan");
                          }}
                        >
                          {t("ai.applyPlan")}
                        </PrimaryButton>
                      </Card>
                    );
                  }
                  if (card.kind === "expense") {
                    return (
                      <Card key={cIdx} className="space-y-3 p-4 text-left">
                        <p className="font-bold">{card.draft.description}</p>
                        <p className="num text-xl font-extrabold text-ink">{formatMoney(card.draft.amount, card.draft.currency, i18n.language)}</p>
                        <PrimaryButton
                          onClick={() =>
                            navigate(
                              `${tripBase}/expenses/new?desc=${encodeURIComponent(card.draft.description)}&amt=${card.draft.amount}&cat=${card.draft.category}`,
                            )
                          }
                        >
                          {t("ai.confirmExpense")}
                        </PrimaryButton>
                      </Card>
                    );
                  }
                  return null;
                })}
              </div>
            ))}
            {aiChat.isPending && <Loading className="py-4" />}
          </div>

          {messages.length <= 2 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {[
                `Find stays in ${trip.destination || trip.name}`,
                `Best veg food in ${trip.destination || trip.name}`,
                `Plan day 1 in ${trip.destination || trip.name}`,
                "Paid 600 for lunch",
              ].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => setChatInput(prompt)}
                  className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-muted transition hover:border-ink/40 hover:text-ink"
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}

          <form onSubmit={sendAi} className="flex gap-2 pt-1">
            <input value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder={t("ai.placeholder")} className={inputClass} />
            <button type="submit" disabled={aiChat.isPending || !chatInput.trim()} className="inline-flex size-12 shrink-0 items-center justify-center rounded-md bg-ink text-canvas disabled:bg-line disabled:text-muted">
              <PaperPlaneRightIcon size={20} weight="bold" />
            </button>
          </form>
        </div>
      )}

      {/* TAB 3: EXPENSES */}
      {tab === "expenses" &&
        (entries.length === 0 ? (
          <EmptyState title={t("trips.noExpenses")} text={t("trips.noExpensesText")} />
        ) : (
          [...months].map(([month, items]) => (
            <section key={month} className="mt-5">
              <h2 className="mb-2 px-1 text-sm font-bold text-muted">{formatMonth(`${month}-01`, i18n.language)}</h2>
              <Card className="overflow-hidden">
                <ul className="divide-y divide-line">
                  {items.map((entry) =>
                    entry.kind === "expense" ? <ExpenseRow key={entry.item.id} e={entry.item} trip={trip} /> : <PaymentRow key={entry.item.id} p={entry.item} trip={trip} />,
                  )}
                </ul>
              </Card>
            </section>
          ))
        ))}

      {/* TAB 4: BALANCES */}
      {tab === "balances" && (
        <div className="mt-5 space-y-4">
          <Card className="p-4">
            <div className="flex items-start gap-3">
              <div className="flex-1">
                <p className="font-bold">{t("trips.simplify")}</p>
                <p className="mt-0.5 text-sm text-muted">{t("trips.simplifyHelp")}</p>
              </div>
              <Switch checked={simplify} onChange={(v) => update.mutate({ simplify: v })} label={t("trips.simplify")} />
            </div>
            {simplify && totalRaw > totalTransfers && (
              <p className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-owed-700">
                <SparkleIcon size={14} weight="fill" />
                {t("trips.simplifiedCount", { count: totalTransfers, raw: totalRaw })}
              </p>
            )}
          </Card>

          {totalTransfers === 0 ? (
            <p className="py-8 text-center text-sm font-semibold text-muted">{t("balance.allSettled")}</p>
          ) : (
            currencies.map((cur) => (
              <Card key={cur} className="divide-y divide-line overflow-hidden">
                {ledger.transfers[cur]!.map((tr) => {
                  const fromMem = memberById.get(tr.from);
                  const toMem = memberById.get(tr.to);
                  return (
                    <div key={`${tr.from}-${tr.to}`} className="flex items-center gap-3 p-4">
                      <Avatar id={tr.from} name={fromMem?.name ?? "?"} avatar={fromMem?.avatar} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                          <span>{name(tr.from)}</span>
                          <ArrowRightIcon size={13} weight="bold" className="text-saffron-400" />
                          <span>{name(tr.to)}</span>
                        </p>
                        <Money minor={tr.amount} currency={cur} className="text-base font-extrabold text-ink" />
                      </div>
                      <Avatar id={tr.to} name={toMem?.name ?? "?"} avatar={toMem?.avatar} size="sm" className="hidden sm:inline-flex" />
                      <Link
                        to={`${tripBase}/settle?from=${tr.from}&to=${tr.to}&amount=${tr.amount}&currency=${cur}`}
                        className="rounded-md bg-ink px-3.5 py-2 text-xs font-bold text-canvas transition hover:opacity-90"
                      >
                        {t("trips.settleUp")}
                      </Link>
                    </div>
                  );
                })}
              </Card>
            ))
          )}
          {totalTransfers > 0 && (
            <button
              type="button"
              onClick={() => setToolMode("wrapup")}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-saffron-400/60 bg-saffron-100/60 py-2.5 text-xs font-extrabold text-saffron-700 hover:bg-saffron-100"
            >
              <ShareNetworkIcon size={15} weight="bold" />
              {t("phase5.wrapupTitle")} · {t("phase5.wrapupSub")}
            </button>
          )}
        </div>
      )}

      <PeopleSheet trip={trip} open={peopleOpen} onClose={() => setPeopleOpen(false)} onOpenMoveOut={() => setMoveOutOpen(true)} />

      <Sheet open={moveOutOpen} onClose={() => setMoveOutOpen(false)} label={t("finalSpec.flat.moveOutTitle")}>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-extrabold">{t("finalSpec.flat.moveOutTitle")}</h2>
              <p className="text-xs text-muted">{t("finalSpec.flat.moveOutDesc")}</p>
            </div>
            <button type="button" onClick={() => setMoveOutOpen(false)} className="text-muted hover:text-ink">
              <XIcon size={18} weight="bold" />
            </button>
          </div>
          <select value={moMemberId} onChange={(e) => { setMoMemberId(e.target.value); setMoPreview(null); }} className={inputClass}>
            {trip.members.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
          <div className="grid grid-cols-3 gap-2">
            <input
              inputMode="decimal"
              value={moRent}
              onChange={(e) => { setMoRent(e.target.value.replace(/[^\d.,]/g, "")); setMoPreview(null); }}
              placeholder={t("finalSpec.flat.monthlyRent")}
              className={cn(inputClass, "text-xs")}
            />
            <input
              type="number"
              min={0}
              max={31}
              value={moDays}
              onChange={(e) => { setMoDays(e.target.value); setMoPreview(null); }}
              placeholder={t("finalSpec.flat.daysStayed")}
              className={cn(inputClass, "text-xs")}
            />
            <input
              type="number"
              min={1}
              max={31}
              value={moCycle}
              onChange={(e) => { setMoCycle(e.target.value); setMoPreview(null); }}
              placeholder={t("finalSpec.flat.daysInMonth")}
              className={cn(inputClass, "text-xs")}
            />
          </div>
          {moPreview && (
            <div className="space-y-1.5 rounded-card border border-line bg-canvas p-3 text-xs">
              <div className="flex justify-between">
                <span className="text-muted">{t("finalSpec.flat.currentLedgerNet")}</span>
                <span className="num font-bold">{formatMoney(moPreview.currentLedgerNetMinor, moPreview.currency, i18n.language, { signed: true })}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">{t("finalSpec.flat.depositRefund")}</span>
                <span className="num font-bold text-owed-700">+{formatMoney(moPreview.depositRefundMinor, moPreview.currency, i18n.language)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">{t("finalSpec.flat.proratedRent")}</span>
                <span className="num font-bold text-owe-600">-{formatMoney(moPreview.proratedRentMinor, moPreview.currency, i18n.language)}</span>
              </div>
              <div className="flex justify-between border-t border-line pt-1.5 text-sm font-extrabold">
                <span>
                  {moPreview.finalNetMinor >= 0
                    ? t("finalSpec.flat.finalResultRefund", { name: moPreview.memberName })
                    : t("finalSpec.flat.finalResultOwes", { name: moPreview.memberName })}
                </span>
                <span className={cn("num", moPreview.finalNetMinor >= 0 ? "text-owed-700" : "text-owe-600")}>
                  {formatMoney(Math.abs(moPreview.finalNetMinor), moPreview.currency, i18n.language)}
                </span>
              </div>
            </div>
          )}
          <ErrorNote error={moveOut.error} />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={moveOut.isPending || !moMemberId}
              onClick={() =>
                moveOut.mutate(
                  {
                    memberId: moMemberId,
                    monthlyRentMinor: moRent ? parseAmount(moRent, trip.currency) ?? 0 : 0,
                    stayDays: Number(moDays) || 30,
                    daysInMonth: Number(moCycle) || 30,
                    settleNow: false,
                  },
                  { onSuccess: (res) => setMoPreview(res) },
                )
              }
              className="flex-1 rounded-md border border-line bg-surface py-2.5 text-xs font-bold text-ink"
            >
              Calculate
            </button>
            <PrimaryButton
              disabled={moveOut.isPending || !moMemberId}
              onClick={() =>
                moveOut.mutate(
                  {
                    memberId: moMemberId,
                    monthlyRentMinor: moRent ? parseAmount(moRent, trip.currency) ?? 0 : 0,
                    stayDays: Number(moDays) || 30,
                    daysInMonth: Number(moCycle) || 30,
                    settleNow: true,
                  },
                  { onSuccess: () => setMoveOutOpen(false) },
                )
              }
            >
              {t("finalSpec.flat.settleAndClose")}
            </PrimaryButton>
          </div>
        </div>
      </Sheet>

      <Sheet
        open={addStopOpen}
        onClose={() => {
          setAddStopOpen(false);
          setEditingStopId(null);
        }}
        label={editingStopId ? t("plan.editStop") : t("plan.addStop")}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (editingStopId) {
              updateItinerary.mutate(
                { itemId: editingStopId, patch: { dayNumber: stopDay, type: stopType, title: stopTitle.trim(), startTime: stopTime || null } },
                {
                  onSuccess: () => {
                    setStopTitle("");
                    setEditingStopId(null);
                    setAddStopOpen(false);
                  },
                },
              );
            } else {
              addItinerary.mutate(
                { dayNumber: stopDay, type: stopType, title: stopTitle.trim(), startTime: stopTime || null },
                { onSuccess: () => { setStopTitle(""); setAddStopOpen(false); } },
              );
            }
          }}
          className="space-y-4"
        >
          <h2 className="text-lg font-extrabold">{editingStopId ? t("plan.editStop") : t("plan.addStop")}</h2>
          <input required placeholder={t("plan.titleLabel")} value={stopTitle} onChange={(e) => setStopTitle(e.target.value)} className={inputClass} />
          <div className="grid grid-cols-2 gap-3">
            <select value={stopType} onChange={(e) => setStopType(e.target.value as ItineraryType)} className={inputClass}>
              {ITINERARY_TYPES.map((tp) => (
                <option key={tp} value={tp}>
                  {t(`plan.types.${tp}`)}
                </option>
              ))}
            </select>
            <input type="number" min={1} max={30} value={stopDay} onChange={(e) => setStopDay(Number(e.target.value) || 1)} className={inputClass} />
          </div>
          <input placeholder={t("plan.timeLabel")} value={stopTime} onChange={(e) => setStopTime(e.target.value)} className={inputClass} />
          <PrimaryButton type="submit" disabled={!stopTitle.trim() || addItinerary.isPending || updateItinerary.isPending}>
            {t("common.save")}
          </PrimaryButton>
        </form>
      </Sheet>

      <ConfirmSheet
        open={confirmDeleteTrip}
        onClose={() => setConfirmDeleteTrip(false)}
        title={t("trips.deleteGroupConfirm", { group: trip.name })}
        onConfirm={() => deleteTrip.mutate(undefined, { onSuccess: () => navigate("/trips", { replace: true }) })}
      />

      <ConfirmSheet
        open={confirmRotateInvite}
        onClose={() => setConfirmRotateInvite(false)}
        title={t("trips.rotateInviteConfirm")}
        confirmLabel={t("trips.rotateInvite")}
        danger={false}
        onConfirm={() =>
          rotateInvite.mutate(undefined, {
            onSuccess: (res) => {
              const nextUrl = `${location.origin}/join/${res.inviteToken}`;
              void navigator.clipboard?.writeText(nextUrl).catch(() => {});
              showSnackbar({ message: t("trips.rotateInviteDone") });
            },
          })
        }
      />

      <ConfirmSheet
        open={confirmLeaveTrip}
        onClose={() => setConfirmLeaveTrip(false)}
        title={t("trips.leaveGroupConfirm", { group: trip.name })}
        onConfirm={() =>
          leaveTrip.mutate(undefined, {
            onSuccess: () => {
              showSnackbar({ message: t("trips.leftGroupToast", { group: trip.name }) });
              navigate("/trips", { replace: true });
            },
            onError: () => {
              setConfirmLeaveTrip(false);
              setMoreOpen(true);
            },
          })
        }
      />

      <Sheet open={editGroupOpen} onClose={() => setEditGroupOpen(false)} label={t("trips.editName")}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!egName.trim()) return;
            update.mutate(
              {
                name: egName.trim(),
                type: egType,
                currency: egCurrency,
                destination: egDestination.trim() || null,
              },
              { onSuccess: () => setEditGroupOpen(false) },
            );
          }}
          className="space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("trips.editName")}</h2>
            <button type="button" onClick={() => setEditGroupOpen(false)} className="text-muted hover:text-ink">
              <XIcon size={18} weight="bold" />
            </button>
          </div>
          <Field label={t("trips.nameLabel")} htmlFor="eg-name">
            <input id="eg-name" required value={egName} onChange={(e) => setEgName(e.target.value)} className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("trips.typeLabel")} htmlFor="eg-type">
              <select id="eg-type" value={egType} onChange={(e) => setEgType(e.target.value as GroupType)} className={inputClass}>
                {GROUP_TYPES.map((gt) => (
                  <option key={gt} value={gt}>{t(`trips.types.${gt}`)}</option>
                ))}
              </select>
            </Field>
            <Field label={t("account.currency")} htmlFor="eg-cur">
              <CurrencyPicker value={egCurrency} onChange={setEgCurrency} />
            </Field>
          </div>
          <Field label={t("trips.destinationLabel")} htmlFor="eg-dest">
            <input id="eg-dest" value={egDestination} onChange={(e) => setEgDestination(e.target.value)} className={inputClass} />
          </Field>
          <ErrorNote error={update.error} />
          <PrimaryButton type="submit" disabled={!egName.trim() || update.isPending}>
            {t("common.save")}
          </PrimaryButton>
        </form>
      </Sheet>

      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} label={t("moreGroup.button")}>
        <div className="space-y-2.5">
          <h2 className="px-1 text-lg font-extrabold">{t("moreGroup.button")}</h2>
          <button
            type="button"
            onClick={() => {
              setTab("plan");
              setMoreOpen(false);
            }}
            className="flex w-full items-center gap-3 rounded-card border border-line bg-canvas p-3.5 text-left hover:border-ink"
          >
            <MapPinIcon size={20} weight="duotone" />
            <span className="text-sm font-bold text-ink">{t("moreGroup.plan")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("ai");
              setMoreOpen(false);
            }}
            className="flex w-full items-center gap-3 rounded-card border border-line bg-canvas p-3.5 text-left hover:border-ink"
          >
            <SparkleIcon size={20} weight="duotone" className="text-saffron-400" />
            <span className="text-sm font-bold text-ink">{t("moreGroup.ai")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              navigate(`/explore${trip.destination ? `?q=${encodeURIComponent(trip.destination)}` : ""}`);
            }}
            className="flex w-full items-center gap-3 rounded-card border border-line bg-canvas p-3.5 text-left hover:border-ink"
          >
            <CompassIcon size={20} weight="duotone" />
            <span className="text-sm font-bold text-ink">{t("moreGroup.explore")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const header = "Date,Description,Category,Currency,Amount";
              const rows = trip.expenses.map((e) =>
                [
                  e.date,
                  `"${e.description.replace(/"/g, '""')}"`,
                  e.category,
                  e.currency,
                  (e.amount / 10 ** minorDigits(e.currency)).toFixed(minorDigits(e.currency)),
                ].join(","),
              );
              const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = `${trip.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`;
              a.click();
              URL.revokeObjectURL(a.href);
              setMoreOpen(false);
            }}
            className="flex w-full items-center gap-3 rounded-card border border-line bg-canvas p-3.5 text-left hover:border-ink"
          >
            <DownloadSimpleIcon size={20} weight="duotone" />
            <span className="text-sm font-bold text-ink">{t("finalSpec.flat.exportCsv")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              setTimeout(() => window.print(), 120);
            }}
            className="flex w-full items-center gap-3 rounded-card border border-line bg-canvas p-3.5 text-left hover:border-ink"
          >
            <PrinterIcon size={20} weight="duotone" />
            <span className="text-sm font-bold text-ink">{t("finalSpec.flat.printRecap")}</span>
          </button>
          {!trip.isDirect && (
            <>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setConfirmRotateInvite(true);
                }}
                className="flex w-full items-center gap-3 rounded-card border border-line bg-canvas p-3.5 text-left hover:border-ink"
              >
                <ArrowsClockwiseIcon size={20} weight="duotone" />
                <span className="text-sm font-bold text-ink">{t("trips.rotateInvite")}</span>
              </button>
              <ErrorNote error={leaveTrip.error} />
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setConfirmLeaveTrip(true);
                }}
                className="flex w-full items-center gap-3 rounded-card border border-owe-600/30 bg-owe-50/40 p-3.5 text-left text-owe-600 hover:border-owe-600"
              >
                <DoorOpenIcon size={20} weight="duotone" />
                <span className="text-sm font-bold">{t("trips.leaveGroup")}</span>
              </button>
            </>
          )}
        </div>
      </Sheet>

      <GroupToolsSheet trip={trip} mode={toolMode} onClose={() => setToolMode(null)} />
    </Screen>
  );
}

export function TripLoader({ back, children }: { back: string; children: (trip: Trip) => ReactNode }) {
  const { id } = useParams();
  const trip = useTrip(id);
  const { t } = useTranslation();
  if (trip.isPending && !trip.data) return <Screen back={back}><Loading /></Screen>;
  if (trip.isError && !trip.data) {
    if (trip.error instanceof ApiError && trip.error.status === 404) {
      return <Screen back={back}><p className="px-6 py-16 text-center text-muted">{t("errors.trip_not_found")}</p></Screen>;
    }
    return <Screen back={back}><LoadError error={trip.error} onRetry={() => void trip.refetch()} /></Screen>;
  }
  return <>{children(trip.data)}</>;
}

export function TripDetail() {
  return <TripLoader back="/trips">{(trip) => <TripView trip={trip} />}</TripLoader>;
}

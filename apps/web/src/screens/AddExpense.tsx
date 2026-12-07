import {
  api,
  fetchSignedReceiptUrl,
  isOfflineBlobKey,
  uploadReceiptOfflineAware,
  useAddExpenseComment,
  useCreateClaimLink,
  useCreateDirectSplit,
  useDeleteExpense,
  useDeleteExpenseComment,
  useExpenseComments,
  useFriendLedgers,
  useFriends,
  useOcrReceipt,
  useSaveDirectExpense,
  useSaveExpense,
  useSavePresets,
  useTrip,
  useTrips,
  useUpdateExpenseComment,
  useUser,
} from "@hisab/api-client";
import {
  CATEGORIES,
  isTripSettled,
  PIN_TAGS,
  type Category,
  type Expense,
  type ExpenseInput,
  type Member,
  type OcrReceiptResult,
  type PinTag,
  type ReceiptMetadata,
  type SplitMode,
  type TripDetail,
} from "@hisab/contracts";
import {
  amountToText,
  canonicalFriendKey,
  exactSplitIsValid,
  formatMoney,
  inferExpenseCategoryFromReceipt,
  minorDigits,
  parseAmount,
  parsePaymentAlertText,
  parseReceiptText,
  prorateReceiptTaxesAndTips,
  splitByPercent,
  splitByWeights,
  splitEqual,
  splitItemized,
} from "@hisab/core";
import {
  CameraIcon,
  CaretDownIcon,
  CaretRightIcon,
  CheckIcon,
  ClockIcon,
  CreditCardIcon,
  EnvelopeSimpleIcon,
  FileTextIcon,
  MagnifyingGlassIcon,
  MapPinIcon,
  MinusIcon,
  PaperPlaneRightIcon,
  PhoneIcon,
  PlusIcon,
  ReceiptIcon,
  ShareNetworkIcon,
  SparkleIcon,
  TrashIcon,
  UploadSimpleIcon,
  UserIcon,
  UsersThreeIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { Avatar } from "../components/Avatar";
import { Chip, Field, Segmented, inputBase, inputClass } from "../components/controls";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { ConfirmSheet, ErrorNote, LoadError, Loading, Sheet, showSnackbar } from "../components/feedback";
import { CATEGORY_ICONS, GroupIcon } from "../components/icons";
import { Money } from "../components/Money";
import { ReceiptCropModal } from "../components/ReceiptCropModal";
import { Card, PrimaryButton, Screen } from "../components/Screen";
import { cn, todayIso } from "../lib/format";
import { encodeReceiptImageForAi, extractReceiptText, compressReceiptForUpload } from "../lib/ocrClient";
import { TripLoader, useMemberName } from "./TripDetail";

function MinorPriceInput({
  valueMinor,
  currency,
  onChangeMinor,
  className,
}: {
  valueMinor: number;
  currency: string;
  onChangeMinor: (minor: number) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(() => (valueMinor > 0 ? amountToText(valueMinor, currency) : "0"));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(valueMinor > 0 ? amountToText(valueMinor, currency) : "0");
    }
  }, [valueMinor, currency, focused]);

  return (
    <input
      inputMode={minorDigits(currency) > 0 ? "decimal" : "numeric"}
      value={draft}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        setDraft(valueMinor > 0 ? amountToText(valueMinor, currency) : "0");
      }}
      onChange={(e) => {
        const cleaned = e.target.value.replace(/[^\d.]/g, "");
        setDraft(cleaned);
        if (cleaned === "" || cleaned === "0" || cleaned === "0.") {
          onChangeMinor(0);
          return;
        }
        const parsed = parseAmount(cleaned, currency);
        if (parsed !== null) onChangeMinor(parsed);
      }}
      className={className}
    />
  );
}

function computeSplit(
  mode: SplitMode,
  total: number,
  members: string[],
  included: Set<string>,
  exact: Record<string, string>,
  percent: Record<string, string>,
  shares: Record<string, number>,
  currency: string,
) {
  const amounts: Record<string, number> = {};
  if (mode === "equal") {
    const list = members.filter((m) => included.has(m));
    if (list.length === 0 || total === 0) return { amounts, label: "", bad: false, valid: false };
    splitEqual(total, list.length).forEach((v, i) => (amounts[list[i]!] = v));
    return { amounts, label: "equal", per: total / list.length, bad: false, valid: true };
  }
  if (mode === "exact") {
    const values = members.map((m) => (exact[m] ? (parseAmount(exact[m], currency) ?? 0) : 0));
    members.forEach((m, i) => (amounts[m] = values[i]!));
    const diff = total - values.reduce((a, b) => a + b, 0);
    return { amounts, label: "exact", diff, bad: total > 0 && diff !== 0, valid: total > 0 && exactSplitIsValid(total, values) };
  }
  if (mode === "percent") {
    const values = members.map((m) => Number(percent[m] || 0));
    const sumBps = values.reduce((a, p) => a + Math.round(p * 100), 0);
    const left = (10_000 - sumBps) / 100;
    const ok = sumBps === 10_000 && values.every((v) => v >= 0) && total > 0;
    if (ok) splitByPercent(total, values).forEach((v, i) => (amounts[members[i]!] = v));
    return { amounts, label: "percent", left, bad: total > 0 && !ok, valid: ok };
  }
  const weights = members.map((m) => shares[m] ?? 0);
  const count = weights.reduce((a, b) => a + b, 0);
  if (count > 0 && total > 0) splitByWeights(total, weights).forEach((v, i) => (amounts[members[i]!] = v));
  return { amounts, label: "shares", count, bad: false, valid: count > 0 && total > 0 };
}

interface DraftFriendRow {
  id: string;
  userId?: string | null;
  friendKey?: string;
  name: string;
  email: string;
  picked?: boolean;
}

function ExpenseForm({
  trip,
  expense,
  destinationHeader,
  backPath,
  isDraftDirect = false,
  draftFriends = [],
  onEnsureTripId,
  onSaveDraftDirect,
  draftError,
  draftSaving = false,
}: {
  trip: TripDetail;
  expense?: Expense;
  destinationHeader?: ReactNode;
  backPath?: string;
  isDraftDirect?: boolean;
  draftFriends?: DraftFriendRow[];
  onEnsureTripId?: () => Promise<string>;
  onSaveDraftDirect?: (buildExpense: (realTrip: TripDetail) => ExpenseInput) => Promise<void>;
  draftError?: unknown;
  draftSaving?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const trips = useTrips();
  const save = useSaveExpense(trip.id, expense?.id);
  const remove = useDeleteExpense(trip.id);
  const ocr = useOcrReceipt();
  const createClaimLink = useCreateClaimLink();
  const savePresets = useSavePresets(trip.id);
  const me = useUser();
  const commentsQuery = useExpenseComments(expense?.id);
  const addComment = useAddExpenseComment(expense?.id ?? "");
  const updateComment = useUpdateExpenseComment(expense?.id ?? "");
  const deleteComment = useDeleteExpenseComment(expense?.id ?? "");
  const [commentText, setCommentText] = useState("");
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState("");
  const name = useMemberName(trip);
  const members = trip.members.map((m) => m.id);
  const otherDirectMembers = trip.isDirect ? trip.members.filter((m) => m.id !== trip.myMemberId) : [];
  const defaultDirectBack =
    otherDirectMembers.length === 1 && otherDirectMembers[0]
      ? `/friends/${encodeURIComponent(canonicalFriendKey(otherDirectMembers[0]))}`
      : trip.isDirect
        ? `/direct/${trip.id}`
        : `/trips/${trip.id}`;
  const backTo = backPath || params.get("returnTo") || (trip.isDirect ? defaultDirectBack : `/trips/${trip.id}`);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const kittyHolderId = trip.kittyEntries?.[0]?.holderMemberId ?? null;
  const sharedTextInit = [params.get("sharedText"), params.get("sharedUrl")].filter(Boolean).join(" ").trim();

  const savedInputs = expense?.splitInputs ?? null;
  const initialMode: SplitMode = !expense
    ? "equal"
    : (expense.splitMode === "percent" || expense.splitMode === "shares") && !savedInputs
      ? "exact"
      : expense.splitMode;

  const [currency, setCurrency] = useState(expense?.currency ?? params.get("cur") ?? trip.currency);
  const [amountText, setAmountText] = useState(
    expense ? amountToText(expense.amount, expense.currency) : params.get("amt") ? amountToText(Number(params.get("amt")), currency) : "",
  );
  const [description, setDescription] = useState(expense?.description ?? params.get("desc") ?? "");
  const [category, setCategory] = useState<Category>(
    expense?.category ?? (CATEGORIES.includes(params.get("cat") as Category) ? (params.get("cat") as Category) : "general"),
  );
  const [date, setDate] = useState(expense?.date ?? todayIso());
  const [receiptKey, setReceiptKey] = useState<string | null>(expense?.receiptKey ?? null);
  const [receiptMeta, setReceiptMeta] = useState<ReceiptMetadata | null>(expense?.receiptMeta ?? null);
  const [pinTag, setPinTag] = useState<PinTag | null>(expense?.pinTag ?? null);
  const [fromKitty, setFromKitty] = useState<boolean>(Boolean(expense?.fromKitty));
  const [hiddenFromMember, setHiddenFromMember] = useState<string | null>(expense?.hiddenFromMember ?? null);
  const [newPresetName, setNewPresetName] = useState("");
  const [savingPresetOpen, setSavingPresetOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // OCR Itemized split state
  const [ocrResult, setOcrResult] = useState<OcrReceiptResult | null>(null);
  const [ocrAssignments, setOcrAssignments] = useState<Record<number, Set<string>>>({});
  const [ocrUploading, setOcrUploading] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<number>(0);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [rawOcrText, setRawOcrText] = useState("");
  const [showRawOcrText, setShowRawOcrText] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [pasteModalOpen, setPasteModalOpen] = useState(params.get("paste") === "1" || Boolean(sharedTextInit));
  const [pasteText, setPasteText] = useState(sharedTextInit);
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [signedPhotoUrl, setSignedPhotoUrl] = useState<string | null>(null);
  const [photoLoading, setPhotoLoading] = useState(false);

  const payersInExpense = expense?.shares.filter((s) => s.paid > 0) ?? [];
  const [isMultiplePayer, setIsMultiplePayer] = useState(payersInExpense.length > 1);
  const payerParam = params.get("payerName")?.trim().toLowerCase();
  const matchedParamPayer = payerParam
    ? trip.members.find((m) => m.name.toLowerCase().includes(payerParam))?.id
    : undefined;
  const [payer, setPayer] = useState(
    payersInExpense.length === 1 ? payersInExpense[0]!.memberId : matchedParamPayer ?? trip.myMemberId,
  );
  const [multiplePaid, setMultiplePaid] = useState<Record<string, string>>(() =>
    expense && payersInExpense.length > 0
      ? Object.fromEntries(expense.shares.map((s) => [s.memberId, s.paid > 0 ? amountToText(s.paid, expense.currency) : ""]))
      : {},
  );
  const [payerSheetOpen, setPayerSheetOpen] = useState(false);
  const [singlePayerSheetOpen, setSinglePayerSheetOpen] = useState(false);
  const [payerSearch, setPayerSearch] = useState("");
  const [multiPayerSearch, setMultiPayerSearch] = useState("");
  const [splitSearch, setSplitSearch] = useState("");

  const [mode, setMode] = useState<SplitMode>(initialMode);
  const [included, setIncluded] = useState(() => {
    if (expense && initialMode === "equal") {
      return new Set(expense.shares.filter((s) => s.owed > 0).map((s) => s.memberId));
    }
    const withParam = params.get("with");
    if (!expense && withParam) {
      const wanted = withParam.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      const matchedIds = trip.members
        .filter((m) => m.id === trip.myMemberId || wanted.some((w) => m.name.toLowerCase().includes(w)))
        .map((m) => m.id);
      if (matchedIds.length > 0) return new Set(matchedIds);
    }
    return new Set(members);
  });
  const [exact, setExact] = useState<Record<string, string>>(() =>
    expense && initialMode === "exact"
      ? Object.fromEntries(expense.shares.filter((s) => s.owed > 0).map((s) => [s.memberId, amountToText(s.owed, expense.currency)]))
      : {},
  );
  const [percent, setPercent] = useState<Record<string, string>>(() =>
    initialMode === "percent" ? Object.fromEntries(Object.entries(savedInputs ?? {}).map(([m, v]) => [m, String(v)])) : {},
  );
  const [shares, setShares] = useState<Record<string, number>>(() =>
    Object.fromEntries(members.map((m) => [m, initialMode === "shares" ? (savedInputs?.[m] ?? 0) : 1])),
  );

  // Keep dynamic members synchronized cleanly when user picks/types direct split participants inline
  const prevMemberIdsRef = useRef<string[]>(members);
  useEffect(() => {
    const prev = prevMemberIdsRef.current;
    const added = members.filter((id) => !prev.includes(id));
    const removed = prev.filter((id) => !members.includes(id));
    if (added.length > 0 || removed.length > 0) {
      setIncluded((old) => {
        const next = new Set(old);
        for (const id of added) next.add(id);
        for (const id of removed) next.delete(id);
        return next;
      });
      setShares((old) => {
        const next = { ...old };
        for (const id of added) {
          if (next[id] === undefined) next[id] = 1;
        }
        return next;
      });
      if (removed.includes(payer)) setPayer(trip.myMemberId);
      if (hiddenFromMember && removed.includes(hiddenFromMember)) setHiddenFromMember(null);
      prevMemberIdsRef.current = members;
    }
  }, [members, payer, hiddenFromMember, trip.myMemberId]);

  const total = parseAmount(amountText, currency) ?? 0;
  const split = computeSplit(mode, total, members, included, exact, percent, shares, currency);
  const sumMultiplePaid = members.reduce((sum, m) => sum + (parseAmount(multiplePaid[m] ?? "", currency) ?? 0), 0);
  const multiplePaidValid = !isMultiplePayer || (sumMultiplePaid === total && total > 0);
  const hasValidDraftFriends = !isDraftDirect || draftFriends.some((f) => f.name.trim() !== "");
  const busy = save.isPending || remove.isPending || draftSaving;
  const canSave = total > 0 && description.trim() !== "" && split.valid && multiplePaidValid && hasValidDraftFriends && !busy;
  const fmt = (minor: number) => formatMoney(Math.round(minor), currency, lang);

  const handleReceiptPick = async (file: File) => {
    setOcrUploading(true);
    setOcrProgress(0);
    setOcrError(null);
    setShowRawOcrText(false);
    try {
      const compressedForVault = await compressReceiptForUpload(file);
      const [uploadRes, encodedImg, scanRes] = await Promise.all([
        uploadReceiptOfflineAware(compressedForVault).catch(() => null),
        encodeReceiptImageForAi(file),
        extractReceiptText(file, setOcrProgress).catch(() => ({ text: "", confidence: 0 })),
      ]);
      const r2Key = uploadRes?.r2Key ?? undefined;
      if (r2Key) setReceiptKey(r2Key);

      const rawText = scanRes.text.trim();
      setRawOcrText(rawText);

      if (encodedImg || rawText || r2Key) {
        let parsed: OcrReceiptResult;
        try {
          parsed = await ocr.mutateAsync({
            r2Key: r2Key && !isOfflineBlobKey(r2Key) ? r2Key : undefined,
            imageBase64: encodedImg?.imageBase64,
            mimeType: encodedImg?.mimeType,
            text: rawText || undefined,
            currency,
            source: "tesseract",
          });
        } catch {
          parsed = rawText
            ? { ...parseReceiptText(rawText, currency), extractionSource: "tesseract" }
            : {
                merchant: "Store / Restaurant",
                date: todayIso(),
                currency,
                items: [],
                taxMinor: 0,
                tipMinor: 0,
                totalMinor: 0,
                confidence: "low",
                extractionSource: "tesseract",
              };
        }

        setOcrResult(parsed);
        setOcrAssignments(Object.fromEntries(parsed.items.map((_item: unknown, i: number) => [i, new Set(members)])));
        return;
      }

      setOcrError("Could not read text clearly from this image. Try better lighting or paste the bill text.");
    } catch {
      setOcrError("Could not read text clearly from this image. Try better lighting or paste the bill text.");
    } finally {
      setOcrUploading(false);
      setOcrProgress(0);
    }
  };

  const tryApplyPaymentAlert = (rawText: string): boolean => {
    const sms = parsePaymentAlertText(rawText, currency);
    if (!sms) return false;
    setCurrency(sms.currency);
    setAmountText(amountToText(sms.amountMinor, sms.currency));
    setDescription(sms.merchant);
    setCategory(sms.category);
    if (sms.date) setDate(sms.date);
    showSnackbar({ message: t("ocr.smsParsedToast") });
    return true;
  };

  useEffect(() => {
    if (!expense && sharedTextInit && tryApplyPaymentAlert(sharedTextInit)) {
      setPasteModalOpen(false);
      setPasteText("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePasteParse = async () => {
    if (!pasteText.trim()) return;
    if (tryApplyPaymentAlert(pasteText)) {
      setPasteModalOpen(false);
      setPasteText("");
      return;
    }
    let parsed: OcrReceiptResult;
    try {
      parsed = await ocr.mutateAsync({ text: pasteText, currency, source: "regex" });
    } catch {
      parsed = parseReceiptText(pasteText, currency);
    }
    setRawOcrText(pasteText);
    setShowRawOcrText(false);
    setOcrResult(parsed);
    setOcrAssignments(Object.fromEntries(parsed.items.map((_item: unknown, i: number) => [i, new Set(members)])));
    setPasteModalOpen(false);
    setPasteText("");
  };

  const applyOcrSplit = () => {
    if (!ocrResult) return;
    const targetCurrency = ocrResult.currency || currency;
    const items = ocrResult.items.map((it, idx) => ({
      id: `item_${idx + 1}`,
      name: it.name,
      qty: it.qty ?? it.quantity ?? 1,
      quantity: it.qty ?? it.quantity ?? 1,
      ...(it.unitPriceMinor ? { unitPriceMinor: it.unitPriceMinor } : {}),
      priceMinor: it.priceMinor,
    }));

    let appliedTotal = ocrResult.totalMinor;
    if (items.length > 0) {
      const memberClaims = Object.fromEntries(
        members.map((mId) => [mId, items.filter((_, idx) => (ocrAssignments[idx] ?? new Set(members)).has(mId)).map((it) => it.id)]),
      );
      const sharesMap = prorateReceiptTaxesAndTips(
        items,
        ocrResult.taxMinor,
        ocrResult.tipMinor ?? 0,
        memberClaims,
        ocrResult.discountMinor ?? 0,
      );
      const memberTotals: Record<string, number> = Object.fromEntries(
        members.map((mId) => [mId, sharesMap[mId]?.totalMinor ?? 0]),
      );
      appliedTotal = Object.values(memberTotals).reduce((sum, v) => sum + v, 0);
      setMode("exact");
      setExact(Object.fromEntries(members.map((m) => [m, amountToText(memberTotals[m] ?? 0, targetCurrency)])));
    } else {
      appliedTotal = Math.max(0, ocrResult.totalMinor || (ocrResult.taxMinor + (ocrResult.tipMinor ?? 0) - (ocrResult.discountMinor ?? 0)));
      setMode("equal");
    }

    const inferredCat = inferExpenseCategoryFromReceipt(ocrResult);
    if (inferredCat !== "general") setCategory(inferredCat);
    if (ocrResult.currency) setCurrency(targetCurrency);
    setDescription(ocrResult.merchant);
    setDate(ocrResult.date);
    setAmountText(appliedTotal > 0 ? amountToText(appliedTotal, targetCurrency) : "");
    setReceiptMeta({
      merchant: ocrResult.merchant || undefined,
      address: ocrResult.address || undefined,
      phone: ocrResult.phone || undefined,
      invoiceNo: ocrResult.invoiceNo || undefined,
      tableNo: ocrResult.tableNo || undefined,
      customerName: ocrResult.customerName || undefined,
      paymentMode: ocrResult.paymentMode || undefined,
      gstin: ocrResult.gstin || undefined,
      date: ocrResult.date || undefined,
      time: ocrResult.time || undefined,
      subtotalMinor: ocrResult.subtotalMinor ?? items.reduce((s, it) => s + it.priceMinor, 0),
      taxBreakdown: ocrResult.taxBreakdown,
      taxMinor: ocrResult.taxMinor,
      tipMinor: ocrResult.tipMinor ?? 0,
      discountMinor: ocrResult.discountMinor ?? 0,
      totalMinor: appliedTotal,
      items,
    });
    setOcrResult(null);
    setShowRawOcrText(false);
  };

  const buildMappedExpenseInput = (realTrip: TripDetail): ExpenseInput => {
    const idMap = new Map<string, string>();
    idMap.set(trip.myMemberId, realTrip.myMemberId);
    const remainingReal = realTrip.members.filter((m) => m.id !== realTrip.myMemberId);
    const usedReal = new Set<string>();
    for (const dm of trip.members) {
      if (dm.id === trip.myMemberId) continue;
      const hit =
        remainingReal.find((rm) => !usedReal.has(rm.id) && dm.userId && rm.userId === dm.userId) ??
        remainingReal.find(
          (rm) => !usedReal.has(rm.id) && dm.email && rm.email && rm.email.toLowerCase() === dm.email.toLowerCase(),
        ) ??
        remainingReal.find(
          (rm) => !usedReal.has(rm.id) && rm.name.trim().toLowerCase() === dm.name.trim().toLowerCase(),
        ) ??
        remainingReal.find((rm) => !usedReal.has(rm.id));
      if (hit) {
        usedReal.add(hit.id);
        idMap.set(dm.id, hit.id);
      }
    }
    const mapId = (id: string) => idMap.get(id) ?? id;
    const mappedHidden = hiddenFromMember ? mapId(hiddenFromMember) : null;
    return {
      description: description.trim(),
      category,
      currency,
      amount: total,
      date,
      splitMode: mode,
      receiptKey,
      receiptMeta,
      fromKitty,
      hiddenFromMember: mappedHidden,
      pinTag,
      splitInputs:
        mode === "percent"
          ? Object.fromEntries(members.map((m) => [mapId(m), m === hiddenFromMember ? 0 : Number(percent[m] || 0)]))
          : mode === "shares"
            ? Object.fromEntries(members.map((m) => [mapId(m), m === hiddenFromMember ? 0 : (shares[m] ?? 0)]))
            : null,
      shares: members.map((m) => ({
        memberId: mapId(m),
        paid:
          m === hiddenFromMember
            ? 0
            : fromKitty && kittyHolderId
              ? m === kittyHolderId
                ? total
                : 0
              : isMultiplePayer
                ? (parseAmount(multiplePaid[m] ?? "", currency) ?? 0)
                : m === payer
                  ? total
                  : 0,
        owed: m === hiddenFromMember ? 0 : (split.amounts[m] ?? 0),
      })),
    };
  };

  const submit = () => {
    if (isDraftDirect && onSaveDraftDirect) {
      void onSaveDraftDirect(buildMappedExpenseInput).catch(() => undefined);
      return;
    }
    save.mutate(
      buildMappedExpenseInput(trip),
      {
        onSuccess: (res) => {
          if (res?.offlineQueued) {
            showSnackbar({ message: t("offline.savedToast") });
          }
          navigate(backTo, { replace: true });
        },
      },
    );
  };

  return (
    <Screen
      back={backTo}
      action={
        <div className="space-y-2">
          <ErrorNote error={save.error ?? remove.error ?? draftError} />
          {isDraftDirect && !hasValidDraftFriends && (total > 0 || description.trim() !== "") && (
            <p className="text-center text-xs font-semibold text-saffron-700">{t("expense.pickFriendHint")}</p>
          )}
          <PrimaryButton disabled={!canSave} onClick={submit}>
            <CheckIcon size={20} weight="bold" />
            {t("expense.save")}
            {total > 0 && <span className="num">· {fmt(total)}</span>}
          </PrimaryButton>
        </div>
      }
    >
      {/* Line 1: Clean Title + Delete */}
      <div className="mb-3 flex items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          {trip.isDirect && !destinationHeader && (
            <span className="mb-1 inline-flex items-center rounded-full border border-saffron-400/40 bg-saffron-100/80 px-2.5 py-0.5 text-[11px] font-bold text-saffron-700">
              {t("expense.directSplitBadge")}
            </span>
          )}
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">{t(expense ? "expense.editTitle" : "expense.title")}</h1>
        </div>
        {expense && (
          <button
            type="button"
            aria-label={t("expense.delete")}
            onClick={() => setConfirmDelete(true)}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-owe-600 hover:bg-owe-50"
          >
            <TrashIcon size={18} weight="bold" />
          </button>
        )}
      </div>

      {destinationHeader && <div className="mb-3">{destinationHeader}</div>}

      {/* Line 2: Dedicated Camera Snap · Upload Receipt · Paste Text */}
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) setCropFile(f);
        }}
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) setCropFile(f);
        }}
      />
      <div
        className={cn(
          "mb-3 grid grid-cols-3 gap-1.5 rounded-card border p-1 shadow-card",
          params.get("scan") === "1" ? "border-saffron-400/60 bg-saffron-100/20" : "border-line bg-surface",
        )}
      >
        <button
          type="button"
          disabled={ocrUploading || ocr.isPending}
          onClick={() => cameraRef.current?.click()}
          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-canvas px-2 py-2 text-xs font-bold text-ink transition hover:border-ink/40 disabled:opacity-50"
        >
          <CameraIcon size={15} weight="duotone" className="shrink-0 text-saffron-400" />
          <span className="whitespace-nowrap">{t("ocr.snapBtn")}</span>
        </button>
        <button
          type="button"
          disabled={ocrUploading || ocr.isPending}
          onClick={() => fileRef.current?.click()}
          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-canvas px-2 py-2 text-xs font-bold text-ink transition hover:border-ink/40 disabled:opacity-50"
        >
          <UploadSimpleIcon size={15} weight="duotone" className="shrink-0 text-ink" />
          <span className="whitespace-nowrap">{t("ocr.uploadBtn")}</span>
        </button>
        <button
          type="button"
          onClick={() => setPasteModalOpen(true)}
          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-canvas px-2 py-2 text-xs font-bold text-ink transition hover:border-ink/40"
        >
          <FileTextIcon size={15} weight="duotone" className="shrink-0 text-muted" />
          <span className="whitespace-nowrap">{t("ocr.parseBtn")}</span>
        </button>
      </div>

      {(ocrUploading || ocr.isPending) && (
        <div className="mb-3 flex items-center gap-2.5 rounded-md border border-saffron-400/40 bg-surface px-3.5 py-2.5 text-xs font-bold text-ink">
          <span className="size-4 shrink-0 animate-spin rounded-full border-2 border-line border-t-saffron-400" />
          <span>{`${t("ocr.scanning")}${ocrProgress > 0 ? ` ${ocrProgress}%` : ""}`}</span>
        </div>
      )}

      {ocrError && (
        <div className="mb-3 flex items-center justify-between rounded-md border border-saffron-400/40 bg-saffron-100 px-4 py-2.5 text-xs font-semibold text-saffron-700">
          <span>{ocrError}</span>
          <button type="button" onClick={() => setOcrError(null)} className="ml-2 hover:opacity-80">
            <XIcon size={14} weight="bold" />
          </button>
        </div>
      )}

      <Card className="p-4">
        <div className="flex items-center justify-between">
          <label htmlFor="amount" className="text-sm font-semibold text-muted">
            {t("expense.amount")}
          </label>
          <CurrencyPicker value={currency} onChange={setCurrency} />
        </div>
        <input
          id="amount"
          inputMode={minorDigits(currency) > 0 ? "decimal" : "numeric"}
          autoComplete="off"
          autoFocus={!expense}
          placeholder="0"
          value={amountText}
          onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
          className="num mt-1 w-full bg-transparent text-5xl font-extrabold tracking-tight text-ink placeholder:text-line focus:outline-none"
        />

        <div className="mt-4">
          <input
            id="description"
            maxLength={120}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("expense.descriptionPlaceholder")}
            className={inputClass}
          />
          {receiptKey && (
            <div className="mt-2.5 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (isOfflineBlobKey(receiptKey)) {
                      showSnackbar({ message: t("offline.photoSavedLocal") });
                      return;
                    }
                    setPhotoModalOpen(true);
                    setPhotoLoading(true);
                    try {
                      const res = await fetchSignedReceiptUrl(receiptKey);
                      setSignedPhotoUrl(res.url);
                    } catch {
                      setSignedPhotoUrl(null);
                    } finally {
                      setPhotoLoading(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-ink hover:border-ink"
                >
                  <ReceiptIcon size={14} weight="bold" className="text-saffron-400" />
                  {isOfflineBlobKey(receiptKey) ? t("offline.photoSavedLocal") : t("friends.viewBillPhoto")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReceiptKey(null);
                    setSignedPhotoUrl(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-bold text-owe-600 hover:bg-owe-50"
                >
                  <TrashIcon size={13} weight="bold" />
                  {t("common.delete")}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-muted">{t("phase5.pinLabel")}:</span>
                <button
                  type="button"
                  onClick={() => setPinTag(null)}
                  className={cn(
                    "rounded px-2 py-0.5 text-[11px] font-bold border",
                    pinTag === null ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-muted",
                  )}
                >
                  {t("phase5.pinNone")}
                </button>
                {PIN_TAGS.map((pt) => (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => setPinTag(pt)}
                    className={cn(
                      "rounded px-2 py-0.5 text-[11px] font-bold border",
                      pinTag === pt ? "border-saffron-400 bg-saffron-100 text-saffron-700" : "border-line bg-canvas text-muted",
                    )}
                  >
                    {t(`phase5.pins.${pt}`)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {receiptMeta && (
            <div className="mt-3 rounded-[14px] border border-line bg-canvas/70 p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 font-bold text-ink">
                  <ReceiptIcon size={15} weight="duotone" className="shrink-0 text-saffron-700" />
                  <span className="truncate">{receiptMeta.merchant || t("ocr.billDetails")}</span>
                  {receiptMeta.invoiceNo && (
                    <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                      {receiptMeta.invoiceNo}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const items = (receiptMeta.items ?? []).map((it, idx) => ({
                        id: it.id ?? `item_${idx + 1}`,
                        name: it.name,
                        qty: it.qty ?? it.quantity ?? 1,
                        quantity: it.qty ?? it.quantity ?? 1,
                        unitPriceMinor: it.unitPriceMinor,
                        priceMinor: it.priceMinor,
                      }));
                      setOcrResult({
                        merchant: receiptMeta.merchant || description || "Store / Restaurant",
                        address: receiptMeta.address,
                        phone: receiptMeta.phone,
                        invoiceNo: receiptMeta.invoiceNo,
                        tableNo: receiptMeta.tableNo,
                        customerName: receiptMeta.customerName,
                        paymentMode: receiptMeta.paymentMode,
                        gstin: receiptMeta.gstin,
                        date: receiptMeta.date || date,
                        time: receiptMeta.time,
                        currency,
                        items,
                        subtotalMinor: receiptMeta.subtotalMinor,
                        taxBreakdown: receiptMeta.taxBreakdown,
                        taxMinor: receiptMeta.taxMinor ?? 0,
                        tipMinor: receiptMeta.tipMinor ?? 0,
                        discountMinor: receiptMeta.discountMinor ?? 0,
                        totalMinor: receiptMeta.totalMinor ?? total,
                        extractionSource: "gemini",
                      });
                      setOcrAssignments(Object.fromEntries(items.map((_, i) => [i, new Set(members)])));
                    }}
                    className="rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-bold text-ink hover:border-ink/40"
                  >
                    {t("ocr.editItems")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setReceiptMeta(null)}
                    aria-label={t("common.delete")}
                    className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-owe-600"
                  >
                    <XIcon size={14} weight="bold" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
                {receiptMeta.time && <span>{t("ocr.time")}: <strong className="text-ink">{receiptMeta.time}</strong></span>}
                {receiptMeta.tableNo && <span>{t("ocr.tableNo")}: <strong className="text-ink">{receiptMeta.tableNo}</strong></span>}
                {receiptMeta.customerName && <span>{t("ocr.customer")}: <strong className="text-ink">{receiptMeta.customerName}</strong></span>}
                {receiptMeta.paymentMode && <span className="capitalize">{t("ocr.paymentMode")}: <strong className="text-ink">{receiptMeta.paymentMode}</strong></span>}
                {receiptMeta.phone && <span>{t("ocr.phone")}: <strong className="text-ink">{receiptMeta.phone}</strong></span>}
                {receiptMeta.gstin && <span>GSTIN: <strong className="text-ink">{receiptMeta.gstin}</strong></span>}
              </div>

              {receiptMeta.address && (
                <p className="truncate text-[11px] text-muted">{receiptMeta.address}</p>
              )}

              {(receiptMeta.items?.length ?? 0) > 0 && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2 text-[11px] text-muted">
                  <span><strong className="text-ink">{receiptMeta.items!.length}</strong> items</span>
                  {receiptMeta.subtotalMinor ? <span>{t("ocr.subtotal")}: <strong className="num text-ink">{fmt(receiptMeta.subtotalMinor)}</strong></span> : null}
                  {receiptMeta.taxBreakdown?.length ? (
                    receiptMeta.taxBreakdown.map((tb, i) => (
                      <span key={i}>{tb.label}: <strong className="num text-ink">{fmt(tb.amountMinor)}</strong></span>
                    ))
                  ) : receiptMeta.taxMinor ? (
                    <span>{t("ocr.tax")}: <strong className="num text-ink">{fmt(receiptMeta.taxMinor)}</strong></span>
                  ) : null}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mt-3.5 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]" aria-label={t("expense.category")}>
          {CATEGORIES.map((c) => {
            const Glyph = CATEGORY_ICONS[c];
            const selected = c === category;
            return (
              <button
                key={c}
                type="button"
                aria-pressed={selected}
                onClick={() => setCategory(c)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition",
                  selected ? "border-ink bg-ink text-canvas" : "border-line bg-canvas/60 text-muted hover:text-ink",
                )}
              >
                <Glyph size={15} weight={selected ? "fill" : "duotone"} />
                <span className="whitespace-nowrap">{t(`categories.${c}`)}</span>
              </button>
            );
          })}
        </div>

        {destinationHeader ? (
          <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-line pt-3">
            <span className="truncate text-xs font-semibold text-muted">
              {trip.isDirect ? t("expense.directSplitBadge") : trip.name}
            </span>
            <label htmlFor="date" className="flex items-center gap-2 text-xs font-semibold text-muted">
              <span>{t("expense.date")}</span>
              <input
                id="date"
                type="date"
                required
                value={date}
                onChange={(e) => e.target.value && setDate(e.target.value)}
                className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-bold text-ink focus:border-ink focus:outline-none"
              />
            </label>
          </div>
        ) : (
          <div className="mt-3.5 grid grid-cols-2 gap-3 border-t border-line pt-3">
            {trip.isDirect ? (
              <div className="min-w-0">
                <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-muted">{t("expense.splitWithLabel")}</span>
                <div className="flex min-h-[40px] flex-col justify-center rounded-md border border-line bg-canvas px-3 py-1.5">
                  <span className="truncate text-sm font-bold text-ink">
                    {otherDirectMembers.map((m) => m.name).join(", ") || trip.name}
                  </span>
                  <span className="flex items-center gap-1 truncate text-[10px] font-medium text-muted">
                    {otherDirectMembers.some((m) => m.hasEmail || m.userId || m.email) ? (
                      <>
                        <EnvelopeSimpleIcon size={11} weight="bold" className="shrink-0 text-owed-700" />
                        <span className="truncate">{t("expense.memberEmailActive")}</span>
                      </>
                    ) : (
                      t("expense.noGroupNeeded")
                    )}
                  </span>
                </div>
              </div>
            ) : (
              <Field label={t("expense.group")} htmlFor="group">
                <select
                  id="group"
                  value={trip.id}
                  disabled={Boolean(expense)}
                  onChange={(e) => navigate(`/trips/${e.target.value}/expenses/new`, { replace: true })}
                  className={cn(inputClass, "disabled:text-muted")}
                >
                  {[trip, ...(trips.data ?? []).filter((g) => g.id !== trip.id)].map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label={t("expense.date")} htmlFor="date">
              <input id="date" type="date" required value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className={inputClass} />
            </Field>
          </div>
        )}
      </Card>

      <h2 className="mb-2 mt-5 px-1 text-xs font-bold uppercase tracking-wider text-muted">{t("expense.paidBy")}</h2>
      {kittyHolderId && (
        <div className="mb-3 flex items-center justify-between rounded-md border border-saffron-400/50 bg-saffron-100/50 px-3.5 py-2.5">
          <span className="text-xs font-bold text-saffron-700">{t("phase5.paidFromKitty")}</span>
          <input
            type="checkbox"
            checked={fromKitty}
            onChange={(e) => {
              const checked = e.target.checked;
              setFromKitty(checked);
              if (checked) {
                setIsMultiplePayer(false);
                setPayer(kittyHolderId);
              }
            }}
            className="size-4 accent-ink"
          />
        </div>
      )}
      {!fromKitty && (
        <div className="flex flex-wrap items-center gap-2">
          {trip.members.length <= 5 ? (
            trip.members.map((m) => (
              <Chip
                key={m.id}
                selected={!isMultiplePayer && payer === m.id}
                onClick={() => {
                  setIsMultiplePayer(false);
                  setPayer(m.id);
                }}
              >
                <Avatar id={m.id} name={m.name} avatar={m.avatar} size="sm" />
                <span className="max-w-[120px] truncate">{name(m.id)}</span>
              </Chip>
            ))
          ) : (
            <>
              <Chip
                selected={!isMultiplePayer && payer === trip.myMemberId}
                onClick={() => {
                  setIsMultiplePayer(false);
                  setPayer(trip.myMemberId);
                }}
              >
                <Avatar
                  id={trip.myMemberId}
                  name={trip.members.find((m) => m.id === trip.myMemberId)?.name ?? "You"}
                  avatar={trip.members.find((m) => m.id === trip.myMemberId)?.avatar}
                  size="sm"
                />
                <span>{t("common.you")}</span>
              </Chip>
              {!isMultiplePayer && payer !== trip.myMemberId && (() => {
                const chosen = trip.members.find((m) => m.id === payer);
                if (!chosen) return null;
                return (
                  <Chip selected onClick={() => setSinglePayerSheetOpen(true)}>
                    <Avatar id={chosen.id} name={chosen.name} avatar={chosen.avatar} size="sm" />
                    <span className="max-w-[120px] truncate">{chosen.name}</span>
                  </Chip>
                );
              })()}
              <button
                type="button"
                onClick={() => {
                  setPayerSearch("");
                  setSinglePayerSheetOpen(true);
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-bold text-ink hover:border-ink/40"
              >
                <MagnifyingGlassIcon size={14} weight="bold" className="text-muted" />
                <span>{t("expense.selectPayerBtn", { count: trip.members.length })}</span>
                <CaretDownIcon size={12} weight="bold" className="text-muted" />
              </button>
            </>
          )}
          <Chip
            selected={isMultiplePayer}
            onClick={() => {
              setMultiPayerSearch("");
              setIsMultiplePayer(true);
              setPayerSheetOpen(true);
            }}
          >
            <UsersThreeIcon size={18} weight="bold" />
            {t("expense.multiplePeople")}
          </Chip>
        </div>
      )}

      {/* Secret Shagun / Surprise Gift Toggle (groups with 3+ members only) */}
      {!trip.isDirect && members.length > 2 && (
        <Card className="mt-4 space-y-2 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-ink">{t("phase5.giftToggle")}</span>
            <input
              type="checkbox"
              checked={hiddenFromMember !== null}
              onChange={(e) => {
                if (e.target.checked) {
                  const candidate = members.find((m) => m !== trip.myMemberId) ?? null;
                  setHiddenFromMember(candidate);
                  if (candidate) {
                    const next = new Set(included);
                    next.delete(candidate);
                    setIncluded(next);
                  }
                } else {
                  setHiddenFromMember(null);
                }
              }}
              className="size-4 accent-ink"
            />
          </div>
          {hiddenFromMember !== null && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted">{t("phase5.giftHideLabel")}:</span>
                <select
                  value={hiddenFromMember}
                  onChange={(e) => {
                    const target = e.target.value;
                    setHiddenFromMember(target);
                    const next = new Set(included);
                    next.delete(target);
                    setIncluded(next);
                    if (payer === target) setPayer(trip.myMemberId);
                  }}
                  className="rounded border border-line bg-canvas px-2 py-1 text-xs font-bold text-ink"
                >
                  {trip.members
                    .filter((m) => m.id !== trip.myMemberId)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </div>
              <p className="text-[11px] text-muted">{t("phase5.giftHint")}</p>
            </div>
          )}
        </Card>
      )}

      {!fromKitty && isMultiplePayer && (
        <div className="mt-3 flex items-center justify-between rounded-md border border-line bg-canvas p-3.5">
          <p className={cn("text-xs font-semibold", sumMultiplePaid === total ? "text-owed-700" : "text-owe-600")}>
            {t("expense.totalPaid", { paid: fmt(sumMultiplePaid), total: total > 0 ? fmt(total) : "–" })}
          </p>
          <button type="button" onClick={() => setPayerSheetOpen(true)} className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink">
            {t("common.edit")}
          </button>
        </div>
      )}

      <div className="mb-2 mt-5 flex items-center justify-between px-1">
        <h2 className="text-xs font-bold uppercase tracking-wider text-muted">{t("expense.splitHow")}</h2>
        <div className="flex items-center gap-3">
          {mode === "equal" && split.valid && total > 0 && split.per !== undefined && (
            <span className="num text-xs font-semibold text-muted">{t("expense.perPerson", { amount: fmt(split.per) })}</span>
          )}
          {!trip.isDirect && (
            <button
              type="button"
              onClick={() => setSavingPresetOpen((s) => !s)}
              className="text-xs font-bold text-ink hover:underline"
            >
              + {t("phase5.presetSave")}
            </button>
          )}
        </div>
      </div>

      {/* Squad Split Presets */}
      {(trip.presets && trip.presets.length > 0 || savingPresetOpen) && (
        <div className="mb-3 space-y-2">
          {trip.presets && trip.presets.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {trip.presets.map((pr) => (
                <div key={pr.id} className="inline-flex items-center rounded-full border border-line bg-surface">
                  <button
                    type="button"
                    onClick={() => {
                      setMode("equal");
                      setIncluded(new Set(pr.memberIds.filter((id) => id !== hiddenFromMember)));
                    }}
                    className="py-1 pl-3 pr-1.5 text-xs font-bold text-ink hover:opacity-80"
                  >
                    {pr.name} ({pr.memberIds.length})
                  </button>
                  <button
                    type="button"
                    disabled={savePresets.isPending}
                    onClick={() => savePresets.mutate((trip.presets ?? []).filter((x) => x.id !== pr.id))}
                    className="pr-2 text-muted hover:text-owe-600"
                    aria-label={t("common.delete")}
                  >
                    <XIcon size={12} weight="bold" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {savingPresetOpen && (
            <div className="flex gap-2">
              <input
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                placeholder={t("phase5.presetNamePlaceholder")}
                className={cn(inputClass, "py-1.5 text-xs")}
              />
              <button
                type="button"
                disabled={!newPresetName.trim() || savePresets.isPending}
                onClick={() => {
                  const next = [
                    ...(trip.presets ?? []),
                    { id: String(Date.now()), name: newPresetName.trim(), memberIds: [...included] },
                  ];
                  savePresets.mutate(next, {
                    onSuccess: () => {
                      setNewPresetName("");
                      setSavingPresetOpen(false);
                    },
                  });
                }}
                className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
              >
                {t("common.save")}
              </button>
            </div>
          )}
        </div>
      )}

      <Segmented
        label={t("expense.splitHow")}
        value={mode}
        onChange={setMode}
        options={(["equal", "exact", "percent", "shares"] as const).map((m) => ({ value: m, label: t(`expense.modes.${m}`) }))}
      />

      <Card className="mt-3 overflow-hidden">
        {(() => {
          const visibleMembers = trip.members.filter(({ id: m }) => m !== hiddenFromMember);
          const q = splitSearch.trim().toLowerCase();
          const filteredMembers = q
            ? visibleMembers.filter(
                (m) =>
                  m.name.toLowerCase().includes(q) ||
                  name(m.id).toLowerCase().includes(q) ||
                  (m.email && m.email.toLowerCase().includes(q)),
              )
            : visibleMembers;
          const showTools = visibleMembers.length > 6;
          return (
            <>
              {showTools && (
                <div className="flex items-center gap-2 border-b border-line bg-canvas/60 px-3 py-2">
                  <div className="relative flex-1">
                    <MagnifyingGlassIcon size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
                    <input
                      value={splitSearch}
                      onChange={(e) => setSplitSearch(e.target.value)}
                      placeholder={t("expense.searchPeople")}
                      className="w-full rounded-md border border-line bg-surface py-1.5 pl-8 pr-2 text-xs text-ink placeholder:text-muted focus:border-ink focus:outline-none"
                    />
                  </div>
                  {mode === "equal" && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="num text-[11px] font-bold text-muted">
                        {t("expense.includedCount", {
                          selected: visibleMembers.filter((m) => included.has(m.id)).length,
                          total: visibleMembers.length,
                        })}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setIncluded(
                            visibleMembers.every((m) => included.has(m.id))
                              ? new Set([trip.myMemberId])
                              : new Set(visibleMembers.map((m) => m.id)),
                          )
                        }
                        className="rounded border border-line bg-surface px-2 py-1 text-[11px] font-bold text-ink hover:border-ink/40"
                      >
                        {visibleMembers.every((m) => included.has(m.id)) ? t("expense.clearAll") : t("expense.selectAll")}
                      </button>
                    </div>
                  )}
                </div>
              )}
              <ul className={cn("divide-y divide-line", showTools && "max-h-[340px] overflow-y-auto")}>
                {filteredMembers.length === 0 ? (
                  <li className="px-4 py-6 text-center text-xs text-muted">{t("expense.noSearchMatches", { query: splitSearch })}</li>
                ) : (
                  filteredMembers.map(({ id: m, name: fullName, avatar }) => {
                    const share = split.amounts[m];
                    const pct = total > 0 && share ? Math.min(100, Math.round((share / total) * 100)) : 0;
                    return (
                      <li key={m} className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar id={m} name={fullName} avatar={avatar} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-semibold text-ink">{name(m)}</span>
                            {mode !== "exact" && (
                              <span className="num block text-xs text-muted">
                                {share !== undefined && total > 0 ? `${fmt(share)}${pct > 0 ? ` · ${pct}%` : ""}` : "–"}
                              </span>
                            )}
                          </span>
                          {mode === "equal" && (
                            <input
                              type="checkbox"
                              checked={included.has(m)}
                              onChange={(e) => {
                                const next = new Set(included);
                                if (e.target.checked) next.add(m);
                                else next.delete(m);
                                setIncluded(next);
                              }}
                              className="size-5 accent-ink"
                            />
                          )}
                          {mode === "exact" && (
                            <input
                              inputMode="decimal"
                              placeholder="0"
                              value={exact[m] ?? ""}
                              onChange={(e) => setExact({ ...exact, [m]: e.target.value.replace(/[^\d.]/g, "") })}
                              className={cn(inputBase, "num w-28 text-right")}
                            />
                          )}
                          {mode === "percent" && (
                            <span className="relative">
                              <input
                                inputMode="decimal"
                                placeholder="0"
                                value={percent[m] ?? ""}
                                onChange={(e) => setPercent({ ...percent, [m]: e.target.value.replace(/[^\d.]/g, "") })}
                                className={cn(inputBase, "num w-24 pr-8 text-right")}
                              />
                              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted">%</span>
                            </span>
                          )}
                          {mode === "shares" && (
                            <span className="flex items-center gap-1">
                              <button type="button" onClick={() => setShares({ ...shares, [m]: Math.max(0, (shares[m] ?? 0) - 1) })} className="inline-flex size-9 items-center justify-center rounded-md border border-line hover:border-ink/40">
                                <MinusIcon size={16} weight="bold" />
                              </button>
                              <span className="num w-8 text-center text-lg font-bold">{shares[m] ?? 0}</span>
                              <button type="button" onClick={() => setShares({ ...shares, [m]: (shares[m] ?? 0) + 1 })} className="inline-flex size-9 items-center justify-center rounded-md border border-line hover:border-ink/40">
                                <PlusIcon size={16} weight="bold" />
                              </button>
                            </span>
                          )}
                        </div>
                        {total > 0 && pct > 0 && (
                          <div className="mt-2 h-1 overflow-hidden rounded-full bg-canvas">
                            <div className="h-full rounded-full bg-ink/80 transition-all duration-200" style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </li>
                    );
                  })
                )}
              </ul>
            </>
          );
        })()}
      </Card>

      {/* Expense Comments (when viewing/editing existing expense) */}
      {expense && (
        <Card className="mt-5 space-y-3 p-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">{t("finalSpec.flat.commentsTitle")}</h2>
          {(commentsQuery.data ?? []).length > 0 && (
            <div className="space-y-2">
              {(commentsQuery.data ?? []).map((cm) => (
                <div key={cm.id} className="rounded-md border border-line bg-canvas px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-bold text-ink">{cm.authorName}</p>
                    {cm.authorUserId === me.id && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCommentId(cm.id);
                            setEditingCommentBody(cm.body);
                          }}
                          className="text-[11px] font-bold text-muted hover:text-ink"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={deleteComment.isPending}
                          onClick={() => deleteComment.mutate(cm.id)}
                          className="text-[11px] font-bold text-muted hover:text-owe-600"
                        >
                          {t("common.delete")}
                        </button>
                      </div>
                    )}
                  </div>
                  {editingCommentId === cm.id ? (
                    <div className="mt-1.5 flex gap-1.5">
                      <input
                        value={editingCommentBody}
                        onChange={(e) => setEditingCommentBody(e.target.value)}
                        className={cn(inputClass, "py-1 text-xs")}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          updateComment.mutate(
                            { commentId: cm.id, body: editingCommentBody.trim() },
                            { onSuccess: () => setEditingCommentId(null) },
                          )
                        }
                        className="rounded bg-ink px-2.5 text-xs font-bold text-canvas"
                      >
                        {t("common.save")}
                      </button>
                    </div>
                  ) : (
                    <p className="text-xs text-muted">{cm.body}</p>
                  )}
                </div>
              ))}
            </div>
          )}
          <ErrorNote error={addComment.error ?? updateComment.error ?? deleteComment.error} />
          <div className="flex gap-2">
            <input
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder={t("finalSpec.flat.commentPlaceholder")}
              className={cn(inputClass, "py-2 text-xs")}
            />
            <button
              type="button"
              disabled={!commentText.trim() || addComment.isPending}
              onClick={() => {
                if (!commentText.trim()) return;
                addComment.mutate(commentText.trim(), { onSuccess: () => setCommentText("") });
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-ink px-3 py-2 text-xs font-bold text-canvas disabled:opacity-50"
            >
              <PaperPlaneRightIcon size={14} weight="bold" />
              {t("finalSpec.flat.postComment")}
            </button>
          </div>
        </Card>
      )}

      {/* Single-payer search sheet (for groups with 6+ members) */}
      <Sheet open={singlePayerSheetOpen} onClose={() => setSinglePayerSheetOpen(false)} label={t("expense.selectPayerTitle")}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-extrabold">{t("expense.selectPayerTitle")}</h2>
          <button type="button" onClick={() => setSinglePayerSheetOpen(false)} className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface">
            <XIcon size={20} weight="bold" />
          </button>
        </div>
        <div className="relative mb-3">
          <MagnifyingGlassIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            autoFocus
            value={payerSearch}
            onChange={(e) => setPayerSearch(e.target.value)}
            placeholder={t("expense.searchPeople")}
            className={cn(inputClass, "pl-9 py-2 text-sm")}
          />
        </div>
        <Card className="max-h-[52dvh] divide-y divide-line overflow-y-auto">
          {(() => {
            const pq = payerSearch.trim().toLowerCase();
            const list = pq
              ? trip.members.filter((m) => m.name.toLowerCase().includes(pq) || name(m.id).toLowerCase().includes(pq))
              : trip.members;
            if (list.length === 0) {
              return <p className="px-4 py-6 text-center text-xs text-muted">{t("expense.noSearchMatches", { query: payerSearch })}</p>;
            }
            return list.map((m) => {
              const selected = !isMultiplePayer && payer === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setIsMultiplePayer(false);
                    setPayer(m.id);
                    setSinglePayerSheetOpen(false);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-canvas/70"
                >
                  <Avatar id={m.id} name={m.name} avatar={m.avatar} size="sm" />
                  <span className="flex-1 truncate font-semibold text-ink">{name(m.id)}</span>
                  {selected && <CheckIcon size={16} weight="bold" className="shrink-0 text-ink" />}
                </button>
              );
            });
          })()}
        </Card>
      </Sheet>

      {/* Multi-payer sheet */}
      <Sheet open={payerSheetOpen} onClose={() => setPayerSheetOpen(false)} label={t("expense.multiplePaidTitle")}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-extrabold">{t("expense.multiplePaidTitle")}</h2>
          <button type="button" onClick={() => setPayerSheetOpen(false)} className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface">
            <XIcon size={20} weight="bold" />
          </button>
        </div>
        {trip.members.length > 6 && (
          <div className="relative mb-3">
            <MagnifyingGlassIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={multiPayerSearch}
              onChange={(e) => setMultiPayerSearch(e.target.value)}
              placeholder={t("expense.searchPeople")}
              className={cn(inputClass, "pl-9 py-2 text-sm")}
            />
          </div>
        )}
        <Card className="max-h-[50dvh] divide-y divide-line overflow-y-auto">
          {(() => {
            const mq = multiPayerSearch.trim().toLowerCase();
            const list = mq
              ? trip.members.filter((m) => m.name.toLowerCase().includes(mq) || name(m.id).toLowerCase().includes(mq))
              : trip.members;
            return list.map((m) => (
              <div key={m.id} className="flex items-center gap-3 p-3.5">
                <Avatar id={m.id} name={m.name} avatar={m.avatar} size="sm" />
                <span className="flex-1 truncate font-semibold">{name(m.id)}</span>
                <input
                  inputMode="decimal"
                  placeholder="0"
                  value={multiplePaid[m.id] ?? ""}
                  onChange={(e) => setMultiplePaid((p) => ({ ...p, [m.id]: e.target.value.replace(/[^0-9.]/g, "") }))}
                  className={cn(inputBase, "num w-28 text-right font-bold")}
                />
              </div>
            ));
          })()}
        </Card>
        <div className="mt-4 space-y-2">
          {total !== sumMultiplePaid && sumMultiplePaid > 0 && (
            <button type="button" onClick={() => setAmountText(amountToText(sumMultiplePaid, currency))} className="w-full rounded-md border border-line bg-surface py-2.5 text-xs font-bold text-ink hover:border-ink/40">
              {t("expense.useAsTotal", { amount: fmt(sumMultiplePaid) })}
            </button>
          )}
          <PrimaryButton onClick={() => setPayerSheetOpen(false)}>{t("common.done")}</PrimaryButton>
        </div>
      </Sheet>

      {/* Paste Bill Text Sheet */}
      <Sheet open={pasteModalOpen} onClose={() => setPasteModalOpen(false)} label={t("ocr.pasteTitle")}>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("ocr.pasteTitle")}</h2>
            <button type="button" onClick={() => setPasteModalOpen(false)} className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface">
              <XIcon size={20} weight="bold" />
            </button>
          </div>
          <p className="text-xs text-muted">{t("ocr.pastePlaceholder")}</p>
          <textarea
            rows={8}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={`TOIT Indiranagar\n1. Wood-Fired Pizza 540.00\n2. Tintin Beer 375.00\nCGST 22.88\nSGST 22.88\nTotal 960.76`}
            className={cn(inputClass, "font-mono text-xs leading-relaxed")}
          />
          <PrimaryButton disabled={!pasteText.trim()} onClick={handlePasteParse}>
            <FileTextIcon size={18} weight="bold" />
            {t("ocr.parseText")}
          </PrimaryButton>
        </div>
      </Sheet>

      {/* Upgraded Receipt OCR Itemized Split Sheet */}
      <Sheet open={Boolean(ocrResult)} onClose={() => setOcrResult(null)} label={t("ocr.title")}>
        {ocrResult && (() => {
          const foodSubtotal = ocrResult.items.reduce((sum, it) => sum + it.priceMinor, 0);
          const discountMinor = ocrResult.discountMinor ?? 0;
          const computedTotal = Math.max(0, foodSubtotal + ocrResult.taxMinor + (ocrResult.tipMinor ?? 0) - discountMinor);
          const effectiveTotal = ocrResult.items.length > 0 ? computedTotal : (ocrResult.totalMinor || computedTotal);
          const isReconciled = ocrResult.totalMinor > 0 && Math.abs(effectiveTotal - ocrResult.totalMinor) <= 200;
          const sourceLabel =
            ocrResult.extractionSource === "gemini"
              ? t("ocr.sourceGemini")
              : ocrResult.extractionSource === "regex"
                ? t("ocr.sourceText")
                : t("ocr.sourceLocal");

          return (
            <div className="space-y-4">
              {/* Section 1: Merchant, Address & Complete Bill Metadata */}
              <div className="space-y-3 rounded-[14px] border border-line bg-surface p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full border border-saffron-400/30 bg-saffron-100/70 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-saffron-700">
                        <SparkleIcon size={11} weight="bold" />
                        {sourceLabel}
                      </span>
                      <span className="text-[11px] font-semibold text-muted">{ocrResult.items.length} items</span>
                    </div>
                    <input
                      value={ocrResult.merchant}
                      onChange={(e) => setOcrResult({ ...ocrResult, merchant: e.target.value })}
                      className="mt-1.5 w-full bg-transparent text-lg font-extrabold tracking-tight text-ink focus:outline-none"
                      placeholder={t("ocr.merchant")}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setOcrResult(null)}
                    aria-label={t("common.cancel")}
                    className="-mr-1 -mt-1 inline-flex size-11 shrink-0 items-center justify-center rounded-[12px] text-muted hover:bg-canvas hover:text-ink"
                  >
                    <XIcon size={18} weight="bold" />
                  </button>
                </div>

                <div className="space-y-2 border-t border-line pt-2.5">
                  <div className="flex items-center gap-1.5 text-xs text-muted">
                    <MapPinIcon size={14} className="shrink-0 text-muted" />
                    <input
                      value={ocrResult.address ?? ""}
                      onChange={(e) => setOcrResult({ ...ocrResult, address: e.target.value || undefined })}
                      placeholder={t("ocr.addressPlaceholder")}
                      className="w-full bg-transparent text-xs text-muted placeholder:text-muted/60 focus:text-ink focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-muted">
                    <PhoneIcon size={14} className="shrink-0 text-muted" />
                    <input
                      value={ocrResult.phone ?? ""}
                      onChange={(e) => setOcrResult({ ...ocrResult, phone: e.target.value || undefined })}
                      placeholder={t("ocr.phonePlaceholder")}
                      className="w-full bg-transparent text-xs text-muted placeholder:text-muted/60 focus:text-ink focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px]">
                    <label className="flex items-center gap-1.5 rounded-lg border border-line bg-canvas px-2 py-1.5">
                      <span className="shrink-0 text-muted">{t("expense.date")}</span>
                      <input
                        type="date"
                        value={ocrResult.date}
                        onChange={(e) => setOcrResult({ ...ocrResult, date: e.target.value })}
                        className="min-w-0 flex-1 bg-transparent font-semibold text-ink focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 rounded-lg border border-line bg-canvas px-2 py-1.5">
                      <ClockIcon size={13} className="shrink-0 text-muted" />
                      <input
                        value={ocrResult.time ?? ""}
                        onChange={(e) => setOcrResult({ ...ocrResult, time: e.target.value || undefined })}
                        placeholder={t("ocr.time")}
                        className="min-w-0 flex-1 bg-transparent font-semibold text-ink placeholder:text-muted/60 focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 rounded-lg border border-line bg-canvas px-2 py-1.5">
                      <ReceiptIcon size={13} className="shrink-0 text-muted" />
                      <input
                        value={ocrResult.invoiceNo ?? ""}
                        onChange={(e) => setOcrResult({ ...ocrResult, invoiceNo: e.target.value || undefined })}
                        placeholder={t("ocr.invoicePlaceholder")}
                        className="min-w-0 flex-1 bg-transparent font-semibold text-ink placeholder:text-muted/60 focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 rounded-lg border border-line bg-canvas px-2 py-1.5">
                      <span className="shrink-0 text-muted">{t("ocr.tableNo")}</span>
                      <input
                        value={ocrResult.tableNo ?? ""}
                        onChange={(e) => setOcrResult({ ...ocrResult, tableNo: e.target.value || undefined })}
                        placeholder={t("ocr.tablePlaceholder")}
                        className="min-w-0 flex-1 bg-transparent font-semibold text-ink placeholder:text-muted/60 focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 rounded-lg border border-line bg-canvas px-2 py-1.5">
                      <UserIcon size={13} className="shrink-0 text-muted" />
                      <input
                        value={ocrResult.customerName ?? ""}
                        onChange={(e) => setOcrResult({ ...ocrResult, customerName: e.target.value || undefined })}
                        placeholder={t("ocr.customerPlaceholder")}
                        className="min-w-0 flex-1 bg-transparent font-semibold text-ink placeholder:text-muted/60 focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 rounded-lg border border-line bg-canvas px-2 py-1.5">
                      <CreditCardIcon size={13} className="shrink-0 text-muted" />
                      <input
                        value={ocrResult.paymentMode ?? ""}
                        onChange={(e) => setOcrResult({ ...ocrResult, paymentMode: e.target.value || undefined })}
                        placeholder={t("ocr.paymentPlaceholder")}
                        className="min-w-0 flex-1 bg-transparent font-semibold capitalize text-ink placeholder:text-muted/60 focus:outline-none"
                      />
                    </label>
                  </div>

                  {ocrResult.gstin && (
                    <p className="text-[11px] font-medium text-muted">
                      GSTIN: <strong className="text-ink">{ocrResult.gstin}</strong>
                    </p>
                  )}
                </div>
              </div>

              {/* Section 2: Ordered Items & Member Splitting */}
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted">{t("ocr.itemsSection")}</span>
                  <div className="flex items-center gap-2">
                    {ocrResult.items.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setOcrAssignments(Object.fromEntries(ocrResult.items.map((_, i) => [i, new Set(members)])))
                        }
                        className="text-[11px] font-bold text-saffron-700 hover:underline"
                      >
                        {t("ocr.splitAll")}
                      </button>
                    )}
                    <span className="text-[11px] text-muted">{t("ocr.editHelp")}</span>
                  </div>
                </div>

                <Card className="divide-y divide-line overflow-hidden shadow-sm">
                  {ocrResult.items.length === 0 && (
                    <div className="px-3.5 py-3 text-xs text-muted">
                      {t("ocr.noItemsFallback")}
                    </div>
                  )}
                  {ocrResult.items.map((item, idx) => {
                    const assigned = ocrAssignments[idx] ?? new Set(members);
                    const qty = Math.max(1, item.qty ?? item.quantity ?? 1);
                    const unitDisplay =
                      item.unitPriceMinor && item.unitPriceMinor > 0
                        ? item.unitPriceMinor
                        : qty > 1
                          ? Math.round(item.priceMinor / qty)
                          : null;

                    return (
                      <div key={item.id ?? idx} className="space-y-2 p-3 transition hover:bg-canvas/30">
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <input
                              value={item.name}
                              onChange={(e) => {
                                const next = [...ocrResult.items];
                                next[idx] = { ...item, name: e.target.value };
                                setOcrResult({ ...ocrResult, items: next });
                              }}
                              className="w-full bg-transparent text-sm font-semibold text-ink focus:outline-none"
                              placeholder="Dish Name"
                            />
                            <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                              <label className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-1.5 py-0.5">
                                <span>×</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={99}
                                  value={qty}
                                  onChange={(e) => {
                                    const nextQty = Math.max(1, parseInt(e.target.value, 10) || 1);
                                    const next = [...ocrResult.items];
                                    const unit = item.unitPriceMinor && item.unitPriceMinor > 0 ? item.unitPriceMinor : Math.round(item.priceMinor / qty);
                                    next[idx] = {
                                      ...item,
                                      qty: nextQty,
                                      quantity: nextQty,
                                      ...(unit > 0 ? { unitPriceMinor: unit, priceMinor: unit * nextQty } : {}),
                                    };
                                    setOcrResult({ ...ocrResult, items: next });
                                  }}
                                  className="num w-8 bg-transparent font-bold text-ink focus:outline-none"
                                />
                              </label>
                              {unitDisplay !== null && qty > 1 && (
                                <span className="num text-muted">
                                  {fmt(unitDisplay)} × {qty}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 pt-0.5">
                            <span className="text-[11px] font-semibold text-muted">{currency}</span>
                            <MinorPriceInput
                              valueMinor={item.priceMinor}
                              currency={currency}
                              onChangeMinor={(nextMinor) => {
                                const next = [...ocrResult.items];
                                next[idx] = { ...item, priceMinor: nextMinor, unitPriceMinor: undefined };
                                setOcrResult({ ...ocrResult, items: next });
                              }}
                              className="num w-20 rounded border border-line bg-surface px-1.5 py-1 text-right text-sm font-bold text-ink focus:border-ink focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const next = ocrResult.items.filter((_, i) => i !== idx);
                                setOcrResult({ ...ocrResult, items: next });
                              }}
                              className="inline-flex size-8 items-center justify-center rounded text-muted hover:text-owe-600"
                              aria-label={t("ocr.deleteItem")}
                            >
                              <TrashIcon size={14} weight="bold" />
                            </button>
                          </div>
                        </div>

                        <div className={cn("flex flex-wrap items-center gap-1.5 pt-0.5", trip.members.length > 6 && "max-h-24 overflow-y-auto")}>
                          <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">{t("ocr.assignHelp")}</span>
                          {trip.members.map((m) => {
                            const active = assigned.has(m.id);
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => {
                                  const next = new Set(assigned);
                                  if (active && next.size > 1) next.delete(m.id);
                                  else next.add(m.id);
                                  setOcrAssignments((prev) => ({ ...prev, [idx]: next }));
                                }}
                                className={cn(
                                  "flex min-h-8 items-center gap-1 rounded-md px-2 py-1 text-xs font-bold transition",
                                  active
                                    ? "bg-ink text-canvas shadow-sm"
                                    : "border border-line bg-surface text-muted hover:border-ink/40",
                                )}
                              >
                                <Avatar id={m.id} name={m.name} avatar={m.avatar} size="xs" />
                                <span>{name(m.id)}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => {
                      const newItem = { id: `item_${Date.now()}`, name: "New Item", qty: 1, quantity: 1, priceMinor: 10000 };
                      setOcrResult({ ...ocrResult, items: [...ocrResult.items, newItem] });
                      setOcrAssignments((prev) => ({ ...prev, [ocrResult.items.length]: new Set(members) }));
                    }}
                    className="flex min-h-11 w-full items-center justify-center gap-1.5 border-t border-line py-2.5 text-xs font-bold text-ink hover:bg-canvas/60"
                  >
                    <PlusIcon size={14} weight="bold" />
                    {t("ocr.addItem")}
                  </button>
                </Card>
              </div>

              {/* Section 3: Bill Breakdown & Math Verification */}
              <div className="space-y-2 rounded-[14px] border border-line bg-surface p-3.5 text-xs">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted">{t("ocr.summarySection")}</p>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-muted">{t("ocr.subtotal")}</span>
                  <span className="num font-bold text-ink">{fmt(ocrResult.items.length > 0 ? foodSubtotal : (ocrResult.subtotalMinor ?? 0))}</span>
                </div>
                {ocrResult.taxBreakdown && ocrResult.taxBreakdown.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {ocrResult.taxBreakdown.map((tb, idx) => (
                      <span key={idx} className="rounded-md border border-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-muted">
                        {tb.label}: <strong className="num text-ink">{fmt(tb.amountMinor)}</strong>
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-muted">{t("ocr.tax")}</span>
                  <div className="flex items-center gap-1">
                    <span className="text-muted">{currency}</span>
                    <MinorPriceInput
                      valueMinor={ocrResult.taxMinor}
                      currency={currency}
                      onChangeMinor={(nextMinor) => setOcrResult({ ...ocrResult, taxMinor: nextMinor })}
                      className="num w-20 rounded border border-line bg-canvas px-1.5 py-0.5 text-right font-bold text-ink focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-muted">{t("ocr.tip")}</span>
                  <div className="flex items-center gap-1">
                    <span className="text-muted">{currency}</span>
                    <MinorPriceInput
                      valueMinor={ocrResult.tipMinor ?? 0}
                      currency={currency}
                      onChangeMinor={(nextMinor) => setOcrResult({ ...ocrResult, tipMinor: nextMinor })}
                      className="num w-20 rounded border border-line bg-canvas px-1.5 py-0.5 text-right font-bold text-ink focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-muted">{t("ocr.discount")}</span>
                  <div className="flex items-center gap-1">
                    <span className="text-muted">-{currency}</span>
                    <MinorPriceInput
                      valueMinor={discountMinor}
                      currency={currency}
                      onChangeMinor={(nextMinor) => setOcrResult({ ...ocrResult, discountMinor: nextMinor })}
                      className="num w-20 rounded border border-line bg-canvas px-1.5 py-0.5 text-right font-bold text-ink focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-line pt-2 text-sm font-bold">
                  <span>{t("ocr.grandTotal")}</span>
                  <span className="num text-base font-extrabold text-ink">{fmt(effectiveTotal)}</span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {isReconciled ? (
                    <div className="inline-flex items-center gap-1 rounded border border-owed-300/30 bg-owed-50 px-2.5 py-0.5 text-[11px] font-bold text-owed-700">
                      <CheckIcon size={12} weight="bold" />
                      {t("ocr.reconciled")}
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-1 rounded border border-saffron-400/30 bg-saffron-100 px-2.5 py-0.5 text-[11px] font-bold text-saffron-700">
                      <span>•</span>
                      {t("ocr.mismatch")}: {fmt(Math.abs(effectiveTotal - ocrResult.totalMinor))}
                    </div>
                  )}
                  {ocrResult.totalMinor > 0 && (
                    <span className="num text-[11px] font-semibold text-muted">
                      {t("ocr.receiptTotal")}: {fmt(ocrResult.totalMinor)}
                    </span>
                  )}
                </div>
              </div>

              {rawOcrText && (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowRawOcrText((v) => !v)}
                    className="text-[11px] font-semibold text-muted underline hover:text-ink"
                  >
                    {t("ocr.rawTextToggle")}
                  </button>
                  {showRawOcrText && (
                    <div className="mt-2 space-y-2">
                      <textarea
                        rows={5}
                        value={rawOcrText}
                        onChange={(e) => setRawOcrText(e.target.value)}
                        className={cn(inputClass, "font-mono text-[11px] leading-relaxed")}
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          let reparsed: OcrReceiptResult;
                          try {
                            reparsed = await ocr.mutateAsync({ text: rawOcrText, currency, source: "regex" });
                          } catch {
                            reparsed = parseReceiptText(rawOcrText, currency);
                          }
                          setOcrResult(reparsed);
                          setOcrAssignments(Object.fromEntries(reparsed.items.map((_, i) => [i, new Set(members)])));
                        }}
                        className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:border-ink/40"
                      >
                        {t("ocr.parseText")}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <PrimaryButton onClick={applyOcrSplit}>
                  <CheckIcon size={18} weight="bold" />
                  {t("ocr.applySplit")} ({fmt(effectiveTotal)})
                </PrimaryButton>
                <button
                  type="button"
                  disabled={ocrResult.items.length === 0 || createClaimLink.isPending}
                  onClick={() => {
                    void (async () => {
                      const targetTripId = onEnsureTripId ? await onEnsureTripId() : trip.id;
                      createClaimLink.mutate(
                        {
                          tripId: targetTripId,
                          merchant: ocrResult.merchant || "Bill",
                          date: ocrResult.date || todayIso(),
                          currency,
                          receiptKey,
                          items: ocrResult.items.map((it, idx) => ({
                            id: it.id ?? `item_${idx}`,
                            name: it.name,
                            qty: it.qty ?? it.quantity ?? 1,
                            priceMinor: Math.max(1, it.priceMinor),
                          })),
                          taxMinor: ocrResult.taxMinor,
                          tipMinor: ocrResult.tipMinor ?? 0,
                          discountMinor: ocrResult.discountMinor ?? 0,
                        },
                        {
                          onSuccess: (res) => {
                            setOcrResult(null);
                            navigate(`/claim-sessions/${res.session.id}?url=${encodeURIComponent(res.url)}`);
                          },
                        },
                      );
                    })();
                  }}
                  className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-[14px] border border-line bg-surface py-2.5 text-xs font-bold text-ink hover:border-ink/40 disabled:opacity-40"
                >
                  <ShareNetworkIcon size={15} weight="bold" />
                  {t("finalSpec.claim.shareToClaim")}
                </button>
              </div>
            </div>
          );
        })()}
      </Sheet>

      <ReceiptCropModal
        file={cropFile}
        onCancel={() => setCropFile(null)}
        onConfirm={(cropped) => {
          setCropFile(null);
          void handleReceiptPick(cropped);
        }}
      />

      <Sheet open={photoModalOpen} onClose={() => setPhotoModalOpen(false)} label={t("friends.billPhoto")}>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("friends.billPhoto")}</h2>
            <button type="button" onClick={() => setPhotoModalOpen(false)} className="text-muted hover:text-ink">
              <XIcon size={18} weight="bold" />
            </button>
          </div>
          {photoLoading ? (
            <Loading />
          ) : signedPhotoUrl ? (
            <img
              src={signedPhotoUrl}
              alt={t("friends.billPhoto")}
              className="max-h-[70dvh] w-full rounded-md border border-line object-contain bg-canvas"
            />
          ) : (
            <p className="py-8 text-center text-sm text-muted">{t("errors.load")}</p>
          )}
        </div>
      </Sheet>

      {expense && (
        <ConfirmSheet
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          title={t("expense.deleteConfirm", { what: expense.description })}
          onConfirm={() => remove.mutate(expense.id, { onSuccess: () => navigate(backTo, { replace: true }) })}
        />
      )}
    </Screen>
  );
}

export function ExpenseScreen() {
  const { expenseId } = useParams();
  const { pathname } = useLocation();
  const back = pathname.startsWith("/direct/") ? "/friends" : "/trips";
  return (
    <TripLoader back={back}>
      {(trip) => {
        const expense = expenseId ? trip.expenses.find((e) => e.id === expenseId) : undefined;
        if (expenseId && !expense) return <Navigate to={trip.isDirect ? `/direct/${trip.id}` : `/trips/${trip.id}`} replace />;
        return <ExpenseForm key={`${trip.id}:${expenseId ?? "new"}`} trip={trip} expense={expense} />;
      }}
    </TripLoader>
  );
}

export function NewExpenseRedirect() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const me = useUser();
  const trips = useTrips();
  const createDirectSplit = useCreateDirectSplit();
  const saveDirectExpense = useSaveDirectExpense();
  const friendsQuery = useFriends();
  const ledgersQuery = useFriendLedgers();

  const withFriendParam = params.get("withFriend");
  const withNamesParam = params.get("with");
  const requestedTripId = params.get("tripId");
  const [tab, setTab] = useState<"group" | "friend">(
    params.get("tab") === "friend" || Boolean(withFriendParam) || Boolean(withNamesParam)
      ? "friend"
      : requestedTripId
        ? "group"
        : "friend",
  );
  const [friends, setFriends] = useState<DraftFriendRow[]>(() => {
    if (withFriendParam) {
      const rawName = params.get("name")?.trim() ?? "";
      const rawEmail = params.get("email")?.trim() ?? "";
      const rawUserId = params.get("userId")?.trim() || null;
      if (rawName) {
        return [{ id: "with_0", userId: rawUserId, friendKey: withFriendParam, name: rawName, email: rawEmail, picked: true }];
      }
    }
    if (withNamesParam) {
      const parsed = withNamesParam
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean);
      if (parsed.length > 0) {
        return parsed.map((name, idx) => ({ id: `init_${idx}`, name, email: "", picked: true }));
      }
    }
    return [];
  });

  const all = trips.data ?? [];
  const active = all.filter((g) => !isTripSettled(g));
  const orderedGroups = active.length > 0 ? active : all;
  const [selectedGroupId, setSelectedGroupId] = useState<string>(requestedTripId ?? "");
  const effectiveGroupId = selectedGroupId || orderedGroups[0]?.id || "";
  const selectedGroupQuery = useTrip(tab === "group" ? effectiveGroupId : "");
  const [groupSheetOpen, setGroupSheetOpen] = useState(false);
  const [groupSearch, setGroupSearch] = useState("");
  const [friendPickerOpen, setFriendPickerOpen] = useState(false);
  const [friendSearch, setFriendSearch] = useState("");
  const [addPersonOpen, setAddPersonOpen] = useState(false);
  const [newPersonName, setNewPersonName] = useState("");
  const [newPersonEmail, setNewPersonEmail] = useState("");

  const mergedSuggestions = useMemo(() => {
    const out: Array<{ key: string; userId: string | null; friendKey?: string; name: string; email: string | null; avatar: string | null }> = [];
    const seenKeys = new Set<string>();
    const myEmailLower = me.email?.trim().toLowerCase() ?? null;
    for (const fl of ledgersQuery.data ?? []) {
      if (fl.userId === me.id || fl.friendKey === `u:${me.id}` || (myEmailLower && fl.email?.trim().toLowerCase() === myEmailLower)) {
        continue;
      }
      const dedup = fl.userId ? `u:${fl.userId}` : fl.email?.toLowerCase() ?? fl.name.toLowerCase();
      if (seenKeys.has(dedup)) continue;
      seenKeys.add(dedup);
      out.push({
        key: fl.friendKey,
        friendKey: fl.friendKey,
        userId: fl.userId,
        name: fl.name,
        email: fl.email,
        avatar: fl.avatar,
      });
    }
    for (const s of friendsQuery.data ?? []) {
      if (s.userId === me.id || (myEmailLower && s.email?.trim().toLowerCase() === myEmailLower)) continue;
      const dedup = s.userId ? `u:${s.userId}` : s.email?.toLowerCase() ?? s.name.toLowerCase();
      if (seenKeys.has(dedup)) continue;
      seenKeys.add(dedup);
      out.push({
        key: dedup,
        userId: s.userId,
        name: s.name,
        email: s.email,
        avatar: s.avatar,
      });
    }
    return out;
  }, [ledgersQuery.data, friendsQuery.data, me.id, me.email]);

  const validFriends = useMemo(() => friends.filter((f) => f.name.trim() !== ""), [friends]);

  const virtualDirectTrip = useMemo<TripDetail>(
    () => ({
      id: "__draft_direct__",
      name: validFriends.map((f) => f.name.trim()).join(", ") || t("expense.directSplitTitle"),
      type: "other",
      destination: null,
      currency: params.get("cur") || me.currency,
      budgetMinor: null,
      startDate: null,
      endDate: null,
      simplify: true,
      isDirect: true,
      inviteToken: "",
      createdBy: me.id,
      myMemberId: "__me__",
      presets: [],
      members: [
        {
          id: "__me__",
          name: me.name,
          email: me.email,
          hasEmail: true,
          userId: me.id,
          avatar: me.avatar ?? null,
        },
        ...validFriends.map((f) => ({
          id: f.id,
          name: f.name.trim(),
          email: f.email.trim() || null,
          hasEmail: Boolean(f.email.trim() || f.userId || f.friendKey?.startsWith("e:") || f.friendKey?.startsWith("u:")),
          userId: f.userId ?? null,
          avatar: null,
        })),
      ],
      itinerary: [],
      expenses: [],
      settlements: [],
      kittyEntries: [],
    }),
    [validFriends, me.id, me.name, me.email, me.avatar, me.currency, params, t],
  );

  if (trips.isPending && !trips.data) return <Screen back="/"><Loading /></Screen>;
  if (trips.isError && !trips.data) return <Screen back="/"><LoadError error={trips.error} onRetry={() => void trips.refetch()} /></Screen>;

  const isSuggestionSelected = (s: { name: string; email: string | null; userId: string | null }) =>
    friends.some(
      (f) =>
        (s.userId && f.userId === s.userId) ||
        (s.email && f.email.trim().toLowerCase() === s.email.toLowerCase()) ||
        (f.name.trim() !== "" && f.name.trim().toLowerCase() === s.name.trim().toLowerCase()),
    );

  const handlePickSuggestion = (s: { friendKey?: string; userId: string | null; name: string; email: string | null }) => {
    if (isSuggestionSelected(s)) {
      setFriends((prev) =>
        prev.filter(
          (f) =>
            !(
              (s.userId && f.userId === s.userId) ||
              (s.email && f.email.trim().toLowerCase() === s.email.toLowerCase()) ||
              f.name.trim().toLowerCase() === s.name.trim().toLowerCase()
            ),
        ),
      );
      return;
    }
    setFriends((prev) => {
      const cleaned = prev.filter((f) => f.picked || f.name.trim() !== "" || f.email.trim() !== "");
      return [
        ...cleaned,
        {
          id: `pick_${s.userId ?? s.friendKey ?? s.name}_${Date.now()}`,
          userId: s.userId,
          friendKey: s.friendKey,
          name: s.name,
          email: s.email ?? "",
          picked: true,
        },
      ];
    });
  };

  const toParticipantsPayload = () =>
    validFriends.map((f) => ({
      userId: f.userId ?? null,
      friendKey: f.friendKey,
      name: f.name.trim(),
      email: f.email.trim() || null,
    }));

  const ensureDirectTripId = async () => {
    const res = await createDirectSplit.mutateAsync({
      participants: toParticipantsPayload(),
      currency: params.get("cur") || me.currency,
    });
    return res.tripId;
  };

  const handleSaveDraftDirect = async (buildExpense: (realTrip: TripDetail) => ExpenseInput) => {
    const participants = toParticipantsPayload();
    if (participants.length === 0) return;
    const sample = buildExpense(virtualDirectTrip);
    const res = await saveDirectExpense.mutateAsync({
      input: { participants, currency: sample.currency },
      buildExpense,
    });
    if (res.offlineQueued) {
      showSnackbar({ message: t("offline.savedToast") });
    }
    const others = res.trip.members.filter((m) => m.id !== res.trip.myMemberId);
    const targetBack =
      params.get("returnTo") ||
      (others.length === 1 && others[0]
        ? `/friends/${encodeURIComponent(canonicalFriendKey(others[0]))}`
        : `/direct/${res.trip.id}`);
    navigate(targetBack, { replace: true });
  };

  const emailTargets = validFriends
    .filter((f) => f.email.trim() !== "")
    .map((f) => f.email.trim());
  const resolvedFriendNames = validFriends
    .filter((f) => f.email.trim() === "" && (f.userId || f.friendKey?.startsWith("u:")))
    .map((f) => f.name.trim());
  const activeMailTargets = [...emailTargets, ...resolvedFriendNames];

  const backHref = params.get("returnTo") || (withFriendParam ? `/friends/${encodeURIComponent(withFriendParam)}` : "/");

  const customAddedFriends = validFriends.filter((f) => !f.picked);
  const showSelectedChipsStrip = mergedSuggestions.length > 5 && validFriends.length > 0;

  const destinationHeader = (
    <Card className="space-y-2.5 p-3">
      <Segmented
        label={t("expense.whoWithLabel")}
        value={tab}
        onChange={(v) => {
          setTab(v);
          const next = new URLSearchParams(params);
          if (v === "friend") next.set("tab", "friend");
          else next.set("tab", "group");
          setParams(next, { replace: true });
        }}
        options={[
          { value: "friend", label: t("expense.directSplitTitle") },
          { value: "group", label: t("expense.inGroup") },
        ]}
      />

      {tab === "friend" ? (
        <div className="space-y-2">
          {showSelectedChipsStrip && (
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {validFriends.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFriends((prev) => prev.filter((x) => x.id !== f.id))}
                  className="inline-flex items-center gap-1.5 rounded-full border border-ink bg-ink px-2.5 py-1 text-xs font-bold text-canvas transition hover:opacity-90"
                >
                  <Avatar id={f.userId ?? f.name} name={f.name} size="xs" />
                  <span className="max-w-[140px] truncate">{f.name}</span>
                  <XIcon size={12} weight="bold" />
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {mergedSuggestions.length > 5 && (
              <button
                type="button"
                onClick={() => {
                  setFriendSearch("");
                  setFriendPickerOpen(true);
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-line bg-canvas px-3 text-xs font-bold text-ink hover:border-ink/40"
              >
                <MagnifyingGlassIcon size={13} weight="bold" className="text-saffron-400" />
                <span>{t("expense.pickFriendsBtn", { count: mergedSuggestions.length })}</span>
              </button>
            )}

            {(mergedSuggestions.length > 5
              ? mergedSuggestions.filter((s) => !isSuggestionSelected(s)).slice(0, 3)
              : mergedSuggestions
            ).map((s) => {
              const selected = isSuggestionSelected(s);
              return (
                <button
                  key={s.key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handlePickSuggestion(s)}
                  className={cn(
                    "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition",
                    selected
                      ? "border-ink bg-ink text-canvas"
                      : "border-line bg-canvas text-ink hover:border-ink/40",
                  )}
                >
                  <Avatar id={s.userId ?? s.name} name={s.name} avatar={s.avatar} size="xs" />
                  <span className="max-w-[140px] truncate">{s.name}</span>
                </button>
              );
            })}

            {mergedSuggestions.length <= 5 &&
              customAddedFriends.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFriends((prev) => prev.filter((x) => x.id !== f.id))}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-ink bg-ink px-2.5 text-xs font-bold text-canvas transition hover:opacity-90"
                >
                  <Avatar id={f.name} name={f.name} size="xs" />
                  <span className="max-w-[130px] truncate">{f.name}</span>
                  <XIcon size={12} weight="bold" />
                </button>
              ))}

            <button
              type="button"
              onClick={() => {
                setNewPersonName("");
                setNewPersonEmail("");
                setAddPersonOpen(true);
              }}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-dashed border-line bg-canvas/50 px-3 text-xs font-bold text-ink transition hover:border-ink/60"
            >
              <PlusIcon size={12} weight="bold" />
              <span>{t("expense.addManualPerson")}</span>
            </button>
          </div>

          {activeMailTargets.length > 0 && (
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
              <EnvelopeSimpleIcon size={12} weight="bold" className="shrink-0 text-owed-700" />
              <span className="truncate">
                {t("expense.emailNoticeActive", {
                  target:
                    activeMailTargets.length <= 2
                      ? activeMailTargets.join(", ")
                      : `${activeMailTargets.slice(0, 2).join(", ")} +${activeMailTargets.length - 2}`,
                })}
              </span>
            </p>
          )}
        </div>
      ) : orderedGroups.length === 0 ? (
        <div className="rounded-md border border-line bg-canvas p-4 text-center space-y-2.5">
          <p className="text-sm text-muted">{t("trips.empty")}</p>
          <div className="flex justify-center gap-2">
            <button
              type="button"
              onClick={() => setTab("friend")}
              className="rounded-md bg-ink px-3.5 py-2 text-xs font-bold text-canvas"
            >
              {t("expense.directSplitTitle")}
            </button>
            <button
              type="button"
              onClick={() => navigate("/trips/new")}
              className="rounded-md border border-line bg-surface px-3.5 py-2 text-xs font-bold text-ink"
            >
              {t("trips.newTitle")}
            </button>
          </div>
        </div>
      ) : orderedGroups.length === 1 ? (
        (() => {
          const g = orderedGroups[0]!;
          return (
            <div className="flex items-center justify-between rounded-md border border-line bg-canvas px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <GroupIcon type={g.type} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-ink">{g.name}</p>
                  <p className="text-[11px] text-muted">{t("common.members", { count: g.memberCount })}</p>
                </div>
              </div>
              <CheckIcon size={16} weight="bold" className="shrink-0 text-ink" />
            </div>
          );
        })()
      ) : orderedGroups.length <= 4 ? (
        <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {orderedGroups.map((g) => {
            const activeChip = g.id === effectiveGroupId;
            return (
              <button
                key={g.id}
                type="button"
                aria-pressed={activeChip}
                onClick={() => setSelectedGroupId(g.id)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-2 rounded-md border px-3 py-2 text-xs font-bold transition",
                  activeChip ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-ink hover:border-ink/40",
                )}
              >
                <GroupIcon type={g.type} />
                <span className="max-w-[140px] truncate">{g.name}</span>
              </button>
            );
          })}
        </div>
      ) : (
        (() => {
          const selected = orderedGroups.find((g) => g.id === effectiveGroupId) ?? orderedGroups[0]!;
          return (
            <button
              type="button"
              onClick={() => {
                setGroupSearch("");
                setGroupSheetOpen(true);
              }}
              className="flex w-full items-center justify-between gap-2 rounded-md border border-line bg-canvas px-3 py-2.5 text-left transition hover:border-ink/40"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <GroupIcon type={selected.type} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-ink">{selected.name}</p>
                  <p className="text-[11px] text-muted">{t("common.members", { count: selected.memberCount })}</p>
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-bold text-ink">
                {t("expense.changeGroupBtn", { count: orderedGroups.length })}
                <CaretDownIcon size={12} weight="bold" />
              </span>
            </button>
          );
        })()
      )}
    </Card>
  );

  const scalableSheets = (
    <>
      <Sheet open={groupSheetOpen} onClose={() => setGroupSheetOpen(false)} label={t("expense.pickGroupTitle")}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-extrabold">{t("expense.pickGroupTitle")}</h2>
          <button type="button" onClick={() => setGroupSheetOpen(false)} className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface">
            <XIcon size={20} weight="bold" />
          </button>
        </div>
        <div className="relative mb-3">
          <MagnifyingGlassIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            autoFocus
            value={groupSearch}
            onChange={(e) => setGroupSearch(e.target.value)}
            placeholder={t("expense.searchGroups")}
            className={cn(inputClass, "pl-9 py-2 text-sm")}
          />
        </div>
        <Card className="max-h-[52dvh] divide-y divide-line overflow-y-auto">
          {(() => {
            const gq = groupSearch.trim().toLowerCase();
            const list = gq
              ? orderedGroups.filter(
                  (g) => g.name.toLowerCase().includes(gq) || (g.destination && g.destination.toLowerCase().includes(gq)),
                )
              : orderedGroups;
            if (list.length === 0) {
              return <p className="px-4 py-6 text-center text-xs text-muted">{t("expense.noSearchMatches", { query: groupSearch })}</p>;
            }
            return list.map((g) => {
              const selected = g.id === effectiveGroupId;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setSelectedGroupId(g.id);
                    setGroupSheetOpen(false);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-canvas/70"
                >
                  <GroupIcon type={g.type} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-ink">{g.name}</p>
                    <p className="text-xs text-muted">{t("common.members", { count: g.memberCount })}</p>
                  </div>
                  {selected && <CheckIcon size={16} weight="bold" className="shrink-0 text-ink" />}
                </button>
              );
            });
          })()}
        </Card>
      </Sheet>

      <Sheet open={friendPickerOpen} onClose={() => setFriendPickerOpen(false)} label={t("expense.pickFriendsTitle")}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-extrabold">{t("expense.pickFriendsTitle")}</h2>
          <button type="button" onClick={() => setFriendPickerOpen(false)} className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface">
            <XIcon size={20} weight="bold" />
          </button>
        </div>
        <div className="relative mb-3">
          <MagnifyingGlassIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            autoFocus
            value={friendSearch}
            onChange={(e) => setFriendSearch(e.target.value)}
            placeholder={t("expense.searchPeople")}
            className={cn(inputClass, "pl-9 py-2 text-sm")}
          />
        </div>
        <Card className="max-h-[52dvh] divide-y divide-line overflow-y-auto">
          {(() => {
            const fq = friendSearch.trim().toLowerCase();
            const list = fq
              ? mergedSuggestions.filter(
                  (s) => s.name.toLowerCase().includes(fq) || (s.email && s.email.toLowerCase().includes(fq)),
                )
              : mergedSuggestions;
            if (list.length === 0) {
              return (
                <div className="px-4 py-6 text-center space-y-2.5">
                  <p className="text-xs text-muted">{t("expense.noSearchMatches", { query: friendSearch })}</p>
                  {friendSearch.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        const raw = friendSearch.trim();
                        const looksEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw);
                        setFriends((p) => [
                          ...p,
                          {
                            id: `p_${Date.now()}_${p.length}`,
                            name: looksEmail ? raw.split("@")[0]! : raw,
                            email: looksEmail ? raw : "",
                          },
                        ]);
                        setFriendPickerOpen(false);
                      }}
                      className="rounded-md bg-ink px-3.5 py-2 text-xs font-bold text-canvas"
                    >
                      + {t("expense.addManualPerson")}: “{friendSearch.trim()}”
                    </button>
                  )}
                </div>
              );
            }
            return list.map((s) => {
              const selected = isSuggestionSelected(s);
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => handlePickSuggestion(s)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-canvas/70"
                >
                  <Avatar id={s.userId ?? s.name} name={s.name} avatar={s.avatar} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{s.name}</p>
                    {s.email && <p className="truncate text-xs text-muted">{s.email}</p>}
                  </div>
                  <span
                    className={cn(
                      "inline-flex size-5 shrink-0 items-center justify-center rounded border transition",
                      selected ? "border-ink bg-ink text-canvas" : "border-line bg-canvas",
                    )}
                  >
                    {selected && <CheckIcon size={12} weight="bold" />}
                  </span>
                </button>
              );
            });
          })()}
        </Card>
        <div className="mt-4">
          <PrimaryButton onClick={() => setFriendPickerOpen(false)}>
            {t("common.done")} ({validFriends.length})
          </PrimaryButton>
        </div>
      </Sheet>

      <Sheet open={addPersonOpen} onClose={() => setAddPersonOpen(false)} label={t("expense.addManualPerson")}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const n = newPersonName.trim();
            if (!n) return;
            const em = newPersonEmail.trim();
            setFriends((p) => [...p, { id: `manual_${Date.now()}_${p.length}`, name: n, email: em, picked: false }]);
            setAddPersonOpen(false);
          }}
          className="space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("expense.addManualPerson")}</h2>
            <button type="button" onClick={() => setAddPersonOpen(false)} className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface">
              <XIcon size={20} weight="bold" />
            </button>
          </div>
          <Field label={t("trips.personName")} htmlFor="new-direct-name">
            <input
              id="new-direct-name"
              autoFocus
              required
              placeholder={t("trips.personName")}
              value={newPersonName}
              onChange={(e) => setNewPersonName(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label={t("trips.personEmail")} htmlFor="new-direct-email">
            <input
              id="new-direct-email"
              type="email"
              placeholder={t("trips.personEmail")}
              value={newPersonEmail}
              onChange={(e) => setNewPersonEmail(e.target.value)}
              className={inputClass}
            />
          </Field>
          <p className="text-xs text-muted">{t("trips.personEmailHelp")}</p>
          <PrimaryButton type="submit" disabled={newPersonName.trim() === ""}>
            {t("trips.add")}
          </PrimaryButton>
        </form>
      </Sheet>
    </>
  );

  if (tab === "group" && effectiveGroupId) {
    if (selectedGroupQuery.isPending && !selectedGroupQuery.data) {
      return (
        <>
          <Screen back={backHref}>
            <h1 className="mb-3 px-1 text-2xl font-extrabold tracking-tight text-ink">{t("expense.title")}</h1>
            <div className="mb-4">{destinationHeader}</div>
            <Loading />
          </Screen>
          {scalableSheets}
        </>
      );
    }
    if (selectedGroupQuery.data) {
      return (
        <>
          <ExpenseForm
            key={`group:${selectedGroupQuery.data.id}`}
            trip={selectedGroupQuery.data}
            destinationHeader={destinationHeader}
            backPath={backHref}
          />
          {scalableSheets}
        </>
      );
    }
  }

  return (
    <>
      <ExpenseForm
        key="draft-direct"
        trip={virtualDirectTrip}
        destinationHeader={destinationHeader}
        backPath={backHref}
        isDraftDirect
        draftFriends={friends}
        onEnsureTripId={ensureDirectTripId}
        onSaveDraftDirect={handleSaveDraftDirect}
        draftError={saveDirectExpense.error ?? createDirectSplit.error}
        draftSaving={saveDirectExpense.isPending || createDirectSplit.isPending}
      />
      {scalableSheets}
    </>
  );
}

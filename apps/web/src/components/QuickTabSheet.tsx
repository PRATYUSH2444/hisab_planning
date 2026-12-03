import {
  ApiError,
  enqueueOfflineQuickTab,
  previewQuickTab,
  useContacts,
  useCreateQuickTabV2,
  useDeleteQuickTab,
  useDisputeQuickTabEntry,
  useFriendLedgers,
  useQuickTabSuggestions,
  useQuickTabs,
  useRestoreQuickTab,
  useUpdateQuickTab,
  useUser,
} from "@hisab/api-client";
import {
  QUICK_TAB_CATEGORIES,
  type QuickTabCategory,
  type QuickTabCreatePayload,
  type QuickTabDirection,
  type QuickTabFriendNet,
  type QuickTabPreviewResponse,
  type QuickTabRecord,
  type QuickTabSource,
  type QuickTabSuggestions,
} from "@hisab/contracts";
import {
  amountToText,
  buildWhatsAppUrl,
  currencySymbol,
  formatMoney,
  minorDigits,
  parseAmount,
  renderNudgeMessage,
} from "@hisab/core";
import {
  ArrowCounterClockwiseIcon,
  CheckIcon,
  CoffeeIcon,
  DotsThreeIcon,
  FlagIcon,
  ForkKnifeIcon,
  HamburgerIcon,
  LockSimpleIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  PlusIcon,
  ReceiptIcon,
  SparkleIcon,
  TaxiIcon,
  TrashIcon,
  UserPlusIcon,
  UsersThreeIcon,
  WarningCircleIcon,
  WhatsappLogoIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { cn, firstName, formatRowTime } from "../lib/format";
import { Avatar } from "./Avatar";
import {
  AmountField,
  Button,
  IconButton,
  ListRow,
  MetaChip,
  SectionLabel,
  SegmentedControl,
  Skeleton,
  inputClass,
} from "./controls";
import { CurrencyPicker } from "./CurrencyPicker";
import { EmptyState, ErrorNote, LoadError, Sheet, showSnackbar } from "./feedback";

export const CATEGORY_ICON: Record<QuickTabCategory, typeof CoffeeIcon> = {
  chai: CoffeeIcon,
  food: ForkKnifeIcon,
  auto: TaxiIcon,
  snacks: HamburgerIcon,
  other: SparkleIcon,
};

interface DraftFriendRow {
  localKey: string;
  entryId?: string;
  friendId?: string;
  newFriend?: { name: string; phone?: string | null; email?: string | null };
  name: string;
  userId: string | null;
  email: string | null;
  phone: string | null;
  amountText: string;
}

export interface QuickTabPrefill {
  direction?: QuickTabDirection;
  category?: QuickTabCategory;
  currency?: string;
  note?: string | null;
  entries?: Array<{
    friendId?: string;
    newFriend?: { name: string; phone?: string | null; email?: string | null };
    name: string;
    userId?: string | null;
    email?: string | null;
    phone?: string | null;
    amountMinor?: number;
  }>;
}

interface FriendDirectoryItem {
  friendId: string;
  name: string;
  userId: string | null;
  email: string | null;
  phone: string | null;
  avatar: string | null;
  subLabel: string | null;
}

function buildQuickTabWhatsAppUrl(params: {
  friendName: string;
  amountMinor: number;
  currency: string;
  category: QuickTabCategory;
  direction: QuickTabDirection;
  note: string | null;
  lang: string;
}): string {
  const amtText = formatMoney(Math.abs(params.amountMinor), params.currency, params.lang === "hi" ? "hi" : "en");
  if (params.direction === "they_paid") {
    const text =
      params.lang === "hi"
        ? `नमस्ते ${firstName(params.friendName)}, मैंने हिसाब में ${amtText} (${params.note || params.category}) लिखा है जो मुझे आपको देना है।`
        : `Hi ${firstName(params.friendName)}, logged ${amtText} (${params.note || params.category}) in Hisab — I owe you ${amtText}.`;
    return buildWhatsAppUrl(text);
  }
  const msg = renderNudgeMessage({
    scenario: "friendly_ask",
    tone: "friendly",
    lang: params.lang === "hi" ? "hi" : "en",
    friendName: params.friendName,
    amountText: amtText,
    context: params.note || params.category,
  });
  return buildWhatsAppUrl(msg);
}

export function QuickTabSheet({
  open,
  onClose,
  defaultFriend,
  lockFriend = false,
  source = "sheet",
  prefill,
  editTab,
  onRemindFriend,
  onSettleFriend,
}: {
  open: boolean;
  onClose: () => void;
  defaultFriend?: {
    friendKey?: string;
    name: string;
    email?: string | null;
    userId?: string | null;
    phone?: string | null;
  };
  lockFriend?: boolean;
  source?: QuickTabSource;
  prefill?: QuickTabPrefill | null;
  editTab?: QuickTabRecord | null;
  onRemindFriend?: (friendKey: string) => void;
  onSettleFriend?: (friendKey: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const navigate = useNavigate();
  const me = useUser();

  const friendsQuery = useFriendLedgers();
  const contactsQuery = useContacts();
  const createMutation = useCreateQuickTabV2();
  const updateMutation = useUpdateQuickTab();
  const deleteMutation = useDeleteQuickTab();
  const restoreMutation = useRestoreQuickTab();

  const [direction, setDirection] = useState<QuickTabDirection>("i_paid");
  const [category, setCategory] = useState<QuickTabCategory>("chai");
  const [currency, setCurrency] = useState(me.currency || "INR");
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<DraftFriendRow[]>([]);
  const [multiExpanded, setMultiExpanded] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [pickerState, setPickerState] = useState<{ open: boolean; mode: "add" | "replace"; replaceIndex?: number }>({
    open: false,
    mode: "add",
  });
  const [pickerSearch, setPickerSearch] = useState("");
  const [newFriendOpen, setNewFriendOpen] = useState(false);
  const [nfName, setNfName] = useState("");
  const [nfPhone, setNfPhone] = useState("");
  const [nfEmail, setNfEmail] = useState("");

  const [preview, setPreview] = useState<QuickTabPreviewResponse | null>(null);
  const [previewPending, setPreviewPending] = useState(false);
  const [offline, setOffline] = useState(() => (typeof navigator !== "undefined" ? !navigator.onLine : false));
  const [settleStripDismissed, setSettleStripDismissed] = useState(false);
  const [groupStripDismissed, setGroupStripDismissed] = useState(false);

  const defaultsAppliedRef = useRef(false);
  const idemKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const primaryFriendId = rows[0]?.friendId;
  const suggestionsQuery = useQuickTabSuggestions({
    friendId: primaryFriendId,
    category,
    currency,
    enabled: open,
  });

  // Reset form state cleanly each time sheet opens
  useEffect(() => {
    if (!open) {
      defaultsAppliedRef.current = false;
      idemKeyRef.current = null;
      return;
    }

    setPreview(null);
    setMenuOpen(false);
    setPickerState({ open: false, mode: "add" });
    setPickerSearch("");
    setNewFriendOpen(false);
    setNfName("");
    setNfPhone("");
    setNfEmail("");
    setSettleStripDismissed(false);
    setGroupStripDismissed(false);
    idemKeyRef.current =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `qt_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

    if (editTab) {
      defaultsAppliedRef.current = true;
      setDirection(editTab.direction);
      setCategory(editTab.category);
      setCurrency(editTab.currency);
      setNote(editTab.note ?? "");
      setMultiExpanded(editTab.entries.length > 1);
      setRows(
        editTab.entries.map((e, idx) => ({
          localKey: e.id || `e_${idx}`,
          entryId: e.id,
          friendId: e.friendId,
          name: e.friendName,
          userId: e.counterpartyUserId,
          email: null,
          phone: null,
          amountText: amountToText(e.amountMinor, editTab.currency),
        })),
      );
      return;
    }

    if (prefill) {
      defaultsAppliedRef.current = true;
      const cur = prefill.currency ?? me.currency ?? "INR";
      if (prefill.direction) setDirection(prefill.direction);
      if (prefill.category) setCategory(prefill.category);
      setCurrency(cur);
      setNote(prefill.note ?? "");
      const preRows = (prefill.entries ?? []).map((e, idx) => ({
        localKey: e.friendId ?? `pre_${idx}`,
        friendId: e.friendId,
        newFriend: e.newFriend,
        name: e.name,
        userId: e.userId ?? null,
        email: e.email ?? null,
        phone: e.phone ?? null,
        amountText: e.amountMinor ? amountToText(e.amountMinor, cur) : "",
      }));
      setRows(preRows);
      setMultiExpanded(preRows.length > 1);
      return;
    }

    setCurrency(me.currency || "INR");
    setNote("");
    setMultiExpanded(false);
    if (defaultFriend) {
      const fKey =
        defaultFriend.friendKey ??
        (defaultFriend.userId
          ? `u:${defaultFriend.userId}`
          : defaultFriend.email
            ? `e:${defaultFriend.email.trim().toLowerCase()}`
            : `n:${defaultFriend.name.trim().toLowerCase()}`);
      setRows([
        {
          localKey: fKey,
          friendId: fKey,
          name: defaultFriend.name,
          userId: defaultFriend.userId ?? null,
          email: defaultFriend.email ?? null,
          phone: defaultFriend.phone ?? null,
          amountText: "",
        },
      ]);
    } else {
      setRows([]);
    }
  }, [
    open,
    editTab?.id,
    prefill,
    defaultFriend?.friendKey,
    defaultFriend?.name,
    defaultFriend?.email,
    defaultFriend?.userId,
    defaultFriend?.phone,
    me.currency,
  ]);

  // Populate last used direction & category once suggestions load
  useEffect(() => {
    if (!open || defaultsAppliedRef.current || !suggestionsQuery.data) return;
    defaultsAppliedRef.current = true;
    setDirection(suggestionsQuery.data.lastDirection);
    setCategory(suggestionsQuery.data.lastCategory);
  }, [open, suggestionsQuery.data]);

  // Merge Friends Ledger + Contacts into clean unified picker directory
  const directory = useMemo<FriendDirectoryItem[]>(() => {
    const map = new Map<string, FriendDirectoryItem>();
    for (const f of friendsQuery.data ?? []) {
      map.set(f.friendKey, {
        friendId: f.friendKey,
        name: f.name,
        userId: f.userId,
        email: f.email,
        phone: null,
        avatar: f.avatar,
        subLabel: f.email,
      });
    }
    for (const c of contactsQuery.data ?? []) {
      const existing = map.get(c.friendKey);
      if (existing) {
        if (!existing.phone && c.phone) existing.phone = c.phone;
        if (!existing.subLabel) existing.subLabel = c.phone || c.email;
      } else {
        map.set(c.friendKey, {
          friendId: c.friendKey,
          name: c.name,
          userId: c.friendKey.startsWith("u:") ? c.friendKey.slice(2) : null,
          email: c.email,
          phone: c.phone,
          avatar: null,
          subLabel: c.phone || c.email,
        });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [friendsQuery.data, contactsQuery.data]);

  const parsedRows = useMemo(
    () =>
      rows.map((r) => ({
        row: r,
        amountMinor: parseAmount(r.amountText, currency),
      })),
    [rows, currency],
  );

  const row1AmountText = rows[0]?.amountText ?? "";
  const [standaloneAmountText, setStandaloneAmountText] = useState("");
  useEffect(() => {
    if (!open) setStandaloneAmountText("");
  }, [open]);

  const effectiveAmountText = rows.length > 0 ? row1AmountText : standaloneAmountText;
  const handleTopAmountChange = (next: string) => {
    if (rows.length > 0) {
      setRows((prev) => prev.map((r, i) => (i === 0 ? { ...r, amountText: next } : r)));
    } else {
      setStandaloneAmountText(next);
    }
  };

  const allHaveFriends = rows.length > 0;
  const allHaveValidAmounts = allHaveFriends && parsedRows.every((p) => p.amountMinor !== null && p.amountMinor > 0);
  const totalMinor = useMemo(
    () => parsedRows.reduce((s, p) => s + (p.amountMinor ?? 0), 0),
    [parsedRows],
  );

  // Build preview / submit entries payload
  const apiEntries = useMemo(
    () =>
      parsedRows
        .filter((p) => p.amountMinor !== null && p.amountMinor > 0)
        .map((p) => ({
          entryId: p.row.entryId,
          ...(p.row.friendId ? { friendId: p.row.friendId } : { newFriend: p.row.newFriend }),
          amountMinor: p.amountMinor!,
        })),
    [parsedRows],
  );

  // Debounced server-computed preview
  useEffect(() => {
    if (!open || !allHaveValidAmounts || offline || apiEntries.length !== rows.length || apiEntries.length === 0) {
      setPreview(null);
      setPreviewPending(false);
      return;
    }
    let cancelled = false;
    setPreviewPending(true);
    const timer = setTimeout(() => {
      void previewQuickTab({
        direction,
        category,
        currency,
        entries: apiEntries,
      })
        .then((res) => {
          if (!cancelled) {
            setPreview(res);
            setPreviewPending(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setPreview(null);
            setPreviewPending(false);
          }
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, allHaveValidAmounts, offline, direction, category, currency, apiEntries, rows.length]);

  const smartAmounts = useMemo(() => {
    if (suggestionsQuery.data?.smartAmountsMinor && suggestionsQuery.data.smartAmountsMinor.length > 0) {
      return suggestionsQuery.data.smartAmountsMinor.slice(0, 4);
    }
    const digits = minorDigits(currency);
    const scale = 10 ** digits;
    if (currency === "INR" || currency === "NPR" || currency === "PKR") {
      return [20 * scale, 40 * scale, 60 * scale, 100 * scale];
    }
    return [5 * scale, 10 * scale, 20 * scale, 50 * scale];
  }, [suggestionsQuery.data?.smartAmountsMinor, currency]);

  const pickDirectoryFriend = (item: FriendDirectoryItem) => {
    const initialAmount = rows.length === 0 ? standaloneAmountText : "";
    if (pickerState.mode === "replace" && pickerState.replaceIndex !== undefined) {
      const idx = pickerState.replaceIndex;
      setRows((prev) =>
        prev.map((r, i) =>
          i === idx
            ? {
                ...r,
                localKey: item.friendId,
                friendId: item.friendId,
                newFriend: undefined,
                name: item.name,
                userId: item.userId,
                email: item.email,
                phone: item.phone,
              }
            : r,
        ),
      );
    } else {
      setRows((prev) => {
        if (prev.some((r) => r.friendId === item.friendId) || prev.length >= 10) return prev;
        return [
          ...prev,
          {
            localKey: item.friendId,
            friendId: item.friendId,
            name: item.name,
            userId: item.userId,
            email: item.email,
            phone: item.phone,
            amountText: prev.length === 0 ? initialAmount : "",
          },
        ];
      });
    }
    setPickerState({ open: false, mode: "add" });
    setPickerSearch("");
  };

  const handleAddInlineNewFriend = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = nfName.trim();
    if (!cleanName) return;
    const cleanEmail = nfEmail.trim().toLowerCase() || null;
    const cleanPhone = nfPhone.trim() || null;
    const initialAmount = rows.length === 0 ? standaloneAmountText : "";
    const newRow: DraftFriendRow = {
      localKey: `new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      newFriend: { name: cleanName, phone: cleanPhone, email: cleanEmail },
      name: cleanName,
      userId: null,
      email: cleanEmail,
      phone: cleanPhone,
      amountText: pickerState.mode === "replace" && pickerState.replaceIndex !== undefined
        ? rows[pickerState.replaceIndex]?.amountText ?? ""
        : rows.length === 0
          ? initialAmount
          : "",
    };

    if (pickerState.mode === "replace" && pickerState.replaceIndex !== undefined) {
      const idx = pickerState.replaceIndex;
      setRows((prev) => prev.map((r, i) => (i === idx ? newRow : r)));
    } else {
      setRows((prev) => (prev.length >= 10 ? prev : [...prev, newRow]));
    }
    setNfName("");
    setNfPhone("");
    setNfEmail("");
    setNewFriendOpen(false);
    setPickerState({ open: false, mode: "add" });
    setPickerSearch("");
  };

  const selectedFriendIds = useMemo(
    () => new Set(rows.map((r) => r.friendId).filter((x): x is string => Boolean(x))),
    [rows],
  );

  const filteredDirectory = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return directory.filter((d) => {
      if (pickerState.mode === "add" && selectedFriendIds.has(d.friendId)) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        (d.email ?? "").toLowerCase().includes(q) ||
        (d.phone ?? "").toLowerCase().includes(q)
      );
    });
  }, [directory, pickerSearch, pickerState.mode, selectedFriendIds]);

  const isSubmitting = createMutation.isPending || updateMutation.isPending;
  const canSubmit = allHaveValidAmounts && !isSubmitting;

  const disabledReason = !allHaveFriends
    ? t("quickTab.needFriendReason")
    : rows.length === 1 && !(parsedRows[0]?.amountMinor && parsedRows[0].amountMinor > 0)
      ? t("quickTab.needAmountReason")
      : !allHaveValidAmounts
        ? t("quickTab.needRowAmountReason")
        : null;

  const hasNonHisabFriend = rows.some((r) => !r.userId);

  const applyRepeatLast = (rep: NonNullable<QuickTabSuggestions["repeatLast"]>) => {
    setDirection(rep.direction);
    setCategory(rep.category);
    setCurrency(rep.currency);
    setNote(rep.note ?? "");
    const nextRows: DraftFriendRow[] = rep.entries.map((e) => {
      const match = directory.find((d) => d.friendId === e.friendId);
      return {
        localKey: e.friendId,
        friendId: e.friendId,
        name: match?.name ?? e.friendName,
        userId: match?.userId ?? (e.friendId.startsWith("u:") ? e.friendId.slice(2) : null),
        email: match?.email ?? null,
        phone: match?.phone ?? null,
        amountText: amountToText(e.amountMinor, rep.currency),
      };
    });
    setRows(nextRows);
    setMultiExpanded(nextRows.length > 1);
    setMenuOpen(false);
  };

  const fireSuccessFeedback = () => {
    try {
      const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (!reduced && typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(15);
      }
    } catch {}
  };

  const formatNetSummaryForToast = (nets: QuickTabFriendNet[], dir: QuickTabDirection) => {
    if (nets.length === 0) return t("quickTab.ctaLog");
    const first = nets[0]!;
    const amtText = formatMoney(Math.abs(first.addedMinor), first.currency, lang);
    const netText =
      first.resultingNetMinor === 0
        ? t("quickTab.resultNetNeutral")
        : formatMoney(Math.abs(first.resultingNetMinor), first.currency, lang);
    const line =
      dir === "i_paid"
        ? t("quickTab.resultTheyOwe", { name: firstName(first.friendName), amount: amtText, net: netText })
        : t("quickTab.resultYouOwe", { name: firstName(first.friendName), amount: amtText, net: netText });
    if (nets.length === 1) return line;
    return `${line} ${t("quickTab.resultMore", { count: nets.length - 1 })}`;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    if (editTab) {
      updateMutation.mutate(
        {
          id: editTab.id,
          patch: {
            direction,
            category,
            note: note.trim() || null,
            entries: apiEntries,
          },
        },
        {
          onSuccess: () => {
            fireSuccessFeedback();
            onClose();
            showSnackbar({ message: t("quickTab.editedToast") });
          },
        },
      );
      return;
    }

    const payload: QuickTabCreatePayload = {
      direction,
      category,
      currency,
      note: note.trim() || null,
      source,
      entries: apiEntries,
      idempotencyKey: idemKeyRef.current ?? undefined,
    };

    if (offline) {
      enqueueOfflineQuickTab(
        payload,
        rows.map((r) => r.name),
      );
      fireSuccessFeedback();
      onClose();
      showSnackbar({ message: t("quickTab.offlineSavedToast"), durationMs: 6000 });
      return;
    }

    try {
      const res = await createMutation.mutateAsync(payload);
      fireSuccessFeedback();
      onClose();
      const firstFriend = res.friendNets[0];
      showSnackbar({
        message: formatNetSummaryForToast(res.friendNets, direction),
        durationMs: 10_000,
        undoLabel: t("quickTab.undoAction"),
        onUndo: () => {
          void deleteMutation.mutateAsync(res.tab.id).then(() => {
            showSnackbar({
              message: t("quickTab.deletedToast"),
              undoLabel: t("quickTab.undoAction"),
              durationMs: 6000,
              onUndo: () => {
                void restoreMutation.mutateAsync(res.tab.id).then(() => {
                  showSnackbar({ message: t("quickTab.restoredToast") });
                });
              },
            });
          });
        },
        actionLabel: firstFriend ? t("quickTab.remindAction") : undefined,
        onAction: firstFriend
          ? () => {
              if (onRemindFriend) {
                onRemindFriend(firstFriend.friendId);
              } else if (!firstFriend.onHisab) {
                const url = buildQuickTabWhatsAppUrl({
                  friendName: firstFriend.friendName,
                  amountMinor: Math.abs(firstFriend.addedMinor),
                  currency: firstFriend.currency,
                  category,
                  direction,
                  note: note.trim() || null,
                  lang,
                });
                window.open(url, "_blank", "noopener,noreferrer");
              } else {
                navigate(`/friends/${encodeURIComponent(firstFriend.friendId)}?nudge=1`);
              }
            }
          : undefined,
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === "offline") {
        enqueueOfflineQuickTab(
          payload,
          rows.map((r) => r.name),
        );
        onClose();
        showSnackbar({ message: t("quickTab.offlineSavedToast"), durationMs: 6000 });
      }
    }
  };

  const settlePrompt =
    !editTab &&
    !settleStripDismissed &&
    suggestionsQuery.data?.settlePrompt &&
    rows.length === 1 &&
    suggestionsQuery.data.settlePrompt.friendId === rows[0]?.friendId
      ? suggestionsQuery.data.settlePrompt
      : null;

  const groupPrompt =
    !editTab && !groupStripDismissed ? suggestionsQuery.data?.groupPrompt ?? null : null;

  return (
    <>
      <Sheet open={open} onClose={onClose} label={editTab ? t("quickTab.editTitle") : t("quickTab.title")}>
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
          {/* Header */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-[22px] font-bold leading-7 tracking-tight text-ink">
                {editTab ? t("quickTab.editTitle") : t("quickTab.title")}
              </h2>
              <p className="mt-0.5 text-[13px] font-medium leading-[18px] text-muted">{t("quickTab.tagline")}</p>
            </div>
            <IconButton
              ariaLabel={t("quickTab.moreOptions")}
              variant="ghost"
              onClick={() => setMenuOpen(true)}
            >
              <DotsThreeIcon size={20} weight="bold" />
            </IconButton>
          </div>

          {offline && (
            <div className="flex items-center gap-2 rounded-[14px] border border-saffron-400/40 bg-saffron-100 px-3 py-2 text-xs font-semibold text-saffron-700">
              <WarningCircleIcon size={20} weight="regular" className="shrink-0" />
              <span>{t("quickTab.offlineBanner")}</span>
            </div>
          )}

          {/* 1. AMOUNT (auto-focus hero + smart history chips) */}
          <div className="space-y-2.5">
            <AmountField
              id="qt-amount-hero"
              label={t("quickTab.amountLabel")}
              symbol={currencySymbol(currency, lang)}
              value={effectiveAmountText}
              onChange={handleTopAmountChange}
              inputMode={minorDigits(currency) > 0 ? "decimal" : "numeric"}
              autoFocus
            />

            <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
              {smartAmounts.map((amtMinor) => {
                const txt = amountToText(amtMinor, currency);
                const selected = effectiveAmountText === txt;
                return (
                  <button
                    key={amtMinor}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleTopAmountChange(txt)}
                    className={cn(
                      "num inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full border px-3.5 text-sm font-bold transition",
                      selected
                        ? "border-ink bg-ink text-canvas"
                        : "border-line bg-surface text-ink hover:border-ink/40",
                    )}
                  >
                    {formatMoney(amtMinor, currency, lang, { compact: true })}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. DIRECTION (equal-width segmented) */}
          <SegmentedControl
            label={t("quickTab.title")}
            value={direction}
            onChange={setDirection}
            options={[
              { value: "i_paid", label: t("quickTab.iPaid") },
              { value: "they_paid", label: t("quickTab.theyPaid") },
            ]}
          />

          {/* 3. WITH (single people control: chip + search picker / inline new friend) */}
          <div className="space-y-2">
            <SectionLabel>{t("quickTab.withLabel")}</SectionLabel>

            {friendsQuery.isPending && contactsQuery.isPending && rows.length === 0 ? (
              <div className="flex gap-2">
                <Skeleton className="h-11 w-28 rounded-full" />
                <Skeleton className="h-11 w-28 rounded-full" />
              </div>
            ) : rows.length === 0 ? (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setPickerState({ open: true, mode: "add" })}
                    className="inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full border border-dashed border-ink/40 bg-surface px-4 text-sm font-semibold text-ink transition hover:border-ink"
                  >
                    <UserPlusIcon size={20} weight="regular" className="shrink-0 text-saffron-400" />
                    <span>{t("quickTab.pickFriend")}</span>
                  </button>

                  {directory.slice(0, 4).map((d) => (
                    <button
                      key={d.friendId}
                      type="button"
                      onClick={() => pickDirectoryFriend(d)}
                      className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-line bg-surface py-1 pl-1.5 pr-3.5 text-sm font-semibold text-ink transition hover:border-ink/40"
                    >
                      <Avatar id={d.userId ?? d.friendId} name={d.name} avatar={d.avatar} size="xs" />
                      <span className="truncate">{firstName(d.name)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : rows.length === 1 && !multiExpanded ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={lockFriend}
                    onClick={() => {
                      if (!lockFriend) setPickerState({ open: true, mode: "replace", replaceIndex: 0 });
                    }}
                    className={cn(
                      "inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-full border border-line bg-surface py-1 pl-1.5 pr-3.5 text-sm font-semibold text-ink transition",
                      !lockFriend && "hover:border-ink/40",
                    )}
                  >
                    <Avatar id={rows[0]!.userId ?? rows[0]!.localKey} name={rows[0]!.name} size="xs" />
                    <span className="truncate">{rows[0]!.name}</span>
                    {lockFriend && <LockSimpleIcon size={16} className="shrink-0 text-muted" />}
                  </button>

                  {!lockFriend && (
                    <IconButton
                      ariaLabel={t("quickTab.rowRemoveAria", { name: rows[0]!.name })}
                      variant="ghost"
                      onClick={() => setRows([])}
                    >
                      <XIcon size={20} weight="bold" />
                    </IconButton>
                  )}
                </div>

                {!editTab && (
                  <button
                    type="button"
                    onClick={() => {
                      setMultiExpanded(true);
                      setPickerState({ open: true, mode: "add" });
                    }}
                    className={cn(
                      "inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full px-1 text-sm font-semibold transition",
                      lockFriend ? "text-muted hover:text-ink" : "text-ink hover:opacity-80",
                    )}
                  >
                    <PlusIcon size={20} weight="bold" />
                    <span>{t("quickTab.addFriend")}</span>
                  </button>
                )}
              </div>
            ) : (
              /* Multi-friend IOU list (divider-separated rows, max 10) */
              <div className="space-y-2">
                <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface">
                  {rows.slice(0, 10).map((row, idx) => (
                    <div key={row.localKey} className="flex min-h-14 items-center gap-2.5 px-3 py-2">
                      <button
                        type="button"
                        disabled={lockFriend && idx === 0}
                        onClick={() => {
                          if (!(lockFriend && idx === 0)) {
                            setPickerState({ open: true, mode: "replace", replaceIndex: idx });
                          }
                        }}
                        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <Avatar id={row.userId ?? row.localKey} name={row.name} size="xs" />
                        <span className="truncate text-[15px] font-semibold text-ink">{row.name}</span>
                      </button>

                      <div className="w-28 shrink-0">
                        <AmountField
                          compact
                          symbol={currencySymbol(currency, lang)}
                          value={row.amountText}
                          ariaLabel={t("quickTab.rowAmountAria", { name: row.name })}
                          inputMode={minorDigits(currency) > 0 ? "decimal" : "numeric"}
                          onChange={(next) =>
                            setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, amountText: next } : r)))
                          }
                        />
                      </div>

                      {!(lockFriend && idx === 0) && (
                        <IconButton
                          ariaLabel={t("quickTab.rowRemoveAria", { name: row.name })}
                          variant="ghost"
                          onClick={() => {
                            const next = rows.filter((_, i) => i !== idx);
                            setRows(next);
                            if (next.length <= 1) setMultiExpanded(false);
                          }}
                        >
                          <XIcon size={20} weight="bold" />
                        </IconButton>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  {rows.length < 10 ? (
                    <button
                      type="button"
                      onClick={() => setPickerState({ open: true, mode: "add" })}
                      className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap text-sm font-semibold text-ink hover:opacity-80"
                    >
                      <PlusIcon size={20} weight="bold" />
                      <span>{t("quickTab.addFriend")}</span>
                    </button>
                  ) : (
                    <span className="text-xs font-medium text-muted">{t("quickTab.maxFriendsHint")}</span>
                  )}

                  {rows.length > 1 && totalMinor > 0 && (
                    <span className="num text-xs font-semibold text-muted">
                      {t("quickTab.totalAcrossFriends", {
                        amount: formatMoney(totalMinor, currency, lang),
                        count: rows.length,
                      })}
                    </span>
                  )}
                </div>
              </div>
            )}

            {hasNonHisabFriend && rows.length > 0 && (
              <p className="px-1 text-xs font-medium text-muted">{t("quickTab.notOnHisabHint")}</p>
            )}
          </div>

          {/* 4. CATEGORY (single horizontal scrolling row, 20px icons, 44px hits) */}
          <div className="space-y-2">
            <SectionLabel>{t("quickTab.categoryLabel")}</SectionLabel>
            <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
              {QUICK_TAB_CATEGORIES.map((cat) => {
                const Icon = CATEGORY_ICON[cat];
                const selected = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setCategory(cat)}
                    className={cn(
                      "inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold transition",
                      selected
                        ? "border-ink bg-ink text-canvas"
                        : "border-line bg-surface text-muted hover:text-ink",
                    )}
                  >
                    <Icon size={20} weight={selected ? "fill" : "regular"} className="shrink-0" />
                    <span>{t(`quickTab.categories.${cat}`)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. NOTE (optional, single line, max 120 chars) */}
          <input
            type="text"
            maxLength={120}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("quickTab.notePlaceholder")}
            aria-label={t("quickTab.notePlaceholder")}
            className={inputClass}
          />

          {/* 6. Engagement prompts ("Settle up?" after 5+ tabs, "Make this a group?" after 3+ co-tabs) */}
          {settlePrompt && (
            <div className="flex items-center justify-between gap-2 rounded-[14px] border border-saffron-400/40 bg-saffron-100 px-3 py-2 text-xs font-semibold text-saffron-700">
              <span className="min-w-0 flex-1 truncate">
                {t("quickTab.settleStrip", {
                  count: settlePrompt.count30d,
                  name: firstName(settlePrompt.friendName),
                })}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (onSettleFriend) onSettleFriend(settlePrompt.friendId);
                    else navigate(`/friends/${encodeURIComponent(settlePrompt.friendId)}?settle=1`);
                  }}
                  className="min-h-11 whitespace-nowrap rounded-md bg-ink px-2.5 text-xs font-bold text-canvas"
                >
                  {t("quickTab.settleStripBtn")}
                </button>
                <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setSettleStripDismissed(true)}>
                  <XIcon size={18} weight="bold" />
                </IconButton>
              </div>
            </div>
          )}

          {groupPrompt && (
            <div className="flex items-center justify-between gap-2 rounded-[14px] border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink">
              <span className="min-w-0 flex-1 truncate">
                {t("quickTab.groupStrip", {
                  count: groupPrompt.coCount30d,
                  names: groupPrompt.friendNames.slice(0, 3).map(firstName).join(", "),
                })}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    navigate(`/trips/new`);
                  }}
                  className="min-h-11 whitespace-nowrap rounded-md border border-line bg-canvas px-2.5 text-xs font-bold text-ink"
                >
                  {t("quickTab.groupStripBtn")}
                </button>
                <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setGroupStripDismissed(true)}>
                  <XIcon size={18} weight="bold" />
                </IconButton>
              </div>
            </div>
          )}

          {/* 7. Server-derived Result preview line (max 3 friends + "+N more") */}
          {(preview || previewPending || (offline && allHaveValidAmounts)) && (
            <div aria-live="polite" className="space-y-1 px-1 text-[13px] font-medium leading-[18px] text-muted">
              {previewPending && !preview && <Skeleton className="h-4 w-56" />}
              {offline && allHaveValidAmounts && !preview && (
                <p>{t("quickTab.offlineSavedToast")}</p>
              )}
              {preview && (
                <>
                  {preview.friends.slice(0, 3).map((f) => {
                    const amtText = formatMoney(Math.abs(f.addedMinor), f.currency, lang);
                    const netText =
                      f.resultingNetMinor === 0
                        ? t("quickTab.resultNetNeutral")
                        : formatMoney(Math.abs(f.resultingNetMinor), f.currency, lang);
                    return (
                      <p key={f.friendId} className="truncate">
                        <span className="font-semibold text-ink">{t("quickTab.resultLabel")}</span>{" "}
                        {preview.direction === "i_paid"
                          ? t("quickTab.resultTheyOwe", { name: firstName(f.friendName), amount: amtText, net: netText })
                          : t("quickTab.resultYouOwe", { name: firstName(f.friendName), amount: amtText, net: netText })}
                      </p>
                    );
                  })}
                  {preview.friends.length > 3 && (
                    <p>{t("quickTab.resultMore", { count: preview.friends.length - 3 })}</p>
                  )}
                </>
              )}
            </div>
          )}

          <ErrorNote error={createMutation.error ?? updateMutation.error} />

          {/* Sticky Primary CTA */}
          <div className="sticky bottom-0 -mx-5 border-t border-line bg-canvas/95 px-5 pt-3 pb-1 backdrop-blur-sm sm:-mx-6 sm:px-6">
            {disabledReason && (
              <p className="mb-1.5 text-center text-xs font-medium text-muted">{disabledReason}</p>
            )}
            <Button
              type="submit"
              variant="primary"
              disabled={!canSubmit}
              className="w-full"
              icon={
                isSubmitting ? (
                  <span className="size-4 animate-spin rounded-full border-2 border-canvas border-t-transparent" />
                ) : (
                  <CheckIcon size={20} weight="bold" />
                )
              }
            >
              {editTab ? t("quickTab.ctaSaveEdit") : t("quickTab.ctaLog")}
            </Button>
          </div>
        </form>
      </Sheet>

      {/* Overflow Menu (⋯): CurrencyPicker + Repeat last tab + Complex bill hint */}
      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} label={t("quickTab.moreOptions")}>
        <div className="space-y-3">
          <SectionLabel className="px-1">{t("quickTab.moreOptions")}</SectionLabel>
          <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface">
            <CurrencyPicker
              variant="row"
              label={t("quickTab.currencyOption", { code: currency })}
              value={currency}
              onChange={(next) => {
                setCurrency(next);
                setMenuOpen(false);
              }}
            />

            {suggestionsQuery.data?.repeatLast && !editTab && (
              <button
                type="button"
                onClick={() => applyRepeatLast(suggestionsQuery.data!.repeatLast!)}
                className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-sm font-semibold text-ink transition hover:bg-canvas/70"
              >
                <ArrowCounterClockwiseIcon size={20} className="shrink-0 text-saffron-400" />
                <span className="truncate">{t("quickTab.repeatLastOption")}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onClose();
                navigate("/expense/new");
              }}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold text-ink transition hover:bg-canvas/70"
            >
              <span className="flex items-center gap-3">
                <ReceiptIcon size={20} className="shrink-0 text-muted" />
                <span>{t("quickTab.complexBillHint")} {t("quickTab.complexBillLink")}</span>
              </span>
            </button>
          </div>
        </div>
      </Sheet>

      {/* Friend Picker + Inline "Add new friend" Sheet */}
      <Sheet
        open={pickerState.open}
        onClose={() => {
          setPickerState({ open: false, mode: "add" });
          setPickerSearch("");
          setNewFriendOpen(false);
        }}
        label={t("quickTab.pickFriend")}
      >
        <div className="space-y-4">
          <h3 className="text-[22px] font-bold leading-7 text-ink">{t("quickTab.pickFriend")}</h3>

          <div className="relative">
            <MagnifyingGlassIcon size={20} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="search"
              autoFocus
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              placeholder={t("quickTab.searchFriend")}
              aria-label={t("quickTab.searchFriend")}
              className={cn(inputClass, "pl-10")}
            />
          </div>

          {!newFriendOpen ? (
            <>
              {filteredDirectory.length === 0 ? (
                <p className="py-3 text-center text-sm text-muted">{t("quickTab.noFriendsFound")}</p>
              ) : (
                <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface">
                  {filteredDirectory.map((d) => (
                    <ListRow
                      key={d.friendId}
                      avatarId={d.userId ?? d.friendId}
                      avatarName={d.name}
                      title={d.name}
                      meta={d.subLabel ?? t("quickTab.title")}
                      right={<PlusIcon size={20} className="text-muted" />}
                      onClick={() => pickDirectoryFriend(d)}
                    />
                  ))}
                </div>
              )}

              <Button
                variant="secondary"
                className="w-full"
                icon={<UserPlusIcon size={20} weight="regular" />}
                onClick={() => {
                  setNewFriendOpen(true);
                  if (pickerSearch.trim()) setNfName(pickerSearch.trim());
                }}
              >
                {t("quickTab.addNewFriend")}
              </Button>
            </>
          ) : (
            <form onSubmit={handleAddInlineNewFriend} className="space-y-3">
              <SectionLabel>{t("quickTab.addNewFriend")}</SectionLabel>
              <input
                required
                autoFocus
                maxLength={80}
                value={nfName}
                onChange={(e) => setNfName(e.target.value)}
                placeholder={t("quickTab.friendName")}
                className={inputClass}
              />
              <input
                type="tel"
                maxLength={30}
                value={nfPhone}
                onChange={(e) => setNfPhone(e.target.value)}
                placeholder={t("quickTab.friendPhone")}
                className={inputClass}
              />
              <input
                type="email"
                maxLength={160}
                value={nfEmail}
                onChange={(e) => setNfEmail(e.target.value)}
                placeholder={t("quickTab.friendEmail")}
                className={inputClass}
              />
              <div className="grid grid-cols-2 gap-2 pt-1">
                <Button variant="secondary" onClick={() => setNewFriendOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={!nfName.trim()}>
                  {t("quickTab.addAndSelect")}
                </Button>
              </div>
            </form>
          )}
        </div>
      </Sheet>
    </>
  );
}

/**
 * Filtered Quick Tabs drawer for Friend Detail -> Breakdown "Quick Tabs" row.
 * Displays server-derived stats (count, they owe, you owe, net) and supports Edit, Delete (+ Undo), and 48h Dispute ("Not mine").
 */
export function FriendQuickTabsSheet({
  open,
  onClose,
  friendKey,
  friendName,
  primaryCurrency,
  stats,
  onLogNew,
  onEditTab,
}: {
  open: boolean;
  onClose: () => void;
  friendKey: string;
  friendName: string;
  primaryCurrency: string;
  stats?: {
    count: number;
    count30d: number;
    theyOweMinor: number;
    youOweMinor: number;
    netMinor: number;
    currency: string;
  };
  onLogNew: () => void;
  onEditTab: (tab: QuickTabRecord) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const listQuery = useQuickTabs({ friendId: friendKey, enabled: open });
  const delTab = useDeleteQuickTab();
  const restoreTab = useRestoreQuickTab();
  const disputeEntry = useDisputeQuickTabEntry();

  const [disputeTarget, setDisputeTarget] = useState<{ tabId: string; entryId: string } | null>(null);
  const [disputeReason, setDisputeReason] = useState("");

  const items = listQuery.data?.items ?? [];

  return (
    <Sheet open={open} onClose={onClose} label={t("quickTab.filterListTitle", { name: firstName(friendName) })}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="min-w-0 truncate text-[22px] font-bold leading-7 text-ink">
            {t("quickTab.filterListTitle", { name: firstName(friendName) })}
          </h2>
          <Button
            variant="primary"
            className="shrink-0"
            icon={<PlusIcon size={20} weight="bold" />}
            onClick={() => {
              onClose();
              onLogNew();
            }}
          >
            {t("quickTab.ctaLogShort")}
          </Button>
        </div>

        {/* Server-derived accurate breakdown stats (no mixed "your expenses" bug) */}
        {stats && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-[14px] border border-line bg-surface p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t("quickTab.statsCount")}</p>
              <p className="num mt-0.5 text-lg font-extrabold text-ink">{stats.count}</p>
            </div>
            <div className="rounded-[14px] border border-line bg-surface p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t("quickTab.statsTheyOwe")}</p>
              <p className="num mt-0.5 text-lg font-extrabold text-owed-700">
                {formatMoney(stats.theyOweMinor, stats.currency || primaryCurrency, lang)}
              </p>
            </div>
            <div className="rounded-[14px] border border-line bg-surface p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t("quickTab.statsYouOwe")}</p>
              <p className="num mt-0.5 text-lg font-extrabold text-owe-600">
                {formatMoney(stats.youOweMinor, stats.currency || primaryCurrency, lang)}
              </p>
            </div>
            <div className="rounded-[14px] border border-line bg-surface p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t("quickTab.statsNet")}</p>
              <p
                className={cn(
                  "num mt-0.5 text-lg font-extrabold",
                  stats.netMinor > 0 ? "text-owed-700" : stats.netMinor < 0 ? "text-owe-600" : "text-ink",
                )}
              >
                {stats.netMinor < 0 ? "-" : ""}
                {formatMoney(Math.abs(stats.netMinor), stats.currency || primaryCurrency, lang)}
              </p>
            </div>
          </div>
        )}

        <ErrorNote error={delTab.error ?? restoreTab.error ?? disputeEntry.error} />

        {listQuery.isPending && (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full rounded-[20px]" />
            <Skeleton className="h-16 w-full rounded-[20px]" />
          </div>
        )}

        {listQuery.isError && <LoadError error={listQuery.error} onRetry={() => void listQuery.refetch()} />}

        {listQuery.data && items.length === 0 && (
          <EmptyState title={t("quickTab.title")} text={t("quickTab.noEntries")} />
        )}

        {items.length > 0 && (
          <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface">
            {items.map((tab) => {
              const Icon = CATEGORY_ICON[tab.category] ?? CoffeeIcon;
              const entry = tab.entries.find((e) => e.friendId === friendKey) ?? tab.entries[0];
              if (!entry) return null;
              const signedAmt =
                tab.viewerDirection === "i_paid" ? entry.amountMinor : -entry.amountMinor;
              const titleText = tab.note || t(`quickTab.categories.${tab.category}`);

              return (
                <div key={tab.id} className="space-y-2 px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-line bg-canvas text-ink">
                      <Icon size={20} weight="regular" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-[15px] font-semibold text-ink">{titleText}</p>
                        {entry.disputeStatus === "disputed" && (
                          <MetaChip tone="coral" className="h-6 px-2 text-[11px]">
                            {t("quickTab.disputedTag")}
                          </MetaChip>
                        )}
                        {tab.entries.length > 1 && (
                          <MetaChip tone="neutral" className="h-6 px-2 text-[11px]">
                            <UsersThreeIcon size={12} /> {tab.entries.length}
                          </MetaChip>
                        )}
                      </div>
                      <p className="text-[13px] font-medium text-muted">
                        {formatRowTime(tab.createdAt, lang)}
                        {entry.disputeReason ? ` · ${entry.disputeReason}` : ""}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "num shrink-0 text-[15px] font-bold",
                        signedAmt >= 0 ? "text-owed-700" : "text-owe-600",
                      )}
                    >
                      {signedAmt >= 0 ? "+" : "-"}
                      {formatMoney(Math.abs(signedAmt), tab.currency, lang)}
                    </span>
                  </div>

                  {(tab.canEdit || tab.canDelete || entry.canDispute) && (
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {tab.canEdit && !tab.isLegacy && (
                        <Button
                          variant="ghost"
                          className="min-h-11 px-3 text-xs"
                          icon={<PencilSimpleIcon size={18} />}
                          onClick={() => {
                            onClose();
                            onEditTab(tab);
                          }}
                        >
                          {t("common.edit")}
                        </Button>
                      )}
                      {tab.canDelete && !tab.isLegacy && (
                        <Button
                          variant="ghost"
                          danger
                          className="min-h-11 px-3 text-xs"
                          icon={<TrashIcon size={18} />}
                          disabled={delTab.isPending}
                          onClick={() => {
                            delTab.mutate(tab.id, {
                              onSuccess: () => {
                                showSnackbar({
                                  message: t("quickTab.deletedToast"),
                                  durationMs: 10_000,
                                  undoLabel: t("quickTab.undoAction"),
                                  onUndo: () => {
                                    restoreTab.mutate(tab.id, {
                                      onSuccess: () => showSnackbar({ message: t("quickTab.restoredToast") }),
                                    });
                                  },
                                });
                              },
                            });
                          }}
                        >
                          {t("common.delete")}
                        </Button>
                      )}
                      {entry.canDispute && (
                        <Button
                          variant="secondary"
                          className="min-h-11 px-3 text-xs"
                          icon={<FlagIcon size={18} />}
                          onClick={() => {
                            setDisputeTarget({ tabId: tab.id, entryId: entry.id });
                            setDisputeReason("");
                          }}
                        >
                          {t("quickTab.disputeBtn")}
                        </Button>
                      )}
                    </div>
                  )}

                  {disputeTarget?.entryId === entry.id && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        disputeEntry.mutate(
                          { quickTabId: tab.id, entryId: entry.id, reason: disputeReason.trim() || null },
                          {
                            onSuccess: () => {
                              setDisputeTarget(null);
                              showSnackbar({
                                message: t("quickTab.disputedToast", { name: firstName(friendName) }),
                              });
                            },
                          },
                        );
                      }}
                      className="space-y-2 border-t border-line pt-2"
                    >
                      <p className="text-xs font-semibold text-ink">{t("quickTab.disputeTitle")}</p>
                      <input
                        maxLength={160}
                        value={disputeReason}
                        onChange={(e) => setDisputeReason(e.target.value)}
                        placeholder={t("quickTab.disputePlaceholder")}
                        className={cn(inputClass, "py-2 text-sm")}
                      />
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" onClick={() => setDisputeTarget(null)}>
                          {t("common.cancel")}
                        </Button>
                        <Button type="submit" variant="primary" disabled={disputeEntry.isPending}>
                          {t("quickTab.disputeSubmit")}
                        </Button>
                      </div>
                    </form>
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

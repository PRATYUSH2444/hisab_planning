import {
  downloadAccountExport,
  downloadMySpendCsv,
  uploadReceipt,
  useAuthSessions,
  useChangePassword,
  useCleanupPublicLinks,
  useConfig,
  useDeleteMe,
  useImportSplitwise,
  useMySpend,
  usePublicLinks,
  useRevokeOtherSessions,
  useRevokePublicLink,
  useSignOut,
  useUpdateMe,
  useUser,
  useUserQrUrl,
} from "@hisab/api-client";
import { CATEGORIES, PAYMENT_RAILS, type Category, type PaymentRail } from "@hisab/contracts";
import { amountToText, formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  BellIcon,
  CaretRightIcon,
  CheckIcon,
  CoffeeIcon,
  CopyIcon,
  DownloadSimpleIcon,
  EyeIcon,
  EyeSlashIcon,
  LinkSimpleIcon,
  LockKeyIcon,
  PencilSimpleIcon,
  PulseIcon,
  QrCodeIcon,
  ReceiptIcon,
  ShieldCheckIcon,
  SignOutIcon,
  SparkleIcon,
  TrashIcon,
  UploadSimpleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { CATEGORY_ICONS } from "../components/icons";
import { clearLocalOnboardingForReplay } from "../components/FirstRunOnboarding";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Avatar } from "../components/Avatar";
import { AvatarPicker } from "../components/AvatarPicker";
import { Button, Field, IconButton, MetaChip, Segmented, SegmentedControl, Switch, inputClass } from "../components/controls";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { ConfirmSheet, ErrorNote, Sheet, showSnackbar } from "../components/feedback";
import { BatchSmsImportSheet } from "../components/FinalSpecModals";
import { Card, PrimaryButton, Screen, SectionTitle } from "../components/Screen";
import { RAIL_LABEL, cn, defaultRailForCurrency, railPlaceholder } from "../lib/format";
import { useTheme } from "../lib/theme";

const NOTIFICATIONS = [
  { key: "group", field: "notifyGroup" },
  { key: "expense", field: "notifyExpense" },
  { key: "payment", field: "notifyPayment" },
] as const;

const BUDGET_CATEGORIES = ["food", "groceries", "travel", "utilities", "shopping", "entertainment", "chai"] as const;

export function Account() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const me = useUser();
  const { preference, setTheme } = useTheme();
  const update = useUpdateMe();
  const cfg = useConfig();
  const deleteMe = useDeleteMe();
  const signOut = useSignOut();
  const publicLinks = usePublicLinks();
  const revokeLink = useRevokePublicLink();
  const cleanupLinks = useCleanupPublicLinks();
  const mySpend = useMySpend(me.currency);
  const importSplitwise = useImportSplitwise();
  const authSessions = useAuthSessions();
  const changePassword = useChangePassword();
  const revokeOtherSessions = useRevokeOtherSessions();
  const qrFileRef = useRef<HTMLInputElement>(null);
  const qrUrlQuery = useUserQrUrl(me.id, Boolean(me.paymentQrKey));
  const [isEditingName, setIsEditingName] = useState(false);
  const [name, setName] = useState(me.name);
  const [upiId, setUpiId] = useState(me.upiId ?? "");
  const [paymentRail, setPaymentRail] = useState<PaymentRail>(me.paymentRail ?? defaultRailForCurrency(me.currency));
  const [savedUpi, setSavedUpi] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrErr, setQrErr] = useState<Error | null>(null);
  const [allowanceDraft, setAllowanceDraft] = useState(
    me.monthlyAllowanceMinor ? amountToText(me.monthlyAllowanceMinor, me.currency) : "",
  );
  const [catBudgetDrafts, setCatBudgetDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      BUDGET_CATEGORIES.map((c) => [
        c,
        me.categoryBudgets?.[c] ? amountToText(me.categoryBudgets[c]!, me.currency) : "",
      ]),
    ),
  );
  const [showCatCaps, setShowCatCaps] = useState(false);
  const [smsBatchOpen, setSmsBatchOpen] = useState(false);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);
  const [linkFilter, setLinkFilter] = useState<"all" | "active" | "inactive">("active");
  const [copiedTokenId, setCopiedTokenId] = useState<string | null>(null);
  const [csvName, setCsvName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState<"csv" | "json" | null>(null);
  const [exportErr, setExportErr] = useState<Error | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushActive, setPushActive] = useState(false);
  const [pushNote, setPushNote] = useState<string | null>(null);

  useEffect(() => {
    setName(me.name);
    setUpiId(me.upiId ?? "");
    setPaymentRail(me.paymentRail ?? defaultRailForCurrency(me.currency));
    setAllowanceDraft(me.monthlyAllowanceMinor ? amountToText(me.monthlyAllowanceMinor, me.currency) : "");
    setCatBudgetDrafts(
      Object.fromEntries(
        BUDGET_CATEGORIES.map((c) => [
          c,
          me.categoryBudgets?.[c] ? amountToText(me.categoryBudgets[c]!, me.currency) : "",
        ]),
      ),
    );
  }, [me.name, me.upiId, me.paymentRail, me.monthlyAllowanceMinor, me.categoryBudgets, me.currency]);

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
    void navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setPushActive(Boolean(sub)))
      .catch(() => {});
  }, []);

  const urlBase64ToUint8Array = (base64String: string) => {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(base64);
    return Uint8Array.from([...raw].map((ch) => ch.charCodeAt(0)));
  };

  const toggleWebPush = async () => {
    setPushNote(null);
    if (typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      setPushNote(t("finalSpec.accountExtra.webPushUnsupported"));
      return;
    }
    setPushBusy(true);
    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await existing.unsubscribe();
        await update.mutateAsync({ pushToken: null });
        setPushActive(false);
        return;
      }
      const vapid = cfg.data?.vapidPublicKey;
      if (!vapid) {
        setPushNote(t("finalSpec.accountExtra.webPushUnsupported"));
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setPushNote(t("finalSpec.accountExtra.webPushUnsupported"));
        return;
      }
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapid),
      });
      await update.mutateAsync({ pushToken: JSON.stringify(sub.toJSON()) });
      setPushActive(true);
    } catch (err) {
      setPushNote(err instanceof Error ? err.message : t("errors.generic"));
    } finally {
      setPushBusy(false);
    }
  };

  const saveName = () => {
    const next = name.trim();
    if (next && next !== me.name) update.mutate({ name: next }, { onSuccess: () => setIsEditingName(false) });
    else setIsEditingName(false);
  };

  return (
    <Screen tabs>
      <h1 className="mb-4 px-1 text-2xl font-extrabold tracking-tight">{t("account.title")}</h1>

      <Card className="flex items-center gap-4 p-4">
        <button type="button" onClick={() => setAvatarPickerOpen(true)} className="group relative shrink-0 rounded-md" title={t("avatar.change")}>
          <Avatar id={me.id} name={me.name} avatar={me.avatar} size="lg" />
          <span className="absolute -bottom-1 -right-1 flex size-5 items-center justify-center rounded border-2 border-surface bg-ink text-canvas">
            <PencilSimpleIcon size={10} weight="bold" />
          </span>
        </button>
        <div className="min-w-0 flex-1">
          {isEditingName ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveName();
              }}
              className="flex items-center gap-1.5"
            >
              <input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 rounded-md border border-ink bg-surface px-3 py-1.5 text-base font-bold" autoFocus />
              <button type="submit" className="inline-flex size-8 items-center justify-center rounded-md bg-ink text-canvas">
                <CheckIcon size={16} weight="bold" />
              </button>
              <button type="button" onClick={() => setIsEditingName(false)} className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-canvas">
                <XIcon size={16} weight="bold" />
              </button>
            </form>
          ) : (
            <div className="flex items-center gap-2">
              <p className="truncate text-lg font-bold">{me.name}</p>
              <button type="button" onClick={() => setIsEditingName(true)} className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:text-ink">
                <PencilSimpleIcon size={14} />
              </button>
            </div>
          )}
          <p className="truncate text-xs text-muted">{me.email}</p>
        </div>
      </Card>
      <div className="mt-3 empty:hidden">
        <ErrorNote error={update.error ?? signOut.error ?? deleteMe.error ?? revokeLink.error ?? cleanupLinks.error ?? qrErr ?? exportErr} />
      </div>

      <Card className="mt-4 divide-y divide-line overflow-hidden">
        <Link to="/activity" className="flex items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-canvas/60">
          <span className="flex min-w-0 flex-1 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
              <PulseIcon size={18} weight="duotone" />
            </span>
            <span className="min-w-0">
              <span className="block truncate font-bold text-ink">{t("activity.title")}</span>
              <span className="block truncate text-xs text-muted">{t("account.activitySubtitle")}</span>
            </span>
          </span>
          <CaretRightIcon size={16} className="shrink-0 text-muted" />
        </Link>
        <button
          type="button"
          onClick={() => setLinksOpen(true)}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-canvas/60"
        >
          <span className="flex min-w-0 flex-1 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
              <LinkSimpleIcon size={18} weight="duotone" />
            </span>
            <span className="min-w-0">
              <span className="block truncate font-bold text-ink">{t("publicLinksManage.title")}</span>
              <span className="block truncate text-xs text-muted">
                {t("publicLinksManage.activeCount", {
                  count: (publicLinks.data ?? []).filter((l) => !l.revokedAt && l.expiresAt >= Date.now()).length,
                })}
              </span>
            </span>
          </span>
          <CaretRightIcon size={16} className="shrink-0 text-muted" />
        </button>
      </Card>

      <SectionTitle>{t("account.paymentReceiveTitle")}</SectionTitle>
      <Card className="space-y-3 p-4">
        <div>
          <p className="mb-1.5 text-xs font-semibold text-muted">{t("account.paymentRailLabel")}</p>
          <div className="flex flex-wrap gap-1.5">
            {PAYMENT_RAILS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setPaymentRail(r)}
                className={cn(
                  "rounded-md border px-2.5 py-1 text-xs font-bold transition",
                  paymentRail === r ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-muted hover:text-ink",
                )}
              >
                {RAIL_LABEL[r]}
              </button>
            ))}
          </div>
        </div>

        <Field label={t("account.paymentHandleLabel")} htmlFor="upi">
          <div className="flex gap-2">
            <input
              id="upi"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder={railPlaceholder(paymentRail)}
              className={inputClass}
            />
            <button
              type="button"
              onClick={() =>
                update.mutate(
                  { upiId: upiId.trim() || null, paymentRail },
                  {
                    onSuccess: () => {
                      setSavedUpi(true);
                      setTimeout(() => setSavedUpi(false), 2000);
                    },
                  },
                )
              }
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-ink px-4 text-sm font-bold text-canvas transition hover:opacity-90"
            >
              {savedUpi ? <CheckIcon size={15} weight="bold" /> : null}
              {savedUpi ? t("account.saved") : t("common.save")}
            </button>
          </div>
        </Field>

        <div className="border-t border-line pt-3">
          <input
            ref={qrFileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={async (e: ChangeEvent<HTMLInputElement>) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setQrErr(null);
              setQrBusy(true);
              try {
                const { r2Key } = await uploadReceipt(file);
                await update.mutateAsync({ paymentQrKey: r2Key });
              } catch (err) {
                setQrErr(err instanceof Error ? err : new Error(t("errors.generic")));
              } finally {
                setQrBusy(false);
              }
            }}
          />
          {me.paymentQrKey ? (
            <div className="flex items-center gap-3">
              {qrUrlQuery.data?.url ? (
                <img
                  src={qrUrlQuery.data.url}
                  alt="Payment QR"
                  className="size-16 shrink-0 rounded-md border border-line bg-white object-contain p-1"
                />
              ) : (
                <div className="flex size-16 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-muted">
                  <QrCodeIcon size={24} />
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-xs font-medium text-muted">{t("account.paymentQrActive")}</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={qrBusy}
                    onClick={() => qrFileRef.current?.click()}
                    className="rounded-md border border-line bg-canvas px-2.5 py-1 text-xs font-bold text-ink hover:border-ink"
                  >
                    {t("account.paymentQrReplace")}
                  </button>
                  <button
                    type="button"
                    disabled={update.isPending}
                    onClick={() => update.mutate({ paymentQrKey: null })}
                    className="rounded-md border border-line bg-canvas px-2.5 py-1 text-xs font-bold text-owe-600 hover:bg-owe-50"
                  >
                    {t("account.paymentQrRemove")}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={qrBusy}
              onClick={() => qrFileRef.current?.click()}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-line bg-canvas px-3 py-2.5 text-xs font-bold text-ink transition hover:border-ink"
            >
              <QrCodeIcon size={16} weight="duotone" className="text-saffron-400" />
              {qrBusy ? t("common.saving") : t("account.paymentQrUpload")}
            </button>
          )}
        </div>
      </Card>

      <SectionTitle>{t("account.currency")}</SectionTitle>
      <Card className="overflow-hidden">
        <CurrencyPicker value={me.currency} onChange={(currency) => update.mutate({ currency })} variant="row" label={t("account.currency")} />
      </Card>

      <SectionTitle>{t("account.theme")}</SectionTitle>
      <Card className="p-2">
        <Segmented
          label={t("account.theme")}
          value={preference}
          onChange={setTheme}
          options={[
            { value: "light", label: t("theme.light") },
            { value: "dark", label: t("theme.dark") },
            { value: "system", label: t("theme.system") },
          ]}
        />
      </Card>

      <SectionTitle>{t("account.notifications")}</SectionTitle>
      <Card className="divide-y divide-line overflow-hidden">
        {NOTIFICATIONS.map(({ key, field }) => (
          <div key={key} className="flex items-center justify-between gap-4 px-4 py-3.5">
            <span className="font-medium text-ink">{t(`account.notif.${key}`)}</span>
            <Switch checked={me[field]} onChange={(v) => update.mutate({ [field]: v })} label={t(`account.notif.${key}`)} />
          </div>
        ))}
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 font-medium text-ink">
              <BellIcon size={16} weight="duotone" className="shrink-0 text-saffron-400" />
              <span className="truncate">{t("finalSpec.accountExtra.webPushTitle")}</span>
            </p>
            <p className="mt-0.5 line-clamp-2 text-xs text-muted">
              {pushNote || t("finalSpec.accountExtra.webPushDesc")}
            </p>
          </div>
          <Switch
            checked={pushActive}
            disabled={pushBusy}
            onChange={() => void toggleWebPush()}
            label={t("finalSpec.accountExtra.webPushTitle")}
          />
        </div>
      </Card>

      <SectionTitle>{t("finalSpec.accountExtra.mySpendTitle")}</SectionTitle>
      <Card className="space-y-4 p-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col justify-between gap-1.5 rounded-md border border-line bg-canvas p-3">
            <div className="flex items-center justify-between gap-1">
              <p className="text-[11px] font-bold uppercase leading-snug text-muted">
                {t("finalSpec.accountExtra.thisMonth", { month: mySpend.data?.month ?? new Date().toISOString().slice(0, 7) })}
              </p>
            </div>
            <div>
              <p className="num text-xl font-extrabold text-ink">
                {formatMoney(mySpend.data?.spentThisMonthByCurrency[me.currency] ?? 0, me.currency, i18n.language)}
              </p>
              <p className="text-[11px] font-medium text-muted">
                {t("finalSpec.accountExtra.txCount", { count: mySpend.data?.transactionCountThisMonth ?? 0 })}
              </p>
            </div>
          </div>
          <div className="flex flex-col justify-between gap-1.5 rounded-md border border-line bg-canvas p-3">
            <p className="text-[11px] font-bold uppercase leading-snug text-muted">{t("finalSpec.accountExtra.allTime")}</p>
            <div>
              <p className="num text-xl font-extrabold text-ink">
                {formatMoney(mySpend.data?.totalSpentAllTimeByCurrency[me.currency] ?? 0, me.currency, i18n.language)}
              </p>
              {(() => {
                const cur = mySpend.data?.spentThisMonthByCurrency[me.currency] ?? 0;
                const prev = mySpend.data?.spentPreviousMonthByCurrency?.[me.currency] ?? 0;
                if (prev <= 0) return null;
                const delta = Math.round(((cur - prev) / prev) * 100);
                return (
                  <p className={cn("text-[11px] font-bold", delta > 0 ? "text-owe-600" : delta < 0 ? "text-owed-700" : "text-muted")}>
                    {delta > 0
                      ? t("finalSpec.accountExtra.vsLastMonthUp", { pct: delta })
                      : delta < 0
                        ? t("finalSpec.accountExtra.vsLastMonthDown", { pct: Math.abs(delta) })
                        : t("finalSpec.accountExtra.vsLastMonthFlat")}
                  </p>
                );
              })()}
            </div>
          </div>
        </div>

        {me.monthlyAllowanceMinor && me.monthlyAllowanceMinor > 0 && (() => {
          const spent = mySpend.data?.spentThisMonthByCurrency[me.currency] ?? 0;
          const pct = Math.min(100, Math.round((spent / me.monthlyAllowanceMinor) * 100));
          return (
            <div className="space-y-1">
              <div className="flex justify-between text-xs font-semibold text-muted">
                <span>{t("finalSpec.accountExtra.monthlyAllowance")}</span>
                <span className="num">{pct}% of {formatMoney(me.monthlyAllowanceMinor, me.currency, i18n.language)}</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-canvas">
                <div className={cn("h-full rounded-full", pct >= 100 ? "bg-owe-600" : "bg-saffron-400")} style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })()}

        {/* Category Breakdown */}
        {(mySpend.data?.byCategoryThisMonth?.length ?? 0) > 0 ? (
          <div className="space-y-2 border-t border-line pt-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
              {t("finalSpec.accountExtra.categoriesTitle")}
            </p>
            <div className="space-y-2">
              {mySpend.data!.byCategoryThisMonth.slice(0, 6).map((c) => {
                const isQt = c.category === "chai" || c.category === "auto" || c.category === "snacks" || c.category === "other";
                const label = isQt
                  ? t(`quickTab.categories.${c.category}`)
                  : (CATEGORIES as readonly string[]).includes(c.category)
                    ? t(`categories.${c.category as Category}`)
                    : c.category;
                const IconComp =
                  c.category === "chai"
                    ? CoffeeIcon
                    : (CATEGORIES as readonly string[]).includes(c.category)
                      ? CATEGORY_ICONS[c.category as Category]
                      : ReceiptIcon;
                const capMinor = c.budgetMinor ?? null;
                const capPct = c.budgetPct ?? null;
                const isOver = Boolean(c.overBudget);
                const barWidth = capPct !== null ? Math.min(100, Math.max(4, capPct)) : Math.max(4, c.pct);
                return (
                  <div key={c.category} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-ink">
                        <IconComp size={14} weight="duotone" className="shrink-0 text-saffron-700" />
                        <span className="truncate">{label}</span>
                        <span className="text-[11px] text-muted">({c.pct}%)</span>
                        {isOver && (
                          <span className="rounded bg-owe-50 px-1.5 py-0.5 text-[10px] font-extrabold text-owe-600">
                            {t("finalSpec.accountExtra.overBudgetBadge")}
                          </span>
                        )}
                      </span>
                      <span className="num shrink-0 font-bold text-ink">
                        {capMinor
                          ? t("finalSpec.accountExtra.budgetUsedOf", {
                              spent: formatMoney(c.amountMinor, me.currency, i18n.language),
                              cap: formatMoney(capMinor, me.currency, i18n.language),
                              pct: capPct ?? 0,
                            })
                          : formatMoney(c.amountMinor, me.currency, i18n.language)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas">
                      <div
                        className={cn(
                          "h-full rounded-full",
                          isOver ? "bg-owe-600" : capPct !== null && capPct >= 75 ? "bg-amber-500" : "bg-saffron-400",
                        )}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="border-t border-line pt-3 text-xs text-muted">{t("finalSpec.accountExtra.noCategorySpend")}</p>
        )}

        {/* 4-Month Trend */}
        {(mySpend.data?.recentMonths?.some((m) => m.amountMinor > 0)) && (() => {
          const pts = mySpend.data!.recentMonths;
          const maxMinor = Math.max(1, ...pts.map((p) => p.amountMinor));
          return (
            <div className="space-y-2 border-t border-line pt-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                {t("finalSpec.accountExtra.trendTitle")}
              </p>
              <div className="grid grid-cols-4 items-end gap-2 pt-1">
                {pts.map((pt, idx) => {
                  const barH = Math.max(6, Math.round((pt.amountMinor / maxMinor) * 44));
                  const isCurrent = idx === pts.length - 1;
                  return (
                    <div key={pt.month} className="flex flex-col items-center gap-1">
                      <span className="num truncate text-[10px] font-bold text-muted">
                        {pt.amountMinor > 0 ? formatMoney(pt.amountMinor, me.currency, i18n.language) : "—"}
                      </span>
                      <div className="flex h-12 w-full items-end justify-center rounded-md bg-canvas px-2 pb-1">
                        <div
                          className={cn("w-full rounded-sm", isCurrent ? "bg-saffron-400" : "bg-ink/25")}
                          style={{ height: `${pt.amountMinor > 0 ? barH : 4}px` }}
                        />
                      </div>
                      <span className="text-[10px] font-bold text-muted">{pt.month.slice(5)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* Top Friends Shared Spend */}
        {(mySpend.data?.topFriendsThisMonth?.length ?? 0) > 0 && (
          <div className="space-y-2 border-t border-line pt-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
              {t("finalSpec.accountExtra.topFriendsTitle")}
            </p>
            <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
              {mySpend.data!.topFriendsThisMonth.map((fr) => (
                <Link
                  key={fr.friendKey}
                  to={`/friends/${encodeURIComponent(fr.friendKey)}`}
                  className="inline-flex shrink-0 items-center gap-2 rounded-full border border-line bg-canvas px-3 py-1.5 text-xs transition hover:border-ink/40"
                >
                  <Avatar id={fr.friendKey} name={fr.name} size="xs" />
                  <span className="font-semibold text-ink">{fr.name}</span>
                  <span className="num font-bold text-muted">{formatMoney(fr.amountMinor, me.currency, i18n.language)}</span>
                </Link>
              ))}
            </div>
          </div>
        )}

        <Field label={t("finalSpec.accountExtra.monthlyAllowance")} htmlFor="allowance">
          <div className="flex gap-2">
            <input
              id="allowance"
              inputMode={minorDigits(me.currency) > 0 ? "decimal" : "numeric"}
              value={allowanceDraft}
              onChange={(e) => setAllowanceDraft(e.target.value.replace(/[^\d.,]/g, ""))}
              placeholder={`${me.currency} monthly budget`}
              className={inputClass}
            />
            <button
              type="button"
              onClick={() => {
                const parsed = allowanceDraft.trim() ? parseAmount(allowanceDraft, me.currency) : null;
                update.mutate({ monthlyAllowanceMinor: parsed });
              }}
              className="shrink-0 rounded-md bg-ink px-3.5 text-xs font-bold text-canvas"
            >
              {t("finalSpec.accountExtra.saveAllowance")}
            </button>
          </div>
          <p className="mt-1 text-[11px] text-muted">{t("finalSpec.accountExtra.allowanceHint")}</p>
        </Field>

        <div className="border-t border-line pt-3">
          <button
            type="button"
            onClick={() => setShowCatCaps((v) => !v)}
            className="flex w-full items-center justify-between text-left text-xs font-bold text-ink"
          >
            <span>{t("finalSpec.accountExtra.categoryBudgetsTitle")}</span>
            <CaretRightIcon size={14} className={cn("text-muted transition-transform", showCatCaps && "rotate-90")} />
          </button>
          <p className="mt-0.5 text-[11px] text-muted">{t("finalSpec.accountExtra.categoryBudgetsHint")}</p>
          {showCatCaps && (
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                {BUDGET_CATEGORIES.map((cat) => {
                  const catLabel = cat === "chai" ? t("quickTab.categories.chai") : t(`categories.${cat}`);
                  return (
                    <label key={cat} className="space-y-1">
                      <span className="block text-[11px] font-semibold text-muted">{catLabel}</span>
                      <input
                        inputMode={minorDigits(me.currency) > 0 ? "decimal" : "numeric"}
                        value={catBudgetDrafts[cat] ?? ""}
                        onChange={(e) =>
                          setCatBudgetDrafts((prev) => ({
                            ...prev,
                            [cat]: e.target.value.replace(/[^\d.,]/g, ""),
                          }))
                        }
                        placeholder={`${me.currency} ${t("finalSpec.accountExtra.categoryBudgetPlaceholder")}`}
                        className={cn(inputClass, "py-1.5 text-xs")}
                      />
                    </label>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={update.isPending}
                onClick={() => {
                  const next: Record<string, number> = {};
                  for (const cat of BUDGET_CATEGORIES) {
                    const raw = catBudgetDrafts[cat]?.trim();
                    if (!raw) continue;
                    const minor = parseAmount(raw, me.currency);
                    if (minor && minor > 0) next[cat] = minor;
                  }
                  update.mutate(
                    { categoryBudgets: next },
                    {
                      onSuccess: () => showSnackbar({ message: t("finalSpec.accountExtra.savedCategoryBudgets") }),
                    },
                  );
                }}
                className="w-full rounded-md bg-ink py-2 text-xs font-bold text-canvas hover:opacity-90"
              >
                {t("finalSpec.accountExtra.saveAllowance")}
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={async () => {
            try {
              const blob = await downloadMySpendCsv();
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "hisab-spend.csv";
              a.click();
              URL.revokeObjectURL(url);
            } catch {
              showSnackbar({ message: t("common.error") });
            }
          }}
          className="flex w-full items-center justify-center gap-2 rounded-md border border-line bg-canvas px-3 py-2.5 text-xs font-bold text-ink transition hover:border-ink/40"
        >
          <DownloadSimpleIcon size={15} weight="bold" />
          {t("finalSpec.accountExtra.downloadCsv")}
        </button>
      </Card>

      <SectionTitle>{t("finalSpec.accountExtra.securityTitle")}</SectionTitle>
      <Card className="divide-y divide-line overflow-hidden">
        <button
          type="button"
          onClick={() => {
            setCurPw("");
            setNewPw("");
            setShowPw(false);
            changePassword.reset();
            setPwOpen(true);
          }}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-canvas/60"
        >
          <span className="flex min-w-0 flex-1 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
              <LockKeyIcon size={18} weight="duotone" />
            </span>
            <span className="min-w-0">
              <span className="block font-bold text-ink">
                {me.hasPassword ? t("finalSpec.accountExtra.changePasswordTitle") : t("finalSpec.accountExtra.setPasswordTitle")}
              </span>
              <span className="block text-xs text-muted">{t("finalSpec.accountExtra.changePasswordDesc")}</span>
            </span>
          </span>
          <CaretRightIcon size={16} className="shrink-0 text-muted" />
        </button>
        <div className="flex items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-owed-700">
              <ShieldCheckIcon size={18} weight="duotone" />
            </span>
            <div className="min-w-0">
              <p className="font-bold text-ink">{t("finalSpec.accountExtra.sessionsTitle")}</p>
              <p className="text-xs text-muted">
                {(authSessions.data?.count ?? 1) <= 1
                  ? t("finalSpec.accountExtra.sessionsOne")
                  : t("finalSpec.accountExtra.sessionsMulti", { count: authSessions.data?.count ?? 1 })}
              </p>
            </div>
          </div>
          {(authSessions.data?.count ?? 1) > 1 && (
            <button
              type="button"
              disabled={revokeOtherSessions.isPending}
              onClick={() =>
                revokeOtherSessions.mutate(undefined, {
                  onSuccess: (res) => showSnackbar({ message: t("finalSpec.accountExtra.revokedDone", { count: res.revokedCount }) }),
                })
              }
              className="shrink-0 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-ink transition hover:border-ink/40"
            >
              {t("finalSpec.accountExtra.revokeOthersBtn")}
            </button>
          )}
        </div>
      </Card>

      <SectionTitle>{t("finalSpec.accountExtra.dataAndHelpTitle")}</SectionTitle>
      <Card className="divide-y divide-line overflow-hidden">
        <button
          type="button"
          onClick={() => setSmsBatchOpen(true)}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-canvas/60"
        >
          <span className="flex min-w-0 flex-1 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-saffron-400">
              <ReceiptIcon size={18} weight="duotone" />
            </span>
            <span className="min-w-0">
              <span className="block font-bold text-ink">{t("finalSpec.accountExtra.smsBatchActionLabel")}</span>
              <span className="block text-xs text-muted">{t("finalSpec.accountExtra.smsBatchActionDesc")}</span>
            </span>
          </span>
          <CaretRightIcon size={16} className="shrink-0 text-muted" />
        </button>

        <button
          type="button"
          onClick={() => setImportOpen(true)}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-canvas/60"
        >
          <span className="flex min-w-0 flex-1 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
              <UploadSimpleIcon size={18} weight="duotone" />
            </span>
            <span className="min-w-0">
              <span className="block font-bold text-ink">{t("finalSpec.accountExtra.importTitle")}</span>
              <span className="block text-xs text-muted">{t("finalSpec.accountExtra.importDesc")}</span>
            </span>
          </span>
          <CaretRightIcon size={16} className="shrink-0 text-muted" />
        </button>

        <button
          type="button"
          onClick={() => {
            setExportErr(null);
            setExportOpen(true);
          }}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-canvas/60"
        >
          <span className="flex min-w-0 flex-1 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
              <DownloadSimpleIcon size={18} weight="duotone" />
            </span>
            <span className="min-w-0">
              <span className="block font-bold text-ink">{t("finalSpec.accountExtra.exportDataTitle")}</span>
              <span className="block text-xs text-muted">{t("finalSpec.accountExtra.exportDataDesc")}</span>
            </span>
          </span>
          <CaretRightIcon size={16} className="shrink-0 text-muted" />
        </button>
        <button
          type="button"
          onClick={() => {
            clearLocalOnboardingForReplay(me.id);
            navigate("/?tour=1");
          }}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-canvas/60"
        >
          <span className="flex min-w-0 flex-1 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-saffron-400">
              <SparkleIcon size={18} weight="duotone" />
            </span>
            <span className="min-w-0">
              <span className="block font-bold text-ink">{t("finalSpec.accountExtra.replayTourTitle")}</span>
              <span className="block text-xs text-muted">{t("finalSpec.accountExtra.replayTourDesc")}</span>
            </span>
          </span>
          <CaretRightIcon size={16} className="shrink-0 text-muted" />
        </button>
      </Card>

      <button
        type="button"
        disabled={signOut.isPending}
        onClick={() => signOut.mutate()}
        className="mt-7 flex w-full items-center justify-center gap-2 rounded-md border border-line bg-surface py-3.5 font-bold text-owe-600 hover:bg-owe-50"
      >
        <SignOutIcon size={20} weight="bold" />
        {t("account.signOut")}
      </button>

      <button
        type="button"
        disabled={deleteMe.isPending}
        onClick={() => setDeleteConfirmOpen(true)}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-md border border-owe-300/40 bg-canvas py-3 text-xs font-bold text-owe-600 hover:bg-owe-50"
      >
        <TrashIcon size={16} weight="bold" />
        {t("finalSpec.accountExtra.deleteAccountBtn")}
      </button>

      <ConfirmSheet
        open={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        title={t("finalSpec.accountExtra.deleteAccountConfirm")}
        onConfirm={() => deleteMe.mutate()}
      />

      <Sheet open={pwOpen} onClose={() => setPwOpen(false)} label={t("finalSpec.accountExtra.changePasswordTitle")}>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (newPw.length < 8) return;
            changePassword.mutate(
              {
                ...(me.hasPassword ? { currentPassword: curPw } : {}),
                newPassword: newPw,
                signOutOthers,
              },
              {
                onSuccess: () => {
                  setPwOpen(false);
                  showSnackbar({ message: t("finalSpec.accountExtra.passwordUpdated") });
                },
              },
            );
          }}
          className="space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold text-ink">
              {me.hasPassword ? t("finalSpec.accountExtra.changePasswordTitle") : t("finalSpec.accountExtra.setPasswordTitle")}
            </h2>
            <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setPwOpen(false)}>
              <XIcon size={18} weight="bold" />
            </IconButton>
          </div>
          {me.hasPassword && (
            <Field label={t("finalSpec.accountExtra.currentPasswordLabel")} htmlFor="cur-pw">
              <input
                id="cur-pw"
                type={showPw ? "text" : "password"}
                required
                autoComplete="current-password"
                value={curPw}
                onChange={(e) => setCurPw(e.target.value)}
                className={inputClass}
              />
            </Field>
          )}
          <Field label={t("finalSpec.accountExtra.newPasswordLabel")} htmlFor="new-pw">
            <div className="relative">
              <input
                id="new-pw"
                type={showPw ? "text" : "password"}
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder={t("login.passwordPlaceholder")}
                className={cn(inputClass, "pr-11")}
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                aria-label={showPw ? t("login.hidePassword") : t("login.showPassword")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted hover:text-ink"
              >
                {showPw ? <EyeSlashIcon size={18} weight="bold" /> : <EyeIcon size={18} weight="bold" />}
              </button>
            </div>
          </Field>
          <label className="flex items-center gap-2.5 text-xs font-medium text-muted">
            <input
              type="checkbox"
              checked={signOutOthers}
              onChange={(e) => setSignOutOthers(e.target.checked)}
              className="size-4 rounded border-line"
            />
            {t("finalSpec.accountExtra.signOutOthersCheckbox")}
          </label>
          <ErrorNote error={changePassword.error} />
          <PrimaryButton type="submit" disabled={changePassword.isPending || newPw.length < 8 || (me.hasPassword && !curPw)}>
            <CheckIcon size={16} weight="bold" />
            {t("common.save")}
          </PrimaryButton>
        </form>
      </Sheet>

      <Sheet open={exportOpen} onClose={() => setExportOpen(false)} label={t("finalSpec.accountExtra.exportDataTitle")}>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-extrabold text-ink">{t("finalSpec.accountExtra.exportDataTitle")}</h2>
              <p className="text-xs text-muted">{t("finalSpec.accountExtra.exportModalSub")}</p>
            </div>
            <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setExportOpen(false)}>
              <XIcon size={18} weight="bold" />
            </IconButton>
          </div>
          <p className="rounded-md border border-line bg-canvas p-3 text-xs leading-relaxed text-muted">
            {t("finalSpec.accountExtra.exportModalPrivacy")}
          </p>
          <ErrorNote error={exportErr} />
          <div className="space-y-2.5">
            <Button
              variant="primary"
              className="w-full justify-between px-4 py-3 text-left"
              disabled={exportBusy !== null}
              onClick={async () => {
                setExportErr(null);
                setExportBusy("csv");
                try {
                  const blob = await downloadAccountExport("csv");
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "hisab-my-data.csv";
                  a.click();
                  URL.revokeObjectURL(url);
                  setExportOpen(false);
                  showSnackbar({ message: t("finalSpec.accountExtra.exportSuccess") });
                } catch (err) {
                  setExportErr(err instanceof Error ? err : new Error(t("errors.generic")));
                } finally {
                  setExportBusy(null);
                }
              }}
            >
              <span>
                <span className="block text-sm font-bold">{t("finalSpec.accountExtra.exportCsvBtn")}</span>
                <span className="block text-[11px] font-medium opacity-80">{t("finalSpec.accountExtra.exportCsvHint")}</span>
              </span>
              <DownloadSimpleIcon size={18} weight="bold" className="shrink-0" />
            </Button>
            <Button
              variant="secondary"
              className="w-full justify-between px-4 py-3 text-left"
              disabled={exportBusy !== null}
              onClick={async () => {
                setExportErr(null);
                setExportBusy("json");
                try {
                  const blob = await downloadAccountExport("json");
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "hisab-my-data.json";
                  a.click();
                  URL.revokeObjectURL(url);
                  setExportOpen(false);
                  showSnackbar({ message: t("finalSpec.accountExtra.exportSuccess") });
                } catch (err) {
                  setExportErr(err instanceof Error ? err : new Error(t("errors.generic")));
                } finally {
                  setExportBusy(null);
                }
              }}
            >
              <span>
                <span className="block text-sm font-bold text-ink">{t("finalSpec.accountExtra.exportJsonBtn")}</span>
                <span className="block text-[11px] font-medium text-muted">{t("finalSpec.accountExtra.exportJsonHint")}</span>
              </span>
              <DownloadSimpleIcon size={18} weight="duotone" className="shrink-0 text-muted" />
            </Button>
          </div>
        </div>
      </Sheet>

      <Sheet open={importOpen} onClose={() => setImportOpen(false)} label={t("finalSpec.accountExtra.importTitle")}>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!csvText.trim()) return;
            importSplitwise.mutate(
              { name: csvName.trim() || undefined, currency: me.currency, csv: csvText },
              {
                onSuccess: (res) => {
                  setImportOpen(false);
                  navigate(`/trips/${res.tripId}`);
                },
              },
            );
          }}
          className="space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("finalSpec.accountExtra.importTitle")}</h2>
            <button type="button" onClick={() => setImportOpen(false)} className="text-muted hover:text-ink">
              <XIcon size={18} weight="bold" />
            </button>
          </div>
          <input
            value={csvName}
            onChange={(e) => setCsvName(e.target.value)}
            placeholder="Group name (optional)"
            className={inputClass}
          />
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={async (e: ChangeEvent<HTMLInputElement>) => {
              const f = e.target.files?.[0];
              if (f) setCsvText(await f.text());
            }}
            className="block w-full text-xs text-muted"
          />
          <textarea
            rows={6}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={"Date,Description,Category,Cost,Currency,You,Friend\n2026-05-01,Dinner,Dining,1200,INR,600,-600"}
            className={cn(inputClass, "font-mono text-xs")}
          />
          <ErrorNote error={importSplitwise.error} />
          <PrimaryButton type="submit" disabled={!csvText.trim() || importSplitwise.isPending}>
            {t("finalSpec.accountExtra.importBtn")}
          </PrimaryButton>
        </form>
      </Sheet>

      <Sheet open={linksOpen} onClose={() => setLinksOpen(false)} label={t("publicLinksManage.title")}>
        {(() => {
          const allLinks = publicLinks.data ?? [];
          const now = Date.now();
          const activeLinks = allLinks.filter((lnk) => !lnk.revokedAt && lnk.expiresAt >= now);
          const inactiveLinks = allLinks.filter((lnk) => Boolean(lnk.revokedAt) || lnk.expiresAt < now);
          const filtered =
            linkFilter === "active" ? activeLinks : linkFilter === "inactive" ? inactiveLinks : allLinks;

          const seenTargets = new Set<string>();
          let cleanupCandidateCount = 0;
          for (const lnk of allLinks) {
            if (lnk.revokedAt) continue;
            if (lnk.expiresAt < now) {
              cleanupCandidateCount += 1;
              continue;
            }
            const targetKey = `${lnk.kind}:${lnk.targetType}:${lnk.targetId}`;
            if (seenTargets.has(targetKey)) {
              cleanupCandidateCount += 1;
            } else {
              seenTargets.add(targetKey);
            }
          }

          const dateFmt = new Intl.DateTimeFormat(i18n.language === "hi" ? "hi-IN" : "en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
          });

          return (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between border-b border-line pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex size-9 items-center justify-center rounded-[12px] border border-line bg-surface">
                    <LinkSimpleIcon size={18} weight="bold" className="text-saffron-400" />
                  </span>
                  <h2 className="text-lg font-extrabold text-ink">{t("publicLinksManage.manage")}</h2>
                </div>
                <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setLinksOpen(false)}>
                  <XIcon size={20} weight="regular" />
                </IconButton>
              </div>

              <SegmentedControl
                label={t("publicLinksManage.manage")}
                value={linkFilter}
                onChange={setLinkFilter}
                options={[
                  { value: "active", label: t("publicLinksManage.filterActive"), count: activeLinks.length },
                  { value: "all", label: t("publicLinksManage.filterAll"), count: allLinks.length },
                  { value: "inactive", label: t("publicLinksManage.filterInactive"), count: inactiveLinks.length },
                ]}
              />

              {cleanupCandidateCount > 0 && (
                <Button
                  variant="secondary"
                  className="w-full"
                  disabled={cleanupLinks.isPending}
                  onClick={() =>
                    cleanupLinks.mutate(undefined, {
                      onSuccess: (res) => {
                        showSnackbar({
                          message:
                            res.revokedCount > 0
                              ? t("publicLinksManage.cleanupDone", { count: res.revokedCount })
                              : t("publicLinksManage.cleanupNone"),
                        });
                      },
                    })
                  }
                >
                  {t("publicLinksManage.cleanupCount", { count: cleanupCandidateCount })}
                </Button>
              )}

              <div className="max-h-[54dvh] space-y-2.5 overflow-y-auto overscroll-contain pr-0.5">
                {publicLinks.isError ? (
                  <div className="p-2">
                    <ErrorNote error={publicLinks.error} />
                  </div>
                ) : filtered.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted">{t("publicLinksManage.empty")}</p>
                ) : (
                  filtered.map((lnk) => {
                    const isRevoked = Boolean(lnk.revokedAt);
                    const isExpired = lnk.expiresAt < now;
                    const isActive = !isRevoked && !isExpired;
                    const statusText = isRevoked
                      ? t("publicLinksManage.revoked")
                      : isExpired
                        ? t("publicLinksManage.expired")
                        : t("publicLinksManage.active");
                    const kindLabel = t(`publicLinksManage.kinds.${lnk.kind}`, { defaultValue: lnk.kind });

                    return (
                      <div
                        key={lnk.tokenId}
                        className="flex items-center gap-3 rounded-[18px] border border-line bg-surface p-3.5 shadow-card"
                      >
                        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-line bg-canvas text-muted">
                          <LinkSimpleIcon size={18} weight="regular" />
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-bold text-ink">{lnk.label}</p>
                            <MetaChip tone="neutral" className="h-6 px-2 text-[11px]">
                              {kindLabel}
                            </MetaChip>
                          </div>
                          <p className="text-xs text-muted">
                            <span
                              className={cn(
                                "font-semibold",
                                isActive ? "text-owed-700" : isExpired && !isRevoked ? "text-saffron-700" : "text-muted",
                              )}
                            >
                              {statusText}
                            </span>{" "}
                            · {dateFmt.format(new Date(lnk.expiresAt))}
                          </p>
                        </div>
                        {isActive && (
                          <div className="flex shrink-0 items-center gap-1.5">
                            {lnk.shareUrl && (
                              <IconButton
                                ariaLabel={t("publicLinksManage.copyLink")}
                                variant="secondary"
                                className="size-10 min-h-10 min-w-10 rounded-[12px]"
                                onClick={async () => {
                                  const full = `${window.location.origin}${lnk.shareUrl}`;
                                  await navigator.clipboard?.writeText(full).catch(() => {});
                                  setCopiedTokenId(lnk.tokenId);
                                  showSnackbar({ message: t("publicLinksManage.linkCopied") });
                                  setTimeout(() => setCopiedTokenId((prev) => (prev === lnk.tokenId ? null : prev)), 1800);
                                }}
                              >
                                {copiedTokenId === lnk.tokenId ? (
                                  <CheckIcon size={17} weight="bold" className="text-owed-700" />
                                ) : (
                                  <CopyIcon size={17} weight="regular" />
                                )}
                              </IconButton>
                            )}
                            <button
                              type="button"
                              disabled={revokeLink.isPending}
                              onClick={() =>
                                revokeLink.mutate(lnk.tokenId, {
                                  onSuccess: () => showSnackbar({ message: t("publicLinksManage.revokedToast") }),
                                })
                              }
                              className="min-h-10 shrink-0 rounded-[12px] border border-owe-300/40 bg-owe-50 px-3 text-xs font-bold text-owe-600 transition hover:opacity-90 disabled:opacity-45"
                            >
                              {t("publicLinksManage.revoke")}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })()}
      </Sheet>

      <BatchSmsImportSheet open={smsBatchOpen} onClose={() => setSmsBatchOpen(false)} />

      <AvatarPicker
        open={avatarPickerOpen}
        currentAvatar={me.avatar}
        userName={me.name}
        onClose={() => setAvatarPickerOpen(false)}
        onSave={(avatar) => update.mutate({ avatar }, { onSuccess: () => setAvatarPickerOpen(false) })}
        isPending={update.isPending}
      />
    </Screen>
  );
}

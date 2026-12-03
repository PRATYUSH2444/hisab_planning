import {
  useConfig,
  useDeleteMe,
  useImportSplitwise,
  useMySpend,
  usePublicLinks,
  useRevokePublicLink,
  useSignOut,
  useUpdateMe,
  useUser,
} from "@hisab/api-client";
import { amountToText, formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  BellIcon,
  CaretRightIcon,
  CheckIcon,
  DownloadSimpleIcon,
  LinkSimpleIcon,
  PencilSimpleIcon,
  PulseIcon,
  SignOutIcon,
  TrashIcon,
  UploadSimpleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Avatar } from "../components/Avatar";
import { AvatarPicker } from "../components/AvatarPicker";
import { Field, Segmented, Switch, inputClass } from "../components/controls";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { ConfirmSheet, ErrorNote, Sheet } from "../components/feedback";
import { Card, PrimaryButton, Screen, SectionTitle } from "../components/Screen";
import { cn } from "../lib/format";
import { useTheme } from "../lib/theme";

const NOTIFICATIONS = [
  { key: "group", field: "notifyGroup" },
  { key: "expense", field: "notifyExpense" },
  { key: "payment", field: "notifyPayment" },
] as const;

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
  const mySpend = useMySpend();
  const importSplitwise = useImportSplitwise();
  const [isEditingName, setIsEditingName] = useState(false);
  const [name, setName] = useState(me.name);
  const [upiId, setUpiId] = useState(me.upiId ?? "");
  const [savedUpi, setSavedUpi] = useState(false);
  const [allowanceDraft, setAllowanceDraft] = useState(
    me.monthlyAllowanceMinor ? amountToText(me.monthlyAllowanceMinor, me.currency) : "",
  );
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [csvName, setCsvName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [showAllLinks, setShowAllLinks] = useState(false);
  const [exportErr, setExportErr] = useState<Error | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushActive, setPushActive] = useState(false);
  const [pushNote, setPushNote] = useState<string | null>(null);

  useEffect(() => {
    setName(me.name);
    setUpiId(me.upiId ?? "");
    setAllowanceDraft(me.monthlyAllowanceMinor ? amountToText(me.monthlyAllowanceMinor, me.currency) : "");
  }, [me.name, me.upiId, me.monthlyAllowanceMinor, me.currency]);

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
        <ErrorNote error={update.error ?? signOut.error ?? deleteMe.error ?? revokeLink.error ?? exportErr} />
      </div>

      <Card className="mt-4 overflow-hidden">
        <Link to="/activity" className="flex items-center justify-between px-4 py-3.5 transition hover:bg-canvas/60">
          <span className="flex items-center gap-3">
            <span className="inline-flex size-9 items-center justify-center rounded-md border border-line bg-canvas text-ink">
              <PulseIcon size={18} weight="duotone" />
            </span>
            <span>
              <span className="block font-bold text-ink">{t("activity.title")}</span>
              <span className="block text-xs text-muted">{t("account.activitySubtitle")}</span>
            </span>
          </span>
          <CaretRightIcon size={16} className="text-muted" />
        </Link>
      </Card>

      <SectionTitle>{t("account.upiId")}</SectionTitle>
      <Card className="p-4">
        <Field label={t("account.upiId")} htmlFor="upi">
          <div className="flex gap-2">
            <input id="upi" value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder={t("account.upiPlaceholder")} className={inputClass} />
            <button
              type="button"
              onClick={() =>
                update.mutate(
                  { upiId: upiId.trim() || null },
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
      <Card className="divide-y divide-line">
        {NOTIFICATIONS.map(({ key, field }) => (
          <div key={key} className="flex items-center justify-between gap-4 px-4 py-3.5">
            <span className="font-medium">{t(`account.notif.${key}`)}</span>
            <Switch checked={me[field]} onChange={(v) => update.mutate({ [field]: v })} label={t(`account.notif.${key}`)} />
          </div>
        ))}
        <div className="flex items-center justify-between gap-3 px-4 py-3.5">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 font-medium text-ink">
              <BellIcon size={16} weight="duotone" className="text-saffron-700" />
              {t("finalSpec.accountExtra.webPushTitle")}
            </p>
            <p className="text-xs text-muted">{pushNote || t("finalSpec.accountExtra.webPushDesc")}</p>
          </div>
          <button
            type="button"
            disabled={pushBusy}
            onClick={() => void toggleWebPush()}
            className={cn(
              "shrink-0 rounded-md px-3 py-1.5 text-xs font-bold transition",
              pushActive ? "border border-line bg-canvas text-ink" : "bg-ink text-canvas",
            )}
          >
            {pushActive ? t("finalSpec.accountExtra.webPushDisable") : t("finalSpec.accountExtra.webPushEnable")}
          </button>
        </div>
      </Card>

      <SectionTitle>{t("publicLinksManage.title")}</SectionTitle>
      <Card className="divide-y divide-line overflow-hidden">
        {publicLinks.isError ? (
          <div className="p-3"><ErrorNote error={publicLinks.error} /></div>
        ) : (publicLinks.data ?? []).length === 0 ? (
          <p className="px-4 py-4 text-xs text-muted">{t("publicLinksManage.empty")}</p>
        ) : (
          <>
            {(showAllLinks ? publicLinks.data ?? [] : (publicLinks.data ?? []).slice(0, 10)).map((lnk) => {
              const isRevoked = Boolean(lnk.revokedAt);
              const isExpired = lnk.expiresAt < Date.now();
              const statusText = isRevoked
                ? t("publicLinksManage.revoked")
                : isExpired
                  ? t("publicLinksManage.expired")
                  : t("publicLinksManage.active");
              return (
                <div key={lnk.tokenId} className="flex items-center gap-3 px-4 py-3">
                  <LinkSimpleIcon size={17} className="shrink-0 text-muted" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-ink">
                      {lnk.label} · {lnk.kind.toUpperCase()}
                    </p>
                    <p className="text-xs text-muted">
                      {statusText} · {new Date(lnk.expiresAt).toLocaleDateString()}
                    </p>
                  </div>
                  {!isRevoked && !isExpired && (
                    <button
                      type="button"
                      disabled={revokeLink.isPending}
                      onClick={() => revokeLink.mutate(lnk.tokenId)}
                      className="rounded-md border border-line bg-canvas px-2.5 py-1 text-xs font-bold text-owe-600 hover:bg-owe-50"
                    >
                      {t("publicLinksManage.revoke")}
                    </button>
                  )}
                </div>
              );
            })}
            {(publicLinks.data ?? []).length > 10 && !showAllLinks && (
              <button
                type="button"
                onClick={() => setShowAllLinks(true)}
                className="w-full py-2.5 text-center text-xs font-bold text-ink hover:bg-canvas"
              >
                Show all ({publicLinks.data!.length})
              </button>
            )}
          </>
        )}
      </Card>

      <SectionTitle>{t("finalSpec.accountExtra.mySpendTitle")}</SectionTitle>
      <Card className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-md border border-line bg-canvas p-3">
            <p className="text-[11px] font-bold uppercase text-muted">
              {t("finalSpec.accountExtra.thisMonth", { month: mySpend.data?.month ?? new Date().toISOString().slice(0, 7) })}
            </p>
            <p className="num mt-0.5 text-xl font-extrabold text-ink">
              {formatMoney(mySpend.data?.spentThisMonthByCurrency[me.currency] ?? 0, me.currency, i18n.language)}
            </p>
          </div>
          <div className="rounded-md border border-line bg-canvas p-3">
            <p className="text-[11px] font-bold uppercase text-muted">{t("finalSpec.accountExtra.allTime")}</p>
            <p className="num mt-0.5 text-xl font-extrabold text-ink">
              {formatMoney(mySpend.data?.totalSpentAllTimeByCurrency[me.currency] ?? 0, me.currency, i18n.language)}
            </p>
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
                <div className="h-full rounded-full bg-saffron-400" style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })()}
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
      </Card>

      <SectionTitle>{t("finalSpec.accountExtra.importTitle")}</SectionTitle>
      <Card className="divide-y divide-line overflow-hidden">
        <button
          type="button"
          onClick={() => setImportOpen(true)}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left transition hover:bg-canvas/60"
        >
          <span className="flex items-center gap-3">
            <span className="inline-flex size-9 items-center justify-center rounded-md border border-line bg-canvas text-ink">
              <UploadSimpleIcon size={18} weight="duotone" />
            </span>
            <span>
              <span className="block font-bold text-ink">{t("finalSpec.accountExtra.importTitle")}</span>
              <span className="block text-xs text-muted">{t("finalSpec.accountExtra.importDesc")}</span>
            </span>
          </span>
          <CaretRightIcon size={16} className="text-muted" />
        </button>

        <button
          type="button"
          onClick={async () => {
            setExportErr(null);
            try {
              const base = (import.meta.env.VITE_API_URL ?? "/api").replace(/\/$/, "");
              const tok = localStorage.getItem("hisab_auth_token");
              const res = await fetch(`${base}/ledger/export`, {
                credentials: "include",
                headers: tok ? { Authorization: `Bearer ${tok}` } : {},
              });
              if (!res.ok) throw new Error(t("errors.generic"));
              const blob = await res.blob();
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = "hisab-export.json";
              a.click();
              URL.revokeObjectURL(a.href);
            } catch (err) {
              setExportErr(err instanceof Error ? err : new Error(t("errors.generic")));
            }
          }}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left transition hover:bg-canvas/60"
        >
          <span className="flex items-center gap-3">
            <span className="inline-flex size-9 items-center justify-center rounded-md border border-line bg-canvas text-ink">
              <DownloadSimpleIcon size={18} weight="duotone" />
            </span>
            <span>
              <span className="block font-bold text-ink">{t("finalSpec.accountExtra.exportDataTitle")}</span>
              <span className="block text-xs text-muted">{t("finalSpec.accountExtra.exportDataDesc")}</span>
            </span>
          </span>
          <CaretRightIcon size={16} className="text-muted" />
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

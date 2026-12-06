import {
  flushOfflineMutations,
  flushOfflineQuickTabs,
  getQueuedMutations,
  getQueuedQuickTabs,
  subscribeOfflineMutations,
  subscribeOfflineQuickTabs,
  useTodayFeed,
} from "@hisab/api-client";
import {
  ArrowLeftIcon,
  ArrowsClockwiseIcon,
  BellIcon,
  HouseIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  UserCircleIcon,
  UsersIcon,
  UsersThreeIcon,
  WarningCircleIcon,
  type Icon,
} from "@phosphor-icons/react";
import { useEffect, useState, type HTMLAttributes, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, useNavigate } from "react-router";
import { cn } from "../lib/format";
import { showSnackbar } from "./feedback";
import { GlobalSearchSheet, NotificationsSheet, OfflineSyncQueueSheet } from "./FinalSpecModals";
import { LanguageToggle } from "./LanguageToggle";
import { LogoMark } from "./Logo";
import { QuickAddSheet } from "./QuickAddSheet";
import { ThemeToggle } from "./ThemeToggle";

const TABS: { to: string; key: "home" | "friends" | "groups" | "account"; icon: Icon }[] = [
  { to: "/", key: "home", icon: HouseIcon },
  { to: "/friends", key: "friends", icon: UsersIcon },
  { to: "/trips", key: "groups", icon: UsersThreeIcon },
  { to: "/account", key: "account", icon: UserCircleIcon },
];

export function Screen({
  children,
  back,
  tabs = false,
  addExpenseFor,
  action,
  detailTitle,
  headerRight,
}: {
  children: ReactNode;
  back?: string;
  tabs?: boolean;
  addExpenseFor?: string | true;
  action?: ReactNode;
  detailTitle?: string;
  headerRight?: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const today = useTodayFeed();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [pendingQuickTabs, setPendingQuickTabs] = useState(() => getQueuedQuickTabs().length);
  const [queuedMutations, setQueuedMutations] = useState(() => getQueuedMutations());
  const [syncingOffline, setSyncingOffline] = useState(false);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    const unsubQt = subscribeOfflineQuickTabs((items) => setPendingQuickTabs(items.length));
    const unsubMut = subscribeOfflineMutations(setQueuedMutations);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      unsubQt();
      unsubMut();
    };
  }, []);

  const pendingOfflineCount = pendingQuickTabs + queuedMutations.length;
  const failedOfflineCount = queuedMutations.filter((m) => m.status === "failed").length;
  const handleSyncOffline = async () => {
    setSyncingOffline(true);
    try {
      const [qt, gen] = await Promise.all([flushOfflineQuickTabs(), flushOfflineMutations()]);
      const synced = qt.synced + gen.synced;
      if (synced > 0) {
        showSnackbar({ message: t("offline.syncedToast", { count: synced }) });
      }
    } finally {
      setSyncingOffline(false);
    }
  };
  const notifCount = (today.data ?? []).filter(
    (item) =>
      item.kind === "friend_request_received" ||
      item.kind === "pay_claim_confirm" ||
      item.kind === "chillar_maaf_confirm" ||
      item.kind === "collection_claim_confirm" ||
      item.kind === "loan_confirm_needed" ||
      item.kind === "loan_delete_confirm_needed" ||
      item.kind === "repayment_confirm_needed" ||
      item.kind === "recurring_due",
  ).length;
  const isDetail = detailTitle !== undefined;

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-line/80 bg-canvas/85 backdrop-blur-md print:hidden">
        <div className="mx-auto flex h-14 max-w-lg items-center gap-2 px-4">
          {back ? (
            <button
              type="button"
              onClick={() => (history.length > 1 ? navigate(-1) : navigate(back))}
              aria-label={t("nav.back")}
              className="-ml-2 inline-flex size-11 shrink-0 items-center justify-center rounded-[14px] text-ink transition hover:bg-surface"
            >
              <ArrowLeftIcon size={isDetail ? 24 : 20} weight={isDetail ? "regular" : "bold"} />
            </button>
          ) : (
            <LogoMark size={30} />
          )}
          {isDetail ? (
            <>
              <h1 className="min-w-0 flex-1 truncate text-[22px] font-bold leading-7 tracking-tight text-ink">
                {detailTitle}
              </h1>
              {headerRight}
            </>
          ) : (
            <>
              <p className="flex-1 text-base font-extrabold tracking-tight text-ink">
                {t("app.name").toLowerCase()}
                <span className="text-saffron-400">.</span>
              </p>
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label={t("finalSpec.chrome.searchTitle")}
                className="inline-flex size-9 items-center justify-center rounded-md border border-line bg-surface text-ink transition hover:border-ink/40"
              >
                <MagnifyingGlassIcon size={17} weight="bold" />
              </button>
              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                aria-label={t("finalSpec.chrome.notificationsTitle")}
                className="relative inline-flex size-9 items-center justify-center rounded-md border border-line bg-surface text-ink transition hover:border-ink/40"
              >
                <BellIcon size={17} weight="bold" />
                {notifCount > 0 && (
                  <span className="absolute -right-1 -top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-saffron-400 px-1 text-[10px] font-extrabold text-zinc-950">
                    {notifCount}
                  </span>
                )}
              </button>
              <ThemeToggle />
              <LanguageToggle />
            </>
          )}
        </div>
      </header>

      <main className={cn("mx-auto max-w-lg px-4 pt-4", tabs && addExpenseFor ? "pb-40" : tabs ? "pb-24" : action ? "pb-28" : "pb-10")}>
        {(!online || pendingOfflineCount > 0) && (
          <div
            className={cn(
              "mb-3 flex items-center justify-between gap-2 rounded-card border px-3 py-2 text-xs font-semibold print:hidden",
              failedOfflineCount > 0
                ? "border-owe-300/60 bg-owe-50/70 text-owe-700"
                : "border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200",
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <WarningCircleIcon size={15} weight="fill" className={cn("shrink-0", failedOfflineCount > 0 ? "text-owe-600" : "text-amber-500")} />
              <span className="truncate">
                {!online
                  ? t("offline.bannerOffline")
                  : failedOfflineCount > 0
                    ? t("offline.bannerFailed", { count: failedOfflineCount })
                    : t("offline.bannerPending", { count: pendingOfflineCount })}
              </span>
            </span>
            {pendingOfflineCount > 0 && (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setQueueOpen(true)}
                  className="rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-bold text-ink transition hover:border-ink/40"
                >
                  {t("offline.viewQueue")}
                </button>
                {online && (
                  <button
                    type="button"
                    disabled={syncingOffline}
                    onClick={handleSyncOffline}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-surface px-2.5 py-1 text-[11px] font-bold text-ink transition hover:border-ink/40 disabled:opacity-50"
                  >
                    <ArrowsClockwiseIcon size={12} weight="bold" className={syncingOffline ? "animate-spin" : ""} />
                    {syncingOffline ? t("offline.syncing") : t("offline.syncNow")}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {children}
      </main>

      {addExpenseFor && (
        <div className={cn("pointer-events-none fixed inset-x-0 z-20 print:hidden", tabs ? "bottom-[calc(5.25rem+env(safe-area-inset-bottom))]" : "bottom-6")}>
          <div className="mx-auto flex max-w-lg justify-end px-4">
            <button
              type="button"
              data-tour="quick-add"
              onClick={() => setQuickAddOpen(true)}
              aria-label={t("nav.quickAdd")}
              className="pointer-events-auto inline-flex h-11 items-center gap-2 rounded-md border border-ink bg-ink pl-2 pr-4 text-sm font-bold text-canvas shadow-float transition hover:opacity-95 active:scale-[0.98]"
            >
              <span className="inline-flex size-7 items-center justify-center rounded bg-saffron-400 text-zinc-950">
                <PlusIcon size={15} weight="bold" />
              </span>
              {typeof addExpenseFor === "string" ? t("expense.title") : t("nav.quickAdd")}
            </button>
          </div>
        </div>
      )}

      {action && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-canvas/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
          <div className="mx-auto max-w-lg px-4 py-3">{action}</div>
        </div>
      )}

      {tabs && (
        <nav aria-label={t("nav.main")} className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md print:hidden">
          <ul className="mx-auto grid h-16 max-w-lg grid-cols-4">
            {TABS.map(({ to, key, icon: Glyph }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={to === "/"}
                  data-tour={key === "friends" ? "friends-tab" : key === "account" ? "account-tab" : undefined}
                  className={({ isActive }) =>
                    cn(
                      "relative flex h-full flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors",
                      isActive ? "text-ink" : "text-muted hover:text-ink",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && <span aria-hidden="true" className="absolute top-0 h-0.5 w-7 rounded-b bg-ink" />}
                      <Glyph size={21} weight={isActive ? "fill" : "regular"} />
                      <span className={cn("truncate max-w-full px-0.5", isActive && "font-bold")}>{t(`nav.${key}`)}</span>
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <QuickAddSheet
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        tripId={typeof addExpenseFor === "string" ? addExpenseFor : undefined}
      />
      <GlobalSearchSheet open={searchOpen} onClose={() => setSearchOpen(false)} />
      <NotificationsSheet open={notifOpen} onClose={() => setNotifOpen(false)} />
      <OfflineSyncQueueSheet open={queueOpen} onClose={() => setQueueOpen(false)} />
    </div>
  );
}

export function PrimaryButton({
  children,
  disabled,
  onClick,
  type = "button",
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-ink px-5 py-2.5 text-center text-sm font-bold text-canvas transition hover:opacity-90 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-line disabled:text-muted"
    >
      {children}
    </button>
  );
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2.5 mt-7 flex items-baseline justify-between px-1">
      <h2 className="text-xs font-bold uppercase tracking-wider text-muted">{children}</h2>
      {aside}
    </div>
  );
}

export function Card({ children, className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={cn("rounded-card border border-line bg-surface shadow-card", className)}>
      {children}
    </div>
  );
}

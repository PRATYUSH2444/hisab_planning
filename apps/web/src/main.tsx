import {
  configureApi,
  flushOfflineMutations,
  flushOfflineQuickTabs,
  queryClient,
  subscribeRealtimeSync,
  useMe,
} from "@hisab/api-client";
import { hasSavedLanguage, initI18n, setLanguage } from "@hisab/i18n";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, Suspense, lazy, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from "react-router";
import { ErrorBoundary, GlobalSnackbarHost, LoadError, Loading, showSnackbar } from "./components/feedback";
import { FirstRunOnboarding } from "./components/FirstRunOnboarding";
import "./index.css";
import { Account } from "./screens/Account";
import { Activity } from "./screens/Activity";
import { ExpenseScreen, NewExpenseRedirect } from "./screens/AddExpense";
import { CollectionDetail, Collections } from "./screens/Collections";
import { Explore } from "./screens/Explore";
import { FriendDetail } from "./screens/FriendDetail";
import { FriendInvite } from "./screens/FriendInvite";
import { Friends } from "./screens/Friends";
import { Home } from "./screens/Home";
import { HostClaimSession } from "./screens/HostClaimSession";
import { Join } from "./screens/Join";
import { Login } from "./screens/Login";
import { NewTrip } from "./screens/NewTrip";
import { SettleUp } from "./screens/SettleUp";
import { TripDetail } from "./screens/TripDetail";
import { Trips } from "./screens/Trips";
import { LoanDetail, NewLoan } from "./screens/Udhaar";

const PublicPay = lazy(() => import("./screens/PublicPay"));
const PublicLoan = lazy(() => import("./screens/PublicLoan"));
const PublicCollection = lazy(() => import("./screens/PublicCollection"));
const PublicClaim = lazy(() => import("./screens/PublicClaim"));
const Landing = lazy(() => import("./screens/Landing"));

initI18n();

if (import.meta.env.VITE_API_URL) {
  configureApi({ baseUrl: import.meta.env.VITE_API_URL });
}

/** Runs language-sync, SSE real-time sync, and offline queue replay whenever a user session is active. */
function useAuthenticatedSessionEffects(lang: "en" | "hi" | undefined, uid: string | undefined) {
  const { t } = useTranslation();

  useEffect(() => {
    if (lang && !hasSavedLanguage()) setLanguage(lang);
  }, [lang]);

  useEffect(() => {
    if (!uid) return;
    const unsub = subscribeRealtimeSync();
    const runFlush = () => {
      void Promise.all([flushOfflineQuickTabs(), flushOfflineMutations()]).then(([qt, gen]) => {
        if (gen.synced > 0) {
          showSnackbar({ message: t("offline.syncedToast", { count: gen.synced + qt.synced }) });
        } else if (qt.synced > 0) {
          showSnackbar({ message: t("quickTab.offlineSyncedToast", { count: qt.synced }) });
        }
      });
    };
    runFlush();
    window.addEventListener("online", runFlush);
    return () => {
      unsub();
      window.removeEventListener("online", runFlush);
    };
  }, [uid, t]);
}

function RequireAuth() {
  const me = useMe();
  const location = useLocation();
  useAuthenticatedSessionEffects(me.data?.lang, me.data?.id);

  if (me.isPending && me.data === undefined) return <Loading className="min-h-dvh items-center" />;
  if (me.isError && me.data === undefined) return <LoadError error={me.error} onRetry={() => void me.refetch()} />;
  if (!me.data) {
    const next = location.pathname + location.search;
    const isHome = next === "/" || next.startsWith("/account");
    return <Navigate to={isHome ? "/login" : `/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return (
    <>
      <Outlet />
      <FirstRunOnboarding />
    </>
  );
}

/** Serves the public SEO one-page showcase at `/` for visitors, and routes signed-in members straight to `<Home />`. */
function RootGate() {
  const me = useMe();
  useAuthenticatedSessionEffects(me.data?.lang, me.data?.id);

  const hasSavedToken = typeof window !== "undefined" && Boolean(localStorage.getItem("hisab_auth_token"));

  if (me.data) {
    return (
      <>
        <Home />
        <FirstRunOnboarding />
      </>
    );
  }
  if (me.isPending && hasSavedToken) return <Loading className="min-h-dvh items-center" />;
  return (
    <Suspense fallback={<Loading className="min-h-dvh items-center" />}>
      <Landing />
    </Suspense>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Routes>
            <Route
              path="/"
              element={<RootGate />}
            />
            <Route
              path="/welcome"
              element={
                <Suspense fallback={<Loading className="min-h-dvh items-center" />}>
                  <Landing />
                </Suspense>
              }
            />
            <Route path="/login" element={<Login />} />
            <Route
              path="/pay/:token"
              element={
                <Suspense fallback={<Loading className="min-h-dvh items-center" />}>
                  <PublicPay />
                </Suspense>
              }
            />
            <Route
              path="/loan/:token"
              element={
                <Suspense fallback={<Loading className="min-h-dvh items-center" />}>
                  <PublicLoan />
                </Suspense>
              }
            />
            <Route
              path="/c/:token"
              element={
                <Suspense fallback={<Loading className="min-h-dvh items-center" />}>
                  <PublicCollection />
                </Suspense>
              }
            />
            <Route
              path="/claim/:token"
              element={
                <Suspense fallback={<Loading className="min-h-dvh items-center" />}>
                  <PublicClaim />
                </Suspense>
              }
            />
            <Route element={<RequireAuth />}>
              <Route path="/friends" element={<Friends />} />
              <Route path="/friends/:key" element={<FriendDetail />} />
              <Route path="/people/:id" element={<FriendDetail />} />
              <Route path="/collections" element={<Collections />} />
              <Route path="/collections/:id" element={<CollectionDetail />} />
              <Route path="/claim-sessions/:id" element={<HostClaimSession />} />
              <Route path="/loans/new" element={<NewLoan />} />
              <Route path="/loans/:id" element={<LoanDetail />} />
              <Route path="/trips" element={<Trips />} />
              <Route path="/trips/new" element={<NewTrip />} />
              <Route path="/trips/:id" element={<TripDetail />} />
              <Route path="/trips/:id/expenses/new" element={<ExpenseScreen />} />
              <Route path="/trips/:id/expenses/:expenseId" element={<ExpenseScreen />} />
              <Route path="/trips/:id/settle" element={<SettleUp />} />
              <Route path="/direct/:id" element={<TripDetail />} />
              <Route path="/direct/:id/expenses/new" element={<ExpenseScreen />} />
              <Route path="/direct/:id/expenses/:expenseId" element={<ExpenseScreen />} />
              <Route path="/direct/:id/settle" element={<SettleUp />} />
              <Route path="/expense/new" element={<NewExpenseRedirect />} />
              <Route path="/explore" element={<Explore />} />
              <Route path="/join/:token" element={<Join />} />
              <Route path="/friend-invite/:token" element={<FriendInvite />} />
              <Route path="/activity" element={<Activity />} />
              <Route path="/account" element={<Account />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
        <GlobalSnackbarHost />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);

if (typeof window !== "undefined" && "serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        void reg.update().catch(() => undefined);
      })
      .catch(() => undefined);
  });
}

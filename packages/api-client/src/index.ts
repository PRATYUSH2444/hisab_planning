import type {
  ActivityItem,
  AiChatResponse,
  AppConfig,
  CreatePayLinkInput,
  DiscoveryCategory,
  Expense,
  ExpenseInput,
  FriendDetail,
  FriendLedgerItem,
  FriendSuggestion,
  GroupType,
  InviteInfo,
  Loan,
  LoanInput,
  LoanUpdateInput,
  NudgeLogInput,
  OcrReceiptResult,
  PayClaimInput,
  PlaceSuggestion,
  PublicLinkSummary,
  PublicLoanDetail,
  PublicPayDetail,
  RepaymentInput,
  SettlementInput,
  TodayItem,
  TripDetail,
  TripSummary,
  User,
} from "@hisab/contracts";
import { netBalances, pairwiseDebts, simplifyDebts, type Transfer } from "@hisab/core";
import { QueryClient, useMutation, useQuery } from "@tanstack/react-query";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

let apiBase = "/api";
let authToken: string | null = typeof localStorage !== "undefined" ? localStorage.getItem("hisab_auth_token") : null;

export function configureApi(opts: { baseUrl?: string; token?: string | null }) {
  if (opts.baseUrl !== undefined) apiBase = opts.baseUrl.replace(/\/$/, "");
  if (opts.token !== undefined) {
    authToken = opts.token;
    try {
      if (opts.token) localStorage.setItem("hisab_auth_token", opts.token);
      else localStorage.removeItem("hisab_auth_token");
    } catch {}
  }
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

export async function api<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (authToken) headers.Authorization = `Bearer ${authToken}`;

  const runFetch = () =>
    fetch(`${apiBase}${path}`, {
      method,
      credentials: "include",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  let res: Response | null = null;
  const delays = [1500, 2500, 3500, 4500];
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      res = await runFetch();
      if (res.status !== 502 && res.status !== 503 && res.status !== 504) break;
    } catch {
      res = null;
    }
    const waitMs = delays[attempt];
    if (waitMs) await new Promise((r) => setTimeout(r, waitMs));
  }

  if (!res) {
    const online = typeof navigator === "undefined" || navigator.onLine !== false;
    throw new ApiError(0, online ? "server_waking" : "offline");
  }
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) {
    if (res.status === 401 && path !== "/me") queryClient.setQueryData(["me"], null);
    if ((res.status === 502 || res.status === 503 || res.status === 504) && !data?.error) {
      throw new ApiError(res.status, "server_waking");
    }
    throw new ApiError(res.status, data?.error ?? "server_error");
  }
  return data as T;
}

export async function uploadReceipt(blob: Blob): Promise<{ r2Key: string }> {
  const headers: Record<string, string> = { "Content-Type": blob.type || "image/jpeg" };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const res = await fetch(`${apiBase}/ledger/receipts/upload`, {
    method: "POST",
    credentials: "include",
    headers,
    body: blob,
  });
  const data = (await res.json().catch(() => null)) as { r2Key?: string; error?: string } | null;
  if (!res.ok || !data?.r2Key) throw new ApiError(res.status, data?.error ?? "server_error");
  return { r2Key: data.r2Key };
}

export function useConfig() {
  return useQuery({ queryKey: ["config"], queryFn: () => api<AppConfig>("GET", "/config"), staleTime: Infinity });
}

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () =>
      api<User>("GET", "/me").catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }),
    staleTime: 5 * 60_000,
  });
}

export function useUser(): User {
  const { data } = useMe();
  if (!data) throw new Error("useUser needs a signed-in user");
  return data;
}

export function signedIn(user: User & { token?: string }) {
  if (user.token) {
    authToken = user.token;
    try {
      localStorage.setItem("hisab_auth_token", user.token);
    } catch {}
  }
  queryClient.setQueryData(["me"], user);
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" && q.queryKey[0] !== "config" });
}

export function useSignOut() {
  return useMutation({
    mutationFn: () => api("POST", "/auth/logout", {}),
    onSuccess: () => {
      authToken = null;
      try {
        localStorage.removeItem("hisab_auth_token");
      } catch {}
      queryClient.setQueryData(["me"], null);
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" && q.queryKey[0] !== "config" });
    },
  });
}

export function useUpdateMe() {
  return useMutation({
    mutationFn: (patch: Partial<Omit<User, "id" | "email">> & { pushToken?: string | null }) => api<User>("PATCH", "/me", patch),
    onSuccess: (user) => queryClient.setQueryData(["me"], user),
  });
}

export function useTrips() {
  return useQuery({ queryKey: ["trips"], queryFn: () => api<TripSummary[]>("GET", "/trips") });
}

export function useTrip(id: string | undefined) {
  return useQuery({
    queryKey: ["trip", id],
    queryFn: () => api<TripDetail>("GET", `/trips/${id}`),
    enabled: id !== undefined,
  });
}

export function useActivity() {
  return useQuery({ queryKey: ["activity"], queryFn: () => api<ActivityItem[]>("GET", "/activity") });
}

export function useInvite(token: string) {
  return useQuery({ queryKey: ["invite", token], queryFn: () => api<InviteInfo>("GET", `/invites/${token}`) });
}

export function useFriends() {
  return useQuery({ queryKey: ["friends"], queryFn: () => api<FriendSuggestion[]>("GET", "/friends") });
}

function makeIdemKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `k_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function refresh(tripId?: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["trips"] }),
    queryClient.invalidateQueries({ queryKey: ["activity"] }),
    queryClient.invalidateQueries({ queryKey: ["friends"] }),
    queryClient.invalidateQueries({ queryKey: ["friendLedgers"] }),
    queryClient.invalidateQueries({ queryKey: ["friendDetail"] }),
    queryClient.invalidateQueries({ queryKey: ["loans"] }),
    queryClient.invalidateQueries({ queryKey: ["loan"] }),
    queryClient.invalidateQueries({ queryKey: ["today"] }),
    queryClient.invalidateQueries({ queryKey: ["publicLinks"] }),
    tripId ? queryClient.invalidateQueries({ queryKey: ["trip", tripId] }) : null,
  ]);
}

export function useCreateTrip() {
  return useMutation({
    mutationFn: (g: {
      name: string;
      type: GroupType;
      destination?: string | null;
      currency: string;
      budgetMinor?: number | null;
      startDate?: string | null;
      endDate?: string | null;
    }) => api<{ id: string }>("POST", "/trips", g),
    onSuccess: () => refresh(),
  });
}

export function useUpdateTrip(tripId: string) {
  return useMutation({
    mutationFn: (patch: {
      name?: string;
      type?: GroupType;
      destination?: string | null;
      currency?: string;
      budgetMinor?: number | null;
      simplify?: boolean;
      startDate?: string | null;
      endDate?: string | null;
    }) => api("PATCH", `/trips/${tripId}`, patch),
    onSuccess: () => refresh(tripId),
  });
}

export function useDeleteTrip(tripId: string) {
  return useMutation({
    mutationFn: () => api("DELETE", `/trips/${tripId}`),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: ["trip", tripId] });
      return refresh();
    },
  });
}

export function useRevertActivity() {
  return useMutation({
    mutationFn: (activityId: string) => api<{ ok: boolean; type: string; id: string }>("POST", `/activity/${activityId}/revert`),
    onSuccess: () => refresh(),
  });
}

export function useAddMember(tripId: string) {
  return useMutation({
    mutationFn: (m: { name: string; email?: string }) => api("POST", `/trips/${tripId}/members`, m),
    onSuccess: () => refresh(tripId),
  });
}

export function useUpdateMember(tripId: string) {
  return useMutation({
    mutationFn: ({ memberId, ...patch }: { memberId: string; name?: string; email?: string | null }) =>
      api("PATCH", `/trips/${tripId}/members/${memberId}`, patch),
    onSuccess: () => refresh(tripId),
  });
}

export function useRemoveMember(tripId: string) {
  return useMutation({
    mutationFn: (memberId: string) => api("DELETE", `/trips/${tripId}/members/${memberId}`),
    onSuccess: () => refresh(tripId),
  });
}

export function useJoinTrip(token: string) {
  return useMutation({
    mutationFn: (memberId: string | undefined) => api<{ tripId: string }>("POST", `/invites/${token}/join`, { memberId }),
    onSuccess: () => refresh(),
  });
}

export function useSaveExpense(tripId: string, expenseId?: string) {
  return useMutation({
    mutationFn: (e: ExpenseInput) =>
      expenseId
        ? api("PUT", `/expenses/${expenseId}`, e)
        : api("POST", `/trips/${tripId}/expenses`, { ...e, idempotencyKey: e.idempotencyKey ?? makeIdemKey() }),
    onSuccess: () => refresh(tripId),
  });
}

export function useDeleteExpense(tripId: string) {
  return useMutation({
    mutationFn: (expenseId: string) => api("DELETE", `/expenses/${expenseId}`),
    onSuccess: () => refresh(tripId),
  });
}

export function useAddSettlement(tripId: string) {
  return useMutation({
    mutationFn: (s: SettlementInput) =>
      api("POST", `/trips/${tripId}/settlements`, { ...s, idempotencyKey: s.idempotencyKey ?? makeIdemKey() }),
    onSuccess: () => refresh(tripId),
  });
}

export function useDeleteSettlement(tripId: string) {
  return useMutation({
    mutationFn: (settlementId: string) => api("DELETE", `/settlements/${settlementId}`),
    onSuccess: () => refresh(tripId),
  });
}

export function useAddItinerary(tripId: string) {
  return useMutation({
    mutationFn: (item: Record<string, unknown>) => api<{ id: string }>("POST", `/trips/${tripId}/itinerary`, item),
    onSuccess: () => refresh(tripId),
  });
}

export function useDeleteItinerary(tripId: string) {
  return useMutation({
    mutationFn: (itemId: string) => api("DELETE", `/itinerary/${itemId}`),
    onSuccess: () => refresh(tripId),
  });
}

export function useDiscoverySearch() {
  return useMutation({
    mutationFn: (q: { query: string; category: DiscoveryCategory; vegOnly?: boolean; lat?: number; lng?: number }) =>
      api<PlaceSuggestion[]>("POST", "/discovery/search", q),
  });
}

export function useAiChat(tripId?: string) {
  return useMutation({
    mutationFn: (message: string) => api<AiChatResponse>("POST", "/ai/chat", { tripId, message }),
  });
}

export function useOcrReceipt() {
  return useMutation({
    mutationFn: (params: {
      r2Key?: string;
      imageBase64?: string;
      mimeType?: string;
      text?: string;
      currency: string;
      source?: "tesseract" | "regex";
    }) => api<OcrReceiptResult>("POST", "/ai/ocr-receipt", params),
  });
}

export interface TripLedger {
  transfers: Record<string, Transfer[]>;
  rawCount: Record<string, number>;
  mine: Record<string, number>;
}

export function tripLedger(trip: TripDetail, simplify: boolean): TripLedger {
  const currencies = new Set([...trip.expenses.map((e) => e.currency), ...trip.settlements.map((s) => s.currency)]);
  const result: TripLedger = { transfers: {}, rawCount: {}, mine: {} };
  for (const cur of currencies) {
    const expenses = trip.expenses
      .filter((e) => e.currency === cur)
      .map((e) => ({
        paid: Object.fromEntries(e.shares.map((s) => [s.memberId, s.paid])),
        owed: Object.fromEntries(e.shares.map((s) => [s.memberId, s.owed])),
      }));
    const payments = trip.settlements.filter((s) => s.currency === cur);
    const net = netBalances(expenses, payments);
    const raw = pairwiseDebts(expenses, payments);
    result.rawCount[cur] = raw.length;
    result.transfers[cur] = simplify ? simplifyDebts(net) : raw;
    const mine = net.get(trip.myMemberId) ?? 0;
    if (mine !== 0) result.mine[cur] = mine;
  }
  return result;
}

export function netShare(expense: Expense, memberId: string): number | null {
  const share = expense.shares.find((s) => s.memberId === memberId);
  return share ? share.paid - share.owed : null;
}

// ---------------------------------------------------------------------------
// Phase 4 — Sprint 1 Hooks & Public Endpoints
// ---------------------------------------------------------------------------

export async function fetchSignedReceiptUrl(key: string): Promise<{ url: string; expiresAt: number }> {
  const res = await api<{ url: string; expiresAt: number }>(
    "GET",
    `/ledger/receipts/url?k=${encodeURIComponent(key)}`,
  );
  // Prepend configured baseUrl if relative "/api"
  const fullUrl = res.url.startsWith("/api/") ? `${apiBase}${res.url.slice(4)}` : res.url;
  return { ...res, url: fullUrl };
}

export function useFriendLedgers() {
  return useQuery({
    queryKey: ["friendLedgers"],
    queryFn: () => api<FriendLedgerItem[]>("GET", "/ledger/friends"),
  });
}

export function useFriendDetail(friendKey: string | undefined) {
  return useQuery({
    queryKey: ["friendDetail", friendKey],
    queryFn: () => api<FriendDetail>("GET", `/ledger/friends/${encodeURIComponent(friendKey!)}`),
    enabled: Boolean(friendKey),
  });
}

export function useCreatePayLink() {
  return useMutation({
    mutationFn: (input: CreatePayLinkInput) =>
      api<{ token: string; url: string; expiresAt: number }>("POST", "/ledger/pay-links", input),
    onSuccess: () => refresh(),
  });
}

export function usePublicLinks() {
  return useQuery({
    queryKey: ["publicLinks"],
    queryFn: () => api<PublicLinkSummary[]>("GET", "/ledger/public-links"),
  });
}

export function useRevokePublicLink() {
  return useMutation({
    mutationFn: (tokenId: string) => api("POST", `/ledger/public-links/${encodeURIComponent(tokenId)}/revoke`),
    onSuccess: () => refresh(),
  });
}

export function useConfirmPayClaim() {
  return useMutation({
    mutationFn: (claimId: string) => api("POST", `/ledger/pay-claims/${claimId}/confirm`),
    onSuccess: () => refresh(),
  });
}

export function useRejectPayClaim() {
  return useMutation({
    mutationFn: (claimId: string) => api("POST", `/ledger/pay-claims/${claimId}/reject`),
    onSuccess: () => refresh(),
  });
}

export function useLogNudge() {
  return useMutation({
    mutationFn: (input: NudgeLogInput) => api("POST", "/ledger/nudges", input),
    onSuccess: () => refresh(),
  });
}

export function useLoans() {
  return useQuery({
    queryKey: ["loans"],
    queryFn: () => api<Loan[]>("GET", "/ledger/loans"),
  });
}

export function useLoan(loanId: string | undefined) {
  return useQuery({
    queryKey: ["loan", loanId],
    queryFn: () => api<Loan>("GET", `/ledger/loans/${loanId}`),
    enabled: Boolean(loanId),
  });
}

export function useCreateLoan() {
  return useMutation({
    mutationFn: (input: LoanInput) =>
      api<{ id: string; confirmToken: string; confirmUrl: string }>("POST", "/ledger/loans", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? makeIdemKey(),
      }),
    onSuccess: () => refresh(),
  });
}

export function useUpdateLoan(loanId: string) {
  return useMutation({
    mutationFn: (input: LoanUpdateInput) => api("PUT", `/ledger/loans/${loanId}`, input),
    onSuccess: () => refresh(),
  });
}

export function useConfirmLoan() {
  return useMutation({
    mutationFn: (loanId: string) => api("POST", `/ledger/loans/${loanId}/confirm`),
    onSuccess: () => refresh(),
  });
}

export function useRejectLoan() {
  return useMutation({
    mutationFn: (loanId: string) => api("POST", `/ledger/loans/${loanId}/reject`),
    onSuccess: () => refresh(),
  });
}

export function useAddRepayment(loanId: string) {
  return useMutation({
    mutationFn: (input: RepaymentInput) =>
      api("POST", `/ledger/loans/${loanId}/repayments`, {
        ...input,
        idempotencyKey: input.idempotencyKey ?? makeIdemKey(),
      }),
    onSuccess: () => refresh(),
  });
}

export function useConfirmRepayment() {
  return useMutation({
    mutationFn: (repaymentId: string) => api("POST", `/ledger/repayments/${repaymentId}/confirm`),
    onSuccess: () => refresh(),
  });
}

export function useRejectRepayment() {
  return useMutation({
    mutationFn: (repaymentId: string) => api("POST", `/ledger/repayments/${repaymentId}/reject`),
    onSuccess: () => refresh(),
  });
}

export function useForgiveLoan() {
  return useMutation({
    mutationFn: (loanId: string) => api("POST", `/ledger/loans/${loanId}/forgive`),
    onSuccess: () => refresh(),
  });
}

export function useDeleteLoan() {
  return useMutation({
    mutationFn: (loanId: string) => api<{ ok: boolean; canUndoUntil: number }>("DELETE", `/ledger/loans/${loanId}`),
    onSuccess: () => refresh(),
  });
}

export function useRevertLoan() {
  return useMutation({
    mutationFn: (loanId: string) => api("POST", `/ledger/loans/${loanId}/revert`),
    onSuccess: () => refresh(),
  });
}

export function useTodayFeed() {
  return useQuery({
    queryKey: ["today"],
    queryFn: () => api<TodayItem[]>("GET", "/ledger/today"),
  });
}

export function usePublicLink(token: string | undefined) {
  return useQuery({
    queryKey: ["publicLink", token],
    queryFn: () => api<PublicPayDetail | PublicLoanDetail>("GET", `/public/${encodeURIComponent(token!)}`),
    enabled: Boolean(token),
    retry: 2,
  });
}

export function useSubmitPublicPayClaim(token: string) {
  return useMutation({
    mutationFn: (input: PayClaimInput) =>
      api<{ id: string; status: string }>("POST", `/public/${encodeURIComponent(token)}/pay-claim`, {
        ...input,
        idempotencyKey: input.idempotencyKey ?? makeIdemKey(),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["publicLink", token] }),
  });
}

export function useSubmitPublicLoanConfirm(token: string) {
  return useMutation({
    mutationFn: (action: "confirm" | "reject") =>
      api<{ ok: boolean; status: string; confirmedByCounterparty: boolean }>(
        "POST",
        `/public/${encodeURIComponent(token)}/loan-confirm`,
        { action },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["publicLink", token] }),
  });
}

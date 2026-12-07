import type {
  ActivityItem,
  ActivityPagedResponse,
  AiChatResponse,
  AppConfig,
  Collection,
  CollectionContribInput,
  CollectionInviteeInput,
  CollectionOccasion,
  ContactInput,
  CreateClaimLinkInput,
  CreateCollectionInput,
  CreatePayLinkInput,
  DirectSplitInput,
  DiscoveryCategory,
  DishClaimSelectInput,
  DishClaimSession,
  Expense,
  ExpenseComment,
  ExpenseInput,
  FriendDetail,
  FriendInviteRespondInput,
  FriendLedgerItem,
  FriendRequestsFeed,
  FriendSuggestion,
  FxRatesResponse,
  GroupType,
  InviteInfo,
  KittyEntryInput,
  KittySummary,
  LeftoverStrategy,
  Loan,
  LoanInput,
  LoanUpdateInput,
  MoveOutResult,
  MySpendSummary,
  NudgeLogInput,
  OcrReceiptResult,
  PayClaimInput,
  PaymentMethod,
  PeopleActivityItem,
  PeopleBaariApplyInput,
  PeopleBreakdownItem,
  PeopleNudgeInput,
  PeoplePatchInput,
  PeopleSettleInput,
  PeopleSummary,
  PeopleUdhaarItem,
  PlaceSuggestion,
  PublicClaimDetail,
  PublicCollectionDetail,
  PublicFriendInviteDetail,
  PublicLinkSummary,
  PublicLoanDetail,
  PublicPayDetail,
  QuickTabCategory,
  QuickTabCreatePayload,
  QuickTabCreateResponse,
  QuickTabInput,
  QuickTabPatchPayload,
  QuickTabPreviewPayload,
  QuickTabPreviewResponse,
  QuickTabRecord,
  QuickTabSuggestions,
  RecurringBill,
  RecurringBillInput,
  ReminderTone,
  RepaymentInput,
  SettlementInput,
  SmsBatchImportInput,
  SmsBatchImportResult,
  SplitPreset,
  SyncEventPayload,
  TodayItem,
  TripDetail,
  TripSummary,
  TurnTracker,
  TurnTrackerInput,
  User,
  UserContact,
  WrapupSummary,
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

const QUERY_CACHE_STORAGE_KEY = "hisab_query_cache_v1";
const PERSISTABLE_QUERY_ROOTS = new Set([
  "me",
  "trips",
  "trip",
  "friends",
  "friendLedgers",
  "friendRequests",
  "contacts",
  "loans",
  "quickTabs",
  "quickTabSuggestions",
  "today",
  "activity",
  "mySpend",
  "collections",
  "fxRates",
  "people",
]);

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: "offlineFirst",
      staleTime: 10_000,
      gcTime: 24 * 60 * 60 * 1000,
      retry: (count, err) =>
        !(err instanceof ApiError && (err.code === "offline" || (err.status >= 400 && err.status < 500))) && count < 2,
    },
  },
});

function hydratePersistedQueryCache() {
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(QUERY_CACHE_STORAGE_KEY);
    if (!raw) return;
    const entries = JSON.parse(raw) as Array<{ key: unknown[]; data: unknown; dataUpdatedAt: number }>;
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (Array.isArray(entry.key) && entry.data !== undefined) {
        queryClient.setQueryData(entry.key, entry.data, { updatedAt: entry.dataUpdatedAt || Date.now() });
      }
    }
  } catch {
    // Ignore corrupted cache cleanly
  }
}

hydratePersistedQueryCache();

if (typeof window !== "undefined") {
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  const flushPersist = () => {
    persistTimer = null;
    try {
      const me = queryClient.getQueryData<User | null>(["me"]);
      if (!me) {
        localStorage.removeItem(QUERY_CACHE_STORAGE_KEY);
        return;
      }
      const queries = queryClient.getQueryCache().getAll();
      const snapshot = queries
        .filter((q) => {
          const root = String(q.queryKey[0] ?? "");
          return PERSISTABLE_QUERY_ROOTS.has(root) && q.state.status === "success" && q.state.data !== undefined;
        })
        .slice(0, 60)
        .map((q) => ({
          key: q.queryKey,
          data: q.state.data,
          dataUpdatedAt: q.state.dataUpdatedAt,
        }));
      localStorage.setItem(QUERY_CACHE_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore quota errors
    }
  };
  queryClient.getQueryCache().subscribe((event) => {
    if (event?.type !== "updated" || event.action?.type !== "success") return;
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(flushPersist, 400);
  });
}

export async function api<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new ApiError(0, "offline");
  }
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    if (
      method === "POST" &&
      typeof body === "object" &&
      body !== null &&
      "idempotencyKey" in body &&
      typeof (body as { idempotencyKey?: unknown }).idempotencyKey === "string"
    ) {
      headers["Idempotency-Key"] = (body as { idempotencyKey: string }).idempotencyKey;
    }
  }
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
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new ApiError(0, "offline");
  }
  const headers: Record<string, string> = { "Content-Type": blob.type || "image/jpeg" };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  let res: Response;
  try {
    res = await fetch(`${apiBase}/ledger/receipts/upload`, {
      method: "POST",
      credentials: "include",
      headers,
      body: blob,
    });
  } catch {
    throw new ApiError(0, typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "server_waking");
  }
  const data = (await res.json().catch(() => null)) as { r2Key?: string; error?: string } | null;
  if (!res.ok || !data?.r2Key) throw new ApiError(res.status, data?.error ?? "server_error");
  return { r2Key: data.r2Key };
}

export const OFFLINE_BLOB_PREFIX = "offline_blob:";
export const isOfflineBlobKey = (key: string | null | undefined): key is string =>
  typeof key === "string" && key.startsWith(OFFLINE_BLOB_PREFIX);

const OFFLINE_BLOB_DB = "hisab_offline_blobs_v1";
const OFFLINE_BLOB_STORE = "blobs";

function openOfflineBlobDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(OFFLINE_BLOB_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(OFFLINE_BLOB_STORE)) {
          db.createObjectStore(OFFLINE_BLOB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function stageOfflineBlob(blob: Blob): Promise<string | null> {
  const db = await openOfflineBlobDb();
  if (!db) return null;
  const id = makeIdemKey();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_BLOB_STORE, "readwrite");
      tx.objectStore(OFFLINE_BLOB_STORE).put(blob, id);
      tx.oncomplete = () => {
        db.close();
        resolve(`${OFFLINE_BLOB_PREFIX}${id}`);
      };
      tx.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function getOfflineBlob(virtualKey: string): Promise<Blob | null> {
  if (!isOfflineBlobKey(virtualKey)) return null;
  const db = await openOfflineBlobDb();
  if (!db) return null;
  const id = virtualKey.slice(OFFLINE_BLOB_PREFIX.length);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_BLOB_STORE, "readonly");
      const req = tx.objectStore(OFFLINE_BLOB_STORE).get(id);
      req.onsuccess = () => {
        db.close();
        resolve(req.result instanceof Blob ? req.result : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function deleteOfflineBlob(virtualKey: string): Promise<void> {
  if (!isOfflineBlobKey(virtualKey)) return;
  const db = await openOfflineBlobDb();
  if (!db) return;
  const id = virtualKey.slice(OFFLINE_BLOB_PREFIX.length);
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_BLOB_STORE, "readwrite");
      tx.objectStore(OFFLINE_BLOB_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function uploadReceiptOfflineAware(blob: Blob): Promise<{ r2Key: string; offlineQueued?: boolean }> {
  try {
    return await uploadReceipt(blob);
  } catch (err) {
    if (err instanceof ApiError && err.code === "offline") {
      const key = await stageOfflineBlob(blob);
      if (key) return { r2Key: key, offlineQueued: true };
    }
    throw err;
  }
}

export function useConfig() {
  return useQuery({ queryKey: ["config"], queryFn: () => api<AppConfig>("GET", "/config"), staleTime: Infinity });
}

export function useFxRates() {
  return useQuery({
    queryKey: ["fxRates"],
    queryFn: () => api<FxRatesResponse>("GET", "/ledger/fx-rates"),
    staleTime: 6 * 60 * 60 * 1000,
  });
}

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api<{ user: User | null }>("GET", "/auth/session").then((r) => r.user),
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
  try {
    localStorage.removeItem(QUERY_CACHE_STORAGE_KEY);
  } catch {}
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
        localStorage.removeItem(QUERY_CACHE_STORAGE_KEY);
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

export function useAuthSessions() {
  return useQuery({
    queryKey: ["authSessions"],
    queryFn: () =>
      api<{ count: number; sessions: Array<{ createdAt: number; expiresAt: number; isCurrent: boolean }> }>(
        "GET",
        "/auth/sessions",
      ),
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (input: { currentPassword?: string; newPassword: string; signOutOthers?: boolean }) =>
      api<{ ok: boolean; hasPassword: boolean }>("POST", "/auth/password/change", input),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["me"] }),
        queryClient.invalidateQueries({ queryKey: ["authSessions"] }),
      ]),
  });
}

export function useRevokeOtherSessions() {
  return useMutation({
    mutationFn: () => api<{ ok: boolean; revokedCount: number }>("POST", "/auth/sessions/revoke-others", {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["authSessions"] }),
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

export function fetchActivityPage(before?: number, limit = 40): Promise<ActivityPagedResponse> {
  const qs = new URLSearchParams({ paginated: "1", limit: String(limit) });
  if (before && before > 0) qs.set("before", String(before));
  return api<ActivityPagedResponse>("GET", `/activity?${qs.toString()}`);
}

export function useActivityPaged(limit = 40) {
  return useQuery({
    queryKey: ["activity", "paged", limit],
    queryFn: () => fetchActivityPage(undefined, limit),
  });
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
    queryClient.invalidateQueries({ queryKey: ["people"] }),
    queryClient.invalidateQueries({ queryKey: ["contacts"] }),
    queryClient.invalidateQueries({ queryKey: ["friendRequests"] }),
    queryClient.invalidateQueries({ queryKey: ["collections"] }),
    queryClient.invalidateQueries({ queryKey: ["collection"] }),
    queryClient.invalidateQueries({ queryKey: ["mySpend"] }),
    queryClient.invalidateQueries({ queryKey: ["loans"] }),
    queryClient.invalidateQueries({ queryKey: ["loan"] }),
    queryClient.invalidateQueries({ queryKey: ["quickTabs"] }),
    queryClient.invalidateQueries({ queryKey: ["quickTabSuggestions"] }),
    queryClient.invalidateQueries({ queryKey: ["today"] }),
    queryClient.invalidateQueries({ queryKey: ["publicLinks"] }),
    tripId ? queryClient.invalidateQueries({ queryKey: ["trip", tripId] }) : null,
    tripId ? queryClient.invalidateQueries({ queryKey: ["recurring", tripId] }) : null,
    tripId ? queryClient.invalidateQueries({ queryKey: ["turns", tripId] }) : null,
    tripId ? queryClient.invalidateQueries({ queryKey: ["kitty", tripId] }) : null,
    tripId ? queryClient.invalidateQueries({ queryKey: ["wrapup", tripId] }) : null,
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

export function useCreateDirectSplit() {
  return useMutation({
    mutationFn: (input: DirectSplitInput) =>
      api<{ id: string; tripId: string; reused: boolean }>("POST", "/trips/direct", input),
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

export function useRotateInvite(tripId: string) {
  return useMutation({
    mutationFn: () => api<{ inviteToken: string }>("POST", `/trips/${tripId}/invite/rotate`, {}),
    onSuccess: () => refresh(tripId),
  });
}

export function useLeaveTrip(tripId: string) {
  return useMutation({
    mutationFn: () => api<{ ok: boolean; tripId: string }>("POST", `/trips/${tripId}/leave`),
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
    mutationFn: ({
      memberId,
      ...patch
    }: {
      memberId: string;
      name?: string;
      email?: string | null;
      rentWeight?: number;
      depositMinor?: number;
      stayDays?: number | null;
    }) => api("PATCH", `/trips/${tripId}/members/${memberId}`, patch),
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
    mutationFn: (e: ExpenseInput) => {
      const idempotencyKey = e.idempotencyKey ?? makeIdemKey();
      const body = { ...e, idempotencyKey };
      if (expenseId) {
        return mutateWithOfflineQueue<{ id?: string }>({
          method: "PUT",
          kind: "expense",
          path: `/expenses/${expenseId}`,
          body,
          label: e.description,
          fallback: { id: expenseId },
        });
      }
      return mutateWithOfflineQueue<{ id?: string }>({
        method: "POST",
        kind: "expense",
        path: `/trips/${tripId}/expenses`,
        body,
        label: e.description,
        fallback: { id: `offline_${idempotencyKey}` },
      });
    },
    onSuccess: (res) => (res?.offlineQueued ? undefined : refresh(tripId)),
  });
}

export function useSaveDirectExpense() {
  return useMutation({
    mutationFn: async (params: {
      input: DirectSplitInput;
      buildExpense: (realTrip: TripDetail) => ExpenseInput;
    }) => {
      const ds = await api<{ id: string; tripId: string }>("POST", "/trips/direct", params.input);
      const realTrip = await api<TripDetail>("GET", `/trips/${ds.tripId}`);
      const expenseInput = params.buildExpense(realTrip);
      const idempotencyKey = expenseInput.idempotencyKey ?? makeIdemKey();
      const body = { ...expenseInput, idempotencyKey };
      const saved = await mutateWithOfflineQueue<{ id?: string }>({
        method: "POST",
        kind: "expense",
        path: `/trips/${realTrip.id}/expenses`,
        body,
        label: body.description,
        fallback: { id: `offline_${idempotencyKey}` },
      });
      if (!saved?.offlineQueued) {
        await refresh(realTrip.id);
      }
      return { trip: realTrip, expenseId: saved.id, offlineQueued: Boolean(saved.offlineQueued) };
    },
  });
}

export function useDeleteExpense(tripId: string) {
  return useMutation({
    mutationFn: (expenseId: string) =>
      mutateWithOfflineQueue<{ ok?: boolean }>({
        method: "DELETE",
        kind: "expense",
        path: `/expenses/${expenseId}`,
        body: { idempotencyKey: makeIdemKey() },
        label: "Delete expense",
        fallback: { ok: true },
      }),
    onSuccess: (res) => (res?.offlineQueued ? undefined : refresh(tripId)),
  });
}

export function useAddSettlement(tripId: string) {
  return useMutation({
    mutationFn: (s: SettlementInput) => {
      const idempotencyKey = s.idempotencyKey ?? makeIdemKey();
      const body = { ...s, idempotencyKey };
      return mutateWithOfflineQueue<{ id?: string }>({
        method: "POST",
        kind: "settlement",
        path: `/trips/${tripId}/settlements`,
        body,
        label: `${s.currency} settlement`,
        fallback: { id: `offline_${idempotencyKey}` },
      });
    },
    onSuccess: (res) => (res?.offlineQueued ? undefined : refresh(tripId)),
  });
}

export function useDeleteSettlement(tripId: string) {
  return useMutation({
    mutationFn: (settlementId: string) =>
      mutateWithOfflineQueue<{ ok?: boolean }>({
        method: "DELETE",
        kind: "settlement",
        path: `/settlements/${settlementId}`,
        body: { idempotencyKey: makeIdemKey() },
        label: "Delete payment",
        fallback: { ok: true },
      }),
    onSuccess: (res) => (res?.offlineQueued ? undefined : refresh(tripId)),
  });
}

export function useUpdateSettlement(tripId: string) {
  return useMutation({
    mutationFn: ({ settlementId, input }: { settlementId: string; input: SettlementInput }) => {
      const idempotencyKey = input.idempotencyKey ?? makeIdemKey();
      return mutateWithOfflineQueue<{ ok?: boolean }>({
        method: "PUT",
        kind: "settlement",
        path: `/settlements/${settlementId}`,
        body: { ...input, idempotencyKey },
        label: `${input.currency} settlement edit`,
        fallback: { ok: true },
      });
    },
    onSuccess: (res) => (res?.offlineQueued ? undefined : refresh(tripId)),
  });
}

export function useAddItinerary(tripId: string) {
  return useMutation({
    mutationFn: (item: Record<string, unknown>) => api<{ id: string }>("POST", `/trips/${tripId}/itinerary`, item),
    onSuccess: () => refresh(tripId),
  });
}

export function useUpdateItinerary(tripId: string) {
  return useMutation({
    mutationFn: ({ itemId, patch }: { itemId: string; patch: Record<string, unknown> }) =>
      api("PATCH", `/itinerary/${itemId}`, patch),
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
  const kittyRows = trip.kittyEntries ?? [];
  const currencies = new Set([
    ...trip.expenses.map((e) => e.currency),
    ...trip.settlements.map((s) => s.currency),
    ...kittyRows.map((k) => k.currency),
  ]);
  const result: TripLedger = { transfers: {}, rawCount: {}, mine: {} };
  for (const cur of currencies) {
    const expenses = trip.expenses
      .filter((e) => e.currency === cur)
      .map((e) => ({
        paid: Object.fromEntries(e.shares.map((s) => [s.memberId, s.paid])),
        owed: Object.fromEntries(e.shares.map((s) => [s.memberId, s.owed])),
      }));
    const payments = [
      ...trip.settlements.filter((s) => s.currency === cur),
      ...kittyRows
        .filter((k) => k.currency === cur && k.memberId !== k.holderMemberId)
        .map((k) =>
          k.kind === "deposit"
            ? { from: k.memberId, to: k.holderMemberId, amount: k.amount }
            : { from: k.holderMemberId, to: k.memberId, amount: k.amount },
        ),
    ];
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

export function resolveApiUrl(path: string): string {
  if (!path) return path;
  if (path.startsWith("/api/")) return `${apiBase}${path.slice(4)}`;
  if (path.startsWith("/")) return `${apiBase}${path}`;
  return path;
}

export async function fetchSignedReceiptUrl(key: string): Promise<{ url: string; expiresAt: number }> {
  const res = await api<{ url: string; expiresAt: number }>(
    "GET",
    `/ledger/receipts/url?k=${encodeURIComponent(key)}`,
  );
  return { ...res, url: resolveApiUrl(res.url) };
}

export function useUserQrUrl(userId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["userQrUrl", userId],
    queryFn: async () => {
      const res = await api<{ url: string; expiresAt: number }>(
        "GET",
        `/ledger/users/${encodeURIComponent(userId!)}/qr-url`,
      );
      return { ...res, url: resolveApiUrl(res.url) };
    },
    enabled: Boolean(userId) && enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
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

export function useCleanupPublicLinks() {
  return useMutation({
    mutationFn: () => api<{ ok: boolean; revokedCount: number }>("POST", "/ledger/public-links/cleanup"),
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
    mutationFn: (input: LoanInput) => {
      const idempotencyKey = input.idempotencyKey ?? makeIdemKey();
      const body = { ...input, idempotencyKey };
      return postWithOfflineQueue<{
        id: string;
        confirmToken: string;
        confirmUrl: string;
        emailSent?: boolean;
      }>({
        kind: "loan",
        path: "/ledger/loans",
        body,
        label: input.counterpartyName,
        fallback: {
          id: `offline_${idempotencyKey}`,
          confirmToken: "",
          confirmUrl: "",
        },
      });
    },
    onSuccess: (res) => (res?.offlineQueued ? undefined : refresh()),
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
    mutationFn: (loanId: string) =>
      api<{ ok: boolean; pendingMutualDelete?: boolean; deleteRequestedBy?: string; canUndoUntil?: number }>(
        "DELETE",
        `/ledger/loans/${loanId}`,
      ),
    onSuccess: () => refresh(),
  });
}

export function useConfirmDeleteLoan() {
  return useMutation({
    mutationFn: (loanId: string) => api<{ ok: boolean; status: string }>("POST", `/ledger/loans/${loanId}/confirm-delete`),
    onSuccess: () => refresh(),
  });
}

export function useCancelDeleteLoan() {
  return useMutation({
    mutationFn: (loanId: string) => api<{ ok: boolean; status: string }>("POST", `/ledger/loans/${loanId}/cancel-delete`),
    onSuccess: () => refresh(),
  });
}

export function useShareLoanLink() {
  return useMutation({
    mutationFn: (loanId: string) => api<{ token: string; url: string }>("POST", `/ledger/loans/${loanId}/share-link`),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["publicLinks"] }),
        queryClient.invalidateQueries({ queryKey: ["loan"] }),
      ]),
  });
}

export function useResendLoanConfirm() {
  return useMutation({
    mutationFn: (loanId: string) =>
      api<{ ok: boolean; emailSent: boolean; confirmUrl: string }>("POST", `/ledger/loans/${loanId}/resend`),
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
    queryFn: () =>
      api<PublicPayDetail | PublicLoanDetail | PublicClaimDetail | PublicCollectionDetail>(
        "GET",
        `/public/${encodeURIComponent(token!)}`,
      ),
    enabled: Boolean(token),
    refetchInterval: 8_000,
    retry: 2,
  });
}

export async function uploadPayClaimProof(token: string, file: Blob): Promise<{ key: string }> {
  const form = new FormData();
  form.append("file", file, "proof.jpg");
  const res = await fetch(`${apiBase}/public/${encodeURIComponent(token)}/pay-claim-proof`, {
    method: "POST",
    body: form,
  });
  const data = (await res.json().catch(() => null)) as { key?: string; error?: string } | null;
  if (!res.ok || !data?.key) throw new ApiError(res.status, data?.error ?? "server_error");
  return { key: data.key };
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

// ---------------------------------------------------------------------------
// Phase 5 — Chai Tab, Recurring + Baari, Kitty/Gullak, Presets, Wrap-up
// ---------------------------------------------------------------------------

export function useCreateQuickTab() {
  return useMutation({
    mutationFn: (input: QuickTabInput) =>
      api<{ id: string; tag: string; note: string }>("POST", "/ledger/quick-tab", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? makeIdemKey(),
      }),
    onSuccess: () => refresh(),
  });
}

export function useRecurringBills(tripId: string | undefined) {
  return useQuery({
    queryKey: ["recurring", tripId],
    queryFn: () => api<RecurringBill[]>("GET", `/trips/${tripId}/recurring`),
    enabled: Boolean(tripId),
  });
}

export function useCreateRecurringBill(tripId: string) {
  return useMutation({
    mutationFn: (input: RecurringBillInput) => api<{ id: string }>("POST", `/trips/${tripId}/recurring`, input),
    onSuccess: () => refresh(tripId),
  });
}

export function usePostRecurringBill(tripId?: string) {
  return useMutation({
    mutationFn: ({ id, amount }: { id: string; amount?: number }) =>
      api<{ ok: boolean; expenseId: string }>("POST", `/recurring/${id}/post`, amount ? { amount } : {}),
    onSuccess: () => refresh(tripId),
  });
}

export function useToggleRecurringBill(tripId: string) {
  return useMutation({
    mutationFn: ({ id, paused }: { id: string; paused: boolean }) =>
      api("PATCH", `/recurring/${id}`, { paused }),
    onSuccess: () => refresh(tripId),
  });
}

export function useUpdateRecurringBill(tripId: string) {
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<RecurringBillInput> & { paused?: boolean } }) =>
      api("PATCH", `/recurring/${id}`, patch),
    onSuccess: () => refresh(tripId),
  });
}

export function useDeleteRecurringBill(tripId: string) {
  return useMutation({
    mutationFn: (id: string) => api("DELETE", `/recurring/${id}`),
    onSuccess: () => refresh(tripId),
  });
}

export function useTurnTrackers(tripId: string | undefined) {
  return useQuery({
    queryKey: ["turns", tripId],
    queryFn: () => api<TurnTracker[]>("GET", `/trips/${tripId}/turns`),
    enabled: Boolean(tripId),
  });
}

export function useCreateTurnTracker(tripId: string) {
  return useMutation({
    mutationFn: (input: TurnTrackerInput) => api<{ id: string }>("POST", `/trips/${tripId}/turns`, input),
    onSuccess: () => refresh(tripId),
  });
}

export function useUpdateTurnTracker(tripId: string) {
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<TurnTrackerInput> }) =>
      api("PATCH", `/turns/${id}`, patch),
    onSuccess: () => refresh(tripId),
  });
}

export function useAdvanceTurn(tripId: string) {
  return useMutation({
    mutationFn: (id: string) => api<{ ok: boolean; currentIndex: number; currentMemberId: string }>("POST", `/turns/${id}/next`),
    onSuccess: () => refresh(tripId),
  });
}

export function useDeleteTurnTracker(tripId: string) {
  return useMutation({
    mutationFn: (id: string) => api("DELETE", `/turns/${id}`),
    onSuccess: () => refresh(tripId),
  });
}

export function useKitty(tripId: string | undefined) {
  return useQuery({
    queryKey: ["kitty", tripId],
    queryFn: () => api<KittySummary>("GET", `/trips/${tripId}/kitty`),
    enabled: Boolean(tripId),
  });
}

export function useAddKittyEntry(tripId: string) {
  return useMutation({
    mutationFn: (input: KittyEntryInput) =>
      api<{ id: string }>("POST", `/trips/${tripId}/kitty`, {
        ...input,
        idempotencyKey: input.idempotencyKey ?? makeIdemKey(),
      }),
    onSuccess: () => refresh(tripId),
  });
}

export function useRefundAllKitty(tripId: string) {
  return useMutation({
    mutationFn: (currency?: string) => api("POST", `/trips/${tripId}/kitty/refund-all`, currency ? { currency } : {}),
    onSuccess: () => refresh(tripId),
  });
}

export function useDeleteKittyEntry(tripId: string) {
  return useMutation({
    mutationFn: (id: string) => api("DELETE", `/kitty/${id}`),
    onSuccess: () => refresh(tripId),
  });
}

export function useSavePresets(tripId: string) {
  return useMutation({
    mutationFn: (presets: SplitPreset[]) => api<{ ok: boolean; presets: SplitPreset[] }>("PATCH", `/trips/${tripId}/presets`, { presets }),
    onSuccess: () => refresh(tripId),
  });
}

export function useWrapup(tripId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["wrapup", tripId],
    queryFn: () => api<WrapupSummary>("GET", `/trips/${tripId}/wrapup`),
    enabled: Boolean(tripId) && enabled,
  });
}

// ---------------------------------------------------------------------------
// Final Product Spec Additions
// ---------------------------------------------------------------------------

export function useDeleteMe() {
  return useMutation({
    mutationFn: () => api<{ ok: boolean }>("DELETE", "/me"),
    onSuccess: () => {
      authToken = null;
      try {
        localStorage.removeItem("hisab_auth_token");
      } catch {}
      queryClient.setQueryData(["me"], null);
      queryClient.clear();
    },
  });
}

export function useContacts() {
  return useQuery({
    queryKey: ["contacts"],
    queryFn: () => api<UserContact[]>("GET", "/ledger/contacts"),
  });
}

export function useCreateContact() {
  return useMutation({
    mutationFn: (input: ContactInput) => api<UserContact>("POST", "/ledger/contacts", input),
    onSuccess: () => refresh(),
  });
}

export function useUpdateContact() {
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<ContactInput> }) =>
      api<UserContact>("PATCH", `/ledger/contacts/${id}`, patch),
    onSuccess: () => refresh(),
  });
}

export function useDeleteContact() {
  return useMutation({
    mutationFn: (id: string) => api<{ ok: boolean }>("DELETE", `/ledger/contacts/${id}`),
    onSuccess: () => refresh(),
  });
}

export function useFriendRequests() {
  return useQuery({
    queryKey: ["friendRequests"],
    queryFn: () => api<FriendRequestsFeed>("GET", "/ledger/friend-requests"),
  });
}

export function useCreateFriendRequest() {
  return useMutation({
    mutationFn: (input: ContactInput) =>
      api<{
        id: string;
        contactId: string;
        friendKey: string;
        requestId: string;
        connectionStatus: string;
        inviteUrl: string;
        emailSent: boolean;
      }>("POST", "/ledger/friend-requests", input),
    onSuccess: () => refresh(),
  });
}

export function useAcceptFriendRequest() {
  return useMutation({
    mutationFn: (id: string) =>
      api<{ ok: boolean; status: string; friendKey: string }>("POST", `/ledger/friend-requests/${id}/accept`),
    onSuccess: () => refresh(),
  });
}

export function useDeclineFriendRequest() {
  return useMutation({
    mutationFn: (id: string) =>
      api<{ ok: boolean; status: string; friendKey: string }>("POST", `/ledger/friend-requests/${id}/decline`),
    onSuccess: () => refresh(),
  });
}

export function useCancelFriendRequest() {
  return useMutation({
    mutationFn: (id: string) => api<{ ok: boolean; status: string }>("POST", `/ledger/friend-requests/${id}/cancel`),
    onSuccess: () => refresh(),
  });
}

export function useResendFriendRequest() {
  return useMutation({
    mutationFn: (id: string) =>
      api<{ ok: boolean; inviteUrl: string; emailSent: boolean }>("POST", `/ledger/friend-requests/${id}/resend`),
    onSuccess: () => refresh(),
  });
}

export function usePublicFriendInvite(token: string | undefined) {
  return useQuery({
    queryKey: ["publicFriendInvite", token],
    queryFn: () => api<PublicFriendInviteDetail>("GET", `/public/friend-invite/${token}`),
    enabled: Boolean(token),
    retry: false,
  });
}

export function useRespondFriendInvite(token: string) {
  return useMutation({
    mutationFn: (input: FriendInviteRespondInput) =>
      api<{ ok: boolean; status: "accepted" | "declined"; friendKey: string }>(
        "POST",
        `/ledger/friend-invites/${token}/respond`,
        input,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["publicFriendInvite", token] });
      void refresh();
    },
  });
}

export function useExpenseComments(expenseId: string | undefined) {
  return useQuery({
    queryKey: ["expenseComments", expenseId],
    queryFn: () => api<ExpenseComment[]>("GET", `/expenses/${expenseId}/comments`),
    enabled: Boolean(expenseId),
  });
}

export function useAddExpenseComment(expenseId: string) {
  return useMutation({
    mutationFn: (body: string) => api<ExpenseComment>("POST", `/expenses/${expenseId}/comments`, { body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["expenseComments", expenseId] }),
  });
}

export function useUpdateExpenseComment(expenseId: string) {
  return useMutation({
    mutationFn: ({ commentId, body }: { commentId: string; body: string }) =>
      api<ExpenseComment>("PATCH", `/expenses/${expenseId}/comments/${commentId}`, { body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["expenseComments", expenseId] }),
  });
}

export function useDeleteExpenseComment(expenseId: string) {
  return useMutation({
    mutationFn: (commentId: string) =>
      api<{ ok: boolean }>("DELETE", `/expenses/${expenseId}/comments/${commentId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["expenseComments", expenseId] }),
  });
}

export function useChillarMaaf() {
  return useMutation({
    mutationFn: ({ friendKey, currency, amountMinor, note }: { friendKey: string; currency: string; amountMinor?: number; note?: string }) =>
      api<{ id: string; status: string; requiresOtherConfirmation: boolean; amount: number; currency: string }>(
        "POST",
        `/ledger/friends/${encodeURIComponent(friendKey)}/chillar-maaf`,
        { currency, amountMinor, note, idempotencyKey: makeIdemKey() },
      ),
    onSuccess: () => refresh(),
  });
}

export function useSettleAllFriend() {
  return useMutation({
    mutationFn: ({ friendKey, currency, method, note }: { friendKey: string; currency: string; method?: PaymentMethod; note?: string }) =>
      api<{ ok: boolean; settledGroupCount: number; settledLoanCount: number; netMinor: number }>(
        "POST",
        `/ledger/friends/${encodeURIComponent(friendKey)}/settle-all`,
        { currency, method, note, idempotencyKey: makeIdemKey() },
      ),
    onSuccess: () => refresh(),
  });
}

export function useCreateClaimLink() {
  return useMutation({
    mutationFn: (input: CreateClaimLinkInput) =>
      api<{ session: DishClaimSession; token: string; url: string; expiresAt: number }>("POST", "/ledger/claim-links", input),
    onSuccess: () => refresh(),
  });
}

export function useClaimSessions(tripId?: string) {
  return useQuery({
    queryKey: ["claimSessions", tripId ?? "all"],
    queryFn: () =>
      api<DishClaimSession[]>("GET", tripId ? `/ledger/claim-sessions?tripId=${encodeURIComponent(tripId)}` : "/ledger/claim-sessions"),
  });
}

export function useDeleteClaimSession() {
  return useMutation({
    mutationFn: (id: string) => api<{ ok: boolean }>("DELETE", `/ledger/claim-sessions/${id}`),
    onSuccess: () => refresh(),
  });
}

export function useClaimSession(id: string | undefined) {
  return useQuery({
    queryKey: ["claimSession", id],
    queryFn: () => api<DishClaimSession>("GET", `/ledger/claim-sessions/${id}`),
    enabled: Boolean(id),
    refetchInterval: 4000,
  });
}

export function useLockClaimSession() {
  return useMutation({
    mutationFn: ({ id, paidByMemberId }: { id: string; paidByMemberId?: string }) =>
      api<{ ok: boolean; expenseId: string }>("POST", `/ledger/claim-sessions/${id}/lock`, { paidByMemberId }),
    onSuccess: () => refresh(),
  });
}

export function useSubmitPublicDishClaim(token: string) {
  return useMutation({
    mutationFn: (input: DishClaimSelectInput) =>
      api<{ ok: boolean }>("POST", `/public/${encodeURIComponent(token)}/claim-select`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["publicLink", token] }),
  });
}

export function useCollections() {
  return useQuery({
    queryKey: ["collections"],
    queryFn: () => api<Collection[]>("GET", "/ledger/collections"),
  });
}

export function useCollection(id: string | undefined) {
  return useQuery({
    queryKey: ["collection", id],
    queryFn: () => api<Collection>("GET", `/ledger/collections/${id}`),
    enabled: Boolean(id),
  });
}

export function useCreateCollection() {
  return useMutation({
    mutationFn: (input: CreateCollectionInput) =>
      api<{ collection: Collection; token: string; url: string; expiresAt: number }>("POST", "/ledger/collections", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? makeIdemKey(),
      }),
    onSuccess: () => refresh(),
  });
}

export function useShareCollectionLink() {
  return useMutation({
    mutationFn: (collectionId: string) =>
      api<{ token: string; url: string; expiresAt: number }>("POST", `/ledger/collections/${collectionId}/share-link`),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["publicLinks"] }),
        queryClient.invalidateQueries({ queryKey: ["collection"] }),
      ]),
  });
}

export function useAddCollectionContribution(collectionId: string) {
  return useMutation({
    mutationFn: (input: CollectionContribInput) =>
      api<{ id: string; status: string }>("POST", `/ledger/collections/${collectionId}/contributions`, {
        ...input,
        idempotencyKey: input.idempotencyKey ?? makeIdemKey(),
      }),
    onSuccess: () => refresh(),
  });
}

export function useConfirmCollectionContribution(collectionId: string) {
  return useMutation({
    mutationFn: (contribId: string) =>
      api<{ ok: boolean }>("POST", `/ledger/collections/${collectionId}/contributions/${contribId}/confirm`),
    onSuccess: () => refresh(),
  });
}

export function useRejectCollectionContribution(collectionId: string) {
  return useMutation({
    mutationFn: (contribId: string) =>
      api<{ ok: boolean }>("POST", `/ledger/collections/${collectionId}/contributions/${contribId}/reject`),
    onSuccess: () => refresh(),
  });
}

export function useCloseCollection(collectionId: string) {
  return useMutation({
    mutationFn: () => api<{ ok: boolean; reopenUntil?: number }>("POST", `/ledger/collections/${collectionId}/close`),
    onSuccess: () => refresh(),
  });
}

export function useReopenCollection(collectionId: string) {
  return useMutation({
    mutationFn: () => api<{ ok: boolean }>("POST", `/ledger/collections/${collectionId}/reopen`),
    onSuccess: () => refresh(),
  });
}

export function useDuplicateCollection() {
  return useMutation({
    mutationFn: (collectionId: string) =>
      api<{ id: string; url: string }>("POST", `/ledger/collections/${collectionId}/duplicate`),
    onSuccess: () => refresh(),
  });
}

export function useRestoreCollection() {
  return useMutation({
    mutationFn: (collectionId: string) => api<{ ok: boolean }>("POST", `/ledger/collections/${collectionId}/restore`),
    onSuccess: () => refresh(),
  });
}

export function useUpdateCollectionContribution(collectionId: string) {
  return useMutation({
    mutationFn: (input: {
      contribId: string;
      contributorName?: string;
      amount?: number;
      method?: PaymentMethod;
      note?: string | null;
      reference?: string | null;
    }) => {
      const { contribId, ...body } = input;
      return api<{ ok: boolean }>("PATCH", `/ledger/collections/${collectionId}/contributions/${contribId}`, body);
    },
    onSuccess: () => refresh(),
  });
}

export function useRestoreCollectionContribution(collectionId: string) {
  return useMutation({
    mutationFn: (contribId: string) =>
      api<{ ok: boolean }>("POST", `/ledger/collections/${collectionId}/contributions/${contribId}/restore`),
    onSuccess: () => refresh(),
  });
}

export function useThankCollectionContribution(collectionId: string) {
  return useMutation({
    mutationFn: (contribId: string) =>
      api<{ ok: boolean; sent: boolean }>("POST", `/ledger/collections/${collectionId}/contributions/${contribId}/thank`),
  });
}

export function useAddCollectionInvitees(collectionId: string) {
  return useMutation({
    mutationFn: (invitees: CollectionInviteeInput[]) =>
      api<{ invitees: unknown[] }>("POST", `/ledger/collections/${collectionId}/invitees`, { invitees }),
    onSuccess: () => refresh(),
  });
}

export function useUpdateCollectionInvitee(collectionId: string) {
  return useMutation({
    mutationFn: (input: { inviteeId: string; status?: "invited" | "pledged" | "paid"; pledgeDate?: string | null; name?: string }) => {
      const { inviteeId, ...body } = input;
      return api<{ ok: boolean }>("PATCH", `/ledger/collections/${collectionId}/invitees/${inviteeId}`, body);
    },
    onSuccess: () => refresh(),
  });
}

export function useDeleteCollectionInvitee(collectionId: string) {
  return useMutation({
    mutationFn: (inviteeId: string) =>
      api<{ ok: boolean }>("DELETE", `/ledger/collections/${collectionId}/invitees/${inviteeId}`),
    onSuccess: () => refresh(),
  });
}

export function useRemindCollectionInvitees(collectionId: string) {
  return useMutation({
    mutationFn: (input: { inviteeIds?: string[]; tone?: ReminderTone; shareUrl?: string; lang?: "en" | "hi" }) =>
      api<{ sentCount: number; skippedCapped: number; items: { inviteeId: string; name: string; text: string; whatsappUrl: string }[] }>(
        "POST",
        `/ledger/collections/${collectionId}/remind`,
        input,
      ),
    onSuccess: () => refresh(),
  });
}

export function useSettleCollectionLeftover(collectionId: string) {
  return useMutation({
    mutationFn: (strategy: LeftoverStrategy) =>
      api<{ ok: boolean; strategy: LeftoverStrategy; nextCollectionId?: string; askEachMinor?: number }>(
        "POST",
        `/ledger/collections/${collectionId}/settle-leftover`,
        { strategy },
      ),
    onSuccess: () => refresh(),
  });
}

export function useAddCollectionMember(collectionId: string) {
  return useMutation({
    mutationFn: (input: { email?: string; userId?: string }) =>
      api<{ ok: boolean; userId?: string; name?: string }>("POST", `/ledger/collections/${collectionId}/members`, input),
    onSuccess: () => refresh(),
  });
}

export function useRemoveCollectionMember(collectionId: string) {
  return useMutation({
    mutationFn: (memberId: string) =>
      api<{ ok: boolean }>("DELETE", `/ledger/collections/${collectionId}/members/${memberId}`),
    onSuccess: () => refresh(),
  });
}

export function useSubmitPublicCollectionPledge(token: string) {
  return useMutation({
    mutationFn: (input: { name: string; pledgeDate?: string | null }) =>
      api<{ ok: boolean; id: string; status: string }>("POST", `/public/${encodeURIComponent(token)}/collection-pledge`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["publicLink", token] }),
  });
}

export function useCreateCollectionGroup() {
  return useMutation({
    mutationFn: (collectionId: string) =>
      api<{ tripId: string; created: boolean }>("POST", `/ledger/collections/${collectionId}/create-group`),
    onSuccess: () => refresh(),
  });
}

export function useUpdateCollection(collectionId: string) {
  return useMutation({
    mutationFn: (patch: {
      title?: string;
      description?: string | null;
      occasion?: CollectionOccasion;
      emoji?: string;
      surprise?: boolean;
      startDate?: string | null;
      deadline?: string | null;
      targetAmount?: number | null;
      perHeadAmount?: number | null;
      tripId?: string | null;
    }) => api<{ ok: boolean }>("PATCH", `/ledger/collections/${collectionId}`, patch),
    onSuccess: () => refresh(),
  });
}

export function subscribeRealtimeSync(onEvent?: (ev: SyncEventPayload) => void): () => void {
  if (typeof window === "undefined" || typeof AbortController === "undefined") {
    return () => {};
  }
  let closed = false;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffMs = 3000;
  let sinceTs = Date.now();

  const invalidateForEvent = (ev: SyncEventPayload) => {
    void queryClient.invalidateQueries({ queryKey: ["today"] });
    if (ev.kind === "collection") {
      void queryClient.invalidateQueries({ queryKey: ["collections"] });
      if (ev.resourceId) void queryClient.invalidateQueries({ queryKey: ["collection", ev.resourceId] });
    } else if (ev.kind === "trip") {
      void queryClient.invalidateQueries({ queryKey: ["trips"] });
      if (ev.resourceId) void queryClient.invalidateQueries({ queryKey: ["trip", ev.resourceId] });
      void queryClient.invalidateQueries({ queryKey: ["activity"] });
      void queryClient.invalidateQueries({ queryKey: ["friendLedgers"] });
      void queryClient.invalidateQueries({ queryKey: ["people"] });
      void queryClient.invalidateQueries({ queryKey: ["mySpend"] });
    } else if (ev.kind === "friend") {
      void queryClient.invalidateQueries({ queryKey: ["friendLedgers"] });
      void queryClient.invalidateQueries({ queryKey: ["friendDetail"] });
      void queryClient.invalidateQueries({ queryKey: ["friendRequests"] });
      void queryClient.invalidateQueries({ queryKey: ["people"] });
      void queryClient.invalidateQueries({ queryKey: ["loans"] });
      void queryClient.invalidateQueries({ queryKey: ["quickTabs"] });
      void queryClient.invalidateQueries({ queryKey: ["quickTabSuggestions"] });
      void queryClient.invalidateQueries({ queryKey: ["contacts"] });
      void queryClient.invalidateQueries({ queryKey: ["activity"] });
    } else if (ev.kind === "notification") {
      void queryClient.invalidateQueries({ queryKey: ["collections"] });
      void queryClient.invalidateQueries({ queryKey: ["trips"] });
      void queryClient.invalidateQueries({ queryKey: ["friendLedgers"] });
      void queryClient.invalidateQueries({ queryKey: ["activity"] });
    }
    onEvent?.(ev);
  };

  const poll = async () => {
    if (closed) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      retryTimer = setTimeout(() => void poll(), 4000);
      return;
    }
    controller = new AbortController();
    let delay = 250;
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`${apiBase}/events/poll?since=${sinceTs}`, {
        headers,
        credentials: "include",
        signal: controller.signal,
      });
      if (res.status === 401) {
        closed = true;
        return;
      }
      if (!res.ok) throw new Error(`Poll status ${res.status}`);
      backoffMs = 3000;
      const data = (await res.json()) as { ts?: number; events?: SyncEventPayload[] };
      if (typeof data.ts === "number" && data.ts > sinceTs) sinceTs = data.ts;
      for (const ev of data.events ?? []) {
        invalidateForEvent(ev);
      }
    } catch {
      delay = backoffMs;
      backoffMs = Math.min(backoffMs * 2, 20_000);
    }
    if (!closed) {
      retryTimer = setTimeout(() => {
        void poll();
      }, delay);
    }
  };

  const onVisChange = () => {
    if (document.visibilityState === "visible" && !closed) {
      if (retryTimer) clearTimeout(retryTimer);
      controller?.abort();
      void poll();
    }
  };
  document.addEventListener("visibilitychange", onVisChange);

  void poll();
  return () => {
    closed = true;
    document.removeEventListener("visibilitychange", onVisChange);
    if (retryTimer) clearTimeout(retryTimer);
    controller?.abort();
  };
}

export function useDeleteCollection() {
  return useMutation({
    mutationFn: (collectionId: string) => api<{ ok: boolean }>("DELETE", `/ledger/collections/${collectionId}`),
    onSuccess: () => refresh(),
  });
}

export function useDeleteCollectionContribution(collectionId: string) {
  return useMutation({
    mutationFn: (contribId: string) =>
      api<{ ok: boolean }>("DELETE", `/ledger/collections/${collectionId}/contributions/${contribId}`),
    onSuccess: () => refresh(),
  });
}

export function useSubmitPublicCollectionPay(token: string) {
  return useMutation({
    mutationFn: (input: CollectionContribInput) =>
      api<{ id: string; status: string }>("POST", `/public/${encodeURIComponent(token)}/collection-pay`, {
        ...input,
        idempotencyKey: input.idempotencyKey ?? makeIdemKey(),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["publicLink", token] }),
  });
}

export function useMoveOutMember(tripId: string) {
  return useMutation({
    mutationFn: (input: { memberId: string; monthlyRentMinor?: number; stayDays?: number; daysInMonth?: number; settleNow?: boolean; method?: PaymentMethod }) =>
      api<MoveOutResult>("POST", `/trips/${tripId}/move-out`, input),
    onSuccess: () => refresh(tripId),
  });
}

export function useImportSplitwise() {
  return useMutation({
    mutationFn: (input: { name?: string; currency?: string; type?: GroupType; csv: string }) =>
      api<{ tripId: string; importedCount: number; memberCount: number }>("POST", "/trips/import-splitwise", input),
    onSuccess: () => refresh(),
  });
}

export function useBatchImportSms() {
  return useMutation({
    mutationFn: (input: SmsBatchImportInput) =>
      api<SmsBatchImportResult>("POST", "/ledger/sms-batch-import", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? makeIdemKey(),
      }),
    onSuccess: () => refresh(),
  });
}

export function useMySpend(currency?: string) {
  const qs = currency ? `?currency=${encodeURIComponent(currency)}` : "";
  return useQuery({
    queryKey: ["mySpend", currency ?? ""],
    queryFn: () => api<MySpendSummary>("GET", `/ledger/my-spend${qs}`),
  });
}

export async function downloadMySpendCsv(month?: string): Promise<Blob> {
  const headers: Record<string, string> = {};
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const qs = month ? `?month=${encodeURIComponent(month)}` : "";
  const res = await fetch(`${apiBase}/ledger/my-spend/csv${qs}`, {
    credentials: "include",
    headers,
  });
  if (!res.ok) throw new ApiError(res.status, "spend_csv_download_failed");
  return res.blob();
}

export async function downloadAccountExport(format: "csv" | "json"): Promise<Blob> {
  const headers: Record<string, string> = {};
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const res = await fetch(`${apiBase}/ledger/export?format=${format}`, {
    credentials: "include",
    headers,
  });
  if (!res.ok) throw new ApiError(res.status, "export_download_failed");
  return res.blob();
}

// ---------------------------------------------------------------------------
// People / Upgraded Friend Detail Hooks
// ---------------------------------------------------------------------------

export function usePeopleSummary(friendKey: string | undefined) {
  return useQuery({
    queryKey: ["people", "summary", friendKey],
    queryFn: () => api<PeopleSummary>("GET", `/people/${encodeURIComponent(friendKey!)}/summary`),
    enabled: Boolean(friendKey),
  });
}

export function usePeopleBreakdown(friendKey: string | undefined) {
  return useQuery({
    queryKey: ["people", "breakdown", friendKey],
    queryFn: () => api<PeopleBreakdownItem[]>("GET", `/people/${encodeURIComponent(friendKey!)}/breakdown`),
    enabled: Boolean(friendKey),
  });
}

export function usePeopleActivity(
  friendKey: string | undefined,
  opts?: { cursor?: string; q?: string; type?: string; limit?: number },
) {
  const qs = new URLSearchParams();
  if (opts?.cursor) qs.set("cursor", opts.cursor);
  if (opts?.q) qs.set("q", opts.q);
  if (opts?.type && opts.type !== "all") qs.set("type", opts.type);
  if (opts?.limit) qs.set("limit", String(opts.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return useQuery({
    queryKey: ["people", "activity", friendKey, opts?.cursor ?? "", opts?.q ?? "", opts?.type ?? "all"],
    queryFn: () =>
      api<{ items: PeopleActivityItem[]; nextCursor: string | null; totalCount: number }>(
        "GET",
        `/people/${encodeURIComponent(friendKey!)}/activity${suffix}`,
      ),
    enabled: Boolean(friendKey),
  });
}

export function usePeopleUdhaar(friendKey: string | undefined) {
  return useQuery({
    queryKey: ["people", "udhaar", friendKey],
    queryFn: () => api<PeopleUdhaarItem[]>("GET", `/people/${encodeURIComponent(friendKey!)}/udhaar`),
    enabled: Boolean(friendKey),
  });
}

export function usePeopleSettle(friendKey: string) {
  return useMutation({
    mutationFn: (input: PeopleSettleInput) =>
      api<{ ok: boolean; mode: string; currency: string; settledMinor: number; settlementIds: string[]; repaymentIds: string[] }>(
        "POST",
        `/people/${encodeURIComponent(friendKey)}/settle`,
        { ...input, idempotencyKey: input.idempotencyKey ?? makeIdemKey() },
      ),
    onSuccess: () => refresh(),
  });
}

export function usePeopleNudge(friendKey: string) {
  return useMutation({
    mutationFn: (input: PeopleNudgeInput) =>
      api<{
        ok: boolean;
        id?: string;
        message?: string;
        whatsappUrl?: string;
        smsUrl?: string;
        payLink?: string | null;
        lastNudgedAt?: number;
        nudgeCount7d?: number;
        remaining7d?: number;
        scheduled?: boolean;
      }>("POST", `/people/${encodeURIComponent(friendKey)}/nudge`, input),
    onSuccess: () => refresh(),
  });
}

export function usePeoplePatch(friendKey: string) {
  return useMutation({
    mutationFn: (patch: PeoplePatchInput) =>
      api<{ ok: boolean }>("PATCH", `/people/${encodeURIComponent(friendKey)}`, patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: ["people", "summary", friendKey] });
      const prev = queryClient.getQueryData<PeopleSummary>(["people", "summary", friendKey]);
      if (prev) {
        queryClient.setQueryData<PeopleSummary>(["people", "summary", friendKey], {
          ...prev,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.email !== undefined ? { email: patch.email } : {}),
          ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
          ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
          ...(patch.muted !== undefined ? { muted: patch.muted } : {}),
          ...(patch.note !== undefined ? { note: patch.note } : {}),
          ...(patch.baariDismissedUntil !== undefined
            ? { baariDismissedUntil: patch.baariDismissedUntil, baari: null }
            : {}),
        });
      }
      return { prev };
    },
    onError: (_err, _patch, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(["people", "summary", friendKey], ctx.prev);
    },
    onSettled: () => refresh(),
  });
}

export function usePeopleRemove() {
  return useMutation({
    mutationFn: (friendKey: string) =>
      api<{ ok: boolean }>("DELETE", `/people/${encodeURIComponent(friendKey)}`),
    onSuccess: () => refresh(),
  });
}

export function usePeopleBaariApply(friendKey: string) {
  return useMutation({
    mutationFn: (input: PeopleBaariApplyInput) =>
      api<{ ok: boolean; kind: "expense" | "chai"; id: string; tripId?: string }>(
        "POST",
        `/people/${encodeURIComponent(friendKey)}/baari-apply`,
        { ...input, idempotencyKey: input.idempotencyKey ?? makeIdemKey() },
      ),
    onSuccess: () => refresh(),
  });
}

export function useDeletePeopleActivity(friendKey: string) {
  return useMutation({
    mutationFn: (itemId: string) =>
      api<{ ok: boolean; undoUntil: number }>(
        "DELETE",
        `/people/${encodeURIComponent(friendKey)}/activity/${encodeURIComponent(itemId)}`,
      ),
    onSuccess: () => refresh(),
  });
}

export function useRestorePeopleActivity(friendKey: string) {
  return useMutation({
    mutationFn: (itemId: string) =>
      api<{ ok: boolean }>(
        "POST",
        `/people/${encodeURIComponent(friendKey)}/activity/${encodeURIComponent(itemId)}/restore`,
      ),
    onSuccess: () => refresh(),
  });
}

export async function downloadPeopleStatement(friendKey: string, format: "csv" | "pdf"): Promise<Blob> {
  const headers: Record<string, string> = {};
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const res = await fetch(
    `${apiBase}/people/${encodeURIComponent(friendKey)}/statement?format=${format}`,
    { credentials: "include", headers },
  );
  if (!res.ok) throw new ApiError(res.status, "statement_download_failed");
  return res.blob();
}

// ---------------------------------------------------------------------------
// Quick Tab (Final Spec) Hooks & Offline Queue
// ---------------------------------------------------------------------------

const QUICK_TAB_QUEUE_KEY = "hisab_quick_tab_offline_queue_v1";

export interface QueuedQuickTab {
  localId: string;
  idempotencyKey: string;
  payload: QuickTabCreatePayload;
  friendNames: string[];
  createdAt: number;
}

type QueueListener = (items: QueuedQuickTab[]) => void;
const queueListeners = new Set<QueueListener>();

export function getQueuedQuickTabs(): QueuedQuickTab[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(QUICK_TAB_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QueuedQuickTab[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveQueuedQuickTabs(items: QueuedQuickTab[]) {
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(QUICK_TAB_QUEUE_KEY, JSON.stringify(items));
    } catch {}
  }
  for (const fn of queueListeners) fn(items);
}

export function subscribeOfflineQuickTabs(listener: QueueListener): () => void {
  queueListeners.add(listener);
  return () => {
    queueListeners.delete(listener);
  };
}

export function enqueueOfflineQuickTab(
  payload: QuickTabCreatePayload,
  friendNames: string[],
): QueuedQuickTab {
  const idempotencyKey = payload.idempotencyKey ?? makeIdemKey();
  const item: QueuedQuickTab = {
    localId: makeIdemKey(),
    idempotencyKey,
    payload: { ...payload, idempotencyKey },
    friendNames,
    createdAt: Date.now(),
  };
  const next = [...getQueuedQuickTabs(), item];
  saveQueuedQuickTabs(next);
  return item;
}

let flushInFlight: Promise<{ synced: number; failed: number }> | null = null;

export async function flushOfflineQuickTabs(): Promise<{ synced: number; failed: number }> {
  if (flushInFlight) return flushInFlight;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { synced: 0, failed: getQueuedQuickTabs().length };
  }
  const initial = getQueuedQuickTabs();
  if (initial.length === 0) return { synced: 0, failed: 0 };

  flushInFlight = (async () => {
    let synced = 0;
    let failed = 0;
    let remaining = [...getQueuedQuickTabs()];

    while (remaining.length > 0) {
      const next = remaining[0]!;
      try {
        await api<QuickTabCreateResponse>("POST", "/quick-tabs", {
          ...next.payload,
          idempotencyKey: next.idempotencyKey,
        });
        remaining = remaining.slice(1);
        saveQueuedQuickTabs(remaining);
        synced += 1;
      } catch (err) {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          // Permanent validation/ownership rejection — drop poisoned item so queue doesn't wedge forever
          remaining = remaining.slice(1);
          saveQueuedQuickTabs(remaining);
          failed += 1;
        } else {
          failed += remaining.length;
          break;
        }
      }
    }

    if (synced > 0) {
      await refresh();
    }
    return { synced, failed };
  })().finally(() => {
    flushInFlight = null;
  });

  return flushInFlight;
}

export function useQuickTabs(opts?: { friendId?: string; cursor?: string; limit?: number; enabled?: boolean }) {
  const qs = new URLSearchParams();
  if (opts?.friendId) qs.set("friendId", opts.friendId);
  if (opts?.cursor) qs.set("cursor", opts.cursor);
  if (opts?.limit) qs.set("limit", String(opts.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return useQuery({
    queryKey: ["quickTabs", opts?.friendId ?? "", opts?.cursor ?? "", opts?.limit ?? 20],
    queryFn: () =>
      api<{ items: QuickTabRecord[]; nextCursor: string | null; totalCount: number }>("GET", `/quick-tabs${suffix}`),
    enabled: opts?.enabled ?? true,
  });
}

export function useQuickTabSuggestions(opts?: {
  friendId?: string;
  category?: QuickTabCategory;
  currency?: string;
  enabled?: boolean;
}) {
  const qs = new URLSearchParams();
  if (opts?.friendId) qs.set("friendId", opts.friendId);
  if (opts?.category) qs.set("category", opts.category);
  if (opts?.currency) qs.set("currency", opts.currency);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return useQuery({
    queryKey: ["quickTabSuggestions", opts?.friendId ?? "", opts?.category ?? "", opts?.currency ?? ""],
    queryFn: () => api<QuickTabSuggestions>("GET", `/quick-tabs/suggestions${suffix}`),
    enabled: opts?.enabled ?? true,
  });
}

export function previewQuickTab(input: QuickTabPreviewPayload): Promise<QuickTabPreviewResponse> {
  return api<QuickTabPreviewResponse>("POST", "/quick-tabs/preview", input);
}

export function useCreateQuickTabV2() {
  return useMutation({
    mutationFn: (input: QuickTabCreatePayload) =>
      api<QuickTabCreateResponse>("POST", "/quick-tabs", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? makeIdemKey(),
      }),
    onSuccess: () => refresh(),
  });
}

export function useUpdateQuickTab() {
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: QuickTabPatchPayload }) =>
      api<QuickTabRecord>("PATCH", `/quick-tabs/${encodeURIComponent(id)}`, patch),
    onSuccess: () => refresh(),
  });
}

export function useDeleteQuickTab() {
  return useMutation({
    mutationFn: (id: string) => api<{ ok: boolean; undoUntil: number }>("DELETE", `/quick-tabs/${encodeURIComponent(id)}`),
    onSuccess: () => refresh(),
  });
}

export function useDeleteQuickTabEntry() {
  return useMutation({
    mutationFn: ({ quickTabId, entryId }: { quickTabId: string; entryId: string }) =>
      api<{ ok: boolean; undoUntil: number }>(
        "DELETE",
        `/quick-tabs/${encodeURIComponent(quickTabId)}/entries/${encodeURIComponent(entryId)}`,
      ),
    onSuccess: () => refresh(),
  });
}

export function useRestoreQuickTab() {
  return useMutation({
    mutationFn: (id: string) => api<{ ok: boolean }>("POST", `/quick-tabs/${encodeURIComponent(id)}/restore`, {}),
    onSuccess: () => refresh(),
  });
}

export function useDisputeQuickTabEntry() {
  return useMutation({
    mutationFn: ({ quickTabId, entryId, reason }: { quickTabId: string; entryId: string; reason?: string | null }) =>
      api<{ ok: boolean; disputeStatus: string; disputedAt: number }>(
        "POST",
        `/quick-tabs/${encodeURIComponent(quickTabId)}/entries/${encodeURIComponent(entryId)}/dispute`,
        { reason: reason ?? null },
      ),
    onSuccess: () => refresh(),
  });
}

// ---------------------------------------------------------------------------
// General Offline Mutation Queue (Expenses, Settlements, Udhaar Loans)
// ---------------------------------------------------------------------------

const OFFLINE_MUTATION_QUEUE_KEY = "hisab_offline_mutations_v1";

export type QueuedMutationKind = "expense" | "settlement" | "loan";
export type QueuedMutationMethod = "POST" | "PUT" | "PATCH" | "DELETE";

export interface QueuedMutation {
  localId: string;
  idempotencyKey: string;
  kind: QueuedMutationKind;
  method?: QueuedMutationMethod;
  path: string;
  payload: Record<string, unknown>;
  label?: string;
  status?: "pending" | "failed";
  lastError?: string | null;
  createdAt: number;
}

type OfflineMutationListener = (items: QueuedMutation[]) => void;
const offlineMutationListeners = new Set<OfflineMutationListener>();

export function getQueuedMutations(): QueuedMutation[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(OFFLINE_MUTATION_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QueuedMutation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveQueuedMutations(items: QueuedMutation[]) {
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(OFFLINE_MUTATION_QUEUE_KEY, JSON.stringify(items));
    } catch {}
  }
  for (const fn of offlineMutationListeners) fn(items);
}

export function subscribeOfflineMutations(listener: OfflineMutationListener): () => void {
  offlineMutationListeners.add(listener);
  return () => {
    offlineMutationListeners.delete(listener);
  };
}

export function enqueueOfflineMutation(input: {
  kind: QueuedMutationKind;
  method?: QueuedMutationMethod;
  path: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  label?: string;
}): QueuedMutation {
  const idempotencyKey = input.idempotencyKey ?? makeIdemKey();
  const item: QueuedMutation = {
    localId: makeIdemKey(),
    idempotencyKey,
    kind: input.kind,
    method: input.method ?? "POST",
    path: input.path,
    payload: { ...input.payload, idempotencyKey },
    label: input.label,
    status: "pending",
    lastError: null,
    createdAt: Date.now(),
  };
  const next = [...getQueuedMutations(), item];
  saveQueuedMutations(next);
  return item;
}

async function mutateWithOfflineQueue<T>(opts: {
  method?: QueuedMutationMethod;
  kind: QueuedMutationKind;
  path: string;
  body: Record<string, unknown> & { idempotencyKey: string };
  label?: string;
  fallback: T;
}): Promise<T & { offlineQueued?: boolean }> {
  const method = opts.method ?? "POST";
  try {
    return await api<T & { offlineQueued?: boolean }>(method, opts.path, method === "DELETE" ? undefined : opts.body);
  } catch (err) {
    if (err instanceof ApiError && err.code === "offline") {
      enqueueOfflineMutation({
        kind: opts.kind,
        method,
        path: opts.path,
        payload: opts.body,
        idempotencyKey: opts.body.idempotencyKey,
        label: opts.label,
      });
      return { ...opts.fallback, offlineQueued: true };
    }
    throw err;
  }
}

const postWithOfflineQueue = <T>(opts: {
  kind: QueuedMutationKind;
  path: string;
  body: Record<string, unknown> & { idempotencyKey: string };
  label?: string;
  fallback: T;
}) => mutateWithOfflineQueue({ ...opts, method: "POST" });

async function resolvePendingOfflineBlobs(item: QueuedMutation): Promise<Record<string, unknown>> {
  let payload = { ...item.payload };
  for (const field of ["receiptKey", "proofKey"] as const) {
    const val = payload[field];
    if (typeof val === "string" && isOfflineBlobKey(val)) {
      const blob = await getOfflineBlob(val);
      if (blob) {
        const { r2Key } = await uploadReceipt(blob);
        payload = { ...payload, [field]: r2Key };
        await deleteOfflineBlob(val);
      } else {
        payload = { ...payload, [field]: null };
      }
    }
  }
  return payload;
}

export async function discardOfflineMutation(localId: string): Promise<void> {
  const list = getQueuedMutations();
  const target = list.find((it) => it.localId === localId);
  if (target) {
    for (const field of ["receiptKey", "proofKey"] as const) {
      const val = target.payload[field];
      if (typeof val === "string" && isOfflineBlobKey(val)) {
        await deleteOfflineBlob(val);
      }
    }
  }
  saveQueuedMutations(list.filter((it) => it.localId !== localId));
}

export function markMutationForRetry(localId: string): void {
  saveQueuedMutations(
    getQueuedMutations().map((it) => (it.localId === localId ? { ...it, status: "pending", lastError: null } : it)),
  );
}

let mutationFlushInFlight: Promise<{ synced: number; failed: number }> | null = null;

export async function flushOfflineMutations(opts?: { includeFailed?: boolean }): Promise<{ synced: number; failed: number }> {
  if (mutationFlushInFlight) return mutationFlushInFlight;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { synced: 0, failed: getQueuedMutations().length };
  }
  const initial = getQueuedMutations();
  if (initial.length === 0) return { synced: 0, failed: 0 };

  mutationFlushInFlight = (async () => {
    let synced = 0;
    let failed = 0;
    let queue = getQueuedMutations().map((it) =>
      opts?.includeFailed && it.status === "failed" ? { ...it, status: "pending" as const, lastError: null } : it,
    );
    if (opts?.includeFailed) saveQueuedMutations(queue);

    const processedIds = new Set<string>();
    while (true) {
      const next = queue.find((it) => !processedIds.has(it.localId) && it.status !== "failed");
      if (!next) break;
      processedIds.add(next.localId);
      const method = next.method ?? "POST";
      try {
        const resolvedPayload = method === "DELETE" ? undefined : await resolvePendingOfflineBlobs(next);
        if (resolvedPayload && resolvedPayload !== next.payload) {
          queue = queue.map((it) => (it.localId === next.localId ? { ...it, payload: resolvedPayload } : it));
          saveQueuedMutations(queue);
        }
        await api(
          method,
          next.path,
          method === "DELETE" ? undefined : { ...resolvedPayload, idempotencyKey: next.idempotencyKey },
        );
        queue = queue.filter((it) => it.localId !== next.localId);
        saveQueuedMutations(queue);
        synced += 1;
      } catch (err) {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          queue = queue.map((it) =>
            it.localId === next.localId
              ? { ...it, status: "failed" as const, lastError: err.code || `http_${err.status}` }
              : it,
          );
          saveQueuedMutations(queue);
          failed += 1;
        } else {
          failed += queue.filter((it) => it.status !== "failed").length;
          break;
        }
      }
    }

    if (synced > 0) {
      await refresh();
    }
    return { synced, failed };
  })().finally(() => {
    mutationFlushInFlight = null;
  });

  return mutationFlushInFlight;
}

export async function retryOfflineMutation(localId: string): Promise<{ synced: number; failed: number }> {
  markMutationForRetry(localId);
  return flushOfflineMutations();
}



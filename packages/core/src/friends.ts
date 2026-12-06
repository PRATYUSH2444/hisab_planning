import { netBalances, pairwiseDebts, simplifyDebts, type LedgerExpense, type LedgerPayment } from "./simplify";

export interface FriendIdentityInput {
  userId?: string | null;
  email?: string | null;
  name: string;
}

export function canonicalFriendKey(
  identity: FriendIdentityInput,
  emailToUserId?: ReadonlyMap<string, string>,
): string {
  const emailNorm = identity.email ? identity.email.trim().toLowerCase() : null;
  const resolvedUserId = identity.userId ?? (emailNorm ? emailToUserId?.get(emailNorm) ?? null : null);
  if (resolvedUserId) return `u:${resolvedUserId}`;
  if (emailNorm) return `e:${emailNorm}`;
  return `n:${identity.name.trim().toLowerCase()}`;
}

export interface GroupLedgerMember {
  id: string;
  userId: string | null;
  email: string | null;
  name: string;
  avatar?: string | null;
  upiId?: string | null;
}

export interface GroupLedgerInput {
  id: string;
  name: string;
  simplify: boolean;
  isDirect?: boolean;
  members: GroupLedgerMember[];
  expenses: Array<{
    currency: string;
    shares: Array<{ memberId: string; paid: number; owed: number }>;
  }>;
  settlements: Array<{
    currency: string;
    from: string;
    to: string;
    amount: number;
  }>;
}

export interface LoanLedgerInput {
  id: string;
  lenderUserId: string | null;
  borrowerUserId: string | null;
  lenderName: string;
  borrowerName: string;
  lenderEmail: string | null;
  borrowerEmail: string | null;
  currency: string;
  principal: number;
  repaidMinor: number;
  forgivenMinor: number;
  note: string | null;
  dueDate: string | null;
  confirmedByCounterparty: boolean;
  status: string;
  tag?: string | null;
}

export interface ComputedLoanMetrics {
  remainingMinor: number;
  settled: boolean;
  overpaidMinor: number;
}

export function computeLoanMetrics(input: {
  principal: number;
  repaidMinor: number;
  forgivenMinor: number;
}): ComputedLoanMetrics {
  const applied = Math.max(0, input.repaidMinor) + Math.max(0, input.forgivenMinor);
  const remainingMinor = Math.max(0, input.principal - applied);
  const overpaidMinor = Math.max(0, applied - input.principal);
  return {
    remainingMinor,
    settled: remainingMinor === 0 && input.principal > 0,
    overpaidMinor,
  };
}

export interface AggregatedFriendGroupItem {
  tripId: string;
  tripName: string;
  isDirect?: boolean;
  currency: string;
  netMinor: number;
  myMemberId: string;
  friendMemberId: string;
}

export interface AggregatedFriendLoanItem {
  loanId: string;
  currency: string;
  netMinor: number;
  note: string | null;
  dueDate: string | null;
  confirmed: boolean;
  status: string;
  tag?: string | null;
}

export interface AggregatedFriendLedger {
  friendKey: string;
  name: string;
  email: string | null;
  userId: string | null;
  avatar: string | null;
  upiId: string | null;
  nets: Record<string, number>;
  groupIds: string[];
  groups: AggregatedFriendGroupItem[];
  loans: AggregatedFriendLoanItem[];
  confirmedLoanCount: number;
  unconfirmedLoanCount: number;
}

export function aggregateFriendLedgers(params: {
  viewerUserId: string;
  viewerEmail?: string | null;
  groups: GroupLedgerInput[];
  loans: LoanLedgerInput[];
  emailToUserId?: ReadonlyMap<string, string>;
}): AggregatedFriendLedger[] {
  const map = new Map<string, AggregatedFriendLedger>();

  const ensureFriend = (
    key: string,
    info: {
      name: string;
      email?: string | null;
      userId?: string | null;
      avatar?: string | null;
      upiId?: string | null;
    },
  ): AggregatedFriendLedger => {
    let entry = map.get(key);
    if (!entry) {
      entry = {
        friendKey: key,
        name: info.name,
        email: info.email ?? null,
        userId: info.userId ?? null,
        avatar: info.avatar ?? null,
        upiId: info.upiId ?? null,
        nets: {},
        groupIds: [],
        groups: [],
        loans: [],
        confirmedLoanCount: 0,
        unconfirmedLoanCount: 0,
      };
      map.set(key, entry);
    } else {
      if (!entry.userId && info.userId) entry.userId = info.userId;
      if (!entry.email && info.email) entry.email = info.email;
      if (!entry.avatar && info.avatar) entry.avatar = info.avatar;
      if (!entry.upiId && info.upiId) entry.upiId = info.upiId;
      if (info.userId && info.name) entry.name = info.name;
    }
    return entry;
  };

  for (const group of params.groups) {
    const myMember = group.members.find((m) => m.userId === params.viewerUserId);
    if (!myMember) continue;

    const memberById = new Map<string, GroupLedgerMember>();
    for (const m of group.members) {
      memberById.set(m.id, m);
      if (m.id !== myMember.id) {
        const key = canonicalFriendKey(m, params.emailToUserId);
        const f = ensureFriend(key, m);
        if (!f.groupIds.includes(group.id)) f.groupIds.push(group.id);
      }
    }

    const currencies = new Set<string>();
    for (const e of group.expenses) currencies.add(e.currency);
    for (const s of group.settlements) currencies.add(s.currency);

    for (const currency of currencies) {
      const ledgerExpenses: LedgerExpense[] = [];
      for (const e of group.expenses) {
        if (e.currency !== currency) continue;
        const paid: Record<string, number> = {};
        const owed: Record<string, number> = {};
        for (const sh of e.shares) {
          paid[sh.memberId] = (paid[sh.memberId] ?? 0) + sh.paid;
          owed[sh.memberId] = (owed[sh.memberId] ?? 0) + sh.owed;
        }
        ledgerExpenses.push({ paid, owed });
      }
      const ledgerPayments: LedgerPayment[] = group.settlements
        .filter((s) => s.currency === currency)
        .map((s) => ({ from: s.from, to: s.to, amount: s.amount }));

      const transfers = group.simplify
        ? simplifyDebts(netBalances(ledgerExpenses, ledgerPayments))
        : pairwiseDebts(ledgerExpenses, ledgerPayments);

      for (const t of transfers) {
        if (t.amount === 0) continue;
        if (t.to === myMember.id) {
          const other = memberById.get(t.from);
          if (!other) continue;
          const key = canonicalFriendKey(other, params.emailToUserId);
          const f = ensureFriend(key, other);
          f.nets[currency] = (f.nets[currency] ?? 0) + t.amount;
          f.groups.push({
            tripId: group.id,
            tripName: group.name,
            isDirect: group.isDirect,
            currency,
            netMinor: t.amount,
            myMemberId: myMember.id,
            friendMemberId: other.id,
          });
        } else if (t.from === myMember.id) {
          const other = memberById.get(t.to);
          if (!other) continue;
          const key = canonicalFriendKey(other, params.emailToUserId);
          const f = ensureFriend(key, other);
          f.nets[currency] = (f.nets[currency] ?? 0) - t.amount;
          f.groups.push({
            tripId: group.id,
            tripName: group.name,
            isDirect: group.isDirect,
            currency,
            netMinor: -t.amount,
            myMemberId: myMember.id,
            friendMemberId: other.id,
          });
        }
      }
    }
  }

  const viewerEmailNorm = params.viewerEmail?.trim().toLowerCase() ?? null;
  for (const loan of params.loans) {
    if (loan.status === "deleted" || loan.status === "rejected") continue;

    const viewerIsLender =
      loan.lenderUserId === params.viewerUserId ||
      (Boolean(viewerEmailNorm) && loan.lenderEmail?.toLowerCase() === viewerEmailNorm);
    const viewerIsBorrower =
      loan.borrowerUserId === params.viewerUserId ||
      (Boolean(viewerEmailNorm) && loan.borrowerEmail?.toLowerCase() === viewerEmailNorm);

    if (!viewerIsLender && !viewerIsBorrower) continue;

    const counterparty = viewerIsLender
      ? {
          userId: loan.borrowerUserId,
          email: loan.borrowerEmail,
          name: loan.borrowerName,
        }
      : {
          userId: loan.lenderUserId,
          email: loan.lenderEmail,
          name: loan.lenderName,
        };

    const key = canonicalFriendKey(counterparty, params.emailToUserId);
    const f = ensureFriend(key, counterparty);
    const { remainingMinor } = computeLoanMetrics({
      principal: loan.principal,
      repaidMinor: loan.repaidMinor,
      forgivenMinor: loan.forgivenMinor,
    });
    const signedRemaining = viewerIsLender ? remainingMinor : -remainingMinor;

    if (loan.confirmedByCounterparty) {
      f.confirmedLoanCount += 1;
      if (signedRemaining !== 0) {
        f.nets[loan.currency] = (f.nets[loan.currency] ?? 0) + signedRemaining;
      }
    } else {
      f.unconfirmedLoanCount += 1;
    }

    f.loans.push({
      loanId: loan.id,
      currency: loan.currency,
      netMinor: signedRemaining,
      note: loan.note,
      dueDate: loan.dueDate,
      confirmed: loan.confirmedByCounterparty,
      status: loan.status,
      tag: loan.tag ?? null,
    });
  }

  // Strip zero currency entries so UI checks stay clean
  const result: AggregatedFriendLedger[] = [];
  for (const friend of map.values()) {
    const nonZeroNets: Record<string, number> = {};
    for (const [curr, val] of Object.entries(friend.nets)) {
      if (val !== 0) nonZeroNets[curr] = val;
    }
    friend.nets = nonZeroNets;
    result.push(friend);
  }

  return result;
}

export function advanceRecurringDate(
  isoDate: string,
  cadence: "weekly" | "monthly",
  dayOfPeriod: number,
): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const base = new Date(Date.UTC(y!, m! - 1, d!));
  if (cadence === "weekly") {
    base.setUTCDate(base.getUTCDate() + 7);
    return base.toISOString().slice(0, 10);
  }
  const targetMonth = base.getUTCMonth() + 1;
  const targetYear = base.getUTCFullYear() + Math.floor(targetMonth / 12);
  const normMonth = targetMonth % 12;
  const maxDaysInMonth = new Date(Date.UTC(targetYear, normMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(Math.max(1, dayOfPeriod || d!), maxDaysInMonth);
  return new Date(Date.UTC(targetYear, normMonth, clampedDay)).toISOString().slice(0, 10);
}

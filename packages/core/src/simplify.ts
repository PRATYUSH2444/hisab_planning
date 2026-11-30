export type UserId = string;

export interface LedgerExpense {
  paid: Record<UserId, number>;
  owed: Record<UserId, number>;
}

export interface LedgerPayment {
  from: UserId;
  to: UserId;
  amount: number;
}

export interface Transfer {
  from: UserId;
  to: UserId;
  amount: number;
}

export function netBalances(
  expenses: LedgerExpense[],
  payments: LedgerPayment[],
): Map<UserId, number> {
  const net = new Map<UserId, number>();
  const add = (id: UserId, v: number) => net.set(id, (net.get(id) ?? 0) + v);
  for (const e of expenses) {
    for (const [id, v] of Object.entries(e.paid)) add(id, v);
    for (const [id, v] of Object.entries(e.owed)) add(id, -v);
  }
  for (const p of payments) {
    add(p.from, p.amount);
    add(p.to, -p.amount);
  }
  return net;
}

export function simplifyDebts(net: Map<UserId, number>): Transfer[] {
  const byAmountThenId = (a: [UserId, number], b: [UserId, number]) =>
    b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

  const creditors = [...net].filter(([, v]) => v > 0);
  const debtors = [...net].filter(([, v]) => v < 0).map(([id, v]) => [id, -v] as [UserId, number]);
  const transfers: Transfer[] = [];

  while (creditors.length > 0 && debtors.length > 0) {
    creditors.sort(byAmountThenId);
    debtors.sort(byAmountThenId);
    const c = creditors[0]!;
    const d = debtors[0]!;
    const amount = Math.min(c[1], d[1]);
    transfers.push({ from: d[0], to: c[0], amount });
    c[1] -= amount;
    d[1] -= amount;
    if (c[1] === 0) creditors.shift();
    if (d[1] === 0) debtors.shift();
  }
  return transfers;
}

export function pairwiseDebts(expenses: LedgerExpense[], payments: LedgerPayment[]): Transfer[] {
  const owes = new Map<string, number>();
  const add = (from: UserId, to: UserId, amount: number) => {
    const k = `${from}|${to}`;
    owes.set(k, (owes.get(k) ?? 0) + amount);
  };

  for (const e of expenses) {
    for (const t of simplifyDebts(netBalances([e], []))) add(t.from, t.to, t.amount);
  }
  for (const p of payments) add(p.to, p.from, p.amount);

  const result: Transfer[] = [];
  const seen = new Set<string>();
  for (const k of [...owes.keys()].sort()) {
    const [a, b] = k.split("|") as [UserId, UserId];
    const pair = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    const diff = (owes.get(`${a}|${b}`) ?? 0) - (owes.get(`${b}|${a}`) ?? 0);
    if (diff > 0) result.push({ from: a, to: b, amount: diff });
    else if (diff < 0) result.push({ from: b, to: a, amount: -diff });
  }
  return result;
}

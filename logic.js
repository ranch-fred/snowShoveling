// Pure data logic (no DOM) so it can be unit-tested with `node --test`.

export const STATUSES = [
  { key: 'none', label: 'Not visited' },
  { key: 'noanswer', label: 'No answer' },
  { key: 'notinterested', label: 'Not interested' },
  { key: 'customer', label: 'Signed' },
];
export const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.key, s.label]));

export const STREETS = ['Holohan Dr', 'Marion Dr', 'Rush Ct', 'Saylor Ct'];
export const CATEGORIES = ['Fuel', 'Salt / ice melt', 'Equipment', 'Repairs', 'Labor', 'Other'];

const SUFFIX = { drive: 'dr', court: 'ct', street: 'st', road: 'rd', way: 'wy', lane: 'ln' };

/** Normalized "number|street" used to detect duplicate addresses. Empty for unlabeled houses. */
export function addressKey(number, street) {
  const n = String(number ?? '').trim().toLowerCase();
  if (!n) return '';
  const s = String(street ?? '')
    .trim()
    .toLowerCase()
    .replace(/\./g, '')
    .split(/\s+/)
    .map((w) => SUFFIX[w] ?? w)
    .join(' ');
  return `${n}|${s}`;
}

/** Returns the other house that already uses this address, if any. */
export function findDuplicate(houses, number, street, exceptId) {
  const key = addressKey(number, street);
  if (!key) return null;
  return houses.find((h) => h.id !== exceptId && addressKey(h.number, h.street) === key) ?? null;
}

export function addressText(h) {
  const a = [h.number, h.street].filter((p) => String(p ?? '').trim()).join(' ');
  return a || 'Unlabeled house';
}

/** Street, then numeric house number; unlabeled houses last. */
export function compareHouses(a, b) {
  const sa = a.street || '￿';
  const sb = b.street || '￿';
  if (sa !== sb) return sa.localeCompare(sb);
  return (parseInt(a.number, 10) || 1e9) - (parseInt(b.number, 10) || 1e9);
}

export function emptyHouse(fields) {
  return {
    number: '',
    street: '',
    verified: false,
    status: 'none',
    lastVisited: null,
    name: '',
    phone: '',
    notes: '',
    price: '',
    ...fields,
  };
}

/**
 * Adds seed houses and expenses the saved data doesn't have yet (and that the user hasn't deleted).
 * Also upgrades the retired "interested" status to "No answer".
 */
export function mergeSeed(saved, seedHouses, seedExpenses = []) {
  saved.expenses ??= [];
  const deleted = new Set(saved.deleted);
  const add = (list, seed, make) => {
    const have = new Set(list.map((x) => x.id));
    for (const s of seed) if (!have.has(s.id) && !deleted.has(s.id)) list.push(make(s));
  };
  add(saved.houses, seedHouses, emptyHouse);
  add(saved.expenses, seedExpenses, (e) => ({ ...e }));
  for (const h of saved.houses) if (h.status === 'interested') h.status = 'noanswer';
  return saved;
}

/**
 * House numbers that fit between the numbers of the houses next door (same side of the street,
 * so same odd/even), minus numbers already used on that street. One neighbor gives n-2 and n+2.
 */
export function neighborCandidates(houses, street, a, b, exceptId) {
  const nums = [a, b].map((v) => Number(String(v ?? '').trim())).filter((n) => Number.isInteger(n) && n > 0);
  if (!nums.length || !String(street ?? '').trim()) return [];
  let cands;
  if (nums.length === 2) {
    const [lo, hi] = nums.sort((x, y) => x - y);
    if ((hi - lo) % 2) return [];
    cands = [];
    for (let n = lo + 2; n < hi; n += 2) cands.push(n);
  } else {
    cands = [nums[0] - 2, nums[0] + 2].filter((n) => n > 0);
  }
  return cands.map(String).filter((n) => !findDuplicate(houses, n, street, exceptId));
}

/** Changing status records a visit (except going back to "Not visited"). */
export function applyStatus(house, status, now = new Date()) {
  house.status = status;
  if (status !== 'none') house.lastVisited = now.toISOString();
}

export function money(n) {
  const v = Number(n) || 0;
  return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));

/** Per-storm expenses grouped by date: each date is one storm. */
export function stormTotals(expenses) {
  const byDate = new Map();
  for (const e of expenses) {
    if (e.kind !== 'storm') continue;
    byDate.set(e.date, (byDate.get(e.date) ?? 0) + (Number(e.amount) || 0));
  }
  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, total]) => ({ date, total }));
}

/**
 * One-storm forecast from active customers.
 * Each customer contributes its agreed price if set, otherwise the min / max service price.
 * Expenses: the override if given, else the average of logged per-storm costs.
 */
export function forecast(houses, pricing, expenses) {
  const min = num(pricing.min) ?? 0;
  const max = num(pricing.max) ?? min;
  const customers = houses.filter((h) => h.status === 'customer').sort(compareHouses);
  const agreed = customers.filter((h) => num(h.price) != null);
  const open = customers.length - agreed.length;
  const agreedSum = agreed.reduce((s, h) => s + num(h.price), 0);

  const storms = stormTotals(expenses);
  const avg = storms.length ? storms.reduce((s, t) => s + t.total, 0) / storms.length : 0;
  const override = num(pricing.stormExpense);
  const expense = override ?? avg;

  const revMin = agreedSum + open * min;
  const revMax = agreedSum + open * max;
  return {
    customers, agreed, open, agreedSum, min, max,
    storms, avgStormExpense: avg, expense, expenseSource: override != null ? 'manual' : storms.length ? 'average' : 'none',
    revMin, revMax, profitMin: revMin - expense, profitMax: revMax - expense,
  };
}

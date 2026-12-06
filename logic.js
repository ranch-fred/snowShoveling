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
  // A seed address confirmed later fills in a saved house that is still unconfirmed, unless the user typed a different number.
  const seedById = new Map(seedHouses.map((s) => [s.id, s]));
  for (const h of saved.houses) {
    const s = seedById.get(h.id);
    if (!s?.verified || h.verified || (h.number && h.number !== s.number)) continue;
    Object.assign(h, { number: s.number, street: s.street, verified: true });
    touch(h);
  }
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
  house.updated = now.getTime();
}

const sameDay = (iso, now) => !!iso && new Date(iso).toDateString() === now.toDateString();

/** Houses knocked today (their last visit was today). */
export function visitedToday(houses, now = new Date()) {
  return houses.filter((h) => h.status !== 'none' && sameDay(h.lastVisited, now));
}

/**
 * The closest door still worth knocking from house `from`: never-visited houses first,
 * then "No answer" houses that weren't tried today. Null when the route is done.
 */
export function nextHouse(houses, from, now = new Date()) {
  const dist = (h) => Math.hypot(h.x - from.x, h.y - from.y);
  const nearest = (list) => list.reduce((best, h) => (!best || dist(h) < dist(best) ? h : best), null);
  const others = houses.filter((h) => h.id !== from.id);
  return nearest(others.filter((h) => h.status === 'none'))
    ?? nearest(others.filter((h) => h.status === 'noanswer' && !sameDay(h.lastVisited, now)));
}

/** Marks a house, expense or the pricing as edited now, so sync knows it is the newest copy. */
export function touch(x, now = Date.now()) {
  x.updated = now;
  return x;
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


/* ---------------- Google Sheet sync ---------------- */

const HOUSE_COLS = [['ID', 'id'], ['Number', 'number'], ['Street', 'street'], ['Status', 'status'], ['Last visited', 'lastVisited'],
  ['Name', 'name'], ['Phone', 'phone'], ['Agreed price', 'price'], ['Notes', 'notes'], ['x', 'x'], ['y', 'y'], ['Verified', 'verified'], ['Updated', 'updated']];
const EXPENSE_COLS = [['ID', 'id'], ['Type', 'kind'], ['Date', 'date'], ['Category', 'category'], ['Amount', 'amount'], ['Note', 'note'], ['Updated', 'updated']];
const KIND_LABEL = { storm: 'Per storm', general: 'General' };
const fromLabel = (labels, v) => Object.keys(labels).find((k) => labels[k].toLowerCase() === String(v).trim().toLowerCase() || k === v);

/** App data → plain-text rows for the sheet tabs (header row first). Statuses and types are written as readable labels. */
export function toSheet(state) {
  const cell = (v) => (v == null ? '' : String(v));
  const houses = [...state.houses].sort(compareHouses).map((h) => HOUSE_COLS.map(([, k]) => cell(k === 'status' ? STATUS_LABEL[h.status] ?? h.status : h[k])));
  const expenses = [...state.expenses].sort((a, b) => a.date.localeCompare(b.date)).map((e) => EXPENSE_COLS.map(([, k]) => cell(k === 'kind' ? KIND_LABEL[e.kind] : e[k])));
  const p = state.pricing ?? {};
  return {
    houses: [HOUSE_COLS.map(([h]) => h), ...houses],
    expenses: [EXPENSE_COLS.map(([h]) => h), ...expenses],
    settings: [['Setting', 'Value'], ['Min price', cell(p.min)], ['Max price', cell(p.max)], ['Storm expense estimate', cell(p.stormExpense)],
      ['Prices updated', cell(p.updated)], ['Removed IDs', (state.deleted ?? []).join(' ')]],
  };
}

/** Sheet tabs (rows of text, header first) → app data. Missing tabs mean an empty sheet. */
export function fromSheet(tabs = {}) {
  const rows = (t, cols) => {
    const [head, ...body] = tabs[t] ?? [];
    if (!head) return [];
    const idx = cols.map(([h]) => head.indexOf(h));
    return body.filter((r) => r[idx[0]]).map((r) => Object.fromEntries(cols.map(([, k], i) => [k, idx[i] < 0 ? '' : String(r[idx[i]] ?? '')])));
  };
  const n = (v) => (v === '' ? 0 : Number(v) || 0);
  const houses = rows('houses', HOUSE_COLS).map((h) => emptyHouse({
    ...h, status: fromLabel(STATUS_LABEL, h.status) ?? 'none', lastVisited: h.lastVisited || null,
    x: n(h.x), y: n(h.y), verified: h.verified === 'true', updated: n(h.updated),
  }));
  const expenses = rows('expenses', EXPENSE_COLS).map((e) => ({ ...e, kind: fromLabel(KIND_LABEL, e.kind) ?? 'general', amount: n(e.amount), updated: n(e.updated) }));
  const set = Object.fromEntries((tabs.settings ?? []).slice(1).map((r) => [r[0], String(r[1] ?? '')]));
  return {
    houses, expenses,
    pricing: { min: set['Min price'] ?? '', max: set['Max price'] ?? '', stormExpense: set['Storm expense estimate'] ?? '', updated: n(set['Prices updated'] ?? '') },
    deleted: (set['Removed IDs'] ?? '').split(/\s+/).filter(Boolean),
  };
}

/** Two copies of the data → one: for each house and expense the most recently edited copy wins; removals always win. */
export function mergeRemote(local, remote) {
  const deleted = [...new Set([...(local.deleted ?? []), ...(remote.deleted ?? [])])];
  const gone = new Set(deleted);
  const pick = (mine = [], theirs = []) => {
    const m = new Map(mine.map((x) => [x.id, x]));
    for (const y of theirs) {
      const x = m.get(y.id);
      if (!x || (y.updated ?? 0) > (x.updated ?? 0)) m.set(y.id, y);
    }
    return [...m.values()].filter((x) => !gone.has(x.id));
  };
  const lp = local.pricing ?? {}, rp = remote.pricing ?? {};
  return {
    houses: pick(local.houses, remote.houses),
    expenses: pick(local.expenses, remote.expenses),
    deleted,
    pricing: (rp.updated ?? 0) > (lp.updated ?? 0) ? { ...rp } : lp,
  };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { addressKey, findDuplicate, mergeSeed, applyStatus, forecast, stormTotals, emptyHouse, compareHouses } from '../logic.js';
import { SEED_HOUSES, HOME, MAP } from '../seed.js';

test('addressKey normalizes suffixes and case', () => {
  assert.equal(addressKey('12', 'Marion Drive'), addressKey('12', 'marion dr.'));
  assert.equal(addressKey('', 'Marion Dr'), '');
});

test('findDuplicate catches same address, ignores self and unlabeled', () => {
  const houses = [emptyHouse({ id: 'a', number: '5', street: 'Rush Ct' }), emptyHouse({ id: 'b' }), emptyHouse({ id: 'c' })];
  assert.equal(findDuplicate(houses, '5', 'Rush Court').id, 'a');
  assert.equal(findDuplicate(houses, '5', 'Rush Ct', 'a'), null);
  assert.equal(findDuplicate(houses, '', ''), null);
});

test('seed data has no duplicate addresses, valid positions, and excludes other streets', () => {
  const seen = new Set();
  for (const h of SEED_HOUSES) {
    const k = addressKey(h.number, h.street);
    if (k) { assert.ok(!seen.has(k), `duplicate ${k}`); seen.add(k); }
    assert.ok(h.x >= 0 && h.x <= MAP.width && h.y >= -20 && h.y <= MAP.height) // north-row houses sit just above the top edge;
    assert.ok(!/hale|rue|brewer/i.test(h.street));
    if (h.verified) assert.ok(h.number && h.street);
  }
  assert.ok(!SEED_HOUSES.some((h) => addressKey(h.number, h.street) === addressKey('75', HOME.address.replace(/^75 /, ''))), 'home is not a canvass target');
  assert.equal(new Set(SEED_HOUSES.map((h) => h.id)).size, SEED_HOUSES.length);
});

test('mergeSeed keeps saved edits and respects deletions', () => {
  const seed = [{ id: 'x', number: '1', street: 'A' }, { id: 'y', number: '2', street: 'A' }, { id: 'z', number: '3', street: 'A' }];
  const saved = { houses: [emptyHouse({ id: 'x', number: '1', street: 'A', status: 'customer' })], deleted: ['y'] };
  mergeSeed(saved, seed);
  assert.deepEqual(saved.houses.map((h) => h.id), ['x', 'z']);
  assert.equal(saved.houses[0].status, 'customer');
});

test('applyStatus records the visit time', () => {
  const h = emptyHouse({});
  const now = new Date('2026-12-06T15:00:00Z');
  applyStatus(h, 'noanswer', now);
  assert.equal(h.lastVisited, now.toISOString());
  applyStatus(h, 'none', new Date());
  assert.equal(h.lastVisited, now.toISOString());
});

test('compareHouses sorts by street then numeric number', () => {
  const list = [{ street: 'B', number: '10' }, { street: 'A', number: '9' }, { street: 'A', number: '10' }, { street: '', number: '' }];
  assert.deepEqual(list.sort(compareHouses).map((h) => h.street + h.number), ['A9', 'A10', 'B10', '']);
});

test('forecast: agreed prices + min/max for the rest, minus average storm cost', () => {
  const houses = [
    emptyHouse({ id: '1', status: 'customer', price: '50' }),
    emptyHouse({ id: '2', status: 'customer' }),
    emptyHouse({ id: '3', status: 'customer' }),
    emptyHouse({ id: '4', status: 'interested', price: '999' }),
  ];
  const expenses = [
    { kind: 'storm', date: '2026-12-01', amount: 30 },
    { kind: 'storm', date: '2026-12-01', amount: 10 },
    { kind: 'storm', date: '2026-12-08', amount: 20 },
    { kind: 'general', date: '2026-12-01', amount: 500 },
  ];
  assert.deepEqual(stormTotals(expenses), [{ date: '2026-12-01', total: 40 }, { date: '2026-12-08', total: 20 }]);
  const f = forecast(houses, { min: '35', max: '60', stormExpense: '' }, expenses);
  assert.equal(f.customers.length, 3);
  assert.equal(f.revMin, 50 + 2 * 35);
  assert.equal(f.revMax, 50 + 2 * 60);
  assert.equal(f.expense, 30);
  assert.equal(f.expenseSource, 'average');
  assert.equal(f.profitMin, 90);
  assert.equal(f.profitMax, 140);
  const g = forecast(houses, { min: '35', max: '60', stormExpense: '25' }, expenses);
  assert.equal(g.expense, 25);
  assert.equal(g.expenseSource, 'manual');
});

test('neighborCandidates works out the number from the houses next door', async () => {
  const { neighborCandidates } = await import('../logic.js');
  const houses = [emptyHouse({ id: '1', number: '38', street: 'Marion Dr' }), emptyHouse({ id: '2', number: '40', street: 'Marion Dr' })];
  assert.deepEqual(neighborCandidates(houses, 'Marion Dr', '40', '44'), ['42']);
  assert.deepEqual(neighborCandidates(houses, 'Marion Dr', '40', ''), ['42']); // 38 is taken
  assert.deepEqual(neighborCandidates(houses, 'Marion Dr', '41', ''), ['39', '43']);
  assert.deepEqual(neighborCandidates(houses, 'Marion Dr', '40', '46'), ['42', '44']);
  assert.deepEqual(neighborCandidates(houses, 'Marion Dr', '40', '43'), []);
  assert.deepEqual(neighborCandidates(houses, '', '40', '44'), []);
});

test('mergeSeed fills in addresses confirmed later, but not ones the user changed', () => {
  const saved = { houses: [
    emptyHouse({ id: 'a', number: '', street: '' }),
    emptyHouse({ id: 'b', number: '66', street: '' }),
    emptyHouse({ id: 'c', number: '9', street: 'Marion Dr' }),
    emptyHouse({ id: 'd', number: '5', street: 'Rush Ct', verified: true }),
  ] };
  const seed = ['a', 'b', 'c', 'd'].map((id) => ({ id, number: '66', street: 'Marion Dr', verified: true }));
  mergeSeed(saved, seed);
  assert.deepEqual(saved.houses.map((h) => [h.number, h.street, h.verified]),
    [['66', 'Marion Dr', true], ['66', 'Marion Dr', true], ['9', 'Marion Dr', false], ['5', 'Rush Ct', true]]);
  assert.ok(saved.houses[0].updated > 0);
});

test('mergeSeed adds the snowblower expenses once and upgrades old statuses', async () => {
  const { SEED_EXPENSES } = await import('../seed.js');
  const saved = { houses: [emptyHouse({ id: 'a', status: 'interested' })], deleted: ['sheet-sb2'], expenses: [] };
  mergeSeed(saved, [], SEED_EXPENSES);
  mergeSeed(saved, [], SEED_EXPENSES);
  assert.deepEqual(saved.expenses.map((e) => e.id), ['sheet-sb1', 'sheet-sb3']);
  assert.equal(saved.houses[0].status, 'noanswer');
  assert.equal(SEED_EXPENSES.reduce((s, e) => s + e.amount, 0), 160);
});

test('sheet round trip keeps every field', async () => {
  const { toSheet, fromSheet } = await import('../logic.js');
  const state = {
    houses: [emptyHouse({ id: 'b1', number: '77', street: 'Marion Dr', status: 'customer', lastVisited: '2026-12-06T15:00:00.000Z', name: 'Pat', phone: '0123', price: '45', notes: 'Back door, dog', x: 492.6, y: 316.6, verified: true, updated: 5 })],
    expenses: [{ id: 'e1', kind: 'storm', date: '2026-12-01', category: 'Fuel', amount: 18.5, note: 'gas', updated: 3 }],
    pricing: { min: '35', max: '60', stormExpense: '', updated: 9 },
    deleted: ['b9', 'e7'],
  };
  const tabs = toSheet(state);
  assert.equal(tabs.houses[1][3], 'Signed'); // readable in the sheet
  assert.equal(tabs.expenses[1][1], 'Per storm');
  const back = fromSheet(JSON.parse(JSON.stringify(tabs)));
  assert.deepEqual(back.houses, state.houses);
  assert.deepEqual(back.expenses, state.expenses);
  assert.deepEqual(back.pricing, state.pricing);
  assert.deepEqual(back.deleted, state.deleted);
  assert.deepEqual(fromSheet({}), { houses: [], expenses: [], pricing: { min: '', max: '', stormExpense: '', updated: 0 }, deleted: [] });
});

test('fromSheet accepts a status typed into the sheet by hand', async () => {
  const { fromSheet } = await import('../logic.js');
  const head = ['ID', 'Number', 'Street', 'Status'];
  const r = fromSheet({ houses: [head, ['b1', '5', 'Rush Ct', 'no answer'], ['b2', '7', 'Rush Ct', 'not interested']] });
  assert.deepEqual(r.houses.map((h) => h.status), ['noanswer', 'notinterested']);
});

test('mergeRemote keeps the newest copy of each record and honours removals', async () => {
  const { mergeRemote } = await import('../logic.js');
  const local = {
    houses: [emptyHouse({ id: 'a', status: 'customer', updated: 20 }), emptyHouse({ id: 'b', status: 'none', updated: 5 }), emptyHouse({ id: 'c', updated: 1 })],
    expenses: [{ id: 'e1', amount: 10, updated: 1 }],
    pricing: { min: '30', updated: 50 },
    deleted: ['x'],
  };
  const remote = {
    houses: [emptyHouse({ id: 'a', status: 'noanswer', updated: 10 }), emptyHouse({ id: 'b', status: 'notinterested', updated: 8 }), emptyHouse({ id: 'd', updated: 2 })],
    expenses: [{ id: 'e2', amount: 5, updated: 2 }],
    pricing: { min: '25', updated: 40 },
    deleted: ['c'],
  };
  const m = mergeRemote(local, remote);
  assert.deepEqual(m.houses.map((h) => [h.id, h.status]), [['a', 'customer'], ['b', 'notinterested'], ['d', 'none']]);
  assert.deepEqual(m.expenses.map((e) => e.id), ['e1', 'e2']);
  assert.equal(m.pricing.min, '30');
  assert.deepEqual(m.deleted, ['x', 'c']);
});

test('nextHouse picks the nearest unvisited door, then no-answers not tried today', async () => {
  const { nextHouse, visitedToday } = await import('../logic.js');
  const now = new Date('2026-12-06T15:00:00');
  const yesterday = '2026-12-05T15:00:00.000Z';
  const from = emptyHouse({ id: 'f', x: 0, y: 0 });
  const near = emptyHouse({ id: 'n', x: 5, y: 0, status: 'noanswer', lastVisited: yesterday });
  const far = emptyHouse({ id: 'u', x: 50, y: 0 });
  assert.equal(nextHouse([from, near, far], from, now).id, 'u');
  far.status = 'customer';
  far.lastVisited = now.toISOString();
  assert.equal(nextHouse([from, near, far], from, now).id, 'n');
  near.lastVisited = now.toISOString();
  assert.equal(nextHouse([from, near, far], from, now), null);
  assert.deepEqual(visitedToday([from, near, far], now).map((h) => h.id), ['n', 'u']);
});

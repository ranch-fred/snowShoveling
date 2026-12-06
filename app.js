import { MAP, HOME, SEED_HOUSES, SEED_EXPENSES } from './seed.js';
import {
  STATUSES, STATUS_LABEL, STREETS, CATEGORIES, addressText, compareHouses, emptyHouse,
  findDuplicate, mergeSeed, applyStatus, forecast, stormTotals, money, neighborCandidates,
  touch, toSheet, fromSheet, mergeRemote, nextHouse, visitedToday,
} from './logic.js';

const KEY = 'snow-route.v1';
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const GLYPH = { none: '', noanswer: '?', notinterested: '✕', customer: '✓' };
const HOUSE_SVG = '<svg class="h" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-house"/></svg>';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const buzz = (p) => { if (!reduceMotion.matches) navigator.vibrate?.(p); };

/* ================= state & persistence ================= */

function load() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* corrupted: start fresh below */ }
  if (!saved || !Array.isArray(saved.houses)) saved = { houses: [], deleted: [], expenses: [], pricing: {} };
  saved.deleted ??= [];
  saved.expenses ??= [];
  saved.pricing = { min: '', max: '', stormExpense: '', ...saved.pricing };
  return mergeSeed(saved, SEED_HOUSES, SEED_EXPENSES);
}

const state = load();
try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* reported on the next save */ }
navigator.storage?.persist?.();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    toast('Could not save — storage is full or blocked. Export a backup.');
  }
  scheduleSync();
}

const byId = (id) => state.houses.find((h) => h.id === id);

let toastTimer;
// `action` adds a button to the toast, e.g. { label: 'Undo', fn }.
function toast(msg, action) {
  const t = $('#toast');
  t.replaceChildren(msg);
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = action.label;
    b.onclick = () => { t.classList.remove('show'); action.fn(); };
    t.append(b);
  }
  t.classList.toggle('actionable', !!action);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 4500 : 1900);
}

function since(iso) {
  if (!iso) return 'Never visited';
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d) / 60000);
  const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} d ago`;
  return `Last visited ${d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} (${ago})`;
}

function renderSummary() {
  const total = state.houses.length;
  const visited = state.houses.filter((h) => h.status !== 'none').length;
  const signed = state.houses.filter((h) => h.status === 'customer').length;
  const today = visitedToday(state.houses).length;
  $('#summary').textContent = today ? `${signed} signed · ${visited}/${total} · ${today} today` : `${signed} signed · ${visited}/${total} visited`;
  renderLegend();
  $('#progress-visited').style.width = `${(visited / total) * 100 || 0}%`;
  $('#progress-signed').style.width = `${(signed / total) * 100 || 0}%`;
}

/* ================= effects ================= */

// A little burst of particles from a screen point: snow for taps, confetti for a signed house.
function burst(x, y, kind = 'snow') {
  if (reduceMotion.matches) return;
  const fx = $('#fx');
  const signed = kind === 'signed';
  const n = signed ? 22 : 8;
  for (let i = 0; i < n; i++) {
    const s = document.createElement('span');
    s.textContent = signed ? ['❄', '✦', '●', '✓'][i % 4] : '❄';
    s.style.color = signed ? ['#16a34a', '#38bdf8', '#facc15', '#ffffff'][i % 4] : '#ffffff';
    s.style.fontSize = `${signed ? 10 + Math.random() * 12 : 8 + Math.random() * 8}px`;
    s.style.textShadow = '0 0 3px rgba(11,21,48,.5)';
    fx.append(s);
    const a = Math.random() * Math.PI * 2;
    const d = (signed ? 60 : 26) + Math.random() * (signed ? 70 : 24);
    const dx = Math.cos(a) * d, dy = Math.sin(a) * d - (signed ? 30 : 10);
    s.animate([
      { transform: `translate(${x}px, ${y}px) scale(.4)`, opacity: 1 },
      { transform: `translate(${x + dx}px, ${y + dy}px) scale(1) rotate(${Math.random() * 180}deg)`, opacity: 1, offset: 0.6 },
      { transform: `translate(${x + dx * 1.1}px, ${y + dy + 40}px) scale(.8)`, opacity: 0 },
    ], { duration: signed ? 1100 : 700, easing: 'cubic-bezier(.2,.7,.3,1)' }).onfinish = () => s.remove();
  }
}

// Big moments get a big banner: the 1st, 5th, 10th, 25th… signed house.
const MILESTONES = { 1: 'First customer!', 5: '5 signed!', 10: '10 signed!', 25: '25 signed!', 50: '50 signed!', 75: '75 signed!', 100: '100 signed!' };
function milestone(n) {
  const text = MILESTONES[n];
  if (!text) return;
  const el = $('#milestone');
  el.innerHTML = `<span>❄</span><b>${text}</b><small>${n === 1 ? 'The route is open for business' : 'Keep knocking'}</small>`;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(milestone.t);
  milestone.t = setTimeout(() => el.classList.remove('show'), 2700);
  buzz([30, 60, 30, 60, 90]);
  if (!reduceMotion.matches) for (let i = 0; i < 3; i++) setTimeout(() => burst(innerWidth * (0.25 + i * 0.25), innerHeight * 0.4, 'signed'), i * 180);
}

function centerOf(el) {
  const r = el.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
}

/* ================= map ================= */

const mapEl = $('#map');
const world = $('#world');
const markerLayer = $('#markers');
// House x/y are in the original map's pixels; that area sits at (ox, oy) inside the wider map image.
Object.assign(markerLayer.style, { position: 'absolute', left: `${MAP.ox}px`, top: `${MAP.oy}px` });
const markerEls = new Map();
const view = { s: 1, tx: 0, ty: 0 };
const MAX_SCALE = 14;
let placing = null; // pending {number, street} while adding a house
let anim = 0;

function minScale() {
  return Math.min(mapEl.clientWidth / MAP.width, mapEl.clientHeight / MAP.height);
}

function clampView() {
  view.s = Math.min(MAX_SCALE, Math.max(minScale(), view.s));
  const vw = mapEl.clientWidth, vh = mapEl.clientHeight;
  const w = MAP.width * view.s, h = MAP.height * view.s;
  // Any spot on the map, even a house right at its edge, can be dragged to the middle of the screen,
  // clear of the top bar, legend and buttons.
  view.tx = Math.min(vw / 2, Math.max(vw / 2 - w, view.tx));
  view.ty = Math.min(vh / 2, Math.max(vh / 2 - h, view.ty));
}

function applyView() {
  clampView();
  world.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.s})`;
  const px = Math.min(36, Math.max(15, 20 * view.s)); // on-screen house size
  world.style.setProperty('--k', px / (20 * view.s));
  world.classList.toggle('small', 20 * view.s < 16);
}

// Smoothly move to a target view (buttons, double-tap, home).
function animateTo(s, tx, ty) {
  cancelAnimationFrame(anim);
  const from = { ...view };
  if (reduceMotion.matches) { Object.assign(view, { s, tx, ty }); applyView(); return; }
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - t0) / 320);
    const e = 1 - (1 - p) ** 3;
    view.s = from.s + (s - from.s) * e;
    view.tx = from.tx + (tx - from.tx) * e;
    view.ty = from.ty + (ty - from.ty) * e;
    applyView();
    if (p < 1) anim = requestAnimationFrame(step);
  };
  anim = requestAnimationFrame(step);
}

function zoomTarget(cx, cy, factor) {
  const ns = Math.min(MAX_SCALE, Math.max(minScale(), view.s * factor));
  return [ns, cx - (cx - view.tx) * (ns / view.s), cy - (cy - view.ty) * (ns / view.s)];
}

function zoomAt(cx, cy, factor, smooth = false) {
  const [s, tx, ty] = zoomTarget(cx, cy, factor);
  if (smooth) animateTo(s, tx, ty);
  else { Object.assign(view, { s, tx, ty }); applyView(); }
}

// x, y are house coordinates (original map pixels).
function centerOn(x, y, s = view.s, smooth = false) {
  x += MAP.ox;
  y += MAP.oy;
  const tx = mapEl.clientWidth / 2 - x * s, ty = mapEl.clientHeight / 2 - y * s;
  if (smooth) animateTo(s, tx, ty);
  else { Object.assign(view, { s, tx, ty }); applyView(); }
}

function markerHTML(h) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-house"/></svg><span class="g" aria-hidden="true">${GLYPH[h.status]}</span><span class="num" aria-hidden="true">${esc(h.number || '?')}</span>`;
}

// Legend doubles as a filter: tap a status to fade those houses out (and again to bring them back).
const hiddenStatuses = new Set();
function renderLegend() {
  $('#legend').innerHTML = STATUSES.map((s) => {
    const n = state.houses.filter((h) => h.status === s.key).length;
    return `<button type="button" data-filter="${s.key}" aria-pressed="${!hiddenStatuses.has(s.key)}"><i class="dot s-${s.key}"></i>${s.label}<b>${n}</b></button>`;
  }).join('');
}
$('#legend').addEventListener('click', (e) => {
  const k = e.target.closest('[data-filter]')?.dataset.filter;
  if (!k) return;
  if (hiddenStatuses.has(k)) hiddenStatuses.delete(k); else hiddenStatuses.add(k);
  buzz(8);
  renderLegend();
  state.houses.forEach((h) => updateMarker(h));
});

function updateMarker(h, pop = false) {
  let el = markerEls.get(h.id);
  if (!el) {
    el = document.createElement('button');
    el.type = 'button';
    el.dataset.id = h.id;
    markerLayer.append(el);
    markerEls.set(h.id, el);
  }
  const retry = h.status === 'noanswer' && new Date(h.lastVisited).toDateString() !== new Date().toDateString();
  el.className = `marker s-${h.status}${h.verified ? '' : ' unverified'}${hiddenStatuses.has(h.status) ? ' faded' : ''}${retry ? ' retry' : ''}`;
  el.style.left = `${h.x}px`;
  el.style.top = `${h.y}px`;
  el.innerHTML = markerHTML(h);
  el.setAttribute('aria-label', `${addressText(h)}: ${STATUS_LABEL[h.status]}${h.verified ? '' : ', needs verification'}${retry ? ', try again today' : ''}`);
  if (pop) { void el.offsetWidth; el.classList.add('pop'); }
}

function renderMarkers() {
  for (const [id, el] of markerEls) if (!byId(id)) { el.remove(); markerEls.delete(id); }
  state.houses.forEach((h) => updateMarker(h));
  if (!$('.home-pin')) {
    const pin = document.createElement('div');
    pin.className = 'home-pin';
    pin.style.left = `${HOME.x}px`;
    pin.style.top = `${HOME.y}px`;
    pin.textContent = '⌂';
    pin.title = `My house (${HOME.address})`;
    markerLayer.append(pin);
  }
}

// Pan, pinch, tap and double-tap with pointer events (mouse, touch and pen alike).
const pointers = new Map();
let gesture = null;
let lastTap = { t: 0, x: 0, y: 0 };
const local = (e) => { const r = mapEl.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

mapEl.addEventListener('pointerdown', (e) => {
  cancelAnimationFrame(anim);
  try { mapEl.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  pointers.set(e.pointerId, local(e));
  if (pointers.size === 1) {
    const p = local(e);
    const marker = e.target.closest('.marker');
    gesture = { type: 'pan', sx: p.x, sy: p.y, tx: view.tx, ty: view.ty, moved: false, marker };
    if (marker && !placing) {
      const g = gesture;
      g.timer = setTimeout(() => { if (gesture === g && !g.moved) { g.ring = true; openRing(marker.dataset.id); } }, 420);
    }
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    clearTimeout(gesture?.timer);
    gesture = { type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, s: view.s, tx: view.tx, ty: view.ty, moved: true };
  }
});

mapEl.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId) || !gesture) return;
  pointers.set(e.pointerId, local(e));
  if (gesture.ring) { ringHover(e); return; }
  if (gesture.type === 'pan') {
    const p = local(e);
    const dx = p.x - gesture.sx, dy = p.y - gesture.sy;
    if (Math.hypot(dx, dy) > 8) { gesture.moved = true; clearTimeout(gesture.timer); }
    if (!gesture.moved) return;
    view.tx = gesture.tx + dx;
    view.ty = gesture.ty + dy;
    applyView();
  } else if (pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const ns = Math.min(MAX_SCALE, Math.max(minScale(), gesture.s * Math.hypot(a.x - b.x, a.y - b.y) / gesture.d));
    const wx = (gesture.mx - gesture.tx) / gesture.s, wy = (gesture.my - gesture.ty) / gesture.s;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    view.s = ns;
    view.tx = mx - wx * ns;
    view.ty = my - wy * ns;
    applyView();
  }
});

function endPointer(e) {
  if (!pointers.has(e.pointerId)) return;
  const g = gesture;
  pointers.delete(e.pointerId);
  clearTimeout(g?.timer);
  if (g?.ring) { if (e.type === 'pointerup') ringRelease(e); }
  else if (g?.type === 'pan' && !g.moved && e.type === 'pointerup') onTap(local(e), g.marker, e);
  if (pointers.size === 1) {
    const [p] = pointers.values();
    gesture = { type: 'pan', sx: p.x, sy: p.y, tx: view.tx, ty: view.ty, moved: true };
  } else if (pointers.size === 0) gesture = null;
}
mapEl.addEventListener('pointerup', endPointer);
mapEl.addEventListener('pointercancel', endPointer);

mapEl.addEventListener('contextmenu', (e) => e.preventDefault()); // long-press is ours, not the browser's

/* Long-press a house: a ring of the 4 statuses pops up around it. Slide onto one and let go, or tap one. */
const ring = $('#ring');
let ringHouse = null;
const RING_ORDER = ['customer', 'notinterested', 'none', 'noanswer']; // top, right, bottom, left
function openRing(id) {
  const h = byId(id);
  const el = markerEls.get(id);
  if (!h || !el) return;
  ringHouse = h;
  const r = el.getBoundingClientRect(), m = mapEl.getBoundingClientRect();
  const pad = 78;
  const x = Math.min(m.width - pad, Math.max(pad, r.left + r.width / 2 - m.left));
  const y = Math.min(m.height - pad, Math.max(pad, r.top + r.height / 2 - m.top));
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  ring.innerHTML = `<span class="ring-num">${esc(h.number || '?')}</span>` + RING_ORDER.map((k, i) =>
    `<button type="button" class="s-${k}${h.status === k ? ' on' : ''}" data-ring="${k}" style="--a:${i * 90}deg" aria-label="${STATUS_LABEL[k]}"><b>${GLYPH[k] || '○'}</b><small>${STATUS_LABEL[k]}</small></button>`).join('');
  ring.hidden = false;
  el.classList.add('selected');
  buzz(12);
}
function closeRing() {
  if (ring.hidden) return;
  ring.hidden = true;
  if (ringHouse) markerEls.get(ringHouse.id)?.classList.remove('selected');
  ringHouse = null;
}
// Which status the finger slid toward: by direction from the ring's center, so it works mid-animation
// and anywhere in that quarter. Lifting near the center picks nothing.
function ringButtonAt(e) {
  const c = ring.getBoundingClientRect();
  const dx = e.clientX - c.left, dy = e.clientY - c.top;
  const d = Math.hypot(dx, dy);
  if (d < 30 || d > 140) return null;
  const i = (Math.round(Math.atan2(dx, -dy) / (Math.PI / 2)) + 4) % 4;
  return ring.querySelector(`[data-ring="${RING_ORDER[i]}"]`);
}
function ringHover(e) {
  const b = ringButtonAt(e);
  for (const x of ring.querySelectorAll('[data-ring]')) x.classList.toggle('hover', x === b);
}
function ringPick(b) {
  const h = ringHouse;
  const at = centerOf(b);
  closeRing();
  if (h) setStatus(byId(h.id) ?? h, b.dataset.ring, at);
}
function ringRelease(e) {
  const b = ringButtonAt(e);
  if (b) ringPick(b); // slid onto a status; otherwise the ring stays open for a tap
}
ring.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ring]');
  if (b) ringPick(b);
});
document.addEventListener('pointerdown', (e) => { if (!ring.hidden && !e.target.closest('#ring')) closeRing(); }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeRing(); });

mapEl.addEventListener('wheel', (e) => {
  e.preventDefault();
  const p = local(e);
  zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0022));
}, { passive: false });

// Keyboard users activate markers with Enter/Space (pointer taps are handled in onTap).
markerLayer.addEventListener('click', (e) => {
  const m = e.target.closest('.marker');
  if (m && e.detail === 0) openHouse(m.dataset.id);
});

function onTap(p, marker, e) {
  if (placing) {
    const x = Math.round(((p.x - view.tx) / view.s - MAP.ox) * 10) / 10;
    const y = Math.round(((p.y - view.ty) / view.s - MAP.oy) * 10) / 10;
    if (x < -MAP.ox || y < -MAP.oy || x > MAP.width - MAP.ox || y > MAP.height - MAP.oy) return;
    const street = nearestStreet({ x, y });
    const dup = findDuplicate(state.houses, placing.number, street);
    if (dup) {
      toast(`${addressText(dup)} is already on the map.`);
      stopPlacing();
      return;
    }
    const h = touch(emptyHouse({ id: `u${Date.now()}`, number: placing.number, street, x, y, verified: true }));
    state.houses.push(h);
    const status = placing.status;
    stopPlacing();
    if (status !== 'none') setStatus(h, status, [e.clientX, e.clientY]);
    else { save(); updateMarker(h, true); renderAll(); toast(`Added ${addressText(h)}`); }
    return;
  }
  if (marker) { openHouse(marker.dataset.id); return; }
  // Empty map: a double tap zooms in, a single tap kicks up a little snow.
  const now = performance.now();
  if (now - lastTap.t < 320 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 30) {
    zoomAt(p.x, p.y, 2, true);
    lastTap.t = 0;
  } else {
    lastTap = { t: now, x: p.x, y: p.y };
    burst(e.clientX, e.clientY, 'snow');
  }
}

function startPlacing(addr) {
  placing = addr;
  mapEl.classList.add('placing');
  $('#place-banner').hidden = false;
  $('#place-banner span').textContent = `Tap where house ${addr.number} is`;
  showView('map');
}
function stopPlacing() {
  placing = null;
  mapEl.classList.remove('placing');
  $('#place-banner').hidden = true;
}
$('#place-cancel').addEventListener('click', stopPlacing);

$('#zoom-in').addEventListener('click', () => zoomAt(mapEl.clientWidth / 2, mapEl.clientHeight / 2, 1.6, true));
$('#zoom-out').addEventListener('click', () => zoomAt(mapEl.clientWidth / 2, mapEl.clientHeight / 2, 1 / 1.6, true));
$('#go-home').addEventListener('click', () => centerOn(HOME.x, HOME.y, Math.max(view.s, 2), true));
window.addEventListener('resize', applyView);

/* ================= status changes (map sheet and list share this) ================= */

// `at` is the screen point the change came from (measured before anything re-renders).
function setStatus(h, status, at) {
  if (h.status === status) return;
  const prev = { status: h.status, lastVisited: h.lastVisited };
  applyStatus(h, status);
  save();
  updateMarker(h, true);
  renderAll();
  // Gloves and cold fingers mis-tap: every status change can be undone from the toast.
  const undo = { label: 'Undo', fn: () => {
    const x = byId(h.id);
    if (!x) return;
    Object.assign(x, prev);
    touch(x);
    save();
    updateMarker(x, true);
    renderAll();
    if (current?.id === x.id) fillSheet();
    buzz(10);
  } };
  if (status === 'customer') {
    buzz([20, 40, 60]);
    burst(...(at ?? centerOf(markerEls.get(h.id))), 'signed');
    toast(`🎉 ${addressText(h)} signed!`, undo);
    milestone(state.houses.filter((x) => x.status === 'customer').length);
  } else {
    buzz(15);
    toast(`${addressText(h)}: ${STATUS_LABEL[status]}`, undo);
  }
}

/* ================= house sheet ================= */

const sheet = $('#sheet');
let current = null;

$('#status-buttons').innerHTML = STATUSES.map((s) => `<button type="button" class="s-${s.key}" data-status="${s.key}"><i class="dot s-${s.key}"></i>${s.label}</button>`).join('');

function nearestStreet(h) {
  let best = null, bd = Infinity;
  for (const o of state.houses) {
    if (o === h || !o.street) continue;
    const d = Math.hypot(o.x - h.x, o.y - h.y);
    if (d < bd) { bd = d; best = o.street; }
  }
  return best ?? '';
}

function fillSheet() {
  const h = current;
  $('#sheet-title').textContent = addressText(h);
  $('#sheet-verify').hidden = h.verified || !h.number;
  $('#f-number').value = h.number;
  $('#f-street').value = h.street;
  $('#addr-error').textContent = '';
  for (const b of $('#status-buttons').children) b.setAttribute('aria-pressed', String(b.dataset.status === h.status));
  $('#f-visited').textContent = since(h.lastVisited);
  const next = nextHouse(state.houses, h);
  $('#next-door').hidden = !next;
  if (next) $('#next-door').innerHTML = `Next door: <b>${esc(addressText(next))}</b> <span aria-hidden="true">›</span>`;
  $('#f-name').value = h.name;
  $('#f-phone').value = h.phone;
  $('#f-price').value = h.price;
  $('#f-notes').value = h.notes;
  const ask = !h.number;
  $('#neighbor-help').hidden = !ask;
  if (ask) {
    $('#n-a').value = '';
    $('#n-b').value = '';
    $('#n-street').value = h.street || nearestStreet(h);
    renderNeighbor();
  }
}

function openHouse(id) {
  current = byId(id);
  if (!current) return;
  markerEls.forEach((el) => el.classList.toggle('selected', el.dataset.id === id));
  fillSheet();
  if (!sheet.open) sheet.showModal();
  sheet.append($('#toast'), $('#fx'), $('#milestone')); // toasts, confetti and milestones stay visible (and Undo clickable) above the open sheet
}

sheet.addEventListener('close', () => {
  document.body.append($('#toast'), $('#fx'), $('#milestone'));
  markerEls.forEach((el) => el.classList.remove('selected'));
  current = null;
});
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

// Walk the route: jump to the closest house still worth knocking, and bring it into view above the sheet.
$('#next-door').addEventListener('click', () => {
  const next = current && nextHouse(state.houses, current);
  if (!next) return;
  buzz(10);
  showView('map');
  const s = Math.max(view.s, 3);
  animateTo(s, mapEl.clientWidth / 2 - (next.x + MAP.ox) * s, mapEl.clientHeight * 0.22 - (next.y + MAP.oy) * s);
  openHouse(next.id);
  updateMarker(next, true);
});

$('#status-buttons').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !current) return;
  setStatus(current, b.dataset.status, centerOf(b));
  fillSheet();
});

// Unnumbered house: work the number out from the houses next door.
function renderNeighbor() {
  if (!current) return;
  const street = $('#n-street').value.trim();
  const a = $('#n-a').value, b = $('#n-b').value;
  const out = $('#n-result');
  if (!a.trim() && !b.trim()) { out.innerHTML = ''; return; }
  if (!street) { out.textContent = 'Which street is it on?'; return; }
  const c = neighborCandidates(state.houses, street, a, b, current.id);
  const btn = (n) => `<button type="button" class="btn small primary" data-num="${esc(n)}">Use ${esc(n)} ${esc(street)}</button>`;
  out.innerHTML = c.length === 1
    ? `It's probably <b>${esc(c[0])} ${esc(street)}</b>.<div class="btns">${btn(c[0])}</div>`
    : c.length > 1 && c.length <= 4
      ? `Could be ${c.map((n) => `<b>${esc(n)}</b>`).join(' or ')} — check the mailbox.<div class="btns">${c.map(btn).join('')}</div>`
      : 'Can’t work it out from those — numbers on one side of a street go up by 2. Type the number below instead.';
}
for (const id of ['#n-a', '#n-b', '#n-street']) $(id).addEventListener('input', renderNeighbor);
$('#n-result').addEventListener('click', (e) => {
  const n = e.target.closest('[data-num]')?.dataset.num;
  if (!n || !current) return;
  $('#f-number').value = n;
  $('#f-street').value = $('#n-street').value.trim();
  const at = centerOf(e.target);
  if (commitAddress()) { buzz(15); burst(...at, 'snow'); }
});

function commitAddress() {
  if (!current) return false;
  const number = $('#f-number').value.trim();
  const street = $('#f-street').value.trim().replace(/\s+/g, ' ');
  if (number === current.number && street === current.street) return false;
  const dup = findDuplicate(state.houses, number, street, current.id);
  if (dup) {
    $('#addr-error').textContent = `${addressText(dup)} is already on the map.`;
    return false;
  }
  current.number = number;
  current.street = street;
  if (number && street) current.verified = true; // you checked it at the door
  touch(current);
  save();
  fillSheet();
  updateMarker(current, true);
  renderAll();
  toast('Address saved');
  return true;
}
$('#f-number').addEventListener('change', commitAddress);
$('#f-street').addEventListener('change', commitAddress);

for (const [sel, field] of [['#f-name', 'name'], ['#f-phone', 'phone'], ['#f-price', 'price'], ['#f-notes', 'notes']]) {
  $(sel).addEventListener('input', (e) => {
    if (!current) return;
    current[field] = e.target.value;
    touch(current);
    save();
    if (field === 'price') renderForecast();
    if (field === 'name' || field === 'notes') renderList();
  });
}

$('#delete-house').addEventListener('click', () => {
  if (!current || !confirm(`Remove ${addressText(current)} from the map and list?`)) return;
  const id = current.id;
  state.houses = state.houses.filter((h) => h.id !== id);
  state.deleted.push(id);
  save();
  sheet.close();
  renderMarkers();
  renderAll();
  toast('House removed');
});

/* ================= houses list ================= */

const SHORT = { none: 'Not visited', noanswer: 'No answer', notinterested: 'Not interested', customer: 'Signed' };
const statusButtons = (attr, current) => STATUSES.map((s) => `<button type="button" class="s-${s.key}" ${attr}="${s.key}" aria-pressed="${current === s.key}"><i class="dot s-${s.key}"></i>${SHORT[s.key]}</button>`).join('');

// Search is by house number only: "7" finds 7, 70-79, 7xx…, exact match first.
function renderList() {
  const q = $('#search').value.replace(/\D/g, '');
  const rows = state.houses
    .filter((h) => !q || String(h.number).startsWith(q))
    .sort((a, b) => (String(a.number) === q ? 0 : 1) - (String(b.number) === q ? 0 : 1) || compareHouses(a, b));
  $('#house-list').innerHTML = rows.length
    ? rows.map((h) => `<li class="house-row s-${h.status}" data-row="${h.id}">
        <button type="button" class="row-main" data-id="${h.id}">${HOUSE_SVG}<span class="main"><span class="addr">${esc(addressText(h))}${h.verified ? '' : ' <span class="flag">· verify</span>'}</span></span></button>
        <div class="quick" role="group" aria-label="Status for ${esc(addressText(h))}">${statusButtons('data-set', h.status)}</div>
      </li>`).join('')
    : `<li class="empty">No house ${esc(q)} — add it below.</li>`;
}
$('#search').addEventListener('input', renderList);
$('#house-list').addEventListener('click', (e) => {
  const set = e.target.closest('[data-set]');
  if (set) {
    const id = set.closest('[data-row]').dataset.row;
    const h = byId(id);
    if (h) {
      setStatus(h, set.dataset.set, centerOf(set));
      document.querySelector(`[data-row="${id}"]`)?.classList.add('pop');
    }
    return;
  }
  const b = e.target.closest('button[data-id]');
  if (b) openHouse(b.dataset.id);
});

$('#streets').innerHTML = STREETS.map((s) => `<option value="${s}">`).join('');

// Add a house: just its number and status; the street comes from where you tap on the map.
let addStatus = 'none';
const renderAddStatus = () => { $('#add-status').innerHTML = statusButtons('data-add', addStatus); };
renderAddStatus();
$('#add-status').addEventListener('click', (e) => {
  const b = e.target.closest('[data-add]');
  if (b) { addStatus = b.dataset.add; renderAddStatus(); }
});
$('#add-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const number = e.target.number.value.trim();
  if (!number) return;
  $('#add-error').textContent = '';
  startPlacing({ number, status: addStatus });
  e.target.reset();
  addStatus = 'none';
  renderAddStatus();
});

/* ================= expenses ================= */

const expenseForm = $('#expense-form');
$('#category').innerHTML = CATEGORIES.map((c) => `<option>${c}</option>`).join('');
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
expenseForm.date.value = today();
expenseForm.addEventListener('change', (e) => {
  if (e.target.name === 'kind') $('#date-label').textContent = e.target.value === 'storm' ? 'Storm date' : 'Date';
});

expenseForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = expenseForm;
  const amount = Number(f.amount.value);
  if (!(amount > 0)) return;
  state.expenses.push(touch({ id: `e${Date.now()}`, kind: f.kind.value, amount, date: f.date.value, category: f.category.value, note: f.note.value.trim() }));
  save();
  f.amount.value = '';
  f.note.value = '';
  renderExpenses();
  renderForecast();
  buzz(15);
  toast(`Added ${money(amount)}`);
});

function expenseRow(e) {
  const fromSheet = e.id.startsWith('sheet-') ? '<span class="tag">from sheet</span>' : '';
  return `<div class="exp"><span class="main"><b>${esc(e.category)}</b>${fromSheet}${e.note ? `<br><small>${esc(e.note)}</small>` : ''}${e.kind === 'general' ? `<br><small>${esc(e.date)}</small>` : ''}</span><span class="amt">${money(e.amount)}</span><button type="button" data-del="${e.id}" aria-label="Delete ${esc(e.category)} ${money(e.amount)}">×</button></div>`;
}

function renderExpenses() {
  const storm = state.expenses.filter((e) => e.kind === 'storm');
  const general = state.expenses.filter((e) => e.kind === 'general').sort((a, b) => b.date.localeCompare(a.date));
  const sum = (list) => list.reduce((s, e) => s + e.amount, 0);
  const storms = stormTotals(state.expenses).reverse();
  const avg = storms.length ? sum(storm) / storms.length : 0;
  $('#expense-totals').innerHTML = `
    <div><small>Gear &amp; general</small><b>${money(sum(general))}</b></div>
    <div><small>Avg per storm</small><b>${money(Math.round(avg))}</b></div>
    <div><small>All costs</small><b>${money(sum(state.expenses))}</b></div>`;
  $('#expense-groups').innerHTML = `
    <section class="group"><h2><span>Per-storm costs</span><span>${money(sum(storm))}</span></h2>
      ${storms.length ? storms.map((s) => `<div class="storm"><h3><span>Storm ${esc(s.date)}</span><span>${money(s.total)}</span></h3>${storm.filter((e) => e.date === s.date).map(expenseRow).join('')}</div>`).join('') : '<p class="empty">No per-storm costs yet.</p>'}
    </section>
    <section class="group"><h2><span>General costs</span><span>${money(sum(general))}</span></h2>
      ${general.length ? `<div class="storm">${general.map(expenseRow).join('')}</div>` : '<p class="empty">No general costs yet.</p>'}
    </section>`;
}
$('#expense-groups').addEventListener('click', (e) => {
  const id = e.target.closest('[data-del]')?.dataset.del;
  const exp = state.expenses.find((x) => x.id === id);
  if (!exp || !confirm(`Delete ${exp.category} ${money(exp.amount)}?`)) return;
  state.expenses = state.expenses.filter((x) => x.id !== id);
  state.deleted.push(id);
  save();
  renderExpenses();
  renderForecast();
});

/* ================= forecast ================= */

for (const [sel, field] of [['#price-min', 'min'], ['#price-max', 'max'], ['#storm-expense', 'stormExpense']]) {
  $(sel).value = state.pricing[field];
  $(sel).addEventListener('input', (e) => {
    state.pricing[field] = e.target.value;
    touch(state.pricing);
    save();
    renderForecast(false);
  });
}

$('#customer-prices').addEventListener('input', (e) => {
  const h = byId(e.target.dataset.id);
  if (!h) return;
  h.price = e.target.value;
  touch(h);
  save();
  renderForecast(false);
});

// The profit wheel: the ring fills to the share of revenue you keep, the number counts up to the profit.
let wheelAnim = 0;
function renderWheel(f, animate) {
  const mid = (f.profitMin + f.profitMax) / 2;
  const rev = (f.revMin + f.revMax) / 2;
  const pct = rev > 0 ? Math.min(100, (Math.abs(mid) / rev) * 100) : mid < 0 ? 100 : 0;
  const wheel = $('#wheel');
  wheel.classList.toggle('neg', mid < 0);
  $('#wheel-label').textContent = mid < 0 ? 'Loss per storm' : 'Profit per storm';
  $('#wheel-range').textContent = f.profitMin === f.profitMax ? '' : `${money(f.profitMin)} to ${money(f.profitMax)}`;
  const general = state.expenses.filter((e) => e.kind === 'general').reduce((s, e) => s + e.amount, 0);
  $('#wheel-note').textContent = !f.customers.length
    ? 'Mark houses Signed to see your profit.'
    : mid > 0 && general > 0
      ? `Pays off your ${money(general)} of gear in about ${Math.ceil(general / mid)} storm${Math.ceil(general / mid) === 1 ? '' : 's'}.`
      : `${f.customers.length} signed house${f.customers.length === 1 ? '' : 's'}.`;
  const arc = $('#wheel-arc');
  const value = $('#wheel-value');
  cancelAnimationFrame(wheelAnim);
  if (!animate || reduceMotion.matches) {
    arc.style.strokeDasharray = `${pct} 100`;
    value.textContent = money(Math.round(mid));
    return;
  }
  wheel.classList.remove('spin');
  void wheel.offsetWidth;
  wheel.classList.add('spin');
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - t0) / 1500);
    const e = 1 - (1 - p) ** 4;
    arc.style.strokeDasharray = `${pct * e} 100`;
    value.textContent = money(Math.round(mid * e));
    if (p < 1) wheelAnim = requestAnimationFrame(step);
    else if (mid > 0) burst(...centerOf(value), 'signed');
  };
  wheelAnim = requestAnimationFrame(step);
}

function renderDoorStats() {
  const knocked = state.houses.filter((h) => h.status !== 'none').length;
  const signed = state.houses.filter((h) => h.status === 'customer').length;
  const today = visitedToday(state.houses);
  const rate = knocked ? Math.round((signed / knocked) * 100) : 0;
  $('#door-stats').innerHTML = `
    <div><b>${knocked}</b><small>Doors knocked</small></div>
    <div><b>${knocked ? `${rate}%` : '—'}</b><small>Sign rate</small></div>
    <div><b>${today.length}</b><small>Today${today.length ? ` · ${today.filter((h) => h.status === 'customer').length} signed` : ''}</small></div>`;
}

function renderForecast(rebuildCustomers = true, animateWheel = false) {
  const f = forecast(state.houses, state.pricing, state.expenses);
  renderDoorStats();
  renderWheel(f, animateWheel);
  if (rebuildCustomers) {
    $('#customer-prices').innerHTML = f.customers.length
      ? f.customers.map((h) => `<li><span class="addr">${esc(addressText(h))}${h.name ? `<br><small>${esc(h.name)}</small>` : ''}</span><input type="number" inputmode="decimal" min="0" step="1" data-id="${h.id}" value="${esc(h.price)}" placeholder="min–max" aria-label="Agreed price for ${esc(addressText(h))}"></li>`).join('')
      : '<li class="empty">No signed houses yet.</li>';
  }
  $('#storm-expense').placeholder = f.storms.length ? `${Math.round(f.avgStormExpense)} (average)` : '0';
  $('#storm-hint').textContent = f.storms.length
    ? `Leave blank to use the average of ${f.storms.length} logged storm${f.storms.length > 1 ? 's' : ''}: ${money(f.avgStormExpense)}.`
    : 'Log per-storm costs in Expenses, or type an estimate here.';

  const priceLine = f.agreed.length
    ? `${f.agreed.length} agreed price${f.agreed.length > 1 ? 's' : ''} = ${f.agreed.length > 1 && f.agreed.length <= 6 ? f.agreed.map((h) => money(h.price)).join(' + ') + ' = ' : ''}${money(f.agreedSum)}`
    : 'No agreed prices yet';
  const expenseLine = f.expenseSource === 'manual'
    ? `Storm expenses = ${money(f.expense)} (your estimate)`
    : f.expenseSource === 'average'
      ? `Storm expenses = average of ${f.storms.length} logged storm${f.storms.length > 1 ? 's' : ''} (${f.storms.map((s) => money(s.total)).join(', ')}) = ${money(f.expense)}`
      : 'Storm expenses = $0 (none logged or entered)';
  const missingPrice = f.open > 0 && (state.pricing.min === '' || state.pricing.max === '');
  $('#forecast-result').innerHTML = `
    <h2>One-storm forecast</h2>
    ${missingPrice ? '<p class="error">Set the minimum and maximum price above.</p>' : ''}
    <div class="big">
      <div><small>Revenue (min)</small><b>${money(f.revMin)}</b></div>
      <div><small>Revenue (max)</small><b>${money(f.revMax)}</b></div>
      <div><small>Storm expenses</small><b>${money(f.expense)}</b></div>
      <div><small>Signed houses</small><b>${f.customers.length}</b></div>
    </div>
    <h2>How this was calculated</h2>
    <ol class="calc">
      <li>${f.customers.length} signed house${f.customers.length === 1 ? '' : 's'}.</li>
      <li>${priceLine}; ${f.open} without an agreed price ${f.open === 1 ? 'uses' : 'use'} ${money(f.min)} (min) or ${money(f.max)} (max).</li>
      <li>Min revenue = ${money(f.agreedSum)} + ${f.open} × ${money(f.min)} = <b>${money(f.revMin)}</b></li>
      <li>Max revenue = ${money(f.agreedSum)} + ${f.open} × ${money(f.max)} = <b>${money(f.revMax)}</b></li>
      <li>${expenseLine}.</li>
      <li>Profit = revenue − expenses: ${money(f.revMin)} − ${money(f.expense)} = <b>${money(f.profitMin)}</b> to ${money(f.revMax)} − ${money(f.expense)} = <b>${money(f.profitMax)}</b></li>
      <li>The wheel shows the middle of that range; its ring is the share of revenue you keep. General costs (gear) are not taken out of a storm.</li>
    </ol>`;
}

/* ================= backup ================= */

$('#export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `snow-route-backup-${today()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('#import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.houses) || !Array.isArray(data.expenses)) throw new Error('shape');
    if (!confirm('Replace everything on this device with the backup?')) return;
    const now = Date.now(); // a restored backup counts as the newest copy everywhere
    Object.assign(state, { houses: data.houses.map((h) => touch(emptyHouse(h), now)), deleted: data.deleted ?? [], expenses: data.expenses.map((x) => touch({ ...x }, now)), pricing: touch({ min: '', max: '', stormExpense: '', ...data.pricing }, now) });
    mergeSeed(state, [], []);
    save();
    for (const [sel, field] of [['#price-min', 'min'], ['#price-max', 'max'], ['#storm-expense', 'stormExpense']]) $(sel).value = state.pricing[field];
    renderMarkers();
    renderAll();
    renderExpenses();
    toast('Backup restored');
  } catch {
    toast('That file is not a Snow Route backup.');
  }
});

/* ================= navigation ================= */

function showView(name) {
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== `view-${name}`;
  for (const b of document.querySelectorAll('.tabs button')) {
    if (b.dataset.view === name) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  if (name === 'map') applyView();
  if (name === 'forecast') renderForecast(true, true);
}
$('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-view]');
  if (b) { buzz(8); showView(b.dataset.view); }
});

function renderAll() {
  renderSummary();
  renderList();
  renderForecast();
}

/* ================= snowfall ================= */

const canvas = $('#snow');
const ctx = canvas.getContext('2d');
let flakes = [];
let raf = 0;
let last = 0;

function sizeSnow() {
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const n = Math.min(160, Math.round((innerWidth * innerHeight) / 3200));
  flakes = Array.from({ length: n }, () => {
    const z = 0.35 + Math.random() * 0.65; // depth: near flakes are bigger, faster, brighter
    return { x: Math.random() * innerWidth, y: Math.random() * innerHeight, z, r: 0.8 + z * 2.2, v: 18 + z * 42, p: Math.random() * 6.28 };
  });
}

function frame(t) {
  const dt = Math.min(0.05, (t - last) / 1000 || 0);
  last = t;
  const wind = Math.sin(t / 4000) * 14 + Math.sin(t / 1700) * 6;
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  ctx.strokeStyle = 'rgba(71,105,150,0.28)';
  for (const f of flakes) {
    f.y += f.v * dt;
    f.p += dt * 1.3;
    f.x += (Math.sin(f.p) * 10 + wind) * f.z * dt;
    if (f.y > innerHeight + 4) { f.y = -4; f.x = Math.random() * innerWidth; }
    if (f.x > innerWidth + 4) f.x = -4;
    if (f.x < -4) f.x = innerWidth + 4;
    ctx.globalAlpha = 0.45 + f.z * 0.5;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, 6.283);
    ctx.fill();
    if (f.z > 0.7) ctx.stroke();
  }
  ctx.globalAlpha = 1;
  raf = requestAnimationFrame(frame);
}

function updateSnow() {
  cancelAnimationFrame(raf);
  raf = 0;
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  if (reduceMotion.matches || document.hidden) return;
  last = performance.now();
  raf = requestAnimationFrame(frame);
}
sizeSnow();
updateSnow();
reduceMotion.addEventListener('change', updateSnow);
document.addEventListener('visibilitychange', updateSnow);
window.addEventListener('resize', () => { sizeSnow(); updateSnow(); });

/* ================= Google Sheet sync ================= */

// The phone always works from its own saved copy. Every few seconds after a change (and every minute),
// it reads the sheet, merges (newest edit of each house wins), and writes the result back.
const SYNC_KEY = 'snow-route.sync-url';
// Built-in link to your sheet's Apps Script web app: every phone syncs from first launch, no setup.
// A link pasted in Forecast → Google Sheet sync overrides it on that phone.
const BUILT_IN_SYNC_URL = 'https://script.google.com/macros/s/AKfycbz0Ach8uVdvd0akuDmSAf70VnpWoCcKUFPtgGkER_Pd0tGdqZ9lcji6H6gtOorn8Noy/exec';
let syncUrl = localStorage.getItem(SYNC_KEY) || BUILT_IN_SYNC_URL;
let syncTimer = 0, syncing = false, syncAgain = false, lastSync = 0, syncError = '';

function syncLabel() {
  const el = $('#sync-status');
  const dot = $('#sync-dot');
  const state_ = !syncUrl ? 'off' : syncing ? 'busy' : syncError ? 'err' : 'ok';
  dot.dataset.state = state_;
  dot.title = { off: 'Sheet sync is off', busy: 'Syncing…', err: syncError, ok: 'Synced with Google Sheet' }[state_];
  el.textContent = !syncUrl ? 'Off — paste your sync link above (see README).'
    : syncing ? 'Syncing…'
      : syncError ? syncError
        : lastSync ? `Synced ${new Date(lastSync).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Waiting to sync…';
}

function scheduleSync(delay = 3000) {
  if (!syncUrl) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, delay);
}

async function call(body) {
  const res = await fetch(syncUrl, body
    ? { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: AbortSignal.timeout(20000) }
    : { signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => null);
  if (!data || (!data.ok && !data.conflict)) throw new Error('bad');
  return data;
}

function applyMerged(m) {
  const before = JSON.stringify(toSheet(state));
  Object.assign(state, m);
  if (JSON.stringify(toSheet(state)) === before) return false;
  localStorage.setItem(KEY, JSON.stringify(state));
  if (current) current = byId(current.id) ?? null;
  for (const [sel, field] of [['#price-min', 'min'], ['#price-max', 'max'], ['#storm-expense', 'stormExpense']]) {
    if (document.activeElement !== $(sel)) $(sel).value = state.pricing[field] ?? '';
  }
  renderMarkers();
  renderAll();
  renderExpenses();
  return true;
}

async function sync() {
  if (!syncUrl) return;
  if (syncing) { syncAgain = true; return; }
  if (!navigator.onLine) { syncError = 'Offline — saved on this phone, will sync when you have signal.'; syncLabel(); return; }
  syncing = true;
  syncLabel();
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const remote = await call();
      const changed = applyMerged(mergeRemote(state, fromSheet(remote.tabs)));
      const tabs = toSheet(state);
      if (Object.keys(tabs).every((k) => JSON.stringify(tabs[k]) === JSON.stringify(remote.tabs?.[k]))) { lastSync = Date.now(); break; } // sheet already up to date
      const res = await call({ baseRev: remote.rev, tabs });
      if (res.ok) { lastSync = Date.now(); if (changed) toast('Synced with your Google Sheet'); break; }
      // conflict: another phone wrote in between — read again and merge
    }
    syncError = '';
  } catch {
    syncError = navigator.onLine ? 'Couldn’t reach the sheet — check the sync link. Your data is safe on this phone.' : 'Offline — saved on this phone, will sync when you have signal.';
  } finally {
    syncing = false;
    syncLabel();
    if (syncAgain) { syncAgain = false; scheduleSync(500); }
  }
}

$('#sync-url').value = syncUrl;
$('#sync-url').addEventListener('change', (e) => {
  const v = e.target.value.trim();
  if (v && !/^https:\/\/script\.google(usercontent)?\.com\//.test(v)) {
    syncError = 'That isn’t an Apps Script web app link — it starts with https://script.google.com/.';
    $('#sync-status').textContent = syncError;
    return;
  }
  if (v) localStorage.setItem(SYNC_KEY, v); else localStorage.removeItem(SYNC_KEY);
  syncUrl = v || BUILT_IN_SYNC_URL; // clearing the box goes back to the built-in link
  e.target.value = syncUrl;
  syncError = '';
  syncLabel();
  sync();
});
$('#sync-now').addEventListener('click', () => { buzz(10); sync(); });
window.addEventListener('online', () => scheduleSync(500));
document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(500); });
setInterval(() => { if (!document.hidden) sync(); }, 60000);
syncLabel();
scheduleSync(800);

/* ================= start ================= */

renderMarkers();
renderAll();
renderExpenses();
centerOn(HOME.x, HOME.y, Math.max(minScale(), 1.3));

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

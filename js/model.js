// Pure logic: no DOM, no storage. Everything here is unit-tested in tests/model.test.js.

export const MAX_STEP = 10;

export const PARTS = [
  { key: 'morning', label: 'Morning', hours: '05–12' },
  { key: 'afternoon', label: 'Afternoon', hours: '12–17' },
  { key: 'evening', label: 'Evening', hours: '17–05' },
];

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const RANGES = { '7d': 7, '30d': 30, '90d': 90, all: null };

const pad2 = (n) => String(n).padStart(2, '0');

// ---------- dates (always local time; a day ends at midnight)

export function dayKey(input) {
  const d = input instanceof Date ? input : new Date(input);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function dateFromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(date, n) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
}

export function partOf(ts) {
  const h = new Date(ts).getHours();
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 17) return 'afternoon';
  return 'evening';
}

/** Monday of the week containing the given day key. */
export function weekStartKey(key) {
  const d = dateFromKey(key);
  return dayKey(addDays(d, -((d.getDay() + 6) % 7)));
}

// ---------- values

/** Colour band for a net value (rounded first, so averages land on the same scale). */
export function level(value) {
  const r = Math.round(value);
  if (r <= -6) return 'deep-drain';
  if (r < 0) return 'drain';
  if (r === 0) return 'zero';
  if (r <= 5) return 'gain';
  return 'deep-gain';
}

/** "+3", "−2", "0"; with digits, "+2.5". Uses a true minus sign. */
export function formatSigned(value, digits = 0) {
  const abs = Math.abs(value).toFixed(digits);
  if (Number(abs) === 0) return (0).toFixed(digits);
  return (value > 0 ? '+' : '−') + abs;
}

// ---------- holding + / −

export const STEP_OPTIONS = [400, 600, 800, 1000];
export const ACCEL_FACTOR = 0.75; // with acceleration, each step takes 75% as long as the one before
export const MIN_STEP_MS = 120;

/**
 * When each step of a hold happens, in ms after the press: the times the value becomes
 * 2, 3, … MAX_STEP. Without acceleration every step takes stepMs; with it, steps shrink
 * towards MIN_STEP_MS.
 */
export function holdSchedule({ stepMs = 600, accelerate = false } = {}) {
  const times = [];
  let t = 0;
  let interval = stepMs;
  for (let v = 2; v <= MAX_STEP; v++) {
    t += interval;
    times.push(Math.round(t));
    if (accelerate) interval = Math.max(MIN_STEP_MS, interval * ACCEL_FACTOR);
  }
  return times;
}

/** Value reached after holding for ms. Starts at 1; one more per step, up to MAX_STEP. */
export function holdValue(ms, opts) {
  return 1 + holdSchedule(opts).filter((t) => ms >= t).length;
}

/**
 * One vibration pattern for a whole hold, so the phone plays a pulse at every step by
 * itself instead of relying on JavaScript timers. Format: [on, off, on, off, …] in ms.
 * fromMs: start partway through a hold (no pulse at that moment, just the remaining steps).
 */
export function holdPattern(schedule, { tick = 40, max = [60, 80, 60], fromMs = 0 } = {}) {
  const pattern = fromMs === 0 ? [tick] : [0];
  let at = fromMs + pattern[0]; // when the current pulse ends
  schedule.forEach((t, i) => {
    if (t <= fromMs) return;
    const pulse = i === schedule.length - 1 ? max : [tick];
    pattern.push(Math.max(0, Math.round(t - at)), ...pulse);
    at = t + pulse.reduce((a, b) => a + b, 0);
  });
  return pattern;
}

// ---------- entries

export function createEntry(value, { ts = Date.now(), comment = '', now = Date.now() } = {}) {
  return { id: crypto.randomUUID(), ts, value, comment, updatedAt: now, deleted: false };
}

/** Validate an entry from an import or from Drive. Returns a clean copy or null. */
export function sanitizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { id, ts, value, comment = '', updatedAt, deleted = false } = raw;
  if (typeof id !== 'string' || !id || id.length > 100) return null;
  if (!Number.isFinite(ts) || !Number.isInteger(value) || value === 0 || Math.abs(value) > MAX_STEP) return null;
  return {
    id,
    ts,
    value,
    comment: typeof comment === 'string' ? comment.slice(0, 500) : '',
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : ts,
    deleted: deleted === true,
  };
}

export const live = (entries) => entries.filter((e) => !e.deleted);

export function summarize(entries) {
  let gains = 0;
  let drains = 0;
  for (const e of entries) {
    if (e.value > 0) gains += e.value;
    else drains += e.value;
  }
  return { net: gains + drains, gains, drains, count: entries.length };
}

/** Map of day key -> live entries of that day, each list in time order. */
export function byDay(entries) {
  const days = new Map();
  for (const e of live(entries)) {
    const k = dayKey(e.ts);
    if (!days.has(k)) days.set(k, []);
    days.get(k).push(e);
  }
  for (const list of days.values()) list.sort((a, b) => a.ts - b.ts);
  return days;
}

// ---------- sync merge: per entry, latest edit wins; deletions are tombstones

const newer = (x, y) => x.updatedAt > y.updatedAt || (x.updatedAt === y.updatedAt && x.deleted && !y.deleted);

/** Merge b into a. Unchanged entries of a keep their object identity. */
export function mergeEntries(a, b) {
  const byId = new Map(a.map((e) => [e.id, e]));
  for (const e of b) {
    const cur = byId.get(e.id);
    if (!cur || newer(e, cur)) byId.set(e.id, e);
  }
  return [...byId.values()];
}

export function sameEntries(a, b) {
  if (a.length !== b.length) return false;
  const byId = new Map(a.map((e) => [e.id, e]));
  return b.every((e) => {
    const o = byId.get(e.id);
    return o && o.updatedAt === e.updatedAt && o.deleted === e.deleted;
  });
}

// ---------- comments

export const normalizeComment = (c) => (c ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Group entries by comment, ignoring case and spacing. Label = the most used spelling. */
export function commentGroups(entries) {
  const groups = new Map();
  for (const e of entries) {
    const norm = normalizeComment(e.comment);
    if (!norm) continue;
    let g = groups.get(norm);
    if (!g) groups.set(norm, (g = { norm, count: 0, sum: 0, lastTs: 0, forms: new Map() }));
    g.count++;
    g.sum += e.value;
    g.lastTs = Math.max(g.lastTs, e.ts);
    const form = e.comment.trim().replace(/\s+/g, ' ');
    g.forms.set(form, (g.forms.get(form) ?? 0) + 1);
  }
  for (const g of groups.values()) g.label = [...g.forms].sort((x, y) => y[1] - x[1])[0][0];
  return groups;
}

/** Past comments for autocomplete: prefix matches first, then same sign, then most used. */
export function suggest(entries, query = '', { sign = 0, limit = 4 } = {}) {
  const q = normalizeComment(query);
  let groups = [...commentGroups(live(entries)).values()];
  if (q) groups = groups.filter((g) => g.norm !== q && g.norm.includes(q));
  const score = (g) => (q && g.norm.startsWith(q) ? 4 : 0) + (sign && Math.sign(g.sum) === sign ? 2 : 0);
  return groups
    .sort((a, b) => score(b) - score(a) || b.count - a.count || b.lastTs - a.lastTs)
    .slice(0, limit)
    .map((g) => g.label);
}

export function rankComments(entries, limit = 5) {
  const rows = [...commentGroups(entries).values()].map((g) => ({
    label: g.label,
    count: g.count,
    sum: g.sum,
    avg: g.sum / g.count,
  }));
  return {
    gains: rows.filter((r) => r.sum > 0).sort((a, b) => b.sum - a.sum || b.count - a.count).slice(0, limit),
    drains: rows.filter((r) => r.sum < 0).sort((a, b) => a.sum - b.sum || b.count - a.count).slice(0, limit),
  };
}

// ---------- stats (days without entries are left out of every average)

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function periods(days, keyOf, next) {
  if (!days.length) return [];
  const groups = new Map();
  for (const d of days) {
    const k = keyOf(d.key);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(d.net);
  }
  const keys = [...groups.keys()];
  const last = keys[keys.length - 1];
  const out = [];
  for (let k = keys[0]; k <= last; k = next(k)) {
    const nets = groups.get(k) ?? [];
    out.push({ key: k, avg: mean(nets), days: nets.length });
  }
  return out;
}

const nextWeek = (k) => dayKey(addDays(dateFromKey(k), 7));
const monthOf = (k) => k.slice(0, 7);
const nextMonth = (k) => {
  const [y, m] = k.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${pad2(m + 1)}`;
};

export function computeStats(entries, range = '30d', now = new Date()) {
  const n = RANGES[range];
  const startKey = n ? dayKey(addDays(now, -(n - 1))) : '';
  const days = [...byDay(entries)]
    .filter(([k]) => k >= startKey)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, list]) => ({ key, list, ...summarize(list) }));

  return {
    days: days.length,
    avg: mean(days.map((d) => d.net)),
    avgGains: mean(days.map((d) => d.gains)),
    avgDrains: mean(days.map((d) => d.drains)),
    parts: PARTS.map((p) => {
      const nets = days
        .map((d) => d.list.filter((e) => partOf(e.ts) === p.key))
        .filter((l) => l.length)
        .map((l) => summarize(l).net);
      return { ...p, avg: mean(nets), days: nets.length };
    }),
    weekdays: WEEKDAYS.map((_, i) => {
      const nets = days.filter((d) => (dateFromKey(d.key).getDay() + 6) % 7 === i).map((d) => d.net);
      return { avg: mean(nets), days: nets.length };
    }),
    weeks: periods(days, weekStartKey, nextWeek),
    months: periods(days, monthOf, nextMonth),
    comments: rankComments(days.flatMap((d) => d.list)),
  };
}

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

// ---------- when did it happen? An exact time, a part of the day, or unspecified

/** Entries can say "sometime this morning" instead of an exact time; 'day' = unspecified. */
export const WHENS = ['morning', 'afternoon', 'evening', 'day'];
const PART_HOURS = { morning: [5, 9], afternoon: [12, 14], evening: [17, 19] }; // [starts, typical]

/**
 * The timestamp to store for something that happened on day `key`. A part of the day gets a
 * typical hour (or now, if that is earlier), so lists stay in order; unspecified gets midnight.
 * Exact times use `time` ("HH:MM"). Returns null if that moment hasn't happened yet.
 */
export function whenTs(key, when, time = '12:00', now = Date.now()) {
  const d = dateFromKey(key);
  const at = (h, m = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
  if (when === 'day') return at(0) <= now ? at(0) : null;
  if (PART_HOURS[when]) {
    const [starts, typical] = PART_HOURS[when];
    return at(starts) <= now ? Math.min(at(typical), now) : null;
  }
  const [h, m] = String(time).split(':').map(Number);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  const ts = at(h, m);
  return ts <= now + 60_000 ? ts : null;
}

/** Part of the day an entry counts towards in stats; null when unspecified. */
export const entryPart = (e) => (e.when === 'day' ? null : PART_HOURS[e.when] ? e.when : partOf(e.ts));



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

// ---------- entries

export function createEntry(value, { ts = Date.now(), when = null, comment = '', now = Date.now() } = {}) {
  return { id: crypto.randomUUID(), ts, when, value, comment, updatedAt: now, deleted: false };
}

const EARLIEST = Date.UTC(2000, 0, 1);
const DAY_MS = 86_400_000;

/**
 * Validate an entry from an import or from Drive. Returns a clean copy or null.
 * Times must be real dates (2000 → tomorrow), so a crafted file cannot break stats or
 * win every future sync merge with a huge updatedAt.
 */
export function sanitizeEntry(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const { id, ts, when = null, value, comment = '', updatedAt, deleted = false } = raw;
  const latest = now + DAY_MS;
  if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) return null;
  if (!Number.isFinite(ts) || ts < EARLIEST || ts > latest) return null;
  if (!Number.isInteger(value) || value === 0 || Math.abs(value) > MAX_STEP) return null;
  const isDeleted = deleted === true;
  return {
    id,
    ts,
    when: WHENS.includes(when) ? when : null,
    value,
    comment: isDeleted || typeof comment !== 'string' ? '' : comment.slice(0, 500),
    updatedAt: Number.isFinite(updatedAt) && updatedAt >= EARLIEST ? Math.min(updatedAt, latest) : ts,
    deleted: isDeleted,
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

// ---------- edits, deletes and undo. The new updatedAt always beats the old one, so the change wins a sync.

export const editEntry = (e, changes, now = Date.now()) => ({ ...e, ...changes, updatedAt: Math.max(now, e.updatedAt + 1) });

/** Raise or lower a value by `by` steps. There is no 0: +1 and −1 are one step apart. Stops at ±MAX_STEP. */
export function stepValue(value, by) {
  let v = value + by;
  if (v === 0 || Math.sign(v) !== Math.sign(value)) v += Math.sign(by);
  return Math.max(-MAX_STEP, Math.min(MAX_STEP, v));
}

/**
 * What pressing + or − (`by`: how much) does: change the entry that is open, or log a new one
 * if none is. Returns the entry to store.
 */
export function pressEntry(entries, openId, by, now = Date.now()) {
  const open = live(entries).find((e) => e.id === openId);
  return open ? editEntry(open, { value: stepValue(open.value, by) }, now) : createEntry(by, { ts: now, now });
}

/**
 * Tombstones for the live entries among `ids`. The note text is erased too; only a blank
 * marker stays, so syncs know the entry is gone.
 */
export function deleteEntries(entries, ids, now = Date.now()) {
  const wanted = new Set(ids);
  return live(entries).filter((e) => wanted.has(e.id)).map((e) => editEntry(e, { deleted: true, comment: '' }, now));
}

/**
 * Undo a delete: bring back `removed` (the entries as they were before it), notes included.
 * Entries that are no longer here, or that a sync already brought back, are left alone.
 * Returns only the entries that change.
 */
export function restoreEntries(entries, removed, now = Date.now()) {
  const before = new Map(removed.map((e) => [e.id, e]));
  return entries.filter((e) => e.deleted && before.has(e.id))
    .map((e) => editEntry(e, { deleted: false, comment: before.get(e.id).comment }, now));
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

// ---------- keywords: "honde wandelen" and "honde stap" both count towards "honde"

// Filler words in English, Afrikaans and Dutch that say nothing about what gave or drained energy.
const STOPWORDS = new Set(`
a an the and or but with without to of in on at for from by about after before during into over
under up down out off again then so too very just my me i im we our us you your he she his her him
they them their it its this that these those is am are was were be been being have has had do does
did not no yes got get go went going some any all more most other own same than can will would
should could also really still back today tonight yesterday morning afternoon evening night
die en ek is n met van na vir by op te om nie wat jy hy sy ons hulle het sal kan maar ook toe dan
nou al baie meer as oor uit aan tot weer dit hierdie daardie dat wees gaan word gister vandag
de een naar voor niet ik jij je zij ze wij heb hebben maar zo deze er bij
`.trim().split(/\s+/));

const fold = (w) => w.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Meaningful words in a note, lower case, without accents, filler words or numbers. */
export function keywords(comment) {
  return (comment ?? '').match(/[\p{L}\p{N}]+/gu)?.map(fold).filter((w) => w.length > 1 && !/^\d+$/.test(w) && !STOPWORDS.has(w)) ?? [];
}

/**
 * Parse the "same meaning" setting: one group per line, words separated by = or commas,
 * e.g. "wandelen = stap = walk". Returns a list of word lists.
 */
export function parseSynonyms(text) {
  return (text ?? '').split('\n')
    .map((line) => line.split(/[=,]/).flatMap((part) => keywords(part)))
    .filter((words) => words.length > 1);
}

/**
 * A function mapping each word to its group key. Word endings are forgiven (hond, honde;
 * walk, walks, walked: the shorter word must have 4+ letters and the longer may add up to 2),
 * then same-meaning groups are joined.
 */
export function keywordKey(words, synonyms = []) {
  const all = [...new Set([...words, ...synonyms.flat()])].sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  const root = new Map();
  const roots = [];
  for (const w of all) {
    const r = roots.find((r) => r.length >= 4 && w.length - r.length <= 2 && w.startsWith(r));
    if (r) root.set(w, r);
    else { roots.push(w); root.set(w, w); }
  }
  const alias = new Map();
  for (const group of synonyms) {
    const canonical = alias.get(root.get(group[0])) ?? root.get(group[0]);
    for (const w of group) {
      const r = root.get(w);
      const old = alias.get(r);
      if (old && old !== canonical) for (const [k, v] of alias) if (v === old) alias.set(k, canonical);
      alias.set(r, canonical);
    }
  }
  return (w) => {
    const r = root.get(w) ?? w;
    return alias.get(r) ?? r;
  };
}

/** Top gains and drains by keyword. An entry counts once per keyword, however often it says it. */
export function rankKeywords(entries, { synonyms = [], limit = 5 } = {}) {
  const words = entries.map((e) => keywords(e.comment));
  const keyOf = keywordKey(words.flat(), synonyms);
  const groups = new Map();
  entries.forEach((e, i) => {
    const seen = new Set();
    for (const w of new Set(words[i])) {
      const k = keyOf(w);
      let g = groups.get(k);
      if (!g) groups.set(k, (g = { count: 0, sum: 0, forms: new Map() }));
      g.forms.set(w, (g.forms.get(w) ?? 0) + 1);
      if (seen.has(k)) continue;
      seen.add(k);
      g.count++;
      g.sum += e.value;
    }
  });
  const rows = [...groups.values()].map((g) => ({
    label: [...g.forms].sort((x, y) => y[1] - x[1] || x[0].length - y[0].length).slice(0, 3).map(([w]) => w).join(' / '),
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
  for (let k = keys[0], guard = 0; k <= last && guard < 5000; k = next(k), guard++) {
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

export function computeStats(entries, range = '30d', now = new Date(), { synonyms = [] } = {}) {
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
        .map((d) => d.list.filter((e) => entryPart(e) === p.key))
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
    unspecified: days.reduce((n, d) => n + d.list.filter((e) => e.when === 'day').length, 0),
    comments: rankComments(days.flatMap((d) => d.list)),
    keywords: rankKeywords(days.flatMap((d) => d.list), { synonyms }),
  };
}

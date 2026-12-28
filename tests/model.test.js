import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dayKey, partOf, weekStartKey, level, formatSigned, sanitizeEntry, summarize, byDay,
  mergeEntries, sameEntries, suggest, rankComments, computeStats,
  editEntry, deleteEntries, restoreEntries, pressEntry,
} from '../js/model.js';

const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
let n = 0;
const entry = (value, ts, comment = '', extra = {}) => ({ id: `e${++n}`, ts, value, comment, updatedAt: ts, deleted: false, ...extra });

test('day boundary is local midnight', () => {
  assert.equal(dayKey(at(2026, 12, 21, 23, 59)), '2026-12-21');
  assert.equal(dayKey(at(2026, 12, 22, 0, 0)), '2026-12-22');
});

test('parts of the day', () => {
  assert.equal(partOf(at(2026, 1, 1, 4, 59)), 'evening');
  assert.equal(partOf(at(2026, 1, 1, 5, 0)), 'morning');
  assert.equal(partOf(at(2026, 1, 1, 11, 59)), 'morning');
  assert.equal(partOf(at(2026, 1, 1, 12, 0)), 'afternoon');
  assert.equal(partOf(at(2026, 1, 1, 17, 0)), 'evening');
});

test('weeks start on Monday', () => {
  assert.equal(weekStartKey('2026-12-21'), '2026-12-21'); // Monday
  assert.equal(weekStartKey('2026-12-27'), '2026-12-21'); // Sunday
  assert.equal(weekStartKey('2027-01-01'), '2026-12-28'); // across the year
});

test('colour scale', () => {
  const cases = [[-25, 'deep-drain'], [-6, 'deep-drain'], [-5, 'drain'], [-1, 'drain'], [0, 'zero'],
    [1, 'gain'], [5, 'gain'], [6, 'deep-gain'], [30, 'deep-gain'], [-0.4, 'zero'], [5.6, 'deep-gain'], [-5.4, 'drain']];
  for (const [v, want] of cases) assert.equal(level(v), want, `level(${v})`);
});

test('signed formatting uses a real minus and no sign on zero', () => {
  assert.equal(formatSigned(3), '+3');
  assert.equal(formatSigned(-2), '−2');
  assert.equal(formatSigned(0), '0');
  assert.equal(formatSigned(-0.04, 1), '0.0');
  assert.equal(formatSigned(2.25, 1), '+2.3');
});

test('sanitize rejects bad entries', () => {
  assert.equal(sanitizeEntry({ id: 'a', ts: 1, value: 0 }), null);
  assert.equal(sanitizeEntry({ id: 'a', ts: 1, value: 11 }), null);
  assert.equal(sanitizeEntry({ id: 'a', ts: 1, value: 1.5 }), null);
  assert.equal(sanitizeEntry({ ts: 1, value: 1 }), null);
  const ts = at(2026, 6, 1);
  assert.deepEqual(sanitizeEntry({ id: 'a', ts, value: -3, comment: 7 }), { id: 'a', ts, when: null, value: -3, comment: '', updatedAt: ts, deleted: false });
  const now = at(2026, 12, 21);
  assert.equal(sanitizeEntry({ id: 'a', ts: 1e300, value: 1 }, now), null, 'absurd time');
  assert.equal(sanitizeEntry({ id: 'a', ts: 5, value: 1 }, now), null, 'before 2000');
  assert.equal(sanitizeEntry({ id: 'a', ts: now + 3 * 86_400_000, value: 1 }, now), null, 'future');
  assert.equal(sanitizeEntry({ id: '<img>', ts, value: 1 }, now), null, 'odd id');
  assert.equal(sanitizeEntry({ id: 'a', ts, value: 1, updatedAt: 1e308 }, now).updatedAt, now + 86_400_000, 'updatedAt clamped');
  assert.equal(sanitizeEntry({ id: 'a', ts, value: 1, comment: 'secret', deleted: true }, now).comment, '', 'tombstones carry no text');
  assert.equal(Object.getPrototypeOf(sanitizeEntry(JSON.parse(`{"id":"a","ts":${ts},"value":1,"__proto__":{"x":1}}`), now)), Object.prototype);
});

test('summary splits gains and drains', () => {
  assert.deepEqual(summarize([entry(3, 1), entry(-1, 2), entry(5, 3)]), { net: 7, gains: 8, drains: -1, count: 3 });
});

test('byDay hides deleted entries and sorts by time', () => {
  const a = entry(1, at(2026, 1, 1, 9));
  const b = entry(2, at(2026, 1, 1, 8));
  const c = entry(3, at(2026, 1, 1, 10), '', { deleted: true });
  assert.deepEqual(byDay([a, b, c]).get('2026-01-01'), [b, a]);
});

test('merge: latest edit wins, deletions stick, identity kept', () => {
  const local = [entry(1, 100), entry(2, 100)];
  const remote = [
    { ...local[0], value: 4, updatedAt: 200 },
    { ...local[1], deleted: true, updatedAt: 50 }, // older delete loses
    entry(-2, 300),
  ];
  const merged = mergeEntries(local, remote);
  assert.equal(merged.length, 3);
  assert.equal(merged.find((e) => e.id === local[0].id).value, 4);
  assert.equal(merged.find((e) => e.id === local[1].id), local[1]);
  assert.ok(sameEntries(merged, mergeEntries(remote, local)));
  const tie = mergeEntries([local[1]], [{ ...local[1], deleted: true }]);
  assert.equal(tie[0].deleted, true, 'a delete wins a tie');
});

test('deleting a day tombstones only that day, and wipes the notes', () => {
  const a = entry(3, at(2026, 1, 1, 9), 'Gym');
  const b = entry(-2, at(2026, 1, 1, 23, 59), 'Meeting');
  const next = entry(1, at(2026, 1, 2, 0), 'Walk');
  const gone = entry(4, at(2026, 1, 1, 10), '', { deleted: true });
  const all = [a, b, next, gone];
  const now = at(2026, 1, 3);
  const changed = deleteEntries(all, byDay(all).get('2026-01-01').map((e) => e.id), now);
  assert.deepEqual(changed, [
    { ...a, deleted: true, comment: '', updatedAt: now },
    { ...b, deleted: true, comment: '', updatedAt: now },
  ]);
  assert.deepEqual([...byDay(mergeEntries(all, changed)).keys()], ['2026-01-02']);
  assert.equal(a.comment, 'Gym', 'the originals are untouched, so they can be restored');
  assert.deepEqual(deleteEntries(all, [gone.id, 'unknown'], now), [], 'nothing live to delete');
});

test('undo brings back entries with their notes and wins over the synced delete', () => {
  const a = entry(3, at(2026, 1, 1, 9), 'Gym', { when: 'morning' });
  const b = entry(-2, at(2026, 1, 1, 14), 'Meeting');
  const now = at(2026, 1, 3);
  const deleted = deleteEntries([a, b], [a.id, b.id], now);
  const restored = restoreEntries(deleted, [a, b], now); // same millisecond
  assert.deepEqual(restored, [{ ...a, updatedAt: now + 1 }, { ...b, updatedAt: now + 1 }]);
  assert.deepEqual(mergeEntries(deleted, restored), restored);
  assert.deepEqual(mergeEntries(restored, deleted), restored);
});

test('undo skips entries that were erased or already brought back by a sync', () => {
  const a = entry(3, at(2026, 1, 1, 9), 'Gym');
  const b = entry(-2, at(2026, 1, 1, 14), 'Meeting');
  const edited = { ...a, comment: 'Edited elsewhere', updatedAt: at(2026, 1, 4) };
  assert.deepEqual(restoreEntries([edited], [a, b]), []);
});

test('an edit always gets a later updatedAt, even if the clock went back', () => {
  const e = entry(3, 100, 'Gym', { updatedAt: 500 });
  assert.equal(editEntry(e, { value: 4 }, 200).updatedAt, 501);
  assert.equal(editEntry(e, { value: 4 }, 900).updatedAt, 900);
});

test('pressing + or − with no entry open logs a new one', () => {
  const e = pressEntry([entry(3, 100)], null, -2, 500);
  assert.equal(e.value, -2);
  assert.equal(e.ts, 500);
  assert.notEqual(e.id, `e${n}`);
});

test('pressing + or − while an entry is open changes that entry', () => {
  const open = entry(1, 100, 'walk', { when: 'morning' });
  const list = [entry(5, 50), open];
  assert.deepEqual(pressEntry(list, open.id, 1, 500), { ...open, value: 2, updatedAt: 500 });
  assert.equal(pressEntry(list, open.id, 4, 500).value, 5, 'a hold adds more');
});

test('pressing past zero skips it, and stops at ±10', () => {
  const after = (value, by) => {
    const open = entry(value, 100);
    return pressEntry([open], open.id, by).value;
  };
  assert.equal(after(1, -1), -1);
  assert.equal(after(-1, 1), 1);
  assert.equal(after(2, -3), -2);
  assert.equal(after(-2, 4), 3);
  assert.equal(after(3, -2), 1);
  assert.equal(after(10, 1), 10);
  assert.equal(after(-8, -5), -10);
  assert.equal(after(-10, 10), 1);
});

test('pressing after a sync deleted the open entry logs a new one', () => {
  const gone = entry(4, 100, '', { deleted: true });
  const e = pressEntry([gone], gone.id, 1);
  assert.notEqual(e.id, gone.id);
  assert.equal(e.value, 1);
  assert.equal(e.deleted, false);
});

test('suggestions group by case and spacing, prefix first', () => {
  const list = [entry(3, 1, 'Gym'), entry(3, 2, 'gym '), entry(3, 3, 'GYM'), entry(3, 4, 'Gym'),
    entry(-1, 5, 'Frustrating meeting'), entry(3, 6, 'Walk dogs'), entry(3, 7, 'Big gym day')];
  assert.deepEqual(suggest(list, 'gy'), ['Gym', 'Big gym day']);
  assert.deepEqual(suggest(list, '', { sign: -1, limit: 1 }), ['Frustrating meeting']);
  assert.deepEqual(suggest(list, 'gym'), ['Big gym day'], 'an exact match is not suggested');
});

test('comment ranking ignores entries without comments', () => {
  const r = rankComments([entry(3, 1, 'Walk dogs'), entry(3, 2, 'walk dogs'), entry(-1, 3, 'Meeting'), entry(5, 4, '')]);
  assert.deepEqual(r.gains, [{ label: 'Walk dogs', count: 2, sum: 6, avg: 3 }]);
  assert.deepEqual(r.drains, [{ label: 'Meeting', count: 1, sum: -1, avg: -1 }]);
});

test('stats leave out empty days and fill period gaps with null', () => {
  const now = new Date(2026, 11, 21, 20); // Mon 21 Dec 2026
  const list = [
    entry(3, at(2026, 12, 21, 7), 'Gym'),      // morning
    entry(-1, at(2026, 12, 21, 14), 'Meeting'), // afternoon
    entry(5, at(2026, 12, 21, 19)),            // evening
    entry(-2, at(2026, 12, 19, 8)),            // Sat, morning
    entry(4, at(2026, 12, 1, 9)),              // Tue, 3 weeks earlier
    entry(9, at(2026, 10, 1, 9)),              // outside 30d
  ];
  const s = computeStats(list, '30d', now);
  assert.equal(s.days, 3);
  assert.equal(s.avg, (7 - 2 + 4) / 3);
  assert.deepEqual(s.parts.map((p) => [p.avg, p.days]), [[(3 - 2 + 4) / 3, 3], [-1, 1], [5, 1]]);
  assert.deepEqual(s.weekdays[0], { avg: 7, days: 1 }); // Monday
  assert.deepEqual(s.weekdays[5], { avg: -2, days: 1 }); // Saturday
  assert.deepEqual(s.weekdays[2], { avg: null, days: 0 });
  assert.deepEqual(s.weeks.map((w) => [w.key, w.avg]), [
    ['2026-11-30', 4], ['2026-12-07', null], ['2026-12-14', -2], ['2026-12-21', 7],
  ]);
  assert.deepEqual(s.months.map((m) => m.key), ['2026-12']);
  assert.equal(computeStats(list, 'all', now).months.map((m) => m.key).join(), '2026-10,2026-11,2026-12');
  assert.equal(computeStats(list, 'all', now).months[1].avg, null);
});

test('hold steps: steady and accelerating', async () => {
  const { holdValue } = await import('../js/model.js');
  assert.equal(holdValue(0), 1);
  assert.equal(holdValue(599), 1);
  assert.equal(holdValue(600), 2);
  assert.equal(holdValue(3000), 6);
  assert.equal(holdValue(60_000), 10, 'caps at 10');
  assert.equal(holdValue(1999, { stepMs: 1000 }), 2);
  // accelerate at 600 ms: steps of 600, 450, 337.5, 253.1, 189.8, 142.4, 120, 120, 120
  assert.equal(holdValue(600, { accelerate: true }), 2);
  assert.equal(holdValue(1049, { accelerate: true }), 2);
  assert.equal(holdValue(1050, { accelerate: true }), 3);
  // cumulative: 600, 1050, 1387.5, 1640.6, 1830.5, 1972.9, 2092.9, 2212.9, 2332.9
  assert.equal(holdValue(2332, { accelerate: true }), 9);
  assert.equal(holdValue(2333, { accelerate: true }), 10);
});


test('sanitizeEntry ignores extra arguments from Array.map', async () => {
  const { sanitizeEntry } = await import('../js/model.js');
  const ts = Date.now() - 1000;
  const list = [{ id: 'a', ts, value: 1 }, { id: 'b', ts, value: 2 }].map((e) => sanitizeEntry(e));
  assert.equal(list.filter(Boolean).length, 2);
});

test('when: parts of the day get a typical time, never in the future', async () => {
  const { whenTs, entryPart } = await import('../js/model.js');
  const now = at(2026, 12, 22, 15, 30);
  assert.equal(whenTs('2026-12-22', 'morning', undefined, now), at(2026, 12, 22, 9));
  assert.equal(whenTs('2026-12-22', 'afternoon', undefined, now), at(2026, 12, 22, 14));
  assert.equal(whenTs('2026-12-22', 'evening', undefined, now), null); // not yet
  assert.equal(whenTs('2026-12-21', 'evening', undefined, now), at(2026, 12, 21, 19));
  assert.equal(whenTs('2026-12-22', 'day', undefined, now), at(2026, 12, 22, 0));
  assert.equal(whenTs('2026-12-22', 'afternoon', undefined, at(2026, 12, 22, 12, 10)), at(2026, 12, 22, 12, 10)); // clamped to now
  assert.equal(whenTs('2026-12-22', null, '08:15', now), at(2026, 12, 22, 8, 15));
  assert.equal(whenTs('2026-12-22', null, '16:00', now), null);
  assert.equal(whenTs('2026-12-22', null, '', now), null);
  assert.equal(entryPart({ ts: at(2026, 1, 1, 0), when: 'day' }), null);
  assert.equal(entryPart({ ts: at(2026, 1, 1, 9), when: 'evening' }), 'evening');
  assert.equal(entryPart({ ts: at(2026, 1, 1, 9), when: null }), 'morning');
});

test('when survives sanitize; unknown values are dropped', () => {
  const base = { id: 'w1', ts: at(2026, 1, 1), value: 2, updatedAt: at(2026, 1, 1) };
  assert.equal(sanitizeEntry({ ...base, when: 'evening' }).when, 'evening');
  assert.equal(sanitizeEntry({ ...base, when: 'midnight' }).when, null);
  assert.equal(sanitizeEntry(base).when, null);
});

test('stats: unspecified entries count for the day but not for a part of the day', () => {
  const now = new Date(2026, 11, 22, 20);
  const st = computeStats([
    entry(3, at(2026, 12, 22, 0), '', { when: 'day' }),
    entry(-1, at(2026, 12, 22, 9), '', { when: 'morning' }),
  ], '7d', now);
  assert.equal(st.avg, 2);
  assert.equal(st.parts[0].avg, -1);
  assert.equal(st.parts[1].avg, null);
  assert.equal(st.unspecified, 1);
});

test('keywords: filler words, accents and numbers are dropped', async () => {
  const { keywords } = await import('../js/model.js');
  assert.deepEqual(keywords('Honde wandelen met my vrou'), ['honde', 'wandelen', 'vrou']);
  assert.deepEqual(keywords('Walked the dogs, 5 km!'), ['walked', 'dogs', 'km']);
  assert.deepEqual(keywords('Café'), ['cafe']);
  assert.deepEqual(keywords(''), []);
});

test('keyword ranking groups shared words, word endings and same-meaning words', async () => {
  const { rankKeywords, parseSynonyms } = await import('../js/model.js');
  const list = [
    entry(3, at(2026, 1, 1), 'honde wandelen'),
    entry(2, at(2026, 1, 2), 'Honde stap'),
    entry(1, at(2026, 1, 3), 'hond stap met hond'),
    entry(-2, at(2026, 1, 4), 'work meeting'),
    entry(-1, at(2026, 1, 5), 'meetings'),
    entry(4, at(2026, 1, 6), 'workout'),
  ];
  let r = rankKeywords(list);
  assert.deepEqual(r.gains[0], { label: 'honde / hond', count: 3, sum: 6, avg: 2 });
  assert.equal(r.drains[0].label, 'meeting / meetings');
  assert.equal(r.drains[0].sum, -3);
  assert.ok(r.gains.some((g) => g.label === 'workout' && g.sum === 4), 'work and workout stay apart');

  const syn = parseSynonyms('wandelen = stap\n\njust one\nwalk, stroll');
  assert.deepEqual(syn, [['wandelen', 'stap'], ['walk', 'stroll']]);
  r = rankKeywords(list, { synonyms: syn });
  const walk = r.gains.find((g) => g.label.includes('stap'));
  assert.equal(walk.sum, 6);
  assert.equal(walk.count, 3);
});

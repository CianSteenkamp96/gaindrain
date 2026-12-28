import * as store from './store.js';
import * as sync from './sync.js';
import { APP_VERSION, APP_URL } from './config.js';
import {
  MAX_STEP, STEP_OPTIONS, holdValue, PARTS, WEEKDAYS, RANGES, dayKey, dateFromKey, addDays, level, formatSigned,
  summarize, byDay, live, createEntry, pressEntry, stepValue, sanitizeEntry, suggest, computeStats, WHENS, whenTs, parseSynonyms,
} from './model.js';
import { renderChart } from './charts.js';

// Refuse to run inside someone else's page (clickjacking).
if (window.top !== window.self) {
  document.body.textContent = 'Open gain/drain directly.';
  throw new Error('gain/drain must not be framed');
}

// ---------- helpers

const $ = (sel) => document.querySelector(sel);

/** Tiny DOM builder. Strings become text nodes, so notes can never inject HTML. */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}
const fill = (root, ...kids) => root.replaceChildren(...kids.flat().filter(Boolean));

const lvl = (v) => `lvl-${level(v)}`;
const sign = (v) => (v > 0 ? 'pos' : 'neg');
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

// Each step of a hold gives a short vibration; reaching the max gives a double one.
// Chrome blocks vibration until the page has had one tap, so the very first hold after
// opening the app is silent.
const TICK = 50;
const MAX_BUZZ = [60, 80, 60];

const vib = (pattern) => navigator.vibrate?.(pattern);

const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmtLong = (d) => d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
const hhmm = (ts) => {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const WHEN_LABEL = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', day: 'Unspecified' };
/** The time column of an entry: its clock time, its part of the day, or a dash if unspecified. */
const entryTime = (e) => (e.when === 'day' ? '—' : WHEN_LABEL[e.when] ?? fmtTime(e.ts));

/**
 * Chips for when something happened: an exact time, a part of the day, or unspecified.
 * onPick({ when, time }) may return false to refuse (the chips then stay as they were).
 * Picking updates the chips in place, so a native time picker that is open keeps working.
 */
function whenPicker({ when, time, disabled = [], onPick }) {
  let cur = when ?? null;
  const input = h('input', { type: 'time', class: 'when-time num', value: time, 'aria-label': 'Exact time' });
  const buttons = WHENS.map((w) => h('button', { type: 'button', disabled: disabled.includes(w), onclick: () => pick(w) }, WHEN_LABEL[w]));
  const paint = () => {
    input.classList.toggle('on', cur === null);
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(WHENS[i] === cur)));
  };
  function pick(w) {
    if (onPick({ when: w, time: input.value }) === false) return;
    cur = w;
    paint();
  }
  input.addEventListener('click', () => cur !== null && pick(null));
  input.addEventListener('change', () => input.value && pick(null));
  paint();
  const el = h('div', { class: 'when', role: 'group', 'aria-label': 'When did it happen?' }, input, buttons);
  el.time = () => input.value;
  return el;
}

function fmtDay(key) {
  const now = new Date();
  if (key === dayKey(now)) return 'Today';
  if (key === dayKey(addDays(now, -1))) return 'Yesterday';
  const d = dateFromKey(key);
  return d.toLocaleDateString([], {
    weekday: 'short', day: 'numeric', month: 'short',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}
function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ts).toLocaleDateString();
}

const readPrefs = () => {
  try {
    return JSON.parse(localStorage.getItem('gd.prefs')) ?? {};
  } catch {
    return {};
  }
};
const prefs = {
  range: '30d', period: 'week', style: 'bar', stepMs: 600, accelerate: false, rankBy: 'keyword', synonyms: '',
  ...readPrefs(),
};
const savePrefs = () => localStorage.setItem('gd.prefs', JSON.stringify(prefs));

const ui = { view: 'today', day: null, today: dayKey(new Date()), persisted: false };

// ---------- install (Chrome on Android offers this once the app qualifies)

let installEvent = null;
const installed = () => matchMedia('(display-mode: standalone)').matches;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  if (store.ready) render();
});
window.addEventListener('appinstalled', () => {
  installEvent = null;
  toast('Installed. Open gain/drain from your home screen');
  if (store.ready) render();
});
async function install() {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice.catch(() => null);
  installEvent = null;
  render();
}

function installCard() {
  if (!installEvent || localStorage.getItem('gd.installDismissed')) return null;
  return h('section', { class: 'card install' },
    h('div', {}, h('div', {}, 'Install gain/drain'), h('div', { class: 'muted small' }, 'One tap from your home screen, works offline.')),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn ghost small', onclick: () => { localStorage.setItem('gd.installDismissed', '1'); render(); } }, 'Not now'),
      h('button', { class: 'btn small', onclick: install }, 'Install')));
}

// ---------- toast

let toastTimer;
function toast(message, action, ms = action ? 4000 : 2000) {
  const t = $('#toast');
  fill(t, h('span', {}, message), action && h('button', { class: 'link', onclick: () => { t.classList.remove('show'); action.run(); } }, action.label));
  t.classList.toggle('interactive', Boolean(action));
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.remove('show'); showUndo(); }, ms);
  if (undo && !action) undo.until += ms; // Undo comes back after this message, with its time intact
}
const saveFailed = () => toast('Could not save. Is storage full?');

// ---------- undo for deletes

const UNDO_MS = 8000;
let undo = null; // { removed, message, until }: what the Undo button brings back. In memory only, never on disk.
// until is on performance.now()'s clock, which the phone correcting its time can't move.
const canUndo = () => undo !== null && undo.until > performance.now();

function showUndo() {
  if (!canUndo()) return void (undo = null);
  toast(undo.message, { label: 'Undo', run: runUndo }, undo.until - performance.now());
}

function runUndo() {
  const removed = undo?.removed ?? [];
  undo = null;
  store.restore(removed).catch(saveFailed);
}

/** Delete entries and offer Undo. Deleting more while Undo is still on offer adds to it. */
function deleteWithUndo(ids, message) {
  const earlier = canUndo() ? undo.removed : [];
  const removed = [...earlier, ...live(store.all()).filter((e) => ids.includes(e.id))];
  store.remove(ids).catch(saveFailed);
  undo = {
    removed,
    message: earlier.length ? `${plural(removed.length, 'entry', 'entries')} deleted` : message,
    until: performance.now() + UNDO_MS,
  };
  showUndo();
}

// ---------- navigation

const VIEWS = ['today', 'history', 'stats', 'settings'];

function show(view) {
  if (view === 'history') ui.day = null; // the History tab always opens on the list
  ui.view = view;
  for (const v of VIEWS) $(`#view-${v}`).hidden = v !== view;
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === view)));
  $('#pad').hidden = view !== 'today';
  document.body.classList.toggle('on-today', view === 'today');
  if (view !== 'today') sheet.close();
  render();
  window.scrollTo(0, 0);
}

function render() {
  ({ today: renderToday, history: renderHistory, stats: renderStats, settings: renderSettings })[ui.view]();
}

// ---------- shared pieces

function hero(entries, caption) {
  const s = summarize(entries);
  return h('div', { class: 'hero' },
    h('div', { class: 'date' }, caption),
    h('div', { class: `net num ${lvl(s.net)}`, 'aria-label': `Net energy ${formatSigned(s.net)}` }, formatSigned(s.net)),
    s.count > 0 && h('div', { class: 'split num' },
      h('span', { class: 'pos', title: 'Gains' }, `+${s.gains}`),
      h('span', { class: 'neg', title: 'Drains' }, `−${Math.abs(s.drains)}`)));
}

function entryList(entries) {
  return h('ul', { class: 'entries' }, entries.map((e) =>
    h('li', {}, h('button', { class: 'entry-btn', onclick: () => editor.open({ entry: e }) },
      h('span', { class: `entry-time num${e.when ? ' approx' : ''}`, title: e.when === 'day' ? 'No time of day' : null }, entryTime(e)),
      h('span', { class: `entry-val num ${sign(e.value)}` }, formatSigned(e.value)),
      h('span', { class: `entry-note${e.comment ? '' : ' empty'}` }, e.comment || 'add note')))));
}

// ---------- Today

function yesterdayCard(days, now) {
  const key = dayKey(addDays(now, -1));
  const list = days.get(key);
  if (!list?.length || localStorage.getItem('gd.dismissed') === key) return null;
  const s = summarize(list);
  const top = list.reduce((a, b) => (b.value > a.value ? b : a));
  const low = list.reduce((a, b) => (b.value < a.value ? b : a));
  const line = (label, e) => h('div', {}, h('span', { class: 'muted' }, `${label} `), h('span', { class: `num ${sign(e.value)}` }, formatSigned(e.value)), e.comment ? ` ${e.comment}` : '');
  return h('section', { class: 'card summary', 'aria-label': 'Yesterday' },
    h('div', { class: 'summary-head' }, h('span', {}, 'Yesterday'),
      h('button', { class: 'icon-btn small', 'aria-label': 'Dismiss', onclick: () => { localStorage.setItem('gd.dismissed', key); renderToday(); } }, '×')),
    h('div', { class: 'summary-body' },
      h('div', { class: `summary-net num ${lvl(s.net)}` }, formatSigned(s.net)),
      h('div', { class: 'summary-lines' }, top.value > 0 && line('Top gain', top), low.value < 0 && line('Top drain', low))));
}

function renderToday() {
  const now = new Date();
  const days = byDay(store.all());
  const list = days.get(dayKey(now)) ?? [];
  fill($('#view-today'),
    installCard(),
    yesterdayCard(days, now),
    hero(list, fmtLong(now)),
    list.length
      ? entryList([...list].reverse())
      : h('p', { class: 'empty-state' }, 'Tap + when something gives you energy, − when it drains you. Hold to go bigger.'));
}

// ---------- History

function renderHistory() {
  const root = $('#view-history');
  if (ui.day) return renderDay(root, ui.day);
  const days = byDay(store.all());
  const keys = [...days.keys()].sort().reverse();
  fill(root,
    h('div', { class: 'h-head' }, h('h2', {}, 'History'),
      h('button', { class: 'btn ghost small', onclick: () => editor.open({ day: ui.today }) }, '+ Add entry')),
    keys.length
      ? h('div', {}, keys.map((k) => {
        const s = summarize(days.get(k));
        return h('button', { class: 'day-row', onclick: () => { ui.day = k; renderHistory(); window.scrollTo(0, 0); } },
          h('div', {}, h('div', { class: 'd-date' }, fmtDay(k)),
            h('div', { class: 'd-sub num' }, `+${s.gains}  −${Math.abs(s.drains)} · ${plural(s.count, 'entry', 'entries')}`)),
          h('div', { class: `d-net num ${lvl(s.net)}` }, formatSigned(s.net)));
      }))
      : h('p', { class: 'empty-state' }, 'No days logged yet.'));
}

function renderDay(root, key) {
  const list = byDay(store.all()).get(key) ?? [];
  fill(root,
    h('button', { class: 'back', onclick: () => { ui.day = null; renderHistory(); } }, '‹ History'),
    hero(list, fmtLong(dateFromKey(key))),
    list.length ? entryList(list) : h('p', { class: 'empty-state' }, 'No entries on this day.'),
    h('button', { class: 'btn ghost wide', onclick: () => editor.open({ day: key }) }, '+ Add entry to this day'),
    list.length > 0 && h('button', { class: 'btn danger wide', onclick: () => deleteDay(key, list) }, 'Delete this day'));
}

async function deleteDay(key, list) {
  const count = plural(list.length, 'entry', 'entries');
  const pick = await choose('Delete this day?', `This deletes ${list.length === 1 ? 'the' : 'all'} ${count} on ${fmtLong(dateFromKey(key))}.`,
    [{ label: 'Delete day', value: true, kind: 'danger' }, { label: 'Cancel', value: false }]);
  if (!pick) return;
  const ids = (byDay(store.all()).get(key) ?? []).map((e) => e.id); // a sync may have changed the day meanwhile
  ui.day = null; // back to the list
  deleteWithUndo(ids, `Day deleted · ${plural(ids.length, 'entry', 'entries')}`);
  window.scrollTo(0, 0);
}

// ---------- Stats

function seg(options, current, onPick, label) {
  return h('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(([value, text]) =>
    h('button', { 'aria-pressed': String(value === current), onclick: () => onPick(value) }, text)));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function periodLabels(key, period) {
  if (period === 'month') {
    const [y, m] = key.split('-').map(Number);
    return { label: m === 1 ? `Jan ’${String(y).slice(2)}` : MONTHS[m - 1], title: `${MONTHS[m - 1]} ${y}` };
  }
  const d = dateFromKey(key);
  return { label: `${d.getDate()} ${MONTHS[d.getMonth()]}`, title: `Week of ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` };
}

/** Chart with a readout line above it and a data table below it. */
function chartBlock(series, style, ariaLabel) {
  const readout = h('div', { class: 'readout', 'aria-live': 'polite' });
  const say = (d) => fill(readout, h('b', {}, d.title), ' · ',
    d.value == null ? 'no entries' : `${formatSigned(d.value, 1)} avg · ${plural(d.days, 'day')}`);
  const { svg, select } = renderChart(series, { style, ariaLabel, onSelect: say });
  const lastWithData = series.map((d) => d.value != null).lastIndexOf(true);
  if (lastWithData >= 0) select(lastWithData);
  const table = h('details', { class: 'data' }, h('summary', {}, 'Show as table'),
    h('table', {}, h('tr', {}, h('th', {}, 'Period'), h('th', {}, 'Avg day'), h('th', {}, 'Days')),
      series.map((d) => h('tr', {}, h('td', {}, d.title), h('td', { class: 'num' }, d.value == null ? '–' : formatSigned(d.value, 1)), h('td', { class: 'num' }, String(d.days))))));
  return [readout, svg, table];
}

function rankCard(title, rows, empty, controls) {
  return h('section', { class: 'card' }, h('h3', {}, title, controls),
    rows.length
      ? h('ul', { class: 'rank' }, rows.map((r) => h('li', {},
        h('span', { class: 'r-label' }, r.label),
        h('span', { class: 'r-meta num' }, h('span', { class: sign(r.sum) }, formatSigned(r.sum)), ` · ${formatSigned(r.avg, 1)} avg · ${r.count}×`))))
      : h('p', { class: 'muted small' }, empty));
}

function renderStats() {
  const root = $('#view-stats');
  const st = computeStats(store.all(), prefs.range, new Date(), { synonyms: parseSynonyms(prefs.synonyms) });
  const head = h('div', { class: 'h-head' }, h('h2', {}, 'Stats'),
    seg(Object.keys(RANGES).map((k) => [k, k === 'all' ? 'All' : k]), prefs.range, (v) => { prefs.range = v; savePrefs(); renderStats(); }, 'Range'));
  if (!st.days) return fill(root, head, h('p', { class: 'empty-state' }, 'Nothing logged in this period yet.'));

  const periods = prefs.period === 'month' ? st.months : st.weeks;
  const trend = periods.map((p) => ({ ...periodLabels(p.key, prefs.period), value: p.avg, days: p.days }));
  const weekday = st.weekdays.map((w, i) => ({ label: WEEKDAYS[i], title: WEEKDAYS[i], value: w.avg, days: w.days }));
  const hint = 'Add notes to your entries to see what gives and what drains.';
  const ranked = prefs.rankBy === 'note' ? st.comments : st.keywords;
  const rankBy = h('span', { class: 'controls' }, seg([['keyword', 'Keywords'], ['note', 'Whole notes']], prefs.rankBy,
    (v) => { prefs.rankBy = v; savePrefs(); renderStats(); }, 'Group by'));

  fill(root,
    head,
    h('section', { class: 'card headline' },
      h('div', { class: 'muted small' }, 'Average day'),
      h('div', { class: `big num ${lvl(st.avg)}` }, formatSigned(st.avg, 1)),
      h('div', { class: 'muted small num' }, `${plural(st.days, 'day')} logged · gains `, h('span', { class: 'pos' }, `+${st.avgGains.toFixed(1)}`), ' · drains ', h('span', { class: 'neg' }, `−${Math.abs(st.avgDrains).toFixed(1)}`))),
    h('div', { class: 'tiles' }, st.parts.map((p) => h('div', { class: 'tile' },
      h('div', { class: 't-l' }, p.label), h('div', { class: 't-h num' }, p.hours),
      h('div', { class: `t-v num ${p.avg == null ? 'muted' : lvl(p.avg)}` }, p.avg == null ? '–' : formatSigned(p.avg, 1)),
      h('div', { class: 't-n' }, p.days ? plural(p.days, 'day') : 'no entries')))),
    st.unspecified > 0 && h('p', { class: 'muted small tiles-note' },
      `${plural(st.unspecified, 'entry', 'entries')} with no time of day ${st.unspecified === 1 ? 'is' : 'are'} left out of these three.`),
    h('section', { class: 'card' },
      h('h3', {}, `Average day per ${prefs.period}`, h('span', { class: 'controls' },
        seg([['week', 'Weeks'], ['month', 'Months']], prefs.period, (v) => { prefs.period = v; savePrefs(); renderStats(); }, 'Period'),
        seg([['bar', 'Bars'], ['line', 'Line']], prefs.style, (v) => { prefs.style = v; savePrefs(); renderStats(); }, 'Chart style'))),
      chartBlock(trend, prefs.style, `Average daily energy per ${prefs.period}`)),
    h('section', { class: 'card' }, h('h3', {}, 'Average by weekday'), chartBlock(weekday, 'bar', 'Average daily energy by weekday')),
    rankCard('Top gains', ranked.gains, hint, rankBy),
    rankCard('Top drains', ranked.drains, hint));
}

// ---------- Settings

function renderSettings() {
  const s = sync.getState();
  const entries = live(store.all());
  const nDays = byDay(entries).size;

  let drive;
  if (!sync.configured) {
    drive = [h('p', { class: 'muted' }, 'Drive sync is not set up for this copy of the app. See SETUP-GOOGLE.md.')];
  } else if (!s.account) {
    drive = [
      h('p', {}, 'Sign in to back up your entries to your own Google Drive and see them on all your devices.'),
      h('p', { class: 'muted small' }, 'Only a hidden app folder is used; the app cannot see anything else in your Drive.'),
      // Google's script loads only once you reach for the button, not on every visit to Settings.
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', onpointerdown: () => sync.preload().catch(() => {}), onclick: signIn }, 'Sign in with Google')),
    ];
  } else {
    const status = {
      syncing: 'Syncing…',
      reconnect: 'Paused: tap Sync now to reconnect.',
      error: `Last sync failed: ${s.error}`,
    }[s.status] ?? (s.lastSync ? `Last synced ${ago(s.lastSync)}` : 'Not synced yet');
    drive = [
      h('p', {}, `Signed in as ${s.account.email || s.account.name || 'Google account'}`),
      h('p', { class: 'muted small' }, status),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => runSync(true), disabled: s.status === 'syncing' }, 'Sync now'),
        h('button', { class: 'btn ghost', onclick: signOut }, 'Sign out')),
    ];
  }

  fill($('#view-settings'),
    h('div', { class: 'h-head' }, h('h2', {}, 'Settings')),
    h('section', { class: 'card set' }, h('h3', {}, 'Google Drive sync'), drive),
    h('section', { class: 'card set' }, h('h3', {}, 'Holding + / −'),
      h('div', { class: 'set-row' }, h('span', {}, 'Step every'),
        seg(STEP_OPTIONS.map((ms) => [ms, `${ms / 1000}s`]), prefs.stepMs, (v) => { prefs.stepMs = v; savePrefs(); renderSettings(); }, 'Step time')),
      h('div', { class: 'set-row' }, h('span', {}, 'Accelerate'),
        seg([[false, 'Off'], [true, 'On']], prefs.accelerate, (v) => { prefs.accelerate = v; savePrefs(); renderSettings(); }, 'Accelerate')),
      h('p', { class: 'muted small' }, prefs.accelerate
        ? `Starts at one step per ${prefs.stepMs / 1000}s and speeds up the longer you hold: ±10 in about ${timeToMax()}s.`
        : `One step per ${prefs.stepMs / 1000}s: ±10 after ${timeToMax()}s.`)),
    keywordsCard(),
    h('section', { class: 'card set' }, h('h3', {}, 'Share gain/drain'),
      h('p', {}, 'Scan to open the app on a phone, then tap Install.'),
      h('img', { class: 'qr', src: 'icons/qr.svg', width: '200', height: '200', alt: `QR code for ${APP_URL}` }),
      h('p', { class: 'muted small center url' }, APP_URL),
      h('div', { class: 'btn-row center' },
        navigator.share && h('button', { class: 'btn ghost', onclick: shareLink }, 'Share link'),
        h('button', { class: 'btn ghost', onclick: copyLink }, 'Copy link'),
        installEvent && h('button', { class: 'btn', onclick: install }, 'Install app')),
      installed() && h('p', { class: 'muted small center' }, 'Installed on this device.')),
    h('section', { class: 'card set' }, h('h3', {}, 'Your data'),
      h('p', {}, `${plural(entries.length, 'entry', 'entries')} across ${plural(nDays, 'day')}, stored on this device.`),
      h('p', { class: 'muted small' }, ui.persisted ? 'The browser has agreed not to clear it automatically.' : 'Install the app to your home screen so the browser keeps your data.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn ghost', onclick: exportData }, 'Export JSON'),
        h('button', { class: 'btn ghost', onclick: () => $('#importFile').click() }, 'Import JSON'),
        h('button', { class: 'btn danger', onclick: eraseDevice }, 'Erase this device'))),
    h('div', { class: 'about' },
      h('div', { class: 'wm' }, h('span', { class: 'g' }, 'gain'), '/', h('span', { class: 'd' }, 'drain')),
      h('p', { class: 'muted small' }, `Manage your energy, not your time · v${APP_VERSION}`)));
}

function keywordsCard() {
  const box = h('textarea', { class: 'field', rows: '3', maxlength: '2000', spellcheck: 'false', autocapitalize: 'none',
    placeholder: 'wandelen = stap\nwalk = stroll', 'aria-label': 'Words that mean the same thing' });
  box.value = prefs.synonyms;
  box.addEventListener('input', () => { prefs.synonyms = box.value; savePrefs(); });
  return h('section', { class: 'card set' }, h('h3', {}, 'Stats keywords'),
    h('p', {}, 'Top gains and drains count the words in your notes, so “honde wandelen” and “honde stap” both add up under “honde”. Word endings are forgiven: hond = honde, walk = walks.'),
    h('p', { class: 'muted small' }, 'Words that mean the same thing, one group per line:'),
    box,
    h('p', { class: 'muted small' }, 'Kept on this device only.'));
}

/** Seconds of holding needed to reach MAX_STEP with the current settings. */
function timeToMax() {
  let ms = 0;
  while (holdValue(ms, prefs) < MAX_STEP) ms += 10;
  return (Math.ceil(ms / 100) / 10).toFixed(1);
}

function shareLink() {
  navigator.share({ title: 'gain/drain', text: 'Track where your energy goes.', url: APP_URL }).catch(() => {});
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(APP_URL);
    toast('Link copied');
  } catch {
    toast(APP_URL);
  }
}

/** A small modal with buttons. Resolves to the chosen value, or null if dismissed. */
function choose(title, message, options) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'choice' },
      h('h2', {}, title),
      h('p', { class: 'muted small' }, message),
      h('div', { class: 'choice-actions' }, options.map((o) =>
        h('button', { class: `btn ${o.kind ?? 'ghost'}`, onclick: () => { resolve(o.value); dlg.close(); } }, o.label))));
    dlg.addEventListener('close', () => { dlg.remove(); resolve(null); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

let syncHold = false; // no syncing while the user decides what to do with another account's entries

async function signIn() {
  try {
    syncHold = true;
    await sync.signIn();
    const email = sync.getState().account.email;
    const previous = sync.lastAccount();
    const count = live(store.all()).length;
    if (previous && previous !== email && count > 0) {
      const pick = await choose('Different Google account',
        `This device has ${plural(count, 'entry', 'entries')} that belong to ${previous}. What should happen to them?`,
        [
          { label: `Start fresh as ${email}`, value: 'fresh', kind: '' },
          { label: `Merge them into ${email}`, value: 'merge' },
          { label: 'Cancel', value: null },
        ]);
      if (pick === 'fresh') await store.clearAll();
      if (!pick) {
        sync.signOut();
        return toast('Signed out. Nothing was synced');
      }
    }
    toast('Signed in');
    syncHold = false;
    runSync(true);
  } catch (e) {
    toast(e.message || 'Sign-in failed');
  } finally {
    syncHold = false;
  }
}

async function signOut() {
  const pick = await choose('Sign out of Google?', 'Your Google Drive copy stays as it is. Other devices keep syncing.', [
    { label: 'Sign out, keep entries here', value: 'keep', kind: '' },
    { label: 'Sign out and erase this device', value: 'erase', kind: 'danger' },
    { label: 'Cancel', value: null },
  ]);
  if (!pick) return;
  sync.signOut();
  if (pick === 'erase') {
    await store.clearAll();
    sync.forgetLastAccount();
  }
  toast(pick === 'erase' ? 'Signed out and erased' : 'Signed out');
}

async function eraseDevice() {
  const n = live(store.all()).length;
  const signedIn = Boolean(sync.getState().account);
  const pick = await choose('Erase this device?',
    `This removes all ${plural(n, 'entry', 'entries')} from this phone. Export first if you want a copy.` +
      (signedIn ? ' You are signed in, so your Google Drive copy stays and will sync back; sign out first to keep this device empty.' : ''),
    [{ label: 'Erase', value: true, kind: 'danger' }, { label: 'Cancel', value: false }]);
  if (!pick) return;
  await store.clearAll();
  if (!signedIn) sync.forgetLastAccount();
  toast('This device is erased');
}

function exportData() {
  const data = { app: 'gaindrain', version: 1, exportedAt: new Date().toISOString(), entries: store.all() };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = h('a', { href: url, download: `gaindrain-${dayKey(new Date())}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importData(file) {
  try {
    const data = JSON.parse(await file.text());
    const list = (Array.isArray(data) ? data : data?.entries ?? []).map((e) => sanitizeEntry(e)).filter(Boolean);
    if (!list.length) return toast('No entries found in that file');
    const changed = await store.mergeIn(list, 'local');
    toast(changed ? `Imported ${plural(changed, 'change')}` : 'Already up to date');
  } catch {
    toast('That file is not a gain/drain export');
  }
}

// ---------- Drive sync scheduling

let syncTimer;
let syncDirty = false;

function scheduleSync(delay = 1500) {
  if (!sync.configured || !sync.getState().account) return;
  syncDirty = true;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => runSync(false), delay);
}

async function runSync(interactive) {
  if (!sync.configured || !sync.getState().account || syncHold) return;
  if (sync.isSyncing()) return void (syncDirty = true);
  syncDirty = false;
  try {
    const merged = await sync.sync(store.all(), { interactive });
    if (merged) await store.mergeIn(merged, 'sync');
  } catch {
    // The status chip and Settings show what went wrong.
  }
  if (syncDirty && sync.getState().status === 'idle') scheduleSync(300);
}

function paintSyncChip(s) {
  const chip = $('#syncChip');
  const text = s.account ? { reconnect: 'Sync paused · tap', error: 'Sync failed · retry' }[s.status] : null;
  chip.hidden = !text;
  chip.textContent = text ?? '';
}

// ---------- Hold-to-log buttons

function holdButton(btn, dir) {
  const overlay = $('#hold');
  const num = $('#holdNum');
  const cap = $('#holdCap');
  const dots = $('#holdDots');
  let st = null; // steps: how far this hold has got; the value it leads to depends on the entry that is open

  const valueAt = (steps) => {
    const open = sheet.current();
    return open ? stepValue(open.value, dir * steps) : dir * steps;
  };
  const atMax = (value) => value === dir * MAX_STEP;

  function paint() {
    const value = valueAt(st.steps);
    num.textContent = formatSigned(value);
    num.className = `hold-num num ${sign(value)}`;
    dots.className = `hold-dots ${sign(value)}`;
    fill(dots, Array.from({ length: MAX_STEP }, (_, i) => h('span', { class: i < Math.abs(value) ? 'on' : '' })));
    cap.textContent = st.out ? 'Release to cancel' : atMax(value) ? 'Max · release to save' : 'Release to save';
    overlay.classList.toggle('cancel', st.out);
    btn.classList.toggle('cancel', st.out);
  }

  function tick() {
    const ms = performance.now() - st.t0;
    const steps = holdValue(ms, prefs);
    if (steps !== st.steps) {
      const before = valueAt(st.steps);
      const value = valueAt(steps);
      st.steps = steps;
      if (!st.out && value !== before) vib(atMax(value) ? MAX_BUZZ : TICK);
      paint();
    }
    if (!st.shown && ms > 250) {
      st.shown = true;
      paint();
      overlay.classList.add('show');
    }
  }

  function start(id) {
    st = { id, t0: performance.now(), steps: 1, out: false, shown: false };
    sheet.pause(); // an open entry must not close itself halfway through a hold
    vib(TICK); // "1"
    btn.classList.add('pressed');
    st.timer = setInterval(tick, 40);
  }

  function end(commit) {
    if (!st) return;
    clearInterval(st.timer);
    const by = dir * st.steps;
    const ok = commit && !st.out;
    st = null;
    btn.classList.remove('pressed', 'cancel');
    overlay.classList.remove('show', 'cancel');
    if (ok) logPress(by);
    sheet.resume();
  }

  btn.addEventListener('pointerdown', (e) => {
    if (st || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault(); // no focus steal, no text selection, no long-press menu
    btn.setPointerCapture(e.pointerId);
    start(e.pointerId);
  });
  btn.addEventListener('pointermove', (e) => {
    if (!st || st.id !== e.pointerId) return;
    const r = btn.getBoundingClientRect();
    const m = 24;
    const out = e.clientX < r.left - m || e.clientX > r.right + m || e.clientY < r.top - m || e.clientY > r.bottom + m;
    if (out !== st.out) {
      st.out = out; // no step vibrations while releasing would cancel
      paint();
    }
  });
  btn.addEventListener('pointerup', (e) => st?.id === e.pointerId && end(true));
  btn.addEventListener('pointercancel', (e) => st?.id === e.pointerId && end(false));
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      if (!st) start('key');
    }
  });
  btn.addEventListener('keyup', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && st?.id === 'key') end(true);
  });

  return {
    keyStart: () => !st && start('key'),
    keyEnd: (commit) => st?.id === 'key' && end(commit),
  };
}

/** + or − was pressed: change the entry in the note sheet, or log a new one if the sheet is closed. */
function logPress(by) {
  const open = sheet.current();
  const entry = pressEntry(store.all(), open?.id, by);
  store.put(entry).catch(saveFailed);
  if (entry.id === open?.id) sheet.changed(entry);
  else sheet.open(entry);
}

// ---------- Note sheet (slides up after each entry, closes itself after 5 s if ignored).
// While it is open, + and − change its entry instead of logging another.

const sheet = (() => {
  const el = $('#sheet');
  const input = $('#sheetInput');
  let entry = null;
  let timer = null;
  let autoClose = false; // until you touch the sheet or type in it

  /** When it happened: defaults to the moment it was logged; one tap for a part of the day. */
  function whenRow(e) {
    const day = dayKey(e.ts);
    const now = Date.now();
    const logged = hhmm(e.ts);
    fill($('#sheetWhen'), whenPicker({
      when: e.when,
      time: logged,
      disabled: WHENS.filter((w) => whenTs(day, w, '', now) === null),
      onPick: ({ when, time }) => {
        const ts = whenTs(day, when, time, Date.now());
        if (ts === null) return toast('That time has not happened yet'), false;
        if (!entry) return false;
        store.update(entry.id, { ts, when });
        entry = store.all().find((x) => x.id === entry.id) ?? entry;
        return true;
      },
    }));
  }

  function chips() {
    const options = suggest(store.all(), input.value, { sign: Math.sign(entry?.value ?? 0), limit: 5 });
    fill($('#sheetChips'), options.map((label) => h('button', { type: 'button', onclick: () => { input.value = label; save(); } }, label)));
  }

  function pause() {
    clearTimeout(timer);
    el.classList.remove('counting');
  }

  /** Start the countdown afresh, unless the sheet is in use. */
  function resume() {
    pause();
    if (!entry || !autoClose) return;
    void el.offsetWidth; // restart the countdown bar
    el.classList.add('counting');
    timer = setTimeout(close, 5000);
  }

  function stay() {
    autoClose = false;
    pause();
  }

  /** Attach whatever was typed to the entry; a note is never thrown away. */
  function keep() {
    const comment = input.value.trim();
    if (entry && comment && comment !== entry.comment) store.update(entry.id, { comment });
  }

  /** The entry has a new value; a note being typed stays as it is. */
  function changed(e) {
    entry = e;
    const saved = $('#sheetSaved');
    saved.textContent = `${formatSigned(e.value)} saved`;
    saved.className = `num ${sign(e.value)}`;
    chips();
  }

  function open(e) {
    keep();
    input.value = '';
    changed(e);
    whenRow(e);
    el.classList.add('open');
    autoClose = true;
    resume();
  }

  /** The entry in the open sheet as it is stored now, or null (closed, or a sync deleted it). */
  const current = () => (entry && live(store.all()).find((e) => e.id === entry.id)) ?? null;

  function close() {
    keep();
    pause();
    el.classList.remove('open');
    if (document.activeElement === input) input.blur();
    entry = null;
  }

  const save = close;

  input.addEventListener('input', () => { stay(); chips(); });
  el.addEventListener('pointerdown', stay);
  $('#sheetForm').addEventListener('submit', (e) => { e.preventDefault(); save(); });
  $('#sheetClose').addEventListener('click', close);
  $('#sheetUndo').addEventListener('click', () => {
    if (entry) store.remove([entry.id]);
    input.value = '';
    close();
    toast('Undone');
  });
  input.addEventListener('keydown', (e) => e.key === 'Escape' && close());

  return { open, close, changed, current, pause, resume };
})();

// ---------- Editor dialog (edit, delete, or add a missed entry)

const editor = (() => {
  const dlg = $('#editor');
  let current = null;
  let value = 1;
  let when = null;
  let picker = null;

  function paint() {
    const v = $('#edValue');
    v.textContent = formatSigned(value);
    v.className = `val num ${sign(value)}`;
  }

  function step(d) {
    value = stepValue(value, d);
    paint();
  }

  function open({ entry = null, day = null }) {
    current = entry;
    value = entry ? entry.value : 1;
    const pastDay = !entry && day && day !== ui.today;
    const ts = entry ? entry.ts : pastDay ? dateFromKey(day).getTime() + 12 * 3600e3 : Date.now();
    when = entry ? entry.when ?? null : pastDay ? 'day' : null; // a missed entry on an earlier day: no time by default
    $('#edTitle').textContent = entry ? 'Edit entry' : 'Add entry';
    $('#edDate').value = dayKey(ts);
    $('#edDate').max = ui.today;
    picker = whenPicker({ when, time: hhmm(ts), onPick: (w) => { when = w.when; } });
    fill($('#edWhen'), picker);
    $('#edComment').value = entry?.comment ?? '';
    $('#edDelete').hidden = !entry;
    fill($('#edSuggest'), suggest(store.all(), '', { limit: 30 }).map((s) => h('option', { value: s })));
    paint();
    sheet.close();
    dlg.showModal();
  }

  $('#edDown').addEventListener('click', () => step(-1));
  $('#edUp').addEventListener('click', () => step(1));
  $('#edCancel').addEventListener('click', () => dlg.close());
  $('#edDelete').addEventListener('click', () => {
    dlg.close();
    deleteWithUndo([current.id], 'Entry deleted');
  });
  $('#edForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const day = $('#edDate').value;
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) return toast('Pick a day');
    if (when === null && !picker.time()) return toast('Pick a time');
    const ts = whenTs(day, when, picker.time(), Date.now());
    if (ts === null) return toast(when ? `The ${WHEN_LABEL[when].toLowerCase()} of that day has not started yet` : 'That time has not happened yet');
    const comment = $('#edComment').value.trim();
    if (current) store.update(current.id, { value, ts, when, comment });
    else {
      store.insert(createEntry(value, { ts, when, comment }));
      toast(`${formatSigned(value)} added to ${fmtDay(dayKey(ts))}`);
    }
    dlg.close();
  });

  return { open };
})();

// ---------- start

function checkDay() {
  const k = dayKey(new Date());
  if (k !== ui.today) {
    ui.today = k;
    render();
  }
}

// ---------- updates: a new version installs in the background, then the app reloads into it
// straight away if you're not in the middle of something, or else the next time it's hidden.

function setupUpdates() {
  const sw = navigator.serviceWorker;
  const hadController = Boolean(sw.controller); // first visit: nothing to update from
  let reg = null;
  sw.register('./sw.js').then((r) => (reg = r)).catch(() => {});
  // An installed app resumed from the background doesn't navigate, so check for updates ourselves.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) reg?.update().catch(() => {});
  });
  let pending = false;
  const busy = () => $('#sheet').classList.contains('open') || $('#editor').open || $('#hold').classList.contains('show') || canUndo();
  sw.addEventListener('controllerchange', () => {
    if (!hadController || pending) return;
    pending = true;
    if (!busy()) return location.reload();
    // A reload would lose a pending Undo, so then the update just waits for a later moment in the background.
    if (!canUndo()) toast('Update ready', { label: 'Reload', run: () => location.reload() });
    document.addEventListener('visibilitychange', () => document.hidden && !canUndo() && location.reload());
  });
}

async function init() {
  await store.load();
  ui.persisted = (await navigator.storage?.persist?.().catch(() => false)) ?? false;

  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
  const plus = holdButton($('#btnPlus'), 1);
  const minus = holdButton($('#btnMinus'), -1);

  // Keyboard on desktop: hold + or − anywhere on Today.
  const keyFor = (e) => (e.key === '+' || e.key === '=' ? plus : e.key === '-' || e.key === '_' ? minus : null);
  const typing = () => document.activeElement?.matches('input, textarea') || $('#editor').open;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { plus.keyEnd(false); minus.keyEnd(false); }
    const btn = keyFor(e);
    if (btn && !e.repeat && ui.view === 'today' && !typing()) { e.preventDefault(); btn.keyStart(); }
  });
  document.addEventListener('keyup', (e) => keyFor(e)?.keyEnd(true));

  $('#importFile').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) importData(file);
  });
  $('#syncChip').addEventListener('click', () => runSync(true));

  store.subscribe((reason) => {
    if (reason === 'wipe') undo = null; // nothing left to bring back
    render();
    if (reason === 'local') scheduleSync();
  });
  sync.subscribe((s) => {
    paintSyncChip(s);
    if (ui.view === 'settings') renderSettings();
  });
  paintSyncChip(sync.getState());

  show('today');

  if (sync.configured && sync.getState().account) {
    sync.preload().catch(() => {});
    runSync(false);
  }
  setInterval(checkDay, 30_000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    checkDay();
    runSync(false);
  });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    setupUpdates();
  }
}

init().catch((e) => {
  document.body.textContent = `gain/drain could not start: ${e.message}`;
});

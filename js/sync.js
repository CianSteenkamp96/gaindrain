// Optional Google Drive sync. All in the browser: Google Identity Services gives a
// short-lived access token, and the data is one JSON file in the hidden appDataFolder,
// which this app can see and nothing else of your Drive.

import { GOOGLE_CLIENT_ID } from './config.js';
import { mergeEntries, sameEntries, sanitizeEntry } from './model.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE_NAME = 'gaindrain.json';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const KEY = { token: 'gd.token', account: 'gd.account', fileId: 'gd.fileId', lastSync: 'gd.lastSync' };

export const configured = Boolean(GOOGLE_CLIENT_ID);

// The account this device's entries were last synced with. Survives sign-out on purpose,
// so signing in as someone else can't silently mix two people's entries.
const LAST_ACCOUNT = 'gd.lastAccount';
export const lastAccount = () => localStorage.getItem(LAST_ACCOUNT);
export const forgetLastAccount = () => localStorage.removeItem(LAST_ACCOUNT);

/** The access token is missing or expired; getting a new one needs a tap from the user. */
export class ReconnectNeeded extends Error {}

const read = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k));
  } catch {
    return null;
  }
};
const write = (k, v) => (v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)));

const state = { account: read(KEY.account), status: read(KEY.account) ? 'idle' : 'off', lastSync: read(KEY.lastSync), error: null };
const listeners = new Set();
export const getState = () => ({ ...state });
export const isSyncing = () => state.status === 'syncing';
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function set(patch) {
  Object.assign(state, patch);
  listeners.forEach((fn) => fn(getState()));
}

// ---------- Google sign-in

let gis = null;
/** Load Google's script ahead of time, so a later tap can open the sign-in popup straight away. */
export function preload() {
  gis ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = resolve;
    s.onerror = () => {
      gis = null;
      reject(new Error('Could not load Google sign-in. Are you offline?'));
    };
    document.head.append(s);
  });
  return gis;
}

let client = null;
let pending = null;
async function requestToken(options) {
  await preload();
  client ??= google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_CLIENT_ID,
    scope: SCOPE,
    callback: (r) => {
      const p = pending;
      pending = null;
      if (!p) return;
      if (r.error) return p.reject(new ReconnectNeeded(r.error_description || r.error));
      const token = { access_token: r.access_token, expires_at: Date.now() + (Number(r.expires_in) || 3600) * 1000 };
      write(KEY.token, token);
      p.resolve(token);
    },
    error_callback: (err) => {
      const p = pending;
      pending = null;
      p?.reject(new ReconnectNeeded(err?.type === 'popup_failed_to_open' ? 'Popup blocked' : 'Sign-in cancelled'));
    },
  });
  return new Promise((resolve, reject) => {
    pending?.reject(new ReconnectNeeded('Superseded'));
    pending = { resolve, reject };
    client.requestAccessToken(options);
  });
}

function validToken() {
  const t = read(KEY.token);
  return t && t.expires_at - 60_000 > Date.now() ? t : null;
}

/** Call from a tap. */
export async function signIn() {
  const token = await requestToken({ prompt: 'select_account' });
  const about = await api(token, 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)');
  const account = { email: about?.user?.emailAddress ?? '', name: about?.user?.displayName ?? '' };
  write(KEY.account, account);
  write(KEY.fileId, null);
  set({ account, status: 'idle', error: null });
}

/**
 * Forget the Google account on this device. The grant itself isn't revoked, so other devices
 * keep syncing; revoke it at myaccount.google.com/permissions to cut off every device.
 */
export function signOut() {
  Object.values(KEY).forEach((k) => localStorage.removeItem(k));
  set({ account: null, status: 'off', lastSync: null, error: null });
}

// ---------- Drive file

async function api(token, url, init = {}) {
  const res = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token.access_token}` } });
  if (res.status === 401) {
    write(KEY.token, null);
    throw new ReconnectNeeded('Session expired');
  }
  if (!res.ok) throw new Error(`Drive error ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function findFile(token) {
  const q = encodeURIComponent(`name='${FILE_NAME}' and trashed=false`);
  const r = await api(token, `${FILES}?spaces=appDataFolder&q=${q}&fields=files(id)&pageSize=10`);
  return r?.files?.[0]?.id ?? null;
}

async function download(token, id) {
  const data = await api(token, `${FILES}/${id}?alt=media`);
  return (Array.isArray(data?.entries) ? data.entries : []).map((e) => sanitizeEntry(e)).filter(Boolean);
}

async function createFile(token, payload) {
  const b = `gd${Math.random().toString(36).slice(2)}`;
  const meta = { name: FILE_NAME, parents: ['appDataFolder'], mimeType: 'application/json' };
  const body =
    `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${b}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(payload)}\r\n--${b}--`;
  const r = await api(token, `${UPLOAD}?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${b}` },
    body,
  });
  return r.id;
}

function updateFile(token, id, payload) {
  return api(token, `${UPLOAD}/${id}?uploadType=media&fields=id`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/**
 * Two-way sync: download, merge entry by entry, upload if Drive is behind.
 * Resolves to the merged list (for the caller to merge locally), or null when signed out.
 * interactive: true only from a tap, because getting a fresh token may open a popup.
 */
export async function sync(localEntries, { interactive = false } = {}) {
  if (!configured || !state.account || isSyncing()) return null;
  set({ status: 'syncing', error: null });
  try {
    let token = validToken();
    if (!token) {
      if (!interactive) throw new ReconnectNeeded('Tap to reconnect');
      token = await requestToken({ prompt: '', login_hint: state.account.email });
    }
    let id = read(KEY.fileId) || (await findFile(token));
    let remote = [];
    if (id) {
      try {
        remote = await download(token, id);
      } catch (e) {
        if (!String(e.message).includes('404')) throw e;
        id = null; // the file was removed; make a new one
      }
    }
    const merged = mergeEntries(localEntries, remote);
    const payload = { app: 'gaindrain', version: 1, savedAt: new Date().toISOString(), entries: merged };
    if (!id) id = await createFile(token, payload);
    else if (!sameEntries(merged, remote)) await updateFile(token, id, payload);
    write(KEY.fileId, id);
    const lastSync = Date.now();
    write(KEY.lastSync, lastSync);
    localStorage.setItem(LAST_ACCOUNT, state.account.email);
    set({ status: 'idle', lastSync });
    return merged;
  } catch (e) {
    set({ status: e instanceof ReconnectNeeded ? 'reconnect' : 'error', error: e.message });
    throw e;
  }
}

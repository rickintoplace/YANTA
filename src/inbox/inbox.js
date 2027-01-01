// ============================================================
// YANTA inbox — transport
//
// End-to-end encrypted mail between accounts: one row per sender, subject
// and recipient. It is sealed for the devices of both sides, updated in
// place, and answered in place. What a row means is up to its handler:
//
//   event   calendar-mail.js          invitations, changes, replies
//   share   spaces/space-invites.js   calendars, folders, notes
//
// A handler gets { incoming(row, previous), answered(row, previous) } and
// returns the notice to show, if any. Recipients are an account id or an
// e-mail address; the server never says whether an address has an account
// (see yanta-cloud-worker/src/inbox.js), so neither may this module.
// ============================================================

import { store, actionToast, toast } from '../core.js';
import { t } from '../i18n/index.js';
import { apiFetch } from '../cloud/cloud-api.js';
import { generateShareKeyString, encryptSharePayload, decryptSharePayload } from '../public-share/public-share-crypto.js';
import { base64UrlEncode, base64UrlDecode, encryptJson, decryptJson } from '../sync2/crypto.js';
import { setAccount, isEmail } from './account.js';
import { mailboxKeys, openMail, sealMail } from './crypto.js';

const CACHE = 'inbox.v1.';
// The account this device was last signed in with: { id, email }.
const ACCOUNT = 'inbox.account';
const POLL_MS = 60_000;
// Who is reachable changes rarely; asking joins several tables.
const CONTACTS_MS = 10 * 60_000;

export const responseStatuses = ['accepted', 'tentative', 'declined'];

const handlers = new Map();
const contactSources = new Set();

let session = null;
let rows = [];
let outbox = [];
let read = {};
let contacts = [];
let keys = [];
let contactsAt = 0;
let busy = null;
let started = false;
const lookups = new Map();

const post = (action, body = {}) => apiFetch('/api/inbox/' + action, { method: 'POST', body: { ...body, id: session.id } });
const announce = type => window.dispatchEvent(new CustomEvent(type));
const changed = () => announce('yanta-inbox-changed');
const online = () => navigator.onLine !== false;

export const registerMail = (kind, handler) => handlers.set(kind, handler);
/** A source names accounts worth knowing: () => [{ id, ...fields }]. */
export const registerContactSource = source => contactSources.add(source);

export const signedIn = () => !!session;
export const inboxReady = () => started;
export const mailRows = kind => rows.filter(row => row.message?.kind === kind);
export const unreadableRows = () => rows.filter(row => !row.message && !row.mine);
export const knownContacts = () => contacts;
export const contactFor = id => contacts.find(c => c.id === id) || null;
export const isReachable = id => keys.some(key => key.account === id);
export const isCancelled = row => !!row.message?.cancelled;

/** The address a row was sent to, as the sender wrote it. */
export const recipientOf = row => row.message?.to || row.recipient || '';
export const findSent = (kind, ref, to) =>
  rows.find(row => row.mine && row.message?.kind === kind && row.message.ref === ref && row.message.to === to);
export const isWaiting = (kind, ref, to) =>
  outbox.some(job => job.message.kind === kind && job.message.ref === ref && job.message.to === to);

// ---------------- session ----------------------------------------

async function persist() {
  if (!session) return;
  const value = await encryptJson(session.contentKey, { rows, outbox, read, contacts, keys }, CACHE + session.id);
  await store.settings.set(CACHE + session.id, base64UrlEncode(value));
}

async function connect() {
  const { id, email } = await apiFetch('/api/inbox/me');
  if (!id) throw Object.assign(new Error('signed out'), { status: 401 });
  const fresh = session?.id !== id;
  await openSession(id, email);
  if (fresh) await store.settings.set(ACCOUNT, { id, email });
}

/**
 * Starts with what this device already has: invitations are on screen at
 * once, and without a connection they can still be read and written.
 */
async function resume() {
  const account = await store.settings.get(ACCOUNT, null);
  if (account?.id && !session) await openSession(account.id, account.email);
}

async function openSession(id, email) {
  const { getSync2SyncKey } = await import('../sync2/app-engine.js');
  const syncKey = await getSync2SyncKey();
  if (session?.id === id && session.syncKey === syncKey) return;

  session = { id, email: email || '', syncKey, since: 0, ...await mailboxKeys(syncKey, id) };
  setAccount(id, email);
  lookups.clear();
  contactsAt = 0;
  const saved = await store.settings.get(CACHE + id, '');
  const data = saved ? await decryptJson(session.contentKey, base64UrlDecode(saved), CACHE + id).catch(() => null) : null;
  rows = data?.rows || [];
  outbox = data?.outbox || [];
  read = data?.read || {};
  contacts = data?.contacts || [];
  keys = data?.keys || [];
  announce('yanta-account-changed');
  announce('yanta-contacts-changed');
  changed();
}

async function disconnect() {
  await store.settings.set(ACCOUNT, null);
  if (!session) return;
  session = null;
  rows = [];
  outbox = [];
  contacts = [];
  keys = [];
  setAccount('');
  announce('yanta-account-changed');
  announce('yanta-contacts-changed');
  changed();
}

async function refreshContacts() {
  const local = new Map();
  for (const source of contactSources) {
    for (const entry of await source().catch(() => [])) {
      const key = entry.id || entry.emailHash;
      if (key) local.set(key, { ...local.get(key), ...entry });
    }
  }
  const profiles = [...local.values()].map(entry => entry.id).filter(Boolean).slice(0, 100);
  const result = await post('sync', { pub: session.pub, profiles });
  contactsAt = Date.now();
  const next = result.contacts.map(c => {
    const known = { ...local.get(c.emailHash), ...local.get(c.id) };
    return { ...c, name: known.name || '', email: c.email || known.email || '', spaces: c.spaces ? c.spaces.split(',') : known.spaces || [] };
  });
  if (JSON.stringify([next, result.keys]) === JSON.stringify([contacts, keys])) return;
  contacts = next;
  keys = result.keys;
  announce('yanta-contacts-changed');
}

// ---------------- outgoing ---------------------------------------

const ownKeys = () => [session.pub, ...keys.filter(k => k.account === session.id).map(k => k.pub)];

async function keysFor(to, row) {
  const account = isEmail(to) ? row?.recipient : to;
  if (account) {
    const known = keys.filter(k => k.account === account).slice(0, 10).map(k => k.pub);
    if (known.length || !isEmail(to)) return known;
  }
  if (!lookups.has(to)) lookups.set(to, (await post('lookup', { email: to })).keys);
  return lookups.get(to);
}

async function deliver({ message, space, role, notify }) {
  const { kind, ref, to } = message;
  const previous = findSent(kind, ref, to);
  const theirs = await keysFor(to, previous);
  if (!theirs.length) return false;
  const devices = [...new Set([...ownKeys(), ...theirs])];
  const same = previous && JSON.stringify(message) === JSON.stringify(previous.message);
  if (same && (previous.role || null) === (role || null) && devices.every(pub => previous.devices.includes(pub))) return true;
  const channel = previous?.channel || generateShareKeyString();
  const key = previous?.key || generateShareKeyString();
  const payload = await sealMail([session.id, channel], message, key, devices);
  const { revision } = await post('send', { channel, to, payload, space, role, revision: previous?.revision, notify: !same && notify !== false });
  const row = { mine: true, sender: session.id, channel, key, devices, message, revision, space, role };
  if (previous) Object.assign(previous, row);
  else rows.push({ ...row, recipient: isEmail(to) ? null : to, archived: 0 });
  return true;
}

/**
 * Queues messages and sends them as soon as possible. A later message for
 * the same subject and person replaces a queued one.
 * @param {Array<{message: object, space?: string, role?: string, notify?: boolean}>} jobs
 */
export function sendMail(jobs) {
  if (!session || !jobs.length) return Promise.resolve();
  for (const job of jobs) {
    const { kind, ref, to } = job.message;
    outbox = outbox.filter(other => other.message.kind !== kind || other.message.ref !== ref || other.message.to !== to);
    outbox.push(job);
  }
  persist().catch(() => toast(t('invite.error'), 'error'));
  changed();
  return online() ? syncInbox({ again: true }) : Promise.resolve();
}

/** Like sendMail for one message, but the caller learns when it fails. */
export async function sendNow(job) {
  await ensureSession();
  const sent = await deliver(job);
  if (!sent) outbox.push(job);
  await persist();
  changed();
  return sent;
}

async function flushOutbox() {
  let sent = false;
  for (const job of [...outbox]) {
    const ok = await deliver(job).catch(error => {
      // Another device was faster, or the account is gone. The next pass
      // has the current revision; after that, trying longer will not help.
      if (error.status === 403 || error.status === 404) {
        job.refused = (job.refused || 0) + 1;
        return job.refused > 2 ? null : false;
      }
      if (!job.failed) toast(t('invite.error'), 'error');
      job.failed = true;
      return false;
    });
    if (ok === false) continue;
    outbox = outbox.filter(other => other !== job);
    sent = true;
  }
  return sent;
}

/** Seals sent mail again for devices that appeared since. */
async function reachNewDevices() {
  let sent = false;
  for (const row of rows) {
    if (!row.mine || !row.recipient || !row.message || isCancelled(row)) continue;
    if (!keys.some(k => k.account === row.recipient && !row.devices.includes(k.pub))) continue;
    sent = await deliver({ message: row.message, space: row.space, role: row.role, notify: false }).catch(() => false) || sent;
  }
  return sent;
}

// ---------------- incoming ---------------------------------------

async function open(item, previous) {
  const { channel, sender, recipient, revision, answered, archived, space, role } = item;
  const mine = !!item.mine;
  const base = { channel, sender, recipient, revision, answered, archived, space, role, mine, from: item.sender_email || '' };
  let row = { ...base, message: null };
  try {
    const opened = await openMail([sender, channel], item.payload, session);
    const { message } = opened;
    const handler = handlers.get(message?.kind);
    const forMe = mine || message.to === session.id || message.to === session.email;
    if (handler && forMe && typeof message.ref === 'string' && handler.valid(message, item)) row = { ...base, ...opened };
  } catch { /* Sealed for a device or vault this account had before. */ }
  if (row.message && item.answer) {
    const answer = await decryptSharePayload(row.key, item.answer).catch(() => null);
    if (answer && typeof answer === 'object') {
      if (responseStatuses.includes(answer.status)) row.status = answer.status;
      row.note = String(answer.note || '').slice(0, 240);
      row.person = String(answer.name || '').trim().slice(0, 80);
      row.dates = Object.fromEntries(Object.entries(answer.dates || {}).filter(([day, status]) =>
        /^\d{4}-\d{2}-\d{2}/.test(day) && responseStatuses.includes(status)));
    }
  }
  if (!row.message && previous?.message) return previous;
  return row;
}

/*
  The same mail is sent again when its sender has a new device of mine to
  seal it for, or reworded a description. That is a new revision but no
  news: it stays as read and as hidden as it was.
*/
function noteChange(row, previous, handler) {
  const news = !!row.message.cancelled !== !!previous.message.cancelled || handler.isNews(row, previous);
  row.changed = news ? row.revision : previous.changed;
  row.news = news ? row.revision : stamp(previous);
}

async function receive() {
  let after = '';
  let next = session.since;
  let any = false;
  const first = !session.since;
  do {
    const page = await post('list', { after, since: session.since });
    if (!after) next = page.now - 5000;
    for (const item of page.rows) {
      after = item.channel;
      const previous = rows.find(row => row.channel === item.channel);
      if (previous && ['revision', 'answered', 'archived', 'recipient'].every(k => (previous[k] || 0) === (item[k] || 0))) continue;
      const row = await open(item, previous);
      // Somebody acted on my mail: now I may see their keys, and they may
      // have asked because their device could not open it.
      if (row.mine && row.answered !== previous?.answered) contactsAt = 0;
      rows = [...rows.filter(other => other !== previous), row];
      any = true;
      if (!row.message) continue;
      const handler = handlers.get(row.message.kind);
      if (!row.mine && previous?.message) noteChange(row, previous, handler);
      const fresh = row.mine ? row.answered && row.answered !== previous?.answered : row.revision !== previous?.revision;
      const notice = fresh ? await (row.mine ? handler.answered : handler.incoming)?.(row, previous) : null;
      if (notice && !first && (row.mine ? row.answered : row.revision) > (row.archived || 0)) {
        actionToast(notice.text, { actionLabel: t('invite.show'), onAction: notice.open, duration: 12000 });
      }
    }
    if (page.rows.length < 40) break;
  } while (after);
  session.since = next;
  return any;
}

// ---------------- sync loop --------------------------------------

async function ensureSession() {
  if (!session) await connect();
}

async function refresh() {
  if (!session) await resume();
  await connect();
  let any = await receive();
  if (Date.now() - contactsAt > CONTACTS_MS) {
    await refreshContacts();
    any = await reachNewDevices() || any;
  }
  any = await flushOutbox() || any;
  if (any) {
    await persist();
    changed();
  }
}

let again = false;
export function syncInbox(options = {}) {
  if (busy) {
    // Something was queued while a pass is under way: run another one.
    again ||= !!options.again;
    return busy;
  }
  busy = refresh().catch(error => {
    if (error.status === 401) return disconnect();
    console.warn('[YANTA Inbox] sync failed', error);
  }).then(() => {
    busy = null;
    if (!started) {
      started = true;
      announce('yanta-contacts-changed');
    }
    if (!again) return undefined;
    again = false;
    return syncInbox();
  });
  return busy;
}

/** Contacts may have changed (a share was joined, a profile arrived). */
export function refreshInboxContacts() {
  contactsAt = 0;
}

/**
 * Answers a row. `answer` = { status, note?, dates? }; `join` accepts the
 * access a share invitation offers.
 */
export async function answerMail(row, answer, { join = false, notify = true } = {}) {
  if (row.mine || !row.message || !(responseStatuses.includes(answer.status) || Object.keys(answer.dates || {}).length)) throw new Error('reply');
  await ensureSession();
  const value = { status: answer.status, name: session.email, note: String(answer.note ?? row.note ?? '').slice(0, 240), dates: answer.dates ?? row.dates ?? {} };
  const payload = await encryptSharePayload(row.key, value);
  const { answered } = await post('reply', { channel: row.channel, revision: row.revision, payload, join, notify });
  Object.assign(row, value, { answered });
  read[row.channel] = Math.max(row.revision, answered);
  await persist();
  changed();
}

/** Asks the sender to seal a message again that this device cannot open. */
export async function askAgain(row) {
  await post('ask', { channel: row.channel });
  row.asked = true;
  await persist();
  changed();
}

export async function archiveMail(list) {
  for (const row of list) {
    await post('archive', { channel: row.channel });
    row.archived = Math.max(row.revision, row.answered || 0);
  }
  await persist();
  changed();
}

export async function blockSender(row) {
  await post('block', { sender: row.sender });
  rows = rows.filter(other => other.sender !== row.sender || other.mine);
  await persist();
  changed();
}

const stamp = row => row.mine ? row.answered || 0 : row.news || row.revision;
/** Something about it is different since I answered. */
export const isChanged = row => (row.changed || 0) > (row.answered || 0);
export const isOpenCard = row => stamp(row) > (row.archived || 0);
export const isUnread = row => stamp(row) > (read[row.channel] || 0);
export const rowStamp = stamp;

export function markRead(list) {
  const fresh = list.filter(isUnread);
  if (!fresh.length) return;
  for (const row of fresh) read[row.channel] = stamp(row);
  persist().catch(() => {});
  announce('yanta-inbox-read');
}

export function setupInbox() {
  const poll = () => { if (!document.hidden && online()) syncInbox(); };
  syncInbox();
  setInterval(poll, POLL_MS);
  document.addEventListener('visibilitychange', poll);
  window.addEventListener('online', poll);
  // A push arrived while the app is open: here (Android) or in the service worker.
  window.addEventListener('yanta-android-inbox', poll);
  navigator.serviceWorker?.addEventListener('message', event => {
    if (event.data?.type === 'yanta-inbox') poll();
  });
}

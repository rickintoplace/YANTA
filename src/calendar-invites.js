// ============================================================
// YANTA calendar — event links for people without YANTA
//
// A link opens the event in any browser and takes an answer there. The
// worker stores ciphertext, the key is in the link's fragment. The links
// themselves live in the private vault (map `invites`, `link:<id>`), so
// every device of the organiser can show, copy and revoke them and sees the
// answers. Only what can be fetched again is kept per device.
// ============================================================

import { state, store, actionToast, toast } from './core.js';
import { t } from './i18n/index.js';
import { apiFetch } from './cloud/cloud-api.js';
import { generateShareKeyString, encryptSharePayload, decryptSharePayload } from './public-share/public-share-crypto.js';
import { base64UrlEncode, sha256, utf8Encode } from './sync2/crypto.js';
import { vaultInvitesMap, waitForVaultDoc } from './sync2/vault-doc.js';
import { emailUri } from './inbox/account.js';
import { setupMail, personName } from './calendar-mail.js';
import { guestEvent, masterId, rememberResponse, responseStatuses, setGuestInvitations } from './calendar-participation.js';

const endpoint = '/api/calendar-invites/guest/';
const settingsKey = 'calendar.invites.v1';
const ORIGIN = 'calendar-invites';
const DAY = 86400000;
const POLL_MS = 5 * 60_000;

let local = null; // { answers, hashes, revoke } — per device
let loading = null;
let polling = null;
let openEvent = () => {};

const digest = async text => base64UrlEncode(await sha256(utf8Encode(text)));
const persist = () => store.settings.set(settingsKey, local);

function allLinks() {
  const links = [];
  for (const [key, link] of vaultInvitesMap()) {
    if (key.startsWith('link:') && !link.deleted && link.expires > Date.now()) links.push(link);
  }
  return links;
}

function saveLink(link) {
  const map = vaultInvitesMap();
  map.doc.transact(() => map.set('link:' + link.id, { ...link, updated: Date.now() }), ORIGIN);
  setGuestInvitations(allLinks());
}

function load() {
  loading ||= (async () => {
    const saved = await store.settings.get(settingsKey, null);
    local = { answers: saved?.answers || {}, hashes: saved?.hashes || {}, revoke: saved?.revoke || [] };
    await waitForVaultDoc();
    // Links made before they were synced were known to one device only.
    for (const { hash, deleted, ...link } of saved?.links || []) {
      if (deleted) local.revoke.push(link.id);
      else if (!vaultInvitesMap().has('link:' + link.id)) saveLink(link);
    }
    if (saved?.links) await persist();
    setGuestInvitations(allLinks());
    for (const row of Object.values(local.answers)) rememberResponse(row.id, row.person, '', row.updated);
  })();
  return loading;
}

function apply(ev, person, updated) {
  const id = masterId(ev);
  const key = JSON.stringify([id, person.uri]);
  if (local.answers[key]?.updated >= updated || !responseStatuses.includes(person.status)) return;
  local.answers[key] = { id, person, updated };
  if (!rememberResponse(id, person, '', updated)) return;
  window.dispatchEvent(new CustomEvent('yanta-rsvp', { detail: { id } }));
  actionToast(t('invite.reply.' + person.status, { name: personName(person) }) + ' · ' + ev.title, {
    actionLabel: t('calendar.link.openEvent'),
    onAction: () => openEvent(id),
    duration: 12000,
  });
}

export function inviteUrl(link) {
  const origin = import.meta.env.VITE_APP_ORIGIN || (window.yantaAndroidBridge?.isAndroidApp?.() ? 'https://yanta.page' : location.origin);
  return origin + '/?invite=' + link.id + '#k=' + link.key;
}

export const guestLinks = ev => allLinks().filter(link => link.eventId === masterId(ev));

async function publish(link, ev) {
  const event = guestEvent(ev);
  const hash = await digest(JSON.stringify(event));
  if (hash === local.hashes[link.id]) return;
  const payload = await encryptSharePayload(link.key, { event, personal: !!link.email });
  await apiFetch(endpoint + link.id, { method: 'PUT', body: { payload, personal: !!link.email, expires: link.expires } });
  local.hashes[link.id] = hash;
}

/** The link for an event; `email` makes one for a single person. */
export async function createGuestLink(ev, email = '') {
  await load();
  const found = guestLinks(ev).find(link => link.email === email);
  if (found) return found;
  const now = Date.now();
  const expires = ev.recurrence ? now + 365 * DAY : Math.min(now + 365 * DAY, Math.max(now + DAY, +new Date(ev.end || ev.start) + 7 * DAY));
  const link = { eventId: masterId(ev), id: generateShareKeyString(), key: generateShareKeyString(), email, expires };
  await publish(link, ev);
  saveLink(link);
  await persist();
  return link;
}

const dropLink = link => saveLink({ id: link.id, deleted: true });

export async function revokeGuestLink(link) {
  await apiFetch(endpoint + link.id, { method: 'DELETE' });
  dropLink(link);
}

async function checkLink(link) {
  const ev = state.calendarEvents.get(link.eventId);
  if (!ev) return;
  await publish(link, ev);
  const { rows } = await apiFetch(endpoint + link.id + '?responses=1');
  for (const row of rows) {
    try {
      const answer = await decryptSharePayload(link.key, row.payload);
      const name = link.email || String(answer.name || '').trim().slice(0, 80);
      if (!name) continue;
      // The link for one person answers for the person who was invited.
      apply(ev, { name, uri: link.email ? emailUri(link.email) : 'guest:' + link.id + ':' + row.actor, guest: true,
        status: answer.status, message: String(answer.message || '').slice(0, 240) }, row.updated);
    } catch { /* One unreadable reply must not hide the rest. */ }
  }
}

async function refresh() {
  await load();
  const before = JSON.stringify(local);
  for (const id of [...local.revoke]) {
    await apiFetch(endpoint + id, { method: 'DELETE' });
    local.revoke = local.revoke.filter(other => other !== id);
  }
  await Promise.allSettled(allLinks().map(checkLink));
  if (JSON.stringify(local) !== before) await persist();
}

export function refreshInvites() {
  polling ||= refresh().finally(() => { polling = null; });
  return polling;
}

export function setupInvites(open) {
  setupMail(open);
  openEvent = open;
  let checked = 0;
  const poll = () => {
    if (document.hidden || navigator.onLine === false || Date.now() - checked < 60_000) return;
    checked = Date.now();
    refreshInvites().catch(() => {});
  };
  let timer;
  load().then(poll).catch(() => {});
  window.addEventListener('yanta-vault-hydrated', () => setGuestInvitations(allLinks()));
  window.addEventListener('yanta-calendar-updated', ({ detail }) => {
    if (!local) return;
    if (detail?.deleted) {
      for (const link of allLinks()) {
        if (link.eventId !== detail.eventId) continue;
        local.revoke.push(link.id);
        dropLink(link);
      }
      if (local.revoke.length) persist().catch(() => toast(t('invite.error'), 'error'));
    } else if (!detail?.eventId || !allLinks().some(link => link.eventId === detail.eventId)) return;
    clearTimeout(timer);
    timer = setTimeout(() => refreshInvites().catch(() => {}), 1200);
  });
  document.addEventListener('visibilitychange', poll);
  window.addEventListener('online', poll);
  setInterval(poll, POLL_MS);
}

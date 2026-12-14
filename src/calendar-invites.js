import { ownAccount } from './calendar-account.js';
import { mailFor, replyMail, setupMail, syncMail } from './calendar-mail.js';
import { state, store, actionToast, toast } from './core.js';
import { t } from './i18n/index.js';
import { apiFetch } from './cloud/cloud-api.js';
import { eventSpaceId } from './spaces/event-author.js';
import { peekOwnIdentity } from './spaces/space-identity.js';
import { generateShareKeyString, encryptSharePayload, decryptSharePayload } from './public-share/public-share-crypto.js';
import { base64UrlEncode, sha256, utf8Encode } from './sync2/crypto.js';
import { guestEvent, masterId, rememberResponse, responseStatuses, setGuestInvitations } from './calendar-participation.js';

const endpoint = '/api/calendar-invites/';
const settingsKey = 'calendar.invites.v1';
let data;
let loading;
let polling;
let openEvent;
const day = 86400000;
const digest = async text => base64UrlEncode(await sha256(utf8Encode(text)));
const persist = () => {
  setGuestInvitations(data.links);
  return store.settings.set(settingsKey, data);
};
const channelFor = async (key, occurrence) =>
  (await digest(key)).slice(0, 22) + (await digest(key + ':' + occurrence)).slice(0, 22);
export const memberUri = id => 'matrix:' + id;
export const isSelf = person => ownAccount(person) || !!person?.uri && person.uri === memberUri(peekOwnIdentity());

async function load() {
  if (!loading) loading = store.settings.get(settingsKey, null).then(saved => {
    data = saved || { links: [], answers: {}, seen: {} };
    setGuestInvitations(data.links);
    for (const row of Object.values(data.answers)) rememberResponse(row.id, row.person, row.occurrence, row.updated);
  });
  return loading;
}

function notify(ev, text) {
  actionToast(text, {
    actionLabel: t('calendar.link.openEvent'),
    onAction: () => openEvent?.(masterId(ev)),
    duration: 12000,
  });
}

function apply(ev, person, occurrence, updated, announce) {
  const id = masterId(ev);
  const key = JSON.stringify([id, person.uri, occurrence]);
  if (data.answers[key]?.updated >= updated || !responseStatuses.includes(person.status)) return;
  data.answers[key] = { id, person, occurrence, updated };
  if (rememberResponse(id, person, occurrence, updated)) {
    if (announce) notify(ev, [ev.title, person.name, t('calendar.participants.status.' + person.status)].join(' · '));
    window.dispatchEvent(new CustomEvent('yanta-rsvp', { detail: { id } }));
  }
}

export async function respond(ev, status, occurrence = '') {
  const mail = mailFor(ev);
  if (mail) return replyMail(mail, status);
  await load();
  const me = ev.attendees?.find(isSelf);
  const space = eventSpaceId(ev);
  if (!me || !space || !ev.rsvpKey || !responseStatuses.includes(status)) throw new Error('rsvp');
  const channel = await channelFor(ev.rsvpKey, occurrence);
  const payload = await encryptSharePayload(ev.rsvpKey, { status, occurrence, actor: me.uri });
  const result = await apiFetch(endpoint + 'space/' + encodeURIComponent(space), {
    method: 'POST', body: { channel, payload },
  });
  apply(ev, { ...me, status }, occurrence, result.updated, false);
  await persist();
}

export function inviteUrl(link) {
  const origin = import.meta.env.VITE_APP_ORIGIN || (window.yantaAndroidBridge?.isAndroidApp?.() ? 'https://yanta.page' : location.origin);
  return origin + '/?invite=' + link.id + '#k=' + link.key;
}

export function guestLinks(ev) {
  return data?.links.filter(link => link.eventId === masterId(ev) && !link.deleted && link.expires > Date.now()) || [];
}

async function publish(link, ev) {
  const event = guestEvent(ev);
  const hash = await digest(JSON.stringify(event));
  if (hash === link.hash) return;
  const payload = await encryptSharePayload(link.key, { event, personal: !!link.email });
  await apiFetch(endpoint + 'guest/' + link.id, {
    method: 'PUT', body: { payload, personal: !!link.email, expires: link.expires },
  });
  link.hash = hash;
}

export async function createGuestLink(ev, email = '') {
  await load();
  const found = guestLinks(ev).find(link => link.email === email);
  if (found) return found;
  const now = Date.now();
  const expires = ev.recurrence ? now + 365 * day : Math.min(now + 365 * day, Math.max(now + day, +new Date(ev.end || ev.start) + 7 * day));
  const link = { eventId: ev.id, id: generateShareKeyString(), key: generateShareKeyString(), email, expires };
  await publish(link, ev);
  data.links.push(link);
  await persist();
  return link;
}

export async function revokeGuestLink(link) {
  await apiFetch(endpoint + 'guest/' + link.id, { method: 'DELETE' });
  data.links = data.links.filter(item => item.id !== link.id);
  await persist();
}

async function checkGuests(link) {
  if (link.deleted) return revokeGuestLink(link);
  const ev = state.calendarEvents.get(link.eventId);
  if (!ev || link.expires <= Date.now()) return;
  await publish(link, ev);
  const { rows } = await apiFetch(endpoint + 'guest/' + link.id + '?responses=1');
  for (const row of rows) {
    try {
      const answer = await decryptSharePayload(link.key, row.payload);
      const name = link.email || String(answer.name || '').trim().slice(0, 80);
      if (!name) continue;
      apply(ev, { name, uri: 'guest:' + link.id + ':' + row.actor, guest: true,
        status: answer.status, message: String(answer.message || '').slice(0, 240) }, '', row.updated, true);
    } catch { /* One unreadable reply must not hide the rest. */ }
  }
}

async function checkSpace(space, events) {
  const channels = new Map();
  for (const ev of events) {
    const prefix = (await digest(ev.rsvpKey)).slice(0, 22);
    channels.set(prefix, ev);
  }
  let after = 0;
  do {
    const { rows } = await apiFetch(endpoint + 'space/' + encodeURIComponent(space) + '?after=' + after);
    for (const row of rows) {
      after = row.cursor;
      const ev = channels.get(row.channel.slice(0, 22));
      const member = ev?.attendees.find(p => p.uri === memberUri(row.actor));
      if (!member) continue;
      try {
        const answer = await decryptSharePayload(ev.rsvpKey, row.payload);
        if (answer.actor !== member.uri || row.channel !== await channelFor(ev.rsvpKey, answer.occurrence)) continue;
        apply(ev, { ...member, status: answer.status }, answer.occurrence, row.updated, isSelf(ev.organizer));
      } catch { /* Skip unreadable responses independently. */ }
    }
    if (rows.length < 500) break;
  } while (after);
}

async function refresh() {
  await load();
  const before = JSON.stringify(data);
  data.links = data.links.filter(link => link.expires > Date.now());
  const spaces = new Map();
  for (const master of state.calendarEvents.values()) {
    const events = [master];
    for (const [occurrenceKey, override] of Object.entries(master.recurrenceOverrides || {})) {
      if (override.rsvpKey && override.rsvpKey !== master.rsvpKey) events.push({ ...master, ...override, occurrenceKey });
    }
    for (const ev of events) {
      if (!ev.rsvpKey || !ev.attendees?.some(a => a.uri?.startsWith('matrix:'))) continue;
      const space = eventSpaceId(ev);
      if (!space) continue;
      if (!spaces.has(space)) spaces.set(space, []);
      spaces.get(space).push(ev);
      if (ev.attendees.some(p => isSelf(p) && !ownAccount(p)) && !isSelf(ev.organizer)) {
        const version = JSON.stringify([ev.start, ev.end, ev.status]);
        const noticeKey = JSON.stringify([ev.id, ev.occurrenceKey]);
        if (data.seen[noticeKey] !== version) {
          notify(ev, t('invite.notice') + ' · ' + ev.title);
          data.seen[noticeKey] = version;
        }
      }
    }
  }
  await Promise.allSettled([...data.links.map(checkGuests), ...[...spaces].map(([space, events]) => checkSpace(space, events))]);
  if (JSON.stringify(data) !== before) await persist();
}

export function refreshInvites() {
  if (!polling) polling = refresh().finally(() => { polling = null; });
  return polling;
}

export function setupInvites(open) {
  setupMail(open);
  openEvent = open;
  const poll = () => { if (!document.hidden && navigator.onLine !== false) Promise.allSettled([refreshInvites(), syncMail()]); };
  let timer;
  load().then(poll).catch(() => {});
  window.addEventListener('yanta-calendar-updated', ({ detail }) => {
    if (detail?.deleted) {
      for (const link of data?.links || []) if (link.eventId === detail.eventId) link.deleted = true;
      if (data?.links.length) persist().catch(() => toast(t('invite.error'), 'error'));
    }
    clearTimeout(timer);
    timer = setTimeout(poll, 1200);
  });
  document.addEventListener('visibilitychange', poll);
  window.addEventListener('online', poll);
  setInterval(poll, 60000);
}

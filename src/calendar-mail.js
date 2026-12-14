import { state, store, actionToast, toast } from './core.js';
import { t } from './i18n/index.js';
import { apiFetch } from './cloud/cloud-api.js';
import { peekMatrixClient } from './spaces/space-identity.js';
import { eventSpaceId } from './spaces/event-author.js';
import { publishOwnProfile, spaceParticipants } from './spaces/space-people.js';
import { accountUri, setCalendarAccount, ownAccount } from './calendar-account.js';
import { guestEvent, masterId, rememberResponse, responseStatuses } from './calendar-participation.js';
import { generateShareKeyString, encryptSharePayload, decryptSharePayload } from './public-share/public-share-crypto.js';
import { base64UrlEncode, base64UrlDecode, encryptJson, decryptJson } from './sync2/crypto.js';
import { mailboxKeys, openMail, sealMail } from './calendar-mail-crypto.js';

const endpoint = '/api/calendar-inbox/';
const cache = 'calendar.mail.v1.';
let session;
let open;
let busy;
let initialized = false;
export const loadingContacts = () => !initialized && !!busy;
let directory = [];
const lookedUp = new Map();
let keys = [];
let rows = [];
let pending = {};
let preferences = {};
let name = '';
const post = (action, body = {}) => apiFetch(endpoint + action, { method: 'POST', body: { ...body, id: session.id } });
const announce = type => window.dispatchEvent(new CustomEvent(type));
const invalidate = () => {
  announce('yanta-calendar-mail');
  announce('yanta-pulse-inbox-changed');
};
const incoming = row => row.recipient === session?.id;
const active = row => row.message.event.status !== 'cancelled';
const handle = c => c.matrix?.split(':')[0] || '';

const deviceKeys = id => keys.filter(key => key.account === id).slice(0, 10).map(k => k.pub);
const directIds = () => Object.keys(peekMatrixClient()?.getAccountData('m.direct')?.getContent() || {});
const findContact = id => directory.find(c => c.id === id);
const label = id => handle(findContact(id) || {}) || 'YANTA · ' + id.slice(-6);
const eventId = row => {
  const { original, space } = row.message;
  const mounted = state.calendarEvents.get(original);
  return space && mounted && eventSpaceId(mounted) === space && mounted.attendees?.some(ownAccount) &&
    mounted.organizer?.uri === 'yanta:' + row.sender ? original : 'mail-' + row.channel;
};

async function persist() {
  const { id, contentKey } = session;
  const value = await encryptJson(contentKey, { rows, pending, preferences, directory, keys }, cache + id);
  await store.settings.set(cache + id, base64UrlEncode(value));
}

async function connect() {
  const { id } = await apiFetch(endpoint + 'me');
  if (!id) throw Object.assign(new Error('account'), { status: 401 });
  const { getSync2SyncKey } = await import('./sync2/app-engine.js');
  const syncKey = await store.settings.get('sync2.syncKey', '') || await getSync2SyncKey();
  if (session?.id === id && session.syncKey === syncKey) return;
  session = { id, syncKey, ...await mailboxKeys(syncKey, id) };
  setCalendarAccount(id);
  lookedUp.clear();
  for (const space of state.spaces.keys()) publishOwnProfile(space);
  const saved = await store.settings.get(cache + id, '');
  const data = saved ? await decryptJson(session.contentKey, base64UrlDecode(saved), cache + id).catch(() => null) : null;
  rows = data?.rows || [];
  directory = data?.directory || [];
  keys = data?.keys || [];
  preferences = data?.preferences || {};
  pending = data?.pending || {};
  applyReplies();
  announce('yanta-mail-contacts');
  invalidate();
}

function applyReplies() {
  for (const row of rows) {
    if (!row.status) continue;
    const id = incoming(row) ? eventId(row) : row.message.original;
    if (rememberResponse(id, { uri: 'yanta:' + row.recipient, status: row.status }, '', row.answered)) {
      window.dispatchEvent(new CustomEvent('yanta-rsvp', { detail: { id } }));
    }
  }
}

export function mailCandidates(space, people) {
  if (!directory.length) return [];
  const direct = new Set(directIds());
  const client = peekMatrixClient();
  return directory.map(c => {
    const spaces = c.spaces?.split(',') || [];
    const local = people.find(p => c.matrix && p.ids.includes(c.matrix));
    const known = rows.find(row => row.sender === c.id || row.recipient === c.id);
    const previous = known && (incoming(known) ? known.message.author : known.message.person);
    const group = space && (spaces.includes(space) || c.localSpaces?.includes(space) || local) ? 'members' :
      spaces.length || c.localSpaces?.length ? 'spaces' : direct.has(c.matrix) ? 'chats' : 'recent';
    return { uri: 'yanta:' + c.id, name: local?.name || c.alias || (c.matrix && client?.getUser?.(c.matrix)?.displayName) ||
      previous || label(c.id), matrix: c.matrix, localEmail: c.localEmail, group, ready: deviceKeys(c.id).length > 0,
      status: 'pending', role: 'required', rsvp: true };
  });
}

export async function lookupAccount(handle) {
  const { contact, keys: extra } = await post('lookup', { handle });
  lookedUp.set(contact.id, contact.matrix);
  if (!findContact(contact.id)) directory.push(contact);
  keys = [...keys.filter(k => k.account !== contact.id), ...extra];
  await persist();
  return contact.id;
}

export function mailFor(ev) {
  return rows.find(row => incoming(row) && eventId(row) === masterId(ev));
}

// Copy only the occurrence fields a recipient may see. Overrides often
// contain an entire editor patch, including notes, tags and reminders.
export function mailEvent(ev, recipient) {
  const snapshot = guestEvent(ev);
  if (!snapshot.recurrence) return snapshot;
  const exceptions = new Set((ev.recurrenceExceptions || []).map(String));
  const overrides = {};
  for (const [key, override] of Object.entries(ev.recurrenceOverrides || {})) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(key) || !override) continue;
    if (Array.isArray(override.attendees) && !override.attendees.some(p => p.uri === recipient)) {
      exceptions.add(key);
      continue;
    }
    const fields = guestEvent(override);
    delete fields.recurrence;
    overrides[key] = Object.fromEntries(Object.entries(fields).filter(([,v]) =>
      typeof v === 'string' || typeof v === 'boolean' || v === null));
  }
  return { ...snapshot, recurrenceExceptions: [...exceptions], recurrenceOverrides: overrides };
}

export function mergeMail(sanitize) {
  for (const row of rows) {
    if (!incoming(row)) continue;
    const id = eventId(row);
    const status = row.status || 'pending';
    if (id === row.message.original && state.calendarEvents.has(id)) {
      const existing = state.calendarEvents.get(id);
      existing.mailStatus = status;
      if (row.status) rememberResponse(id, { uri: accountUri(), status }, '', row.answered);
      continue;
    }
    const { event, author, person } = row.message;
    const categoryId = preferences[row.channel] || preferences.default;
    const target = state.calendarCategories.get(categoryId);
    const ev = sanitize({ ...mailEvent(event, accountUri()), id, created: row.revision, updated: row.revision,
      categoryId: target && !target.readonly && !target.source && !target.cycle && !eventSpaceId({ categoryId }) ? categoryId : undefined,
      organizer: { name: author.startsWith('YANTA · ') ? label(row.sender) : author, uri: 'yanta:' + row.sender, role: 'chair', status: row.message.organizerStatus },
      attendees: [{ name: person, uri: accountUri(), status, rsvp: true }] });
    if (ev) state.calendarEvents.set(id, { ...ev, mailStatus: status, mailOnly: true });
  }
}

export function queueMail(ev, deleted = false, explicit = false) {
  if (!session || !ev || ev.mailOnly) return;
  const previous = rows.filter(r => !incoming(r) && r.message.original === ev.id);
  if (!explicit && !previous.length && !pending[ev.id]) return;
  const selected = deleted ? [] : ev.attendees?.filter(p => p.uri?.startsWith('yanta:') && !ownAccount(p)) || [];
  if (!deleted && !ownAccount(ev.organizer)) return;
  const targets = selected.filter(p => previous.some(r => 'yanta:' + r.recipient === p.uri) ||
    ((explicit || pending[ev.id]?.some(item => 'yanta:' + item.to === p.uri)) && findContact(p.uri.slice(6))));
  const jobs = targets.map(p => ({ to: p.uri.slice(6), message: {
    original: ev.id, space: eventSpaceId(ev), author: name || (ev.organizer.name !== t('invite.me') && ev.organizer.name) || 'YANTA · ' + session.id.slice(-6),
    organizerStatus: ev.organizer.status, person: p.name, event: mailEvent(ev, p.uri),
  } }));
  for (const row of previous) {
    if (active(row) && !jobs.some(j => j.to === row.recipient)) {
      jobs.push({ to: row.recipient, message: { ...row.message, event: { ...row.message.event, status: 'cancelled' } } });
    }
  }
  if (!jobs.length && !pending[ev.id]) return;
  pending[ev.id] = jobs;
  persist().catch(() => toast(t('invite.error'), 'error'));
  if (explicit && jobs.some(j => !deviceKeys(j.to).length)) toast(t('invite.waiting'));
  if (explicit && navigator.onLine !== false) syncMail();
}

async function deliver(job) {
  const { to, message } = job;
  const previous = rows.find(r => !incoming(r) && r.recipient === to && r.message.original === message.original);
  const theirs = deviceKeys(to);
  if (!theirs.length) return false;
  const devices = [...new Set([session.pub, ...deviceKeys(session.id), ...theirs])];
  if (previous && JSON.stringify(message) === JSON.stringify(previous.message) &&
      devices.every(pub => previous.devices.includes(pub))) return true;
  const channel = previous?.channel || generateShareKeyString();
  const key = previous?.key || generateShareKeyString();
  const payload = await sealMail([session.id, to, channel], message, key, devices);
  const { revision } = await post('send', { channel, to, payload, revision: previous?.revision });
  if (previous) Object.assign(previous, { message, revision, devices });
  else rows.push({ sender: session.id, recipient: to, channel, message, revision, devices, key });
  return true;
}

async function receive() {
  let after = '';
  let changed = false;
  do {
    const page = await post('list', { after, since: session.since });
    if (!after) session.next = page.now - 5000;
    for (const item of page.rows) {
      after = item.channel;
      const previous = rows.find(row => row.channel === item.channel);
      if (previous && ['revision','answered','archived'].every(k => previous[k] === item[k])) continue;
      try {
        const { sender, recipient, channel, revision, answered, archived } = item;
        const opened = await openMail([sender, recipient, channel], item.payload, session);
        const { event, original, author, person } = opened.message;
        if (![event.title, event.start, original, author, person].every(s => typeof s === 'string') ||
          ![event.end, event.status, event.location, event.description, opened.message.space].every(s => s == null || typeof s === 'string') ||
          !Number.isFinite(Date.parse(event.start)) ||
          (event.recurrenceExceptions && !Array.isArray(event.recurrenceExceptions))) continue;
        opened.message.event = mailEvent(event, 'yanta:' + recipient);
        const row = { ...opened, sender, recipient, channel, revision, answered, archived };
        if (item.answer) {
          const answer = await decryptSharePayload(row.key, item.answer).catch(() => null);
          if (responseStatuses.includes(answer?.status)) row.status = answer.status;
        }
        if (previous) rows.splice(rows.indexOf(previous), 1);
        rows.push(row);
        changed = true;
        const notice = incoming(row) ? revision : answered;
        if (notice && notice > archived && notice !== (incoming(row) ? previous?.revision : previous?.answered)) {
          const id = incoming(row) ? eventId(row) : original;
          const text = incoming(row) ? t(active(row) ? 'invite.notice' : 'invite.cancelled') :
            person + ' · ' + t('calendar.participants.status.' + (row.status || 'pending'));
          actionToast(text + ' · ' + event.title, { actionLabel: t('calendar.link.openEvent'), onAction: () => open?.(id) });
        }
      } catch { /* Another device or malformed mail cannot block this page. */ }
    }
    if (page.rows.length < 40) break;
  } while (after);
  session.since = session.next;
  return changed;
}

async function refresh() {
  await connect();
  const client = peekMatrixClient();
  name = String(await store.settings.get('userName', '') || client?.getUserId?.()?.split(':')[0] || '');
  const direct = new Set(lookedUp.values());
  for (const jobs of Object.values(pending)) for (const job of jobs) {
    const matrix = findContact(job.to)?.matrix;
    if (matrix) direct.add(matrix);
  }
  for (const id of directIds()) direct.add(id);
  const aliases = new Map();
  const profiles = new Set();
  for (const space of state.spaces.keys()) {
    for (const p of await spaceParticipants(space).catch(() => [])) {
      if (p.isMe) continue;
      if (p.mailId) profiles.add(p.mailId);
      for (const id of p.ids) {
        let key = id;
        if (id.startsWith('@')) direct.add(id);
        else if (id.includes('@')) {
          const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id.trim().toLowerCase()));
          key = [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join('');
        }
        const spaces = aliases.get(key)?.spaces || [];
        aliases.set(key, { name: p.name, id, spaces: [...spaces, space] });
      }
    }
  }
  const result = await post('sync', { pub: session.pub, direct: [...direct].slice(0, 100), profiles: [...profiles].slice(0, 100) });
  const next = result.contacts.map(c => {
    const email = aliases.get(c.emailHash);
    const alias = aliases.get(c.matrix) || email;
    return { ...c, alias: alias?.name, localEmail: email?.id, localSpaces: alias?.spaces };
  });
  if (JSON.stringify([next,result.keys]) !== JSON.stringify([directory,keys])) {
    directory = next;
    keys = result.keys;
    announce('yanta-mail-contacts');
  }
  let changed = await receive();
  for (const row of rows) {
    if (!incoming(row) && active(row) && !pending[row.message.original] &&
        deviceKeys(row.recipient).some(pub => !row.devices.includes(pub))) {
      await deliver({ to: row.recipient, message: row.message }).catch(() => {});
    }
  }
  for (const [id,jobs] of Object.entries(pending)) {
    const retry = [];
    for (const job of jobs) {
      const sent = await deliver(job).catch(() => {
        if (!job.failed) toast(t('invite.error'), 'error');
        job.failed = true;
        return false;
      });
      if (!sent) retry.push(job);
      else changed = true;
    }
    if (pending[id] !== jobs) continue;
    if (retry.length) pending[id] = retry;
    else delete pending[id];
  }
  if (changed) {
    applyReplies();
    invalidate();
  }
  await persist();
}

export function syncMail() {
  if (!busy) busy = refresh().catch(error => {
    if (error.status === 401 && session) {
      session = null;
      setCalendarAccount('');
      rows = [];
      directory = [];
      pending = {};
      invalidate();
      announce('yanta-mail-contacts');
    }
  }).finally(() => {
    busy = null;
    if (!initialized) {
      initialized = true;
      announce('yanta-mail-contacts');
    }
  });
  return busy;
}

export async function replyMail(row, status, category) {
  if (!incoming(row) || !active(row) || !responseStatuses.includes(status)) throw new Error('reply');
  const payload = await encryptSharePayload(row.key, { status });
  const { answered } = await post('reply', { channel: row.channel, revision: row.revision, payload });
  Object.assign(row, { status, answered });
  if (category) preferences[row.channel] = preferences.default = category;
  applyReplies();
  await persist();
  invalidate();
}

export function mailCards() {
  const cards = new Map();
  for (const row of rows) {
    const received = incoming(row);
    const date = received ? row.revision : row.answered;
    if (!date || date <= row.archived || (!received && !row.status)) continue;
    const id = received ? eventId(row) : row.message.original;
    const card = cards.get(id) || { id, received, date, entries: [], event: row.message.event };
    card.entries.push(row);
    card.date = Math.max(date, card.date);
    cards.set(id, card);
  }
  return [...cards.values()].sort((a,b) => b.date - a.date);
}

export async function archiveMail(card) {
  for (const row of card.entries) {
    await post('archive', { channel: row.channel });
    row.archived = incoming(row) ? row.revision : row.answered;
  }
  await persist();
  announce('yanta-pulse-inbox-changed');
}

export function setupMail(openEvent) {
  open = openEvent;
  window.addEventListener('yanta-calendar-updated', ({ detail }) => {
    if (detail?.deleted) queueMail({ id: detail.eventId }, true);
    else if (detail?.eventId && state.calendarEvents.has(detail.eventId)) queueMail(state.calendarEvents.get(detail.eventId));
  });
}

export function senderLabel(row) {
  const author = row.message.author;
  return author.startsWith('YANTA · ') ? label(row.sender) : [...new Set([author, label(row.sender)])].join(' · ');
}

export const unreadMail = card => card.date > (preferences['read:' + card.id] || 0);
export function markMailRead(card) {
  preferences['read:' + card.id] = card.date;
  announce('yanta-mail-read');
  persist().catch(() => {});
}

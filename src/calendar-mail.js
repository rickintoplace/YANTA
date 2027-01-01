// ============================================================
// YANTA calendar — invitations between accounts
//
// The `event` mail of the inbox (src/inbox/inbox.js). The organiser's event
// stays where it is; every invited person gets their own sealed copy of what
// a participant may see, and it is replaced when the event changes. On the
// other side the copy is an entry of its own (`mailOnly`) — unless the event
// is already there through a shared calendar.
// ============================================================

import { state } from './core.js';
import { t, getLocale } from './i18n/index.js';
import { eventSpaceId } from './spaces/event-author.js';
import { vaultInvitesMap } from './sync2/vault-doc.js';
import { accountEmail, accountUri, ownAccount, addressOfPerson, emailUri, isEmail } from './inbox/account.js';
import {
  answerMail, archiveMail, contactFor, isCancelled, isOpenCard, isUnread, isWaiting, knownContacts, mailRows, markRead,
  recipientOf, registerMail, rowStamp, sendMail, signedIn,
} from './inbox/inbox.js';
import { guestEvent, masterId, rememberAnswer, responseStatuses } from './calendar-participation.js';

const KIND = 'event';
const ORIGIN = 'calendar-invites';
let open = () => {};

const rows = () => mailRows(KIND);
const received = () => rows().filter(row => !row.mine);
const uriFor = address => isEmail(address) ? emailUri(address) : 'yanta:' + address;

/** The event a received mail is about: the shared one, or our own copy. */
export const eventId = row => {
  if (row.mine) return row.message.ref;
  const { ref, space } = row.message;
  const mounted = state.calendarEvents.get(ref);
  return space && mounted && eventSpaceId(mounted) === space && mounted.attendees?.some(ownAccount) &&
    mounted.organizer?.uri === 'yanta:' + row.sender ? ref : 'mail-' + row.channel;
};

export const mailFor = ev => received().find(row => eventId(row) === masterId(ev));

// ---------------- people -----------------------------------------

/** What a contact is called, from the most to the least personal source. */
export function contactName(id) {
  const contact = contactFor(id);
  if (contact?.name) return contact.name;
  for (const row of mailRows('event').concat(mailRows('share'))) {
    if (row.mine && row.recipient === id && row.person) return row.person;
    if (!row.mine && row.sender === id && row.message.author) return row.message.author;
  }
  return contact?.email || '';
}

/** The name to show for somebody in an event. */
export function personName(person) {
  const address = addressOfPerson(person);
  if (!address) return person.name || person.email || '';
  const contact = isEmail(address) ? knownContacts().find(c => c.email === address) : contactFor(address);
  const sent = rows().find(row => row.mine && row.message.to === address && row.person);
  return (contact && contactName(contact.id)) || sent?.person || person.name || address;
}

/**
 * People worth suggesting: those in this calendar first, then everybody I
 * share something with or wrote to before.
 */
export function inviteCandidates(space = '') {
  const people = new Map();
  for (const contact of knownContacts()) {
    const name = contactName(contact.id);
    if (!name) continue;
    people.set('yanta:' + contact.id, { uri: 'yanta:' + contact.id, name, email: contact.email || '', here: !!space && contact.spaces.includes(space) });
  }
  for (const row of mailRows('event').concat(mailRows('share'))) {
    const address = row.mine ? recipientOf(row) : '';
    if (!isEmail(address) || row.recipient || [...people.values()].some(p => p.email === address)) continue;
    people.set(emailUri(address), { uri: emailUri(address), name: address, email: address, here: false });
  }
  return [...people.values()].sort((a, b) => Number(b.here) - Number(a.here) || a.name.localeCompare(b.name));
}

/** The person behind a typed address: a known contact, or the address. */
export function personForEmail(email) {
  const address = String(email).trim().toLowerCase();
  const contact = knownContacts().find(c => c.email === address);
  return contact
    ? { uri: 'yanta:' + contact.id, name: contactName(contact.id) || address }
    : { uri: emailUri(address), name: address };
}

// ---------------- outgoing ---------------------------------------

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

// What is worth interrupting somebody for. A new wording of the description
// arrives silently.
const essence = ({ title, start, end, allDay, location, status, recurrence, recurrenceExceptions, recurrenceOverrides }) =>
  JSON.stringify([title, start, end, !!allDay, location || '', status === 'cancelled', recurrence?.rrule || '',
    recurrenceExceptions || [], recurrenceOverrides || {}]);

/**
 * Brings the invitations of an event up to date: sends first ones to the
 * people in `invite` (uris), updates those already sent, and tells whoever
 * was taken off the list. An attendee alone is no reason to write to them:
 * imported events come with the addresses of a whole company.
 */
export function queueMail(ev, { deleted = false, invite = [] } = {}) {
  if (!signedIn() || !ev || ev.mailOnly) return;
  const previous = rows().filter(row => row.mine && row.message.ref === ev.id);
  const invited = deleted ? [] : (ev.attendees || []).filter(p => addressOfPerson(p) && !ownAccount(p));
  if (!deleted && !ownAccount(ev.organizer)) return;

  const jobs = [];
  for (const person of invited) {
    const to = addressOfPerson(person);
    const sent = previous.find(row => row.message.to === to);
    if (!sent && !invite.includes(person.uri) && !isWaiting(KIND, ev.id, to)) continue;
    const event = mailEvent(ev, person.uri);
    jobs.push({
      message: {
        v: 1, kind: KIND, ref: ev.id, to, space: eventSpaceId(ev), event, person: person.name || '',
        author: accountEmail(), organizerStatus: ev.organizer.status,
      },
      notify: !sent || isCancelled(sent) || essence(event) !== essence(sent.message.event),
    });
  }
  const gone = new Set([...previous.map(row => row.message.to)]);
  for (const job of jobs) gone.delete(job.message.to);
  for (const row of previous) {
    if (!gone.has(row.message.to) || isCancelled(row)) continue;
    jobs.push({ message: { ...row.message, cancelled: true, event: { ...row.message.event, status: 'cancelled' } } });
  }
  sendMail(jobs);
}

// ---------------- incoming ---------------------------------------

const filedKey = row => 'mail:' + row.channel;

function file(row, calendar) {
  const map = vaultInvitesMap();
  const entry = { calendar, updated: Date.now() };
  map.doc.transact(() => {
    map.set(filedKey(row), entry);
    map.set('mail:default', entry);
  }, ORIGIN);
}

/** An invitation from somebody I have nothing to do with yet. */
export const isStranger = row => !row.mine && !row.status && !Object.keys(row.dates || {}).length &&
  !contactFor(row.sender)?.spaces.length &&
  !rows().some(other => other.mine ? other.recipient === row.sender : other.sender === row.sender && other.status);

/** The default calendar is stored as "General" until somebody renames it. */
export const calendarLabel = cat => cat.id === 'cal_default' && (!cat.name || cat.name === 'General') ? t('calendar.defaultName') : cat.name;

/** Calendars an invitation can be filed in. */
export const ownCalendars = () => [...state.calendarCategories.values()].filter(cat =>
  !cat.readonly && !cat.source && !cat.cycle && !eventSpaceId({ categoryId: cat.id }));

function applyAnswer(row) {
  if (!row.status && !Object.keys(row.dates || {}).length) return;
  const person = { uri: row.mine ? uriFor(row.message.to) : accountUri(), status: row.status || 'pending', message: row.mine ? row.note : '' };
  const id = eventId(row);
  if (rememberAnswer(id, person, row.dates, row.answered)) {
    window.dispatchEvent(new CustomEvent('yanta-rsvp', { detail: { id } }));
  }
}

/** Puts received invitations into the calendar state (after the vault). */
export function mergeMail(sanitize) {
  for (const row of received()) {
    const id = eventId(row);
    const status = row.status || 'pending';
    if (id === row.message.ref && state.calendarEvents.has(id)) {
      state.calendarEvents.get(id).mailStatus = status;
      applyAnswer(row);
      continue;
    }
    // Nobody can write into my calendar by knowing my address. Until I
    // answer, a stranger's invitation waits in the inbox only.
    if (isStranger(row)) continue;
    const { event, person, organizerStatus } = row.message;
    const filed = (vaultInvitesMap().get(filedKey(row)) || vaultInvitesMap().get('mail:default'))?.calendar;
    const snapshot = mailEvent(event, accountUri());
    const ev = sanitize({
      ...snapshot, id, created: row.revision, updated: row.revision,
      categoryId: ownCalendars().some(cat => cat.id === filed) ? filed : undefined,
      organizer: { name: contactName(row.sender) || row.message.author || row.from, uri: 'yanta:' + row.sender, role: 'chair', status: organizerStatus },
      attendees: [{ name: person, uri: accountUri(), status, rsvp: true }],
    });
    if (!ev) continue;
    for (const [day, answer] of Object.entries(row.dates || {})) {
      ev.recurrenceOverrides = { ...ev.recurrenceOverrides, [day]: { ...ev.recurrenceOverrides?.[day], mailStatus: answer } };
    }
    state.calendarEvents.set(id, { ...ev, mailStatus: status, mailOnly: true });
    applyAnswer(row);
  }
}

/**
 * Answers an invitation. `occurrence` limits the answer to one date of a
 * series; answering for the whole series replaces single dates.
 */
export async function respond(ev, status, options = {}) {
  const row = mailFor(ev);
  if (!row) throw new Error('rsvp');
  return replyMail(row, status, options);
}

export async function replyMail(row, status, { occurrence = '', note, calendar } = {}) {
  if (isCancelled(row) || !responseStatuses.includes(status)) throw new Error('reply');
  await answerMail(row, occurrence
    ? { status: row.status, note, dates: { ...row.dates, [occurrence]: status } }
    : { status, note, dates: {} });
  if (calendar) file(row, calendar);
  applyAnswer(row);
  window.dispatchEvent(new CustomEvent('yanta-calendar-mail'));
}

// ---------------- cards ------------------------------------------

/**
 * What the inbox shows: one card per received invitation, and one per own
 * event that somebody answered.
 */
export function eventCards() {
  const cards = new Map();
  for (const row of rows()) {
    if (!isOpenCard(row) || (row.mine && !row.status && !Object.keys(row.dates || {}).length)) continue;
    const id = eventId(row);
    const card = cards.get(id) || { id, received: !row.mine, date: 0, entries: [], event: row.message.event };
    card.entries.push(row);
    card.date = Math.max(card.date, rowStamp(row));
    cards.set(id, card);
  }
  return [...cards.values()].sort((a, b) => b.date - a.date);
}

const isOver = ({ event }) => !event.recurrence && Date.parse(event.end || event.start) < Date.now();
/** Still waiting for my answer. */
export const needsAnswer = card => card.received && !card.entries[0].status && !isCancelled(card.entries[0]) && !isOver(card);
export const isNewCard = card => needsAnswer(card) || card.entries.some(isUnread);
export const markCardRead = card => markRead(card.entries);
export const archiveCard = card => archiveMail(card.entries);

export function setupMail(openEvent) {
  open = openEvent;
  window.addEventListener('yanta-calendar-updated', ({ detail }) => {
    if (detail?.deleted) queueMail({ id: detail.eventId }, { deleted: true });
    else if (detail?.eventId && state.calendarEvents.has(detail.eventId)) queueMail(state.calendarEvents.get(detail.eventId));
  });
  window.addEventListener('yanta-inbox-changed', () => {
    for (const row of rows()) if (row.mine) applyAnswer(row);
    window.dispatchEvent(new CustomEvent('yanta-calendar-mail'));
  });
}

const openInbox = () => import('./calendar-inbox-ui.js').then(ui => ui.openInvitations());

registerMail(KIND, {
  valid({ v, ref, event, author, person, space }, item) {
    const text = [event?.title, event?.start, ref, author, person];
    const optional = [event?.end, event?.status, event?.location, event?.description, space];
    if (v !== 1 || item.space || !text.every(s => typeof s === 'string') || !optional.every(s => s == null || typeof s === 'string')) return false;
    return Number.isFinite(Date.parse(event.start)) && (!event.recurrenceExceptions || Array.isArray(event.recurrenceExceptions));
  },
  isNews: (row, previous) => essence(row.message.event) !== essence(previous.message.event),
  incoming(row, previous) {
    if (previous?.message && row.changed !== row.revision) return null;
    const who = contactName(row.sender) || row.message.author || row.from;
    const title = row.message.event.title;
    const key = isCancelled(row) ? 'invite.notice.cancelled' : row.status ? 'invite.notice.changed' : 'invite.notice.event';
    return { text: t(key, { name: who, title }), open: openInbox };
  },
  answered(row, previous) {
    const name = personName({ uri: uriFor(row.message.to), name: row.message.person });
    const [day, one] = Object.entries(row.dates || {}).find(([key, status]) => previous?.dates?.[key] !== status) || [];
    if (!one && !row.status) return null;
    const text = one
      ? t('invite.replyOn.' + one, { name, date: new Date(day.slice(0, 10) + 'T12:00:00').toLocaleDateString(getLocale(), { day: 'numeric', month: 'short' }) })
      : t('invite.reply.' + row.status, { name });
    return { text: text + ' · ' + row.message.event.title, open: () => open(row.message.ref) };
  },
});

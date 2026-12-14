import { ownAccount } from './calendar-account.js';
// Read model only. Answers never replace the editor's participant list.
import { peekOwnIdentity } from './spaces/space-identity.js';

import { t } from './i18n/index.js';

export function defaultOrganizer(name = '', id = peekOwnIdentity()) {
  const localName = name || id.split(':')[0].replace(/^@/, '').split('@')[0];
  return {
    name: localName || t('invite.me'),
    uri: id.startsWith('@') ? 'matrix:' + id : 'urn:yanta:local',
    status: 'accepted',
    role: 'chair',
  };
}

const responses = new Map();
const pending = new Map();

export function setGuestInvitations(links) {
  pending.clear();
  for (const link of links) {
    if (!link.email || link.deleted || link.expires <= Date.now()) continue;
    const people = pending.get(link.eventId) || [];
    people.push({ guest: true, name: link.email, uri: 'guest:' + link.id + ':guest', status: 'pending' });
    pending.set(link.eventId, people);
  }
}

export function latestResponse(ev) {
  let latest = 0;
  for (const row of responses.get(masterId(ev))?.values() || []) latest = Math.max(latest, row.updated);
  return latest;
}

export const responseStatuses = ['accepted', 'tentative', 'declined'];
export const personId = p => String(p?.uri || p?.email || p?.name || '').toLowerCase();
export const masterId = ev => ev.recurrenceMasterId || ev.id;

export function rememberResponse(eventId, person, occurrence, updated) {
  if (!eventId || !personId(person) || !responseStatuses.includes(person.status)) return false;
  const rows = responses.get(eventId) || new Map();
  const key = JSON.stringify([personId(person), occurrence || '']);
  const previous = rows.get(key);
  if (previous && previous.updated >= updated) return false;
  rows.set(key, { person, occurrence, updated });
  responses.set(eventId, rows);
  return previous?.person.status !== person.status || previous?.person.message !== person.message;
}

export function participantsFor(ev) {
  const people = new Map([...(ev.attendees || []), ...(pending.get(masterId(ev)) || [])].map(p => [personId(p), p]));
  const rows = responses.get(masterId(ev));
  if (rows) {
    for (const { person, occurrence } of rows.values()) {
      if (occurrence && occurrence !== ev.occurrenceKey) continue;
      const key = personId(person);
      if (!occurrence && ev.occurrenceKey && rows.has(JSON.stringify([key, ev.occurrenceKey]))) continue;
      const existing = people.get(key);
      if (existing || person.guest) people.set(key, { ...person, ...existing, status: person.status, message: person.message });
    }
  }
  return [...people.values()];
}

export function participationForAi(ev) {
  const compact = p => ({
    name: p.guest && p.name?.includes('@') ? p.name.split('@')[0] : p.name || p.email || '',
    ...(ownAccount(p) || p.uri === 'matrix:' + peekOwnIdentity() || (p.uri === 'urn:yanta:local' && !ev.spaceId) ? { isMe: true } : {}),
    status: p.status || 'pending',
    role: p.role || 'required',
    ...(p.guest ? { unverified: true } : {}),
  });
  const attendees = participantsFor(ev);
  return {
    ...(ev.organizer ? { organizer: compact(ev.organizer) } : {}),
    ...(attendees.length ? { attendees: attendees.map(compact) } : {}),
  };
}

// A guest never gets the calendar, notes, reminders, internal IDs or roster.
export function guestEvent(ev) {
  const { title, start, end, allDay, location, description, status } = ev;
  const rrule = ev.recurrence?.rrule;
  return {
    title, start, end, allDay, location, description, status,
    ...(typeof rrule === 'string' && !/[\r\n]/.test(rrule) ? { recurrence: { rrule } } : {}),
  };
}

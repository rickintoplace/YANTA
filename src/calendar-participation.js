// Who takes part in an event: a read model. Answers arrive through the inbox
// or a guest link and never replace the list the organiser keeps.
import { accountEmail, accountUri, ownAccount, emailUri } from './inbox/account.js';
import { isOwnIdentity } from './spaces/space-identity.js';
import { t } from './i18n/index.js';

/** Me as the organiser. Others know me by my address. */
export function defaultOrganizer() {
  return {
    name: accountEmail() || t('invite.me'),
    uri: accountUri() || 'urn:yanta:local',
    status: 'accepted',
    role: 'chair',
  };
}

const LEGACY = 'matrix:';
/** Me, also in entries from the time people were Matrix accounts. */
export const isSelf = person => ownAccount(person) ||
  String(person?.uri || '').startsWith(LEGACY) && isOwnIdentity(person.uri.slice(LEGACY.length));

const responses = new Map();
const pending = new Map();

export function setGuestInvitations(links) {
  pending.clear();
  for (const link of links) {
    if (!link.email || link.deleted || link.expires <= Date.now()) continue;
    const people = pending.get(link.eventId) || [];
    people.push({ guest: true, name: link.email, uri: emailUri(link.email), status: 'pending' });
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

/**
 * Everything one person answered to an event: `status` for all of it, `dates`
 * for single occurrences of a series. Replaces what they said before.
 */
export function rememberAnswer(eventId, person, dates = {}, updated = 0) {
  const rows = responses.get(eventId);
  const key = personId(person);
  if (rows) {
    for (const [id, row] of rows) {
      if (row.occurrence && personId(row.person) === key && !dates[row.occurrence] && row.updated < updated) rows.delete(id);
    }
  }
  let changed = rememberResponse(eventId, person, '', updated);
  for (const [day, status] of Object.entries(dates)) {
    changed = rememberResponse(eventId, { ...person, status }, day, updated) || changed;
  }
  return changed;
}

export function participantsFor(ev) {
  const people = new Map([...(pending.get(masterId(ev)) || []), ...(ev.attendees || [])].map(p => [personId(p), p]));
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
    // An address is private; the name in front of it says who is meant.
    name: String(p.name || p.email || '').split('@')[0],
    ...(isSelf(p) || (p.uri === 'urn:yanta:local' && !ev.spaceId) ? { isMe: true } : {}),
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

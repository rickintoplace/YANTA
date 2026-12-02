// ============================================================
// YANTA Shared Spaces — who put an event into a shared calendar
//
// "Kinder bei mir" means something else when the other parent wrote it.
// Shared records carry `createdBy` (see calendar-bridge.js); this turns
// it into a person — for the chip on the event, the editor, the look at
// a read-only entry, and what the AI and Pulse are told.
//
// An event without `createdBy` in a calendar someone shared WITH us was
// there before the share: its author is the owner. In an own calendar it
// is our own.
// ============================================================

import { state } from '../core.js';
import { calendarBridgeForCategory } from './calendar-registry.js';
import { spacePerson, spaceOwner } from './space-people.js';

/** The space an event travels in, or null for a private one. */
export function eventSpaceId(ev) {
  if (!ev) return null;
  if (ev.spaceId) return ev.spaceId;

  const cat = state.calendarCategories.get(ev.categoryId);
  if (cat?.spaceId) return cat.spaceId;

  return calendarBridgeForCategory(ev.categoryId)?.spaceId || null;
}

/** { id, name, avatar, isMe } of whoever created it, or null. */
export function eventAuthor(ev) {
  const spaceId = eventSpaceId(ev);
  if (!spaceId) return null;

  if (ev.createdBy) return spacePerson(spaceId, ev.createdBy);

  const mounted = !!ev.spaceId || !!state.calendarCategories.get(ev.categoryId)?.spaceId;
  // Unstamped in an own calendar: written before the share, by us.
  return mounted ? spaceOwner(spaceId) : { id: '', name: '', avatar: '', isMe: true };
}

/** The author when it is someone else for sure; null otherwise. */
export function eventAuthorIfOther(ev) {
  const author = eventAuthor(ev);
  return author && author.isMe === false ? author : null;
}

/** The person who changed it last, when that was someone else. */
export function eventEditorIfOther(ev) {
  const spaceId = eventSpaceId(ev);
  if (!spaceId || !ev?.updatedBy) return null;

  const person = spacePerson(spaceId, ev.updatedBy);
  return person && person.isMe === false ? person : null;
}

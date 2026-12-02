// ============================================================
// YANTA — one event in several calendars (pure part)
//
// A shared calendar is its own encrypted space, so one record cannot sit
// in two of them: the people in "Familie" must not even learn that "Ben"
// exists. An event in several calendars is therefore one copy per
// calendar, tied together by a group that only the author keeps (see
// calendar-groups.js). This file holds the rules, free of storage:
//
// - what a change to one copy carries to the others (the fields that
//   describe the occasion — not the calendar, reminders or note links),
// - how the author sees a group: once, with the other calendars as dots;
//   a copy someone else changed in their calendar shows on its own,
//   because it no longer says the same thing.
// ============================================================

/** Fields that describe the occasion itself — the same in every copy. */
export const GROUP_SHARED_FIELDS = Object.freeze([
  'title',
  'start',
  'end',
  'allDay',
  'location',
  'place',
  'description',
  'status',
  'icon',
  'color',
  'tags',
  'recurrence',
  'recurrenceExceptions',
  'recurrenceOverrides',
]);

// What makes two copies "the same entry" on screen.
const OCCASION_FIELDS = ['title', 'start', 'end', 'allDay', 'status', 'recurrence', 'location'];

const norm = (value) => JSON.stringify(value ?? null);

/**
 * The shared fields `after` changed against `before`, as a patch.
 * Only those: a change to one field must not overwrite another field
 * someone else changed in their own copy.
 */
export function groupChanges(before, after) {
  const out = {};
  if (!after) return out;

  for (const field of GROUP_SHARED_FIELDS) {
    if (norm(before?.[field]) !== norm(after[field])) out[field] = after[field] ?? null;
  }

  return out;
}

/** A new copy of `ev` for another calendar. */
export function groupCopyOf(ev, categoryId) {
  const copy = {};

  for (const field of GROUP_SHARED_FIELDS) {
    if (ev?.[field] !== undefined) copy[field] = ev[field];
  }

  copy.categoryId = categoryId;
  // Reminders ring once for the group (the copies are hidden here), but
  // a copy that becomes the visible one keeps them.
  copy.reminders = Array.isArray(ev?.reminders) ? ev.reminders : [];
  // A linked note would be shared into that calendar too — not silently.
  copy.noteId = null;
  copy.relatedNoteIds = [];

  return copy;
}

export function sameOccasion(a, b) {
  return OCCASION_FIELDS.every((field) => norm(a?.[field]) === norm(b?.[field]));
}

/**
 * How the author's calendar shows its groups.
 *
 * @param groups    iterable of { id, ids } (ids in creation order)
 * @param eventOf   id → event or null (not here: deleted, share not mounted)
 * @param isShown   event → boolean (category visible, not cancelled …)
 * @returns {{ hidden: Set<string>, alsoIn: Map<string, string[]>, diverged: Map<string, string> }}
 *   hidden   — copies drawn as part of another entry
 *   alsoIn   — shown id → the other calendars (category ids) it stands for
 *   diverged — shown copy id → id of the entry it split from
 */
export function planGroupDisplay(groups, eventOf, isShown = () => true) {
  const hidden = new Set();
  const alsoIn = new Map();
  const diverged = new Map();

  for (const group of groups || []) {
    const members = (group?.ids || [])
      .map((id) => eventOf(id))
      .filter((ev) => ev && isShown(ev));

    if (members.length < 2) continue;

    const [primary, ...rest] = members;
    const others = [];

    for (const ev of rest) {
      if (sameOccasion(primary, ev)) {
        hidden.add(ev.id);
        if (ev.categoryId !== primary.categoryId) others.push(ev.categoryId);
      } else {
        diverged.set(ev.id, primary.id);
      }
    }

    if (others.length) alsoIn.set(primary.id, [...new Set(others)]);
  }

  return { hidden, alsoIn, diverged };
}

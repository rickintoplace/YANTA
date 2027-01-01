// What else is on at that time: the hint in the editor and on invitations.
import { state } from './core.js';
import { expandRecurringEvent, hasRecurrence } from './calendar-recurrence.js';

const HALF_HOUR = 1800000;

/** The first visible, timed event that overlaps, or undefined. */
export function findConflict({ start, end, ignore = '' }) {
  const from = Date.parse(start);
  const to = end ? Date.parse(end) : from + HALF_HOUR;
  if (!(to > from)) return undefined;
  const isOn = ev => ev.status !== 'cancelled' && ev.mailStatus !== 'declined';

  return [...state.calendarEvents.values()].find(other => {
    if (other.allDay || other.id === ignore || (!hasRecurrence(other) && !isOn(other)) || other.status === 'cancelled') return false;
    if (state.calendarCategories.get(other.categoryId)?.visible === false) return false;
    const entries = hasRecurrence(other) ? expandRecurringEvent(other, new Date(from), new Date(to)) : [other];
    return entries.some(entry => isOn(entry) && Date.parse(entry.start) < to &&
      (entry.end ? Date.parse(entry.end) : Date.parse(entry.start) + HALF_HOUR) > from);
  });
}

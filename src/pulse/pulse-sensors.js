import { latestResponse, participationForAi } from '../calendar-participation.js';
// ============================================================
// YANTA Pulse — sensors
//
// Deterministic, local, LLM-free change detection. Event-triggered
// routines only reach the model once a sensor reports something new,
// which is what keeps a quiet day free: no signal, no request, no
// Inbox card, no cost.
//
// Every sensor answers the same question: has anything relevant
// happened since `since`, and how would you describe it in one line?
// ============================================================

import { isEventHiddenFromAi, isNoteHiddenFromAi } from '../ai/ai-visibility.js';
import { state } from '../core.js';

import { PULSE_EVENTS } from './pulse-config.js';

const CALENDAR_SOON_MS = 60 * 60 * 1000;

function eventStartMs(ev) {
  const raw = ev?.start ?? ev?.startAt ?? ev?.date;
  const ms = typeof raw === 'number' ? raw : Date.parse(raw || '');

  return Number.isFinite(ms) ? ms : 0;
}

async function rssNewSensor(since, now) {
  const { listRssItems } = await import('../rss/rss-store.js');

  const items = await listRssItems({ unreadOnly: true, limit: 200 });

  const fresh = items.filter((item) =>
    Number(item.discoveredAt || item.publishedAt || 0) > since
  );

  if (!fresh.length) return null;

  return {
    count: fresh.length,
    summary: `${fresh.length} new unread article${fresh.length === 1 ? '' : 's'} since the last run`,
    sample: fresh.slice(0, 8).map((item) => item.title || '').filter(Boolean),
    // For a routine's `check`: enough to judge relevance, not whole articles.
    detail: fresh.slice(0, 40).map((item) => ({
      title: item.title || '',
      feed: item.feedTitle || '',
      text: String(item.summaryText || item.contentText || '').slice(0, 240),
    })),
    unreadTotal: items.length,
    now,
  };
}

/*
  "Kinder bei mir" in a shared calendar, added by someone else, is their
  sentence, not the user's: the line says who added it. Loaded lazily —
  sensors run in the background, the spaces layer may not be needed.
*/
async function eventLineMaker() {
  try {
    const { eventAuthorIfOther } = await import('../spaces/event-author.js');
    return (ev) => {
      const { attendees = [], organizer } = participationForAi(ev);
      const roster = organizer ? [organizer, ...attendees] : attendees;
      const names = roster.map(p => `${p.name} (${p.status})`).join(', ');
      const title = (ev.title || 'Event') + (names ? ' · ' + names : '');
      const author = eventAuthorIfOther(ev);
      return author ? `${title} (added by ${author.name} in a shared calendar)` : title;
    };
  } catch {
    return (ev) => ev.title || 'Event';
  }
}

async function calendarSoonSensor(since, now) {
  const upcoming = [];
  const line = await eventLineMaker();

  for (const ev of state.calendarEvents.values()) {
    const start = eventStartMs(ev);
    if (ev.status === 'cancelled' || ev.mailStatus === 'declined' || isEventHiddenFromAi(ev)) continue;

    if (start > now && start <= now + CALENDAR_SOON_MS) {
      upcoming.push({ id: ev.id, title: line(ev), start });
    }
  }

  if (!upcoming.length) return null;

  upcoming.sort((a, b) => a.start - b.start);

  return {
    count: upcoming.length,
    summary: `${upcoming.length} event${upcoming.length === 1 ? '' : 's'} starting within the hour`,
    sample: upcoming.map((ev) => ev.title),
    eventIds: upcoming.map((ev) => ev.id),
  };
}

async function calendarChangedSensor(since) {
  const changed = [...state.calendarEvents.values()]
    .filter((ev) => Math.max(Number(ev.updated || 0), latestResponse(ev)) > since && !isEventHiddenFromAi(ev));

  if (!changed.length) return null;

  const line = await eventLineMaker();

  return {
    count: changed.length,
    summary: `${changed.length} calendar event${changed.length === 1 ? '' : 's'} changed since the last run`,
    sample: changed.slice(0, 8).map(line),
    eventIds: changed.slice(0, 20).map((ev) => ev.id),
  };
}

function notesChangedSensor(since) {
  const changed = [...state.notes.values()]
    .filter((note) =>
      Number(note.updated || 0) > since &&
      !note.trashed &&
      !note.aiBrain &&
      // Titles go into the run's prompt: hidden and private notes stay out.
      !isNoteHiddenFromAi(note)
    );

  if (!changed.length) return null;

  return {
    count: changed.length,
    summary: `${changed.length} note${changed.length === 1 ? '' : 's'} changed since the last run`,
    sample: changed.slice(0, 8).map((note) => note.title || 'Untitled'),
    noteIds: changed.slice(0, 20).map((note) => note.id),
  };
}

async function chatUnreadSensor() {
  const { chatListRoomsAction } = await import('../chat/chat-ai-actions.js');

  let rooms = [];

  try {
    const result = await chatListRoomsAction({ limit: 60 });
    rooms = Array.isArray(result?.rooms) ? result.rooms : [];
  } catch {
    return null;
  }

  const unread = rooms.filter((room) => Number(room.unread || 0) > 0);

  if (!unread.length) return null;

  return {
    count: unread.reduce((sum, room) => sum + Number(room.unread || 0), 0),
    summary: `Unread messages in ${unread.length} chat${unread.length === 1 ? '' : 's'}`,
    sample: unread.slice(0, 8).map((room) => room.name || room.roomId),
  };
}

const SENSORS = {
  [PULSE_EVENTS.RSS_NEW]: rssNewSensor,
  [PULSE_EVENTS.CALENDAR_SOON]: calendarSoonSensor,
  [PULSE_EVENTS.CALENDAR_CHANGED]: calendarChangedSensor,
  [PULSE_EVENTS.NOTES_CHANGED]: notesChangedSensor,
  [PULSE_EVENTS.CHAT_UNREAD]: chatUnreadSensor,
};

/**
 * Reads one sensor. Returns null for "nothing new" — callers treat
 * that as a reason to skip the run entirely.
 */
export async function readSensor(event, since = 0, now = Date.now()) {
  const sensor = SENSORS[event];

  if (!sensor) return null;

  try {
    return await sensor(since, now);
  } catch (err) {
    console.warn('[YANTA Pulse] sensor failed', event, err);
    return null;
  }
}

/**
 * Reads every sensor a routine subscribes to.
 *
 * @returns {Promise<{signals: Object, hasSignal: boolean, summary: string}>}
 */
export async function readSensors(events = [], since = 0, now = Date.now()) {
  const signals = {};

  for (const event of events) {
    const signal = await readSensor(event, since, now);
    if (signal) signals[event] = signal;
  }

  const lines = Object.entries(signals).map(([event, signal]) =>
    `- ${event}: ${signal.summary}${
      signal.sample?.length ? ` (${signal.sample.slice(0, 5).join('; ')})` : ''
    }`
  );

  return {
    signals,
    hasSignal: lines.length > 0,
    summary: lines.join('\n'),
  };
}

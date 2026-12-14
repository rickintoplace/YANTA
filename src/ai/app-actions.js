import { defaultOrganizer, participationForAi } from '../calendar-participation.js';
// ============================================================
// YANTA AI — UI-independent app actions
// ============================================================

import {
  uid,
  state,
  store,
  normalizeLucideName,
  ensureLucideIcons,
  safeCssColor,
  cssColorToHex,
  toast as appActionToast,
} from '../core.js';

import {
  getNoteDoc,
  getMarkdownText,
  noteMarkdown,
  destroyNoteDoc,
  getDrawing,
  setDrawing,
} from '../yjs.js';

import {
  mermaidToDrawingScene,
  svgToDrawingScene,
  sceneBounds,
  translateSceneElements,
} from './drawing-scene.js';

import {
  getView,
} from '../editor.js';

import {
  renderTree,
} from '../tree.js';

import {
  getApproxUserLocation,
} from './location.js';

import {
  localTimeZone,
  toLocalDate,
  toLocalIso,
} from './ai-time.js';

import {
  moveNoteToTrash,
} from '../trash.js';

import { isAiSessionNote } from './ai-sessions.js';
import { eventAuthor, eventSpaceId } from '../spaces/event-author.js';
import { groupForEvent } from '../calendar-groups.js';

import {
  YANTA_CLOUD_BASE_URL,
} from '../cloud/cloud-api.js';


function now() {
  return Date.now();
}

function cloudApiUrl(path) {
  const base = String(YANTA_CLOUD_BASE_URL || '/cloud-api').replace(/\/+$/, '');
  const cleanPath = String(path || '').replace(/^\/+/, '');

  return `${base}/${cleanPath}`;
}

const WEB_SEARCH_CACHE = new Map();
const WEB_READ_CACHE = new Map();

function cachedJsonKey(prefix, obj = {}) {
  return `${prefix}:${JSON.stringify(obj, Object.keys(obj).sort())}`;
}

function getFreshCache(map, key, ttlMs) {
  const hit = map.get(key);

  if (!hit) return null;
  if (Date.now() - hit.ts > ttlMs) {
    map.delete(key);
    return null;
  }

  return hit.value;
}

function setFreshCache(map, key, value) {
  map.set(key, {
    ts: Date.now(),
    value,
  });

  return value;
}

function compactNote(note) {
  if (!note) return null;

  return {
    id: note.id,
    title: note.title || 'Untitled',
    type: note.type || 'markdown',
    folderId: note.folderId || null,
    tags: note.tags || [],
    pinned: !!note.pinned,
    icon: note.icon || null,
    color: note.color || null,

    // Local wall clock, like every other moment we hand a model — epoch
    // milliseconds are something it can only guess at, and it guesses UTC.
    created: toLocalIso(note.created) || null,
    updated: toLocalIso(note.updated) || null,
  };
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj || {}, key);
}

function normalizeAppearanceIcon(value, {
  allowReset = false,
} = {}) {
  if (value == null || String(value).trim() === '') {
    return allowReset ? null : undefined;
  }

  return normalizeLucideName(String(value).trim());
}

function normalizeAppearanceColor(value, {
  allowReset = false,
} = {}) {
  if (value == null || String(value).trim() === '') {
    return allowReset ? null : undefined;
  }

  const raw = String(value || '').trim();
  const safe = safeCssColor(raw);

  if (!safe) {
    throw new Error(
      `Invalid color "${raw}". Use a safe CSS color name or a hex color like #6ea8fe.`
    );
  }

  return cssColorToHex(safe) || safe;
}

function normalizeAppearancePatch(args = {}, {
  allowReset = false,
} = {}) {
  const patch = {};

  if (hasOwn(args, 'icon')) {
    patch.icon = normalizeAppearanceIcon(args.icon, {
      allowReset,
    });
  }

  if (hasOwn(args, 'color')) {
    patch.color = normalizeAppearanceColor(args.color, {
      allowReset,
    });
  }

  return patch;
}

function applyAppearancePatchToObject(target, patch = {}) {
  let changed = false;

  if (hasOwn(patch, 'icon')) {
    if (patch.icon == null) {
      if (target.icon != null) {
        delete target.icon;
        changed = true;
      }
    } else if (target.icon !== patch.icon) {
      target.icon = patch.icon;
      changed = true;
    }
  }

  if (hasOwn(patch, 'color')) {
    if (patch.color == null) {
      if (target.color != null) {
        delete target.color;
        changed = true;
      }
    } else if (target.color !== patch.color) {
      target.color = patch.color;
      changed = true;
    }
  }

  return changed;
}

function updateSearchIndexForNote(noteId) {
  const note = state.notes.get(noteId);
  if (!note) return;

  let md = '';

  try {
    md = noteMarkdown(noteId);
  } catch {}

  state.searchIndex.set(
    noteId,
    [
      note.title || '',
      (note.tags || []).join(' '),
      md,
    ].join(' ').toLowerCase()
  );
}

async function notifyNoteChanged(noteId, reason = 'ai') {
  const note = state.notes.get(noteId);

  if (note) {
    note.updated = now();
    await store.notes.put(note);
    updateSearchIndexForNote(noteId);
  }

  try {
    const { rebuildWikilinkIndex } = await import('../notes.js');
    rebuildWikilinkIndex();
  } catch {}

  renderTree();

  window.dispatchEvent(new CustomEvent('yanta-note-updated', {
    detail: {
      noteId,
      reason,
      source: 'ai',
    },
  }));

  window.dispatchEvent(new CustomEvent('yanta-dashboard-refresh'));
}

export function getCurrentSelectionText() {
  const view = getView();

  if (!view) return '';

  const sel = view.state.selection.main;

  if (!sel || sel.empty) return '';

  return view.state.sliceDoc(sel.from, sel.to);
}

/*
  The assistant's own conversation is stored as a note; without this the
  first hit for any question was the chat that asked it. Trashed notes
  and system notes are not the user's notes either.
*/
function searchableByAssistant(note) {
  return !!note &&
    !note.trashed &&
    !note.aiSession &&
    note.type !== 'ai-session' &&
    !String(note.id || '').startsWith('system_');
}

export async function searchNotesAction({ query = '', limit = 10 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const terms = q.split(/\s+/).filter((t) => t.length > 1);
  const max = Math.max(1, Math.min(50, Number(limit || 10)));

  const scored = [...state.notes.values()]
    .filter((note) => searchableByAssistant(note) && !isAiSessionNote(note))
    .map((note) => {
      const title = (note.title || '').toLowerCase();
      const tags = (note.tags || []).join(' ').toLowerCase();
      const hay = state.searchIndex.get(note.id) || `${title} ${tags}`;

      let score = 0;

      if (!q) score = 1;
      else {
        // The whole phrase counts most; otherwise every word must occur
        // somewhere ("Q3 budget" finds "budget for Q3").
        if (title.includes(q)) score += 50;
        if (tags.includes(q)) score += 20;
        if (hay.includes(q)) score += 10;

        if (!score && terms.length > 1 && terms.every((t) => hay.includes(t) || title.includes(t))) {
          score += 5 + terms.filter((t) => title.includes(t)).length * 5;
        }
      }

      return { note, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (b.note.updated || 0) - (a.note.updated || 0))
    .slice(0, max);

  return scored.map(({ note }) => compactNote(note));
}

export async function readNoteAction({ noteId } = {}) {
  const note = state.notes.get(String(noteId || ''));

  if (!note) {
    throw new Error('Note not found');
  }

  return {
    ...compactNote(note),
    markdown: noteMarkdown(note.id),
  };
}

export async function readNotesAction({ noteIds = [] } = {}) {
  const ids = Array.isArray(noteIds) ? noteIds.map(String) : [];

  if (!ids.length) {
    throw new Error('No note IDs provided');
  }

  const out = [];

  for (const id of ids.slice(0, 20)) {
    const note = state.notes.get(id);

    if (!note) {
      out.push({
        id,
        error: 'Note not found',
      });
      continue;
    }

    out.push({
      ...compactNote(note),
      markdown: noteMarkdown(note.id),
    });
  }

  return out;
}

export async function createNoteAction({
  title = 'Untitled',
  body = '',
  folderId = null,
  tags = [],
  icon = undefined,
  color = undefined,
} = {}) {
  const id = uid();

  // A model may pick any Lucide name; check it against the full set.

  await ensureLucideIcons();

  const appearance = normalizeAppearancePatch({
    ...(icon !== undefined ? { icon } : {}),
    ...(color !== undefined ? { color } : {}),
  });

  const note = {
    id,
    title: String(title || 'Untitled').trim() || 'Untitled',
    type: 'markdown',
    folderId: folderId || null,
    tags: Array.isArray(tags) ? tags.map(String) : [],
    pinned: false,
    created: now(),
    updated: now(),
  };

  if (appearance.icon) {
    note.icon = appearance.icon;
  }

  if (appearance.color) {
    note.color = appearance.color;
  }

  state.notes.set(id, note);
  await store.notes.put(note);

  const entry = getNoteDoc(id);
  await entry.ready;

  const ytext = entry.doc.getText('markdown');
  const text = String(body || '');

  if (text) {
    ytext.insert(0, text);
  }

  await notifyNoteChanged(id, 'ai-create-note');

  return compactNote(note);
}

export async function updateNoteAppearanceAction(args = {}) {
  const id = String(args.noteId || args.id || '');
  const note = state.notes.get(id);

  if (!note) {
    throw new Error('Note not found');
  }

  // A model may pick any Lucide name; check it against the full set.

  await ensureLucideIcons();

  const patch = normalizeAppearancePatch(args, {
    allowReset: true,
  });

  if (!hasOwn(patch, 'icon') && !hasOwn(patch, 'color')) {
    throw new Error('No appearance fields provided. Provide icon and/or color.');
  }

  const changed = applyAppearancePatchToObject(note, patch);

  if (changed) {
    note.updated = now();
    await store.notes.put(note);
  }

  await notifyNoteChanged(id, 'ai-update-note-appearance');

  return {
    ok: true,
    changed,
    note: compactNote(note),
  };
}

export async function appendToNoteAction({ noteId, text } = {}) {
  const id = String(noteId || '');

  if (!state.notes.has(id)) {
    throw new Error('Note not found');
  }

  // An unloaded doc reads as empty: wait, or "the end" is the wrong place.
  await getNoteDoc(id).ready;

  const ytext = getMarkdownText(id);
  const append = String(text || '');

  if (!append.trim()) {
    throw new Error('Nothing to append');
  }

  const prefix = ytext.length > 0 && !ytext.toString().endsWith('\n')
    ? '\n\n'
    : '';

  ytext.insert(ytext.length, prefix + append + '\n');

  await notifyNoteChanged(id, 'ai-append-note');

  return {
    ok: true,
    noteId: id,
    appendedChars: append.length,
  };
}

/**
 * Search-and-replace inside a note body. The match must be exact and,
 * unless replaceAll is set, unique: a model that guessed at the text
 * gets told so instead of editing the wrong paragraph. Applied as a
 * delete + insert on the Y.Text, so concurrent edits elsewhere in the
 * note merge normally.
 */
export async function replaceInNoteAction({ noteId, find, replace = '', replaceAll = false } = {}) {
  const id = String(noteId || '');

  if (!state.notes.has(id)) {
    throw new Error('Note not found');
  }

  const needle = String(find ?? '');

  if (!needle) {
    throw new Error('find is empty. Pass the exact text to replace, copied from read_note.');
  }

  await getNoteDoc(id).ready;

  const ytext = getMarkdownText(id);
  const body = ytext.toString();
  const replacement = String(replace ?? '');

  const positions = [];
  for (let at = body.indexOf(needle); at >= 0; at = body.indexOf(needle, at + needle.length)) {
    positions.push(at);
  }

  if (!positions.length) {
    const loose = body.replace(/\s+/g, ' ').includes(needle.replace(/\s+/g, ' ').trim());

    return {
      ok: false,
      error: loose
        ? 'Text not found exactly — it differs in spaces or line breaks. Read the note again and copy the text as it is.'
        : 'Text not found in this note. Read the note again and copy the exact text to replace.',
      code: 'EAI_REPLACE_NOT_FOUND',
    };
  }

  if (positions.length > 1 && !replaceAll) {
    return {
      ok: false,
      error: `The text occurs ${positions.length} times. Include more surrounding text so it is unique, or set replaceAll.`,
      code: 'EAI_REPLACE_AMBIGUOUS',
    };
  }

  ytext.doc.transact(() => {
    // Back to front, so earlier positions stay valid.
    for (const at of [...positions].reverse()) {
      ytext.delete(at, needle.length);
      if (replacement) ytext.insert(at, replacement);
    }
  }, 'ai-replace');

  await notifyNoteChanged(id, 'ai-replace-in-note');

  return {
    ok: true,
    noteId: id,
    replaced: positions.length,
  };
}

export async function replaceCurrentSelectionAction({ text } = {}) {
  const view = getView();

  if (!view || !state.currentNoteId) {
    throw new Error('No editor selection available');
  }

  const sel = view.state.selection.main;

  if (!sel || sel.empty) {
    throw new Error('No text selected');
  }

  const insert = String(text || '');

  view.dispatch({
    changes: {
      from: sel.from,
      to: sel.to,
      insert,
    },
    selection: {
      anchor: sel.from + insert.length,
    },
    scrollIntoView: true,
  });

  view.focus();

  await notifyNoteChanged(state.currentNoteId, 'ai-replace-selection');

  return {
    ok: true,
    noteId: state.currentNoteId,
    insertedChars: insert.length,
  };
}

export async function deleteNoteAction({ noteId } = {}) {
  const id = String(noteId || '');
  const note = state.notes.get(id);

  if (!note) {
    throw new Error('Note not found');
  }

  await moveNoteToTrash(id, {
    source: 'ai',
  });

  return {
    ok: true,
    trashedNoteId: id,
    title: note.title || 'Untitled',
  };
}

function startOfLocalDayDate(base = new Date()) {
  const d = base instanceof Date ? new Date(base) : new Date(base);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDaysDate(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function startOfLocalWeekDate(base = new Date()) {
  const d = startOfLocalDayDate(base);

  // Monday as week start.
  const mondayOffset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - mondayOffset);

  return d;
}

function parseDateRangeInput(value, {
  end = false,
} = {}) {
  if (!value) return null;

  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) ? t : null;
  }

  const raw = String(value || '').trim();
  if (!raw) return null;

  // Date-only strings are interpreted as local day boundaries.
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const d = new Date(raw + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return null;
    return d.getTime();
  }

  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;

  return d.getTime();
}

function resolveCalendarRange({
  range = '',
  start = '',
  end = '',
} = {}) {
  const explicitStart = parseDateRangeInput(start);
  const explicitEnd = parseDateRangeInput(end);

  if (explicitStart != null || explicitEnd != null) {
    return {
      startMs: explicitStart,
      endMs: explicitEnd,
      label: start || end ? 'custom' : '',
    };
  }

  const now = new Date();
  const key = String(range || '').trim().toLowerCase();

  if (key === 'today') {
    const s = startOfLocalDayDate(now);
    const e = addDaysDate(s, 1);

    return {
      startMs: s.getTime(),
      endMs: e.getTime(),
      label: 'today',
    };
  }

  if (key === 'tomorrow') {
    const s = addDaysDate(startOfLocalDayDate(now), 1);
    const e = addDaysDate(s, 1);

    return {
      startMs: s.getTime(),
      endMs: e.getTime(),
      label: 'tomorrow',
    };
  }

  if (key === 'this_week') {
    const s = startOfLocalWeekDate(now);
    const e = addDaysDate(s, 7);

    return {
      startMs: s.getTime(),
      endMs: e.getTime(),
      label: 'this_week',
    };
  }

  if (key === 'next_week') {
    const s = addDaysDate(startOfLocalWeekDate(now), 7);
    const e = addDaysDate(s, 7);

    return {
      startMs: s.getTime(),
      endMs: e.getTime(),
      label: 'next_week',
    };
  }

  if (key === 'upcoming') {
    const s = startOfLocalDayDate(now);
    const e = addDaysDate(s, 30);

    return {
      startMs: s.getTime(),
      endMs: e.getTime(),
      label: 'upcoming',
    };
  }

  return {
    startMs: null,
    endMs: null,
    label: '',
  };
}

function eventStartMs(ev) {
  if (!ev?.start) return null;

  if (typeof ev.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ev.start)) {
    const d = new Date(ev.start + 'T00:00:00');
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }

  const d = new Date(ev.start);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

function eventEndMs(ev) {
  const start = eventStartMs(ev);
  if (start == null) return null;

  if (ev.end) {
    if (typeof ev.end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ev.end)) {
      const d = new Date(ev.end + 'T00:00:00');

      if (!Number.isNaN(d.getTime())) {
        // YANTA stored/markdown all-day end is inclusive.
        // Dynamic source events are already exclusive.
        return d.getTime() + (ev.allDay && ev.source !== 'source' ? 86400000 : 0);
      }
    }

    const d = new Date(ev.end);

    if (!Number.isNaN(d.getTime())) {
      return d.getTime() + (ev.allDay && ev.source !== 'source' ? 86400000 : 0);
    }
  }

  if (ev.allDay) return start + 86400000;

  return start + 1;
}

function eventIntersectsRangeForAi(ev, startMs, endMs) {
  if (startMs == null && endMs == null) return true;

  const s = eventStartMs(ev);
  const e = eventEndMs(ev);

  if (s == null || e == null) return false;

  if (startMs != null && e <= startMs) return false;
  if (endMs != null && s >= endMs) return false;

  return true;
}

/**
 * One event as a model should read it.
 *
 * Two normalisations happen here, both so that what the model reads
 * matches what the calendar shows:
 *
 * - Times leave storage (UTC) as local wall clock with offset. The wall
 *   clock is the meaning of an appointment; see ai-time.js.
 * - All-day bounds become plain local dates with an inclusive last day.
 *   Internally the end is inclusive for stored and Markdown events but
 *   exclusive for subscribed ones, so both go through eventEndMs first —
 *   one convention out, or the model is a day off half the time.
 */
/*
  Which calendar an entry is in, and — in a shared one — who wrote it.
  Titles there are written from their author's point of view ("Kinder
  bei mir" by the other parent); the model gets the facts and a hint in
  the tool description, not a rule.
*/
function calendarContextForAi(ev) {
  const cat = state.calendarCategories.get(ev?.categoryId);
  const out = {};

  if (cat?.name) out.calendar = String(cat.name);

  /*
    Cycle calendar: a forecast (period, fertile days, ovulation) or a
    logged day. Marked so a summary can leave them out unless they change
    something today — they are not appointments.
  */
  if (ev?.cycleForecast) {
    out.cycle = { forecast: ev.cycleForecast.kind, likely: ev.cycleForecast.likely ?? null, confirmed: !!ev.cycleForecast.confirmed };
  } else if (cat?.cycle && !ev?.recurrence?.rrule && (ev?.cycle?.kind || ev?.allDay)) {
    out.cycle = { logged: ev?.cycle?.kind || 'entry' };
  }

  // One event entered into several calendars is listed once.
  try {
    const group = groupForEvent(ev?.recurrenceMasterId || ev?.id);
    const others = (group?.ids || [])
      .filter((id) => id !== (ev?.recurrenceMasterId || ev?.id))
      .map((id) => state.calendarCategories.get(state.calendarEvents.get(id)?.categoryId)?.name)
      .filter(Boolean);
    if (others.length) out.alsoInCalendars = [...new Set(others.map(String))];
  } catch {}

  if (!eventSpaceId(ev)) return out;

  out.sharedCalendar = true;
  const author = eventAuthor(ev);
  if (author?.isMe === true) out.addedBy = 'user';
  else if (author?.isMe === false) out.addedBy = author.name || 'someone else';
  // In a calendar someone shared with the user, an entry nobody signed
  // (the roster not loaded yet, in a background run) is still not theirs.
  else if (!author && (ev?.spaceId || cat?.spaceId)) out.addedBy = 'someone else';

  return out;
}

function compactCalendarEventForAi(ev, {
  source = 'stored',
} = {}) {
  const allDay = !!ev.allDay;
  const endMs = allDay ? eventEndMs(ev) : null;

  return {
    id: ev.id,
    title: ev.title || 'Untitled event',
    start: allDay ? toLocalDate(eventStartMs(ev)) : toLocalIso(ev.start),
    end: allDay
      ? (endMs != null ? toLocalDate(endMs - 1) : null)
      : (ev.end ? toLocalIso(ev.end) : null),
    allDay,

    categoryId: ev.categoryId || null,
    ...calendarContextForAi(ev),
    ...participationForAi(ev),
    icon: ev.icon || null,
    color: ev.color || null,

    location: ev.location || '',
    description: ev.description || '',
    noteId: ev.noteId || null,
    relatedNoteIds: ev.relatedNoteIds || [],
    tags: ev.tags || [],

    status: ev.status || 'confirmed',
    recurrence: ev.recurrence || null,
    reminders: ev.reminders || [],

    readonly: ev.readonly === true,
    generated: ev.generated === true,
    markdownDerived: ev.markdownDerived === true,

    source,
  };
}

async function collectMarkdownDerivedCalendarEventsForAi() {
  try {
    const calendar = await import('../calendar.js');

    const fullCalendarEvents = calendar.derivedEventsFromTasksAndNotes?.() || [];

    return fullCalendarEvents
      .map((fcEv) => fcEv?.extendedProps?.raw)
      .filter(Boolean)
      .map((ev) => ({
        ...ev,
        generated: true,
        markdownDerived: true,
      }));
  } catch {
    return [];
  }
}

export async function searchEventsAction({
  query = '',
  limit = 20,
  range = '',
  start = '',
  end = '',
  includeStored = true,
  includeMarkdownDerived = true,
  includeCancelled = false,
} = {}) {
  const {
    hydrateCalendarStateFromVault,
    expandedCalendarRawEventsForRange,
  } = await import('../calendar.js');

  hydrateCalendarStateFromVault({ silent: true });

  const q = String(query || '').trim().toLowerCase();
  const max = Math.max(1, Math.min(120, Number(limit || 20)));

  const resolvedRange = resolveCalendarRange({
    range,
    start,
    end,
  });

  const rangeStartForExpansion = resolvedRange.startMs != null
    ? new Date(resolvedRange.startMs)
    : addDaysDate(startOfLocalDayDate(new Date()), -365);

  const rangeEndForExpansion = resolvedRange.endMs != null
    ? new Date(resolvedRange.endMs)
    : addDaysDate(startOfLocalDayDate(new Date()), 365);

  const all = expandedCalendarRawEventsForRange(
    rangeStartForExpansion,
    rangeEndForExpansion,
    {
      includeStored,
      includeMarkdownDerived,
      includeSources: true,
    }
  ).map((ev) => ({
    ...ev,
    source: ev.markdownDerived ? 'markdown' : ev.source?.type ? 'source' : 'stored',
  }));

  const filtered = all
    .filter((ev) => {
      if (!includeCancelled && ev.status === 'cancelled') return false;

      if (!eventIntersectsRangeForAi(
        ev,
        resolvedRange.startMs,
        resolvedRange.endMs
      )) {
        return false;
      }

      if (!q) return true;

      return [
        ev.title || '',
        ev.description || '',
        ev.location || '',
        ev.tags?.join(' ') || '',
        ev.organizer?.name || '',
        ...(participationForAi(ev).attendees || []).map(p => p.name),
        ev.noteId || '',
      ].join(' ').toLowerCase().includes(q);
    })
    .sort((a, b) => {
      const as = eventStartMs(a) ?? 0;
      const bs = eventStartMs(b) ?? 0;
      return as - bs || String(a.title || '').localeCompare(String(b.title || ''));
    })
    .slice(0, max)
    .map((ev) => compactCalendarEventForAi(ev, {
      source: ev.source || 'stored',
    }));

  return {
    // Local, like the events themselves: a range echoed back in UTC is
    // the fastest way to talk a model out of a correct answer.
    timeZone: localTimeZone(),
    range: {
      requested: range || null,
      start: resolvedRange.startMs != null ? toLocalIso(resolvedRange.startMs) : null,
      end: resolvedRange.endMs != null ? toLocalIso(resolvedRange.endMs) : null,
    },
    query: q || null,
    count: filtered.length,
    events: filtered,
  };
}

export async function createEventAction(args = {}) {
  const {
    openNewCalendarEvent,
    hydrateCalendarStateFromVault,
    putCalendarEvent,
  } = await import('../calendar.js');

  hydrateCalendarStateFromVault({ silent: true });

  // A model may pick any Lucide name; check it against the full set.

  await ensureLucideIcons();

  const appearance = normalizeAppearancePatch({
    ...(args.icon !== undefined ? { icon: args.icon } : {}),
    ...(args.color !== undefined ? { color: args.color } : {}),
  });

  const draft = {
    title: args.title || 'Untitled event',
    start: args.start,
    end: args.end || null,
    allDay: !!args.allDay,
    location: args.location || '',
    description: args.description || '',
    noteId: args.noteId || null,
    categoryId: args.categoryId || undefined,
    icon: appearance.icon || undefined,
    color: appearance.color || undefined,
    recurrence: args.recurrence || null,
    recurrenceExceptions: Array.isArray(args.recurrenceExceptions)
      ? args.recurrenceExceptions
      : [],
    recurrenceOverrides: args.recurrenceOverrides || {},
  };

  if (Array.isArray(args.attendeeNames) && args.attendeeNames.length) {
    openNewCalendarEvent({ ...draft, suggestedAttendees: args.attendeeNames });
    return { draft: true, saved: false, needsUserReview: true };
  }
  const name = await store.settings.get('userName', '').catch(() => '');
  const ev = putCalendarEvent({ ...draft, organizer: defaultOrganizer(name) });

  if (!ev) {
    throw new Error('Could not create event');
  }

  return compactCalendarEventForAi(ev);
}

export async function updateEventAction(args = {}) {
  const {
    hydrateCalendarStateFromVault,
    putCalendarEvent,
  } = await import('../calendar.js');

  hydrateCalendarStateFromVault({ silent: true });

  const id = String(args.eventId || args.id || '');
  const existing = state.calendarEvents.get(id);

  if (!existing) {
    throw new Error('Calendar event not found');
  }

  const ev = putCalendarEvent({
    ...existing,
    ...(args.patch || {}),
    organizer: existing.organizer,
    attendees: existing.attendees,
    rsvpKey: existing.rsvpKey,
    id,
  });

  if (!ev) {
    throw new Error('Could not update event');
  }

  return compactCalendarEventForAi(ev);
}

export async function updateEventAppearanceAction(args = {}) {
  const {
    hydrateCalendarStateFromVault,
    putCalendarEvent,
  } = await import('../calendar.js');

  hydrateCalendarStateFromVault({ silent: true });

  const id = String(args.eventId || args.id || '');
  const existing = state.calendarEvents.get(id);

  if (!existing) {
    throw new Error('Calendar event not found');
  }

  // A model may pick any Lucide name; check it against the full set.

  await ensureLucideIcons();

  const patch = normalizeAppearancePatch(args, {
    allowReset: true,
  });

  if (!hasOwn(patch, 'icon') && !hasOwn(patch, 'color')) {
    throw new Error('No appearance fields provided. Provide icon and/or color.');
  }

  const next = {
    ...existing,
  };

  const changed = applyAppearancePatchToObject(next, patch);

  let linkedNoteUpdated = null;

  // Calendar UI uses linked note appearance first. Therefore, when an event
  // is linked to a note, update the linked note by default as well.
  if (args.updateLinkedNote !== false && next.noteId && state.notes.has(next.noteId)) {
    const note = state.notes.get(next.noteId);
    const noteChanged = applyAppearancePatchToObject(note, patch);

    if (noteChanged) {
      note.updated = now();
      await store.notes.put(note);
      await notifyNoteChanged(note.id, 'ai-update-event-appearance-linked-note');

      linkedNoteUpdated = compactNote(note);
    }
  }

  const ev = putCalendarEvent(next);

  if (!ev) {
    throw new Error('Could not update event appearance');
  }

  return {
    ok: true,
    changed,
    event: compactCalendarEventForAi(ev),
    linkedNoteUpdated,
  };
}

export async function linkEventToNoteAction({ eventId, noteId } = {}) {
  const {
    hydrateCalendarStateFromVault,
    linkCalendarEventToNote,
  } = await import('../calendar.js');

  hydrateCalendarStateFromVault({ silent: true });

  const ok = await linkCalendarEventToNote(eventId, noteId, {
    ask: false,
  });

  return {
    ok,
    eventId,
    noteId,
  };
}

const WMO_WEATHER = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  71: 'Slight snow',
  73: 'Moderate snow',
  75: 'Heavy snow',
  80: 'Slight rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with slight hail',
  99: 'Thunderstorm with heavy hail',
};

function weatherCodeText(code) {
  return WMO_WEATHER[Number(code)] || `Weather code ${code}`;
}

async function geocodeOpenMeteoLocation(query) {
  const q = String(query || '').trim();

  if (!q) return null;

  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', q);
  url.searchParams.set('count', '1');
  url.searchParams.set('language', 'de');
  url.searchParams.set('format', 'json');

  const res = await fetch(url.href);

  if (!res.ok) {
    throw new Error(`Open-Meteo geocoding failed: HTTP ${res.status}`);
  }

  const json = await res.json();
  const hit = json?.results?.[0];

  if (!hit) {
    throw new Error(`Location not found: ${q}`);
  }

  return {
    latitude: Number(hit.latitude),
    longitude: Number(hit.longitude),
    label: [
      hit.name,
      hit.admin1,
      hit.country,
    ].filter(Boolean).join(', '),
    timezone: hit.timezone || '',
    source: 'open-meteo-geocoding',
  };
}

function numberOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export async function getWeatherAction({
  location = '',
  latitude = null,
  longitude = null,
  days = 3,
  language = 'de',
} = {}) {
  let resolved = null;

  const loc = String(location || '').trim();
  const lat = numberOrNull(latitude);
  const lon = numberOrNull(longitude);

  // City/place names have priority over coordinates.
  //
  // This is critical because LLMs sometimes fill optional numeric parameters
  // with 0. Previously, latitude=0 and longitude=0 overrode location="Rostock",
  // resulting in weather for Null Island instead of Rostock.
  if (loc) {
    resolved = await geocodeOpenMeteoLocation(loc);
  } else if (lat != null || lon != null) {
    if (lat == null || lon == null) {
      throw new Error(
        'Invalid weather coordinates: both latitude and longitude are required. Pass a city/place name instead.'
      );
    }

    if (lat === 0 && lon === 0) {
      throw new Error(
        'Invalid weather coordinates: 0,0 looks like an accidental default value. Pass a city/place name instead.'
      );
    }

    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      throw new Error(
        `Invalid weather coordinates: latitude=${lat}, longitude=${lon}.`
      );
    }

    resolved = {
      latitude: lat,
      longitude: lon,
      label: 'provided coordinates',
      source: 'tool-arguments',
      timezone: '',
    };
  } else {
    const stored = getApproxUserLocation();

    if (!stored) {
      throw new Error(
        'No approximate user location is stored. Ask the user for a city or ask them to enable approximate location in AI settings.'
      );
    }

    resolved = {
      latitude: Number(stored.latitude),
      longitude: Number(stored.longitude),
      label: stored.label || 'approximate user location',
      source: stored.source || 'stored-approx-location',
      timezone: stored.timezone || '',
      roundedToDecimals: stored.roundedToDecimals ?? null,
      updatedAt: stored.updatedAt || null,
    };
  }

  if (!Number.isFinite(resolved.latitude) || !Number.isFinite(resolved.longitude)) {
    throw new Error('Invalid weather coordinates.');
  }

  if (resolved.latitude === 0 && resolved.longitude === 0) {
    throw new Error(
      'Invalid weather coordinates: 0,0 looks like an accidental default value.'
    );
  }

  const forecastDays = Math.max(1, Math.min(7, Number(days || 3)));

  const url = new URL('https://api.open-meteo.com/v1/forecast');

  url.searchParams.set('latitude', String(resolved.latitude));
  url.searchParams.set('longitude', String(resolved.longitude));
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('forecast_days', String(forecastDays));

  url.searchParams.set(
    'current',
    [
      'temperature_2m',
      'relative_humidity_2m',
      'apparent_temperature',
      'precipitation',
      'weather_code',
      'wind_speed_10m',
    ].join(',')
  );

  url.searchParams.set(
    'daily',
    [
      'weather_code',
      'temperature_2m_max',
      'temperature_2m_min',
      'precipitation_probability_max',
      'precipitation_sum',
    ].join(',')
  );

  const res = await fetch(url.href);

  if (!res.ok) {
    throw new Error(`Open-Meteo forecast failed: HTTP ${res.status}`);
  }

  const json = await res.json();

  const daily = [];
  const d = json.daily || {};

  for (let i = 0; i < (d.time || []).length; i++) {
    daily.push({
      date: d.time[i],
      weatherCode: d.weather_code?.[i] ?? null,
      weather: weatherCodeText(d.weather_code?.[i]),
      temperatureMaxC: d.temperature_2m_max?.[i] ?? null,
      temperatureMinC: d.temperature_2m_min?.[i] ?? null,
      precipitationProbabilityMaxPct: d.precipitation_probability_max?.[i] ?? null,
      precipitationSumMm: d.precipitation_sum?.[i] ?? null,
    });
  }

  const current = json.current || {};

  return {
    provider: 'Open-Meteo',
    providerUrl: 'https://open-meteo.com/',
    location: {
      label: resolved.label,
      latitude: resolved.latitude,
      longitude: resolved.longitude,
      timezone: json.timezone || resolved.timezone || '',
      source: resolved.source,
      roundedToDecimals: resolved.roundedToDecimals ?? null,
      updatedAt: resolved.updatedAt || null,
    },
    current: {
      time: current.time || null,
      temperatureC: current.temperature_2m ?? null,
      apparentTemperatureC: current.apparent_temperature ?? null,
      humidityPct: current.relative_humidity_2m ?? null,
      precipitationMm: current.precipitation ?? null,
      windSpeedKmh: current.wind_speed_10m ?? null,
      weatherCode: current.weather_code ?? null,
      weather: weatherCodeText(current.weather_code),
    },
    daily,
    note: 'Weather data from Open-Meteo. Coordinates may be approximate.',
  };
}

const DRAWING_MARGIN = 40;

// Build an { elements, files, editable, warnings } scene from exactly one of
// mermaid / svg. Shared by drawing create and update.
async function buildDrawingScene({ mermaid = '', svg = '' } = {}) {
  const hasMermaid = String(mermaid || '').trim().length > 0;
  const hasSvg = String(svg || '').trim().length > 0;

  if (hasMermaid && hasSvg) {
    throw new Error('Provide either mermaid or svg, not both.');
  }

  if (!hasMermaid && !hasSvg) {
    throw new Error('Provide mermaid diagram code or inline svg.');
  }

  if (hasMermaid) {
    const scene = await mermaidToDrawingScene(mermaid);

    return {
      source: 'mermaid',
      elements: scene.elements,
      files: scene.files,
      editable: scene.editable,
      warnings: scene.warnings,
    };
  }

  const scene = svgToDrawingScene(svg);

  return {
    source: 'svg',
    elements: scene.elements,
    files: scene.files,
    editable: false,
    warnings: [],
    svgBytes: scene.svgBytes,
  };
}

function drawingDefaultsForSource(source) {
  if (source === 'mermaid') {
    return { icon: 'workflow', color: '#8b5cf6' };
  }

  return { icon: 'line-squiggle', color: '#38bdf8' };
}

export async function createDrawingNoteAction({
  title = 'Drawing',
  body = '',
  svg = '',
  mermaid = '',
  folderId = null,
  tags = [],
  icon = null,
  color = null,
} = {}) {
  const scene = await buildDrawingScene({ mermaid, svg });

  // Normalize the scene so its top-left sits at a consistent margin.
  const bounds = sceneBounds(scene.elements);

  if (bounds) {
    translateSceneElements(
      scene.elements,
      DRAWING_MARGIN - bounds.minX,
      DRAWING_MARGIN - bounds.minY,
    );
  }

  const contentWidth = bounds?.width || 320;
  const contentHeight = bounds?.height || 240;

  const defaults = drawingDefaultsForSource(scene.source);

  const note = await createNoteAction({
    title,
    body: [
      String(body || '').trim(),
      '',
      '',
    ].join('\n').trim(),
    folderId,
    tags: Array.isArray(tags) ? tags : [],
    icon: icon || defaults.icon,
    color: color || defaults.color,
  });

  const drawingId = `ai_draw_${uid()}`;

  setDrawing(note.id, drawingId, {
    id: drawingId,
    title: title || 'AI Drawing',
    canvas: {
      width: Math.max(420, contentWidth + 2 * DRAWING_MARGIN),
      height: Math.max(260, contentHeight + 2 * DRAWING_MARGIN),
    },
    elements: scene.elements,
    appState: {},
    files: scene.files,
  }, 'ai-create-drawing');

  await appendToNoteAction({
    noteId: note.id,
    text: `draw://${drawingId}`,
  });

  await notifyNoteChanged(note.id, 'ai-create-drawing-note');

  return {
    ok: true,
    note,
    drawingId,
    source: scene.source,
    editable: scene.editable,
    elementCount: scene.elements.length,
    svgBytes: scene.svgBytes,
    warnings: scene.warnings,
  };
}

// Accept an Excalidraw-style scene object (or JSON string) and extract the
// element/file/appState arrays used by a YANTA drawing.
function parseExcalidrawSceneInput(input) {
  let json = input;

  if (typeof json === 'string') {
    try {
      json = JSON.parse(json);
    } catch {
      throw new Error('excalidrawJson is not valid JSON.');
    }
  }

  if (!json || typeof json !== 'object') {
    throw new Error('excalidrawJson must be an object.');
  }

  const elements = Array.isArray(json.elements) ? json.elements : null;

  if (!elements) {
    throw new Error('excalidrawJson must contain an "elements" array.');
  }

  return {
    elements,
    files: (json.files && typeof json.files === 'object') ? json.files : {},
    appState: (json.appState && typeof json.appState === 'object') ? json.appState : null,
  };
}

export async function updateDrawingAction({
  noteId,
  drawingId,
  mermaid = '',
  svg = '',
  excalidrawJson = null,
  mode = 'append',
} = {}) {
  if (!noteId || !drawingId) {
    throw new Error('noteId and drawingId are required.');
  }

  const existing = getDrawing(noteId, drawingId);

  if (!existing) {
    throw new Error('Drawing not found.');
  }

  const wantsReplace = mode === 'replace';
  const existingElements = wantsReplace ? [] : (existing.elements || []);
  const existingFiles = wantsReplace ? {} : { ...(existing.files || {}) };

  let nextElements;
  let nextFiles;
  let result = { source: excalidrawJson ? 'excalidraw' : null, warnings: [] };

  if (excalidrawJson) {
    // Full-scene edit: the model rewrote the Excalidraw JSON directly.
    const parsed = parseExcalidrawSceneInput(excalidrawJson);
    nextElements = [...existingElements, ...parsed.elements];
    nextFiles = { ...existingFiles, ...parsed.files };
  } else {
    // Convenience edit: render mermaid/svg and merge it in.
    const scene = await buildDrawingScene({ mermaid, svg });
    result = { source: scene.source, editable: scene.editable, warnings: scene.warnings };

    if (existingElements.length) {
      // Place the new fragment below existing content with a gap so it does
      // not overlap.
      const currentBounds = sceneBounds(existingElements);
      const sceneBox = sceneBounds(scene.elements);

      if (currentBounds && sceneBox) {
        translateSceneElements(
          scene.elements,
          currentBounds.minX - sceneBox.minX,
          currentBounds.maxY + DRAWING_MARGIN - sceneBox.minY,
        );
      }
    }

    nextElements = [...existingElements, ...scene.elements];
    nextFiles = { ...existingFiles, ...scene.files };
  }

  const bounds = sceneBounds(nextElements);
  const canvas = bounds
    ? {
        width: Math.max(420, bounds.maxX + DRAWING_MARGIN),
        height: Math.max(260, bounds.maxY + DRAWING_MARGIN),
      }
    : (existing.canvas || null);

  setDrawing(noteId, drawingId, {
    ...existing,
    id: drawingId,
    elements: nextElements,
    files: nextFiles,
    canvas,
  }, 'ai-update-drawing');

  await notifyNoteChanged(noteId, 'ai-update-drawing');

  window.dispatchEvent(new CustomEvent('yanta-drawing-updated', {
    detail: {
      noteId,
      drawingId,
      reason: 'ai-update-drawing',
      source: 'ai',
    },
  }));

  return {
    ok: true,
    noteId,
    drawingId,
    mode: wantsReplace ? 'replace' : 'append',
    source: result.source,
    editable: result.editable ?? null,
    elementCount: nextElements.length,
    warnings: result.warnings || [],
  };
}

export async function webSearchAction({
  query = '',
  limit = 6,
  country = '',
  freshness = '',
} = {}) {
  const q = String(query || '').trim();

  if (!q) {
    throw new Error('Search query is required.');
  }

  const args = {
    query: q,
    limit: Math.max(1, Math.min(10, Number(limit || 6))),
    country: String(country || '').trim(),
    freshness: String(freshness || '').trim(),
  };

  const cacheKey = cachedJsonKey('web-search', args);
  const cached = getFreshCache(WEB_SEARCH_CACHE, cacheKey, 10 * 60 * 1000);

  if (cached) {
    return {
      ...cached,
      cached: true,
    };
  }

  const url = new URL(cloudApiUrl('/api/search/brave'));
  url.searchParams.set('q', args.query);
  url.searchParams.set('limit', String(args.limit));

  if (args.country) url.searchParams.set('country', args.country.slice(0, 8));
  if (args.freshness) url.searchParams.set('freshness', args.freshness.slice(0, 20));

  const res = await fetch(url.href, {
    credentials: 'include',
    headers: {
      Accept: 'application/json',
    },
  });

  let json = null;

  try {
    json = await res.json();
  } catch {}

  if (!res.ok) {
    throw new Error(
      json?.message ||
      json?.error?.message ||
      json?.error ||
      `Brave Search failed: HTTP ${res.status}`
    );
  }

  return setFreshCache(WEB_SEARCH_CACHE, cacheKey, json);
}

export async function webReadAction({
  url = '',
  maxChars = 12000,
} = {}) {
  const cleanUrl = String(url || '').trim();

  if (!cleanUrl) {
    throw new Error('URL is required.');
  }

  const args = {
    url: cleanUrl,
    maxChars: Math.max(1000, Math.min(30000, Number(maxChars || 12000))),
  };

  const cacheKey = cachedJsonKey('web-read', args);
  const cached = getFreshCache(WEB_READ_CACHE, cacheKey, 10 * 60 * 1000);

  if (cached) {
    return {
      ...cached,
      cached: true,
    };
  }

  const api = new URL(cloudApiUrl('/api/search/read'));
  api.searchParams.set('url', cleanUrl);
  api.searchParams.set('maxChars', String(args.maxChars));

  const res = await fetch(api.href, {
    credentials: 'include',
    headers: {
      Accept: 'application/json',
    },
  });

  let json = null;

  try {
    json = await res.json();
  } catch {}

  if (!res.ok) {
    throw new Error(
      json?.message ||
      json?.error?.message ||
      json?.error ||
      `Web page read failed: HTTP ${res.status}`
    );
  }

  return setFreshCache(WEB_READ_CACHE, cacheKey, json);
}
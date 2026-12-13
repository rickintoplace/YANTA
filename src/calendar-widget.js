// ============================================================
// YANTA Calendar — dashboard widget
//
// Compact calendar on the dashboard root, togglable between
// Month / Week / Day / List. Rendering is custom-built (no
// FullCalendar instance) so the widget stays light; clicking
// anything opens the real calendar.
// ============================================================

import {
  el,
  lucide,
  store,
  state,
  escapeHtml,
} from './core.js';

import {
  registerDashboardWidget,
  setDashboardWidgetEmpty,
} from './dashboard-widgets.js';
import { categoryIsShared } from './spaces/calendar-registry.js';
import { eventAuthorIfOther } from './spaces/event-author.js';
import { personHue, personInitials } from './spaces/people-avatars.js';
import { getLocale, t } from './i18n/index.js';

import {
  dateLikeToDate,
  isUnexpandedRecurrenceMaster,
} from './calendar-recurrence.js';

const WIDGET_SETTING = 'calendar.dashboardWidget.v1';
const VIEWS = ['month', 'week', 'day', 'list'];

// Views the user can page through (List is always "now forward").
const PAGED_VIEWS = new Set(['month', 'week', 'day']);

// Anchor date the paged views render around. Lives in module scope so it
// survives widget re-renders within a session; resets to today on reload.
let navRef = null;

function navAnchor() {
  if (!navRef) navRef = startOfDay(new Date());
  return navRef;
}

async function getWidgetConfig() {
  const raw = await store.settings.get(WIDGET_SETTING, {});

  return {
    view: VIEWS.includes(raw?.view) ? raw.view : 'list',
  };
}

async function saveWidgetConfig(patch = {}) {
  const current = await getWidgetConfig();

  await store.settings.set(WIDGET_SETTING, {
    ...current,
    ...patch,
  });
}

// ---------------- date helpers -----------------------------------

function startOfDay(d) {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

function addDays(d, days) {
  const out = new Date(d);
  out.setDate(out.getDate() + days);
  return out;
}

/** Month arithmetic that clamps overflow (Jan 31 → Feb 28), like calendars do. */
function addMonths(d, months) {
  const out = new Date(d);
  const targetMonth = out.getMonth() + months;
  out.setDate(1);
  out.setMonth(targetMonth);
  out.setDate(Math.min(d.getDate(), daysInMonth(out)));
  return out;
}

function daysInMonth(d) {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

/** Monday-based week start (matches the app's FullCalendar config). */
function startOfWeek(d) {
  const out = startOfDay(d);
  const day = (out.getDay() + 6) % 7;
  out.setDate(out.getDate() - day);
  return out;
}

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
}

function eventStartDate(ev) {
  return dateLikeToDate(ev.start, { allDay: !!ev.allDay });
}

function timeLabel(ev) {
  if (ev.allDay) return t('calendarWidget.allDay');

  const d = eventStartDate(ev);
  if (!d) return '';

  return d.toLocaleTimeString(getLocale(), {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * For a run that began before the shown day: when it ends, seen from that
 * day — "until 14:00" when it ends that day, "until Fri 16 Oct" after.
 */
function continuingLabel(ev, refDay) {
  const lastDay = ev.allDay
    ? addDays(ev._span.endExclusive, -1)
    : (ev._end ? startOfDay(new Date(ev._end.getTime() - 1)) : refDay);

  if (!ev.allDay && ev._end && sameDay(lastDay, refDay)) {
    return t('calendarWidget.until', {
      when: ev._end.toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' }),
    });
  }

  if (sameDay(lastDay, refDay)) return t('calendarWidget.lastDay');

  return t('calendarWidget.until', {
    when: lastDay.toLocaleDateString(getLocale(), { weekday: 'short', day: 'numeric', month: 'short' }),
  });
}

function eventColor(ev) {
  if (ev.color) return ev.color;

  const cat = ev.categoryId
    ? state.calendarCategories?.get?.(ev.categoryId)
    : null;

  return cat?.color || 'var(--accent)';
}

// ---------------- data -------------------------------------------

/*
  Everything that is on during the range, not only what starts inside it:
  a three-day trip that began yesterday is still today's event. Events
  that began before the range carry `_continuing` (the rows then say
  "until …" instead of a start time) and lead the list — they are on now.
*/
const RUN_LOOKBACK_DAYS = 14;

// The home screen is what others glance at: nothing from a cycle
// calendar here, neither what is logged nor what is forecast.
const HOME_SCREEN = { includeCycle: false, includeCycleEntries: false };

async function eventsForRange(rangeStart, rangeEnd) {
  const { expandedCalendarRawEventsForRange } = await import('./calendar.js');

  // Recurring series expand only occurrences starting in the asked range:
  // look back a little so a running occurrence is found too.
  const events = expandedCalendarRawEventsForRange(addDays(rangeStart, -RUN_LOOKBACK_DAYS), rangeEnd, HOME_SCREEN)
    .map((ev) => ({
      ...ev,
      _start: eventStartDate(ev),
    }))
    // Unexpanded recurring masters outside the range would duplicate
    // their own occurrences.
    .filter((ev) => ev._start && !isUnexpandedRecurrenceMaster(ev))
    .map((ev) => ({ ...ev, _span: eventDaySpan(ev), _end: eventEndDate(ev) }))
    .filter((ev) => {
      if (ev._start >= rangeStart) return ev._start < rangeEnd;
      // Began before: still on at the start of the range?
      return ev.allDay
        ? ev._span.endExclusive > rangeStart
        : !!ev._end && ev._end > rangeStart;
    })
    .map((ev) => ({ ...ev, _continuing: ev._start < rangeStart }));

  return events.sort((a, b) => {
    if (a._continuing !== b._continuing) return a._continuing ? -1 : 1;
    // Chronological first — the nearest event must lead, whether it is
    // all-day or timed. All-day only wins as a same-day tiebreak so it
    // sits atop that day's timed events.
    const diff = a._start - b._start;
    if (diff) return diff;
    if (!!a.allDay !== !!b.allDay) return a.allDay ? -1 : 1;
    return 0;
  });
}

/** When a timed event ends (null without an end); all-day ends use `_span`. */
function eventEndDate(ev) {
  if (!ev.end || ev.allDay) return null;
  const end = dateLikeToDate(ev.end);
  return end && end > ev._start ? end : null;
}

const DAY_MS = 86400000;

/** Whole calendar days between two dates (DST-safe via local midnight). */
function dayDiff(a, b) {
  return Math.round((startOfDay(b) - startOfDay(a)) / DAY_MS);
}

/**
 * The day range an event occupies as `[startDay, endExclusive)` at local
 * midnight. All-day ends are stored inclusive, so we add a day; timed ends
 * are real instants, so an event finishing exactly at midnight does not
 * bleed into the following day.
 */
function eventDaySpan(ev) {
  const startDay = startOfDay(ev._start);

  let endExclusive;
  if (ev.allDay) {
    const endInclusive = ev.end ? dateLikeToDate(ev.end, { allDay: true }) : null;
    endExclusive = addDays(endInclusive ? startOfDay(endInclusive) : startDay, 1);
  } else {
    const endDate = ev.end ? dateLikeToDate(ev.end) : null;
    endExclusive = endDate && endDate > ev._start
      ? addDays(startOfDay(new Date(endDate.getTime() - 1)), 1)
      : addDays(startDay, 1);
  }

  if (endExclusive <= startDay) endExclusive = addDays(startDay, 1);
  return { startDay, endExclusive };
}

function isMultiDayEvent(ev) {
  return dayDiff(ev._span.startDay, ev._span.endExclusive) > 1;
}

/**
 * Grid views need every event that *touches* the visible range, not only
 * those starting inside it — a run beginning before the window must still
 * paint its tail across the first days on screen. Each event is tagged with
 * its `_span` so the callers can lay out continuous bars.
 */
async function gridEventsForRange(rangeStart, rangeEnd) {
  const { expandedCalendarRawEventsForRange } = await import('./calendar.js');

  return expandedCalendarRawEventsForRange(addDays(rangeStart, -RUN_LOOKBACK_DAYS), rangeEnd, HOME_SCREEN)
    .map((ev) => ({ ...ev, _start: eventStartDate(ev) }))
    // Unexpanded recurring masters would duplicate their own occurrences.
    .filter((ev) => ev._start && !isUnexpandedRecurrenceMaster(ev))
    .map((ev) => ({ ...ev, _span: eventDaySpan(ev) }))
    .filter((ev) => ev._span.startDay < rangeEnd && ev._span.endExclusive > rangeStart)
    .sort((a, b) => {
      const diff = a._span.startDay - b._span.startDay;
      if (diff) return diff;
      // Longer runs claim their lane first so shorter events tuck around them.
      const lenA = a._span.endExclusive - a._span.startDay;
      const lenB = b._span.endExclusive - b._span.startDay;
      if (lenA !== lenB) return lenB - lenA;
      if (!!a.allDay !== !!b.allDay) return a.allDay ? -1 : 1;
      return a._start - b._start;
    });
}

/**
 * Pack the multi-day events crossing one week into non-overlapping lanes,
 * clipping each to the week's 7 columns. Events that don't fit within
 * `maxLanes` are counted per column so the caller can show a "+N" hint.
 */
function layoutWeekBars(events, weekStart, maxLanes) {
  const weekEnd = addDays(weekStart, 7);

  const segments = [];
  for (const ev of events) {
    const { startDay, endExclusive } = ev._span;
    if (startDay >= weekEnd || endExclusive <= weekStart) continue;

    segments.push({
      ev,
      startCol: Math.max(0, dayDiff(weekStart, startDay)),
      endCol: Math.min(6, dayDiff(weekStart, endExclusive) - 1),
      continuesLeft: startDay < weekStart,
      continuesRight: endExclusive > weekEnd,
      lane: -1,
    });
  }

  // Earlier, then longer, so the eye follows uninterrupted horizontal runs.
  segments.sort((a, b) =>
    a.startCol - b.startCol || (b.endCol - b.startCol) - (a.endCol - a.startCol));

  const lanes = [];
  const overflow = new Array(7).fill(0);
  const placed = [];

  for (const seg of segments) {
    let lane = lanes.findIndex(
      (occupied) => occupied.every((s) => seg.endCol < s.startCol || seg.startCol > s.endCol));

    if (lane === -1 && lanes.length < maxLanes) {
      lane = lanes.length;
      lanes.push([]);
    }

    if (lane === -1) {
      for (let c = seg.startCol; c <= seg.endCol; c++) overflow[c]++;
      continue;
    }

    lanes[lane].push(seg);
    seg.lane = lane;
    placed.push(seg);
  }

  return { segments: placed, laneCount: lanes.length, overflow };
}

/** Place a bar across its columns and square off any clipped edge. */
function applyBarSpan(barEl, seg, color) {
  barEl.style.gridColumn = `${seg.startCol + 1} / ${seg.endCol + 2}`;
  barEl.style.setProperty('--bar-color', color);
  if (seg.continuesLeft) barEl.classList.add('cont-left');
  if (seg.continuesRight) barEl.classList.add('cont-right');
}

async function openCalendarApp() {
  const { openCalendar } = await import('./calendar.js');
  openCalendar({ push: true });
}

// ---------------- period navigation ------------------------------

/** Move the anchor one unit forward/back for the active view. */
function stepNav(view, dir) {
  const ref = navAnchor();

  if (view === 'month') navRef = addMonths(ref, dir);
  else if (view === 'week') navRef = addDays(ref, dir * 7);
  else if (view === 'day') navRef = addDays(ref, dir);
}

/** Whether the currently shown period contains today (hides "Today"). */
function viewingToday(view) {
  const ref = navAnchor();
  const today = new Date();

  if (view === 'month') {
    return ref.getFullYear() === today.getFullYear() &&
      ref.getMonth() === today.getMonth();
  }

  if (view === 'week') {
    return sameDay(startOfWeek(ref), startOfWeek(today));
  }

  return sameDay(ref, today);
}

/** Human label for the shown period, e.g. "July 2026" / "14–20 Jul". */
function periodLabel(view) {
  const ref = navAnchor();

  if (view === 'month') {
    return ref.toLocaleDateString(getLocale(), { month: 'long', year: 'numeric' });
  }

  if (view === 'day') {
    return ref.toLocaleDateString(getLocale(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
  }

  // Week: a locale-aware range that collapses shared parts on its own,
  // e.g. "Jul 14 – 20, 2026" (en) or "14.–20. Juli 2026" (de).
  const start = startOfWeek(ref);
  const end = addDays(start, 6);

  const fmt = new Intl.DateTimeFormat([], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  try {
    return fmt.formatRange(start, end);
  } catch {
    return `${fmt.format(start)} – ${fmt.format(end)}`;
  }
}

// ---------------- css --------------------------------------------

function injectCss() {
  if (document.getElementById('yanta-cal-dash-widget-css')) return;

  const style = document.createElement('style');
  style.id = 'yanta-cal-dash-widget-css';
  style.textContent = `
.yanta-cal-dash-views {
  display: inline-flex;
  gap: 2px;

  padding: 2px;

  border: 1px solid var(--border);
  border-radius: 8px;

  background: var(--bg);
}

.yanta-cal-dash-views button {
  min-height: 22px;
  padding: 1px 8px;

  border: 0;
  border-radius: 6px;

  background: transparent;
  color: var(--text-dim);

  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}

.yanta-cal-dash-views button.active {
  color: var(--text);
  background: var(--bg-elev-2, var(--bg-elev));
}

.yanta-cal-dash-body {
  padding: 10px 12px 12px;
}

/* Period navigation (Month / Week / Day) */

.yanta-cal-dash-nav {
  display: flex;
  align-items: center;
  gap: 4px;

  padding: 8px 10px 0;
}

.yanta-cal-dash-nav .icon-btn {
  flex: 0 0 auto;
  width: 26px;
  height: 26px;
  color: var(--text-dim);
}

.yanta-cal-dash-period {
  flex: 1;
  min-width: 0;

  color: var(--text);
  font-size: 12.5px;
  font-weight: 700;
  text-align: center;

  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.yanta-cal-dash-today {
  flex: 0 0 auto;

  margin-left: 2px;
  padding: 3px 10px;

  border: 1px solid var(--border);
  border-radius: 999px;

  background: transparent;
  color: var(--accent, #6ea8fe);

  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}

.yanta-cal-dash-today:hover {
  background: var(--bg-elev-2, var(--bg-elev));
}

@keyframes yanta-cal-dash-slide-next {
  from { opacity: 0; transform: translateX(16px); }
  to   { opacity: 1; transform: translateX(0); }
}

@keyframes yanta-cal-dash-slide-prev {
  from { opacity: 0; transform: translateX(-16px); }
  to   { opacity: 1; transform: translateX(0); }
}

.yanta-cal-dash-body.slide-next { animation: yanta-cal-dash-slide-next 0.18s ease; }
.yanta-cal-dash-body.slide-prev { animation: yanta-cal-dash-slide-prev 0.18s ease; }

@media (prefers-reduced-motion: reduce) {
  .yanta-cal-dash-body.slide-next,
  .yanta-cal-dash-body.slide-prev { animation: none; }
}

.yanta-cal-dash-empty {
  padding: 14px 4px;

  color: var(--text-faint);
  font-size: 12.5px;
  text-align: center;
}

/* List / Day rows */

.yanta-cal-dash-rows {
  display: flex;
  flex-direction: column;

  max-height: 264px;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  scrollbar-width: thin;
}

.yanta-cal-dash-row {
  display: grid;
  grid-template-columns: minmax(64px, max-content) minmax(0, 1fr);
  align-items: center;
  gap: 10px;

  padding: 6px 8px;
  border-radius: 9px;

  cursor: pointer;
}

.yanta-cal-dash-row:hover {
  background: var(--bg-elev-2, var(--bg-elev));
}

.yanta-cal-dash-when {
  display: flex;
  flex-direction: column;

  color: var(--text-dim);
  font-size: 11px;
  font-weight: 650;
  line-height: 1.35;
  white-space: nowrap;
}

.yanta-cal-dash-when strong {
  color: var(--text);
  font-size: 12px;
}

.yanta-cal-dash-what {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.yanta-cal-dash-dot {
  width: 8px;
  height: 8px;
  flex: 0 0 8px;
  border-radius: 999px;
}

.yanta-cal-dash-title {
  color: var(--text);
  font-size: 12.5px;
  font-weight: 600;

  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.yanta-cal-dash-by {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 45%;
  color: var(--text-dim);
  font-size: 11.5px;
}

.yanta-cal-dash-by-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Someone else's entry: their initials, tinted like their avatar. */
.yanta-cal-dash-author {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;

  width: 14px;
  height: 14px;
  margin-right: 3px;

  border-radius: 999px;
  background: hsl(var(--person-hue, 210) 55% 45%);
  color: #fff;

  font-size: 7.5px;
  font-weight: 800;
  line-height: 1;
  vertical-align: middle;
}

.yanta-cal-dash-by .yanta-cal-dash-author {
  margin-right: 0;
}

.yanta-cal-dash-shared {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  color: var(--accent, #6ea8fe);
  opacity: 0.9;
}

/* Week strip */

.yanta-cal-dash-week {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.yanta-cal-dash-week-band {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  column-gap: 6px;
  row-gap: 3px;
}

.yanta-cal-dash-week-bar {
  min-width: 0;
  padding: 2px 7px;

  border-radius: 6px;

  color: #fff;
  background: var(--bar-color, var(--accent));

  font-size: 10.5px;
  font-weight: 650;
  line-height: 1.4;

  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;

  cursor: pointer;
}

.yanta-cal-dash-week-bar.cont-left {
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
}

.yanta-cal-dash-week-bar.cont-right {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}

.yanta-cal-dash-week-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
}

.yanta-cal-dash-weekday {
  display: flex;
  flex-direction: column;
  gap: 4px;

  min-height: 86px;
  padding: 6px;

  border: 1px solid var(--border);
  border-radius: 9px;

  cursor: pointer;
}

.yanta-cal-dash-weekday:hover {
  border-color: color-mix(in srgb, var(--accent) 40%, var(--border));
}

.yanta-cal-dash-weekday.today {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  background: color-mix(in srgb, var(--accent) 6%, transparent);
}

.yanta-cal-dash-weekday-head {
  color: var(--text-faint);
  font-size: 10px;
  font-weight: 750;
  text-transform: uppercase;
}

.yanta-cal-dash-weekday-head strong {
  display: block;
  color: var(--text);
  font-size: 13px;
}

.yanta-cal-dash-chip {
  max-width: 100%;
  padding: 1px 5px;

  border-radius: 5px;

  color: var(--text);
  background: color-mix(in srgb, var(--chip-color, var(--accent)) 16%, transparent);
  border-left: 2px solid var(--chip-color, var(--accent));

  font-size: 10px;
  line-height: 1.5;

  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.yanta-cal-dash-more {
  color: var(--text-faint);
  font-size: 10px;
}

/* Month mini-grid */

.yanta-cal-dash-month {
  --bar-h: 7px;

  display: flex;
  flex-direction: column;
  gap: 2px;
}

.yanta-cal-dash-month-heads,
.yanta-cal-dash-week-row {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  column-gap: 2px;
}

.yanta-cal-dash-week-row {
  row-gap: 2px;
}

.yanta-cal-dash-month-bar {
  grid-row: 2;
  align-self: center;

  height: var(--bar-h);
  min-width: 0;

  border-radius: 3px;
  background: var(--bar-color, var(--accent));

  pointer-events: none;
  z-index: 1;
}

.yanta-cal-dash-month-bar.cont-left {
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
}

.yanta-cal-dash-month-bar.cont-right {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}

.yanta-cal-dash-month-head {
  padding: 2px 0 4px;

  color: var(--text-faint);
  font-size: 10px;
  font-weight: 750;
  text-align: center;
  text-transform: uppercase;
}

.yanta-cal-dash-month-day {
  /* Span every lane row so the cell background frames its whole column;
     bars are placed into the middle rows on top of it. */
  grid-row: 1 / -1;

  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: 2px;

  min-height: 34px;
  padding: 3px 0;

  border-radius: 7px;

  color: var(--text);
  font-size: 11.5px;

  cursor: pointer;
}

.yanta-cal-dash-month-day:hover {
  background: var(--bg-elev-2, var(--bg-elev));
}

.yanta-cal-dash-month-day.dim {
  color: var(--text-faint);
}

.yanta-cal-dash-month-day.today {
  color: var(--accent);
  font-weight: 800;
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}

.yanta-cal-dash-month-dots {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 4px;
}

.yanta-cal-dash-month-dots i {
  width: 4px;
  height: 4px;
  border-radius: 999px;
  background: var(--dot-color, var(--accent));
}

.yanta-cal-dash-month-more {
  margin-left: 1px;
  color: var(--text-faint);
  font-size: 8px;
  font-weight: 700;
  line-height: 1;
}
`;

  document.head.append(style);
}

// ---------------- view renderers ----------------------------------

/*
  Someone else's entry in a shared calendar says whose it is, as in the
  calendar itself: their initials, tinted like their avatar.
*/
function authorOf(ev) {
  const author = eventAuthorIfOther(ev);
  return author?.name ? author : null;
}

function authorBadge(author) {
  const badge = el('span', { class: 'yanta-cal-dash-author', 'aria-hidden': 'true' }, personInitials(author));
  badge.style.setProperty('--person-hue', String(personHue(author)));
  return badge;
}

/** "Weihnachtsfeier · Eingetragen von Anna" for a tooltip. */
function titleWithAuthor(text, author) {
  return author ? `${text} · ${t('calendar.author.addedBy', { name: author.name })}` : text;
}

function eventRow(ev, { showDate = true, refDay = startOfDay(new Date()) } = {}) {
  const row = el('div', { class: 'yanta-cal-dash-row', role: 'button', tabindex: '0' });

  const when = el('div', { class: 'yanta-cal-dash-when' });

  if (showDate) {
    // Weekday + day alone was ambiguous across month boundaries — the
    // month short-name keeps "Sat 18" from meaning two different days.
    // A run that is already on says so instead of its past start day.
    when.append(el('strong', {}, ev._continuing
      ? t('calendarWidget.ongoing')
      : ev._start.toLocaleDateString(getLocale(), { weekday: 'short', day: 'numeric', month: 'short' })
    ));
  }

  when.append(el('span', {}, ev._continuing ? continuingLabel(ev, refDay) : timeLabel(ev)));

  const what = el('div', { class: 'yanta-cal-dash-what' });
  const dot = el('span', { class: 'yanta-cal-dash-dot' });
  dot.style.background = eventColor(ev);

  what.append(dot, el('span', { class: 'yanta-cal-dash-title' }, ev.title || t('calendarWidget.untitledEvent')));

  // Shared calendars stay recognizable in the widget too.
  const cat = ev.categoryId ? state.calendarCategories?.get?.(ev.categoryId) : null;
  const author = authorOf(ev);

  if (author) {
    const by = el('span', {
      class: 'yanta-cal-dash-by',
      title: t('calendar.author.chip', { name: author.name, calendar: cat?.name || '' }),
    });
    by.append(authorBadge(author), el('span', { class: 'yanta-cal-dash-by-name' }, author.name));
    what.append(by);
  } else if (cat?.spaceId || ev.spaceId || categoryIsShared(ev.categoryId)) {
    const shared = el('span', {
      class: 'yanta-cal-dash-shared',
      title: t('calendarWidget.sharedCalendar', { name: cat?.name || '' }),
    });
    shared.innerHTML = lucide('users', 11);
    what.append(shared);
  }

  row.append(when, what);

  const open = openFromGrid;
  row.addEventListener('click', open);
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  });

  return row;
}

async function renderListView(body) {
  const now = new Date();
  const events = (await eventsForRange(now, addDays(startOfDay(now), 31))).slice(0, 8);

  if (!events.length) {
    body.append(el('div', { class: 'yanta-cal-dash-empty' }, t('calendarWidget.noUpcoming')));
    return;
  }

  const rows = el('div', { class: 'yanta-cal-dash-rows' });

  for (const ev of events) {
    rows.append(eventRow(ev, { showDate: true }));
  }

  body.append(rows);
}

async function renderDayView(body, ref = navAnchor()) {
  const day = startOfDay(ref);
  const events = await eventsForRange(day, addDays(day, 1));

  if (!events.length) {
    body.append(el('div', { class: 'yanta-cal-dash-empty' },
      sameDay(day, new Date()) ? t('calendarWidget.nothingToday') : t('calendarWidget.nothing')));
    return;
  }

  const rows = el('div', { class: 'yanta-cal-dash-rows' });

  for (const ev of events) {
    rows.append(eventRow(ev, { showDate: false, refDay: day }));
  }

  body.append(rows);
}

// Multi-day event bar lanes shown before it overflows to a "+N" hint.
const WEEK_BAR_LANES = 4;

async function renderWeekView(body, ref = navAnchor()) {
  const weekStart = startOfWeek(ref);
  const events = await gridEventsForRange(weekStart, addDays(weekStart, 7));
  const today = new Date();

  const wrap = el('div', { class: 'yanta-cal-dash-week' });

  // Multi-day events span horizontally in a band above the day columns; the
  // per-day cards below carry only that day's single-day events.
  const multiDay = events.filter(isMultiDayEvent);
  const band = layoutWeekBars(multiDay, weekStart, WEEK_BAR_LANES);

  if (band.segments.length) {
    const bandEl = el('div', { class: 'yanta-cal-dash-week-band' });
    bandEl.style.gridTemplateRows = `repeat(${band.laneCount}, auto)`;

    for (const seg of band.segments) {
      const author = authorOf(seg.ev);
      const bar = el('div', {
        class: 'yanta-cal-dash-week-bar',
        title: titleWithAuthor(seg.ev.title || t('calendarWidget.untitledEvent'), author),
        role: 'button',
        tabindex: '0',
        onclick: openFromGrid,
      }, seg.ev.title || t('calendarWidget.untitledEvent'));
      if (author) bar.prepend(authorBadge(author));

      bar.style.gridRow = String(seg.lane + 1);
      applyBarSpan(bar, seg, eventColor(seg.ev));
      bandEl.append(bar);
    }

    wrap.append(bandEl);
  }

  const grid = el('div', { class: 'yanta-cal-dash-week-grid' });

  for (let i = 0; i < 7; i++) {
    const day = addDays(weekStart, i);
    const dayEvents = events.filter(
      (ev) => !isMultiDayEvent(ev) && sameDay(ev._start, day));

    const cell = el('div', {
      class: 'yanta-cal-dash-weekday' + (sameDay(day, today) ? ' today' : ''),
      role: 'button',
      tabindex: '0',
    });

    const head = el('div', { class: 'yanta-cal-dash-weekday-head' });
    head.innerHTML = `${escapeHtml(day.toLocaleDateString(getLocale(), { weekday: 'short' }))}<strong>${day.getDate()}</strong>`;
    cell.append(head);

    for (const ev of dayEvents.slice(0, 3)) {
      const author = authorOf(ev);
      const chip = el('div', {
        class: 'yanta-cal-dash-chip',
        title: titleWithAuthor(`${timeLabel(ev)} ${ev.title || ''}`.trim(), author),
      }, ev.title || t('note.untitled'));
      if (author) chip.prepend(authorBadge(author));

      chip.style.setProperty('--chip-color', eventColor(ev));
      cell.append(chip);
    }

    const overflow = (dayEvents.length > 3 ? dayEvents.length - 3 : 0) + band.overflow[i];
    if (overflow > 0) {
      cell.append(el('span', { class: 'yanta-cal-dash-more' }, t('calendarWidget.moreCount', { count: overflow })));
    }

    cell.addEventListener('click', openFromGrid);
    grid.append(cell);
  }

  wrap.append(grid);
  body.append(wrap);
}

// Multi-day bar lanes reserved per week in the mini-month before overflow.
const MONTH_BAR_LANES = 3;

async function renderMonthView(body, ref = navAnchor()) {
  const now = new Date();
  const monthStart = new Date(ref.getFullYear(), ref.getMonth(), 1);
  const gridStart = startOfWeek(monthStart);
  const gridEnd = addDays(gridStart, 42);

  const events = await gridEventsForRange(gridStart, gridEnd);

  // Multi-day events become continuous bars; single-day ones stay as dots
  // under their date. Bars are packed per week, and every week reserves the
  // same lane count so the six rows stay vertically aligned.
  const multiDay = events.filter(isMultiDayEvent);
  const singleByDay = new Map();
  for (const ev of events) {
    if (isMultiDayEvent(ev)) continue;
    const key = ev._start.toDateString();
    if (!singleByDay.has(key)) singleByDay.set(key, []);
    singleByDay.get(key).push(ev);
  }

  const weekLayouts = [];
  for (let w = 0; w < 6; w++) {
    weekLayouts.push(layoutWeekBars(multiDay, addDays(gridStart, w * 7), MONTH_BAR_LANES));
  }
  const barLanes = Math.max(0, ...weekLayouts.map((l) => l.laneCount));

  const grid = el('div', { class: 'yanta-cal-dash-month' });

  const heads = el('div', { class: 'yanta-cal-dash-month-heads' });
  const monday = startOfWeek(new Date());
  for (let i = 0; i < 7; i++) {
    heads.append(el('div', { class: 'yanta-cal-dash-month-head' },
      addDays(monday, i).toLocaleDateString(getLocale(), { weekday: 'narrow' })
    ));
  }
  grid.append(heads);

  for (let w = 0; w < 6; w++) {
    const weekStart = addDays(gridStart, w * 7);
    const layout = weekLayouts[w];

    const row = el('div', { class: 'yanta-cal-dash-week-row' });
    row.style.gridTemplateRows = barLanes
      ? `auto repeat(${barLanes}, var(--bar-h))`
      : 'auto';

    for (let i = 0; i < 7; i++) {
      const day = addDays(weekStart, i);
      const dayEvents = singleByDay.get(day.toDateString()) || [];
      const overflow = (dayEvents.length > 3 ? dayEvents.length - 3 : 0) + layout.overflow[i];

      const cell = el('div', {
        class: [
          'yanta-cal-dash-month-day',
          day.getMonth() !== monthStart.getMonth() ? 'dim' : '',
          sameDay(day, now) ? 'today' : '',
        ].filter(Boolean).join(' '),
        role: 'button',
        tabindex: '0',
        style: { gridColumn: String(i + 1) },
        onclick: openFromGrid,
      });

      cell.append(el('span', {}, String(day.getDate())));

      const dots = el('span', { class: 'yanta-cal-dash-month-dots' });
      for (const ev of dayEvents.slice(0, 3)) {
        const dot = document.createElement('i');
        dot.style.setProperty('--dot-color', eventColor(ev));
        dots.append(dot);
      }
      if (overflow > 0) {
        dots.append(el('span', { class: 'yanta-cal-dash-month-more' }, `+${overflow}`));
      }
      cell.append(dots);

      row.append(cell);
    }

    // Bars overlay the middle lane rows on top of the day cells; clicks fall
    // through to whichever cell sits under the pointer.
    for (const seg of layout.segments) {
      const bar = el('div', {
        class: 'yanta-cal-dash-month-bar',
        title: titleWithAuthor(seg.ev.title || t('calendarWidget.untitledEvent'), authorOf(seg.ev)),
      });
      bar.style.gridRow = String(seg.lane + 2);
      applyBarSpan(bar, seg, eventColor(seg.ev));
      row.append(bar);
    }

    grid.append(row);
  }

  body.append(grid);
}

// ---------------- widget shell ------------------------------------

// A grid/row tap opens the full calendar — but a horizontal swipe ends
// on the same element, so we suppress the tap that a swipe would emit.
let swipeGuardUntil = 0;

function openFromGrid() {
  if (Date.now() < swipeGuardUntil) return;
  openCalendarApp().catch(() => {});
}

async function renderBody(body, view) {
  if (view === 'month') await renderMonthView(body);
  else if (view === 'week') await renderWeekView(body);
  else if (view === 'day') await renderDayView(body);
  else await renderListView(body);
}

function navigateWidget(section, view, dir) {
  stepNav(view, dir);
  renderWidgetContent(section, { dir }).catch(() => {});
}

/** Prev · Period · Next (+ Today when off the current period). */
function buildNavRow(section, view) {
  const row = el('div', { class: 'yanta-cal-dash-nav' });

  const prev = el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('calendarWidget.previous') });
  prev.innerHTML = lucide('chevron-left', 16);

  const label = el('span', { class: 'yanta-cal-dash-period' }, periodLabel(view));

  const next = el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('calendarWidget.next') });
  next.innerHTML = lucide('chevron-right', 16);

  prev.addEventListener('click', () => navigateWidget(section, view, -1));
  next.addEventListener('click', () => navigateWidget(section, view, 1));

  row.append(prev, label, next);

  if (!viewingToday(view)) {
    const today = el('button', { class: 'yanta-cal-dash-today', type: 'button' }, t('calendarWidget.today'));
    today.addEventListener('click', () => {
      navRef = startOfDay(new Date());
      renderWidgetContent(section).catch(() => {});
    });
    row.append(today);
  }

  return row;
}

/** Touch-swipe left/right pages the period, mirroring the full calendar. */
function attachSwipe(target, section, view) {
  let startX = 0;
  let startY = 0;
  let tracking = false;

  target.addEventListener('touchstart', (e) => {
    tracking = e.touches.length === 1;
    if (!tracking) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
  }, { passive: true });

  target.addEventListener('touchend', (e) => {
    if (!tracking) return;
    tracking = false;

    const touch = e.changedTouches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;

    // Horizontal intent only — vertical scrolls (day list) stay untouched.
    if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5) return;

    swipeGuardUntil = Date.now() + 400;
    navigateWidget(section, view, dx < 0 ? 1 : -1);
  }, { passive: true });
}

async function renderWidgetContent(section, { dir = 0 } = {}) {
  const config = await getWidgetConfig();
  const view = config.view;

  const head = el('div', { class: 'yanta-dash-widget-head' });

  head.innerHTML = `
    ${lucide('calendar-days', 15)}
    <span class="yanta-dash-widget-title">${t('calendarWidget.title')}</span>
    <span class="yanta-dash-widget-spacer"></span>
    <span class="yanta-cal-dash-views" role="tablist" aria-label="${t('calendarWidget.viewTablist')}"></span>
    <button class="icon-btn" data-widget-open title="${t('calendarWidget.openCalendar')}">${lucide('arrow-right', 15)}</button>
  `;

  const viewsHost = head.querySelector('.yanta-cal-dash-views');

  for (const v of VIEWS) {
    const btn = el('button', {
      type: 'button',
      class: v === view ? 'active' : '',
      role: 'tab',
    }, t('calendarWidget.viewLabels.' + v));

    btn.addEventListener('click', async () => {
      if (v === view) return;

      await saveWidgetConfig({ view: v });
      await renderWidgetContent(section);
    });

    viewsHost.append(btn);
  }

  head.querySelector('[data-widget-open]')?.addEventListener('click', () => {
    openCalendarApp().catch(() => {});
  });

  const paged = PAGED_VIEWS.has(view);

  const body = el('div', { class: 'yanta-cal-dash-body' });
  await renderBody(body, view);

  if (paged) {
    attachSwipe(body, section, view);
    if (dir) body.classList.add(dir > 0 ? 'slide-next' : 'slide-prev');
  }

  const parts = paged
    ? [head, buildNavRow(section, view), body]
    : [head, body];

  section.replaceChildren(...parts);
}

/*
  Whether this workspace has a calendar at all — any event, past or future.

  Deliberately not "has upcoming events": a widget that vanishes because
  the last meeting of the week is over would be worse than one that is
  occasionally quiet. What this gate is really for is the newcomer who has
  never made an event, and for whom four view tabs above "No upcoming
  events in the next 30 days" is pure chrome on the busiest screen of
  their first session.
*/
function hasAnyCalendarEvents() {
  return (state.calendarEvents?.size || 0) > 0;
}

async function renderCalendarWidget() {
  injectCss();

  const section = el('section', {
    class: 'yanta-dash-widget yanta-dash-widget-calendar',
  });

  const sync = async () => {
    const show = hasAnyCalendarEvents();

    // Only a calendar worth showing gets built at all.
    if (show) await renderWidgetContent(section);

    setDashboardWidgetEmpty(section, !show);
  };

  // Names arrive after the events (the people of a shared calendar, the
  // own identity): the author badges follow.
  const UPDATE_EVENTS = ['yanta-calendar-updated', 'yanta-space-people-changed', 'yanta-own-identity-changed'];

  const onCalendarUpdated = () => {
    if (!section.isConnected) {
      for (const name of UPDATE_EVENTS) window.removeEventListener(name, onCalendarUpdated);
      return;
    }

    sync().catch(() => {});
  };

  for (const name of UPDATE_EVENTS) window.addEventListener(name, onCalendarUpdated);

  await sync();

  return section;
}

registerDashboardWidget({
  id: 'calendar',
  titleKey: 'dashWidgets.titles.calendar',
  icon: 'calendar-days',
  order: 10,
  render: renderCalendarWidget,
});

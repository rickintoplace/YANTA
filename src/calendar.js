import { mergeMail, queueMail } from './calendar-mail.js';
import { defaultOrganizer } from './calendar-participation.js';
import { findConflict } from './calendar-conflicts.js';
import { renderInboxBadge, setupInboxBadge } from './inbox/inbox-badge.js';
import { inboxCount, openInvitations } from './calendar-inbox-ui.js';
import { mountParticipants } from './calendar-participant-editor.js';
import { setupInvites } from './calendar-invites.js';
// ============================================================
// YANTA — FullCalendar integration
//
// Storage:
// - Calendar events live in Sync2 VaultDoc map: events
// - Categories live in Sync2 VaultDoc map: calendarCategories
//
// FullCalendar is UI only. VaultDoc is source of truth.
// ============================================================

/*
  FullCalendar is loaded on demand (calendar-fc.js): the view needs it,
  the rest of this module — events state, recurrence, the vault bridge —
  does not. `fcLib` is set once the import resolved; the view open paths
  wait for it, everything else treats a missing `fc` as "not mounted",
  as before.
*/
let fcLib = null;
let fcLibPromise = null;

export function ensureFullCalendar() {
  if (fcLib) return Promise.resolve(fcLib);

  fcLibPromise ||= import('./calendar-fc.js')
    .then((mod) => {
      fcLib = mod;
      return mod;
    })
    .catch((err) => {
      fcLibPromise = null;
      throw err;
    });

  return fcLibPromise;
}

/** Runs `fn` now if FullCalendar is loaded, else once it is. */
function withFullCalendar(fn) {
  if (fcLib) {
    fn();
    return;
  }

  ensureFullCalendar()
    .then(() => fn())
    .catch((err) => {
      console.warn('[YANTA Calendar] could not load the calendar view', err);
      toast(i18n('calendar.toast.loadFailed'), 'error');
    });
}

// 'en' is FullCalendar's built-in default and needs no locale module.
const CORE_FC_LOCALE_CODES = new Set(['en', 'en-gb', 'de', 'fr', 'es', 'it', 'nl']);

let allFcLocalesPromise = null;

function ensureAllFullCalendarLocales(fc, localeCode) {
  if (CORE_FC_LOCALE_CODES.has(String(localeCode || '').toLowerCase())) return;

  allFcLocalesPromise = allFcLocalesPromise
    || import('@fullcalendar/core/locales-all').then((m) => m.default);

  allFcLocalesPromise
    .then((allLocales) => {
      if (!fc) return;

      fc.setOption('locales', allLocales);
      fc.setOption('locale', localeCode);
    })
    .catch((err) => {
      console.warn('[YANTA Calendar] Could not load extra locales', err);
    });
}

import { t as i18n, getLocale } from './i18n/index.js';
import {
  $,
  uid,
  state,
  store,
  toast,
  actionToast,
  escapeHtml,
  escapeAttr,
  safeFilename,
  downloadBlob,
  lucide,
  lucideCalendarDay,
  cssColorToHex,
} from './core.js';

import {
  getNoteDoc,
  getMarkdownText,
  noteMarkdown,
  destroyNoteDoc,
} from './yjs.js';

import {
  openNote,
  clearEditor,
  rebuildWikilinkIndex,
} from './notes.js';

import {
  renderTree,
  showMenu,
} from './tree.js';

import {
  calendarState,
  calendarUrl,
  pushCalendarHistory,
  replaceCalendarHistory,
  pushCalendarEventHistory,
  replaceCalendarEventHistory,
} from './navigation.js';

import {
  parseMarkdownCalendarRefs,
  serializeMarkdownCalendarRef,
  markdownLineForCalendarEvent,
  updateMarkdownCalendarRef,
} from './calendar-markdown.js';

import {
  getVaultDoc,
  vaultNotesMap,
  vaultEventsMap,
  vaultCalendarCategoriesMap,
  vaultTombstonesMap,
  vaultSpacesMap,
  safeJsonClone,
} from './sync2/vault-doc.js';

import {
  parseIcsCalendar,
  exportEventsAsIcs,
  eventsToIcs,
  googleCalendarEventUrl,
  outlookCalendarEventUrl,
} from './calendar-ics.js';

import {
  sanitizeCalendarCategorySource,
  calendarCategorySourceDescription,
  sourceEventsForRange,
} from './calendar-sources.js';

import {
  normalizePlace,
  primaryMapUrl,
} from './places/place.js';

import {
  hasRecurrence,
  normalizeRecurrence,
  expandRecurringEvent,
  makeOccurrenceFromMaster,
  parseOccurrenceId,
  occurrenceId,
  addOccurrenceException,
  addOccurrenceOverride,
  buildRRuleString,
  dateLikeToDate as recurrenceDateLikeToDate,
} from './calendar-recurrence.js';

import {
  getCalendarPreferences,
  fullCalendarLocale,
  fullCalendarWeekText,
  fullCalendarTimeFormat,
  fullCalendarSlotLabelFormat,
  formatCalendarDateTime,
  formatCalendarTime,
} from './calendar-preferences.js';

import {
  localDateOnlyToDate,
  dateLikeToLocalDate,
  calendarEditorDatePlaceholder,
  calendarEditorInputValue,
  formatCalendarEditorTimePart,
  parseCalendarEditorInput,
  parseCalendarEditorTimePart,
  splitCalendarEditorSegments,
} from './calendar-datetime-format.js';

import {
  attachCalendarDateMask,
  attachCalendarDateTimeField,
  createCalendarTimeSegments,
} from './calendar-datetime-field.js';

import {
  openSidePane,
  closeSidePane,
  isSidePaneOpen,
} from './side-pane.js';

import {
  yantaConfirm,
  yantaPrompt,
  yantaChoice,
} from './dialogs.js';

import {
  swapOverlay,
  pushOverlayState,
  closeTopOverlay,
  registerOverlayRoute,
  overlayIdFromState,
} from './overlay-history.js';

import {
  moveNoteToTrash,
} from './trash.js';

import {
  notificationSyncStatusForEvent,
  observeNotificationSyncStatus,
} from './notification-sync-status.js';

import {
  calendarBridgeForCategory,
  calendarBridgeForSpace,
  mountedCalendarBridges,
  calendarBridges,
  mountedSpaceEventProviders,
  mountedSpaceEventProviderForCategory,
  spaceEventProviders,
} from './spaces/calendar-registry.js';

import { mountedCategoryId } from './spaces/space-ids.js';

import { eventLinksToNote } from './spaces/shared-events.js';

import { brokenShareForCategory } from './spaces/space-health.js';

import {
  sanitizeCycleSettings,
  sanitizeCycleEntry,
  cycleAnalysisFor,
  cycleViewFor,
  cycleForecastEvents,
  cycleDayMarks,
  cycleStatusLine,
  todayKey as cycleTodayKey,
  CYCLE_PERIOD_COLOR,
} from './cycle/cycle-calendar.js';

import {
  loadCalendarPersonal,
  applyCategoryOverlay,
  setCategoryPersonalPrefs,
  categoryPersonalPrefs,
  defaultRemindersForCategory,
  setDefaultRemindersForCategory,
  personalEventReminders,
} from './calendar-personal.js';

import {
  calendarFeedFor,
  unseenCalendarFeedCount,
  markCalendarFeedSeen,
  groupCalendarFeed,
  calendarChangeLine,
} from './spaces/calendar-feed.js';

import { spacePeople } from './spaces/space-people.js';
import { eventAuthorIfOther, eventEditorIfOther } from './spaces/event-author.js';
import { spacePerson } from './spaces/space-people.js';
import { peekOwnIdentity } from './spaces/space-identity.js';
import { perspectiveSuggestion, speaksInFirstPerson } from './calendar-perspective.js';
import { calendarEventGroups, groupForEvent, setGroupMembers, leaveGroup } from './calendar-groups.js';
import { groupChanges, groupCopyOf, planGroupDisplay, sameOccasion } from './calendar-groups-core.js';
import { personInitials, personHue } from './spaces/people-avatars.js';

const ORIGIN = 'calendar';
const DEFAULT_CATEGORY_ID = 'cal_default';

const CALENDAR_SWIPE_EDGE_GUARD_PX = 24;

const CALENDAR_REMINDER_PRESETS = Object.freeze([
  { id: 'at-time', labelKey: 'calendar.reminders.atTime', minutesBefore: 0 },
  { id: '10m', labelKey: 'calendarList.reminder10', minutesBefore: 10 },
  { id: '30m', labelKey: 'calendarList.reminder30', minutesBefore: 30 },
  { id: '1h', labelKey: 'calendarList.reminder60', minutesBefore: 60 },
  { id: '1d', labelKey: 'calendarList.reminderDay', minutesBefore: 24 * 60 },
]);

/*
  All-day notifications think in days plus a time of day, not in minutes.

  An all-day event starts at 00:00, so "10 minutes before" means 23:50 the
  night before — technically a lead time, practically a notification nobody
  asked for. The editor therefore asks the two questions that make sense
  ("how many days ahead" and "at what time") and folds the answer back into
  the one number everything else already speaks:

    minutesBefore = days × 1440 − timeOfDayMinutes

  So "1 day before at 09:00" is 900, which the ICS export, the web
  scheduler and the Android alarm path handle unchanged. The offset stays
  non-negative, which every one of those consumers requires — hence day 0
  only ever means 00:00, and the editor hides the time field there.
*/
const ALLDAY_REMINDER_DAY_OPTIONS = Object.freeze([0, 1, 2, 3, 7]);
const ALLDAY_REMINDER_DEFAULT_DAYS = 1;
const ALLDAY_REMINDER_DEFAULT_TIME_MINUTES = 9 * 60;

function clockToMinutes(value, fallback = 0) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return fallback;

  const minutes = Number(m[1]) * 60 + Number(m[2]);

  return Number.isFinite(minutes) && minutes >= 0 && minutes < 1440
    ? minutes
    : fallback;
}

function minutesToClock(minutes) {
  const n = Math.max(0, Math.min(1439, Math.round(Number(minutes) || 0)));

  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}

/** minutesBefore → the day count and time of day the editor shows. */
function splitAllDayReminder(minutesBefore) {
  const total = Math.max(0, Math.round(Number(minutesBefore) || 0));
  const days = Math.ceil(total / 1440);

  return { days, timeMinutes: days * 1440 - total };
}

/** The inverse, clamped so the offset never goes negative. */
function joinAllDayReminder(days, timeMinutes) {
  const d = Math.max(0, Math.round(Number(days) || 0));
  const t = Math.max(0, Math.min(1439, Math.round(Number(timeMinutes) || 0)));

  return Math.max(0, d * 1440 - t);
}

function defaultCalendarRemindersForEvent(ev = {}) {
  if (ev.allDay) {
    const minutesBefore = joinAllDayReminder(
      ALLDAY_REMINDER_DEFAULT_DAYS,
      ALLDAY_REMINDER_DEFAULT_TIME_MINUTES
    );

    return [
      {
        id: 'default-allday',
        label: reminderLabelForMinutes(minutesBefore, { allDay: true }),
        minutesBefore,
        enabled: true,
      },
    ];
  }

  return [
    {
      id: 'default-10m',
      label: '10 minutes before',
      minutesBefore: 10,
      enabled: true,
    },
  ];
}

function normalizeCalendarReminder(raw, { allDay = false } = {}) {
  if (!raw || typeof raw !== 'object') return null;

  const minutesBefore = Number(raw.minutesBefore);
  if (!Number.isFinite(minutesBefore) || minutesBefore < 0) return null;

  const rounded = Math.round(minutesBefore);

  return {
    id: String(raw.id || `rem_${rounded}_${uid()}`),
    label: String(raw.label || reminderLabelForMinutes(rounded, { allDay })),
    minutesBefore: rounded,
    enabled: raw.enabled !== false,
  };
}

function normalizeCalendarReminders(raw, ev = {}) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((reminder) => normalizeCalendarReminder(reminder, { allDay: !!ev.allDay }))
    .filter(Boolean)
    .slice(0, 12);
}

function allDayReminderLabel(days, timeMinutes) {
  if (days <= 0) return 'At the start of the day';

  const lead = days === 7
    ? '1 week before'
    : `${days} day${days === 1 ? '' : 's'} before`;

  return `${lead} at ${minutesToClock(timeMinutes)}`;
}

function reminderLabelForMinutes(minutes, { allDay = false } = {}) {
  const n = Number(minutes || 0);

  if (allDay) {
    const { days, timeMinutes } = splitAllDayReminder(n);
    return allDayReminderLabel(days, timeMinutes);
  }

  if (n === 0) return 'At time of event';
  if (n < 60) return `${n} minute${n === 1 ? '' : 's'} before`;
  if (n % 1440 === 0) {
    const d = n / 1440;
    return `${d} day${d === 1 ? '' : 's'} before`;
  }
  if (n % 60 === 0) {
    const h = n / 60;
    return `${h} hour${h === 1 ? '' : 's'} before`;
  }
  return `${n} minutes before`;
}

function nativeNotificationStatus() {
  try {
    return window.yantaAndroidBridge?.status?.() || {
      isAndroidApp: false,
      notificationsGranted: false,
      exactAlarmAllowed: false,
    };
  } catch {
    return {
      isAndroidApp: false,
      notificationsGranted: false,
      exactAlarmAllowed: false,
    };
  }
}

/*
  Only says something when there is something to do. A working Android
  app needs no banner, and neither does a browser whose account already
  has a phone that rings (the device rows below say so per event). The
  hidden element stays: the status listener swaps it in place.
*/
function nativeNotificationHintHtml() {
  const status = nativeNotificationStatus();
  const isAndroid = !!status.isAndroidApp;
  const ok = !!status.notificationsGranted && !!status.exactAlarmAllowed;

  if (!isAndroid) {
    let hasPhone = false;
    try {
      hasPhone = notificationSyncStatusForEvent({}).hasNotificationDevices;
    } catch {}

    return `
      <div class="yanta-calendar-native-notification-hint" ${hasPhone ? 'hidden' : ''}>
        ${lucide('smartphone', 14)}
        <span>
          <strong>${escapeHtml(i18n('calendar.reminders.androidTitle'))}</strong>
          <small>${escapeHtml(i18n('calendar.reminders.androidHint'))}</small>
        </span>
      </div>
    `;
  }

  if (ok) return '<div class="yanta-calendar-native-notification-hint ok" hidden></div>';

  return `
    <div class="yanta-calendar-native-notification-hint warn">
      ${lucide('bell-off', 14)}
      <span>
        <strong>${escapeHtml(i18n('calendar.reminders.blockedTitle'))}</strong>
        <small>${escapeHtml(i18n('calendar.reminders.blockedHint'))}</small>
      </span>
      ${
        !status.notificationsGranted
          ? `<button type="button" class="btn compact" data-native-notification-permission>${lucide('bell', 13)} ${escapeHtml(i18n('calendar.reminders.allow'))}</button>`
          : ''
      }
      ${
        !status.exactAlarmAllowed
          ? `<button type="button" class="btn compact" data-native-exact-alarm>${lucide('alarm-clock', 13)} ${escapeHtml(i18n('calendar.reminders.exactAlarms'))}</button>`
          : ''
      }
    </div>
  `;
}

function remindersEditorHtml(ev = {}, {
  editingExisting = false,
  shared = false,
} = {}) {
  const reminders = normalizeCalendarReminders(ev.reminders || [], ev);
  const allDay = !!ev.allDay;

  return `
    <details class="yanta-calendar-reminders-box cal-editor-details" data-reminders-box data-all-day="${allDay ? '1' : '0'}">
      <summary>
        ${lucide('bell', 15)} ${escapeHtml(i18n('calendar.reminders.title'))}
        <small data-reminder-summary></small>${lucide('chevron-down', 15)}
      </summary>
      <div class="yanta-calendar-reminders-head">
        <button type="button" class="btn compact" data-reminder-add>
          ${lucide('plus', 13)} ${escapeHtml(i18n('calendar.reminders.add'))}
        </button>
      </div>

      ${
        shared
          ? `<div class="yanta-calendar-reminders-personal-hint">
              ${lucide('lock', 12)}
              ${escapeHtml(i18n('calendar.reminders.personalHint'))}
            </div>`
          : ''
      }

      ${nativeNotificationHintHtml()}

      <div class="yanta-calendar-reminders-list" data-reminders-list>
        ${
          reminders.length
            ? reminders.map((reminder) => reminderRowHtml(reminder, { allDay })).join('')
            : `<div class="yanta-calendar-reminders-empty">${escapeHtml(i18n('calendar.reminders.empty'))}</div>`
        }
      </div>

      ${notificationDeviceListHtml(ev, {
        editingExisting,
        hasReminders: reminders.length > 0,
      })}
    </details>
  `;
}

/*
  Which connected Android devices already know this event's
  notifications. Reminders only fire on a device after YANTA was
  opened there and handed them to the native alarm scheduler — this
  makes that visible instead of leaving the user to hope.
*/
function notificationDeviceListHtml(ev = {}, {
  editingExisting = false,
  hasReminders = false,
} = {}) {
  let status;

  try {
    status = notificationSyncStatusForEvent(ev);
  } catch {
    return '';
  }

  // No notification-capable device known: the hint above already
  // explains how to get one — an empty list adds nothing.
  if (!status.hasNotificationDevices) return '';
  if (editingExisting && !status.upcoming) return '';

  const rows = status.devices.map((device) => {
    const label = device.current
      ? i18n('calendar.reminders.thisDevice', { name: device.name })
      : device.name;

    if (device.state === 'permissions') {
      return deviceRowHtml({
        tone: 'warn',
        icon: 'bell-off',
        label,
        text: i18n('calendar.reminders.device.disabled'),
        tooltip: i18n('calendar.reminders.device.disabledTip', { name: device.name }),
      });
    }

    if (device.state === 'synced') {
      return deviceRowHtml({
        tone: 'ok',
        icon: 'check',
        label,
        text: i18n('calendar.reminders.device.synced'),
        tooltip: i18n('calendar.reminders.device.syncedTip', { name: device.name }),
      });
    }

    /*
      This very device: nothing for the user to do. It hands the reminders
      to Android on its own a moment after a change; ask for that now, and
      the observer flips the row once the ack is written.
    */
    if (device.current) {
      if (editingExisting) window.yantaAndroidBridge?.syncSoon?.(300);

      return deviceRowHtml({
        tone: 'pending',
        icon: 'refresh-cw',
        label,
        text: editingExisting ? i18n('calendar.reminders.device.scheduling') : i18n('calendar.reminders.device.scheduleAfterSave'),
        tooltip: i18n('calendar.reminders.device.selfTip'),
      });
    }

    return deviceRowHtml({
      tone: 'pending',
      icon: 'refresh-cw',
      label,
      text: editingExisting
        ? i18n('calendar.reminders.device.notSynced')
        : i18n('calendar.reminders.device.syncAfterSave'),
      tooltip: editingExisting
        ? i18n('calendar.reminders.device.notSyncedTip', { name: device.name })
        : i18n('calendar.reminders.device.openAfterSaveTip', { name: device.name }),
    });
  }).join('');

  return `
    <div
      class="yanta-calendar-notification-devices"
      data-notification-devices
      ${hasReminders ? '' : 'hidden'}>
      ${rows}
    </div>
  `;
}

function deviceRowHtml({ tone, icon, label, text, tooltip }) {
  return `
    <div class="yanta-calendar-notification-device ${tone}" title="${escapeAttr(tooltip)}">
      ${lucide('smartphone', 13)}
      <strong>${escapeHtml(label)}</strong>
      <span>${lucide(icon, 12)} ${escapeHtml(text)}</span>
    </div>
  `;
}

/*
  A row keeps its reminder's id through a save. Without it every save gave
  each reminder a fresh id — and the Android scheduler keyed its alarms by
  that id, so an alarm it failed to cancel fired next to its replacement.
*/
function reminderIdAttr(reminder = {}) {
  return reminder.id ? `data-reminder-id="${escapeAttr(reminder.id)}"` : '';
}

function reminderRowHtml(reminder = {}, { allDay = false } = {}) {
  const value = Number(reminder.minutesBefore || 0);

  if (allDay) return allDayReminderRowHtml(value, reminder);

  const isPreset = CALENDAR_REMINDER_PRESETS.some((p) => p.minutesBefore === value);

  return `
    <div class="yanta-calendar-reminder-row" data-reminder-row ${reminderIdAttr(reminder)}>
      <label class="switch yanta-calendar-switch yanta-calendar-reminder-enabled">
        <input type="checkbox" data-reminder-enabled ${reminder.enabled !== false ? 'checked' : ''} />
        <span></span>
      </label>

      <select class="text-input" data-reminder-preset>
        ${CALENDAR_REMINDER_PRESETS.map((preset) => `
          <option value="${preset.minutesBefore}" ${preset.minutesBefore === value ? 'selected' : ''}>
            ${escapeHtml(i18n(preset.labelKey))}
          </option>
        `).join('')}
        <option value="custom" ${isPreset ? '' : 'selected'}>${escapeHtml(i18n('calendar.reminders.custom'))}</option>
      </select>

      <input
        class="text-input yanta-calendar-reminder-custom"
        data-reminder-custom
        type="number"
        min="0"
        max="525600"
        step="1"
        inputmode="numeric"
        value="${escapeAttr(value)}"
        ${isPreset ? 'hidden' : ''} />

      <span class="yanta-calendar-reminder-unit" ${isPreset ? 'hidden' : ''}>${escapeHtml(i18n('calendar.reminders.minBefore'))}</span>

      <button type="button" class="icon-btn danger" data-reminder-remove title="${escapeAttr(i18n('calendar.reminders.remove'))}">
        ${lucide('trash', 14)}
      </button>
    </div>
  `;
}

/*
  All-day row: how many days ahead, and at what time on that day. An
  imported reminder that lands on a day count we do not offer keeps its
  own option rather than being silently rounded to one we do.
*/
function allDayReminderRowHtml(value, reminder = {}) {
  const { days, timeMinutes } = splitAllDayReminder(value);

  const dayOptions = [...new Set([...ALLDAY_REMINDER_DAY_OPTIONS, days])]
    .sort((a, b) => a - b);

  const atStart = days <= 0;

  return `
    <div class="yanta-calendar-reminder-row is-all-day" data-reminder-row ${reminderIdAttr(reminder)}>
      <label class="switch yanta-calendar-switch yanta-calendar-reminder-enabled">
        <input type="checkbox" data-reminder-enabled ${reminder.enabled !== false ? 'checked' : ''} />
        <span></span>
      </label>

      <select class="text-input" data-reminder-days>
        ${dayOptions.map((option) => `
          <option value="${option}" ${option === days ? 'selected' : ''}>
            ${escapeHtml(allDayReminderDayLabel(option))}
          </option>
        `).join('')}
      </select>

      <span class="yanta-calendar-reminder-unit" ${atStart ? 'hidden' : ''}>${escapeHtml(i18n('calendar.reminders.at'))}</span>

      <input
        class="text-input yanta-calendar-reminder-time"
        data-reminder-time
        type="time"
        value="${escapeAttr(minutesToClock(timeMinutes))}"
        ${atStart ? 'hidden' : ''} />

      <button type="button" class="icon-btn danger" data-reminder-remove title="${escapeAttr(i18n('calendar.reminders.remove'))}">
        ${lucide('trash', 14)}
      </button>
    </div>
  `;
}

function allDayReminderDayLabel(days) {
  if (days <= 0) return i18n('calendar.reminders.dayStart');
  if (days === 1) return i18n('calendar.reminders.dayBefore');
  if (days === 7) return i18n('calendar.reminders.weekBefore');
  return i18n('calendar.reminders.daysBefore', { count: days });
}

/**
 * Wires up the notifications box.
 *
 * @returns {{setAllDay(boolean): void, touched(): boolean}|undefined}
 *   `setAllDay` re-renders the rows for the other event kind — the
 *   editor calls it when the All-day switch flips.
 */
function setupRemindersEditor(modal, ev = {}, {
  editingExisting = false,
} = {}) {
  const box = modal.querySelector('[data-reminders-box]');
  const list = modal.querySelector('[data-reminders-list]');
  if (!box || !list) return undefined;

  let allDay = box.dataset.allDay === '1';

  /*
    Whether the user has said anything about notifications on this event.
    Untouched rows are still just our defaults, so flipping All-day may
    replace them outright; once the user has changed something, their
    values are converted rather than discarded.
  */
  let touched = false;

  const markTouched = () => { touched = true; };

  const refreshDeviceList = () => {
    const host = box.querySelector('[data-notification-devices]');
    const hasReminders = !!list.querySelector('[data-reminder-row]');

    const tpl = document.createElement('template');
    tpl.innerHTML = notificationDeviceListHtml(ev, {
      editingExisting,
      hasReminders,
    }).trim();

    const next = tpl.content.firstElementChild;

    if (host && next) host.replaceWith(next);
    else if (host && !next) host.remove();
    else if (!host && next) box.append(next);
  };

  const renderEmptyState = () => {
    const rows = list.querySelectorAll('[data-reminder-row]');
    const empty = list.querySelector('.yanta-calendar-reminders-empty');
    if (!rows.length && !empty) {
      list.innerHTML = `<div class="yanta-calendar-reminders-empty">${escapeHtml(i18n('calendar.reminders.empty'))}</div>`;
    }
    if (rows.length && empty) empty.remove();

    // Device coverage only matters while there is something to deliver.
    const devices = box.querySelector('[data-notification-devices]');
    if (devices) devices.hidden = !rows.length;
  };

  const bindRow = (row) => {
    row.querySelector('[data-reminder-preset]')?.addEventListener('change', (e) => {
      const custom = row.querySelector('[data-reminder-custom]');
      const unit = row.querySelector('.yanta-calendar-reminder-unit');
      const isCustom = e.target.value === 'custom';
      if (custom) custom.hidden = !isCustom;
      if (unit) unit.hidden = !isCustom;
      if (!isCustom && custom) custom.value = e.target.value;
      markTouched();
    });

    /*
      All-day rows: day 0 is the start of the day, which is 00:00 by
      definition — a time field there could only ask for an offset after
      the event has started, which the stored format cannot express.
    */
    row.querySelector('[data-reminder-days]')?.addEventListener('change', (e) => {
      const time = row.querySelector('[data-reminder-time]');
      const unit = row.querySelector('.yanta-calendar-reminder-unit');
      const atStart = Number(e.target.value) <= 0;

      if (time) time.hidden = atStart;
      if (unit) unit.hidden = atStart;
      markTouched();
    });

    row.querySelector('[data-reminder-time]')?.addEventListener('change', markTouched);
    row.querySelector('[data-reminder-custom]')?.addEventListener('input', markTouched);
    row.querySelector('[data-reminder-enabled]')?.addEventListener('change', markTouched);

    row.querySelector('[data-reminder-remove]')?.addEventListener('click', () => {
      markTouched();
      row.remove();
      renderEmptyState();
    });
  };

  list.querySelectorAll('[data-reminder-row]').forEach(bindRow);

  const appendRow = (minutesBefore) => {
    const wrap = document.createElement('template');

    wrap.innerHTML = reminderRowHtml({
      id: `rem_${uid()}`,
      label: reminderLabelForMinutes(minutesBefore, { allDay }),
      minutesBefore,
      enabled: true,
    }, { allDay }).trim();

    const row = wrap.content.firstElementChild;
    list.append(row);
    bindRow(row);

    return row;
  };

  /*
    Each added notification lands further from the event than the last, so
    tapping "Add" twice gives a useful ladder instead of two rows the user
    has to edit apart.
  */
  const nextOffsetForCount = (count) => {
    if (allDay) {
      const days = ALLDAY_REMINDER_DAY_OPTIONS[
        Math.min(count + 1, ALLDAY_REMINDER_DAY_OPTIONS.length - 1)
      ];

      return joinAllDayReminder(days, ALLDAY_REMINDER_DEFAULT_TIME_MINUTES);
    }

    const preset =
      count === 0
        ? CALENDAR_REMINDER_PRESETS[1]
        : count === 1
          ? CALENDAR_REMINDER_PRESETS[3]
          : CALENDAR_REMINDER_PRESETS[4];

    return preset.minutesBefore;
  };

  box.querySelector('[data-reminder-add]')?.addEventListener('click', () => {
    list.querySelector('.yanta-calendar-reminders-empty')?.remove();

    markTouched();
    appendRow(nextOffsetForCount(list.querySelectorAll('[data-reminder-row]').length));
  });

  /**
   * Re-renders the rows for the other event kind.
   *
   * Untouched rows are still our defaults, so they are replaced with the
   * ones that make sense for the new kind — that is what turns
   * "10 minutes before" into "the day before at 09:00" the moment All-day
   * is switched on. Rows the user edited are converted instead: the offset
   * is kept and simply re-presented in the other vocabulary, so nothing
   * they typed is thrown away behind their back.
   */
  const setAllDay = (nextAllDay) => {
    if (!!nextAllDay === allDay) return;

    const existing = readRemindersFromModal(modal, { allDay });

    allDay = !!nextAllDay;
    box.dataset.allDay = allDay ? '1' : '0';

    const next = touched
      ? existing
      : defaultCalendarRemindersForEvent({ allDay });

    list.replaceChildren();

    for (const reminder of next) {
      const toggle = appendRow(reminder.minutesBefore)
        ?.querySelector('[data-reminder-enabled]');

      if (toggle) toggle.checked = reminder.enabled !== false;
    }

    renderEmptyState();
    refreshDeviceList();
  };

  box.querySelector('[data-native-notification-permission]')?.addEventListener('click', () => {
    window.yantaAndroidBridge?.requestNotifications?.();
  });

  box.querySelector('[data-native-exact-alarm]')?.addEventListener('click', () => {
    window.yantaAndroidBridge?.openExactAlarmSettings?.();
  });

  window.addEventListener('yanta-native-notification-status-changed', () => {
    const hintHost = box.querySelector('.yanta-calendar-native-notification-hint');
    if (!hintHost) return;
    const tpl = document.createElement('template');
    tpl.innerHTML = nativeNotificationHintHtml().trim();
    hintHost.replaceWith(tpl.content.firstElementChild);
    setupRemindersEditor(modal, ev, { editingExisting });
  }, { once: true });

  /*
    Device acks arrive via vault sync while the editor is open —
    e.g. the user opens YANTA on their phone and "Not synced yet"
    flips to "Notifications synced" without reopening the dialog.
    The observer unhooks itself once this editor DOM is replaced.
  */
  observeNotificationSyncStatus(refreshDeviceList, () => box.isConnected);

  return {
    setAllDay,
    touched: () => touched,
  };
}

function readRemindersFromModal(modal, { allDay } = {}) {
  const box = modal.querySelector('[data-reminders-box]');
  const isAllDay = allDay === undefined
    ? box?.dataset.allDay === '1'
    : !!allDay;

  return [...modal.querySelectorAll('[data-reminder-row]')]
    .map((row) => {
      const minutesBefore = isAllDay
        ? joinAllDayReminder(
            row.querySelector('[data-reminder-days]')?.value || 0,
            clockToMinutes(
              row.querySelector('[data-reminder-time]')?.value,
              ALLDAY_REMINDER_DEFAULT_TIME_MINUTES
            )
          )
        : (() => {
            const preset = row.querySelector('[data-reminder-preset]')?.value || '10';
            const customValue = row.querySelector('[data-reminder-custom]')?.value || '0';

            return preset === 'custom' ? Number(customValue) : Number(preset);
          })();

      return normalizeCalendarReminder({
        id: row.dataset.reminderId || `rem_${minutesBefore}_${uid()}`,
        minutesBefore,
        label: reminderLabelForMinutes(minutesBefore, { allDay: isAllDay }),
        enabled: !!row.querySelector('[data-reminder-enabled]')?.checked,
      }, { allDay: isAllDay });
    })
    .filter(Boolean);
}

/*
  Muss kleiner sein als selectLongPressDelay.
  Bis dahin entscheidet YANTA:
  - horizontal => Galerie-Swipe
  - vertikal => manueller Scroll
  - keine Bewegung => FullCalendar darf Long-Press machen

  Mobile UX:
  niedriger als vorher, damit der Kalender früher "am Finger klebt".
*/
const CALENDAR_SWIPE_DECISION_TIMEOUT_MS = 420;

const CALENDAR_SWIPE_CLAIM_PX = 2;
const CALENDAR_SWIPE_CLAIM_RATIO = 0.95;

/*
  Mobile Event-DnD:
  Events sollen nicht versehentlich beim Wischen verschoben werden.
  Drag&Drop wird erst nach kurzem Halten + Mindestbewegung aktiv.
*/
const CALENDAR_MOBILE_EVENT_LONG_PRESS_MS = 420;
const CALENDAR_MOBILE_EVENT_DRAG_MIN_DISTANCE_PX = 14;

/*
  Long-Press auf leere Zellen:
  Danach darf FullCalendar die Range-Selection übernehmen
  (Tag halten und über weitere Tage ziehen).
*/
const CALENDAR_CELL_SELECT_LONG_PRESS_MS = 600;

/*
  Manuelles Scrollen (mobil ersetzt es das per touch-action abgeschaltete
  native Scrolling): ab dieser Fingergeschwindigkeit (px/ms) gibt es
  Schwung, der pro Millisekunde um diesen Faktor abklingt.
*/
const CALENDAR_SCROLL_FLICK_MIN_VELOCITY = 0.25;
const CALENDAR_SCROLL_FLICK_DECAY = 0.995;

let calendarScrollMomentumRaf = 0;

let calendarSuppressSelectUntil = 0;
let calendarSwipeSelectionSuppressed = false;

let fc = null;
let initialized = false;

let eventModal = null;
let calendarEventOverlayRegistered = false;
let categoriesModal = null;
let calendarSourcesModal = null;
let calendarImportModal = null;
let calendarCategoryDeleteModal = null;
let calendarDateTimePickerModal = null;
let calendarNotePickerModal = null;

const CALENDAR_OVERLAY_IDS = Object.freeze({
  EVENT_EDITOR: 'calendar-event-editor',
  DATETIME_PICKER: 'calendar-datetime-picker',
  CATEGORIES: 'calendar-categories',
  SOURCES: 'calendar-sources',
  APPEARANCE_PICKER: 'calendar-event-appearance-picker',
  DAY_VIEW: 'calendar-day-view',
});

let calendarFullscreenOverlaysRegistered = false;
let calendarModalInputGuardUntil = 0;

let lastCalendarDateTimePickerOptions = null;
let lastCalendarAppearancePickerOptions = null;

/*
  Wie im Google-Kalender: die zuletzt gewählte Art der Zeiteingabe
  (Liste oder Tastatur) bleibt für die Session bestehen.
*/
let calendarPickerTimeEntry = 'wheel'; // wheel | keyboard

function calendarNodeIsOpen(node) {
  return !!node && node.hidden === false;
}

function openCalendarOverlayState(id, data = {}, {
  fromHistory = false,
  replace = false,
} = {}) {
  if (fromHistory) return;

  if (overlayIdFromState() !== id) {
    pushOverlayState(id, data, {
      replace,
    });
  }
}

function closeCalendarOverlayBackedModal(id, hideFn, {
  fromHistory = false,
} = {}) {
  if (
    !fromHistory &&
    overlayIdFromState() === id
  ) {
    closeTopOverlay(() => {
      hideFn?.();
    });

    return;
  }

  hideFn?.();
}

/*
  Mobile tap bleed-through guard.

  Problem:
  - pointerup opens modal
  - browser then dispatches synthetic click at same screen position
  - click hits the just-created modal button/input

  Solution:
  - for a very short window, swallow pointer/click events inside calendar modals
*/
function installCalendarModalInputGuard() {
  if (installCalendarModalInputGuard.installed) return;
  installCalendarModalInputGuard.installed = true;

  const guardedEvents = [
    'pointerdown',
    'pointerup',
    'click',
    'mousedown',
    'mouseup',
    'touchend',
  ];

  const isGuardedCalendarModalTarget = (target) => {
    return !!target?.closest?.([
      '.yanta-calendar-event-modal',
      '.yanta-calendar-datetime-picker-modal',
      '.yanta-calendar-categories-modal',
      '.yanta-calendar-sources-modal',
      '.yanta-calendar-category-delete-modal',
      '.yanta-calendar-import-modal',
      '.yanta-calendar-note-picker-modal',
    ].join(','));
  };

  const block = (e) => {
    if (performance.now() > calendarModalInputGuardUntil) return;
    if (!isGuardedCalendarModalTarget(e.target)) return;

    e.preventDefault?.();
    e.stopPropagation?.();
    e.stopImmediatePropagation?.();
  };

  for (const type of guardedEvents) {
    document.addEventListener(type, block, {
      capture: true,
      passive: false,
    });
  }
}

function armCalendarModalInputGuard(ms = 260) {
  calendarModalInputGuardUntil = Math.max(
    calendarModalInputGuardUntil,
    performance.now() + ms
  );
}

function closeKnownIconPickerModal() {
  /*
    icon-picker.js hört auf dieses Event und schließt sich UI-only
    (fromHistory) — History-Einträge verwaltet der Aufrufer.

    Niemals ein synthetisches Escape-KeyboardEvent dispatchen:
    handleGlobalKey (main.js) interpretiert Escape surface-abhängig als
    Navigation. Im gedockten Chat hat genau das die aktive Konversation
    geschlossen (Emoji-Panel zu -> popstate -> closeCalendar -> "Escape"
    -> zurück zur Raumliste).
  */
  window.dispatchEvent(new CustomEvent('yanta-close-icon-picker'));

  /*
    Fallback for common modal class names.
    Keep this deliberately narrow so we do not hide the calendar event editor.
  */
  document
    .querySelectorAll([
      '.yanta-icon-picker-modal',
      '.icon-picker-modal',
      '[data-icon-picker-modal]',
      '[data-lucide-icon-picker-modal]',
    ].join(','))
    .forEach((node) => {
      if ('hidden' in node) node.hidden = true;
      else node.style.display = 'none';
    });
}

async function openCalendarAppearancePicker(options = {}, {
  fromHistory = false,
} = {}) {
  lastCalendarAppearancePickerOptions = options;

  registerCalendarFullscreenModalRoutes();

  openCalendarOverlayState(
    CALENDAR_OVERLAY_IDS.APPEARANCE_PICKER,
    {},
    {
      fromHistory,
    }
  );

  const { openIconPicker } = await import('./icon-picker.js');

  openIconPicker(options);

  armCalendarModalInputGuard();
}

function registerCalendarFullscreenModalRoutes() {
  if (calendarFullscreenOverlaysRegistered) return;
  calendarFullscreenOverlaysRegistered = true;

  registerOverlayRoute(CALENDAR_OVERLAY_IDS.DATETIME_PICKER, {
    open: () => {
      if (!lastCalendarDateTimePickerOptions) return;

      openCalendarDateTimePicker({
        ...lastCalendarDateTimePickerOptions,
        fromHistory: true,
      });
    },

    close: () => {
      closeCalendarDateTimePicker({
        fromHistory: true,
      });
    },

    isOpen: () => calendarNodeIsOpen(calendarDateTimePickerModal),
  });

  registerOverlayRoute(CALENDAR_OVERLAY_IDS.CATEGORIES, {
    open: () => {
      renderCategoriesModal({
        fromHistory: true,
      });
    },

    close: () => {
      closeCategoriesModal({
        fromHistory: true,
      });
    },

    isOpen: () => calendarNodeIsOpen(categoriesModal),
  });

  registerOverlayRoute(CALENDAR_OVERLAY_IDS.SOURCES, {
    open: () => {
      renderCalendarSourcesModal({
        fromHistory: true,
      });
    },

    close: () => {
      closeCalendarSourcesModal({
        fromHistory: true,
      });
    },

    isOpen: () => calendarNodeIsOpen(calendarSourcesModal),
  });

  registerOverlayRoute(CALENDAR_OVERLAY_IDS.APPEARANCE_PICKER, {
    open: async () => {
      if (!lastCalendarAppearancePickerOptions) return;

      await openCalendarAppearancePicker(lastCalendarAppearancePickerOptions, {
        fromHistory: true,
      });
    },

    close: () => {
      closeKnownIconPickerModal();
    },

    isOpen: () => {
      return !!document.querySelector([
        '.yanta-icon-picker-modal:not([hidden])',
        '.icon-picker-modal:not([hidden])',
        '[data-icon-picker-modal]:not([hidden])',
        '[data-lucide-icon-picker-modal]:not([hidden])',
      ].join(','));
    },
  });
}

function calendarEventEditorIsOpen() {
  return !!eventModal && eventModal.hidden === false;
}

function registerCalendarEventOverlayRoute() {
  if (calendarEventOverlayRegistered) return;

  calendarEventOverlayRegistered = true;

  registerOverlayRoute(CALENDAR_OVERLAY_IDS.EVENT_EDITOR, {
    open: ({ data, state } = {}) => {
      const eventId =
        data?.eventId ||
        state?.eventId ||
        '';

      const input =
        data?.input ||
        state?.input ||
        null;

      if (eventId) {
        openEventEditor({
          id: eventId,
          _fromHistory: true,
        });

        return;
      }

      if (input && typeof input === 'object') {
        openEventEditor({
          ...input,
          _fromHistory: true,
        });
      }
    },

    close: () => {
      closeEventModal({
        fromHistory: true,
      });
    },

    isOpen: calendarEventEditorIsOpen,
  });
}

let calendarMode = 'surface'; // 'surface' | 'pane'
let calendarOriginalParent = null;

let calendarHydrated = false;
let renderScheduled = false;
let batchDepth = 0;

let calendarResizeObserver = null;
let calendarResizeScheduled = false;
let lastCalendarHeight = 0;

let calendarThemePaintScheduled = false;
let lastThemeSignature = '';

const CALENDAR_MOBILE_MQ = window.matchMedia('(max-width: 880px)');

let lastCalendarMobileMode = null;

let smoothCalendarNavInstalled = false;
let calendarSwipeInstalled = false;
let calendarNavAnimating = false;

let calendarExternalEventDragInstalled = false;
let calendarExternalEventDrag = null;
let calendarExternalEventSuppressClickUntil = 0;

let calendarSwipeCache = null;
let calendarSwipeCacheBuilding = null;
let calendarSwipePrewarmScheduled = false;
let calendarSwipeDataVersion = 0;

let calendarSwipePointer = null;
let calendarSwipeToken = 0;
let calendarInteractiveSwipeState = null;

let calendarReturnSurface = 'note';
/*
  Mobile Tap-Navigation:
  Tap auf Tag/Event in Monats-/Wochenansicht öffnet die Tagesansicht.
  Dieser Wechsel ist transient und darf state.currentCalendarView
  (= View beim nächsten Öffnen) NICHT überschreiben.
*/
let calendarTransientDayView = false;

/*
  Wohin Back aus der transienten Tagesansicht zurückführt
  (Monat/Woche + damals sichtbarer Zeitraum).
*/
let calendarDayViewReturn = null;
let calendarDayViewRouteRegistered = false;

function calendarMobileTapShouldOpenDay() {
  if (!calendarMobile()) return false;
  const viewType = fc?.view?.type || '';
  return viewType === 'dayGridMonth' || viewType === 'timeGridWeek';
}

function registerCalendarDayViewRoute() {
  if (calendarDayViewRouteRegistered) return;

  calendarDayViewRouteRegistered = true;

  registerOverlayRoute(CALENDAR_OVERLAY_IDS.DAY_VIEW, {
    // Vorwärts-Navigation (Browser-Forward) stellt die Tagesansicht wieder her.
    open: ({ data } = {}) => {
      if (!fc || !data?.dateISO) return;

      openCalendarDayViewAt(new Date(data.dateISO), {
        fromHistory: true,
        returnTo: {
          view: data.returnView || null,
          dateISO: data.returnDateISO || null,
        },
      });
    },

    close: () => {
      exitCalendarTransientDayView();
    },

    isOpen: () =>
      calendarTransientDayView &&
      fc?.view?.type === 'timeGridDay',
  });
}

/**
 * Mobile Tap-Navigation Monat/Woche -> Tag.
 *
 * Die Tagesansicht ist ein eigener History-Eintrag (overlay-history):
 * Geräte-/Browser-Back führt zurück zur Ausgangsansicht statt aus dem
 * Kalender heraus.
 */
function openCalendarDayViewAt(dateLike, {
  fromHistory = false,
  returnTo = null,
} = {}) {
  if (!fc) return;

  const d = dateLikeToLocalDate(dateLike) || new Date();

  registerCalendarDayViewRoute();

  const returnView = returnTo?.view || fc.view?.type || null;
  const returnDateISO =
    returnTo?.dateISO ||
    (fc.view?.currentStart || fc.getDate?.())?.toISOString?.() ||
    null;

  calendarDayViewReturn = {
    view: returnView,
    dateISO: returnDateISO,
  };

  /*
    Nur im Fullscreen-Kalender einen History-Eintrag anlegen. In der
    Side-Pane wäre ein Overlay-Eintrag über der eigentlichen App-Route
    (Note/Dashboard) irreführend.
  */
  if (
    !fromHistory &&
    calendarMode !== 'pane' &&
    overlayIdFromState() !== CALENDAR_OVERLAY_IDS.DAY_VIEW
  ) {
    pushOverlayState(CALENDAR_OVERLAY_IDS.DAY_VIEW, {
      dateISO: d.toISOString(),
      returnView,
      returnDateISO,
    });
  }

  calendarTransientDayView = true;
  try {
    fc.changeView('timeGridDay', d);
  } catch {}
  setCalendarToolbarView('timeGridDay');
  invalidateCalendarSwipeCache();
  scheduleCalendarResize({ render: true });
}

/*
 * UI-only Rücksprung aus der transienten Tagesansicht (History-Einträge
 * verwaltet der Aufrufer bzw. der Overlay-Router).
 */
function exitCalendarTransientDayView() {
  if (!fc || !calendarTransientDayView) return;

  const ret = calendarDayViewReturn;

  calendarDayViewReturn = null;
  calendarTransientDayView = false;

  const fallbackView =
    state.currentCalendarView && state.currentCalendarView !== 'timeGridDay'
      ? state.currentCalendarView
      : 'dayGridMonth';

  const view =
    ret?.view && ret.view !== 'timeGridDay'
      ? ret.view
      : fallbackView;

  const date = ret?.dateISO ? new Date(ret.dateISO) : undefined;

  try {
    fc.changeView(view, date);
  } catch {}
  setCalendarToolbarView(view);
  invalidateCalendarSwipeCache();
  scheduleCalendarResize({ render: true });
}

function calendarMobile() {
  return CALENDAR_MOBILE_MQ.matches;
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
}

// ============================================================
// Native YANTA calendar chrome / routing / pane mode
// ============================================================


function calendarToolbarEl() {
  if (calendarMode === 'pane') {
    return document.querySelector('.yanta-calendar-side-pane .yanta-calendar-topbar') || null;
  }

  return $('calendarSurface')?.querySelector('.yanta-calendar-topbar') || null;
}

const CALENDAR_VIEW_BUTTONS = Object.freeze([
  {
    type: 'dayGridMonth',
    get label() { return i18n('calendarWidget.viewLabels.month'); },
    icon: 'calendar-days',
  },
  {
    type: 'timeGridWeek',
    get label() { return i18n('calendarWidget.viewLabels.week'); },
    icon: 'calendar-range',
  },
  {
    type: 'timeGridDay',
    get label() { return i18n('calendarWidget.viewLabels.day'); },
    icon: 'dynamic-calendar-day',
  },
  {
    type: 'listWeek',
    get label() { return i18n('calendarWidget.viewLabels.list'); },
    icon: 'list',
  },
]);

function calendarViewButtonIcon(icon, size = 18) {
  if (icon === 'dynamic-calendar-day') {
    return lucideCalendarDay(size);
  }

  return lucide(icon, size);
}

function calendarViewMeta(viewType = '') {
  return CALENDAR_VIEW_BUTTONS.find((view) => view.type === viewType) ||
    CALENDAR_VIEW_BUTTONS[0];
}

function calendarViewIndex(viewType = '') {
  return Math.max(
    0,
    CALENDAR_VIEW_BUTTONS.findIndex((view) => view.type === viewType)
  );
}

function calendarViewButtonsHtml(activeView = '') {
  const active = calendarViewMeta(activeView);
  const activeIndex = calendarViewIndex(active.type);

  return `
    <div
      class="text-input yanta-calendar-view-select yanta-calendar-view-buttons"
      data-cal-view-group
      role="group"
      aria-label="${escapeAttr(i18n('calendar.toolbar.view'))}"
      style="--active-index:${activeIndex}">
      <button
        type="button"
        class="yanta-calendar-view-current"
        data-cal-view-current
        title="${escapeAttr(active.label)}"
        aria-label="${escapeAttr(i18n('calendar.toolbar.viewCurrent', { view: active.label }))}"
        aria-haspopup="listbox"
        aria-expanded="false">
        ${calendarViewButtonIcon(active.icon, 18)}
      </button>

      <div
        class="yanta-calendar-view-menu"
        data-cal-view-menu
        role="listbox"
        aria-label="${escapeAttr(i18n('calendar.toolbar.viewOptions'))}">
        ${CALENDAR_VIEW_BUTTONS.map((view) => `
          <button
            type="button"
            role="option"
            class="${view.type === active.type ? 'active' : ''}"
            data-cal-view-btn="${escapeAttr(view.type)}"
            title="${escapeAttr(view.label)}"
            aria-label="${escapeAttr(view.label)}"
            aria-selected="${view.type === active.type ? 'true' : 'false'}"
            aria-pressed="${view.type === active.type ? 'true' : 'false'}">
            ${calendarViewButtonIcon(view.icon, 18)}
          </button>
        `).join('')}
      </div>
    </div>
  `;
}

function setCalendarToolbarTitle(title = '') {
  const el = calendarToolbarEl()?.querySelector('[data-cal-title]');
  if (el) el.textContent = title || fc?.view?.title || i18n('calendarWidget.title');
}

function setCalendarToolbarView(viewType = '') {
  const bar = calendarToolbarEl();
  if (!bar || !viewType) return;

  const active = calendarViewMeta(viewType);
  const activeIndex = calendarViewIndex(active.type);
  const group = bar.querySelector('[data-cal-view-group]');
  const current = bar.querySelector('[data-cal-view-current]');

  if (group) {
    group.style.setProperty('--active-index', String(activeIndex));
  }

  if (current) {
    current.innerHTML = calendarViewButtonIcon(active.icon, 18);
    current.title = active.label;
    current.setAttribute('aria-label', i18n('calendar.toolbar.viewCurrent', { view: active.label }));
  }

  const legacySelect = bar.querySelector('[data-cal-view]');
  if (legacySelect) {
    legacySelect.value = active.type;
  }

  bar.querySelectorAll('[data-cal-view-btn]').forEach((btn) => {
    const isActive = btn.dataset.calViewBtn === active.type;

    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
}

function openCalendarMenu(anchor) {
  if (!anchor) return;

  const r = anchor.getBoundingClientRect();

  // The way to the cycle overview, whether or not its line is shown, and
  // a quick look at (or away from) the cycle in the calendar.
  const cycleCat = [...state.calendarCategories.values()].find((c) => c?.cycle && c.visible !== false);
  const cycleItems = cycleCat ? [
    {
      label: i18n('cycle.menu.open'),
      icon: 'droplet',
      action: () => openCyclePanelFor(cycleCat.id),
    },
    {
      label: cycleLayer?.showing ? i18n('cycle.menu.hide') : i18n('cycle.menu.show'),
      icon: cycleLayer?.showing ? 'eye-off' : 'eye',
      action: () => {
        cycleLayerOverride = cycleLayer?.showing ? 'hide' : 'show';
        refreshCycleLayer();
      },
    },
    'hr',
  ] : [];

  const inboxItems = inboxCount() ? [{
    label: i18n('invite.inboxTitle'),
    icon: 'mail',
    action: () => openInvitations(),
  }, 'hr'] : [];

  showMenu(r.left, r.bottom + 6, [
    ...inboxItems,
    ...cycleItems,
    {
      label: i18n('calendarList.title'),
      icon: 'calendar-fold',
      action: renderCategoriesModal,
    },
    {
      label: i18n('calendarList.importFile'),
      icon: 'calendar-arrow-up',
      action: openCalendarImportPicker,
    },
    'hr',
    {
      label: i18n('calendarList.exportAllIcs'),
      icon: 'calendar-arrow-down',
      action: () => {
        exportEventsAsIcs(currentEventsForCategory(null), {
          filename: 'yanta-calendar.ics',
          calendarName: 'YANTA',
        });
      },
    },
    {
      label: i18n('calendarList.exportAllJson'),
      icon: 'calendar-arrow-down',
      action: () => {
        exportCalendarJson({
          filename: 'yanta-calendar.calendar.json',
        });
      },
    },
  ]);
}

function closeCalendarViaHistory() {
  if (calendarMode === 'pane') {
    closeCalendarPane();
    return;
  }

  const targetSurface = calendarReturnSurface || 'note';

  closeCalendar({
    surface: targetSurface,
  });

  if (history.state?.surface === 'calendar') {
    history.back();
    return;
  }
}

function renderCalendarTopbar() {
  const bar = calendarToolbarEl();
  if (!bar) return;

  const activeView =
    fc?.view?.type ||
    state.currentCalendarView ||
    'dayGridMonth';

  bar.innerHTML = `
    <button class="icon-btn" data-cal-nav="prev" title="${escapeAttr(i18n('calendarWidget.previous'))}">
      ${lucide('chevron-left', 18)}
    </button>

    <button class="btn" data-cal-nav="today" title="${escapeAttr(i18n('calendarWidget.today'))}">${escapeHtml(i18n('calendarWidget.today'))}</button>

    <button class="icon-btn" data-cal-nav="next" title="${escapeAttr(i18n('calendarWidget.next'))}">
      ${lucide('chevron-right', 18)}
    </button>

    <div class="yanta-calendar-title" data-cal-title>
      ${escapeHtml(fc?.view?.title || i18n('calendarWidget.title'))}
    </div>

    <span class="grow"></span>

    <button class="icon-btn yanta-calendar-add" data-cal-add title="${escapeAttr(i18n('calendar.editor.newTitle'))}" aria-label="${escapeAttr(i18n('calendar.editor.newTitle'))}">
      ${lucide('plus', 18)}
    </button>

    <button class="icon-btn yi-toolbar" data-cal-inbox hidden title="${escapeAttr(i18n('invite.inboxTitle'))}" aria-label="${escapeAttr(i18n('invite.inboxTitle'))}">
      ${lucide('mail', 18)}
    </button>

    <button class="icon-btn yanta-calendar-feed-chip" data-cal-feed title="${escapeAttr(i18n('calendarShare.title'))}" aria-label="${escapeAttr(i18n('calendarShare.title'))}">
      ${lucide('users', 18)}
      <span class="yanta-calendar-feed-badge" data-cal-feed-count hidden></span>
    </button>

    <button
      class="icon-btn ${calendarFindTimeActive ? 'active' : ''}"
      data-cal-findtime
      title="${escapeAttr(i18n('calendar.toolbar.findTime'))}"
      aria-pressed="${calendarFindTimeActive ? 'true' : 'false'}">
      ${lucide('clock', 18)}
    </button>

    ${calendarViewButtonsHtml(activeView)}

    <button class="icon-btn" data-cal-menu title="${escapeAttr(i18n('calendar.toolbar.menu'))}">
      ${lucide('more-vertical', 18)}
    </button>

    <button class="icon-btn" data-cal-close title="${escapeAttr(calendarMode === 'pane' ? i18n('calendar.toolbar.closePane') : i18n('calendar.toolbar.close'))}">
      ${lucide('x', 18)}
    </button>
  `;

  setCalendarToolbarView(activeView);

  bar.querySelector('[data-cal-nav="prev"]')?.addEventListener('click', () => {
    smoothCalendarNavigate('prev');
  });

  bar.querySelector('[data-cal-nav="next"]')?.addEventListener('click', () => {
    smoothCalendarNavigate('next');
  });

  bar.querySelector('[data-cal-nav="today"]')?.addEventListener('click', () => {
    if (!fc) return;

    fc.today();

    invalidateCalendarSwipeCache();
    scheduleCalendarResize({ render: true });
  });

  const viewGroup = bar.querySelector('[data-cal-view-group]');
  const currentViewButton = bar.querySelector('[data-cal-view-current]');

  const closeViewMenu = () => {
    viewGroup?.classList.remove('open');
    currentViewButton?.setAttribute('aria-expanded', 'false');
  };

  const openViewMenu = () => {
    viewGroup?.classList.add('open');
    currentViewButton?.setAttribute('aria-expanded', 'true');

    const onOutsideClick = (event) => {
      if (viewGroup?.contains(event.target)) return;

      closeViewMenu();
      document.removeEventListener('click', onOutsideClick, true);
    };

    requestAnimationFrame(() => {
      document.addEventListener('click', onOutsideClick, true);
    });
  };

  currentViewButton?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (viewGroup?.classList.contains('open')) {
      closeViewMenu();
    } else {
      openViewMenu();
    }
  });

  currentViewButton?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;

    e.preventDefault();

    if (viewGroup?.classList.contains('open')) {
      closeViewMenu();
    } else {
      openViewMenu();
    }
  });

  viewGroup?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeViewMenu();
      currentViewButton?.focus();
    }
  });

  bar.querySelectorAll('[data-cal-view-btn]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();

      if (!fc) return;
      const nextView = btn.dataset.calViewBtn;
      if (!nextView) return;
      /*
        Expliziter View-Wechsel = echte Nutzer-Präferenz.
        Auch wenn zuvor transient in die Tagesansicht navigiert wurde.
        Deren History-Eintrag wird dabei durch die normale Kalender-Route
        ersetzt — Back soll danach den Kalender verlassen, nicht die
        verworfene Tagesansicht wiederherstellen.
      */
      if (overlayIdFromState() === CALENDAR_OVERLAY_IDS.DAY_VIEW) {
        replaceCalendarHistory();
      }
      calendarTransientDayView = false;
      calendarDayViewReturn = null;
      state.currentCalendarView = nextView;
      if (nextView !== fc.view?.type) {
        fc.changeView(nextView);

        setCalendarToolbarView(nextView);

        invalidateCalendarSwipeCache();
        scheduleCalendarResize({ render: true });
      }

      closeViewMenu();
    });
  });

  bar.querySelector('[data-cal-menu]')?.addEventListener('click', (e) => {
    openCalendarMenu(e.currentTarget);
  });

  // A new event: on the day shown when that is not this month, else now.
  bar.querySelector('[data-cal-add]')?.addEventListener('click', () => {
    const now = new Date();
    const view = fc?.view;
    const inView = view && now >= view.activeStart && now < view.activeEnd;
    if (inView || !view) return openNewCalendarEvent({});
    const start = new Date(view.currentStart);
    start.setHours(9, 0, 0, 0);
    openNewCalendarEvent({ start: start.toISOString() });
  });

  bar.querySelector('[data-cal-findtime]')?.addEventListener('click', () => {
    toggleCalendarFindTime();
  });

  bar.querySelector('[data-cal-feed]')?.addEventListener('click', async (e) => {
    const anchor = e.currentTarget;
    const { openCalendarSharePanel } = await import('./spaces/calendar-share-panel.js');
    await openCalendarSharePanel(anchor);
  });

  refreshCalendarFeedChip();
  refreshCalendarShareIntroBanner();
  renderInboxBadge();

  bar.querySelector('[data-cal-close]')?.addEventListener('click', closeCalendarViaHistory);
}

// ============================================================
// "Shared with you" intro banner
//
// A calendar that was joined (through a link, or by accepting an
// invitation) is suddenly among the own ones. This banner spells it out —
// who shared which calendar — and is dismissed per space so it greets once
// instead of nagging.
// ============================================================

const CAL_SHARE_INTRO_DISMISSED_KEY = 'calendar.shareIntro.dismissed.v1';
let calShareIntroDismissed = null; // Set<spaceId>, lazily hydrated

async function loadCalShareIntroDismissed() {
  if (calShareIntroDismissed) return calShareIntroDismissed;

  const raw = await store.settings
    .get(CAL_SHARE_INTRO_DISMISSED_KEY, [])
    .catch(() => []);

  calShareIntroDismissed = new Set(Array.isArray(raw) ? raw : []);
  return calShareIntroDismissed;
}

function persistCalShareIntroDismissed() {
  if (!calShareIntroDismissed) return;

  store.settings
    .set(CAL_SHARE_INTRO_DISMISSED_KEY, [...calShareIntroDismissed])
    .catch(() => {});
}

/** A name for whoever shared a space; older records carry a chat ID. */
function friendlySharerName(invitedBy) {
  return String(invitedBy || '').replace(/^@([^:]+):.*$/, '$1') || i18n('calendarShare.someone');
}

/** Calendars mounted from someone else's share (recipient side only). */
function mountedCalendarInvites() {
  const out = [];

  for (const session of state.spaces.values()) {
    if (session.sourceType !== 'calendar' || session.role === 'owner') continue;

    const categoryId = session.record?.categoryId || '';
    const cat = categoryId ? state.calendarCategories.get(categoryId) : null;

    out.push({
      spaceId: session.spaceId,
      name: cat ? calendarCategoryLabel(cat) : session.record?.title || i18n('calendarShare.untitled'),
      sharer: sharedOwnerNames.get(categoryId) || friendlySharerName(session.record?.invitedBy || ''),
      role: session.role,
    });
  }

  return out;
}

function renderCalendarShareIntroBanner() {
  const bar = calendarToolbarEl();
  const shell = bar?.parentElement;
  if (!shell) return;

  shell.querySelector(':scope > .yanta-calendar-share-intro')?.remove();

  const dismissed = calShareIntroDismissed || new Set();
  const invites = mountedCalendarInvites().filter((inv) => !dismissed.has(inv.spaceId));
  if (!invites.length) return;

  const banner = document.createElement('div');
  banner.className = 'yanta-calendar-share-intro';

  banner.innerHTML = invites.map((inv) => `
    <div class="yanta-calendar-share-intro-row" data-space-id="${escapeAttr(inv.spaceId)}">
      ${lucide('users', 15)}
      <span class="yanta-calendar-share-intro-text">
        ${i18n(inv.role === 'write' ? 'calendar.shareIntro.canEdit' : 'calendar.shareIntro.viewOnly', { sharer: `<strong>${escapeHtml(inv.sharer)}</strong>`, name: escapeHtml(inv.name) })}
      </span>
      <button class="icon-btn" data-share-intro-dismiss title="${escapeAttr(i18n('calendar.shareIntro.dismiss'))}">${lucide('x', 15)}</button>
    </div>
  `).join('');

  banner.addEventListener('click', async (e) => {
    const btn = e.target.closest?.('[data-share-intro-dismiss]');
    if (!btn) return;

    const row = btn.closest('[data-space-id]');
    const spaceId = row?.dataset.spaceId;
    if (!spaceId) return;

    (await loadCalShareIntroDismissed()).add(spaceId);
    persistCalShareIntroDismissed();

    row.remove();
    if (!banner.querySelector('[data-space-id]')) banner.remove();
  });

  // Directly under the toolbar, above the calendar grid.
  bar.insertAdjacentElement('afterend', banner);
}

function refreshCalendarShareIntroBanner() {
  loadCalShareIntroDismissed()
    .then(() => renderCalendarShareIntroBanner())
    .catch(() => renderCalendarShareIntroBanner());
}

// ============================================================
// Shared-calendar change feed ("what happened while I was away")
// ============================================================

async function calendarFeedSummary() {
  const bridges = calendarBridges();

  let unseen = 0;
  const sections = [];

  for (const bridge of bridges) {
    const [feed, count] = await Promise.all([
      calendarFeedFor(bridge.spaceId),
      unseenCalendarFeedCount(bridge.spaceId),
    ]);

    unseen += count;

    if (feed.entries.length) {
      sections.push({
        bridge,
        name: state.calendarCategories.get(bridge.categoryId)?.name || i18n('calendarShare.untitled'),
        entries: groupCalendarFeed([...feed.entries].reverse()).slice(0, 12),
        lastSeenAt: feed.lastSeenAt,
      });
    }
  }

  return { unseen, sections };
}

async function refreshCalendarFeedChip() {
  const chip = calendarToolbarEl()?.querySelector('[data-cal-feed]');
  if (!chip) return;

  const { unseen } = await calendarFeedSummary();

  // Always there: who a calendar is shared with, what changed, whether
  // it is in sync — and, on a device where a share cannot be opened, why.
  chip.hidden = false;

  const countEl = chip.querySelector('[data-cal-feed-count]');
  if (countEl) {
    countEl.textContent = unseen ? (unseen > 9 ? '9+' : String(unseen)) : '';
    countEl.hidden = !unseen;
  }
}

let calendarFeedPopover = null;

function closeCalendarFeedPopover() {
  calendarFeedPopover?.remove();
  calendarFeedPopover = null;
}

async function openCalendarFeedPopover(anchor) {
  if (calendarFeedPopover) {
    closeCalendarFeedPopover();
    return;
  }

  const { sections } = await calendarFeedSummary();

  const pop = document.createElement('div');
  pop.className = 'yanta-calendar-feed-popover';

  pop.innerHTML = sections.length
    ? sections.map((section) => `
        <div class="yanta-calendar-feed-section">
          <div class="yanta-calendar-feed-title">
            ${lucide('users', 13)} ${escapeHtml(section.name)}
          </div>
          ${section.entries.map((entry) => `
            <button class="yanta-calendar-feed-entry ${entry.ts > section.lastSeenAt ? 'is-new' : ''}" data-feed-event-id="${escapeAttr(entry.eventId || '')}">
              <span class="yanta-calendar-feed-entry-main">
                ${calendarChangeLine(entry, `<strong>${escapeHtml(entry.actor || i18n('calendarShare.someone'))}</strong>`, escapeHtml(entry.title || i18n('calendarWidget.untitledEvent')))}
              </span>
              <small>${escapeHtml(formatCalendarDateTime(new Date(entry.ts).toISOString(), { editor: true }))}</small>
            </button>
          `).join('')}
        </div>
      `).join('')
    : `<div class="yanta-calendar-feed-empty">${escapeHtml(i18n('calendarShare.noChanges'))}</div>`;

  document.body.append(pop);
  calendarFeedPopover = pop;

  const r = anchor.getBoundingClientRect();
  pop.style.top = `${r.bottom + 6}px`;
  pop.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;

  pop.addEventListener('click', (e) => {
    const entryBtn = e.target.closest?.('[data-feed-event-id]');
    const eventId = entryBtn?.dataset.feedEventId;

    if (eventId && state.calendarEvents.has(eventId)) {
      closeCalendarFeedPopover();
      openCalendarEvent(eventId);
    }
  });

  const onOutside = (e) => {
    if (pop.contains(e.target) || anchor.contains(e.target)) return;
    closeCalendarFeedPopover();
    document.removeEventListener('click', onOutside, true);
  };

  requestAnimationFrame(() => {
    document.addEventListener('click', onOutside, true);
  });

  // Opening the digest counts as reading it.
  for (const section of sections) {
    markCalendarFeedSeen(section.bridge.spaceId).catch(() => {});
  }

  requestAnimationFrame(() => {
    refreshCalendarFeedChip();
  });
}

export function openCalendarPane() {
  const calendarEl = $('calendar');

  if (!calendarEl) return;

  if (calendarMobile()) {
    openCalendar({ push: true });
    return;
  }

  closeCalendar({ surface: 'note' });

  calendarOriginalParent ||= calendarEl.parentElement;

  const body = openSidePane({
    kind: 'calendar',
    title: i18n('calendarWidget.title'),
    icon: 'calendar-days',
    className: 'yanta-calendar-side-pane',
    onClose: () => {
      const cal = $('calendar');

      if (calendarOriginalParent && cal && cal.parentElement !== calendarOriginalParent) {
        calendarOriginalParent.append(cal);
      }

      calendarMode = 'surface';

      requestAnimationFrame(() => {
        renderCalendarTopbar();
        fc?.updateSize?.();
      });
    },
  });

  if (!body) return;

  body.innerHTML = `
    <div class="yanta-calendar-pane-body">
      <div class="yanta-calendar-topbar"></div>
      <div class="yanta-calendar-pane-calendar-host"></div>
    </div>
  `;

  body
    .querySelector('.yanta-calendar-pane-calendar-host')
    ?.append(calendarEl);

  calendarMode = 'pane';

  if (!calendarHydrated) {
    hydrateCalendarStateFromVault();
  }

  renderCalendarTopbar();

  withFullCalendar(() => {
    if (calendarMode !== 'pane') return;

    if (!fc) {
      setupCalendar();
    }

    renderCalendarTopbar();

    applyCalendarThemeIfChanged();
    applyCalendarThemeToDom();

    resizeCalendarNow({ render: true });

    requestAnimationFrame(() => {
      resizeCalendarNow();
      fc?.updateSize?.();
      applyMountedCalendarEventsTheme();
      scheduleCalendarSwipePrewarm();
    });
  });
}

export function closeCalendarPane({ silent = false } = {}) {
  if (!isSidePaneOpen('calendar')) return;

  closeSidePane({ silent });
}

// ============================================================
// Basic helpers
// ============================================================

function now() {
  return Date.now();
}

function cssVar(name, fallback = '') {
  try {
    return getComputedStyle(document.documentElement)
      .getPropertyValue(name)
      .trim() || fallback;
  } catch {
    return fallback;
  }
}

function resolveCssColor(color, fallback = '#6ea8fe') {
  const raw = String(color || '').trim();

  if (!raw) return fallback;

  if (raw.startsWith('var(')) {
    const m = raw.match(/var\((--[^,\s)]+)(?:,\s*([^)]+))?\)/);

    if (m) {
      return cssVar(m[1], m[2] || fallback);
    }
  }

  try {
    const canvas = resolveCssColor._canvas ||
      (resolveCssColor._canvas = document.createElement('canvas'));

    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#000000';
    ctx.fillStyle = raw;

    return ctx.fillStyle || fallback;
  } catch {
    return fallback;
  }
}

function rgbFromCssColor(color) {
  const resolved = resolveCssColor(color, '#6ea8fe');

  if (/^#[0-9a-f]{6}$/i.test(resolved)) {
    return {
      r: parseInt(resolved.slice(1, 3), 16),
      g: parseInt(resolved.slice(3, 5), 16),
      b: parseInt(resolved.slice(5, 7), 16),
    };
  }

  if (/^#[0-9a-f]{3}$/i.test(resolved)) {
    return {
      r: parseInt(resolved[1] + resolved[1], 16),
      g: parseInt(resolved[2] + resolved[2], 16),
      b: parseInt(resolved[3] + resolved[3], 16),
    };
  }

  const m = resolved.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/i);

  if (m) {
    return {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3]),
    };
  }

  return {
    r: 110,
    g: 168,
    b: 254,
  };
}

function relativeLuminance({ r, g, b }) {
  const channel = (v) => {
    const x = v / 255;

    return x <= 0.03928
      ? x / 12.92
      : Math.pow((x + 0.055) / 1.055, 2.4);
  };

  return (
    0.2126 * channel(r) +
    0.7152 * channel(g) +
    0.0722 * channel(b)
  );
}

function readableTextColor(backgroundColor) {
  const lum = relativeLuminance(rgbFromCssColor(backgroundColor));

  return lum > 0.52
    ? '#111827'
    : '#ffffff';
}

function defaultEventColorForCategory(cat) {
  const accent = cssVar('--accent', '#6ea8fe');
  const color = String(cat?.color || '').trim().toLowerCase();

  // Alle Kategorien, die noch YANTA-MVP-Blau haben, folgen dem aktuellen Accent.
  // So sehen importierte Kategorien direkt theme-nativ aus.
  if (!color || color === '#6ea8fe' || color === 'rgb(110, 168, 254)' || color === 'var(--accent)') {
    return accent;
  }

  return cat.color || accent;
}

function linkedNoteForEvent(ev) {
  return ev?.noteId ? state.notes.get(ev.noteId) : null;
}

function linkedNoteMetaForId(noteId) {
  if (!noteId) return null;

  return (
    state.notes.get(noteId) ||
    vaultNotesMap().get(noteId) ||
    null
  );
}

async function ensureLinkedNoteAvailable(noteId) {
  const id = String(noteId || '').trim();
  if (!id) return null;

  const existing = state.notes.get(id);
  if (existing) return existing;

  const raw = vaultNotesMap().get(id);

  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const note = safeJsonClone({
    ...raw,
    id: raw.id || id,
    title: raw.title || 'Untitled',
    type: raw.type || 'markdown',
    folderId: raw.folderId || null,
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    pinned: !!raw.pinned,
    created: Number(raw.created || Date.now()),
    updated: Number(raw.updated || raw.created || Date.now()),
  });

  state.notes.set(id, note);

  try {
    await store.notes.put(safeJsonClone(note));
  } catch {}

  try {
    rebuildWikilinkIndex();
  } catch {}

  try {
    renderTree();
  } catch {}

  return note;
}

function calendarIconForEvent(ev) {
  const note = linkedNoteForEvent(ev);

  return (
    note?.icon ||
    ev?.icon ||
    'calendar-days'
  );
}

function calendarEventColors(ev) {
  const note = linkedNoteForEvent(ev);
  const cat = categoryForEvent(ev);

  const rawColor =
    note?.color ||
    ev?.color ||
    defaultEventColorForCategory(cat);

  const background = resolveCssColor(rawColor, cssVar('--accent', '#6ea8fe'));

  return {
    background,
    border: background,
    text: readableTextColor(background),
  };
}

function calendarEventAttachmentColor(ev) {
  const note = ev?.noteId
    ? state.notes.get(ev.noteId)
    : null;

  const cat = categoryForEvent(ev);

  /*
    Virtuelle Event-Card in einer Note:
    - Wenn die Note eine eigene Farbe hat, soll die Card zur Note passen.
    - Sonst Event-Farbe.
    - Sonst Kategorie-Farbe.
    - Sonst Accent-Fallback.
  */
  const rawColor = String(
    note?.color ||
    ev?.color ||
    cat?.color ||
    ''
  ).trim();

  return resolveCssColor(
    rawColor,
    cssVar('--accent', '#6ea8fe')
  );
}

function calendarThemeVars() {
  return {
    '--fc-page-bg-color': cssVar('--bg-elev', '#1c1c1c'),
    '--fc-neutral-bg-color': cssVar('--bg-elev-2', '#242424'),
    '--fc-neutral-text-color': cssVar('--text-dim', '#9a9794'),
    '--fc-border-color': cssVar('--border', '#333333'),

    '--fc-button-text-color': cssVar('--text', '#e8e6e3'),
    '--fc-button-bg-color': cssVar('--bg-elev-2', '#242424'),
    '--fc-button-border-color': cssVar('--border', '#333333'),
    '--fc-button-hover-bg-color': cssVar('--bg-elev-3', '#2e2e2e'),
    '--fc-button-hover-border-color': cssVar('--border-strong', '#454545'),
    '--fc-button-active-bg-color': cssVar('--accent', '#6ea8fe'),
    '--fc-button-active-border-color': cssVar('--accent', '#6ea8fe'),

    '--fc-event-bg-color': cssVar('--accent', '#6ea8fe'),
    '--fc-event-border-color': cssVar('--accent', '#6ea8fe'),
    '--fc-event-text-color': readableTextColor(cssVar('--accent', '#6ea8fe')),

    '--fc-event-selected-overlay-color': 'color-mix(in srgb, var(--accent) 24%, transparent)',
    '--fc-more-link-bg-color': cssVar('--bg-elev-3', '#2e2e2e'),
    '--fc-more-link-text-color': cssVar('--accent', '#6ea8fe'),

    '--fc-non-business-color': 'color-mix(in srgb, var(--text-faint) 10%, transparent)',
    '--fc-bg-event-color': cssVar('--accent-2', '#a78bfa'),
    '--fc-bg-event-opacity': '0.22',
    '--fc-highlight-color': 'color-mix(in srgb, var(--accent) 22%, transparent)',
    '--fc-today-bg-color': 'color-mix(in srgb, var(--accent) 13%, transparent)',
    '--fc-now-indicator-color': cssVar('--red', '#f87171'),
  };
}

function applyCalendarThemeVarsTo(node) {
  if (!node) return;

  const vars = calendarThemeVars();

  for (const [key, value] of Object.entries(vars)) {
    node.style.setProperty(key, value);
  }
}

function applyCalendarThemeToDom() {
  const host = $('calendar');

  if (!host) return;

  applyCalendarThemeVarsTo(host);

  const roots = [
    fc?.el,
    host.querySelector?.('.fc'),
  ].filter(Boolean);

  for (const root of roots) {
    applyCalendarThemeVarsTo(root);
  }
}

function calendarThemeSignature() {
  return [
    cssVar('--bg', ''),
    cssVar('--bg-elev', ''),
    cssVar('--bg-elev-2', ''),
    cssVar('--bg-elev-3', ''),
    cssVar('--border', ''),
    cssVar('--border-strong', ''),
    cssVar('--text', ''),
    cssVar('--text-dim', ''),
    cssVar('--text-faint', ''),
    cssVar('--accent', ''),
    cssVar('--accent-2', ''),
    cssVar('--red', ''),
  ].join('|');
}

function applyMountedCalendarEventsTheme() {
  if (!fc) return;

  const root =
    fc.el ||
    $('calendar') ||
    null;

  if (!root) return;

  const nodes = root.querySelectorAll('.fc-event[data-yanta-event-id]');

  for (const node of nodes) {
    const id = node.dataset.yantaEventId;
    if (!id) continue;

    const event = fc.getEventById(id);
    if (!event) continue;

    applyThemeToMountedEvent({
      el: node,
      event,
    });
  }
}

function scheduleCalendarThemePaint() {
  if (!fc) return;

  if (calendarThemePaintScheduled) return;
  calendarThemePaintScheduled = true;

  requestAnimationFrame(() => {
    calendarThemePaintScheduled = false;

    applyCalendarThemeToDom();
    applyMountedCalendarEventsTheme();
  });
}

function applyCalendarThemeIfChanged() {
  const sig = calendarThemeSignature();

  if (sig === lastThemeSignature) return false;

  lastThemeSignature = sig;

  applyCalendarThemeToDom();
  applyMountedCalendarEventsTheme();

  return true;
}

function applyThemeToMountedEvent(info) {
  if (!info?.el) return;

  if (info.event?.id) {
    info.el.dataset.yantaEventId = info.event.id;
  }

  const kind = info.event.extendedProps?.yantaKind;
  const raw = info.event.extendedProps?.raw;

  let background =
    info.event.backgroundColor ||
    cssVar('--accent', '#6ea8fe');

  let border =
    info.event.borderColor ||
    background;

  let text =
    info.event.textColor ||
    readableTextColor(background);

  if (
    (kind === 'event' || kind === 'holiday' || kind === 'calendar-source') &&
    raw
  ) {
    const colors = calendarEventColors(raw);

    background = colors.background;
    border = colors.border;
    text = colors.text;
  }

  if (kind === 'task') {
    background = info.event.backgroundColor || cssVar('--accent-2', '#a78bfa');
    border = info.event.borderColor || background;
    text = readableTextColor(background);
  }

  // Block events, e.g. month all-day blocks.
  info.el.style.setProperty('border-color', border, 'important');

  if (!info.el.classList.contains('fc-daygrid-dot-event')) {
    info.el.style.setProperty('background-color', background, 'important');
  }

  // Dot events, e.g. timed events in month view.
  const dot = info.el.querySelector('.fc-daygrid-event-dot, .fc-list-event-dot');

  if (dot) {
    dot.style.setProperty('border-color', border, 'important');
  }

  // Text color for block event inner wrapper.
  const main = info.el.querySelector('.fc-event-main');

  if (main) {
    main.style.setProperty('color', text, 'important');
  }

  // Dot events should use normal text color, not white.
  if (info.el.classList.contains('fc-daygrid-dot-event')) {
    info.el.style.setProperty('color', cssVar('--text', '#e8e6e3'), 'important');
    info.el.style.setProperty('background-color', 'transparent', 'important');
  }

  // List rows.
  if (info.el.classList.contains('fc-list-event')) {
    info.el.style.setProperty('color', cssVar('--text', '#e8e6e3'), 'important');
  }
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

// ============================================================
// Smooth + interactive Apple-like calendar navigation
// ============================================================

function calendarViewSupportsHorizontalAnimation() {
  const type = fc?.view?.type;

  return [
    'dayGridMonth',
    'timeGridWeek',
    'timeGridDay',
  ].includes(type);
}

function currentCalendarHarness() {
  return fc?.el?.querySelector('.fc-view-harness-active') ||
    fc?.el?.querySelector('.fc-view-harness') ||
    null;
}

function currentCalendarViewEl(harness = currentCalendarHarness()) {
  if (!harness) return null;

  return harness.querySelector(':scope > .fc-view:not(.yanta-fc-view-clone)') ||
    harness.querySelector('.fc-view:not(.yanta-fc-view-clone)');
}

function calendarAdjacentDate(dir) {
  const type = fc?.view?.type;
  const base = new Date(fc?.view?.currentStart || fc?.getDate?.() || Date.now());

  if (type === 'dayGridMonth') {
    return new Date(
      base.getFullYear(),
      base.getMonth() + dir,
      1,
      12,
      0,
      0,
      0
    );
  }

  if (type === 'timeGridWeek') {
    const d = new Date(base);
    d.setDate(d.getDate() + dir * 7);
    return d;
  }

  if (type === 'timeGridDay') {
    const d = new Date(base);
    d.setDate(d.getDate() + dir);
    return d;
  }

  const d = new Date(base);
  d.setDate(d.getDate() + dir);
  return d;
}

function calendarSwipeCacheKey() {
  if (!fc) return '';

  const harness = currentCalendarHarness();
  const rect = harness?.getBoundingClientRect?.();

  return [
    fc.view?.type || '',
    fc.view?.currentStart?.toISOString?.() || '',
    Math.round(rect?.width || 0),
    Math.round(rect?.height || 0),
    calendarSwipeDataVersion,
    calendarMobile() ? 'm' : 'd',
  ].join('|');
}

function invalidateCalendarSwipeCache() {
  calendarSwipeDataVersion++;
  calendarSwipeCache = null;
}

function scheduleCalendarSwipePrewarm() {
  if (!fc) return;
  if (!calendarSurfaceVisible()) return;
  if (!calendarMobile()) return;
  if (!calendarViewSupportsHorizontalAnimation()) return;
  if (calendarSwipePrewarmScheduled) return;

  /*
    Wichtig:
    Kein teures Snapshot-Rendering starten, während der Finger gerade aktiv ist.
    Sonst konkurriert FullCalendar-Renderarbeit mit touchmove/pointermove.
  */
  if (calendarSwipePointer || calendarInteractiveSwipeState) return;

  calendarSwipePrewarmScheduled = true;

  const run = () => {
    calendarSwipePrewarmScheduled = false;

    if (!fc || !calendarSurfaceVisible()) return;
    if (!calendarMobile()) return;
    if (!calendarViewSupportsHorizontalAnimation()) return;
    if (calendarSwipePointer || calendarInteractiveSwipeState) return;

    buildCalendarSwipeCache().catch((err) => {
      console.warn('[YANTA Calendar] swipe prewarm failed', err);
    });
  };

  /*
    Prev/current/next Snapshot-Building ist relativ teuer.
    Deshalb im Idle ausführen, nicht direkt nach Paint oder während Input.
  */
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(run, {
      timeout: 900,
    });
  } else {
    window.setTimeout(run, 120);
  }
}

function cloneCalendarHarnessForSwipe(sourceHarness, {
  width = 0,
  height = 0,
} = {}) {
  if (!sourceHarness) return null;

  const clone = sourceHarness.cloneNode(true);

  clone.classList.add('yanta-fc-harness-clone');
  clone.classList.remove('yanta-cal-animating');

  /*
    Falls ein Clone von einem laufenden Swipe stammt, niemals die alte
    Swipe-Stage oder Hidden-Klassen mitkopieren.
  */
  clone
    .querySelectorAll('.yanta-cal-swipe-stage, .yanta-cal-swipe-placeholder')
    .forEach((node) => node.remove());

  clone
    .querySelectorAll('.yanta-cal-real-hidden, .yanta-cal-animating')
    .forEach((node) => {
      node.classList.remove('yanta-cal-real-hidden');
      node.classList.remove('yanta-cal-animating');
    });

  /*
    Doppelte IDs in DOM-Clones vermeiden.
    FullCalendar braucht sie für den Snapshot nicht.
  */
  clone
    .querySelectorAll('[id]')
    .forEach((node) => node.removeAttribute('id'));

  /*
    Komplett inert machen.
    Der Swipe-Snapshot ist nur Bild/DOM-Snapshot, keine echte UI.
  */
  clone.setAttribute('aria-hidden', 'true');

  clone
    .querySelectorAll('button, a, input, textarea, select, [tabindex]')
    .forEach((node) => {
      node.setAttribute('tabindex', '-1');
      node.setAttribute('aria-hidden', 'true');
    });

  applyCalendarThemeVarsTo(clone);

  const w = Math.max(1, Math.round(width || sourceHarness.getBoundingClientRect?.().width || 1));
  const h = Math.max(1, Math.round(height || sourceHarness.getBoundingClientRect?.().height || 1));

  /*
    Kritisch:
    Der Clone muss selbst wieder ein echter FullCalendar-Harness sein.
    Viele FC-Regeln erwarten:
      .fc-view-harness > .fc-view
    und nicht:
      .some-custom-panel > .fc-view
  */
  clone.style.position = 'relative';
  clone.style.inset = 'auto';
  clone.style.width = '100%';
  clone.style.height = '100%';
  clone.style.minWidth = '0';
  clone.style.minHeight = '0';
  clone.style.maxWidth = '100%';
  clone.style.overflow = 'hidden';
  clone.style.visibility = 'visible';
  clone.style.pointerEvents = 'none';
  clone.style.contain = 'layout paint';
  clone.style.transform = 'translateZ(0)';
  clone.style.backfaceVisibility = 'hidden';

  /*
    Pixelgrößen als CSS-Variablen für Debug/Overrides.
    Nicht direkt width/height in px setzen, weil der Panel-Container 100%
    kontrollieren soll.
  */
  clone.style.setProperty('--yanta-swipe-w', `${w}px`);
  clone.style.setProperty('--yanta-swipe-h', `${h}px`);

  const view =
    clone.querySelector(':scope > .fc-view') ||
    clone.querySelector('.fc-view');

  if (view) {
    view.classList.add('yanta-fc-view-clone');
    view.classList.remove('yanta-cal-real-hidden');

    view.style.position = 'absolute';
    view.style.inset = '0';
    view.style.width = '100%';
    view.style.height = '100%';
    view.style.minWidth = '0';
    view.style.minHeight = '0';
    view.style.maxWidth = '100%';
    view.style.pointerEvents = 'none';
    view.style.visibility = 'visible';
    view.style.transform = 'translateZ(0)';
    view.style.backfaceVisibility = 'hidden';
  }

  /*
    FullCalendar Liquid-Layout explizit stabilisieren.
    Das ist der Teil, der bei dir aktuell kaputt geht, wenn nur .fc-view
    geklont wird.
  */
  clone
    .querySelectorAll('.fc-scrollgrid')
    .forEach((node) => {
      node.style.width = '100%';
      node.style.height = '100%';
      node.style.maxWidth = '100%';
    });

  clone
    .querySelectorAll('.fc-scroller-harness')
    .forEach((node) => {
      node.style.position = node.style.position || 'relative';
      node.style.minHeight = '0';
      node.style.overflow = 'hidden';
    });

  clone
    .querySelectorAll('.fc-scroller-liquid-absolute')
    .forEach((node) => {
      node.style.position = 'absolute';
      node.style.inset = '0';
      node.style.minHeight = '0';
    });

  clone
    .querySelectorAll('.fc-scroller')
    .forEach((node) => {
      node.style.minHeight = '0';
    });

  return clone;
}

async function createAdjacentCalendarViewSnapshot(dir, {
  width,
  height,
} = {}) {
  if (!fc) return null;

  const viewType = fc.view?.type;
  if (!viewType) return null;

  const w = Math.max(1, Math.round(width || 1));
  const h = Math.max(1, Math.round(height || 1));

  const host = document.createElement('div');
  host.className = 'yanta-fc-snapshot-host';

  host.style.width = `${w}px`;
  host.style.height = `${h}px`;

  document.body.append(host);

  applyCalendarThemeVarsTo(host);

  const prefs = getCalendarPreferences();

  const snapshotCalendar = new fcLib.Calendar(host, {
    plugins: fcLib.FC_PLUGINS,

    locales: fcLib.CORE_FC_LOCALES,
    locale: fullCalendarLocale(prefs),
    firstDay: Number(prefs.weekStart),
    weekNumbers: !!prefs.weekNumbers,
    weekNumberCalculation: 'ISO',
    weekText: fullCalendarWeekText(prefs),
    eventTimeFormat: fullCalendarTimeFormat(prefs),
    slotLabelFormat: fullCalendarSlotLabelFormat(prefs),

    initialView: viewType,
    initialDate: calendarAdjacentDate(dir),

    headerToolbar: false,
    footerToolbar: false,

    height: h,
    contentHeight: h,
    expandRows: true,

    stickyHeaderDates: true,
    handleWindowResize: false,

    nowIndicator: true,
    selectable: false,
    editable: false,
    dayMaxEvents: true,

    events(fetchInfo, successCallback) {
      const events = buildFullCalendarEventsForRange(
        fetchInfo.start,
        fetchInfo.end
      );

      successCallback(events);
    },

    eventContent: calendarEventContent,

    eventDidMount(info) {
      applyThemeToMountedEvent(info);
    },

    dayCellDidMount(info) {
      paintCycleCell(info.el);
    },
  });

  try {
    snapshotCalendar.render();

    applyCalendarThemeVarsTo(snapshotCalendar.el);
    paintCycleLayer(snapshotCalendar.el);

    /*
      Zwei Frames warten:
      FullCalendar setzt innere absolute Scroller/Layoutgrößen teils erst
      nach dem ersten Layout-Pass vollständig.
    */
    await nextFrame();
    await nextFrame();

    const snapshotHarness =
      host.querySelector('.fc-view-harness-active') ||
      host.querySelector('.fc-view-harness');

    if (!snapshotHarness) return null;

    const clone = cloneCalendarHarnessForSwipe(snapshotHarness, {
      width: w,
      height: h,
    });

    return clone;
  } finally {
    try {
      snapshotCalendar.destroy();
    } catch {}

    host.remove();
  }
}

async function buildCalendarSwipeCache({
  force = false,
} = {}) {
  if (!fc) return null;
  if (!calendarSurfaceVisible()) return null;
  if (!calendarViewSupportsHorizontalAnimation()) return null;

  /*
    Während einer aktiven Geste niemals Cache bauen.
    Das ist einer der wichtigsten Performance-Fixes.
  */
  if (calendarSwipePointer || calendarInteractiveSwipeState) {
    return calendarSwipeCache;
  }

  const key = calendarSwipeCacheKey();

  if (!force && calendarSwipeCache?.key === key) {
    return calendarSwipeCache;
  }

  if (!force && calendarSwipeCacheBuilding?.key === key) {
    return calendarSwipeCacheBuilding.promise;
  }

  const harness = currentCalendarHarness();
  const viewEl = currentCalendarViewEl(harness);

  if (!harness || !viewEl) return null;

  const rect = harness.getBoundingClientRect();

  const width = Math.max(1, Math.round(rect.width || viewEl.scrollWidth || 1));
  const height = Math.max(1, Math.round(rect.height || viewEl.scrollHeight || 1));

  const promise = (async () => {
    /*
      Current ebenfalls vorwärmen.
      Dadurch muss beim ersten Swipe idealerweise nicht mehr der echte
      FullCalendar-Harness synchron geklont werden.
    */
    const current = cloneCalendarHarnessForSwipe(harness, {
      width,
      height,
    });

    const [prev, next] = await Promise.all([
      createAdjacentCalendarViewSnapshot(-1, { width, height }),
      createAdjacentCalendarViewSnapshot(1, { width, height }),
    ]);

    if (!current || !prev || !next) return null;

    const cache = {
      key,
      width,
      height,
      current,
      prev,
      next,
    };

    if (calendarSwipeCacheKey() === key) {
      calendarSwipeCache = cache;
    }

    return cache;
  })();

  calendarSwipeCacheBuilding = {
    key,
    promise,
  };

  try {
    return await promise;
  } finally {
    if (calendarSwipeCacheBuilding?.key === key) {
      calendarSwipeCacheBuilding = null;
    }
  }
}

async function smoothCalendarNavigate(action) {
  if (!fc) return;

  const fn = fc[action];

  if (typeof fn !== 'function') return;

  if (
    calendarNavAnimating ||
    prefersReducedMotion() ||
    !calendarViewSupportsHorizontalAnimation()
  ) {
    try {
      fn.call(fc);
    } catch {}

    scheduleCalendarResize();
    return;
  }

  const oldHarness = currentCalendarHarness();
  const oldView = currentCalendarViewEl(oldHarness);

  if (!oldHarness || !oldView) {
    try {
      fn.call(fc);
    } catch {}

    scheduleCalendarResize();
    return;
  }

  const dir = action === 'next' ? 1 : -1;
  const oldRect = oldView.getBoundingClientRect();

  const oldClone = oldView.cloneNode(true);
  oldClone.classList.add('yanta-fc-view-clone');

  oldClone.style.height = `${Math.max(1, oldRect.height || oldView.scrollHeight || 1)}px`;
  oldClone.style.transform = 'translate3d(0,0,0)';
  oldClone.style.opacity = '1';

  calendarNavAnimating = true;

  try {
    fn.call(fc);

    invalidateCalendarSwipeCache();

    const harness = currentCalendarHarness() || oldHarness;
    const newView = currentCalendarViewEl(harness);

    if (!harness || !newView) {
      oldClone.remove();
      calendarNavAnimating = false;
      scheduleCalendarResize();
      scheduleCalendarSwipePrewarm();
      return;
    }

    const previousMinHeight = harness.style.minHeight;
    const previousOverflow = harness.style.overflow;

    const stableHeight = Math.max(
      1,
      oldRect.height || oldView.scrollHeight || newView.scrollHeight || 1
    );

    harness.classList.add('yanta-cal-animating');
    harness.style.minHeight = `${stableHeight}px`;
    harness.style.overflow = 'hidden';

    harness.append(oldClone);

    newView.style.willChange = 'transform, opacity';
    newView.style.transform = `translate3d(${dir * 100}%,0,0)`;
    newView.style.opacity = '0.98';

    newView.getBoundingClientRect();

    const duration = calendarMobile() ? 280 : 230;
    const easing = 'cubic-bezier(.2,.8,.2,1)';

    const oldAnim = oldClone.animate(
      [
        {
          transform: 'translate3d(0,0,0)',
          opacity: 1,
        },
        {
          transform: `translate3d(${-dir * 100}%,0,0)`,
          opacity: 0.55,
        },
      ],
      {
        duration,
        easing,
        fill: 'forwards',
      }
    );

    const newAnim = newView.animate(
      [
        {
          transform: `translate3d(${dir * 100}%,0,0)`,
          opacity: 0.98,
        },
        {
          transform: 'translate3d(0,0,0)',
          opacity: 1,
        },
      ],
      {
        duration,
        easing,
        fill: 'forwards',
      }
    );

    await Promise.allSettled([
      oldAnim.finished,
      newAnim.finished,
    ]);

    oldClone.remove();

    newView.style.willChange = '';
    newView.style.transform = '';
    newView.style.opacity = '';

    harness.classList.remove('yanta-cal-animating');
    harness.style.minHeight = previousMinHeight;
    harness.style.overflow = previousOverflow;

    calendarNavAnimating = false;

    resizeCalendarNow();
    applyMountedCalendarEventsTheme();
    scheduleCalendarSwipePrewarm();
  } catch (err) {
    console.warn('[YANTA Calendar] smooth navigation failed', err);

    try {
      oldClone.remove();
    } catch {}

    try {
      currentCalendarHarness()?.classList.remove('yanta-cal-animating');
    } catch {}

    calendarNavAnimating = false;
    scheduleCalendarResize();
    scheduleCalendarSwipePrewarm();
  }
}

function setupSmoothCalendarNavigation() {
  if (!fc || smoothCalendarNavInstalled) return;

  smoothCalendarNavInstalled = true;

  const root = fc.el || $('calendar');
  if (!root) return;

  root.addEventListener('click', (e) => {
    const nextBtn = e.target.closest?.('.fc-next-button');
    const prevBtn = e.target.closest?.('.fc-prev-button');

    if (!nextBtn && !prevBtn) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    smoothCalendarNavigate(nextBtn ? 'next' : 'prev');
  }, true);
}

function suppressCalendarSelectionFor(ms = 900) {
  calendarSuppressSelectUntil = Math.max(
    calendarSuppressSelectUntil,
    performance.now() + ms
  );

  try {
    fc?.unselect?.();
  } catch {}

  try {
    const root = $('calendar');
    root
      ?.querySelectorAll('.fc-highlight')
      ?.forEach((node) => node.remove());
  } catch {}
}

function beginSwipeSelectionSuppression() {
  if (calendarSwipeSelectionSuppressed) {
    suppressCalendarSelectionFor(900);
    return;
  }

  calendarSwipeSelectionSuppressed = true;
  suppressCalendarSelectionFor(1400);
}

function endSwipeSelectionSuppression() {
  calendarSwipeSelectionSuppressed = false;
  suppressCalendarSelectionFor(250);
}

function cleanupFullCalendarDragArtifacts() {
  const root = $('calendar');

  try {
    /*
      FullCalendar erzeugt bei Event-Drag Mirror/Helper-Elemente.
      Wenn YANTA währenddessen einen Swipe übernimmt, können diese sonst
      sichtbar im DOM hängenbleiben.
    */
    document
      .querySelectorAll(
        [
          '.fc-event-mirror',
          '.fc-event.fc-event-mirror',
          '.fc-event-dragging',
          '.fc-event-resizing',
          '.fc-dragging',
        ].join(',')
      )
      .forEach((node) => {
        /*
          Echte gemountete Events haben bei uns data-yanta-event-id.
          Mirror dürfen komplett weg; echte Events nur Klassen/Styles säubern.
        */
        if (
          node.classList.contains('fc-event-mirror') ||
          !node.dataset?.yantaEventId
        ) {
          node.remove();
          return;
        }

        node.classList.remove(
          'fc-event-dragging',
          'fc-event-resizing',
          'fc-dragging',
          'fc-event-selected'
        );

        node.style.transform = '';
        node.style.inset = '';
        node.style.left = '';
        node.style.top = '';
      });

    root
      ?.querySelectorAll('.fc-highlight, .fc-select-helper')
      ?.forEach((node) => node.remove());
  } catch {}
}

function cleanupInteractiveCalendarSwipe({
  reveal = true,
} = {}) {
  const st = calendarInteractiveSwipeState;

  try {
    $('calendar')?.classList.remove('yanta-cal-swiping');
    $('calendar')?.classList.remove('yanta-cal-manual-scrolling');
    document.documentElement.classList.remove('yanta-cal-swipe-priming');
  } catch {}

  if (!st) {
    cleanupFullCalendarDragArtifacts();
    return;
  }

  cleanupFullCalendarDragArtifacts();

  try {
    if (st.raf) {
      cancelAnimationFrame(st.raf);
    }
  } catch {}

  try {
    st.stage?.remove();
  } catch {}

  try {
    st.harness?.classList.remove('yanta-cal-animating');
  } catch {}

  if (reveal) {
    try {
      st.realView?.classList.remove('yanta-cal-real-hidden');
    } catch {}

    try {
      currentCalendarViewEl()?.classList.remove('yanta-cal-real-hidden');
    } catch {}
  }

  cleanupFullCalendarDragArtifacts();
  
  calendarInteractiveSwipeState = null;
}

function createCalendarSwipePlaceholder() {
  const node = document.createElement('div');
  node.className = 'yanta-cal-swipe-placeholder';
  return node;
}

function currentSwipeGeometry() {
  const harness = currentCalendarHarness();
  const viewEl = currentCalendarViewEl(harness);

  if (!harness || !viewEl) return null;

  const rect = harness.getBoundingClientRect();

  return {
    harness,
    viewEl,
    width: Math.max(1, Math.round(rect.width || viewEl.scrollWidth || 1)),
    height: Math.max(1, Math.round(rect.height || viewEl.scrollHeight || 1)),
  };
}

function fillInteractiveCalendarSwipeStageFromCache(cache, token) {
  const st = calendarInteractiveSwipeState;

  if (!st) return false;
  if (st.token !== token) return false;
  if (!cache) return false;

  try {
    const prev = cache.prev?.cloneNode(true);
    const next = cache.next?.cloneNode(true);

    if (!prev || !next) return false;

    st.prevPanel.replaceChildren(prev);
    st.nextPanel.replaceChildren(next);

    st.width = cache.width || st.width;
    st.height = cache.height || st.height;
    st.hasAdjacent = true;

    st.stage.style.height = `${st.height}px`;

    return true;
  } catch {
    return false;
  }
}

function createInteractiveCalendarSwipeStageImmediate(token) {
  if (!fc) return null;
  if (calendarInteractiveSwipeState) return calendarInteractiveSwipeState;
  if (!calendarSwipePointer || calendarSwipePointer.token !== token) return null;

  const geom = currentSwipeGeometry();

  if (!geom) return null;

  const {
    harness,
    viewEl: realView,
    width,
    height,
  } = geom;

  const key = calendarSwipeCacheKey();
  const warmCache = calendarSwipeCache?.key === key
    ? calendarSwipeCache
    : null;

  /*
    Best case:
    current ist bereits vorgewärmt und wird nur noch geklont.

    Cold cache:
    current muss einmal synchron aus dem echten Harness geklont werden.
    Prev/next werden aber NICHT während der Geste gebaut.
  */
  const currentClone = warmCache?.current
    ? warmCache.current.cloneNode(true)
    : cloneCalendarHarnessForSwipe(harness, {
        width,
        height,
      });

  if (!currentClone) return null;

  const stage = document.createElement('div');
  stage.className = 'yanta-cal-swipe-stage';
  stage.style.height = `${warmCache?.height || height}px`;
  stage.style.transform = 'translate3d(0,0,0)';

  const prevPanel = document.createElement('div');
  prevPanel.className = 'yanta-cal-swipe-panel yanta-cal-swipe-panel-prev';

  const currentPanel = document.createElement('div');
  currentPanel.className = 'yanta-cal-swipe-panel yanta-cal-swipe-panel-current';

  const nextPanel = document.createElement('div');
  nextPanel.className = 'yanta-cal-swipe-panel yanta-cal-swipe-panel-next';

  if (warmCache?.prev) {
    prevPanel.append(warmCache.prev.cloneNode(true));
  } else {
    prevPanel.append(createCalendarSwipePlaceholder());
  }

  currentPanel.append(currentClone);

  if (warmCache?.next) {
    nextPanel.append(warmCache.next.cloneNode(true));
  } else {
    nextPanel.append(createCalendarSwipePlaceholder());
  }

  stage.append(prevPanel, currentPanel, nextPanel);

  harness.classList.add('yanta-cal-animating');
  realView.classList.add('yanta-cal-real-hidden');

  harness.append(stage);

  calendarInteractiveSwipeState = {
    token,
    harness,
    realView,
    stage,

    prevPanel,
    currentPanel,
    nextPanel,

    width: warmCache?.width || width,
    height: warmCache?.height || height,
    hasAdjacent: !!warmCache,

    dx: 0,
    pendingDx: 0,
    raf: 0,

    lastDx: 0,
    lastT: performance.now(),
    velocity: 0,
  };

  return calendarInteractiveSwipeState;
}

async function ensureInteractiveCalendarSwipeStage(token) {
  if (!fc) return null;

  if (calendarInteractiveSwipeState) {
    return calendarInteractiveSwipeState;
  }

  if (!calendarSwipePointer || calendarSwipePointer.token !== token) {
    return null;
  }

  /*
    Wichtig:
    Stage wird synchron erzeugt.
    Es wird hier bewusst KEIN prev/next Snapshot gebaut.
    Der aktuelle Monat muss sofort unter dem Finger kleben.
  */
  const st = createInteractiveCalendarSwipeStageImmediate(token);

  if (!st) return null;

  const key = calendarSwipeCacheKey();

  if (calendarSwipeCache?.key === key) {
    fillInteractiveCalendarSwipeStageFromCache(calendarSwipeCache, token);
  }

  /*
    Kein buildCalendarSwipeCache() während aktiver Geste.
    Cold-cache prev/next bleiben Placeholder.
    Nach Ende des Swipes wird wieder pregewärmt.
  */
  return st;
}

function commitInteractiveCalendarSwipeDelta(dx) {
  const st = calendarInteractiveSwipeState;
  if (!st?.stage) return;

  const width = Math.max(1, st.width);

  const hardLimit = width;
  const softLimit = width * 0.92;

  let x = dx;

  if (Math.abs(x) > softLimit) {
    const sign = Math.sign(x);
    const extra = Math.abs(x) - softLimit;

    x = sign * Math.min(
      hardLimit,
      softLimit + extra * 0.22
    );
  }

  const t = performance.now();
  const dt = Math.max(1, t - st.lastT);

  st.velocity = (x - st.lastDx) / dt;
  st.lastDx = x;
  st.lastT = t;
  st.dx = x;

  st.stage.style.transition = 'none';
  st.stage.style.transform = `translate3d(${x}px,0,0)`;
}

function applyInteractiveCalendarSwipeDelta(dx) {
  const st = calendarInteractiveSwipeState;
  if (!st?.stage) return;

  /*
    PointerEvents können schneller feuern als Frames gerendert werden.
    Deshalb nur den letzten Wert merken und pro Frame genau einmal transformen.
  */
  st.pendingDx = dx;

  if (st.raf) return;

  st.raf = requestAnimationFrame(() => {
    st.raf = 0;
    commitInteractiveCalendarSwipeDelta(st.pendingDx || 0);
  });
}

async function animateInteractiveSwipeStageTo(targetX, {
  duration = 240,
} = {}) {
  const st = calendarInteractiveSwipeState;
  if (!st?.stage) return;

  const fromX = st.dx || 0;
  const easing = 'cubic-bezier(.2,.8,.2,1)';

  const anim = st.stage.animate(
    [
      {
        transform: `translate3d(${fromX}px,0,0)`,
      },
      {
        transform: `translate3d(${targetX}px,0,0)`,
      },
    ],
    {
      duration,
      easing,
      fill: 'forwards',
    }
  );

  await anim.finished.catch(() => {});

  if (st.stage) {
    st.stage.style.transform = `translate3d(${targetX}px,0,0)`;
    st.dx = targetX;
  }
}

async function finishInteractiveCalendarSwipe({
  cancelled = false,
} = {}) {
  const st = calendarInteractiveSwipeState;

  if (!st || !fc) {
    cleanupInteractiveCalendarSwipe();
    endSwipeSelectionSuppression();
    return;
  }

  /*
    Falls der letzte pointermove nur im rAF gepuffert wurde,
    vor der Commit-Entscheidung synchron flushen.
  */
  if (st.pendingDx != null) {
    commitInteractiveCalendarSwipeDelta(st.pendingDx);
  }

  const width = Math.max(1, st.width);
  const dx = st.dx || 0;
  const velocity = st.velocity || 0;

  const distanceCommit = Math.abs(dx) > Math.min(120, width * 0.24);
  const velocityCommit = Math.abs(velocity) > 0.38 && Math.abs(dx) > 28;

  const shouldCommit =
    !cancelled &&
    (distanceCommit || velocityCommit);

  if (!shouldCommit) {
    await animateInteractiveSwipeStageTo(0, {
      duration: 190,
    });

    cleanupInteractiveCalendarSwipe();
    endSwipeSelectionSuppression();
    scheduleCalendarSwipePrewarm();
    return;
  }

  const action = dx < 0 ? 'next' : 'prev';
  const targetX = dx < 0 ? -width : width;

  await animateInteractiveSwipeStageTo(targetX, {
    duration: Math.abs(dx) > width * 0.75 ? 110 : 170,
  });

  try {
    fc[action]?.();
  } catch {}

  invalidateCalendarSwipeCache();

  cleanupInteractiveCalendarSwipe();
  endSwipeSelectionSuppression();

  cleanupFullCalendarDragArtifacts();

  resizeCalendarNow();
  applyMountedCalendarEventsTheme();
  scheduleCalendarSwipePrewarm();

  /*
    Manche FC-Mirror werden erst nach pointerup/touchend async aufgeräumt
    oder bleiben hängen, weil YANTA den Swipe übernommen hat.
  */
  requestAnimationFrame(() => {
    cleanupFullCalendarDragArtifacts();
    applyMountedCalendarEventsTheme();
  });

  window.setTimeout(() => {
    cleanupFullCalendarDragArtifacts();
  }, 80);
}

function setupCalendarSwipeNavigation() {
  if (!fc || calendarSwipeInstalled) return;

  const root = $('calendar');
  if (!root) return;

  calendarSwipeInstalled = true;

  function interactiveTargetBlocked(target) {
    if (!target) return true;

    /*
      Wichtig:
      FullCalendar Events sind häufig <a class="fc-event">.
      Deshalb darf ein .fc-event NICHT durch den generischen "a"-Block
      blockiert werden. Sonst sieht YANTA Swipes, die auf Events starten,
      überhaupt nicht.
    */
    if (target.closest?.('.fc-event')) {
      return false;
    }

    /*
      Alles innerhalb des FullCalendar View-Harness ist Kalenderfläche.
      Auch day-number anchors sollen hier nicht blocken, weil Tap auf Tag
      von YANTA selbst verarbeitet wird.
    */
    const inCalendarView = !!target.closest?.(
      '.fc-view-harness, .fc-view-harness-active'
    );

    if (inCalendarView) {
      return !!target.closest?.(
        [
          'button',
          'input',
          'textarea',
          'select',
          '.fc-popover',
          '.modal',
          '.yanta-calendar-event-modal',
          '.yanta-calendar-categories-modal',
        ].join(',')
      );
    }

    return !!target.closest?.(
      [
        'button',
        'a',
        'input',
        'textarea',
        'select',
        '.fc-popover',
        '.modal',
        '.yanta-calendar-event-modal',
        '.yanta-calendar-categories-modal',
      ].join(',')
    );
  }

  function safePreventDefault(e) {
    if (!e) return;
    if (e.defaultPrevented) return;
    if (e.cancelable === true) {
      e.preventDefault();
    }
  }

  function cleanupPointerClasses() {
    root.classList.remove('yanta-cal-swiping');
    root.classList.remove('yanta-cal-manual-scrolling');
    document.documentElement.classList.remove('yanta-cal-swipe-priming');
  }

  /*
    Mobil ist natives Scrollen im Kalender per CSS abgeschaltet
    (touch-action: none), damit Swipe und Long-Press zuverlässig sind.
    YANTA scrollt deshalb selbst — und zwar in dem Element, das unter
    dem Finger wirklich scrollt: in den TimeGrid-/DayGrid-/List-Views
    ist das FullCalendars interner .fc-scroller, nicht der Kalender-Host
    (der ist overflow: hidden und ignoriert scrollTop komplett).
  */
  function elementScrollsVertically(node) {
    if (!(node instanceof Element)) return false;
    if (node.scrollHeight - node.clientHeight <= 1) return false;

    const overflowY = getComputedStyle(node).overflowY;

    return overflowY === 'auto' || overflowY === 'scroll';
  }

  function calendarScrollHostFor(target) {
    const stop = root.parentElement;

    for (
      let node = target instanceof Element ? target : null;
      node && node !== stop;
      node = node.parentElement
    ) {
      if (elementScrollsVertically(node)) return node;
    }

    return null;
  }

  function clearCalendarCellLongPressTimer(p) {
    if (!p?.cellLongPressTimer) return;

    clearTimeout(p.cellLongPressTimer);
    p.cellLongPressTimer = null;
  }

  function dateFromTimeGridX(clientX) {
    if (!fc?.el) return null;

    const cols = [
      ...fc.el.querySelectorAll('.fc-timegrid-col[data-date]'),
    ];

    for (const col of cols) {
      const rect = col.getBoundingClientRect();

      if (clientX >= rect.left && clientX <= rect.right) {
        return col.dataset.date || null;
      }
    }

    return null;
  }

  function clearMobileEventDragTimer(p) {
    if (!p?.eventDragTimer) return;

    clearTimeout(p.eventDragTimer);
    p.eventDragTimer = null;
  }

  function mobileCalendarEventFromTarget(target) {
    const eventEl = target?.closest?.('.fc-event');

    if (!eventEl) return null;

    const id =
      eventEl.dataset?.yantaEventId ||
      eventEl.getAttribute?.('data-event-id') ||
      null;

    if (!id) return null;

    const fcEvent = fc?.getEventById?.(id);
    const raw = fcEvent?.extendedProps?.raw || state.calendarEvents.get(id);

    if (!fcEvent || !raw) return null;

    if (fcEvent.extendedProps?.yantaKind !== 'event') return null;

    return {
      id,
      eventEl,
      fcEvent,
      raw,
    };
  }

  function mobileEventDurationMs(raw) {
    const startMs = new Date(raw.start).getTime();

    if (!Number.isFinite(startMs)) {
      return raw.allDay ? 86400000 : 60 * 60 * 1000;
    }

    const endMs = raw.end
      ? new Date(raw.end).getTime()
      : startMs + (raw.allDay ? 86400000 : 60 * 60 * 1000);

    if (!Number.isFinite(endMs)) {
      return raw.allDay ? 86400000 : 60 * 60 * 1000;
    }

    return Math.max(
      raw.allDay ? 86400000 : 15 * 60 * 1000,
      endMs - startMs
    );
  }

  function calendarDropHitFromPoint(clientX, clientY) {
    if (!fc?.el) return null;

    const viewType = fc.view?.type || '';
    const elements = document.elementsFromPoint(clientX, clientY) || [];

    const closestFromPoint = (selector) => {
      for (const el of elements) {
        const found = el?.closest?.(selector);

        if (found && fc.el.contains(found)) {
          return found;
        }
      }

      return null;
    };

    if (viewType.startsWith('timeGrid')) {
      const timeEl = closestFromPoint('[data-time]');
      const date =
        closestFromPoint('.fc-timegrid-col[data-date], [data-date]')?.dataset?.date ||
        dateFromTimeGridX(clientX);

      if (!date) return null;

      if (timeEl?.dataset?.time) {
        const start = new Date(`${date}T${timeEl.dataset.time}`);

        if (Number.isNaN(start.getTime())) return null;

        return {
          start,
          allDay: false,
        };
      }

      /*
        All-day area in timeGrid.
      */
      const allDayDateEl = closestFromPoint('[data-date]');

      if (allDayDateEl?.dataset?.date) {
        const start = new Date(`${allDayDateEl.dataset.date}T00:00:00`);

        if (Number.isNaN(start.getTime())) return null;

        return {
          start,
          allDay: true,
        };
      }

      return null;
    }

    /*
      Month/dayGrid.
      Events live inside the day cell, so closest([data-date]) works even
      when dragging over another event.
    */
    const dateEl = closestFromPoint('.fc-daygrid-day[data-date], [data-date]');
    const date = dateEl?.dataset?.date;

    if (!date) return null;

    const start = new Date(`${date}T00:00:00`);

    if (Number.isNaN(start.getTime())) return null;

    return {
      start,
      allDay: true,
    };
  }

  function createMobileEventDragGhost(p) {
    const d = p?.eventDrag;
    if (!d?.eventEl) return null;

    const rect = d.eventEl.getBoundingClientRect();
    const ghost = d.eventEl.cloneNode(true);

    ghost.classList.add('yanta-cal-event-drag-ghost');
    ghost.setAttribute('aria-hidden', 'true');

    ghost.style.position = 'fixed';
    ghost.style.left = '0';
    ghost.style.top = '0';
    ghost.style.width = `${Math.max(1, rect.width)}px`;
    ghost.style.height = `${Math.max(1, rect.height)}px`;
    ghost.style.zIndex = '99999';
    ghost.style.pointerEvents = 'none';
    ghost.style.margin = '0';
    ghost.style.opacity = '0.92';
    ghost.style.transform = `translate3d(${p.lastX - rect.width / 2}px, ${p.lastY - rect.height / 2}px, 0)`;
    ghost.style.willChange = 'transform';

    document.body.append(ghost);

    d.ghost = ghost;
    d.ghostWidth = Math.max(1, rect.width);
    d.ghostHeight = Math.max(1, rect.height);

    return ghost;
  }

  function updateMobileEventDragGhost(p, clientX, clientY) {
    const d = p?.eventDrag;

    if (!d?.ghost) return;

    const w = d.ghostWidth || 1;
    const h = d.ghostHeight || 1;

    d.ghost.style.transform = `translate3d(${clientX - w / 2}px, ${clientY - h / 2}px, 0)`;
  }

  function cleanupMobileEventDrag(p) {
    clearMobileEventDragTimer(p);

    try {
      p?.eventDrag?.ghost?.remove();
    } catch {}

    try {
      $('calendar')?.classList.remove('yanta-cal-event-dragging');
    } catch {}

    if (p?.eventDrag) {
      p.eventDrag.ghost = null;
      p.eventDrag.hit = null;
    }
  }

  function beginMobileEventDrag(p) {
    if (!p?.eventDrag) return false;
    if (p.mode !== 'pending') return false;

    p.mode = 'event-drag';

    root.classList.add('yanta-cal-event-dragging');

    /*
      Während custom DnD läuft, darf FC keine Selection/Click-Artefakte erzeugen.
    */
    suppressCalendarSelectionFor(1000);

    try {
      fc?.unselect?.();
    } catch {}

    cleanupFullCalendarDragArtifacts();

    createMobileEventDragGhost(p);

    p.eventDrag.hit = calendarDropHitFromPoint(p.lastX, p.lastY);

    updateMobileEventDragGhost(p, p.lastX, p.lastY);

    return true;
  }

  function armMobileEventDrag(p, target) {
    if (!p) return;
    if (!calendarMobile()) return;
    if (!p.startedOnEvent) return;

    const eventDrag = mobileCalendarEventFromTarget(target);

    if (!eventDrag) return;

    p.eventDrag = {
      ...eventDrag,
      ghost: null,
      ghostWidth: 0,
      ghostHeight: 0,
      hit: null,
    };

    clearMobileEventDragTimer(p);

    p.eventDragTimer = window.setTimeout(() => {
      const active = calendarSwipePointer;

      if (!active) return;
      if (active.token !== p.token) return;
      if (active.mode !== 'pending') return;
      if (!active.startedOnEvent) return;

      const movedX = Math.abs(active.lastX - active.startX);
      const movedY = Math.abs(active.lastY - active.startY);

      /*
        Nur echter Hold. Wenn vorher horizontal bewegt wurde, übernimmt Swipe.
      */
      if (movedX > 6 || movedY > 6) return;

      beginMobileEventDrag(active);
    }, CALENDAR_MOBILE_EVENT_LONG_PRESS_MS);
  }

  function updateMobileEventDrag(p, clientX, clientY, originalEvent) {
    if (!p?.eventDrag) return;

    safePreventDefault(originalEvent);
    originalEvent?.stopImmediatePropagation?.();

    suppressCalendarSelectionFor(350);

    p.lastX = clientX;
    p.lastY = clientY;

    updateMobileEventDragGhost(p, clientX, clientY);

    p.eventDrag.hit = calendarDropHitFromPoint(clientX, clientY);
  }

  function finishMobileEventDrag(p, {
    cancelled = false,
  } = {}) {
    const d = p?.eventDrag;
    const hit = d?.hit;
    const raw = d?.raw;

    try {
      if (!cancelled && raw && hit?.start) {
        const duration = mobileEventDurationMs(raw);
        const nextStart = hit.start;
        const nextEnd = new Date(nextStart.getTime() + duration);

        const keepExplicitEnd = !!raw.end;

        putCalendarEvent({
          ...raw,
          start: nextStart.toISOString(),
          end: keepExplicitEnd ? nextEnd.toISOString() : null,
          allDay: !!hit.allDay,
        });
      }
    } finally {
      cleanupMobileEventDrag(p);
      cleanupFullCalendarDragArtifacts();

      suppressCalendarSelectionFor(500);

      requestAnimationFrame(() => {
        cleanupFullCalendarDragArtifacts();
        applyMountedCalendarEventsTheme();
      });
    }
  }

  function calendarLongPressEventInputFromTarget(target, clientX) {
    if (!target || !fc) return null;

    /*
      Events selbst nicht als "leerer Tag" behandeln.
      Long-Press auf Event bleibt für FullCalendar-DnD reserviert.
      Event bearbeiten geht per Tap.
    */
    if (target.closest?.('.fc-event')) {
      return null;
    }

    const viewType = fc.view?.type || '';

    const dateEl = target.closest?.('[data-date]');
    const timeEl = target.closest?.('[data-time]');

    const date =
      dateEl?.dataset?.date ||
      (
        viewType.startsWith('timeGrid')
          ? dateFromTimeGridX(clientX)
          : null
      );

    if (!date) return null;

    /*
      TimeGrid:
      Long-Press auf einen Zeitslot erzeugt ein einstündiges Event.
    */
    if (viewType.startsWith('timeGrid') && timeEl?.dataset?.time) {
      const time = String(timeEl.dataset.time || '').trim();

      const startDate = new Date(`${date}T${time}`);

      if (Number.isNaN(startDate.getTime())) return null;

      const endDate = new Date(startDate.getTime() + 60 * 60 * 1000);

      return {
        title: '',
        start: startDate.toISOString(),
        end: endDate.toISOString(),
        allDay: false,
      };
    }

    /*
      Month/Grid:
      Long-Press auf einen Tag erzeugt ein All-Day-Event.
      Lokale Mitternacht verwenden, nicht Date.parse("YYYY-MM-DD") UTC.
    */
    const startDate = new Date(`${date}T00:00:00`);

    if (Number.isNaN(startDate.getTime())) return null;

    return {
      title: '',
      start: startDate.toISOString(),
      end: null,
      allDay: true,
    };
  }

  function armCalendarCellLongPress(p, target, clientX) {
    if (!p) return;
    if (!calendarMobile()) return;

    const input = calendarLongPressEventInputFromTarget(target, clientX);

    if (!input) return;

    clearCalendarCellLongPressTimer(p);

    p.cellLongPressInput = input;

    p.cellLongPressTimer = window.setTimeout(() => {
      const active = calendarSwipePointer;

      if (!active) return;
      if (active.token !== p.token) return;
      if (active.mode !== 'pending') return;

      const movedX = Math.abs(active.lastX - active.startX);
      const movedY = Math.abs(active.lastY - active.startY);

      /*
        Nur echter Long-Press ohne relevante Bewegung.
      */
      if (movedX > 5 || movedY > 5) return;

      active.mode = 'cell-longpress';

      try {
        root.releasePointerCapture?.(active.pointerId);
      } catch {}

      suppressCalendarSelectionFor(900);

      calendarSwipePointer = null;
      calendarSwipeToken++;

      cleanupInteractiveCalendarSwipe();
      cleanupPointerClasses();

      try {
        fc?.unselect?.();
      } catch {}

      openEventEditor(input);
    }, 680);
  }

  function applyManualCalendarScroll(p, clientY) {
    if (!p?.scrollEl) return;

    const now = performance.now();
    const dt = now - (p.lastScrollT ?? p.startT);

    if (dt > 0) {
      const instant = (clientY - (p.lastScrollY ?? p.startY)) / dt;

      // Geglättet, damit ein einzelner Ausreißer keinen Flick auslöst.
      p.scrollVelocity =
        p.scrollVelocity == null
          ? instant
          : p.scrollVelocity * 0.6 + instant * 0.4;

      p.lastScrollT = now;
      p.lastScrollY = clientY;
    }

    const dy = clientY - p.startY;
    p.scrollEl.scrollTop = p.startScrollTop - dy;
  }

  function stopCalendarScrollMomentum() {
    if (!calendarScrollMomentumRaf) return;

    cancelAnimationFrame(calendarScrollMomentumRaf);
    calendarScrollMomentumRaf = 0;
  }

  /*
    Ohne natives Scrolling gäbe es auch keinen Schwung. Der Flick wird
    deshalb nachgebaut: exponentiell abklingende Geschwindigkeit, Stopp
    am Rand oder sobald der Kalender die Geste erneut übernimmt.
  */
  function startCalendarScrollMomentum(p) {
    stopCalendarScrollMomentum();

    const el = p?.scrollEl;
    const velocity = p?.scrollVelocity || 0;

    if (!el || !el.isConnected) return;
    if (Math.abs(velocity) < CALENDAR_SCROLL_FLICK_MIN_VELOCITY) return;

    // Ein Halt vor dem Loslassen darf keinen Schwung erzeugen.
    if (performance.now() - (p.lastScrollT ?? 0) > 90) return;

    let v = Math.max(-4, Math.min(4, velocity));
    let last = performance.now();

    const tick = (now) => {
      const dt = Math.min(32, now - last);
      last = now;

      const before = el.scrollTop;
      el.scrollTop = before - v * dt;

      v *= CALENDAR_SCROLL_FLICK_DECAY ** dt;

      if (
        !el.isConnected ||
        Math.abs(v) < 0.02 ||
        Math.abs(el.scrollTop - before) < 0.5
      ) {
        calendarScrollMomentumRaf = 0;
        return;
      }

      calendarScrollMomentumRaf = requestAnimationFrame(tick);
    };

    calendarScrollMomentumRaf = requestAnimationFrame(tick);
  }

  function pointerTypeSupportedForCalendarSwipe(e) {
    return e.pointerType === 'touch' || e.pointerType === 'pen';
  }

  function startStageForPointer(p) {
    if (!p) return;

    /*
      ensureInteractiveCalendarSwipeStage() erzeugt die Stage synchron,
      bevor prev/next async gebaut werden.
    */
    if (!p.stagePromise) {
      p.stagePromise = ensureInteractiveCalendarSwipeStage(p.token)
        .then((st) => {
          if (!st) return null;
          if (!calendarSwipePointer || calendarSwipePointer.token !== p.token) return null;

          const latestDx = calendarSwipePointer.lastX - calendarSwipePointer.startX;
          applyInteractiveCalendarSwipeDelta(latestDx);

          return st;
        })
        .catch((err) => {
          console.warn('[YANTA Calendar] swipe stage failed', err);
          return null;
        });
    }

    if (calendarInteractiveSwipeState) {
      const latestDx = p.lastX - p.startX;
      applyInteractiveCalendarSwipeDelta(latestDx);
    }
  }

  function beginGesture({
    clientX,
    clientY,
    pointerId,
    pointerType = '',
    target,
  }) {
    stopCalendarScrollMomentum();

    if (!fc) return;
    if (!calendarMobile()) return;
    if (calendarNavAnimating) return;
    if (calendarInteractiveSwipeState) return;

    if (pointerType === 'mouse') return;

    /*
      Blättern per Wisch gibt es nur in animierbaren Views und nicht am
      Display-Rand (dort gehört die horizontale Geste dem System).
      Vertikales Scrollen bleibt in beiden Fällen erlaubt — sonst wäre
      z. B. die Listenansicht gar nicht scrollbar.
    */
    const canSwipe =
      calendarViewSupportsHorizontalAnimation() &&
      !(
        pointerType === 'touch' &&
        (
          clientX <= CALENDAR_SWIPE_EDGE_GUARD_PX ||
          clientX >= window.innerWidth - CALENDAR_SWIPE_EDGE_GUARD_PX
        )
      );

    if (!target || interactiveTargetBlocked(target)) {
      calendarSwipePointer = null;
      return;
    }

    const viewHarness = target.closest?.('.fc-view-harness, .fc-view-harness-active');

    if (!viewHarness) {
      calendarSwipePointer = null;
      return;
    }

    const scrollEl = calendarScrollHostFor(target);

    calendarSwipeToken++;

    const startedOnEvent = !!target.closest?.('.fc-event');
    const cellTapInput = startedOnEvent
      ? null
      : calendarLongPressEventInputFromTarget(target, clientX);

    calendarSwipePointer = {
      token: calendarSwipeToken,
      pointerId,
      pointerType,

      startX: clientX,
      startY: clientY,
      lastX: clientX,
      lastY: clientY,

      canSwipe,

      scrollEl,
      startScrollTop: scrollEl?.scrollTop || 0,
      scrollVelocity: null,
      lastScrollY: clientY,
      lastScrollT: null,

      startT: performance.now(),

      /*
        pending:
          Noch nicht entschieden.

        swipe:
          YANTA besitzt horizontale Geste.

        manual-scroll:
          YANTA scrollt vertikal.

        cell-longpress:
          legacy mode, aktuell nicht aktiv.
      */
      mode: 'pending',

      stagePromise: null,

      /*
        Event-start:
        - schneller horizontaler Move vor eventLongPressDelay => Kalender-Swipe
        - nach eventLongPressDelay => FullCalendar darf DnD übernehmen
      */
      startedOnEvent,

      /*
        Tap auf leere Zelle wird im pointerup selbst verarbeitet.
        Dadurch sind wir nicht von FullCalendar dateClick abhängig.
      */
      cellTapInput,

      cellLongPressTimer: null,
      cellLongPressInput: null,
    };

    /*
      Kein Cell-LongPress mehr:
      - Tap auf leere Zelle öffnet Editor.
      - Long-Press auf leerer Zelle bleibt FullCalendar Range-Select.
      - Long-Press auf Event startet YANTA Mobile Event-DnD.
    */
    // armCalendarCellLongPress(calendarSwipePointer, target, clientX);

    armMobileEventDrag(calendarSwipePointer, target);
  }

  function moveGesture({
    clientX,
    clientY,
    pointerId,
    originalEvent,
  }) {
    const p = calendarSwipePointer;

    if (!p) return;
    if (p.pointerId !== pointerId) return;

    const dx = clientX - p.startX;
    const dy = clientY - p.startY;

    p.lastX = clientX;
    p.lastY = clientY;

    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (p.mode === 'event-drag') {
      updateMobileEventDrag(p, clientX, clientY, originalEvent);
      return;
    }

    /*
      Sobald der Finger relevant bewegt wird, ist es kein Tap/Long-Press
      auf eine leere Zelle mehr.
    */
    if (absX > 5 || absY > 5) {
      clearCalendarCellLongPressTimer(p);
    }

    if (p.mode === 'pending') {
      const age = performance.now() - p.startT;

      /*
        Finger fast ruhig:
        Nichts blockieren.
        - Event: YANTA startet nach CALENDAR_MOBILE_EVENT_LONG_PRESS_MS custom DnD.
        - leere Zelle: pointerup öffnet per Tap den Editor.
      */
      if (absX < 4 && absY < 4) {
        return;
      }

      /*
        Wenn auf Event gestartet wurde und vor dem Hold bewegt wird:
        Event-DnD-Timer abbrechen. Danach entscheidet Swipe/Scroll.
      */
      if (p.startedOnEvent && (absX > 6 || absY > 6)) {
        clearMobileEventDragTimer(p);
      }

      /*
        Wenn auf einem Event gestartet wurde und der Hold bereits erreicht ist,
        aber der Timer noch nicht lief, starten wir custom DnD hier defensiv.
      */
      if (
        p.startedOnEvent &&
        age >= CALENDAR_MOBILE_EVENT_LONG_PRESS_MS &&
        absX <= 10 &&
        absY <= 10
      ) {
        if (beginMobileEventDrag(p)) {
          updateMobileEventDrag(p, clientX, clientY, originalEvent);
          return;
        }
      }

      /*
        Long-Press auf leerer Zelle:
        Ab hier gehört die Geste FullCalendar für Range-Selection.
        Das stellt wieder her:
          Tag halten -> über weitere Tage ziehen -> beim Loslassen Editor öffnen.
      */
      if (
        !p.startedOnEvent &&
        age >= CALENDAR_CELL_SELECT_LONG_PRESS_MS
      ) {
        clearCalendarCellLongPressTimer(p);

        try {
          root.releasePointerCapture?.(p.pointerId);
        } catch {}

        calendarSwipePointer = null;
        cleanupInteractiveCalendarSwipe();
        cleanupPointerClasses();

        return;
      }

      /*
        Horizontale Absicht:
        Vor Timeout-Fallbacks claimen, damit schneller Swipe ab Event
        zuverlässig den Kalender blättert.
      */
      if (
        p.canSwipe &&
        absX >= CALENDAR_SWIPE_CLAIM_PX &&
        absX > absY * CALENDAR_SWIPE_CLAIM_RATIO
      ) {
        clearCalendarCellLongPressTimer(p);
        clearMobileEventDragTimer(p);

        p.mode = 'swipe';

        root.classList.add('yanta-cal-swiping');
        document.documentElement.classList.add('yanta-cal-swipe-priming');

        cleanupFullCalendarDragArtifacts();
        beginSwipeSelectionSuppression();

        startStageForPointer(p);

        safePreventDefault(originalEvent);
        originalEvent?.stopImmediatePropagation?.();

        applyInteractiveCalendarSwipeDelta(dx);
        return;
      }

      /*
        Vertikale Absicht.
      */
      if (p.scrollEl && absY >= 8 && absY > absX * 1.08) {
        clearCalendarCellLongPressTimer(p);
        clearMobileEventDragTimer(p);

        p.mode = 'manual-scroll';

        root.classList.add('yanta-cal-manual-scrolling');

        suppressCalendarSelectionFor(350);

        safePreventDefault(originalEvent);
        originalEvent?.stopImmediatePropagation?.();

        applyManualCalendarScroll(p, clientY);
        return;
      }

      /*
        Ambige Bewegung nach Entscheidungsfenster:
        Nur loslassen, wenn es KEIN potenzieller Long-Press-Select mehr ist.
        Für leere Zellen halten wir bis CALENDAR_CELL_SELECT_LONG_PRESS_MS offen.
      */
      if (
        age > CALENDAR_SWIPE_DECISION_TIMEOUT_MS &&
        (
          p.startedOnEvent ||
          age >= CALENDAR_CELL_SELECT_LONG_PRESS_MS
        )
      ) {
        clearCalendarCellLongPressTimer(p);
        clearMobileEventDragTimer(p);

        try {
          root.releasePointerCapture?.(p.pointerId);
        } catch {}

        calendarSwipePointer = null;
        cleanupInteractiveCalendarSwipe();
        cleanupPointerClasses();
        return;
      }

      return;
    }

    if (p.mode === 'manual-scroll') {
      suppressCalendarSelectionFor(350);

      safePreventDefault(originalEvent);
      originalEvent?.stopImmediatePropagation?.();

      applyManualCalendarScroll(p, clientY);
      return;
    }

    if (p.mode === 'swipe') {
      beginSwipeSelectionSuppression();
      cleanupFullCalendarDragArtifacts();

      safePreventDefault(originalEvent);
      originalEvent?.stopImmediatePropagation?.();

      applyInteractiveCalendarSwipeDelta(dx);
    }
  }

  function endGesture({
    clientX,
    clientY,
    pointerId,
    originalEvent,
    cancelled = false,
  }) {
    const p = calendarSwipePointer;

    if (!p) return;
    if (p.pointerId !== pointerId) return;

    clearCalendarCellLongPressTimer(p);
    clearMobileEventDragTimer(p);

    const mode = p.mode;
    const age = performance.now() - p.startT;
    const movedX = Math.abs((clientX ?? p.lastX) - p.startX);
    const movedY = Math.abs((clientY ?? p.lastY) - p.startY);

    calendarSwipePointer = null;
    calendarSwipeToken++;

    cleanupPointerClasses();

    if (cancelled) {
      if (mode === 'event-drag') {
        safePreventDefault(originalEvent);
        originalEvent?.stopImmediatePropagation?.();

        finishMobileEventDrag(p, {
          cancelled: true,
        });

        return;
      }

      finishInteractiveCalendarSwipe({
        cancelled: true,
      }).catch(() => {
        cleanupInteractiveCalendarSwipe();
        endSwipeSelectionSuppression();
      });

      return;
    }

    if (mode === 'event-drag') {
      safePreventDefault(originalEvent);
      originalEvent?.stopImmediatePropagation?.();

      finishMobileEventDrag(p, {
        cancelled: false,
      });

      scheduleCalendarSwipePrewarm();
      return;
    }

    /*
      Tap auf gespeichertes Event:
      Mobile öffnet den Event-Editor selbst.

      Hintergrund:
      Wenn wir hier später pauschal endSwipeSelectionSuppression() aufrufen,
      setzt das calendarSuppressSelectUntil. Der danach kommende
      FullCalendar eventClick wird dann geblockt und das Event öffnet nicht.
    */
    const eventTapId = p.eventDrag?.id || '';

    const isCleanStoredEventTap =
      mode === 'pending' &&
      p.startedOnEvent &&
      !!eventTapId &&
      movedX <= 6 &&
      movedY <= 6 &&
      age <= 650;

if (isCleanStoredEventTap) {
      cleanupInteractiveCalendarSwipe();
      cleanupMobileEventDrag(p);
      suppressCalendarSelectionFor(500);
      safePreventDefault(originalEvent);
      originalEvent?.stopImmediatePropagation?.();
      try {
        fc?.unselect?.();
      } catch {}
      /*
        Mobil in Monats-/Wochenansicht:
        Tap auf ein Event öffnet erst die Tagesansicht dieses Tages.
        Erst in der Tagesansicht öffnet ein Tap den Event-Editor.
      */
      if (calendarMobileTapShouldOpenDay()) {
        const fcEvent = fc?.getEventById?.(eventTapId);
        const tapDate =
          fcEvent?.start ||
          state.calendarEvents.get(eventTapId)?.start ||
          new Date();
        openCalendarDayViewAt(tapDate);
      } else {
        openEventEditor({
          id: eventTapId,
        });
      }
      scheduleCalendarSwipePrewarm();
      return;
    }

    /*
      Tap auf leeren Tag/Slot:
      Wir machen das selbst, weil FullCalendar dateClick mit unserer
      mobile Gesture-Schicht nicht zuverlässig genug ist.
    */
    const isCleanTap =
      mode === 'pending' &&
      !p.startedOnEvent &&
      !!p.cellTapInput &&
      movedX <= 6 &&
      movedY <= 6 &&
      age <= 550;

      if (isCleanTap) {
        cleanupInteractiveCalendarSwipe();
        suppressCalendarSelectionFor(500);
        safePreventDefault(originalEvent);
        originalEvent?.stopImmediatePropagation?.();
        try {
          fc?.unselect?.();
        } catch {}
        if (calendarMobileTapShouldOpenDay()) {
          openCalendarDayViewAt(p.cellTapInput.start);
        } else {
          openEventEditor(p.cellTapInput);
        }
        return;
      }

    /*
      Kein Fallback-Navigate.
      Wenn nicht interaktiv geclaimt wurde, darf der Monat nicht springen.

      Wichtig:
      Bei einem normalen pending Event-Tap NICHT pauschal
      endSwipeSelectionSuppression() ausführen. Sonst wird der anschließende
      FullCalendar eventClick unterdrückt.
    */
    if (mode !== 'swipe') {
      cleanupInteractiveCalendarSwipe();
      cleanupMobileEventDrag(p);

      if (mode === 'manual-scroll') {
        startCalendarScrollMomentum(p);
      }

      if (
        mode === 'manual-scroll' ||
        mode === 'cell-longpress' ||
        calendarSwipeSelectionSuppressed
      ) {
        endSwipeSelectionSuppression();
      }

      scheduleCalendarSwipePrewarm();
      return;
    }

    beginSwipeSelectionSuppression();

    safePreventDefault(originalEvent);
    originalEvent?.stopImmediatePropagation?.();

    cleanupFullCalendarDragArtifacts();
    cleanupMobileEventDrag(p);

    if (!calendarInteractiveSwipeState) {
      cleanupInteractiveCalendarSwipe();
      endSwipeSelectionSuppression();
      scheduleCalendarSwipePrewarm();
      return;
    }

    finishInteractiveCalendarSwipe().catch((err) => {
      console.warn('[YANTA Calendar] interactive swipe finish failed', err);
      cleanupInteractiveCalendarSwipe();
      endSwipeSelectionSuppression();
    });
  }

  /*
    Pointer Events sind die Hauptstrecke.
    Wichtig: pointerdown wird NICHT verhindert, damit FullCalendar
    Long-Press weiterhin starten kann.
  */
  root.addEventListener('pointerdown', (e) => {
    if (!pointerTypeSupportedForCalendarSwipe(e)) return;
    if (e.isPrimary === false) return;

    beginGesture({
      clientX: e.clientX,
      clientY: e.clientY,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      target: e.target,
    });

    if (calendarSwipePointer?.pointerId === e.pointerId) {
      try {
        root.setPointerCapture?.(e.pointerId);
      } catch {}
    }
  }, {
    capture: true,
    passive: false,
  });

  document.addEventListener('pointermove', (e) => {
    if (!pointerTypeSupportedForCalendarSwipe(e)) return;

    moveGesture({
      clientX: e.clientX,
      clientY: e.clientY,
      pointerId: e.pointerId,
      originalEvent: e,
    });
  }, {
    capture: true,
    passive: false,
  });

  document.addEventListener('pointerup', (e) => {
    if (!pointerTypeSupportedForCalendarSwipe(e)) return;

    try {
      root.releasePointerCapture?.(e.pointerId);
    } catch {}

    endGesture({
      clientX: e.clientX,
      clientY: e.clientY,
      pointerId: e.pointerId,
      originalEvent: e,
    });
  }, {
    capture: true,
    passive: false,
  });

  document.addEventListener('pointercancel', (e) => {
    if (!pointerTypeSupportedForCalendarSwipe(e)) return;

    try {
      root.releasePointerCapture?.(e.pointerId);
    } catch {}

    endGesture({
      clientX: e.clientX,
      clientY: e.clientY,
      pointerId: e.pointerId,
      originalEvent: e,
      cancelled: true,
    });
  }, {
    capture: true,
    passive: false,
  });

  /*
    FullCalendar kann intern zusätzlich TouchEvents hören.
    Sobald YANTA die Geste übernommen hat, blocken wir diese Events.
    Wichtig: nur nach Claim, nie bei ruhigem Long-Press.
  */
  if (window.PointerEvent) {
    const blockClaimedNativeTouch = (e) => {
      if (!root.contains(e.target)) return;

      const claimed =
        calendarInteractiveSwipeState ||
        calendarSwipePointer?.mode === 'swipe' ||
        calendarSwipePointer?.mode === 'manual-scroll' ||
        calendarSwipeSelectionSuppressed;

      if (!claimed) return;

      safePreventDefault(e);
      e.stopImmediatePropagation?.();
    };

    document.addEventListener('touchmove', blockClaimedNativeTouch, {
      capture: true,
      passive: false,
    });

    document.addEventListener('touchend', blockClaimedNativeTouch, {
      capture: true,
      passive: false,
    });

    document.addEventListener('touchcancel', blockClaimedNativeTouch, {
      capture: true,
      passive: false,
    });
  }
}

function calendarSurfaceVisible() {
  if (calendarMode === 'pane') {
    return isSidePaneOpen('calendar') && !!$('calendar')?.isConnected;
  }

  const surface = $('calendarSurface');
  return !!surface && !surface.hidden && state.surface === 'calendar';
}

function calendarHeightHost() {
  const calendarEl = $('calendar');
  return calendarEl?.parentElement || calendarEl || null;
}

function measuredCalendarHeight() {
  const host = calendarHeightHost();

  if (!host) return 650;

  const rect = host.getBoundingClientRect();
  const h = Math.floor(rect.height || 0);

  return Math.max(360, h || 650);
}

function resizeCalendarNow({
  render = false,
} = {}) {
  if (!fc) return;
  if (!calendarSurfaceVisible()) return;

  const mobile = calendarMobile();

  /*
    Mobile:
    FullCalendar darf natürlich wachsen. Der Parent .yanta-calendar-host scrollt.

    UX-Policy:
    - Long-Press Select bleibt möglich.
    - Event-DnD ist auf Mobile erlaubt, aber erst nach Long-Press.
    - YANTA übernimmt horizontale Swipes früh.
    - selectMinDistance verhindert accidental drag-select.
  */
  if (mobile) {
    if (lastCalendarMobileMode !== true) {
      lastCalendarMobileMode = true;
      lastCalendarHeight = 0;

      try {
        fc.setOption('selectable', true);

        /*
          Mobile-DnD bleibt über YANTA custom logic,
          FullCalendar-DnD bleibt aus.
        */
        fc.setOption('editable', false);
        fc.setOption('eventDragMinDistance', CALENDAR_MOBILE_EVENT_DRAG_MIN_DISTANCE_PX);
        fc.setOption('selectMinDistance', 18);

        fc.setOption('longPressDelay', 650);
        fc.setOption('selectLongPressDelay', 650);
        fc.setOption('eventLongPressDelay', CALENDAR_MOBILE_EVENT_LONG_PRESS_MS);

        /*
          Wichtig: nicht auto, sondern verfügbare Host-Höhe nutzen.
        */
        fc.setOption('expandRows', true);
      } catch {}
    }

    const h = measuredCalendarHeight();

    if (Math.abs(h - lastCalendarHeight) > 2) {
      lastCalendarHeight = h;

      try {
        fc.setOption('height', h);
        fc.setOption('contentHeight', h);
        fc.setOption('expandRows', true);
      } catch {}
    }

    try {
      fc.updateSize();
    } catch {}

    if (render) {
      renderCalendarEvents();
    }

    return;
  }

  /*
    Desktop/tablet:
    Fixed-height hardened behavior.
  */
  if (lastCalendarMobileMode !== false) {
    lastCalendarMobileMode = false;
    lastCalendarHeight = 0;

    try {
      fc.setOption('height', measuredCalendarHeight());
      fc.setOption('contentHeight', measuredCalendarHeight());
      fc.setOption('expandRows', true);

      fc.setOption('selectable', true);
      fc.setOption('editable', true);
      fc.setOption('eventDragMinDistance', 5);

      fc.setOption('selectMinDistance', 0);

      fc.setOption('longPressDelay', 1000);
      fc.setOption('selectLongPressDelay', 1000);
      fc.setOption('eventLongPressDelay', 1000);
    } catch {}
  }

  const h = measuredCalendarHeight();

  if (Math.abs(h - lastCalendarHeight) > 2) {
    lastCalendarHeight = h;

    try {
      fc.setOption('height', h);
      fc.setOption('contentHeight', h);
    } catch {}
  }

  try {
    fc.updateSize();
  } catch {}

  if (render) {
    renderCalendarEvents();
  }
}

function scheduleCalendarResize({
  render = false,
} = {}) {
  if (!fc) return;
  if (!calendarSurfaceVisible()) return;

  if (calendarResizeScheduled) return;
  calendarResizeScheduled = true;

  requestAnimationFrame(() => {
    calendarResizeScheduled = false;

    resizeCalendarNow({ render });

    requestAnimationFrame(() => {
      resizeCalendarNow({ render });
    });
  });
}

function setupCalendarResizeObserver() {
  if (calendarResizeObserver) return;

  const host = calendarHeightHost();
  if (!host) return;

  if (typeof ResizeObserver !== 'undefined') {
    calendarResizeObserver = new ResizeObserver(() => {
      scheduleCalendarResize();
    });

    calendarResizeObserver.observe(host);
  }

  CALENDAR_MOBILE_MQ.addEventListener?.('change', () => {
    lastCalendarMobileMode = null;
    lastCalendarHeight = 0;

    scheduleCalendarResize({ render: true });
  });

  window.addEventListener('resize', () => {
    invalidateCalendarSwipeCache();
    scheduleCalendarResize();
    scheduleCalendarSwipePrewarm();
  });

  window.addEventListener('yanta-sidebar-resized', () => {
    invalidateCalendarSwipeCache();
    scheduleCalendarResize();
    scheduleCalendarSwipePrewarm();
  });

  window.addEventListener('yanta-theme-change', () => {
    if (!fc) return;

    scheduleCalendarThemePaint();
  });

  window.addEventListener('yanta-appearance-changed', () => {
    if (!fc) return;

    scheduleCalendarThemePaint();
  });
}

function scheduleCalendarRender() {
  if (batchDepth > 0) return;
  if (!fc) return;
  if (!calendarSurfaceVisible()) return;

  if (renderScheduled) return;
  renderScheduled = true;

  requestAnimationFrame(() => {
    renderScheduled = false;

    if (!fc || !calendarSurfaceVisible()) return;

    resizeCalendarNow();
    renderCalendarEvents();
  });
}

async function withCalendarBatch(fn) {
  batchDepth++;

  try {
    return await fn();
  } finally {
    batchDepth--;
    scheduleCalendarRender();
  }
}

function isoOrNull(v) {
  if (!v) return null;

  const d = v instanceof Date
    ? v
    : new Date(v);

  if (Number.isNaN(d.getTime())) return null;

  return d.toISOString();
}

function localInputValue(iso, allDay = false) {
  if (!iso) return '';

  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';

  const pad = (n) => String(n).padStart(2, '0');

  if (allDay) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInput(value, allDay = false) {
  if (!value) return null;

  if (allDay) {
    return new Date(value + 'T00:00:00').toISOString();
  }

  return new Date(value).toISOString();
}

function sameLocalDay(a, b) {
  const da = dateLikeToLocalDate(a);
  const db = dateLikeToLocalDate(b);

  if (!da || !db) return false;

  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

function addDaysToStoredAllDayValue(value, days) {
  const d = dateLikeToLocalDate(value);
  if (!d) return value || null;

  d.setDate(d.getDate() + days);

  return localDateKeyFromDate(d);
}

/**
 * YANTA stores all-day end dates as user-facing inclusive dates.
 * FullCalendar expects all-day end dates as exclusive dates.
 */
function calendarEndForFullCalendar(ev) {
  if (!ev?.end) return undefined;

  if (!ev.allDay) {
    return ev.end;
  }

  return addDaysToStoredAllDayValue(ev.end, 1);
}

/**
 * FullCalendar gives all-day end dates as exclusive dates.
 * YANTA stores them as inclusive dates in the editor/data model.
 */
function fcExclusiveAllDayEndToStoredInclusive(value) {
  if (!value) return null;

  const d = value instanceof Date ? new Date(value) : new Date(value);
  if (Number.isNaN(d.getTime())) return null;

  d.setDate(d.getDate() - 1);

  return localInputValue(d, true);
}

function normalizeCalendarEventEnd({ start, end, allDay }) {
  if (!end) return null;

  if (allDay && sameLocalDay(start, end)) {
    return null;
  }

  return end;
}

function calendarEditorRangeIsValid({
  start,
  end,
  allDay = false,
}) {
  if (!start) {
    return {
      ok: false,
      message: i18n('calendar.editor.startRequired'),
    };
  }

  // Empty end is valid.
  if (!end) {
    return {
      ok: true,
    };
  }

  const startDate = dateLikeToLocalDate(start);
  const endDate = dateLikeToLocalDate(end);

  if (!startDate || !endDate) {
    return {
      ok: false,
      message: i18n('calendar.editor.invalidRange'),
    };
  }

  if (allDay) {
    const s = startOfLocalDay(startDate).getTime();
    const e = startOfLocalDay(endDate).getTime();

    if (e < s) {
      return {
        ok: false,
        message: i18n('calendar.editor.endDateBeforeStart'),
      };
    }

    return {
      ok: true,
    };
  }

  if (endDate.getTime() <= startDate.getTime()) {
    return {
      ok: false,
      message: i18n('calendar.editor.endTimeBeforeStart'),
    };
  }

  return {
    ok: true,
  };
}

// ============================================================
// Modern YANTA Date/Time Picker
// Mobile-first replacement for native browser date inputs.
// ============================================================

function localDateKeyFromDate(date) {
  const d = date instanceof Date ? date : new Date(date);

  if (Number.isNaN(d.getTime())) return '';

  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

function cloneDate(d) {
  return new Date(d.getTime());
}

function startOfLocalDay(d) {
  const x = cloneDate(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function addLocalDays(d, days) {
  const x = cloneDate(d);
  x.setDate(x.getDate() + days);
  return x;
}

function sameLocalDate(a, b) {
  if (!a || !b) return false;

  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function monthLabel(year, month) {
  const prefs = getCalendarPreferences();

  try {
    return new Intl.DateTimeFormat(fullCalendarLocale(prefs), {
      month: 'long',
      year: 'numeric',
    }).format(new Date(year, month, 1));
  } catch {
    return `${year}-${String(month + 1).padStart(2, '0')}`;
  }
}

function weekdayLabelsForPicker() {
  const prefs = getCalendarPreferences();
  const weekStart = Number(prefs.weekStart ?? 1);
  const base = new Date(2026, 4, 3); // Sunday 2026-05-03

  const out = [];

  for (let i = 0; i < 7; i++) {
    const day = (weekStart + i) % 7;
    const d = addLocalDays(base, day);

    try {
      out.push(new Intl.DateTimeFormat(fullCalendarLocale(prefs), {
        weekday: 'short',
      }).format(d));
    } catch {
      out.push(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]);
    }
  }

  return out;
}

function ensureCalendarDateTimePickerModal() {
  if (calendarDateTimePickerModal) return calendarDateTimePickerModal;

  calendarDateTimePickerModal = document.createElement('div');
  calendarDateTimePickerModal.className = 'modal yanta-calendar-datetime-picker-modal';
  calendarDateTimePickerModal.hidden = true;

  calendarDateTimePickerModal.addEventListener('click', (e) => {
    if (e.target === calendarDateTimePickerModal) {
      closeCalendarDateTimePicker();
    }

    if (e.target.closest?.('[data-ydtp-close]')) {
      closeCalendarDateTimePicker();
    }
  });

  document.body.append(calendarDateTimePickerModal);

  return calendarDateTimePickerModal;
}

function closeCalendarDateTimePicker({
  fromHistory = false,
} = {}) {
  closeCalendarOverlayBackedModal(
    CALENDAR_OVERLAY_IDS.DATETIME_PICKER,
    () => {
      if (calendarDateTimePickerModal) {
        calendarDateTimePickerModal.hidden = true;
      }
    },
    {
      fromHistory,
    }
  );
}

function openCalendarDateTimePicker({
  title = i18n('calendar.picker.pickDate'),
  value = null,
  allDay = false,
  allowClear = false,
  allowAllDayToggle = true,
  onPick = null,
  fromHistory = false,
} = {}) {
  const modal = ensureCalendarDateTimePickerModal();
  registerCalendarFullscreenModalRoutes();
  lastCalendarDateTimePickerOptions = {
    title,
    value,
    allDay,
    allowClear,
    allowAllDayToggle,
    onPick,
  };
  openCalendarOverlayState(
    CALENDAR_OVERLAY_IDS.DATETIME_PICKER,
    {
      title,
    },
    {
      fromHistory,
    }
  );
  /*
    All-Day ist jetzt Picker-interner State.
    Der "Time"-Tab ist nie disabled; stattdessen gibt es dort einen
    All-Day-Schalter. onPick liefert { allDay } als zweites Argument.
  */
  let isAllDay = !!allDay;
  let selected =
    dateLikeToLocalDate(value) ||
    new Date();
  selected = cloneDate(selected);
  selected.setSeconds(0, 0);
  if (isAllDay) {
    selected.setHours(0, 0, 0, 0);
  }
  let viewYear = selected.getFullYear();
  let viewMonth = selected.getMonth();
  let mode = 'date'; // date | time

  /*
    Nach dem Umschalten auf Tastatur-Eingabe soll das Stundenfeld direkt
    den Fokus (und mobil die Zifferntastatur) bekommen — aber nur dann,
    nicht bei jedem Re-Render.
  */
  let focusTimeEntry = false;

  const render = () => {
    const currentPrefs = getCalendarPreferences();
    const hour12 = currentPrefs.timeFormat === '12';
    const keyboardTimeEntry = calendarPickerTimeEntry === 'keyboard';
    const selectedHour = selected.getHours();
    const selectedMinute = selected.getMinutes();
    const hour12Value = selectedHour % 12 || 12;
    const isPm = selectedHour >= 12;
    const weekdays = weekdayLabelsForPicker();
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const weekStart = Number(currentPrefs.weekStart ?? 1);
    const offset = (firstOfMonth.getDay() - weekStart + 7) % 7;
    const gridStart = addLocalDays(firstOfMonth, -offset);
    const today = startOfLocalDay(new Date());
    const daysHtml = [];
    for (let i = 0; i < 42; i++) {
      const d = addLocalDays(gridStart, i);
      const inMonth = d.getMonth() === viewMonth;
      const selectedDay = sameLocalDate(d, selected);
      const todayDay = sameLocalDate(d, today);
      daysHtml.push(`
        <button
          type="button"
          class="yanta-dtp-day ${inMonth ? '' : 'is-out'} ${selectedDay ? 'selected' : ''} ${todayDay ? 'today' : ''}"
          data-ydtp-day="${escapeAttr(localDateKeyFromDate(d))}">
          <span>${d.getDate()}</span>
        </button>
      `);
    }
    const minuteSet = new Set();
    for (let m = 0; m < 60; m += 5) {
      minuteSet.add(m);
    }
    minuteSet.add(selectedMinute);
    const minutes = [...minuteSet].sort((a, b) => a - b);
    const hoursHtml = hour12
      ? Array.from({ length: 12 }, (_, i) => i + 1).map((h) => `
          <button
            type="button"
            class="yanta-dtp-wheel-item ${h === hour12Value ? 'selected' : ''}"
            data-ydtp-hour12="${h}">
            ${h}
          </button>
        `).join('')
      : Array.from({ length: 24 }, (_, h) => `
          <button
            type="button"
            class="yanta-dtp-wheel-item ${h === selectedHour ? 'selected' : ''}"
            data-ydtp-hour="${h}">
            ${String(h).padStart(2, '0')}
          </button>
        `).join('');
    const minutesHtml = minutes.map((m) => `
      <button
        type="button"
        class="yanta-dtp-wheel-item ${m === selectedMinute ? 'selected' : ''}"
        data-ydtp-minute="${m}">
        ${String(m).padStart(2, '0')}
      </button>
    `).join('');
    modal.innerHTML = `
      <div class="modal-card yanta-calendar-datetime-card">
        <header class="yanta-dtp-head">
          <div>
            <div class="yanta-dtp-kicker">${escapeHtml(title)}</div>
            <div class="yanta-dtp-value">
              ${escapeHtml(formatCalendarDateTime(selected, {
                allDay: isAllDay,
                editor: true,
                includeWeekday: true,
              }))}
            </div>
          </div>
          <button class="icon-btn" data-ydtp-close title="${escapeAttr(i18n('common.close'))}">${lucide('x', 16)}</button>
        </header>
        <div class="yanta-dtp-tabs">
          <button class="${mode === 'date' ? 'active' : ''}" data-ydtp-mode="date">
            ${lucide('calendar-days', 14)} ${escapeHtml(i18n('calendar.picker.date'))}
          </button>
          <button class="${mode === 'time' ? 'active' : ''}" data-ydtp-mode="time">
            ${lucide('clock', 14)} ${escapeHtml(i18n('calendar.picker.time'))}
          </button>
        </div>
        <div class="yanta-dtp-body">
          <section class="yanta-dtp-panel ${mode === 'date' ? 'active' : ''}" data-ydtp-panel="date">
            <div class="yanta-dtp-month-row">
              <button type="button" class="icon-btn" data-ydtp-month="-1">${lucide('chevron-left', 17)}</button>
              <strong>${escapeHtml(monthLabel(viewYear, viewMonth))}</strong>
              <button type="button" class="icon-btn" data-ydtp-month="1">${lucide('chevron-right', 17)}</button>
            </div>
            <div class="yanta-dtp-weekdays">
              ${weekdays.map((w) => `<span>${escapeHtml(w)}</span>`).join('')}
            </div>
            <div class="yanta-dtp-grid">
              ${daysHtml.join('')}
            </div>
          </section>
          <section class="yanta-dtp-panel ${mode === 'time' ? 'active' : ''}" data-ydtp-panel="time">
            ${
              allowAllDayToggle
                ? `
                  <label class="switch yanta-calendar-switch yanta-dtp-allday-row">
                    <input type="checkbox" data-ydtp-allday ${isAllDay ? 'checked' : ''} />
                    <span>${escapeHtml(i18n('calendarWidget.allDay'))}</span>
                  </label>
                `
                : ''
            }
            ${
              isAllDay
                ? `
                  <div class="yanta-dtp-allday-hint">
                    ${escapeHtml(i18n('calendar.picker.allDayHint'))}<br>
                    ${escapeHtml(i18n('calendar.picker.allDayHint2'))}
                  </div>
                `
                : `
                  ${
                    keyboardTimeEntry
                      ? `<div class="yanta-dtp-time-keyboard" data-ydtp-keyboard></div>`
                      : `
                        <div class="yanta-dtp-time-display">
                          ${escapeHtml(formatCalendarEditorTimePart(selected))}
                        </div>
                        <div class="yanta-dtp-time-wheels ${hour12 ? 'is-12h' : ''}">
                          <div class="yanta-dtp-wheel" data-wheel="hour">
                            <div class="yanta-dtp-wheel-label">${escapeHtml(i18n('calendar.picker.hour'))}</div>
                            ${hoursHtml}
                          </div>
                          <div class="yanta-dtp-wheel" data-wheel="minute">
                            <div class="yanta-dtp-wheel-label">${escapeHtml(i18n('calendar.picker.minute'))}</div>
                            ${minutesHtml}
                          </div>
                          ${hour12 ? `
                            <div class="yanta-dtp-ampm">
                              <button type="button" class="${!isPm ? 'selected' : ''}" data-ydtp-ampm="am">AM</button>
                              <button type="button" class="${isPm ? 'selected' : ''}" data-ydtp-ampm="pm">PM</button>
                            </div>
                          ` : ''}
                        </div>
                      `
                  }
                  <button type="button" class="yanta-dtp-entry-toggle" data-ydtp-entry>
                    ${lucide(keyboardTimeEntry ? 'clock' : 'keyboard', 14)}
                    ${escapeHtml(keyboardTimeEntry ? i18n('calendar.picker.pickFromList') : i18n('calendar.picker.enterTime'))}
                  </button>
                `
            }
          </section>
        </div>
        <footer class="yanta-dtp-foot">
          ${allowClear ? `<button type="button" class="btn" data-ydtp-clear>${escapeHtml(i18n('calendar.picker.clear'))}</button>` : ''}
          <button type="button" class="btn" data-ydtp-today>${escapeHtml(isAllDay ? i18n('calendarWidget.today') : i18n('calendar.picker.now'))}</button>
          <span class="grow"></span>
          <button type="button" class="btn" data-ydtp-close>${escapeHtml(i18n('common.cancel'))}</button>
          <button type="button" class="btn primary" data-ydtp-ok>${escapeHtml(i18n('common.ok'))}</button>
        </footer>
      </div>
    `;
    modal.querySelectorAll('[data-ydtp-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mode = btn.dataset.ydtpMode || 'date';
        render();
      });
    });
    modal.querySelector('[data-ydtp-allday]')?.addEventListener('change', (e) => {
      isAllDay = !!e.target.checked;
      if (isAllDay) {
        selected.setHours(0, 0, 0, 0);
      } else {
        /*
          Beim Abwählen von All-Day sofort eine sinnvolle Default-Zeit setzen,
          damit nie ein "Datum ohne Uhrzeit" entsteht.
        */
        selected = new Date(applyCurrentDefaultTimeToDate(selected));
      }
      render();
    });
    modal.querySelector('[data-ydtp-entry]')?.addEventListener('click', () => {
      calendarPickerTimeEntry = keyboardTimeEntry ? 'wheel' : 'keyboard';
      focusTimeEntry = !keyboardTimeEntry;
      render();
    });

    /*
      Tastatur-Modus: dieselben Segmente wie im Editor-Feld, damit
      Stunde/Minute ohne Doppelpunkt-Taste eingebbar sind.
    */
    const keyboardHost = modal.querySelector('[data-ydtp-keyboard]');

    if (keyboardHost) {
      const segments = createCalendarTimeSegments({
        hour12,
        value: splitCalendarEditorSegments(
          calendarEditorInputValue(selected, false)
        ),
        onInput: ({ hour, minute, meridiem }) => {
          const parsed = parseCalendarEditorTimePart(
            `${hour}:${minute || '00'} ${meridiem}`.trim()
          );

          if (!parsed) return;

          selected.setHours(parsed.h, parsed.min, 0, 0);

          const valueEl = modal.querySelector('.yanta-dtp-value');

          if (valueEl) {
            valueEl.textContent = formatCalendarDateTime(selected, {
              allDay: isAllDay,
              editor: true,
              includeWeekday: true,
            });
          }
        },
      });

      segments.el.classList.add('is-large');
      keyboardHost.append(segments.el);

      if (focusTimeEntry) {
        focusTimeEntry = false;
        requestAnimationFrame(() => segments.focus());
      }
    }

    modal.querySelectorAll('[data-ydtp-month]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.ydtpMonth || 0);
        const next = new Date(viewYear, viewMonth + delta, 1);
        viewYear = next.getFullYear();
        viewMonth = next.getMonth();
        render();
      });
    });
    modal.querySelectorAll('[data-ydtp-day]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const date = localDateOnlyToDate(btn.dataset.ydtpDay);
        if (!date) return;
        const h = selected.getHours();
        const m = selected.getMinutes();
        selected = date;
        selected.setHours(isAllDay ? 0 : h, isAllDay ? 0 : m, 0, 0);
        if (!isAllDay) {
          mode = 'time';
        }
        render();
      });
    });
    modal.querySelectorAll('[data-ydtp-hour]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selected.setHours(Number(btn.dataset.ydtpHour || 0), selected.getMinutes(), 0, 0);
        render();
      });
    });
    modal.querySelectorAll('[data-ydtp-hour12]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const h12 = Number(btn.dataset.ydtpHour12 || 12);
        const currentlyPm = selected.getHours() >= 12;
        let h = h12 % 12;
        if (currentlyPm) h += 12;
        selected.setHours(h, selected.getMinutes(), 0, 0);
        render();
      });
    });
    modal.querySelectorAll('[data-ydtp-minute]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selected.setMinutes(Number(btn.dataset.ydtpMinute || 0), 0, 0);
        render();
      });
    });
    modal.querySelectorAll('[data-ydtp-ampm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const wantPm = btn.dataset.ydtpAmpm === 'pm';
        let h = selected.getHours();
        if (wantPm && h < 12) h += 12;
        if (!wantPm && h >= 12) h -= 12;
        selected.setHours(h, selected.getMinutes(), 0, 0);
        render();
      });
    });
    modal.querySelector('[data-ydtp-today]')?.addEventListener('click', () => {
      const n = new Date();
      selected = isAllDay ? startOfLocalDay(n) : n;
      selected.setSeconds(0, 0);
      viewYear = selected.getFullYear();
      viewMonth = selected.getMonth();
      render();
    });
    modal.querySelector('[data-ydtp-clear]')?.addEventListener('click', () => {
      onPick?.(null, { allDay: isAllDay });
      closeCalendarDateTimePicker();
    });
    modal.querySelector('[data-ydtp-ok]')?.addEventListener('click', () => {
      const picked = cloneDate(selected);
      if (isAllDay) {
        picked.setHours(0, 0, 0, 0);
      }
      onPick?.(picked.toISOString(), { allDay: isAllDay });
      closeCalendarDateTimePicker();
    });
    requestAnimationFrame(() => {
      modal
        .querySelector('.yanta-dtp-wheel-item.selected')
        ?.scrollIntoView({
          block: 'center',
          inline: 'nearest',
        });
    });
  };
  modal.hidden = false;
  armCalendarModalInputGuard();
  render();
}

// ============================================================
// Recurrence UX helpers
// ============================================================

/** Weekday name in the app language; i is 0 for Monday … 6 for Sunday. */
function recurrenceWeekdayName(i, style, fallback) {
  try {
    // 2026-05-04 is a Monday.
    return new Intl.DateTimeFormat(getLocale(), { weekday: style }).format(new Date(2026, 4, 4 + i));
  } catch {
    return fallback;
  }
}

const RECURRENCE_WEEKDAYS = [
  ['MO', 'Mon', 'Monday'],
  ['TU', 'Tue', 'Tuesday'],
  ['WE', 'Wed', 'Wednesday'],
  ['TH', 'Thu', 'Thursday'],
  ['FR', 'Fri', 'Friday'],
  ['SA', 'Sat', 'Saturday'],
  ['SU', 'Sun', 'Sunday'],
].map(([code, label, longLabel], i) => ({
  code,
  get label() { return recurrenceWeekdayName(i, 'short', label); },
  get longLabel() { return recurrenceWeekdayName(i, 'long', longLabel); },
}));

const RECURRENCE_SUMMARY_KEYS = {
  DAILY: 'calendar.recurrence.summary.daily',
  WEEKLY: 'calendar.recurrence.summary.weekly',
  MONTHLY: 'calendar.recurrence.summary.monthly',
  YEARLY: 'calendar.recurrence.summary.yearly',
};

const RECURRENCE_CUSTOM_UNIT_TO_FREQ = {
  days: 'DAILY',
  weeks: 'WEEKLY',
  months: 'MONTHLY',
  years: 'YEARLY',
};

function parseRRuleParts(rrule = '') {
  const out = {};

  for (const part of String(rrule || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;

    const key = part.slice(0, idx).trim().toUpperCase();
    const value = part.slice(idx + 1).trim();

    if (key) out[key] = value;
  }

  return out;
}

function weekdayCodeForDate(value) {
  const d = dateLikeToLocalDate(value);
  if (!d) return '';

  return ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][d.getDay()] || '';
}

function weekdayLongLabel(code) {
  return RECURRENCE_WEEKDAYS.find((d) => d.code === code)?.longLabel || code;
}

function ordinal(n) {
  const num = Number(n);

  if (num === -1) return i18n('calendar.recurrence.nth.last');
  if (num >= 1 && num <= 5) return i18n(`calendar.recurrence.nth.${num}`);

  const abs = Math.abs(num);
  const suffix =
    abs % 10 === 1 && abs % 100 !== 11
      ? 'st'
      : abs % 10 === 2 && abs % 100 !== 12
        ? 'nd'
        : abs % 10 === 3 && abs % 100 !== 13
          ? 'rd'
          : 'th';

  return `${abs}${suffix}`;
}

function ordinalInMonth(dateLike) {
  const d = dateLikeToLocalDate(dateLike);
  if (!d) return 1;

  return Math.floor((d.getDate() - 1) / 7) + 1;
}

function monthDayLabel(dateLike) {
  const d = dateLikeToLocalDate(dateLike);
  return d ? d.getDate() : 1;
}

function monthNameDayLabel(dateLike) {
  const d = dateLikeToLocalDate(dateLike);
  if (!d) return '';

  try {
    return new Intl.DateTimeFormat(getLocale(), {
      month: 'long',
      day: 'numeric',
    }).format(d);
  } catch {
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }
}

function rruleUntilToEditorInput(value = '') {
  const raw = String(value || '').trim();
  if (!raw) return '';

  let d = null;

  let m = raw.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);

  if (m) {
    d = new Date(Date.UTC(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6])
    ));
  }

  if (!d) {
    m = raw.match(/^(\d{4})(\d{2})(\d{2})$/);

    if (m) {
      d = new Date(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        0,
        0,
        0,
        0
      );
    }
  }

  if (!d || Number.isNaN(d.getTime())) return '';

  return calendarEditorInputValue(d.toISOString(), true);
}

function recurrenceUiFromEvent(ev = {}) {
  const rrule = ev.recurrence?.rrule || '';
  const parts = parseRRuleParts(rrule);
  const freq = parts.FREQ || '';
  const byday = parts.BYDAY
    ? parts.BYDAY.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean)
    : [];

  return {
    enabled: !!freq,
    freq: freq || 'WEEKLY',
    interval: parts.INTERVAL || '1',
    byday,
    bymonthday: parts.BYMONTHDAY || '',
    bysetpos: parts.BYSETPOS || '',
    count: parts.COUNT || '',
    until: parts.UNTIL || '',
    untilInput: rruleUntilToEditorInput(parts.UNTIL || ''),
    endMode: parts.COUNT
      ? 'count'
      : parts.UNTIL
        ? 'until'
        : 'never',
  };
}

function recurrenceStartForUi(ev = {}) {
  return ev.start || new Date().toISOString();
}

function quickPresetDefinitions(ev = {}) {
  const start = recurrenceStartForUi(ev);
  const weekday = weekdayCodeForDate(start) || 'MO';
  const weekdayName = weekdayLongLabel(weekday);
  const dayOfMonth = monthDayLabel(start);
  const nth = ordinalInMonth(start);
  const nthText = ordinal(nth);
  const monthDay = monthNameDayLabel(start);

  return [
    {
      id: 'daily',
      title: i18n('calendar.recurrence.preset.daily'),
      hint: i18n('calendar.recurrence.summary.daily', { count: 1 }),
      rrule: ({ count, until } = {}) => buildRRuleString({
        freq: 'DAILY',
        count,
        until,
      }),
    },
    {
      id: 'weekdays',
      title: i18n('calendar.recurrence.preset.weekdays'),
      hint: i18n('calendar.recurrence.preset.weekdaysHint'),
      rrule: ({ count, until } = {}) => buildRRuleString({
        freq: 'WEEKLY',
        byday: ['MO', 'TU', 'WE', 'TH', 'FR'],
        count,
        until,
      }),
    },
    {
      id: 'weekly-on-day',
      title: i18n('calendar.recurrence.preset.weekly', { weekday: weekdayName }),
      hint: i18n('calendar.recurrence.preset.weeklyHint', { weekday: weekdayName }),
      rrule: ({ count, until } = {}) => buildRRuleString({
        freq: 'WEEKLY',
        byday: [weekday],
        count,
        until,
      }),
    },
    {
      id: 'monthly-by-date',
      title: i18n('calendar.recurrence.preset.monthlyDate', { day: dayOfMonth }),
      hint: i18n('calendar.recurrence.preset.monthlyDateHint', { day: dayOfMonth }),
      rrule: ({ count, until } = {}) => buildRRuleString({
        freq: 'MONTHLY',
        bymonthday: dayOfMonth,
        count,
        until,
      }),
    },
    {
      id: 'monthly-by-nth-weekday',
      title: i18n('calendar.recurrence.preset.monthlyNth', { nth: nthText, weekday: weekdayName }),
      hint: i18n('calendar.recurrence.preset.monthlyNthHint', { nth: nthText, weekday: weekdayName }),
      rrule: ({ count, until } = {}) => buildRRuleString({
        freq: 'MONTHLY',
        byday: [weekday],
        bysetpos: nth,
        count,
        until,
      }),
    },
    {
      id: 'yearly',
      title: i18n('calendar.recurrence.preset.yearly'),
      hint: i18n('calendar.recurrence.preset.yearlyHint', { date: monthDay }),
      rrule: ({ count, until } = {}) => buildRRuleString({
        freq: 'YEARLY',
        count,
        until,
      }),
    },
  ];
}

function sameStringSet(a = [], b = []) {
  const aa = [...a].map(String).sort().join(',');
  const bb = [...b].map(String).sort().join(',');

  return aa === bb;
}

function matchingQuickPresetId(ev = {}) {
  const recurrence = normalizeRecurrence(ev.recurrence);
  if (!recurrence?.rrule) return 'weekly-on-day';

  const ui = recurrenceUiFromEvent(ev);
  const weekday = weekdayCodeForDate(ev.start) || 'MO';
  const dayOfMonth = String(monthDayLabel(ev.start));
  const nth = String(ordinalInMonth(ev.start));

  if (ui.freq === 'DAILY' && ui.interval === '1' && !ui.byday.length) {
    return 'daily';
  }

  if (
    ui.freq === 'WEEKLY' &&
    ui.interval === '1' &&
    sameStringSet(ui.byday, ['MO', 'TU', 'WE', 'TH', 'FR'])
  ) {
    return 'weekdays';
  }

  if (
    ui.freq === 'WEEKLY' &&
    ui.interval === '1' &&
    sameStringSet(ui.byday, [weekday])
  ) {
    return 'weekly-on-day';
  }

  if (
    ui.freq === 'MONTHLY' &&
    ui.interval === '1' &&
    String(ui.bymonthday) === dayOfMonth
  ) {
    return 'monthly-by-date';
  }

  if (
    ui.freq === 'MONTHLY' &&
    ui.interval === '1' &&
    sameStringSet(ui.byday, [weekday]) &&
    String(ui.bysetpos) === nth
  ) {
    return 'monthly-by-nth-weekday';
  }

  if (ui.freq === 'YEARLY' && ui.interval === '1') {
    return 'yearly';
  }

  return 'custom';
}

function customUnitFromUi(ui = {}) {
  if (ui.freq === 'DAILY') return 'days';
  if (ui.freq === 'WEEKLY') return 'weeks';
  if (ui.freq === 'MONTHLY') return 'months';
  if (ui.freq === 'YEARLY') return 'years';

  return 'weeks';
}

function customMonthModeFromUi(ui = {}) {
  if (ui.freq === 'MONTHLY' && ui.byday.length && ui.bysetpos) {
    return 'nth-weekday';
  }

  return 'date';
}

function humanRecurrenceSummary(ev = {}) {
  const recurrence = normalizeRecurrence(ev.recurrence);

  if (!recurrence?.rrule) {
    return i18n('calendar.recurrence.summary.once');
  }

  const parts = parseRRuleParts(recurrence.rrule);
  const freq = parts.FREQ || 'WEEKLY';
  const interval = Math.max(1, Number(parts.INTERVAL || 1));

  const byday = parts.BYDAY
    ? parts.BYDAY.split(',').map((x) => x.trim()).filter(Boolean)
    : [];

  let intro = RECURRENCE_SUMMARY_KEYS[freq]
    ? i18n(RECURRENCE_SUMMARY_KEYS[freq], { count: interval })
    : i18n('calendar.recurrence.summary.regular');

  if (freq === 'WEEKLY' && byday.length) {
    const names = byday.map(weekdayLongLabel);
    let days = names.join(', ');
    try {
      days = new Intl.ListFormat(getLocale(), { style: 'long', type: 'conjunction' }).format(names);
    } catch {}
    intro = i18n('calendar.recurrence.summary.weeklyOn', { count: interval, days });
  }

  if (freq === 'MONTHLY' && parts.BYMONTHDAY) {
    intro = i18n('calendar.recurrence.summary.monthlyOnDay', { count: interval, day: parts.BYMONTHDAY });
  }

  if (freq === 'MONTHLY' && parts.BYDAY && parts.BYSETPOS) {
    intro = i18n('calendar.recurrence.summary.monthlyOnNth', {
      count: interval,
      nth: ordinal(parts.BYSETPOS),
      weekday: weekdayLongLabel(parts.BYDAY),
    });
  }

  const endText =
    parts.COUNT
      ? i18n('calendar.recurrence.summary.endsAfter', { count: Number(parts.COUNT) })
      : parts.UNTIL
        ? i18n('calendar.recurrence.summary.endsOnDate')
        : i18n('calendar.recurrence.summary.neverEnds');

  return `${intro} · ${endText}`;
}

function recurrenceEditorHtml(ev = {}) {
  const ui = recurrenceUiFromEvent(ev);
  const selectedPreset = ui.enabled ? matchingQuickPresetId(ev) : 'weekly-on-day';

  const customUnit = customUnitFromUi(ui);
  const customMonthMode = customMonthModeFromUi(ui);

  const presets = quickPresetDefinitions(ev);
  const start = recurrenceStartForUi(ev);
  const weekday = weekdayCodeForDate(start) || 'MO';
  const weekdayName = weekdayLongLabel(weekday);
  const dayOfMonth = monthDayLabel(start);
  const nth = ordinalInMonth(start);

  return `
    <section class="yanta-calendar-recurrence-box" data-recurrence-box>
      <label class="switch yanta-calendar-switch yanta-calendar-repeat-toggle">
        <input type="checkbox" data-field="recurrenceEnabled" ${ui.enabled ? 'checked' : ''} />
        <span>
          <strong>${lucide('repeat', 15)} ${escapeHtml(i18n('calendar.recurrence.repeat'))}</strong>
        </span>
      </label>

      <div class="yanta-calendar-recurrence-details" data-recurrence-details ${ui.enabled ? '' : 'hidden'}>
        <input type="hidden" data-field="recurrencePreset" value="${escapeAttr(selectedPreset)}" />

        <div class="yanta-calendar-recurrence-section-title">${escapeHtml(i18n('calendar.recurrence.quickPresets'))}</div>

        <div class="yanta-calendar-preset-grid" data-recurrence-presets>
          ${presets.map((preset) => `
            <button
              type="button"
              class="yanta-calendar-preset ${selectedPreset === preset.id ? 'active' : ''}"
              data-preset="${escapeAttr(preset.id)}">
              <strong>${escapeHtml(preset.title)}</strong>
              <small>${escapeHtml(preset.hint)}</small>
            </button>
          `).join('')}

          <button
            type="button"
            class="yanta-calendar-preset yanta-calendar-preset-custom ${selectedPreset === 'custom' ? 'active' : ''}"
            data-preset="custom">
            <strong>${escapeHtml(i18n('calendar.recurrence.custom'))}</strong>
            <small>${escapeHtml(i18n('calendar.recurrence.customHint'))}</small>
          </button>
        </div>

        <div class="yanta-calendar-custom-repeat" data-custom-repeat ${selectedPreset === 'custom' ? '' : 'hidden'}>
          <div class="yanta-calendar-recurrence-section-title">${escapeHtml(i18n('calendar.recurrence.customTitle'))}</div>

          <label class="yanta-calendar-recurrence-field">
            <span>${escapeHtml(i18n('calendar.recurrence.every'))}</span>

            <div class="yanta-calendar-custom-every-row">
              <input
                class="text-input"
                data-field="recurrenceInterval"
                type="number"
                inputmode="numeric"
                min="1"
                max="999"
                value="${escapeAttr(ui.interval || '1')}" />

              <select class="text-input" data-field="recurrenceCustomUnit">
                <option value="days" ${customUnit === 'days' ? 'selected' : ''}>${escapeHtml(i18n('calendar.recurrence.unit.days'))}</option>
                <option value="weeks" ${customUnit === 'weeks' ? 'selected' : ''}>${escapeHtml(i18n('calendar.recurrence.unit.weeks'))}</option>
                <option value="months" ${customUnit === 'months' ? 'selected' : ''}>${escapeHtml(i18n('calendar.recurrence.unit.months'))}</option>
                <option value="years" ${customUnit === 'years' ? 'selected' : ''}>${escapeHtml(i18n('calendar.recurrence.unit.years'))}</option>
              </select>
            </div>
          </label>

          <div class="yanta-calendar-weekday-wrap" data-recurrence-weekday-wrap ${customUnit === 'weeks' ? '' : 'hidden'}>
            <div class="yanta-calendar-recurrence-subtitle">${escapeHtml(i18n('calendar.recurrence.repeatsOn'))}</div>

            <div class="yanta-calendar-weekday-row" data-recurrence-weekdays>
              ${RECURRENCE_WEEKDAYS.map((day) => `
                <button
                  type="button"
                  class="${ui.byday.includes(day.code) || (!ui.byday.length && day.code === weekday) ? 'active' : ''}"
                  data-byday="${escapeAttr(day.code)}"
                  title="${escapeAttr(day.longLabel)}">
                  ${escapeHtml(day.label)}
                </button>
              `).join('')}
            </div>
          </div>

          <label class="yanta-calendar-recurrence-field yanta-calendar-month-mode" data-recurrence-month-mode-wrap ${customUnit === 'months' ? '' : 'hidden'}>
            <span>${escapeHtml(i18n('calendar.recurrence.monthlyPattern'))}</span>

            <select class="text-input" data-field="recurrenceMonthMode">
              <option value="date" ${customMonthMode === 'date' ? 'selected' : ''}>
                ${escapeHtml(i18n('calendar.recurrence.preset.monthlyDate', { day: dayOfMonth }))}
              </option>
              <option value="nth-weekday" ${customMonthMode === 'nth-weekday' ? 'selected' : ''}>
                ${escapeHtml(i18n('calendar.recurrence.preset.monthlyNth', { nth: ordinal(nth), weekday: weekdayName }))}
              </option>
            </select>
          </label>
        </div>

        <div class="yanta-calendar-recurrence-end-box">
          <div class="yanta-calendar-recurrence-section-title">${escapeHtml(i18n('calendar.recurrence.ends'))}</div>

          <label class="yanta-calendar-radio-row">
            <input type="radio" name="recurrenceEndMode" value="never" ${ui.endMode === 'never' ? 'checked' : ''} />
            <span>${escapeHtml(i18n('calendar.recurrence.never'))}</span>
          </label>

          <label class="yanta-calendar-radio-row">
            <input type="radio" name="recurrenceEndMode" value="until" ${ui.endMode === 'until' ? 'checked' : ''} />
            <span>${escapeHtml(i18n('calendar.recurrence.on'))}</span>
            <input
              class="text-input"
              data-field="recurrenceUntil"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              spellcheck="false"
              placeholder="${escapeAttr(calendarEditorDatePlaceholder(true))}"
              value="${escapeAttr(ui.untilInput || '')}" />
          </label>

          <label class="yanta-calendar-radio-row">
            <input type="radio" name="recurrenceEndMode" value="count" ${ui.endMode === 'count' ? 'checked' : ''} />
            <span>${escapeHtml(i18n('calendar.recurrence.after'))}</span>
            <input
              class="text-input"
              data-field="recurrenceCount"
              type="number"
              inputmode="numeric"
              min="1"
              max="9999"
              value="${escapeAttr(ui.count || '10')}" />
            <span>${escapeHtml(i18n('calendar.recurrence.occurrences'))}</span>
          </label>
        </div>

        <div class="yanta-calendar-recurrence-summary" data-recurrence-summary>
          ${escapeHtml(humanRecurrenceSummary(ev))}
        </div>
      </div>
    </section>
  `;
}

function recurrenceEndOptionsFromModal(modal) {
  const mode =
    modal.querySelector('input[name="recurrenceEndMode"]:checked')?.value ||
    'never';

  let count = null;
  let until = null;

  if (mode === 'count') {
    count = Number(modal.querySelector('[data-field="recurrenceCount"]')?.value || 0);
  }

  if (mode === 'until') {
    until = parseCalendarEditorInput(
      modal.querySelector('[data-field="recurrenceUntil"]')?.value || '',
      true
    );

    if (until) {
      const d = new Date(until);

      if (!Number.isNaN(d.getTime())) {
        d.setHours(23, 59, 59, 999);
        until = d.toISOString();
      }
    }
  }

  return {
    mode,
    count,
    until,
  };
}

function setupRecurrenceEditor(modal, ev = {}) {
  const enabledEl = modal.querySelector('[data-field="recurrenceEnabled"]');
  const detailsEl = modal.querySelector('[data-recurrence-details]');
  const presetInput = modal.querySelector('[data-field="recurrencePreset"]');
  const customEl = modal.querySelector('[data-custom-repeat]');
  const customUnitEl = modal.querySelector('[data-field="recurrenceCustomUnit"]');
  const weekdayWrapEl = modal.querySelector('[data-recurrence-weekday-wrap]');
  const monthModeWrapEl = modal.querySelector('[data-recurrence-month-mode-wrap]');
  const summaryEl = modal.querySelector('[data-recurrence-summary]');
  const intervalEl = modal.querySelector('[data-field="recurrenceInterval"]');
  const startEl = modal.querySelector('[data-field="start"]');
  const allDayEl = modal.querySelector('[data-field="allDay"]');

  if (!enabledEl || !detailsEl || !presetInput) return;

  const ensureDefaultWeekday = () => {
    const unit = customUnitEl?.value || 'weeks';
    if (unit !== 'weeks') return;

    const activeDays = [...modal.querySelectorAll('[data-byday].active')];
    if (activeDays.length) return;

    const startIso = parseCalendarEditorInput(
      startEl?.value || '',
      !!allDayEl?.checked
    );

    const code =
      weekdayCodeForDate(startIso || ev.start) ||
      'MO';

    modal
      .querySelector(`[data-byday="${code}"]`)
      ?.classList.add('active');
  };

  const refresh = () => {
    const enabled = !!enabledEl.checked;
    const preset = presetInput.value || 'weekly-on-day';
    const custom = preset === 'custom';
    const unit = customUnitEl?.value || 'weeks';

    detailsEl.hidden = !enabled;

    if (customEl) customEl.hidden = !enabled || !custom;
    if (weekdayWrapEl) weekdayWrapEl.hidden = !enabled || !custom || unit !== 'weeks';
    if (monthModeWrapEl) monthModeWrapEl.hidden = !enabled || !custom || unit !== 'months';

    modal.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.preset === preset);
    });

    if (enabled && custom && unit === 'weeks') {
      ensureDefaultWeekday();
    }

    if (summaryEl) {
      summaryEl.textContent = humanRecurrenceSummary({
        ...ev,
        recurrence: readRecurrenceFromModal(modal),
      });
    }
  };

  enabledEl.addEventListener('change', () => {
    if (enabledEl.checked && !presetInput.value) {
      presetInput.value = 'weekly-on-day';
    }

    refresh();
  });

  modal.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      presetInput.value = btn.dataset.preset || 'weekly-on-day';
      refresh();
    });
  });

  customUnitEl?.addEventListener('change', refresh);
  intervalEl?.addEventListener('input', refresh);

  modal
    .querySelector('[data-field="recurrenceMonthMode"]')
    ?.addEventListener('change', refresh);

  const untilEl = modal.querySelector('[data-field="recurrenceUntil"]');

  if (untilEl) {
    // Gleiche Ziffern-Maske wie im Start/End-Feld: kein "/" nötig.
    attachCalendarDateMask(untilEl, {
      onInput: refresh,
      onChange: refresh,
    });
  }

  modal
    .querySelector('[data-field="recurrenceCount"]')
    ?.addEventListener('input', refresh);

  modal.querySelectorAll('input[name="recurrenceEndMode"]').forEach((radio) => {
    radio.addEventListener('change', refresh);
  });

  startEl?.addEventListener('change', refresh);
  allDayEl?.addEventListener('change', refresh);

  modal.querySelectorAll('[data-byday]').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.classList.toggle('active');

      const active = [...modal.querySelectorAll('[data-byday].active')];

      if (!active.length) {
        btn.classList.add('active');
      }

      refresh();
    });
  });

  refresh();
}

function readRecurrenceFromModal(modal) {
  const enabled = !!modal.querySelector('[data-field="recurrenceEnabled"]')?.checked;

  if (!enabled) return null;

  const preset =
    modal.querySelector('[data-field="recurrencePreset"]')?.value ||
    'weekly-on-day';

  const end = recurrenceEndOptionsFromModal(modal);

  if (preset !== 'custom') {
    const evLike = {
      start: parseCalendarEditorInput(
        modal.querySelector('[data-field="start"]')?.value || '',
        !!modal.querySelector('[data-field="allDay"]')?.checked
      ),
    };

    const presetDef = quickPresetDefinitions(evLike)
      .find((item) => item.id === preset);

    const rrule = presetDef?.rrule?.({
      count: end.mode === 'count' ? end.count : null,
      until: end.mode === 'until' ? end.until : null,
    });

    return rrule ? { rrule } : null;
  }

  const interval = Number(
    modal.querySelector('[data-field="recurrenceInterval"]')?.value || 1
  );

  const unit = modal.querySelector('[data-field="recurrenceCustomUnit"]')?.value || 'weeks';
  const freq = RECURRENCE_CUSTOM_UNIT_TO_FREQ[unit] || 'WEEKLY';

  let byday = [];
  let bymonthday = null;
  let bysetpos = null;

  const startIso = parseCalendarEditorInput(
    modal.querySelector('[data-field="start"]')?.value || '',
    !!modal.querySelector('[data-field="allDay"]')?.checked
  );

  if (unit === 'weeks') {
    byday = [...modal.querySelectorAll('[data-byday].active')]
      .map((btn) => btn.dataset.byday)
      .filter(Boolean);

    if (!byday.length) {
      byday = [weekdayCodeForDate(startIso) || 'MO'];
    }
  }

  if (unit === 'months') {
    const mode = modal.querySelector('[data-field="recurrenceMonthMode"]')?.value || 'date';

    if (mode === 'nth-weekday') {
      byday = [weekdayCodeForDate(startIso) || 'MO'];
      bysetpos = ordinalInMonth(startIso);
    } else {
      bymonthday = monthDayLabel(startIso);
    }
  }

  const rrule = buildRRuleString({
    freq,
    interval,
    byday,
    bymonthday,
    bysetpos,
    count: end.mode === 'count' ? end.count : null,
    until: end.mode === 'until' ? end.until : null,
  });

  return rrule ? { rrule } : null;
}

function recurrenceValidationMessageForPatch(patch, modal) {
  if (!patch?.recurrence) return '';

  const preset =
    modal.querySelector('[data-field="recurrencePreset"]')?.value ||
    'weekly-on-day';

  const custom = preset === 'custom';

  if (custom) {
    const interval = Number(
      modal.querySelector('[data-field="recurrenceInterval"]')?.value || 1
    );

    if (!Number.isFinite(interval) || interval < 1) {
      return i18n('calendar.recurrence.intervalInvalid');
    }
  }

  const end = recurrenceEndOptionsFromModal(modal);

  if (end.mode === 'count') {
    if (!Number.isFinite(end.count) || end.count < 1) {
      return i18n('calendar.recurrence.countInvalid');
    }
  }

  if (end.mode === 'until') {
    const raw = modal.querySelector('[data-field="recurrenceUntil"]')?.value || '';
    const parsed = parseCalendarEditorInput(raw, true);

    if (!raw.trim() || !parsed) {
      return i18n('calendar.recurrence.untilRequired', { format: calendarEditorDatePlaceholder(true) });
    }

    const untilDate = dateLikeToLocalDate(parsed);
    const startDate = dateLikeToLocalDate(patch.start);

    if (untilDate && startDate && untilDate.getTime() < startOfLocalDay(startDate).getTime()) {
      return i18n('calendar.recurrence.untilBeforeStart');
    }
  }

  return '';
}

function cleanUndefined(obj) {
  const out = {};

  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// ============================================================
// Calendar native dialogs + default time helpers
// ============================================================

export function calendarChoiceDialog({
  title = i18n('dialog.confirmTitle'),
  message = '',
  choices = [],
} = {}) {
  const safeChoices = choices.length
    ? choices
    : [
        {
          id: 'ok',
          label: i18n('common.ok'),
          primary: true,
          icon: 'check',
        },
        {
          id: 'cancel',
          label: i18n('common.cancel'),
          icon: 'x',
        },
      ];

  return yantaChoice({
    title,
    message,
    icon: safeChoices.some((choice) => choice.danger)
      ? 'triangle-alert'
      : 'calendar-days',
    danger: safeChoices.some((choice) => choice.danger),
    choices: safeChoices.map((choice) => ({
      id: choice.id,
      label: choice.label,
      hint: choice.hint || '',
      icon:
        choice.icon ||
        (
          choice.danger
            ? 'triangle-alert'
            : choice.primary
              ? 'check'
              : 'circle'
        ),
      primary: !!choice.primary,
      danger: !!choice.danger,
      disabled: !!choice.disabled,
    })),
    cancelLabel: i18n('common.cancel'),
  });
}

function nextHalfHourDate(base = new Date()) {
  const d = new Date(base);
  d.setSeconds(0, 0);

  const minutes = d.getMinutes();

  if (minutes === 0) {
    d.setMinutes(30);
  } else if (minutes <= 30) {
    d.setMinutes(30);
  } else {
    d.setHours(d.getHours() + 1, 0, 0, 0);
  }

  return d;
}

function applyCurrentDefaultTimeToDate(dateLike) {
  const date = dateLikeToLocalDate(dateLike) || new Date();
  const slot = nextHalfHourDate();

  date.setHours(slot.getHours(), slot.getMinutes(), 0, 0);

  return date.toISOString();
}

function addMinutesIso(iso, minutes) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;

  return new Date(d.getTime() + minutes * 60000).toISOString();
}

// ============================================================
// Data model
// ============================================================

export function defaultCalendarCategory() {
  return {
    id: DEFAULT_CATEGORY_ID,
    name: 'General',
    color: '#6ea8fe',
    visible: true,

    // Future-proof sharing metadata.
    share: {
      enabled: false,
      mode: 'private',
      shareId: null,
      encrypted: true,
      members: [],
      role: 'owner',
      provider: null,
    },

    created: now(),
    updated: now(),
  };
}

/*
  "General" is the stored name of the default calendar, synced as data.
  Only while it is untouched does it show in the app language; a calendar
  the user renamed keeps its own name.
*/
function calendarOwnerName(cat) {
  const session = cat.spaceId && state.spaces.get(cat.spaceId);
  if (!session || session.role === 'owner') return '';
  return sharedOwnerNames.get(cat.id) || friendlySharerName(session.record?.invitedBy);
}

function calendarCategoryLabel(cat) {
  if (!cat) return i18n('calendarWidget.title');
  if (cat.id === DEFAULT_CATEGORY_ID && (!cat.name || cat.name === 'General')) {
    return i18n('calendar.defaultName');
  }
  const owner = cat.name === 'General' && calendarOwnerName(cat);
  if (owner) return i18n('invite.share.calendarOf', { name: owner });
  return cat.name || i18n('calendarWidget.title');
}

export function sanitizeCalendarCategory(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const id = String(raw.id || '').trim();
  if (!id) return null;

  return cleanUndefined({
    id,
    name: String(raw.name || 'Calendar'),
    color: raw.color || '#6ea8fe',
    visible: raw.visible !== false,

    readonly: raw.readonly === true,
    source: sanitizeCalendarCategorySource(raw.source),
    // A cycle calendar (src/cycle/): entries are periods, the rest is forecast.
    cycle: sanitizeCycleSettings(raw.cycle),
    // Hidden from YANTA AI (ai-visibility.js).
    aiHidden: raw.aiHidden === true ? true : undefined,

    share: {
      enabled: raw.share?.enabled === true,
      mode: raw.share?.mode || 'private',
      shareId: raw.share?.shareId || null,
      encrypted: raw.share?.encrypted !== false,
      members: Array.isArray(raw.share?.members)
        ? raw.share.members.map((m) => ({
            id: String(m.id || ''),
            name: String(m.name || ''),
            role: m.role || 'editor',
          }))
        : [],
      role: raw.share?.role || 'owner',
      provider: raw.share?.provider || null,
    },

    created: Number(raw.created || now()),
    updated: Number(raw.updated || now()),
  });
}

const ATTENDEE_STATUSES = new Set([
  'accepted',
  'declined',
  'tentative',
  'delegated',
  'pending',
]);

const ATTENDEE_ROLES = new Set(['chair', 'required', 'optional', 'observer']);

/*
  Scheduling participants from an imported invitation (RFC 5545
  ORGANIZER/ATTENDEE). Kept deliberately small and JSON-safe: these ride
  along in the vault CRDT like the rest of the event.
*/
function normalizeCalendarParticipant(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const email = String(raw.email || '').trim();
  const uri = String(raw.uri || '').trim();
  const name = String(raw.name || '').trim();

  if (!email && !uri && !name) return null;

  const status = String(raw.status || 'pending').toLowerCase();
  const role = String(raw.role || 'required').toLowerCase();

  return cleanUndefined({
    email: email || undefined,
    uri: uri || undefined,
    name: name || email || uri,
    status: ATTENDEE_STATUSES.has(status) ? status : 'pending',
    role: ATTENDEE_ROLES.has(role) ? role : 'required',
    rsvp: raw.rsvp === true ? true : undefined,
    type: raw.type === 'resource' ? 'resource' : undefined,
  });
}

function normalizeCalendarAttendees(raw) {
  if (!Array.isArray(raw)) return [];

  const seen = new Set();
  const out = [];

  for (const entry of raw) {
    const person = normalizeCalendarParticipant(entry);
    if (!person) continue;

    // One row per person: duplicate ATTENDEE lines are common in replies.
    const key = (person.email || person.uri || person.name).toLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    out.push(person);
  }

  return out;
}

export function sanitizeCalendarEvent(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const id = String(raw.id || '').trim();
  if (!id) return null;

  const start = isoOrNull(raw.start);
  if (!start) return null;

  return cleanUndefined({
    id,
    title: String(raw.title || 'Untitled event'),

    start,
    end: isoOrNull(raw.end),
    allDay: !!raw.allDay,

    categoryId: raw.categoryId || DEFAULT_CATEGORY_ID,
    color: raw.color || undefined,
    icon: raw.icon || undefined,

    location: raw.location || '',

    // Optional structured twin of `location`. The string stays authoritative
    // (ICS LOCATION, foreign clients); `place` only adds coordinates on top,
    // and is dropped rather than repaired when it arrives malformed.
    place: normalizePlace(raw.place) || undefined,

    description: raw.description || '',

    noteId: raw.noteId || null,
    relatedNoteIds: Array.isArray(raw.relatedNoteIds)
      ? raw.relatedNoteIds.map(String)
      : [],

    tags: Array.isArray(raw.tags)
      ? raw.tags.map(String)
      : [],

    status: raw.status || 'confirmed',
    recurrence: normalizeRecurrence(raw.recurrence),

    recurrenceExceptions: Array.isArray(raw.recurrenceExceptions)
      ? raw.recurrenceExceptions.map(String)
      : [],

    recurrenceOverrides:
      raw.recurrenceOverrides &&
      typeof raw.recurrenceOverrides === 'object'
        ? raw.recurrenceOverrides
        : {},

    reminders: normalizeCalendarReminders(raw.reminders, raw),

    externalUid: raw.externalUid || '',

    // What an entry in a cycle calendar is (period, pause, …).
    cycle: sanitizeCycleEntry(raw.cycle),

    /*
      Scheduling data from an imported invitation. `sequence` is what
      tells a later REQUEST/REPLY for the same UID apart from a stale
      copy; `startTzid` keeps the sender's zone so the event can be shown
      in its original time as well as the reader's.
    */
    organizer: normalizeCalendarParticipant(raw.organizer) || undefined,
    attendees: normalizeCalendarAttendees(raw.attendees),
    sequence: Number.isFinite(Number(raw.sequence)) ? Number(raw.sequence) : undefined,
    startTzid: raw.startTzid ? String(raw.startTzid) : undefined,

    created: Number(raw.created || now()),
    updated: Number(raw.updated || now()),
    createdBy: raw.createdBy || null,
    updatedBy: raw.updatedBy || null,
  });
}

/*
  Entries made in a shared calendar while its share is still connecting
  (startup, offline): kept on this device — never in the private vault,
  where they would stay private for good — and handed to the share as
  soon as it is there. Shown meanwhile like any other entry.
*/
const PENDING_SHARED_KEY = 'calendar.pendingShared.v1';
let pendingShared = null; // spaceId -> { [eventId]: event }

async function loadPendingShared() {
  if (pendingShared) return pendingShared;
  try { pendingShared = (await store.settings.get(PENDING_SHARED_KEY, null)) || {}; } catch { pendingShared = {}; }
  return pendingShared;
}

function persistPendingShared() {
  store.settings.set(PENDING_SHARED_KEY, pendingShared || {}).catch(() => {});
}

function queuePendingSharedEvent(spaceId, ev) {
  pendingShared = pendingShared || {};
  pendingShared[spaceId] = { ...(pendingShared[spaceId] || {}), [ev.id]: safeJsonClone(ev) };
  persistPendingShared();
  state.calendarEvents.set(ev.id, { ...safeJsonClone(ev), spaceId, pendingShare: true });
}

function mergePendingSharedEvents() {
  for (const [spaceId, events] of Object.entries(pendingShared || {})) {
    for (const ev of Object.values(events)) {
      if (!state.calendarEvents.has(ev.id)) state.calendarEvents.set(ev.id, { ...ev, spaceId, pendingShare: true });
    }
  }
}

async function flushPendingSharedEvents() {
  await loadPendingShared();
  let changed = false;
  for (const [spaceId, events] of Object.entries(pendingShared)) {
    const bridge = calendarBridgeForSpace(spaceId);
    if (!bridge?.canWrite) continue;
    for (const ev of Object.values(events)) bridge.putEventFromLocal(safeJsonClone({ ...ev, categoryId: bridge.categoryId }));
    delete pendingShared[spaceId];
    changed = true;
  }
  if (changed) {
    persistPendingShared();
    hydrateCalendarStateFromVault({ silent: false });
  }
}

/** The space record of a calendar someone else shared with this account. */
function memberShareForCategory(categoryId) {
  const id = String(categoryId || '');
  if (!id) return null;

  try {
    const tombstones = vaultTombstonesMap();
    for (const [spaceId, record] of vaultSpacesMap()) {
      if (tombstones.has(spaceId)) continue;
      if (record?.sourceType !== 'calendar' || record.role === 'owner') continue;
      if (mountedCategoryId(record.categoryId, spaceId, !!record.server) === id) return record;
    }
  } catch {}

  return null;
}

/*
  Repair for one shared calendar that ended up in two places on a
  member's device: their own vault (entries that never left the device)
  and, often, an own second share of it. The real share — someone else's
  — gets the entries; the own duplicate share is stopped and the private
  copy of the category removed. Runs whenever shared calendars mount.
*/
let repairingSharedCalendars = false;

/*
  The owner lost the keys of an older share and shares the calendar
  again; their device marks the old space "superseded by" the new one
  (space-health.js). A member who has both moves what only the old one
  has into the new one, then leaves the old one.
*/
const supersededChecked = new Map(); // spaceId -> checkedAt

async function migrateSupersededShares() {
  const { apiGetSpace, leaveSpace } = await import('./spaces/space-session.js');

  for (const old of mountedCalendarBridges()) {
    if (Date.now() - (supersededChecked.get(old.spaceId) || 0) < 10 * 60_000) continue;
    supersededChecked.set(old.spaceId, Date.now());

    let meta = null;
    try {
      meta = await apiGetSpace(old.spaceId, state.spaces.get(old.spaceId)?.record);
    } catch {
      continue;
    }
    if (!meta?.supersededBy) continue;

    const live = calendarBridgeForSpace(meta.supersededBy);
    if (!live?.canWrite) continue;

    const liveEvents = new Map(live.events().map((ev) => [ev.id, ev]));
    let moved = 0;
    for (const ev of old.events()) {
      const there = liveEvents.get(ev.id);
      if (there && Number(there.updated || 0) >= Number(ev.updated || 0)) continue;
      live.putEventFromLocal(safeJsonClone({ ...ev, categoryId: live.categoryId }));
      moved += 1;
    }

    await leaveSpace(old.spaceId);
    if (moved) toast(i18n('calendarShare.movedIn', { count: moved, name: live.category()?.name || '' }), 'success');
    hydrateCalendarStateFromVault({ silent: false });
  }
}

async function repairDuplicateSharedCalendars() {
  if (repairingSharedCalendars) return;
  repairingSharedCalendars = true;

  try {
    await migrateSupersededShares();

    for (const bridge of mountedCalendarBridges()) {
      const catId = bridge.categoryId;
      if (!catId || !bridge.canWrite) continue;

      // 1. An own share of the same calendar: a duplicate. Stop it.
      for (const other of calendarBridges()) {
        if (other !== bridge && other.isOwner && other.categoryId === catId) {
          const { stopSpaceShare } = await import('./spaces/space-session.js');
          await stopSpaceShare(other.spaceId, { silent: true }).catch((err) => {
            console.warn('[YANTA Calendar] could not stop duplicate share', other.spaceId, err);
          });
        }
      }

      // 1b. An own share of it that this device cannot even open (its
      //     record is gone) is the same duplicate: remove it on the server.
      try {
        const health = await import('./spaces/space-health.js');
        for (const b of health.brokenShares()) {
          if (b.sourceType === 'calendar' && b.sourceId === catId) await health.discardBrokenShare(b.spaceId);
        }
      } catch (err) {
        console.warn('[YANTA Calendar] could not remove a broken duplicate share', err);
      }

      // 2. Entries stuck in the private vault: into the real share.
      const stuck = [...vaultEventsMap().values()].filter((raw) => raw?.categoryId === catId);
      const tombstones = vaultTombstonesMap();
      let moved = 0;

      for (const raw of stuck) {
        if (tombstones.has(raw.id)) continue;
        const ev = sanitizeCalendarEvent(raw);
        if (!ev) continue;
        bridge.putEventFromLocal(safeJsonClone({ ...ev, updated: Math.max(Number(ev.updated || 0), now()) }));
        moved += 1;
      }

      // 3. The private copy goes; the share is the calendar now.
      const doc = getVaultDoc();
      doc.transact(() => {
        for (const raw of stuck) {
          vaultEventsMap().delete(raw.id);
          vaultTombstonesMap().set(raw.id, { id: raw.id, type: 'calendar-event', title: raw.title || '', deletedAt: now() });
        }
        if (vaultCalendarCategoriesMap().has(catId)) vaultCalendarCategoriesMap().delete(catId);
      }, ORIGIN);

      if (moved) {
        const name = bridge.category()?.name || i18n('calendarShare.untitled');
        toast(i18n('calendarShare.movedIn', { count: moved, name }), 'success');
        hydrateCalendarStateFromVault({ silent: false });
      }
    }
  } finally {
    repairingSharedCalendars = false;
  }
}

const normName = (name) => String(name || '').trim().toLocaleLowerCase();

/**
 * Own calendars that carry the same name as a calendar someone shares
 * with you — the trap behind "my entries never arrive": two "Couple
 * Calendar"s, and the entries went into the private one. Each pair is
 * { own: category, bridge, count } for a writable shared calendar.
 */
export function sameNameCalendarPairs() {
  const pairs = [];

  for (const bridge of mountedCalendarBridges()) {
    if (!bridge.canWrite) continue;
    const shared = state.calendarCategories.get(bridge.categoryId) || bridge.category();
    const name = normName(shared?.name);
    if (!name) continue;

    for (const cat of state.calendarCategories.values()) {
      if (cat.id === bridge.categoryId || cat.spaceId || cat.source || cat.readonly) continue;
      if (normName(cat.name) !== name) continue;
      if (!vaultCalendarCategoriesMap().has(cat.id)) continue;

      const count = [...vaultEventsMap().values()].filter((ev) => ev?.categoryId === cat.id && !vaultTombstonesMap().has(ev.id)).length;
      pairs.push({ own: cat, bridge, sharedName: shared.name, count });
    }
  }

  return pairs;
}

/**
 * Moves an own calendar into the shared one of the same name: its
 * entries go into the share (everyone in it sees them), an own share of
 * it is stopped, the own calendar is removed. Returns the number moved.
 */
export async function mergeOwnCalendarIntoShared(ownCategoryId, bridge) {
  const ownId = String(ownCategoryId || '');
  if (!ownId || !bridge?.canWrite || ownId === bridge.categoryId) return 0;

  const { spaceSessionForCalendarCategory, stopSpaceShare } = await import('./spaces/space-session.js');
  const ownShare = spaceSessionForCalendarCategory(ownId);
  if (ownShare && ownShare.role === 'owner') await stopSpaceShare(ownShare.spaceId, { silent: true }).catch(() => {});

  const tombstones = vaultTombstonesMap();
  const entries = [...vaultEventsMap().values()].filter((raw) => raw?.categoryId === ownId && !tombstones.has(raw.id));
  let moved = 0;

  for (const raw of entries) {
    const ev = sanitizeCalendarEvent({ ...raw, categoryId: bridge.categoryId, updated: now() });
    if (!ev) continue;
    bridge.putEventFromLocal(safeJsonClone(ev));
    moved += 1;
  }

  getVaultDoc().transact(() => {
    for (const raw of entries) {
      vaultEventsMap().delete(raw.id);
      vaultTombstonesMap().set(raw.id, { id: raw.id, type: 'calendar-event', title: raw.title || '', deletedAt: now() });
    }
    vaultCalendarCategoriesMap().delete(ownId);
    vaultTombstonesMap().set(ownId, { id: ownId, type: 'calendar-category', title: '', deletedAt: now() });
  }, ORIGIN);

  state.calendarCategories.delete(ownId);
  hydrateCalendarStateFromVault({ silent: false });
  return moved;
}

/** Asks once per pair, with the facts, whether to merge. */
export async function offerSameNameMerge(pair) {
  const { yantaChoice } = await import('./dialogs.js');
  const choice = await yantaChoice({
    title: i18n('calendarShare.twinTitle', { name: pair.sharedName }),
    message: i18n('calendarShare.twinMessage', { name: pair.sharedName, count: pair.count, owner: sharedOwnerNames.get(pair.bridge.categoryId) || i18n('calendarShare.twinSomeone') }),
    icon: 'merge',
    choices: [
      { id: 'merge', icon: 'merge', primary: true, label: i18n('calendarShare.twinMerge', { count: pair.count }), hint: i18n('calendarShare.twinMergeHint') },
      { id: 'keep', icon: 'copy', label: i18n('calendarShare.twinKeep'), hint: i18n('calendarShare.twinKeepHint') },
    ],
    cancelLabel: i18n('common.cancel'),
  });

  if (choice === 'keep') {
    putCalendarCategory({ id: pair.own.id, name: i18n('calendarShare.twinOwnName', { name: pair.own.name }) });
    return 'kept';
  }
  if (choice !== 'merge') return null;

  const moved = await mergeOwnCalendarIntoShared(pair.own.id, pair.bridge);
  toast(i18n('calendarShare.movedIn', { count: moved, name: pair.sharedName }), 'success');
  return 'merged';
}

const TWIN_ASKED_KEY = 'calendar.twinsAsked.v1';

async function promptSameNameTwins() {
  const pairs = sameNameCalendarPairs();
  if (!pairs.length) return;

  let asked = [];
  try { asked = await store.settings.get(TWIN_ASKED_KEY, []); } catch {}
  const pair = pairs.find((p) => !asked.includes(`${p.own.id}>${p.bridge.categoryId}`));
  if (!pair) return;

  try { await store.settings.set(TWIN_ASKED_KEY, [...asked, `${pair.own.id}>${pair.bridge.categoryId}`]); } catch {}

  actionToast(i18n('calendarShare.twinToast', { name: pair.sharedName }), {
    actionLabel: i18n('calendarShare.twinToastAction'),
    onAction: () => offerSameNameMerge(pair),
    duration: 15000,
  });
}

let repairTimer = 0;
function scheduleSharedCalendarRepair() {
  clearTimeout(repairTimer);
  repairTimer = setTimeout(() => flushPendingSharedEvents()
    .then(() => repairDuplicateSharedCalendars())
    .then(() => promptSameNameTwins())
    .catch((err) => {
      console.warn('[YANTA Calendar] shared calendar repair failed', err);
    }), 2500);
}

export function ensureDefaultCalendarCategory() {
  if (state.calendarCategories.has(DEFAULT_CATEGORY_ID)) {
    return state.calendarCategories.get(DEFAULT_CATEGORY_ID);
  }

  const cat = defaultCalendarCategory();
  const doc = getVaultDoc();

  doc.transact(() => {
    vaultCalendarCategoriesMap().set(cat.id, safeJsonClone(cat));
    vaultTombstonesMap().delete(cat.id);
  }, ORIGIN);

  state.calendarCategories.set(cat.id, safeJsonClone(cat));

  return cat;
}

export function hydrateCalendarStateFromVault({
  silent = false,
} = {}) {
  const tombstones = vaultTombstonesMap();

  state.calendarEvents.clear();
  state.calendarCategories.clear();

  for (const [id, t] of tombstones) {
    if (t?.type === 'calendar-event') {
      state.calendarEvents.delete(id);
    }

    if (t?.type === 'calendar-category') {
      state.calendarCategories.delete(id);
    }
  }

  for (const [id, raw] of vaultCalendarCategoriesMap()) {
    if (tombstones.has(id)) continue;

    const cat = sanitizeCalendarCategory(raw);
    if (!cat) continue;

    state.calendarCategories.set(cat.id, safeJsonClone(cat));
  }

  ensureDefaultCalendarCategory();

  for (const [id, raw] of vaultEventsMap()) {
    if (tombstones.has(id)) continue;

    const ev = sanitizeCalendarEvent(raw);
    if (!ev) continue;

    state.calendarEvents.set(ev.id, safeJsonClone(ev));
  }

  mergeMountedCalendarSpaces();
  mergeMail(sanitizeCalendarEvent);

  calendarHydrated = true;

  if (!silent) {
    scheduleCalendarRender();

    window.dispatchEvent(new CustomEvent('yanta-calendar-updated'));
  }

  return {
    events: state.calendarEvents.size,
    categories: state.calendarCategories.size,
  };
}

/**
 * Fold calendars mounted from other people's shares into the in-memory
 * state. They live in their space docs, never in this user's vault:
 * that keeps them out of the private vault sync entirely. Mounted
 * records carry the spaceId mark; color and visibility come from the
 * personal overlay (each participant styles a shared calendar for
 * themselves).
 */
function mergeMountedCalendarSpaces() {
  // Folder spaces first: a category shared as a calendar is the stronger
  // claim (it can be written to), so it wins where both deliver the same
  // event.
  mergeMountedSpaceEventProviders();
  mergePendingSharedEvents();

  for (const bridge of mountedCalendarBridges()) {
    const shared = bridge.category();
    if (!shared) continue;

    try {
      const owner = spacePeople(bridge.spaceId, { includeSelf: true }).find((p) => p.role === 'owner');
      if (owner?.name) setSharedCalendarOwnerName(bridge.categoryId, owner.name);
    } catch {}

    const cat = sanitizeCalendarCategory({
      ...shared,
      color: '#8ab4f8',
      visible: true,
    });

    if (!cat) continue;

    const merged = applyCategoryOverlay(cat);

    merged.spaceId = bridge.spaceId;
    merged.spaceRole = bridge.role;

    // Read-only members must not edit events; the existing readonly
    // handling for source categories covers the UI for free.
    if (!bridge.canWrite) merged.readonly = true;

    state.calendarCategories.set(merged.id, merged);

    for (const raw of bridge.events()) {
      const ev = sanitizeCalendarEvent(raw);
      if (!ev) continue;

      ev.spaceId = bridge.spaceId;
      ev.spaceRole = bridge.role;

      state.calendarEvents.set(ev.id, ev);
    }
  }
}

/**
 * Fold in events that reached this device through a shared FOLDER —
 * the ones linked to notes inside it. They are read-only for now
 * (see spaces/workspace-events.js) and, like mounted calendars, never
 * touch the vault.
 */
function mergeMountedSpaceEventProviders() {
  for (const provider of mountedSpaceEventProviders()) {
    for (const raw of provider.categories()) {
      // Joined as a calendar too: that bridge owns the category.
      if (calendarBridgeForCategory(raw?.id)) continue;

      const cat = sanitizeCalendarCategory({
        ...raw,
        color: '#8ab4f8',
        visible: true,
      });

      if (!cat) continue;

      const merged = applyCategoryOverlay(cat);

      merged.spaceId = provider.spaceId;
      merged.spaceRole = provider.role;
      merged.readonly = true;

      state.calendarCategories.set(merged.id, merged);
    }

    for (const raw of provider.events()) {
      const ev = sanitizeCalendarEvent(raw);
      if (!ev) continue;

      // The calendar bridge merges this one, writable, right after.
      if (calendarBridgeForCategory(ev.categoryId)) continue;

      ev.spaceId = provider.spaceId;
      ev.spaceRole = provider.role;
      ev.readonly = true;

      state.calendarEvents.set(ev.id, ev);
    }
  }
}

/**
 * Owner-side share status of a category (mounted categories carry the
 * spaceId mark instead and are checked directly).
 */
function categoryIsSharedAnyRole(categoryId) {
  return !!calendarBridgeForCategory(categoryId) ||
    calendarCategoryShareInfo(categoryId).shared;
}

/**
 * Confirm the one move that silently widens visibility: a previously
 * private event entering a shared calendar. Everything else (edits
 * inside a shared calendar, moves out of it) needs no interruption —
 * the editor banner already says who sees what.
 */
async function confirmCalendarShareMove({ fromCategoryId, toCategoryId, title = '' }) {
  if (!toCategoryId || fromCategoryId === toCategoryId) return true;
  if (!categoryIsSharedAnyRole(toCategoryId)) return true;
  if (fromCategoryId && categoryIsSharedAnyRole(fromCategoryId)) return true;

  const cat = state.calendarCategories.get(toCategoryId);

  const calendarName = cat ? calendarCategoryLabel(cat) : i18n('calendarShare.untitled');

  return yantaConfirm({
    title: i18n('calendar.share.moveTitle'),
    message: title
      ? i18n('calendar.share.moveMessage', { title, name: calendarName })
      : i18n('calendar.share.moveMessageUntitled', { name: calendarName }),
    confirmLabel: i18n('calendar.share.moveConfirm'),
    cancelLabel: i18n('common.cancel'),
    icon: 'users',
  });
}

async function leaveMountedCalendar(cat) {
  const ok = await yantaConfirm({
    title: i18n('calendar.share.leaveTitle'),
    message: [
      i18n('calendar.share.leaveQuestion', { name: cat.name || i18n('calendarShare.untitled') }),
      '',
      i18n('calendar.share.leaveMessage'),
    ].join('\n'),
    confirmLabel: i18n('calendarList.leave'),
    cancelLabel: i18n('common.cancel'),
    danger: true,
    icon: 'log-out',
  });

  if (!ok) return false;

  try {
    const { leaveSpace } = await import('./spaces/space-session.js');
    await leaveSpace(cat.spaceId);
    toast(i18n('calendar.share.left'), 'success');
    return true;
  } catch (err) {
    console.error(err);
    toast(err?.message || i18n('calendar.share.leaveFailed'), 'error');
    return false;
  }
}

export function calendarCategoryShareInfo(categoryId) {
  for (const session of state.spaces.values()) {
    if (session.sourceType === 'calendar' && session.record.categoryId === categoryId) {
      return {
        shared: session.role === 'owner',
        hasLink: !!session.record.readToken,
        session,
      };
    }
  }

  return { shared: false, hasLink: false, session: null };
}

// ============================================================
// Category CRUD
// ============================================================

export function putCalendarCategory(patch) {
  const existing = patch.id
    ? state.calendarCategories.get(patch.id)
    : null;

  const cat = sanitizeCalendarCategory({
    ...existing,
    ...patch,
    id: patch.id || 'cal_' + uid(),
    created: existing?.created || patch.created || now(),
    updated: now(),
  });

  if (!cat) return null;

  const provider = mountedSpaceEventProviderForCategory(cat.id);

  if (provider) {
    /*
      A category that only exists because a shared folder brought its
      events along: it belongs to the folder's owner. Color and
      visibility are still yours — but nothing about it may enter your
      vault, or it would outlive the share as a phantom calendar.
    */
    setCategoryPersonalPrefs(cat.id, {
      color: patch.color !== undefined ? cat.color : undefined,
      visible: patch.visible !== undefined ? cat.visible : undefined,
      aiHidden: patch.aiHidden !== undefined ? !!cat.aiHidden : undefined,
    });

    const merged = applyCategoryOverlay({
      ...cat,
      name: existing?.name || cat.name,
    });

    merged.spaceId = provider.spaceId;
    merged.spaceRole = provider.role;
    merged.readonly = true;

    state.calendarCategories.set(merged.id, merged);

    scheduleCalendarRender();
    window.dispatchEvent(new CustomEvent('yanta-calendar-updated'));

    return merged;
  }

  const bridge = calendarBridgeForCategory(cat.id);

  // Someone else's calendar whose share is still connecting: personal
  // settings only — never a private copy in the vault.
  if (!bridge && memberShareForCategory(cat.id)) {
    setCategoryPersonalPrefs(cat.id, {
      color: patch.color !== undefined ? cat.color : undefined,
      visible: patch.visible !== undefined ? cat.visible : undefined,
    });
    return state.calendarCategories.get(cat.id) || cat;
  }

  if (bridge && !bridge.isOwner) {
    /*
      Mounted shared calendar: color and visibility are personal (each
      participant styles the calendar for themselves), only the name/
      icon are shared — and only writers may change those.
    */
    setCategoryPersonalPrefs(cat.id, {
      color: patch.color !== undefined ? cat.color : undefined,
      visible: patch.visible !== undefined ? cat.visible : undefined,
      aiHidden: patch.aiHidden !== undefined ? !!cat.aiHidden : undefined,
    });

    const shared = bridge.category();

    if (
      bridge.canWrite &&
      shared &&
      ((patch.name !== undefined && cat.name !== shared.name) ||
        (patch.icon !== undefined && cat.icon !== shared.icon))
    ) {
      bridge.putCategoryMetaFromLocal({ name: cat.name, icon: cat.icon });
    }

    cat.spaceId = bridge.spaceId;
    cat.spaceRole = bridge.role;
    if (!bridge.canWrite) cat.readonly = true;

    state.calendarCategories.set(cat.id, cat);

    scheduleCalendarRender();
    window.dispatchEvent(new CustomEvent('yanta-calendar-updated'));

    return cat;
  }

  const doc = getVaultDoc();

  doc.transact(() => {
    vaultCalendarCategoriesMap().set(cat.id, safeJsonClone(cat));
    vaultTombstonesMap().delete(cat.id);
  }, ORIGIN);

  state.calendarCategories.set(cat.id, safeJsonClone(cat));

  scheduleCalendarRender();

  window.dispatchEvent(new CustomEvent('yanta-calendar-updated'));

  return cat;
}

export function deleteCalendarCategory(categoryId, {
  eventAction = 'move',
  targetCategoryId = DEFAULT_CATEGORY_ID,
} = {}) {
  const id = String(categoryId || '');

  if (!id || id === DEFAULT_CATEGORY_ID) return;

  const existing = state.calendarCategories.get(id);
  if (!existing) return;

  // A calendar mounted from someone else's share is not deleted, it is
  // left — the categories modal routes to leaveSpace() instead.
  if (existing.spaceId) return;

  const eventsInCategory = [...state.calendarEvents.values()]
    .filter((ev) => ev.categoryId === id);

  const safeTargetId =
    targetCategoryId &&
    targetCategoryId !== id &&
    state.calendarCategories.has(targetCategoryId)
      ? targetCategoryId
      : DEFAULT_CATEGORY_ID;

  const doc = getVaultDoc();

  doc.transact(() => {
    if (eventAction === 'delete') {
      for (const ev of eventsInCategory) {
        vaultEventsMap().delete(ev.id);

        vaultTombstonesMap().set(ev.id, {
          id: ev.id,
          type: 'calendar-event',
          title: ev.title || '',
          deletedAt: now(),
        });
      }
    } else {
      for (const ev of eventsInCategory) {
        vaultEventsMap().set(ev.id, {
          ...safeJsonClone(ev),
          categoryId: safeTargetId,
          updated: now(),
        });
      }
    }

    vaultCalendarCategoriesMap().delete(id);

    vaultTombstonesMap().set(id, {
      id,
      type: 'calendar-category',
      name: existing.name || '',
      deletedAt: now(),
    });
  }, ORIGIN);

  state.calendarCategories.delete(id);

  if (eventAction === 'delete') {
    for (const ev of eventsInCategory) {
      state.calendarEvents.delete(ev.id);
    }
  } else {
    for (const ev of eventsInCategory) {
      ev.categoryId = safeTargetId;
      ev.updated = now();
      state.calendarEvents.set(ev.id, safeJsonClone(ev));
    }
  }

  scheduleCalendarRender();

  window.dispatchEvent(new CustomEvent('yanta-calendar-updated', {
    detail: {
      categoryId: id,
      categoryDeleted: true,
      eventAction,
      movedToCategoryId: eventAction === 'move' ? safeTargetId : null,
      count: eventsInCategory.length,
    },
  }));
}

function ensureCalendarCategoryDeleteModal() {
  if (calendarCategoryDeleteModal) return calendarCategoryDeleteModal;

  calendarCategoryDeleteModal = document.createElement('div');
  calendarCategoryDeleteModal.className = 'modal yanta-calendar-category-delete-modal';
  calendarCategoryDeleteModal.hidden = true;

  calendarCategoryDeleteModal.addEventListener('click', (e) => {
    if (e.target === calendarCategoryDeleteModal) {
      calendarCategoryDeleteModal.hidden = true;
    }

    if (e.target.closest?.('[data-category-delete-cancel]')) {
      calendarCategoryDeleteModal.hidden = true;
    }
  });

  document.body.append(calendarCategoryDeleteModal);

  return calendarCategoryDeleteModal;
}

function categoryMoveTargetOptionsHtml(deletedCategoryId, selectedId = DEFAULT_CATEGORY_ID) {
  return [...state.calendarCategories.values()]
    .filter((cat) => cat.id !== deletedCategoryId)
    .sort((a, b) => {
      if (a.id === DEFAULT_CATEGORY_ID) return -1;
      if (b.id === DEFAULT_CATEGORY_ID) return 1;
      return String(a.name || '').localeCompare(String(b.name || ''));
    })
    .map((cat) => `
      <option value="${escapeAttr(cat.id)}" ${cat.id === selectedId ? 'selected' : ''}>
        ${escapeHtml(calendarCategoryLabel(cat))}
      </option>
    `)
    .join('');
}

function openDeleteCalendarCategoryDialog(categoryId) {
  const cat = state.calendarCategories.get(categoryId);

  if (!cat || cat.id === DEFAULT_CATEGORY_ID) return Promise.resolve(null);

  const count = [...state.calendarEvents.values()]
    .filter((ev) => ev.categoryId === categoryId)
    .length;

  const fallbackTarget =
    state.calendarCategories.has(DEFAULT_CATEGORY_ID)
      ? DEFAULT_CATEGORY_ID
      : [...state.calendarCategories.keys()].find((id) => id !== categoryId) || '';

  let mode = count ? 'move' : 'delete';
  let targetCategoryId = fallbackTarget;

  const modal = ensureCalendarCategoryDeleteModal();

  return new Promise((resolve) => {
    const close = (value = null) => {
      modal.hidden = true;
      resolve(value);
    };

    const render = () => {
      const hasMoveTarget =
        [...state.calendarCategories.keys()].some((id) => id !== categoryId);

      modal.innerHTML = `
        <div class="modal-card yanta-calendar-category-delete-card">
          <header class="modal-head">
            <h3>${escapeHtml(i18n('calendar.deleteDialog.title'))}</h3>
            <button class="icon-btn" data-category-delete-cancel aria-label="${escapeAttr(i18n('common.close'))}">&times;</button>
          </header>

          <div class="modal-body yanta-calendar-category-delete-body">
            <div class="yanta-calendar-delete-warning">
              ${i18n('calendar.deleteDialog.contains', { name: `<strong>${escapeHtml(calendarCategoryLabel(cat))}</strong>`, count })}
            </div>

            ${
              count
                ? `
                  <label class="yanta-calendar-delete-choice">
                    <input
                      type="radio"
                      name="category-delete-mode"
                      value="move"
                      ${mode === 'move' ? 'checked' : ''}
                      ${hasMoveTarget ? '' : 'disabled'} />
                    <span>
                      <strong>${escapeHtml(i18n('calendar.deleteDialog.move'))}</strong>
                      <small>${escapeHtml(i18n('calendar.deleteDialog.moveHint'))}</small>
                    </span>
                  </label>

                  <label class="yanta-calendar-delete-choice">
                    <input
                      type="radio"
                      name="category-delete-mode"
                      value="delete"
                      ${mode === 'delete' ? 'checked' : ''} />
                    <span>
                      <strong>${escapeHtml(i18n('calendar.deleteDialog.deleteAll'))}</strong>
                      <small>${escapeHtml(i18n('calendar.deleteDialog.deleteAllHint'))}</small>
                    </span>
                  </label>

                  <label class="yanta-calendar-import-field ${mode !== 'move' ? 'is-disabled' : ''}">
                    <span>${escapeHtml(i18n('calendar.deleteDialog.target'))}</span>
                    <select
                      class="text-input"
                      data-category-delete-target
                      ${mode === 'move' && hasMoveTarget ? '' : 'disabled'}>
                      ${categoryMoveTargetOptionsHtml(categoryId, targetCategoryId)}
                    </select>
                  </label>
                `
                : `
                  <div class="yanta-calendar-import-note">
                    ${escapeHtml(i18n('calendar.deleteDialog.empty'))}
                  </div>
                `
            }

            <div class="compress-actions">
              <button class="btn" data-category-delete-cancel>${escapeHtml(i18n('common.cancel'))}</button>

              <button class="btn danger" data-category-delete-confirm>
                ${lucide('trash', 14)}
                ${escapeHtml(i18n('calendar.deleteDialog.confirm'))}
              </button>
            </div>
          </div>
        </div>
      `;

      modal.hidden = false;

      modal.querySelectorAll('input[name="category-delete-mode"]').forEach((radio) => {
        radio.addEventListener('change', () => {
          mode = radio.value === 'delete' ? 'delete' : 'move';
          render();
        });
      });

      modal.querySelector('[data-category-delete-target]')?.addEventListener('change', (e) => {
        targetCategoryId = e.target.value || DEFAULT_CATEGORY_ID;
      });

      modal.querySelector('[data-category-delete-confirm]')?.addEventListener('click', () => {
        close({
          eventAction: count ? mode : 'delete',
          targetCategoryId,
        });
      });
    };

    render();
  });
}

// ============================================================
// Event CRUD
// ============================================================

/**
 * Saves new events drafted from text (calendar-text-event.js) as they
 * are, each with the default reminders a new event gets in the editor.
 * Returns the saved events.
 */
export function createCalendarEventsFromDrafts(drafts = []) {
  if (!calendarHydrated) hydrateCalendarStateFromVault({ silent: true });
  ensureDefaultCalendarCategory();

  const saved = [];

  withCalendarBatch(() => {
    for (const draft of drafts) {
      const ev = putCalendarEvent({
        title: draft.title || 'Untitled event',
        organizer: defaultOrganizer(),
        // All-day drafts already start at local midnight, like the editor's.
        start: draft.start,
        end: draft.end || null,
        allDay: !!draft.allDay,
        location: draft.location || '',
        description: draft.description || '',
        status: draft.status === 'tentative' ? 'tentative' : 'confirmed',
        recurrence: draft.recurrence || null,
        reminders: defaultCalendarRemindersForEvent({ allDay: !!draft.allDay }),
      });
      if (ev) saved.push(ev);
    }
  });

  return saved;
}

/**
 * Saves one event. An event entered into several calendars carries what
 * changed to its copies (only the fields that changed — a copy someone
 * else edited in their own calendar keeps the rest). `propagate: false`
 * is for writing those copies themselves.
 */
export function putCalendarEvent(patch, { propagate = true } = {}) {
  const before = patch?.id ? state.calendarEvents.get(patch.id) : null;
  if (before?.mailOnly) return null;
  const beforeCopy = before ? safeJsonClone(before) : null;
  const saved = putSingleCalendarEvent(patch);

  if (saved && beforeCopy && propagate) carryChangesToCopies(beforeCopy, saved);

  return saved;
}

function categoryWritableHere(categoryId) {
  const cat = state.calendarCategories.get(categoryId);
  if (!cat || cat.readonly || cat.source) return false;
  if (mountedSpaceEventProviderForCategory(categoryId)) return false;
  const bridge = calendarBridgeForCategory(categoryId);
  return !bridge || bridge.canWrite;
}

function carryChangesToCopies(before, saved) {
  const group = groupForEvent(saved.id);
  if (!group) return;

  const changes = groupChanges(before, saved);
  if (!Object.keys(changes).length) return;

  for (const id of group.ids) {
    if (id === saved.id) continue;

    const copy = state.calendarEvents.get(id);
    if (!copy || !categoryWritableHere(copy.categoryId)) continue;

    putSingleCalendarEvent({
      id,
      categoryId: copy.categoryId,
      ...changes,
      // Mounted copies keep their reminders outside the record.
      reminders: Array.isArray(copy.reminders) ? copy.reminders : personalEventReminders(id),
    });
  }
}

function putSingleCalendarEvent(patch) {
  const existing = patch.id
    ? state.calendarEvents.get(patch.id)
    : null;

  const ev = sanitizeCalendarEvent({
    ...existing,
    ...patch,
    id: patch.id || 'evt_' + uid(),
    categoryId: patch.categoryId || existing?.categoryId || DEFAULT_CATEGORY_ID,
    created: existing?.created || patch.created || now(),
    updated: now(),
  });

  if (!ev) return null;

  /*
    Events in a calendar MOUNTED from someone else's share live in that
    space's doc, never in this user's vault. The owner's events always
    take the vault path below — their bridge mirrors the change into
    the space automatically.
  */
  /*
    Events that arrived through a shared FOLDER (linked to a note in it)
    are read-only in this version — writing them would either fork a
    private copy or silently drop the change. Both directions are
    blocked: editing them, and moving an own event into their category.
  */
  if (
    mountedSpaceEventProviderForCategory(existing?.categoryId || '') ||
    mountedSpaceEventProviderForCategory(ev.categoryId)
  ) {
    toast(i18n('calendar.toast.folderReadOnly'), 'error');
    return null;
  }

  /*
    A calendar someone shared with this account whose share is not
    connected yet (startup, offline first load): saving now would put
    the entry into the private vault, where it never reaches anyone —
    this is how a member's entries got lost. Say so instead.
  */
  const waitingShare = !calendarBridgeForCategory(ev.categoryId) && memberShareForCategory(ev.categoryId);
  if (waitingShare) {
    // Kept on this device and sent the moment the share connects.
    queuePendingSharedEvent(waitingShare.spaceId, ev);
    finishPutCalendarEvent(state.calendarEvents.get(ev.id), existing);
    return state.calendarEvents.get(ev.id);
  }

  const sourceBridge = existing ? calendarBridgeForCategory(existing.categoryId) : null;
  const targetBridge = calendarBridgeForCategory(ev.categoryId);
  const mountedSource = sourceBridge && !sourceBridge.isOwner ? sourceBridge : null;
  const mountedTarget = targetBridge && !targetBridge.isOwner ? targetBridge : null;

  if ((mountedTarget && !mountedTarget.canWrite) || (mountedSource && !mountedSource.canWrite)) {
    toast(i18n('calendar.toast.sharedReadOnly'), 'error');
    return null;
  }

  if (mountedSource && mountedSource !== mountedTarget) {
    // Moved out of the mounted calendar (possibly into another one, or
    // into an own category): it leaves that space.
    mountedSource.deleteEventFromLocal(ev.id);
  }

  if (mountedTarget) {
    mountedTarget.putEventFromLocal(safeJsonClone(ev));

    if (!mountedSource && existing) {
      // Moved in from an own category — remove the private copy.
      const doc = getVaultDoc();

      doc.transact(() => {
        vaultEventsMap().delete(ev.id);
        vaultTombstonesMap().set(ev.id, {
          id: ev.id,
          type: 'calendar-event',
          title: ev.title || '',
          deletedAt: now(),
        });
      }, ORIGIN);
    }

    const local = safeJsonClone(ev);

    // Reminders stay personal (the bridge stored them in the overlay).
    delete local.reminders;
    local.spaceId = mountedTarget.spaceId;
    local.spaceRole = mountedTarget.role;

    state.calendarEvents.set(local.id, local);

    finishPutCalendarEvent(local, existing);
    return local;
  }

  const doc = getVaultDoc();

  doc.transact(() => {
    vaultEventsMap().set(ev.id, safeJsonClone(ev));
    vaultTombstonesMap().delete(ev.id);
  }, ORIGIN);

  state.calendarEvents.set(ev.id, safeJsonClone(ev));

  finishPutCalendarEvent(ev, existing);
  return ev;
}

function finishPutCalendarEvent(ev, existing) {
  if (ev.noteId && state.notes.has(ev.noteId)) {
    removeLegacyManagedEventBlocksFromNote(ev.noteId);

    if (state.currentNoteId === ev.noteId) {
      requestAnimationFrame(() => {
        renderCalendarNoteAttachments(ev.noteId);
      });
    }
  }

  if (existing?.noteId && existing.noteId !== ev.noteId && state.currentNoteId === existing.noteId) {
    requestAnimationFrame(() => {
      renderCalendarNoteAttachments(existing.noteId);
    });
  }

  scheduleCalendarRender();

  if (calendarMode === 'pane') {
    requestAnimationFrame(() => {
      renderCalendarEvents();
    });
  }

  window.dispatchEvent(new CustomEvent('yanta-calendar-updated', {
    detail: { eventId: ev.id },
  }));
}

export function deleteCalendarEvent(eventId) {
  const id = String(eventId || '');
  if (!id) return;

  const existing = state.calendarEvents.get(id);
  if (existing?.mailOnly) return;
  const oldNoteId = existing?.noteId || null;

  if (mountedSpaceEventProviderForCategory(existing?.categoryId || '')) {
    toast(i18n('calendar.toast.folderReadOnly'), 'error');
    return;
  }

  const bridge = existing ? calendarBridgeForCategory(existing.categoryId) : null;

  if (bridge && !bridge.isOwner) {
    // Mounted shared calendar: the event lives in the space doc only.
    if (!bridge.canWrite) {
      toast(i18n('calendar.toast.sharedReadOnly'), 'error');
      return;
    }

    bridge.deleteEventFromLocal(id);
    state.calendarEvents.delete(id);
  } else {
    const doc = getVaultDoc();

    doc.transact(() => {
      vaultEventsMap().delete(id);
      vaultTombstonesMap().set(id, {
        id,
        type: 'calendar-event',
        title: existing?.title || '',
        deletedAt: now(),
      });
    }, ORIGIN);

    state.calendarEvents.delete(id);
  }

  // Still in several calendars? Then only this one copy is gone.
  leaveGroup(id);

  if (oldNoteId && state.currentNoteId === oldNoteId) {
    requestAnimationFrame(() => {
      renderCalendarNoteAttachments(oldNoteId);
    });
  }

  scheduleCalendarRender();

  if (calendarMode === 'pane') {
    requestAnimationFrame(() => {
      renderCalendarEvents();
    });
  }

  window.dispatchEvent(new CustomEvent('yanta-calendar-updated', {
    detail: { eventId: id, deleted: true },
  }));
}

async function chooseRecurringEditScope({
  action = 'edit',
  title = '',
} = {}) {
  return calendarChoiceDialog({
    title: action === 'delete'
      ? i18n('calendar.series.deleteTitle')
      : i18n('calendar.series.editTitle'),
    message: title
      ? i18n('calendar.series.message', { title })
      : i18n('calendar.series.messageUntitled'),
    choices: [
      {
        id: 'one',
        label: i18n('calendar.series.onlyThis'),
        primary: true,
        icon: 'calendar',
      },
      {
        id: 'future',
        label: i18n('calendar.series.following'),
        icon: 'calendar-range',
      },
      {
        id: 'all',
        label: i18n('calendar.series.all'),
        icon: 'calendar-days',
      },
      {
        id: 'cancel',
        label: i18n('common.cancel'),
        icon: 'x',
      },
    ],
  });
}

function withRRuleUntil(rrule, untilIso) {
  const until = new Date(untilIso);

  if (Number.isNaN(until.getTime())) {
    return rrule;
  }

  const untilText = until
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');

  const parts = String(rrule || '')
    .split(';')
    .filter((part) => {
      const upper = part.toUpperCase();
      return !upper.startsWith('UNTIL=') && !upper.startsWith('COUNT=');
    });

  parts.push(`UNTIL=${untilText}`);

  return parts.join(';');
}

function untilBeforeOccurrence(occurrenceRaw) {
  const start = recurrenceDateLikeToDate(occurrenceRaw.start, {
    allDay: !!occurrenceRaw.allDay,
  });

  if (!start) return null;

  return new Date(start.getTime() - 1000).toISOString();
}

function truncateRecurringSeriesBeforeOccurrence(master, occurrenceRaw) {
  const recurrence = normalizeRecurrence(master.recurrence);
  const until = untilBeforeOccurrence(occurrenceRaw);

  if (!recurrence?.rrule || !until) return null;

  return putCalendarEvent({
    ...master,
    recurrence: {
      rrule: withRRuleUntil(recurrence.rrule, until),
    },
  });
}

async function splitRecurringSeriesFromOccurrence(master, occurrenceRaw, patch) {
  const recurrence = normalizeRecurrence(master.recurrence);
  const until = untilBeforeOccurrence(occurrenceRaw);

  if (!recurrence?.rrule || !until) {
    toast(i18n('calendar.series.splitFailed'), 'error');
    return null;
  }

  const oldMaster = sanitizeCalendarEvent({
    ...master,
    recurrence: {
      rrule: withRRuleUntil(recurrence.rrule, until),
    },
    updated: now(),
  });

  const newSeries = sanitizeCalendarEvent({
    ...master,
    ...patch,
    id: 'evt_' + uid(),
    start: patch.start || occurrenceRaw.start,
    end: patch.end || occurrenceRaw.end || null,
    recurrence: patch.recurrence || master.recurrence,
    recurrenceExceptions: [],
    recurrenceOverrides: {},
    created: now(),
    updated: now(),
  });

  if (!oldMaster || !newSeries) return null;

  const doc = getVaultDoc();

  doc.transact(() => {
    vaultEventsMap().set(oldMaster.id, safeJsonClone(oldMaster));
    vaultEventsMap().set(newSeries.id, safeJsonClone(newSeries));
    vaultTombstonesMap().delete(oldMaster.id);
    vaultTombstonesMap().delete(newSeries.id);
  }, ORIGIN);

  state.calendarEvents.set(oldMaster.id, safeJsonClone(oldMaster));
  state.calendarEvents.set(newSeries.id, safeJsonClone(newSeries));

  scheduleCalendarRender();

  window.dispatchEvent(new CustomEvent('yanta-calendar-updated', {
    detail: {
      recurrenceSplit: true,
      oldSeriesId: oldMaster.id,
      newSeriesId: newSeries.id,
    },
  }));

  return newSeries;
}

function localDateAndTimeParts(value, {
  allDay = false,
} = {}) {
  const d = dateLikeToLocalDate(value);

  if (!d) {
    return {
      date: '',
      time: '',
    };
  }

  return {
    date: localDateKeyFromDate(d),
    time: allDay
      ? ''
      : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
  };
}

function combineDateFromMasterWithTimeFromPatch(masterValue, patchValue, {
  allDay = false,
} = {}) {
  if (allDay) {
    return masterValue;
  }

  const master = dateLikeToLocalDate(masterValue);
  const patch = dateLikeToLocalDate(patchValue);

  if (!master || !patch) return masterValue;

  master.setHours(
    patch.getHours(),
    patch.getMinutes(),
    patch.getSeconds(),
    patch.getMilliseconds()
  );

  return master.toISOString();
}

function wholeSeriesPatchFromOccurrencePatch(master, occurrenceRaw, patch) {
  const occurrenceStart = localDateAndTimeParts(occurrenceRaw.start, {
    allDay: !!occurrenceRaw.allDay,
  });

  const patchStart = localDateAndTimeParts(patch.start, {
    allDay: !!patch.allDay,
  });

  const startWasChanged =
    patchStart.date !== occurrenceStart.date ||
    patchStart.time !== occurrenceStart.time;

  const occurrenceEnd = localDateAndTimeParts(occurrenceRaw.end, {
    allDay: !!occurrenceRaw.allDay,
  });

  const patchEnd = localDateAndTimeParts(patch.end, {
    allDay: !!patch.allDay,
  });

  const endWasChanged =
    !!patch.end !== !!occurrenceRaw.end ||
    patchEnd.date !== occurrenceEnd.date ||
    patchEnd.time !== occurrenceEnd.time;

  const next = {
    ...master,
    ...patch,
    id: master.id,

    recurrence: patch.recurrence || master.recurrence,
    recurrenceExceptions: master.recurrenceExceptions || [],
    recurrenceOverrides: master.recurrenceOverrides || {},
  };

  // Critical UX rule:
  // If the user opens the 5th occurrence, changes nothing, and saves
  // "All events", the series must keep its original master start.
  if (!startWasChanged) {
    next.start = master.start;
  } else if (!patch.allDay) {
    next.start = combineDateFromMasterWithTimeFromPatch(master.start, patch.start, {
      allDay: false,
    });
  }

  if (!endWasChanged) {
    next.end = master.end || null;
  } else if (!patch.allDay && master.end && patch.end) {
    next.end = combineDateFromMasterWithTimeFromPatch(master.end, patch.end, {
      allDay: false,
    });
  }

  return next;
}

async function saveRecurringOccurrencePatch(occurrenceRaw, patch, beforeCommit) {
  const masterId = occurrenceRaw.recurrenceMasterId;
  const occurrenceKey = occurrenceRaw.occurrenceKey;
  const master = state.calendarEvents.get(masterId);

  if (!master || !occurrenceKey) {
    toast(i18n('calendar.series.masterMissing'), 'error');
    return null;
  }

  const scope = await chooseRecurringEditScope({
    action: 'edit',
    title: master.title || patch.title || '',
  });

  if (!scope || scope === 'cancel') {
    return null;
  }

  await beforeCommit?.();

  if (scope === 'one') {
    return putCalendarEvent(
      addOccurrenceOverride(master, occurrenceKey, patch)
    );
  }

  if (scope === 'all') {
    return putCalendarEvent(
      wholeSeriesPatchFromOccurrencePatch(master, occurrenceRaw, patch)
    );
  }

  if (scope === 'future') {
    return splitRecurringSeriesFromOccurrence(master, occurrenceRaw, patch);
  }

  return null;
}

async function deleteRecurringOccurrence(occurrenceRaw) {
  const masterId = occurrenceRaw.recurrenceMasterId;
  const occurrenceKey = occurrenceRaw.occurrenceKey;
  const master = state.calendarEvents.get(masterId);

  if (!master || !occurrenceKey) {
    toast(i18n('calendar.series.masterMissing'), 'error');
    return false;
  }

  const scope = await chooseRecurringEditScope({
    action: 'delete',
    title: master.title || '',
  });

  if (!scope || scope === 'cancel') {
    return false;
  }

  if (scope === 'one') {
    putCalendarEvent(
      addOccurrenceException(master, occurrenceKey)
    );

    return true;
  }

  if (scope === 'all') {
    deleteCalendarEvent(master.id);
    return true;
  }

  if (scope === 'future') {
    truncateRecurringSeriesBeforeOccurrence(master, occurrenceRaw);
    return true;
  }

  return false;
}

export async function putCalendarEventsBulk(rawEvents, {
  categoryId = DEFAULT_CATEGORY_ID,
  chunkSize = 300,
  onProgress = null,
} = {}) {
  const list = Array.isArray(rawEvents) ? rawEvents : [];

  if (!list.length) return 0;

  ensureDefaultCalendarCategory();

  let saved = 0;

  await withCalendarBatch(async () => {
    for (let i = 0; i < list.length; i += chunkSize) {
      const chunk = list.slice(i, i + chunkSize);
      const doc = getVaultDoc();

      doc.transact(() => {
        for (const raw of chunk) {
          const ev = sanitizeCalendarEvent({
            ...raw,
            id: raw.id && !state.calendarEvents.has(raw.id)
              ? raw.id
              : 'evt_' + uid(),
            categoryId: raw.categoryId || categoryId || DEFAULT_CATEGORY_ID,
            created: raw.created || now(),
            updated: now(),
          });

          if (!ev) continue;

          vaultEventsMap().set(ev.id, safeJsonClone(ev));
          vaultTombstonesMap().delete(ev.id);

          state.calendarEvents.set(ev.id, safeJsonClone(ev));
          saved++;
        }
      }, ORIGIN);

      onProgress?.({
        done: Math.min(i + chunk.length, list.length),
        total: list.length,
        saved,
      });

      await nextFrame();
    }
  });

  scheduleCalendarRender();

  window.dispatchEvent(new CustomEvent('yanta-calendar-updated', {
    detail: {
      bulk: true,
      count: saved,
    },
  }));

  return saved;
}

// ============================================================
// FullCalendar event conversion
// ============================================================

function categoryForEvent(ev) {
  return state.calendarCategories.get(ev.categoryId) ||
    state.calendarCategories.get(DEFAULT_CATEGORY_ID) ||
    defaultCalendarCategory();
}

function fullCalendarEventFromYanta(ev) {
  const colors = calendarEventColors(ev);
  const isOccurrence = ev.recurrenceOccurrence === true;
  const isRecurringMaster = hasRecurrence(ev) && !isOccurrence;

  return {
    id: ev.id,
    title: ev.title,
    start: ev.start,
    end: calendarEndForFullCalendar(ev),
    allDay: !!ev.allDay,

    backgroundColor: colors.background,
    borderColor: colors.border,
    textColor: colors.text,

    editable: !ev.mailOnly && !calendarMobile(),
    startEditable: !ev.mailOnly && !calendarMobile(),
    durationEditable: !ev.mailOnly && !calendarMobile(),

    classNames: [
      ev.mailStatus ? 'cal-invite-' + (ev.status === 'cancelled' ? 'cancelled' : ev.mailStatus) : '',
      isOccurrence ? 'yanta-cal-recurring-occurrence' : '',
      isRecurringMaster ? 'yanta-cal-recurring-master' : '',
      categoryIsSharedAnyRole(ev.categoryId) ? 'yanta-cal-shared-event' : '',
    ].filter(Boolean),

    extendedProps: {
      yantaKind: 'event',
      raw: ev,
      noteId: ev.noteId || null,
      categoryId: ev.categoryId,
      eventIcon: calendarIconForEvent(ev),

      recurrenceMasterId: ev.recurrenceMasterId || null,
      occurrenceKey: ev.occurrenceKey || '',
      recurrenceOccurrence: isOccurrence,
      recurrenceRule: ev.recurrence?.rrule || '',
    },
  };
}

function fullCalendarEventFromSourceEvent(ev) {
  const colors = calendarEventColors(ev);
  const kind = ev.source?.type === 'holidays'
    ? 'holiday'
    : 'calendar-source';

  return {
    id: ev.id,
    title: ev.title,
    start: ev.start,
    end: ev.end || undefined,
    allDay: !!ev.allDay,

    backgroundColor: colors.background,
    borderColor: colors.border,
    textColor: colors.text,

    editable: false,
    startEditable: false,
    durationEditable: false,

    classNames: [
      'yanta-cal-source-event',
      kind === 'holiday' ? 'yanta-cal-holiday-event' : '',
    ].filter(Boolean),

    extendedProps: {
      yantaKind: kind,
      raw: ev,
      categoryId: ev.categoryId,
      readonly: true,
      generated: true,
    },
  };
}

function fullCalendarEventFromMarkdownEvent(ev) {
  const note = ev.noteId ? state.notes.get(ev.noteId) : null;

  const rawColor =
    note?.color ||
    ev.color ||
    defaultEventColorForCategory(categoryForEvent(ev));

  const background = resolveCssColor(rawColor, cssVar('--accent', '#6ea8fe'));

  const text = readableTextColor(background);

  return {
    id: ev.id,
    title: ev.title,
    start: ev.start,
    end: calendarEndForFullCalendar(ev),
    allDay: !!ev.allDay,

    backgroundColor: background,
    borderColor: background,
    textColor: text,

    editable: !calendarMobile(),
    startEditable: !calendarMobile(),
    durationEditable: !calendarMobile(),

    classNames: [
      'yanta-cal-markdown-event',
    ],

    extendedProps: {
      yantaKind: 'markdown-event',
      raw: ev,
      noteId: ev.noteId || null,
      noteIcon: note?.icon || (note?.type === 'list' ? 'list' : 'file-text'),
      noteColor: note?.color || '',
      sourceLine: ev.sourceLine,
      markdownRef: ev.markdownRef,
      derived: true,
    },
  };
}

function calendarEventContent(info) {
  const kind = info.event.extendedProps?.yantaKind;
  const raw = info.event.extendedProps?.raw;

  const wrap = document.createElement('span');
  wrap.className = 'yanta-cal-event-content';

  let dotColor =
    info.event.borderColor ||
    info.event.backgroundColor ||
    cssVar('--accent', '#6ea8fe');

  if (
    raw &&
    (
      kind === 'event' ||
      kind === 'markdown-event' ||
      kind === 'holiday' ||
      kind === 'calendar-source'
    )
  ) {
    if (kind === 'markdown-event') {
      const note = raw.noteId ? state.notes.get(raw.noteId) : null;

      dotColor =
        note?.color ||
        raw.color ||
        defaultEventColorForCategory(categoryForEvent(raw));
    } else {
      dotColor = calendarEventColors(raw).background;
    }
  }

  dotColor = resolveCssColor(dotColor, cssVar('--accent', '#6ea8fe'));

  wrap.style.setProperty('--yanta-cal-dot-color', dotColor);

  if (!info.event.allDay) {
    const dot = document.createElement('span');
    dot.className = 'yanta-cal-event-color-dot';
    dot.setAttribute('aria-hidden', 'true');
    wrap.append(dot);
  }

  // Entered into several calendars: one entry, a dot per other calendar.
  const groupKey = kind === 'event' && raw ? (raw.recurrenceMasterId || raw.id) : '';
  const alsoIn = groupKey ? lastGroupPlan.alsoIn.get(groupKey) : null;

  if (alsoIn?.length) {
    const also = document.createElement('span');
    also.className = 'yanta-cal-event-also';
    also.title = i18n('calendar.group.alsoIn', {
      names: alsoIn.map((id) => {
        const cat = state.calendarCategories.get(id);
        return cat ? calendarCategoryLabel(cat) : '';
      }).filter(Boolean).join(', '),
    });

    for (const id of alsoIn.slice(0, 3)) {
      const cat = state.calendarCategories.get(id);
      const mini = document.createElement('span');
      mini.className = 'yanta-cal-event-also-dot';
      mini.style.background = resolveCssColor(cat?.color || '', cssVar('--accent', '#6ea8fe'));
      also.append(mini);
    }

    wrap.append(also);
  }

  if (groupKey && lastGroupPlan.diverged.has(groupKey)) {
    // A copy someone changed in their own calendar: no longer the same.
    const split = document.createElement('span');
    split.className = 'yanta-cal-event-diverged';
    const editor = eventEditorIfOther(raw);
    const cat = state.calendarCategories.get(raw.categoryId);
    split.title = i18n('calendar.group.divergedChip', {
      name: editor?.name || i18n('calendar.group.someone'),
      calendar: cat ? calendarCategoryLabel(cat) : '',
    });
    split.innerHTML = lucide('split', 11);
    wrap.append(split);
  }

  if (info.timeText) {
    const timeSpan = document.createElement('span');
    timeSpan.className = 'yanta-cal-event-time';
    timeSpan.textContent = info.timeText;
    wrap.append(timeSpan);
  }

  if (kind === 'event' || kind === 'markdown-event') {
    const icon =
      kind === 'event'
        ? calendarIconForEvent(raw)
        : info.event.extendedProps?.noteIcon || 'file-text';

    const iconSpan = document.createElement('span');
    iconSpan.className = 'yanta-cal-event-icon';
    iconSpan.innerHTML = lucide(icon, 12);

    wrap.append(iconSpan);

    if (raw?.recurrence?.rrule || raw?.recurrenceOccurrence) {
      const repeatSpan = document.createElement('span');
      repeatSpan.className = 'yanta-cal-event-repeat';
      repeatSpan.title = humanRecurrenceSummary(raw);
      repeatSpan.innerHTML = lucide('repeat-2', 11);

      wrap.append(repeatSpan);
    }

    /*
      A share this device can no longer open must never look like a
      working one. The entry is saved locally and is not lost — but it
      reaches nobody, and that has to be visible where the user is
      looking, not only in a settings screen.
    */
    const brokenShare = kind === 'event' && raw
      ? brokenShareForCategory(raw.categoryId)
      : null;

    if (brokenShare) {
      const cat = state.calendarCategories.get(raw.categoryId);
      const brokenSpan = document.createElement('span');

      brokenSpan.className = 'yanta-cal-event-shared yanta-cal-event-share-broken';
      brokenSpan.title = i18n('calendar.share.brokenChip', { name: cat ? calendarCategoryLabel(cat) : '' });
      brokenSpan.innerHTML = lucide('user-x', 11);

      wrap.append(brokenSpan);
    } else if (kind === 'event' && raw && categoryIsSharedAnyRole(raw.categoryId)) {
      // Shared calendars are visible at a glance, on every single chip.
      const cat = state.calendarCategories.get(raw.categoryId);
      const calendarName = cat ? calendarCategoryLabel(cat) : '';
      const sharedSpan = document.createElement('span');

      /*
        Someone else's entry carries their initials: "Kinder bei mir" from
        the other parent must not read like one's own at first glance.
      */
      const author = eventAuthorIfOther(raw);

      if (author) {
        sharedSpan.className = 'yanta-cal-event-shared yanta-cal-event-author';
        sharedSpan.style.setProperty('--person-hue', String(personHue(author)));
        sharedSpan.textContent = personInitials(author);
        sharedSpan.title = i18n('calendar.author.chip', { name: author.name, calendar: calendarName });
      } else {
        sharedSpan.className = 'yanta-cal-event-shared';
        sharedSpan.title = cat?.spaceId
          ? i18n('calendar.share.chipWithYou', { name: calendarName })
          : i18n('calendar.share.chipByYou', { name: calendarName });
        sharedSpan.innerHTML = lucide('users', 11);
      }

      wrap.append(sharedSpan);
    }
  }

  const titleSpan = document.createElement('span');
  titleSpan.className = 'yanta-cal-event-title';
  titleSpan.textContent = info.event.title || '(untitled)';

  wrap.append(titleSpan);

  return {
    domNodes: [wrap],
  };
}

function markdownForCalendarEvent(raw, fcEvent = null) {
  const allDay = !!(raw?.allDay ?? fcEvent?.allDay);

  const start = allDay
    ? (
        raw?.start
          ? localInputValue(raw.start, true)
          : localInputValue(fcEvent?.start, true)
      )
    : (
        raw?.start ||
        fcEvent?.start?.toISOString?.() ||
        new Date().toISOString()
      );

  const end = allDay
    ? (
        raw?.end
          ? localInputValue(raw.end, true)
          : null
      )
    : (
        raw?.end ||
        fcEvent?.end?.toISOString?.() ||
        null
      );

  const normalizedEnd = normalizeCalendarEventEnd({
    start,
    end,
    allDay,
  });

  const ev = {
    id: raw?.id || fcEvent?.id || '',
    title: raw?.title || fcEvent?.title || 'Untitled event',
    start,
    end: normalizedEnd,
    allDay,
    categoryId: raw?.categoryId || DEFAULT_CATEGORY_ID,
    location: raw?.location || '',
    description: raw?.description || '',
    status: raw?.status || 'confirmed',
    recurrence: raw?.recurrence || null,
    reminders: raw?.reminders || [],
    noteId: null,
  };

  return markdownLineForCalendarEvent(ev);
}

function bindCalendarEventDragToMarkdown(info) {
  if (!info?.el) return;

  const id = info.event?.id || '';

  if (id) {
    info.el.dataset.yantaEventId = id;
  }

  info.el.setAttribute('draggable', 'true');

  const startDrag = (e) => {
    const raw = info.event.extendedProps?.raw || state.calendarEvents.get(id) || {
      id,
      title: info.event.title,
      start: info.event.start?.toISOString?.(),
      end: info.event.end?.toISOString?.() || null,
      allDay: info.event.allDay,
      categoryId: info.event.extendedProps?.categoryId || DEFAULT_CATEGORY_ID,
      noteId: info.event.extendedProps?.noteId || null,
    };

    try {
      e.dataTransfer.setData('text/yanta-calendar-event', JSON.stringify({
        eventId: id,
        noteId: raw.noteId || info.event.extendedProps?.noteId || null,
        title: raw.title || info.event.title,
        start: raw.start || info.event.start?.toISOString?.() || null,
        end: raw.end || info.event.end?.toISOString?.() || null,
        allDay: !!(raw.allDay ?? info.event.allDay),
      }));

      /*
        Kein @due/@date Markdown mehr als text/plain.
        Der Editor verlinkt über text/yanta-calendar-event.
      */
      e.dataTransfer.setData('text/plain', raw.title || info.event.title || 'Calendar event');
      e.dataTransfer.effectAllowed = 'link';
    } catch (err) {
      console.warn('[YANTA Calendar] Could not prepare event drag', err);
    }
  };

  if (info.el.dataset.yantaDragBound !== '1') {
    info.el.dataset.yantaDragBound = '1';
    info.el.addEventListener('dragstart', startDrag, true);
  }
}

function installDelegatedCalendarEventDrag() {
  const root = $('calendar');
  if (!root || root.dataset.yantaCalDelegatedDrag === '1') return;

  root.dataset.yantaCalDelegatedDrag = '1';

  root.addEventListener('dragstart', (e) => {
    const eventEl = e.target?.closest?.('.fc-event[data-yanta-event-id], .fc-event');
    if (!eventEl || !root.contains(eventEl)) return;

    let id =
      eventEl.dataset?.yantaEventId ||
      eventEl.getAttribute?.('data-yanta-event-id') ||
      '';

    // Fallback: look upward/downward for our event id.
    if (!id) {
      id =
        eventEl.querySelector?.('[data-yanta-event-id]')?.dataset?.yantaEventId ||
        '';
    }

    if (!id || !fc) return;

    const fcEvent = fc.getEventById(id);
    if (!fcEvent) return;

    const raw = fcEvent.extendedProps?.raw || state.calendarEvents.get(id) || {
      id,
      title: fcEvent.title,
      start: fcEvent.start?.toISOString?.(),
      end: fcEvent.end?.toISOString?.() || null,
      allDay: fcEvent.allDay,
      categoryId: fcEvent.extendedProps?.categoryId || DEFAULT_CATEGORY_ID,
      noteId: fcEvent.extendedProps?.noteId || null,
    };

    try {
      e.dataTransfer.setData('text/yanta-calendar-event', JSON.stringify({
        eventId: id,
        noteId: raw.noteId || fcEvent.extendedProps?.noteId || null,
        title: raw.title || fcEvent.title,
        start: raw.start || fcEvent.start?.toISOString?.() || null,
        end: raw.end || fcEvent.end?.toISOString?.() || null,
        allDay: !!(raw.allDay ?? fcEvent.allDay),
      }));

      e.dataTransfer.setData('text/plain', raw.title || fcEvent.title || 'Calendar event');
      e.dataTransfer.effectAllowed = 'link';
    } catch (err) {
      console.warn('[YANTA Calendar] Could not start event drag', err);
    }
  }, true);
}

function calendarEventRawForDrag(fcEvent) {
  if (!fcEvent) return null;

  return fcEvent.extendedProps?.raw ||
    state.calendarEvents.get(fcEvent.id) ||
    {
      id: fcEvent.id,
      title: fcEvent.title || 'Untitled event',
      start: fcEvent.start?.toISOString?.() || new Date().toISOString(),
      end: fcEvent.end?.toISOString?.() || null,
      allDay: !!fcEvent.allDay,
      categoryId: fcEvent.extendedProps?.categoryId || DEFAULT_CATEGORY_ID,
      noteId: fcEvent.extendedProps?.noteId || null,
      location: '',
      description: '',
      status: 'confirmed',
      recurrence: null,
      reminders: [],
    };
}

function nearestCalendarEventElement(target) {
  const el = target?.closest?.('.fc-event[data-yanta-event-id], .fc-event');

  if (!el) return null;

  // Ignore FullCalendar mirror/helper artifacts.
  if (
    el.classList.contains('fc-event-mirror') ||
    el.classList.contains('fc-event-dragging') ||
    el.closest('.fc-event-mirror')
  ) {
    return null;
  }

  return el;
}

function eventIdFromCalendarEventElement(eventEl) {
  if (!eventEl) return '';

  return (
    eventEl.dataset?.yantaEventId ||
    eventEl.getAttribute?.('data-yanta-event-id') ||
    eventEl.querySelector?.('[data-yanta-event-id]')?.dataset?.yantaEventId ||
    ''
  );
}

function pointInsideRect(x, y, rect, pad = 0) {
  return (
    x >= rect.left - pad &&
    x <= rect.right + pad &&
    y >= rect.top - pad &&
    y <= rect.bottom + pad
  );
}

function pointOverEditor(clientX, clientY) {
  const paneEdit = $('paneEdit');
  if (!paneEdit) return false;

  const hit = document.elementFromPoint(clientX, clientY);

  return !!hit && paneEdit.contains(hit);
}

function createCalendarExternalDragGhost(d) {
  const rect = d.eventEl.getBoundingClientRect();
  const ghost = d.eventEl.cloneNode(true);

  ghost.classList.add('yanta-cal-external-drag-ghost');
  ghost.setAttribute('aria-hidden', 'true');

  ghost.style.position = 'fixed';
  ghost.style.left = '0';
  ghost.style.top = '0';
  ghost.style.width = `${Math.max(1, rect.width)}px`;
  ghost.style.height = `${Math.max(1, rect.height)}px`;
  ghost.style.margin = '0';
  ghost.style.zIndex = '99999';
  ghost.style.pointerEvents = 'none';
  ghost.style.opacity = '0.94';
  ghost.style.willChange = 'transform';
  ghost.style.transform = `translate3d(${d.lastX - rect.width / 2}px, ${d.lastY - rect.height / 2}px, 0)`;

  document.body.append(ghost);

  d.ghost = ghost;
  d.ghostWidth = Math.max(1, rect.width);
  d.ghostHeight = Math.max(1, rect.height);
}

function updateCalendarExternalDragGhost(d, clientX, clientY) {
  if (!d?.ghost) return;

  const w = d.ghostWidth || 1;
  const h = d.ghostHeight || 1;

  d.ghost.style.transform = `translate3d(${clientX - w / 2}px, ${clientY - h / 2}px, 0)`;
}

function beginCalendarExternalEventDrag(d, originalEvent) {
  if (!d || d.mode !== 'pending') return;

  d.mode = 'external';

  calendarExternalEventSuppressClickUntil = performance.now() + 1200;

  // Hide original FullCalendar event while our external ghost is active.
  // Otherwise users see the source event + our ghost + sometimes FC mirror.
  try {
    d.eventEl?.classList.add('yanta-cal-external-source');
  } catch {}

  cleanupFullCalendarDragArtifacts();

  document.documentElement.classList.add('yanta-cal-external-dragging');

  try {
    fc?.unselect?.();
  } catch {}

  suppressCalendarSelectionFor(1200);

  createCalendarExternalDragGhost(d);
  updateCalendarExternalDragGhost(d, d.lastX, d.lastY);

  if (originalEvent?.cancelable) {
    originalEvent.preventDefault();
  }

  originalEvent?.stopPropagation?.();
  originalEvent?.stopImmediatePropagation?.();
}

async function finishCalendarExternalEventDrag(d, originalEvent, {
  cancelled = false,
} = {}) {
  try {
    if (d?.mode === 'external') {
      if (originalEvent?.cancelable) {
        originalEvent.preventDefault();
      }

      originalEvent?.stopPropagation?.();
      originalEvent?.stopImmediatePropagation?.();

      let linked = false;

      if (
        !cancelled &&
        d.raw?.id &&
        state.currentNoteId &&
        pointOverEditor(d.lastX, d.lastY)
      ) {
        linked = await linkCalendarEventToNote(d.raw.id, state.currentNoteId, {
          ask: true,
        });
      }

      if (linked) {
        window.dispatchEvent(new CustomEvent('yanta-calendar-event-linked-to-note', {
          detail: {
            eventId: d.raw.id,
            noteId: state.currentNoteId,
          },
        }));

        scheduleCalendarRender();
      }
    }
  } finally {
    try {
      d?.ghost?.remove();
    } catch {}

    try {
      d?.eventEl?.classList.remove('yanta-cal-external-source');
    } catch {}

    document.documentElement.classList.remove('yanta-cal-external-dragging');

    calendarExternalEventDrag = null;

    cleanupFullCalendarDragArtifacts();

    requestAnimationFrame(() => {
      cleanupFullCalendarDragArtifacts();
    });
  }
}

function installPointerCalendarEventExternalDrag() {
  const root = $('calendar');

  if (!root || calendarExternalEventDragInstalled) return;

  calendarExternalEventDragInstalled = true;

  root.addEventListener('pointerdown', (e) => {
    if (!fc) return;
    if (e.button != null && e.button !== 0) return;

    // This is desktop/mouse behavior. Touch has separate mobile calendar logic.
    if (e.pointerType && e.pointerType !== 'mouse') return;

    const eventEl = nearestCalendarEventElement(e.target);
    if (!eventEl || !root.contains(eventEl)) return;

    const eventId = eventIdFromCalendarEventElement(eventEl);
    if (!eventId) return;

    const fcEvent = fc.getEventById(eventId);
    if (!fcEvent) return;

    if (fcEvent.extendedProps?.yantaKind !== 'event') return;

    const raw = calendarEventRawForDrag(fcEvent);
    if (!raw?.id) return;

    calendarExternalEventDrag = {
      pointerId: e.pointerId,
      mode: 'pending',

      eventEl,
      eventId,
      fcEvent,
      raw,

      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,

      ghost: null,
      ghostWidth: 0,
      ghostHeight: 0,

      startedAt: performance.now(),
    };

    // Do NOT preventDefault here.
    // This allows normal click and FullCalendar internal drag to still work.
  }, true);

  document.addEventListener('pointermove', (e) => {
    const d = calendarExternalEventDrag;
    if (!d) return;
    if (d.pointerId !== e.pointerId) return;

    d.lastX = e.clientX;
    d.lastY = e.clientY;

    const moved = Math.hypot(
      e.clientX - d.startX,
      e.clientY - d.startY
    );

    if (d.mode === 'pending') {
      if (moved < 7) return;

      const rect = root.getBoundingClientRect();

      const outsideCalendar = !pointInsideRect(e.clientX, e.clientY, rect, 4);
      const overEditor = pointOverEditor(e.clientX, e.clientY);

      // While still inside the calendar, let FullCalendar handle normal
      // event drag/drop. YANTA only takes over once the user drags outward.
      if (!outsideCalendar && !overEditor) {
        return;
      }

      beginCalendarExternalEventDrag(d, e);
    }

    if (d.mode === 'external') {
      if (e.cancelable) {
        e.preventDefault();
      }

      e.stopPropagation();
      e.stopImmediatePropagation();

      updateCalendarExternalDragGhost(d, e.clientX, e.clientY);
    }
  }, {
    capture: true,
    passive: false,
  });

  document.addEventListener('pointerup', (e) => {
    const d = calendarExternalEventDrag;
    if (!d) return;
    if (d.pointerId !== e.pointerId) return;

    d.lastX = e.clientX;
    d.lastY = e.clientY;

    if (d.mode === 'external') {
      finishCalendarExternalEventDrag(d, e);
      return;
    }

    calendarExternalEventDrag = null;
  }, {
    capture: true,
    passive: false,
  });

  document.addEventListener('pointercancel', (e) => {
    const d = calendarExternalEventDrag;
    if (!d) return;
    if (d.pointerId !== e.pointerId) return;

    finishCalendarExternalEventDrag(d, e, {
      cancelled: true,
    });
  }, {
    capture: true,
    passive: false,
  });
}

// ============================================================
// Derived calendar events from Markdown
// ============================================================

function rawMarkdownCalendarEventsFromTasksAndNotes() {
  const out = [];

  for (const note of state.notes.values()) {
    let md = '';

    try {
      md = noteMarkdown(note.id);
    } catch {
      continue;
    }

    const refs = parseMarkdownCalendarRefs(md, note);

    for (const ev of refs) {
      out.push(ev);
    }
  }

  return out;
}

export function derivedEventsFromTasksAndNotes() {
  return rawMarkdownCalendarEventsFromTasksAndNotes()
    .map((ev) => fullCalendarEventFromMarkdownEvent(ev));
}

// ============================================================
// Rendering
// ============================================================

function eventIntersectsRange(raw, rangeStart, rangeEnd) {
  if (!raw?.start) return false;

  const startDate = dateLikeToLocalDate(raw.start);
  if (!startDate) return false;

  const startMs = startDate.getTime();

  let endMs;

  if (raw.end) {
    const endDate = dateLikeToLocalDate(raw.end);

    if (endDate) {
      endMs = endDate.getTime() + (raw.allDay ? 86400000 : 0);
    }
  } else {
    endMs = startMs + (raw.allDay ? 86400000 : 1);
  }

  if (!Number.isFinite(endMs)) {
    endMs = startMs + (raw.allDay ? 86400000 : 1);
  }

  return endMs > rangeStart && startMs < rangeEnd;
}

function fcEventIntersectsRange(ev, rangeStart, rangeEnd) {
  if (!ev?.start) return false;

  const startDate = dateLikeToLocalDate(ev.start);
  if (!startDate) return false;

  const startMs = startDate.getTime();

  let endMs;

  if (ev.end) {
    const endDate = dateLikeToLocalDate(ev.end);

    if (endDate) {
      endMs = endDate.getTime() + (ev.allDay ? 86400000 : 0);
    }
  } else {
    endMs = startMs + (ev.allDay ? 86400000 : 1);
  }

  if (!Number.isFinite(endMs)) {
    endMs = startMs + (ev.allDay ? 86400000 : 1);
  }

  return endMs > rangeStart && startMs < rangeEnd;
}

/*
  Forecasts of every visible cycle calendar (src/cycle/). `forReminders`
  keeps only those that carry a reminder — the reminder pipelines read
  stored events only, and these are the one generated kind that nags.
*/
function cycleForecastsForRange(start, end, { forReminders = false } = {}) {
  const out = [];
  const events = [...state.calendarEvents.values()];

  for (const cat of state.calendarCategories.values()) {
    if (!cat?.cycle || cat.visible === false) continue;

    try {
      const analysis = cycleAnalysisFor(cat, events);
      const view = cycleViewFor(cat, categoryPersonalPrefs(cat.id));
      for (const ev of cycleForecastEvents(cat, analysis, view, start, end, { forReminders })) {
        if (forReminders && !ev.reminders.length) continue;
        out.push(ev);
      }
    } catch (err) {
      console.warn('[Calendar] cycle forecast failed', err);
    }
  }

  return out;
}

/**
  An entry of a cycle calendar that the cycle layer draws (a period, a
  pause, a confirmed ovulation) — not an appointment that happens to
  live in that calendar, and not a repeating placeholder.
*/
function isCycleEntryEvent(ev, cat = categoryForEvent(ev)) {
  if (!cat?.cycle || hasRecurrence(ev)) return false;
  return !!(ev.cycle?.kind || ev.allDay);
}

// ---------------- the cycle layer ----------------------------------
//
// Periods, forecasts and fertile days are not events: they are drawn as
// a quiet band on the days (calendar.css, [data-cyc]) and summed up in
// one line above the calendar. Appointments keep the room.

let cycleLayer = null; // { marks: Map, color, line, catId, showing } | null

/*
  For this session only, from the calendar menu: 'show' everything the
  person may see, 'hide' it all — a quick look without changing the
  settings. null: as set in the cycle panel.
*/
let cycleLayerOverride = null;

function computeCycleLayer() {
  const events = [...state.calendarEvents.values()];
  const today = cycleTodayKey();
  let layer = null;
  for (const cat of state.calendarCategories.values()) {
    if (!cat?.cycle || cat.visible === false) continue;
    try {
      const analysis = cycleAnalysisFor(cat, events);
      const view = cycleViewFor(cat, categoryPersonalPrefs(cat.id));
      const shown = cycleLayerOverride === 'show'
        ? { periods: true, fertile: view.showFertile, ovulation: view.showOvulation, line: true }
        : cycleLayerOverride === 'hide'
          ? { periods: false, fertile: false, ovulation: false, line: false }
          : { periods: view.calPeriods, fertile: view.calFertile, ovulation: view.calOvulation, line: view.statusLine };
      const marks = cycleDayMarks(analysis, { ...view, showFertile: shown.fertile, showOvulation: shown.ovulation }, { today });
      if (!shown.periods) {
        for (const [key, m] of marks) {
          delete m.period;
          delete m.strength;
          if (!m.fertile && !m.fertileMaybe && !m.ovulation) marks.delete(key);
        }
      }
      if (!layer) {
        layer = {
          marks,
          color: CYCLE_PERIOD_COLOR,
          catId: cat.id,
          line: shown.line ? cycleStatusLine(analysis, view, { today }) : null,
          showing: shown.periods || shown.fertile || shown.ovulation || shown.line,
        };
      } else {
        // A second cycle calendar (own and a shared one): days merge,
        // the line stays with the first.
        for (const [key, m] of marks) if (!layer.marks.has(key)) layer.marks.set(key, m);
      }
    } catch (err) {
      console.warn('[Calendar] cycle layer failed', err);
    }
  }
  cycleLayer = layer;
  return layer;
}

function cycleMarkTokens(m) {
  if (!m) return '';
  const out = [];
  if (m.period === 'logged') out.push('period');
  if (m.period === 'expected') out.push('expected', (m.strength || 0) >= 0.6 ? 'likely' : 'maybe');
  if (m.period && m.runStart) out.push('run-start');
  if (m.period && m.runEnd) out.push('run-end');
  if (m.fertile && !m.period) out.push('fertile');
  if (m.fertileMaybe) out.push('fertile-maybe');
  if (m.ovulation) out.push(m.ovulationConfirmed ? 'ovulation-confirmed' : 'ovulation');
  return out.join(' ');
}

/** Marks one day cell: the month grid, and the all-day row of week and day. */
function paintCycleCell(el) {
  if (!el) return;
  const key = el.dataset?.date || '';
  const tokens = cycleLayer && key ? cycleMarkTokens(cycleLayer.marks.get(key)) : '';
  if (tokens) el.setAttribute('data-cyc', tokens);
  else el.removeAttribute('data-cyc');
}

function paintCycleLayer(root = fc?.el) {
  if (!root) return;
  if (cycleLayer) root.style.setProperty('--cyc-c', cycleLayer.color);
  for (const el of root.querySelectorAll('.fc-daygrid-day[data-date]')) {
    paintCycleCell(el);
  }
}

/*
  The line under the toolbar: "Day 21 · period in about 4 days". Only
  there while a cycle calendar is shown; a tap opens the panel.
*/
function renderCycleLine() {
  const bar = calendarToolbarEl();
  if (!bar) return;
  // One line, right under the toolbar — whatever was inserted meanwhile.
  const lines = [...(bar.parentElement?.querySelectorAll(':scope > .yanta-cal-cycle-line') || [])];
  for (const extra of lines.slice(1)) extra.remove();
  let line = lines[0] || null;
  if (line && bar.nextElementSibling !== line) bar.after(line);
  const info = cycleLayer?.line;

  if (!info) {
    if (line) {
      line.remove();
      scheduleCalendarResize({ render: true });
    }
    return;
  }

  const html = `
    <span class="yanta-cal-cycle-line-dot" aria-hidden="true"></span>
    <span class="yanta-cal-cycle-line-text"><strong>${escapeHtml(info.lead)}</strong>${info.rest ? ` · ${escapeHtml(info.rest)}` : ''}</span>
    ${lucide('chevron-right', 14)}`;

  if (!line) {
    line = document.createElement('button');
    line.type = 'button';
    line.className = 'yanta-cal-cycle-line';
    line.addEventListener('click', () => {
      const id = line.dataset.catId;
      if (id) openCyclePanelFor(id);
    });
    bar.after(line);
    scheduleCalendarResize({ render: true });
  }
  line.dataset.catId = cycleLayer.catId;
  line.style.setProperty('--cyc-c', cycleLayer.color);
  line.setAttribute('aria-label', `${info.lead}${info.rest ? `, ${info.rest}` : ''}. ${i18n('cycle.open')}`);
  if (line.dataset.html !== html) {
    line.innerHTML = html;
    line.dataset.html = html;
  }
}

export function setCycleLayerOverride(value = null) {
  cycleLayerOverride = value === 'show' || value === 'hide' ? value : null;
}

/** Called when the events were (re)fetched: the layer follows the data. */
function refreshCycleLayer() {
  computeCycleLayer();
  requestAnimationFrame(() => {
    paintCycleLayer();
    renderCycleLine();
  });
}

/** The cycle calendar a quick action or a text logs into: own first, writable. */
export function cycleCalendarForQuickLog() {
  const all = [...state.calendarCategories.values()].filter((c) => c?.cycle && !c.readonly);
  return all.find((c) => !c.spaceId || c.spaceRole === 'owner') || all[0] || null;
}

/** The analysis behind a cycle calendar, for its panel. */
export function cycleCalendarAnalysis(categoryId) {
  const cat = state.calendarCategories.get(categoryId);
  if (!cat?.cycle) return null;
  return cycleAnalysisFor(cat, [...state.calendarEvents.values()]);
}

const EMPTY_GROUP_PLAN = Object.freeze({ hidden: new Set(), alsoIn: new Map(), diverged: new Map() });
// What the last render made of the groups (the chips read it).
let lastGroupPlan = EMPTY_GROUP_PLAN;

/** How events entered into several calendars are drawn (once, mostly). */
function groupDisplayPlan(isShown = () => true) {
  let groups = [];
  try {
    groups = calendarEventGroups();
  } catch {}
  if (!groups.length) return EMPTY_GROUP_PLAN;

  return planGroupDisplay(groups, (id) => state.calendarEvents.get(id) || null, isShown);
}

function buildFullCalendarEventsForRange(start, end) {
  const rangeStart = start instanceof Date
    ? start.getTime()
    : new Date(start).getTime();

  const rangeEnd = end instanceof Date
    ? end.getTime()
    : new Date(end).getTime();

  const out = [];

  const groupPlan = groupDisplayPlan((ev) =>
    ev.status !== 'cancelled' && categoryForEvent(ev).visible !== false
  );
  lastGroupPlan = groupPlan;

  for (const ev of state.calendarEvents.values()) {
    const cat = categoryForEvent(ev);

    if (cat.visible === false) continue;
    if (ev.status === 'cancelled' && !ev.mailStatus) continue;
    // An invitation I declined is gone, but single dates of it may not be.
    const attending = (entry) => entry.mailStatus !== 'declined';
    if (!hasRecurrence(ev) && !attending(ev)) continue;
    // One entry for an event in several calendars.
    if (groupPlan.hidden.has(ev.id)) continue;
    // Drawn as the cycle layer on the days, not as entries.
    if (isCycleEntryEvent(ev, cat)) continue;

    if (hasRecurrence(ev)) {
      for (const occurrence of expandRecurringEvent(ev, start, end)) {
        if (attending(occurrence)) out.push(fullCalendarEventFromYanta(occurrence));
      }

      continue;
    }

    if (!eventIntersectsRange(ev, rangeStart, rangeEnd)) continue;

    out.push(fullCalendarEventFromYanta(ev));
  }

  for (const ev of sourceEventsForRange(
    [...state.calendarCategories.values()],
    start,
    end
  )) {
    out.push(fullCalendarEventFromSourceEvent(ev));
  }

  for (const ev of rawMarkdownCalendarEventsFromTasksAndNotes()) {
    if (hasRecurrence(ev)) {
      for (const occurrence of expandRecurringEvent(ev, start, end)) {
        if (!eventIntersectsRange(occurrence, rangeStart, rangeEnd)) continue;

        out.push(fullCalendarEventFromMarkdownEvent(occurrence));
      }

      continue;
    }

    if (!eventIntersectsRange(ev, rangeStart, rangeEnd)) continue;

    out.push(fullCalendarEventFromMarkdownEvent(ev));
  }

  if (calendarFindTimeActive) {
    out.push(...freeSlotBackgroundEvents(out, start, end));
  }

  return out;
}

// ============================================================
// Find a time — free-slot overlay
//
// Highlights the gaps between everyone's visible events (own and
// shared calendars alike) inside the day window, so coordinating a
// meeting across calendars is one glance instead of arithmetic.
// Computed purely client-side from what is already on screen.
// ============================================================

let calendarFindTimeActive = false;

const FIND_TIME_DAY_START_HOUR = 8;
const FIND_TIME_DAY_END_HOUR = 20;

function freeSlotBackgroundEvents(fcEvents, start, end) {
  const busy = fcEvents
    .filter((ev) => !ev.allDay && ev.start && ev.display !== 'background')
    .map((ev) => ({
      start: new Date(ev.start).getTime(),
      end: new Date(ev.end || ev.start).getTime() || new Date(ev.start).getTime(),
    }))
    .filter((iv) => Number.isFinite(iv.start))
    .sort((a, b) => a.start - b.start);

  const out = [];
  const day = new Date(start instanceof Date ? start : new Date(start));
  day.setHours(0, 0, 0, 0);

  const rangeEnd = (end instanceof Date ? end : new Date(end)).getTime();

  while (day.getTime() < rangeEnd) {
    const windowStart = new Date(day);
    windowStart.setHours(FIND_TIME_DAY_START_HOUR, 0, 0, 0);

    const windowEnd = new Date(day);
    windowEnd.setHours(FIND_TIME_DAY_END_HOUR, 0, 0, 0);

    let cursor = windowStart.getTime();

    for (const iv of busy) {
      if (iv.end <= cursor || iv.start >= windowEnd.getTime()) continue;

      if (iv.start > cursor) {
        out.push(freeSlotEvent(cursor, iv.start));
      }

      cursor = Math.max(cursor, iv.end);
    }

    if (cursor < windowEnd.getTime()) {
      out.push(freeSlotEvent(cursor, windowEnd.getTime()));
    }

    day.setDate(day.getDate() + 1);
  }

  // Slots under 15 minutes are noise, not opportunities.
  return out.filter((slot) =>
    new Date(slot.end).getTime() - new Date(slot.start).getTime() >= 15 * 60 * 1000
  );
}

function freeSlotEvent(startMs, endMs) {
  return {
    id: `freeslot_${startMs}`,
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    display: 'background',
    classNames: ['yanta-cal-free-slot'],
    extendedProps: {
      yantaKind: 'free-slot',
      generated: true,
    },
  };
}

export function toggleCalendarFindTime(force) {
  calendarFindTimeActive = typeof force === 'boolean'
    ? force
    : !calendarFindTimeActive;

  if (calendarFindTimeActive && fc && !String(fc.view?.type || '').startsWith('timeGrid')) {
    // Free slots only make sense on a time grid.
    calendarTransientDayView = false;
    state.currentCalendarView = 'timeGridWeek';

    try {
      fc.changeView('timeGridWeek');
    } catch {}
  }

  try {
    fc?.refetchEvents();
  } catch {}

  renderCalendarTopbar();

  return calendarFindTimeActive;
}

export function expandedCalendarRawEventsForRange(start, end, {
  includeStored = true,
  includeMarkdownDerived = true,
  includeSources = true,
  // true: all cycle forecasts (with the sources); 'reminders': only
  // those that carry a reminder (for the reminder pipelines).
  includeCycle = includeSources,
  // false: leave out what is logged in cycle calendars (periods, …) —
  // for surfaces others glance at, like the home screen.
  includeCycleEntries = true,
} = {}) {
  hydrateCalendarStateFromVault({
    silent: true,
  });

  const out = [];

  if (includeStored !== false) {
    // An event in several calendars is one event (and reminds once).
    const groupPlan = groupDisplayPlan((ev) => ev.status !== 'cancelled');

    for (const ev of state.calendarEvents.values()) {
      if (ev.status === 'cancelled') continue;
      if (groupPlan.hidden.has(ev.id)) continue;
      if (!includeCycleEntries && isCycleEntryEvent(ev)) continue;

      if (hasRecurrence(ev)) {
        out.push(...expandRecurringEvent(ev, start, end).filter((entry) => entry.mailStatus !== 'declined'));
      } else if (ev.mailStatus !== 'declined') {
        out.push(ev);
      }
    }
  }

  if (includeSources !== false) {
    out.push(...sourceEventsForRange(
      [...state.calendarCategories.values()],
      start,
      end
    ));
  }

  if (includeCycle) {
    out.push(...cycleForecastsForRange(start, end, { forReminders: includeCycle === 'reminders' }));
  }

  if (includeMarkdownDerived !== false) {
    for (const ev of rawMarkdownCalendarEventsFromTasksAndNotes()) {
      if (ev.status === 'cancelled') continue;

      if (hasRecurrence(ev)) {
        out.push(...expandRecurringEvent(ev, start, end));
      } else {
        out.push(ev);
      }
    }
  }

  return out;
}

/**
 * Display-ready event list for native surfaces (Android home-screen widgets).
 *
 * Deliberately goes through the same pipeline the calendar itself renders
 * with, so a widget can never drift from the app: identical category
 * visibility, recurrence expansion, subscribed sources, markdown-derived
 * events and resolved colors. The FullCalendar objects are then flattened
 * to plain values a RemoteViews layout can draw without a DOM.
 *
 * All-day ends stay FullCalendar-exclusive — that is what a day-span
 * calculation needs.
 */
export function calendarEventsForNativeSurfaces(start, end, {
  limit = 3000,
} = {}) {
  hydrateCalendarStateFromVault({
    silent: true,
  });

  const rangeStart = dateLikeToLocalDate(start);
  const rangeEnd = dateLikeToLocalDate(end);

  if (!rangeStart || !rangeEnd) return [];

  return buildFullCalendarEventsForRange(rangeStart, rangeEnd)
    // "Find a time" free slots are an on-screen overlay, not real events.
    .filter((ev) => ev.display !== 'background')
    .map((ev) => {
      const startDate = dateLikeToLocalDate(ev.start);
      if (!startDate) return null;

      const endDate = dateLikeToLocalDate(ev.end);
      const raw = ev.extendedProps?.raw || null;

      return {
        id: String(ev.id || ''),
        title: String(ev.title || 'Untitled event'),
        start: startDate.getTime(),
        end: endDate && endDate.getTime() > startDate.getTime()
          ? endDate.getTime()
          : null,
        allDay: !!ev.allDay,
        color: ev.backgroundColor,
        textColor: ev.textColor,
        location: String(raw?.location || ''),
        // Someone else's entry in a shared calendar: "Eingetragen von Anna".
        byline: (() => {
          const author = raw && ev.extendedProps?.yantaKind === 'event' ? eventAuthorIfOther(raw) : null;
          return author?.name ? i18n('calendar.author.addedBy', { name: author.name }) : '';
        })(),

        /*
          Only stored events (and their occurrences) have an editable
          record. Derived ones land on the day view instead.
        */
        editable: ev.extendedProps?.yantaKind === 'event',
      };
    })
    .filter(Boolean)
    .sort((a, b) =>
      a.start - b.start ||
      Number(b.allDay) - Number(a.allDay) ||
      a.title.localeCompare(b.title)
    )
    .slice(0, limit);
}

export function renderCalendarEvents() {
  if (!fc) return;
  if (!calendarSurfaceVisible()) return;

  applyCalendarThemeIfChanged();

  invalidateCalendarSwipeCache();

  try {
    fc.refetchEvents();
  } catch {}

  scheduleCalendarSwipePrewarm();
}

function currentEventsForCategory(categoryId = null) {
  return [...state.calendarEvents.values()]
    .filter((ev) => !categoryId || ev.categoryId === categoryId)
    .filter((ev) => ev.status !== 'cancelled');
}

// ============================================================
// Import / Export
// ============================================================

// ============================================================
// Calendar import UX — category selection, date filter, storage estimate,
// dedupe into existing category.
// ============================================================

const CALENDAR_IMPORT_DEFAULT_COLOR = '#6ea8fe';

function calendarJsonEventsFromPayload(json) {
  return Array.isArray(json)
    ? json
    : Array.isArray(json?.events)
      ? json.events
      : [];
}

function calendarImportEventStartMs(ev) {
  if (!ev?.start) return NaN;

  const d = dateLikeToLocalDate(ev.start);
  return d ? d.getTime() : NaN;
}

function parseCalendarImportCutoffInput(value) {
  const raw = String(value || '').trim();

  if (!raw) return null;

  // datetime-local gives YYYY-MM-DDTHH:mm
  // text fallback also accepts YYYY-MM-DD HH:mm
  const normalized = raw.replace(
    /^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})$/,
    '$1T$2'
  );

  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    const d = new Date(`${normalized}T00:00:00`);
    const t = d.getTime();
    return Number.isFinite(t) ? t : NaN;
  }

  const d = new Date(normalized);
  const t = d.getTime();

  return Number.isFinite(t) ? t : NaN;
}

function filterCalendarEventsByImportCutoff(events, cutoffMs) {
  if (cutoffMs == null) return events || [];

  return (events || []).filter((ev) => {
    const startMs = calendarImportEventStartMs(ev);
    return Number.isFinite(startMs) && startMs >= cutoffMs;
  });
}

function formatCalendarImportBytes(bytes) {
  const n = Number(bytes || 0);
  const num = (value, digits) => {
    try {
      return new Intl.NumberFormat(getLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
    } catch {
      return value.toFixed(digits);
    }
  };

  if (n < 1024) return `${num(Math.round(n), 0)} B`;
  if (n < 1024 * 1024) return `${num(n / 1024, 1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${num(n / 1024 / 1024, 2)} MB`;

  return `${num(n / 1024 / 1024 / 1024, 2)} GB`;
}

function estimateCalendarImportBytes(events = [], {
  category = null,
} = {}) {
  /*
    Approximation:
    - JSON representation is close to VaultDoc metadata size.
    - Add a small overhead factor for Yjs update encoding/encryption/sync metadata.
    - This intentionally errs slightly high for SaaS UX.
  */
  const payload = {
    events,
    category,
  };

  const raw = new TextEncoder().encode(JSON.stringify(payload)).byteLength;

  return Math.ceil(raw * 1.35 + 2048);
}

async function getCalendarImportStorageInfo() {
  let browser = null;

  try {
    const est = await navigator.storage?.estimate?.();

    if (est?.quota) {
      const quota = Number(est.quota || 0);
      const used = Number(est.usage || 0);
      browser = {
        source: i18n('calendar.import.storage.browser'),
        quota,
        used,
        available: Math.max(0, quota - used),
      };
    }
  } catch {}

  let cloud = null;

  try {
    const provider = await store.settings.get('sync2.provider', null);

    if (provider === 'yanta-cloud') {
      const { cloudMe } = await import('./cloud/cloud-api.js');
      const me = await cloudMe();

      const used = Number(me?.usage?.storage_bytes || 0);
      const quota = Number(me?.limits?.storageBytes || 0);

      if (quota > 0) {
        cloud = {
          source: i18n('calendar.import.storage.cloud'),
          quota,
          used,
          available: Math.max(0, quota - used),
        };
      }
    }
  } catch {}

  /*
    If YANTA Cloud is active, the cloud plan is usually the stricter quota.
    If both exist, enforce the smaller free space.
  */
  if (browser && cloud) {
    return cloud.available <= browser.available ? cloud : browser;
  }

  return cloud || browser || {
    source: i18n('calendar.import.storage.unknown'),
    quota: 0,
    used: 0,
    available: Infinity,
  };
}

function storageBarHtml({ used = 0, quota = 0, importBytes = 0 } = {}) {
  const q = Number(quota || 0);
  const u = Math.max(0, Number(used || 0));
  const imp = Math.max(0, Number(importBytes || 0));

  if (!q || !Number.isFinite(q)) {
    return `
      <div class="yanta-calendar-import-storage-unknown">
        ${escapeHtml(i18n('calendar.import.storage.quotaUnknown'))}
      </div>
    `;
  }

  const usedPct = Math.max(0, Math.min(100, (u / q) * 100));
  const importPct = Math.max(0, Math.min(100, (imp / q) * 100));
  const overPct = Math.max(0, usedPct + importPct - 100);
  const remainingPct = Math.max(0, 100 - usedPct - importPct);

  return `
    <div
      class="yanta-calendar-import-storage-bar ${overPct > 0 ? 'over' : ''}"
      aria-label="${escapeAttr(i18n('calendar.import.storage.usage'))}">
      <span
        class="used"
        style="--segment-pct:${usedPct}%"
        title="${escapeAttr(i18n('calendar.import.storage.used', { size: formatCalendarImportBytes(u) }))}">
      </span>

      <span
        class="import"
        style="--segment-pct:${Math.max(0, importPct - overPct)}%"
        title="${escapeAttr(i18n('calendar.import.estimated', { size: formatCalendarImportBytes(imp) }))}">
      </span>

      ${
        overPct > 0
          ? `
            <span
              class="over"
              style="--segment-pct:${overPct}%"
              title="${escapeAttr(i18n('calendar.import.storage.over'))}">
            </span>
          `
          : ''
      }

      <span
        class="remaining"
        style="--segment-pct:${remainingPct}%"
        title="${escapeAttr(i18n('calendar.import.storage.remaining'))}">
      </span>
    </div>
  `;
}

function calendarImportDedupeKey(ev) {
  const uid = String(ev?.externalUid || '').trim().toLowerCase();

  if (uid) {
    return `uid:${uid}`;
  }

  const title = String(ev?.title || '').trim().toLowerCase();
  const start = String(ev?.start || '').trim();
  const end = String(ev?.end || '').trim();
  const allDay = ev?.allDay ? '1' : '0';
  const location = String(ev?.location || '').trim().toLowerCase();

  return [
    'sig',
    title,
    start,
    end,
    allDay,
    location,
  ].join('|');
}

function dedupeCalendarImportEvents(events, categoryId) {
  const existingKeys = new Set();

  for (const ev of state.calendarEvents.values()) {
    if (!ev || ev.status === 'cancelled') continue;
    if (categoryId && ev.categoryId !== categoryId) continue;

    existingKeys.add(calendarImportDedupeKey(ev));
  }

  const batchKeys = new Set();
  const out = [];

  let skippedExisting = 0;
  let skippedBatch = 0;

  for (const raw of events || []) {
    const key = calendarImportDedupeKey(raw);

    if (existingKeys.has(key)) {
      skippedExisting++;
      continue;
    }

    if (batchKeys.has(key)) {
      skippedBatch++;
      continue;
    }

    batchKeys.add(key);
    out.push(raw);
  }

  return {
    events: out,
    skippedExisting,
    skippedBatch,
    skippedTotal: skippedExisting + skippedBatch,
  };
}

function findCalendarCategoryByName(name) {
  const clean = String(name || '').trim().toLowerCase();
  if (!clean) return null;

  return [...state.calendarCategories.values()]
    .find((cat) => String(cat.name || '').trim().toLowerCase() === clean) || null;
}

function categoryOptionsHtmlForImport(selectedId) {
  ensureDefaultCalendarCategory();

  return [...state.calendarCategories.values()]
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
    .map((cat) => `
      <option value="${escapeAttr(cat.id)}" ${cat.id === selectedId ? 'selected' : ''}>
        ${escapeHtml(calendarCategoryLabel(cat))}
      </option>
    `)
    .join('');
}

function ensureCalendarImportModal() {
  if (calendarImportModal) return calendarImportModal;

  calendarImportModal = document.createElement('div');
  calendarImportModal.className = 'modal yanta-calendar-import-modal';
  calendarImportModal.hidden = true;

  calendarImportModal.addEventListener('click', (e) => {
    if (e.target === calendarImportModal) {
      calendarImportModal.hidden = true;
    }

    if (e.target.closest?.('[data-calendar-import-cancel]')) {
      calendarImportModal.hidden = true;
    }
  });

  document.body.append(calendarImportModal);

  return calendarImportModal;
}

function localTodayDateInputValue() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function openCalendarImportOptions({
  filename = '',
  fileSize = 0,
  rawEvents = [],
  forcedCategoryId = null,
} = {}) {
  ensureDefaultCalendarCategory();

  const modal = ensureCalendarImportModal();
  const storage = await getCalendarImportStorageInfo();

  const initialCategoryId =
    forcedCategoryId ||
    state.calendarCategories.get(DEFAULT_CATEGORY_ID)?.id ||
    [...state.calendarCategories.keys()][0] ||
    DEFAULT_CATEGORY_ID;

  const importName = filename
    .replace(/\.calendar\.json$/i, '')
    .replace(/\.(ics|json)$/i, '')
    .trim() || i18n('calendar.import.defaultName');

  let ui = {
    categoryMode: forcedCategoryId ? 'existing' : 'existing',
    categoryId: initialCategoryId,
    newCategoryName: importName,
    newCategoryColor: CALENDAR_IMPORT_DEFAULT_COLOR,
    cutoffValue: '',
  };

  return new Promise((resolve) => {
    const close = (value = null) => {
      modal.hidden = true;
      resolve(value);
    };

    const computePlan = () => {
      const cutoffMs = parseCalendarImportCutoffInput(ui.cutoffValue);

      const cutoffInvalid =
        String(ui.cutoffValue || '').trim() &&
        !Number.isFinite(cutoffMs);

      const filtered = cutoffInvalid
        ? []
        : filterCalendarEventsByImportCutoff(
            rawEvents,
            cutoffMs == null ? null : cutoffMs
          );

      let targetCategoryId = ui.categoryId || DEFAULT_CATEGORY_ID;
      let categoryPatch = null;
      let sameNameCategory = null;

      if (ui.categoryMode === 'new') {
        sameNameCategory = findCalendarCategoryByName(ui.newCategoryName);

        if (sameNameCategory) {
          targetCategoryId = sameNameCategory.id;
        } else {
          targetCategoryId = '';
          categoryPatch = {
            name: String(ui.newCategoryName || '').trim() || importName || i18n('calendar.import.defaultName'),
            color: ui.newCategoryColor || CALENDAR_IMPORT_DEFAULT_COLOR,
            visible: true,
          };
        }
      }

      const dedupeTargetId = targetCategoryId || null;

      const deduped = dedupeTargetId
        ? dedupeCalendarImportEvents(filtered, dedupeTargetId)
        : dedupeCalendarImportEvents(filtered, null);

      const estimatedBytes = estimateCalendarImportBytes(deduped.events, {
        category: categoryPatch,
      });

      const exceedsStorage =
        Number.isFinite(storage.available) &&
        estimatedBytes > storage.available;

      const canImport =
        !cutoffInvalid &&
        deduped.events.length > 0 &&
        !exceedsStorage;

      return {
        cutoffMs,
        cutoffInvalid,
        filtered,
        deduped,
        targetCategoryId,
        categoryPatch,
        sameNameCategory,
        estimatedBytes,
        exceedsStorage,
        canImport,
      };
    };

    const render = () => {
      const plan = computePlan();

      const quotaKnown =
        storage.quota &&
        Number.isFinite(storage.quota);

      modal.innerHTML = `
        <div class="modal-card yanta-calendar-import-card">
          <header class="modal-head">
            <h3>${escapeHtml(i18n('calendar.import.title'))}</h3>
            <button class="icon-btn" data-calendar-import-cancel aria-label="${escapeAttr(i18n('common.close'))}">&times;</button>
          </header>

          <div class="modal-body yanta-calendar-import-body">
            <div class="yanta-calendar-import-hero">
              <span class="yanta-calendar-import-hero-icon">
                ${lucide('calendar-plus', 24)}
              </span>

              <div>
                <strong>${escapeHtml(filename || i18n('calendar.import.fileFallback'))}</strong>
                <p>
                  ${escapeHtml(i18n('calendar.import.found', { count: rawEvents.length }))}
                  ${fileSize ? ` · ${escapeHtml(i18n('calendar.import.fileSize', { size: formatCalendarImportBytes(fileSize) }))}` : ''}
                </p>
              </div>
            </div>

            <section class="yanta-calendar-import-section">
              <h4>${escapeHtml(i18n('calendar.import.range'))}</h4>

              <label class="yanta-calendar-import-field">
                <span>${escapeHtml(i18n('calendar.import.from'))}</span>

                <div class="yanta-calendar-import-date-row">
                  <input
                    class="text-input"
                    data-import-cutoff
                    type="datetime-local"
                    value="${escapeAttr(ui.cutoffValue)}" />

                  <button class="btn" type="button" data-import-today>
                    ${escapeHtml(i18n('calendarWidget.today'))}
                  </button>

                  <button class="btn" type="button" data-import-clear-date>
                    ${escapeHtml(i18n('calendar.import.all'))}
                  </button>
                </div>

                <small>
                  ${escapeHtml(i18n('calendar.import.rangeHint'))}
                </small>

                ${
                  plan.cutoffInvalid
                    ? `<div class="yanta-calendar-import-error">${escapeHtml(i18n('calendar.import.invalidDate'))}</div>`
                    : ''
                }
              </label>
            </section>

            <section class="yanta-calendar-import-section">
              <h4>${escapeHtml(i18n('calendarWidget.title'))}</h4>

              <div class="yanta-calendar-import-tabs" role="tablist">
                <button
                  type="button"
                  class="${ui.categoryMode === 'existing' ? 'active' : ''}"
                  data-import-category-mode="existing">
                  ${escapeHtml(i18n('calendar.import.existing'))}
                </button>

                <button
                  type="button"
                  class="${ui.categoryMode === 'new' ? 'active' : ''}"
                  data-import-category-mode="new">
                  ${escapeHtml(i18n('calendarList.newName'))}
                </button>
              </div>

              ${
                ui.categoryMode === 'existing'
                  ? `
                    <label class="yanta-calendar-import-field">
                      <span>${escapeHtml(i18n('calendar.import.into'))}</span>
                      <select class="text-input" data-import-category>
                        ${categoryOptionsHtmlForImport(ui.categoryId)}
                      </select>
                      <small>${escapeHtml(i18n('calendar.import.dedupeHint'))}</small>
                    </label>
                  `
                  : `
                    <div class="yanta-calendar-import-new-category">
                      <label class="yanta-calendar-import-field">
                        <span>${escapeHtml(i18n('calendarList.name'))}</span>
                        <input
                          class="text-input"
                          data-import-new-category-name
                          value="${escapeAttr(ui.newCategoryName)}"
                          placeholder="${escapeAttr(i18n('calendar.import.defaultName'))}" />
                      </label>

                      <label class="yanta-calendar-import-color-field">
                        <span>${escapeHtml(i18n('calendar.import.color'))}</span>
                        <input
                          type="color"
                          data-import-new-category-color
                          value="${escapeAttr(ui.newCategoryColor || CALENDAR_IMPORT_DEFAULT_COLOR)}" />
                      </label>
                    </div>

                    ${
                      plan.sameNameCategory
                        ? `
                          <div class="yanta-calendar-import-note">
                            ${escapeHtml(i18n('calendar.import.sameName', { name: plan.sameNameCategory.name }))}
                          </div>
                        `
                        : ''
                    }
                  `
              }
            </section>

            <section class="yanta-calendar-import-section">
              <h4>${escapeHtml(i18n('calendar.import.storageTitle'))}</h4>

              <div class="yanta-calendar-import-storage-head">
                <span>
                  ${i18n('calendar.import.estimated', { size: `<strong>${escapeHtml(formatCalendarImportBytes(plan.estimatedBytes))}</strong>` })}
                </span>

                <span>
                  ${escapeHtml(storage.source)}
                  ${
                    quotaKnown
                      ? ` · ${escapeHtml(i18n('calendar.import.free', { size: formatCalendarImportBytes(storage.available) }))}`
                      : ''
                  }
                </span>
              </div>

              ${storageBarHtml({
                used: storage.used,
                quota: storage.quota,
                importBytes: plan.estimatedBytes,
              })}

              <div class="yanta-calendar-import-summary">
                <span>
                  ${escapeHtml(i18n('calendar.import.afterFilter', { count: plan.filtered.length, total: rawEvents.length }))}
                </span>

                <span>
                  ${escapeHtml(i18n('calendar.import.duplicates', { count: plan.deduped.skippedTotal }))}
                </span>

                <span>
                  ${i18n('calendar.import.willImport', { count: plan.deduped.events.length, n: `<strong>${plan.deduped.events.length}</strong>` })}
                </span>
              </div>

              ${
                plan.exceedsStorage
                  ? `
                    <div class="yanta-calendar-import-error">
                      ${escapeHtml(i18n('calendar.import.exceeds'))}
                    </div>
                  `
                  : ''
              }
            </section>

            <div class="compress-actions yanta-calendar-import-actions">
              <button class="btn" data-calendar-import-cancel>${escapeHtml(i18n('common.cancel'))}</button>

              <button
                class="btn primary"
                data-calendar-import-confirm
                ${plan.canImport ? '' : 'disabled'}>
                ${lucide('upload', 14)}
                ${escapeHtml(i18n('calendar.import.confirm', { count: plan.deduped.events.length }))}
              </button>
            </div>
          </div>
        </div>
      `;

      modal.hidden = false;

      modal.querySelector('[data-import-cutoff]')?.addEventListener('change', (e) => {
        ui.cutoffValue = e.target.value || '';
        render();
      });

      modal.querySelector('[data-import-today]')?.addEventListener('click', () => {
        ui.cutoffValue = `${localTodayDateInputValue()}T00:00`;
        render();
      });

      modal.querySelector('[data-import-clear-date]')?.addEventListener('click', () => {
        ui.cutoffValue = '';
        render();
      });

      modal.querySelectorAll('[data-import-category-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          ui.categoryMode = btn.dataset.importCategoryMode || 'existing';
          render();
        });
      });

      modal.querySelector('[data-import-category]')?.addEventListener('change', (e) => {
        ui.categoryId = e.target.value || DEFAULT_CATEGORY_ID;
        render();
      });

      modal.querySelector('[data-import-new-category-name]')?.addEventListener('input', (e) => {
        ui.newCategoryName = e.target.value || '';
        render();
      });

      modal.querySelector('[data-import-new-category-color]')?.addEventListener('input', (e) => {
        ui.newCategoryColor = e.target.value || CALENDAR_IMPORT_DEFAULT_COLOR;
        render();
      });

      modal.querySelector('[data-calendar-import-confirm]')?.addEventListener('click', () => {
        const finalPlan = computePlan();

        if (!finalPlan.canImport) return;

        let categoryId = finalPlan.targetCategoryId;

        if (!categoryId && finalPlan.categoryPatch) {
          const cat = putCalendarCategory(finalPlan.categoryPatch);
          categoryId = cat?.id || DEFAULT_CATEGORY_ID;
        }

        const eventsToImport = finalPlan.deduped.events.map((ev) => ({
          ...ev,
          categoryId,
        }));

        close({
          categoryId,
          eventsToImport,
          skippedDuplicates: finalPlan.deduped.skippedTotal,
          estimatedBytes: finalPlan.estimatedBytes,
        });
      });
    };

    render();
  });
}

function openCalendarImportPicker() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.ics,.json,.calendar.json,text/calendar,application/json';
  input.multiple = true;

  input.onchange = async () => {
    const files = [...(input.files || [])];

    for (const file of files) {
      try {
        await importCalendarFile(file);
      } catch (err) {
        console.error(err);
        toast(i18n('calendar.import.failed', { reason: err?.message || file.name }), 'error');
      }
    }
  };

  input.click();
}

/*
  Find the stored event an incoming iTIP message refers to. Matching is by
  UID, which is what the standard guarantees to be stable across the
  organizer's and every attendee's copy — titles and times are not.
*/
function eventsByExternalUid(uid) {
  const wanted = String(uid || '').trim();
  if (!wanted) return [];

  const out = [];

  for (const ev of state.calendarEvents.values()) {
    if (String(ev.externalUid || '').trim() === wanted) out.push(ev);
  }

  return out;
}

/**
 * Apply METHOD:REPLY — somebody answered an invitation.
 *
 * A reply carries only the responder's own ATTENDEE line, so this updates
 * exactly that person's status on the event we already hold and leaves the
 * rest of the roster untouched.
 */
export function applyIcsReplies(parsedEvents) {
  let updated = 0;
  let ignoredStale = 0;

  for (const incoming of parsedEvents) {
    const targets = eventsByExternalUid(incoming.externalUid);
    if (!targets.length) continue;

    for (const target of targets) {
      /*
        SEQUENCE guards against a reply to a version of the event that has
        since been revised: answering an old invitation must not overwrite
        the current answer.
      */
      const targetSeq = Number(target.sequence || 0);
      const replySeq = Number(incoming.sequence || 0);

      if (replySeq < targetSeq) {
        ignoredStale++;
        continue;
      }

      const roster = Array.isArray(target.attendees) ? [...target.attendees] : [];
      let touched = false;

      for (const responder of incoming.attendees || []) {
        const key = String(responder.email || responder.uri || '').toLowerCase();
        if (!key) continue;

        const idx = roster.findIndex(
          (a) => String(a.email || a.uri || '').toLowerCase() === key
        );

        if (idx >= 0) {
          if (roster[idx].status === responder.status) continue;

          roster[idx] = { ...roster[idx], status: responder.status };
        } else {
          // Somebody the local copy did not know about — a forwarded invite.
          roster.push(responder);
        }

        touched = true;
      }

      if (!touched) continue;

      putCalendarEvent({ id: target.id, attendees: roster });
      updated++;
    }
  }

  return { updated, ignoredStale };
}

/**
 * A newer version of an event you already have — an updated invitation,
 * a re-exported calendar — updates it in place.
 *
 * Without this the import skipped it as a duplicate (same UID), so a
 * meeting moved by its organizer stayed at the old time. SEQUENCE decides
 * what "newer" means (RFC 5546); the same version stays a duplicate.
 * What YANTA added locally — category, linked notes, tags, reminders —
 * is kept.
 *
 * @returns {{updated: number, rest: object[]}} rest goes on to the import
 */
export function applyIcsUpdates(parsedEvents) {
  let updated = 0;
  const rest = [];

  for (const incoming of parsedEvents) {
    const targets = eventsByExternalUid(incoming.externalUid);
    const newerThan = (target) => Number(incoming.sequence || 0) > Number(target.sequence || 0);

    if (!targets.length || !targets.some(newerThan)) {
      rest.push(incoming);
      continue;
    }

    for (const target of targets.filter(newerThan)) {
      putCalendarEvent({
        id: target.id,
        title: incoming.title,
        description: incoming.description,
        location: incoming.location,
        place: incoming.place || undefined,
        start: incoming.start,
        end: incoming.end,
        allDay: incoming.allDay,
        status: incoming.status,
        recurrence: incoming.recurrence,
        recurrenceExceptions: incoming.recurrenceExceptions || [],
        recurrenceOverrides: incoming.recurrenceOverrides || {},
        organizer: incoming.organizer || undefined,
        attendees: incoming.attendees || [],
        sequence: incoming.sequence,
        startTzid: incoming.startTzid || '',
      });
      updated++;
    }
  }

  return { updated, rest };
}

/**
 * Apply METHOD:CANCEL — the organizer withdrew the event.
 *
 * Marked cancelled rather than deleted: a meeting that was called off is
 * something you may still want to see, and silently removing an entry from
 * someone's calendar is worse than showing it struck through.
 */
export function applyIcsCancellations(parsedEvents) {
  let cancelled = 0;

  for (const incoming of parsedEvents) {
    for (const target of eventsByExternalUid(incoming.externalUid)) {
      if (target.status === 'cancelled') continue;

      putCalendarEvent({ id: target.id, status: 'cancelled' });
      cancelled++;
    }
  }

  return cancelled;
}

export async function importCalendarFile(file, {
  categoryId = null,
} = {}) {
  if (!file) return;

  const lower = String(file.name || '').toLowerCase();
  const mime = String(file.type || '').toLowerCase();

  /*
    Files arriving through the share target are not guaranteed to keep a
    useful name — several mail clients hand over "attachment" with an
    octet-stream type — so the MIME type counts as well.
  */
  const looksLikeCalendar =
    /\.(ics|ical|ifb|vcs)$/.test(lower) ||
    mime === 'text/calendar' ||
    mime === 'application/ics' ||
    mime === 'text/x-vcalendar';

  if (looksLikeCalendar) {
    toast(i18n('calendar.import.reading'));

    const text = await file.text();
    const { method, events: parsedEvents } = parseIcsCalendar(text);

    if (!parsedEvents.length) {
      toast(i18n('calendar.import.noEvents'), 'error');
      return;
    }

    /*
      METHOD says what the file MEANS (RFC 5546). A reply is somebody
      answering an invitation you already have, and a cancellation
      withdraws one — importing either as "a new event" is how calendars
      end up with duplicates and with cancelled meetings still in them.
    */
    if (method === 'REPLY') {
      const applied = applyIcsReplies(parsedEvents);

      toast(
        applied.updated
          ? i18n('calendar.import.repliesUpdated', { count: applied.updated })
          : i18n('calendar.import.replyUnknown'),
        applied.updated ? 'success' : 'error'
      );

      return;
    }

    if (method === 'CANCEL') {
      const cancelled = applyIcsCancellations(parsedEvents);

      toast(
        cancelled
          ? i18n('calendar.import.cancelled', { count: cancelled })
          : i18n('calendar.import.cancelUnknown'),
        cancelled ? 'success' : 'error'
      );

      return;
    }

    const { updated, rest } = applyIcsUpdates(parsedEvents);

    if (!rest.length) {
      toast(i18n('calendar.import.updated', { count: updated }), 'success');
      return;
    }

    if (updated) {
      toast(i18n('calendar.import.updated', { count: updated }), 'success');
    }

    const plan = await openCalendarImportOptions({
      filename: file.name,
      fileSize: file.size || text.length || 0,
      rawEvents: rest,
      forcedCategoryId: categoryId,
    });

    if (!plan) return;

    const count = await putCalendarEventsBulk(plan.eventsToImport, {
      categoryId: plan.categoryId,
      chunkSize: 300,
      onProgress: ({ done, total }) => {
        if (done === total || done % 900 === 0) {
          toast(i18n('calendar.import.progress', { done, total }), 'success');
        }
      },
    });

    toast(
      plan.skippedDuplicates
        ? `${i18n('calendar.import.done', { count })} · ${i18n('calendar.import.duplicates', { count: plan.skippedDuplicates })}`
        : i18n('calendar.import.done', { count }),
      'success'
    );

    return;
  }

  if (lower.endsWith('.json')) {
    const text = await file.text();
    const json = JSON.parse(text);

    await importCalendarJson(json, {
      categoryId,
      filename: file.name,
      fileSize: file.size || text.length || 0,
    });

    return;
  }

  throw new Error('Unsupported calendar file');
}

export async function importCalendarJson(json, {
  categoryId = null,
  filename = 'calendar.json',
  fileSize = 0,
} = {}) {
  const events = calendarJsonEventsFromPayload(json);

  if (!events.length) {
    toast(i18n('calendar.import.noJsonEvents'), 'error');
    return;
  }

  const plan = await openCalendarImportOptions({
    filename,
    fileSize,
    rawEvents: events,
    forcedCategoryId: categoryId,
  });

  if (!plan) return;

  const count = await putCalendarEventsBulk(plan.eventsToImport, {
    categoryId: plan.categoryId,
    chunkSize: 300,
  });

  toast(
    plan.skippedDuplicates
      ? `${i18n('calendar.import.done', { count })} · ${i18n('calendar.import.duplicates', { count: plan.skippedDuplicates })}`
      : i18n('calendar.import.done', { count }),
    'success'
  );
}

export function exportCalendarJson({
  categoryId = null,
  filename = 'yanta-calendar.calendar.json',
} = {}) {
  const events = currentEventsForCategory(categoryId);
  const categories = categoryId
    ? [state.calendarCategories.get(categoryId)].filter(Boolean)
    : [...state.calendarCategories.values()];

  const payload = {
    yantaCalendar: 1,
    exported: new Date().toISOString(),
    categories,
    events,
  };

  downloadBlob(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
    safeFilename(filename)
  );
}

// ============================================================
// Event notes — virtual note attachments
// ============================================================

const LEGACY_EVENT_NOTE_BLOCK_RE =
  /<!-- yanta:event-note v1 eventId=[^\n]* -->[\s\S]*?<!-- \/yanta:event-note -->/g;

function formatEventRangeForAttachment(ev) {
  if (!ev?.start) return '';

  const start = formatCalendarDateTime(ev.start, {
    allDay: !!ev.allDay,
    editor: true,
    includeWeekday: true,
  });

  if (!ev.end) return start;

  const sameDay = sameLocalDay(ev.start, ev.end);

  /*
    Same day with explicit times:
    Samstag, 30. Mai 2026 14:00 – 15:00
  */
  if (!ev.allDay && sameDay) {
    return `${start} – ${formatCalendarTime(ev.end)}`;
  }

  const end = formatCalendarDateTime(ev.end, {
    allDay: !!ev.allDay,
    editor: true,
    includeWeekday: true,
  });

  /*
    Multi-day:
    Samstag, 30. Mai 2026
    Sonntag, 31. Mai 2026

    Kein Gedankenstrich, damit es überall kompakter/lesbarer umbrechen kann.
  */
  return `${start}\n${end}`;
}

export function calendarEventForNoteId(noteId) {
  if (!noteId) return null;

  if (!calendarHydrated || state.calendarEvents.size === 0) {
    hydrateCalendarStateFromVault({
      silent: true,
    });
  }

  return [...state.calendarEvents.values()]
    .find((ev) => ev.noteId === noteId) || null;
}

export function removeLegacyManagedEventBlocksFromNote(noteId) {
  if (!noteId) return false;

  /*
    Safety:
    Alte Managed Blocks nur entfernen, wenn für diese Note auch wirklich
    ein Calendar-Event existiert. Sonst würde ein Refresh alte Infos löschen,
    ohne dass eine virtuelle Karte zurückkommt.
  */
  const linkedEvent = [...state.calendarEvents.values()]
    .find((ev) => ev.noteId === noteId);

  if (!linkedEvent) return false;

  let removed = false;

  try {
    const ytext = getMarkdownText(noteId);
    let md = ytext.toString();

    while (true) {
      LEGACY_EVENT_NOTE_BLOCK_RE.lastIndex = 0;
      const m = LEGACY_EVENT_NOTE_BLOCK_RE.exec(md);

      if (!m) break;

      let from = m.index;
      let to = m.index + m[0].length;

      // Clean surrounding blank lines.
      if (md.slice(to, to + 2) === '\n\n') {
        to += 1;
      } else if (from > 0 && md.slice(from - 2, from) === '\n\n') {
        from -= 1;
      }

      ytext.delete(from, to - from);
      removed = true;

      md = ytext.toString();
    }
  } catch (err) {
    console.warn('[YANTA Calendar] Could not remove legacy event note block', err);
  }

  return removed;
}

/**
 * The location line of an event, linked to a maps app when the event carries
 * coordinates. A plain <a> beats a JS handler here: middle-click, "copy link
 * address" and screen readers all work without any extra wiring.
 */
function eventLocationHtml(ev) {
  const text = escapeHtml(ev.location);
  const url = ev.place ? primaryMapUrl(ev.place) : '';

  if (!url) return `<span>${text}</span>`;

  return `<a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(ev.place.address || ev.location)}">${text}</a>`;
}

function createCalendarEventAttachmentNode(ev, {
  surface = 'preview',
} = {}) {
  const node = document.createElement('div');
  node.className = `yanta-event-note-card yanta-event-note-card-${surface}`;
  node.dataset.calendarEventAttachment = ev.id;
  node.contentEditable = 'false';

  const cat = categoryForEvent(ev);
  const eventColor = calendarEventAttachmentColor(ev);
  const when = formatEventRangeForAttachment(ev);

  node.style.setProperty('--event-color', eventColor);

  node.innerHTML = `
    <div class="yanta-event-note-card-icon">
      ${lucide(calendarIconForEvent(ev), 20)}
    </div>

    <div class="yanta-event-note-card-main">
      <div class="yanta-event-note-card-title">
        ${escapeHtml(ev.title || i18n('calendarWidget.untitledEvent'))}
      </div>

      ${when ? `
        <div class="yanta-event-note-card-meta">
          ${escapeHtml(when).replace(/\n/g, '<br>')}
        </div>
      ` : ''}

      ${ev.location ? `
        <div class="yanta-event-note-card-location">
          ${lucide('map-pin', 13)}
          ${eventLocationHtml(ev)}
        </div>
      ` : ''}

      ${ev.description ? `
        <div class="yanta-event-note-card-description">
          ${escapeHtml(ev.description).replace(/\n/g, '<br>')}
        </div>
      ` : ''}

      ${cat?.name ? `
        <div class="yanta-event-note-card-calendar">
          ${escapeHtml(calendarCategoryLabel(cat))}
        </div>
      ` : ''}
    </div>

    <div class="yanta-event-note-card-actions">
      <button class="btn ${surface === 'editor' ? 'primary' : ''}" data-event-attachment-action="open">
        ${lucide('calendar-clock', 13)}
        ${escapeHtml(i18n('calendar.link.openEvent'))}
      </button>

      ${surface === 'editor' && !ev.readonly ? `
        <button class="btn" data-event-attachment-action="unlink">
          ${lucide('unlink', 13)}
          ${escapeHtml(i18n('calendar.link.unlink'))}
        </button>
      ` : ''}
    </div>
  `;

  node.querySelector('[data-event-attachment-action="open"]')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();

    openCalendarEvent(ev.id, {
      push: true,
    });
  });

  node.querySelector('[data-event-attachment-action="unlink"]')?.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();

    const choice = await calendarChoiceDialog({
      title: i18n('calendar.link.unlinkEventTitle'),
      message: i18n('calendar.link.unlinkEventMessage', { title: ev.title || i18n('calendarWidget.untitledEvent') }),
      choices: [
        { id: 'unlink', label: i18n('calendar.link.unlink'), primary: true },
        { id: 'cancel', label: i18n('common.cancel') },
      ],
    });

    if (choice !== 'unlink') return;

    unlinkEventNote(ev.id);
    toast(i18n('calendar.link.unlinked'), 'success');
  });

  return node;
}

export function createLinkedCalendarEventDashboardHeader(noteId, {
  fields = {},
} = {}) {
  if (!noteId) return null;

  if (!calendarHydrated || state.calendarEvents.size === 0) {
    hydrateCalendarStateFromVault({
      silent: true,
    });
  }

  const ev = calendarEventForNoteId(noteId);
  if (!ev) return null;

  const show = {
    icon: true,
    title: true,
    time: true,
    location: true,
    description: true,
    ...fields,
  };

  if (
    !show.icon &&
    !show.title &&
    !show.time &&
    !show.location &&
    !show.description
  ) {
    return null;
  }

  const eventColor = calendarEventAttachmentColor(ev);
  const when = formatEventRangeForAttachment(ev);

  const titleHtml = show.title
    ? `
      <strong class="yanta-dash-event-header-title">
        ${escapeHtml(ev.title || i18n('calendarWidget.untitledEvent'))}
      </strong>
    `
    : '';

  const timeHtml = show.time && when
    ? `
      <span class="yanta-dash-event-header-time">
        ${escapeHtml(when).replace(/\n/g, '<br>')}
      </span>
    `
    : '';

  const locationHtml = show.location && ev.location
    ? `
      <span class="yanta-dash-event-header-location">
        ${lucide('map-pin', 11)}
        ${eventLocationHtml(ev)}
      </span>
    `
    : '';

  const descriptionHtml = show.description && ev.description
    ? `
      <span class="yanta-dash-event-header-description">
        ${escapeHtml(ev.description).replace(/\n/g, '<br>')}
      </span>
    `
    : '';

  /*
    Reihenfolge:
    - Erste sichtbare Information kommt in die kompakte Topline neben das Icon.
    - Weitere Informationen stehen darunter über die volle Breite.
    Beispiele:
      Icon + Titel
      Time
      Location
      Description

    Wenn Titel deaktiviert ist:
      Icon + Time
      Location
      Description
  */
  const visibleParts = [
    titleHtml,
    timeHtml,
    locationHtml,
    descriptionHtml,
  ].filter(Boolean);

  if (!visibleParts.length && !show.icon) {
    return null;
  }

  const primaryHtml =
    visibleParts[0] ||
    `<span class="yanta-dash-event-header-title">${escapeHtml(i18n('calendar.link.calendarEvent'))}</span>`;

  const secondaryHtml = visibleParts
    .slice(1)
    .join('');

  const node = document.createElement('div');
  node.setAttribute('role', 'button');
  node.setAttribute('aria-label', i18n('calendar.link.openEventAria', { title: ev.title || i18n('calendarWidget.untitledEvent') }));
  node.tabIndex = -1;

  node.className =
    'yanta-dash-event-header' +
    (!show.icon ? ' no-icon' : '');

  node.dataset.calendarEventId = ev.id;
  node.style.setProperty('--event-color', eventColor);

  node.innerHTML = `
    <span class="yanta-dash-event-header-main">
      ${
        show.icon
          ? `
            <span class="yanta-dash-event-header-icon">
              ${lucide(calendarIconForEvent(ev), 12)}
            </span>
          `
          : ''
      }

      ${primaryHtml}
    </span>

    ${secondaryHtml}
  `;

  return node;
}

function renderEditorEventAttachment(noteId) {
  const pane = $('paneEdit');
  const editor = $('editor');

  if (!pane || !editor) return;

  // Alte/überflüssige Karten sowohl aus dem Pane als auch aus dem Scroller entfernen
  pane
    .querySelectorAll(':scope > .yanta-event-note-card')
    .forEach((n) => n.remove());

  editor
    .querySelectorAll('.cm-scroller > .yanta-event-note-card')
    .forEach((n) => n.remove());

  const ev = calendarEventForNoteId(noteId);
  if (!ev) return;

  const node = createCalendarEventAttachmentNode(ev, {
    surface: 'editor',
  });

  const scroller = editor.querySelector('.cm-scroller');
  if (scroller) {
    // Fügt die Karte ganz oben im Scroller ein, vor dem restlichen Inhalt
    scroller.prepend(node);
  } else {
    // Fallback, falls der CodeMirror-Scroller noch nicht bereit ist
    pane.insertBefore(node, editor);
  }
}

function renderPreviewEventAttachment(noteId) {
  const pane = $('panePreview');
  const preview = $('preview');

  if (!pane || !preview) return;

  pane
    .querySelectorAll(':scope > .yanta-event-note-card')
    .forEach((n) => n.remove());

  const ev = calendarEventForNoteId(noteId);
  if (!ev) return;

  const node = createCalendarEventAttachmentNode(ev, {
    surface: 'preview',
  });

  /*
    Wichtig:
    Der Preview-Pane-Switcher soll immer oberhalb der virtuellen Event-Card stehen.
    Falls er existiert: Event-Card direkt danach einfügen.
    Falls nicht: vor dem Preview-Article einfügen.
  */
  const switcher = pane.querySelector('[data-preview-pane-switcher]');

  if (switcher) {
    switcher.insertAdjacentElement('afterend', node);
  } else {
    pane.insertBefore(node, preview);
  }
}

export function renderCalendarNoteAttachments(noteId = state.currentNoteId) {
  if (!noteId) {
    $('paneEdit')
      ?.querySelectorAll(':scope > .yanta-event-note-card')
      ?.forEach((n) => n.remove());

    $('editor')
      ?.querySelectorAll('.cm-scroller > .yanta-event-note-card')
      ?.forEach((n) => n.remove());

    $('panePreview')
      ?.querySelectorAll(':scope > .yanta-event-note-card')
      ?.forEach((n) => n.remove());

    return;
  }

  /*
    Wichtig:
    Nach Page Refresh ist state.calendarEvents leer, solange der Kalender
    noch nicht geöffnet wurde. Die virtuellen Event-Attachments brauchen
    aber die Event-Daten aus VaultDoc.
  */
  if (!calendarHydrated || state.calendarEvents.size === 0) {
    hydrateCalendarStateFromVault({
      silent: true,
    });
  }

  // Migration cleanup from the earlier managed-Markdown-block approach.
  // Erst NACH Hydration ausführen, damit die virtuelle Karte direkt wieder
  // gerendert werden kann.
  removeLegacyManagedEventBlocksFromNote(noteId);

  renderEditorEventAttachment(noteId);
  renderPreviewEventAttachment(noteId);
  renderCalendarSharedNoteBanner(noteId);
}

/**
 * Persistent banner on any note whose calendar side is visible to other
 * people — because it is linked to a shared event (owner side), was
 * materialized from someone's calendar share (recipient side), or sits
 * in a shared folder that carries its events along.
 * Accidental oversharing dies in daylight.
 */
function renderCalendarSharedNoteBanner(noteId) {
  const hosts = [$('paneEdit'), $('panePreview')].filter(Boolean);

  for (const host of hosts) {
    host.querySelectorAll(':scope > .yanta-calendar-shared-note-banner')
      .forEach((n) => n.remove());
  }

  const note = state.notes.get(noteId);
  if (!note) return;

  let info = null;

  if (note.spaceId) {
    const bridge = calendarBridgeForSpace(note.spaceId);

    if (bridge) {
      const cat = state.calendarCategories.get(bridge.categoryId);
      info = {
        name: cat ? calendarCategoryLabel(cat) : i18n('calendarShare.untitled'),
        mounted: true,
        via: 'calendar',
      };
    }
  }

  if (!info) {
    for (const ev of state.calendarEvents.values()) {
      const linked = ev.noteId === noteId ||
        (Array.isArray(ev.relatedNoteIds) && ev.relatedNoteIds.includes(noteId));

      if (!linked || !categoryIsSharedAnyRole(ev.categoryId)) continue;

      const shareInfo = calendarCategoryShareInfo(ev.categoryId);
      const excluded = new Set(shareInfo.session?.record?.excludedNoteIds || []);

      if (shareInfo.shared && excluded.has(noteId)) continue;

      info = {
        name: state.calendarCategories.get(ev.categoryId)?.name || i18n('calendarShare.untitled'),
        mounted: !shareInfo.shared,
        via: 'calendar',
      };
      break;
    }
  }

  // Events linked to a note inside a shared folder travel with it.
  if (!info) {
    for (const provider of spaceEventProviders()) {
      if (!provider.events().some((ev) => eventLinksToNote(ev, noteId))) continue;

      info = {
        name: provider.title || i18n('calendar.link.sharedFolder'),
        mounted: !provider.isOwner,
        via: 'folder',
      };
      break;
    }
  }

  if (!info) return;

  const message = info.via === 'folder'
    ? info.mounted
      ? escapeHtml(i18n('calendar.link.bannerFolderMounted', { name: info.name }))
      : escapeHtml(i18n('calendar.link.bannerFolderOwned', { name: info.name }))
    : info.mounted
      ? escapeHtml(i18n('calendar.link.bannerCalendarMounted', { name: info.name }))
      : escapeHtml(i18n('calendar.link.bannerCalendarOwned', { name: info.name }));

  for (const host of hosts) {
    const banner = document.createElement('div');
    banner.className = 'yanta-calendar-shared-note-banner';
    banner.innerHTML = `
      ${lucide('users', 13)}
      <span>${message}</span>
    `;

    host.prepend(banner);
  }
}

export function unlinkEventNote(eventId) {
  const ev = state.calendarEvents.get(String(eventId || ''));
  if (!ev) return null;

  const saved = putCalendarEvent({
    ...ev,
    noteId: null,
  });

  if (state.currentNoteId === ev.noteId) {
    requestAnimationFrame(() => {
      renderCalendarNoteAttachments(state.currentNoteId);
    });
  }

  return saved;
}

async function applyCalendarEventAppearanceSideEffects(patch) {
  if (!patch?._appearanceTouched) return;

  const noteId = patch.noteId || null;

  /*
    Wenn ein Event mit einer Note verlinkt ist, ist die Note die visuelle
    Quelle für Icon/Farbe. Deshalb muss der Picker in diesem Fall die Note
    ändern, nicht nur das Event.
  */
  if (!noteId) return;

  const note = state.notes.get(noteId);
  if (!note) return;

  let changed = false;

  if (patch.icon && note.icon !== patch.icon) {
    note.icon = patch.icon;
    changed = true;
  }

  if (patch.color && note.color !== patch.color) {
    note.color = patch.color;
    changed = true;
  }

  if (!changed) return;

  note.updated = now();

  await store.notes.put(note);

  try {
    renderTree();
  } catch {}

  window.dispatchEvent(new CustomEvent('yanta-note-updated', {
    detail: {
      noteId: note.id,
      reason: 'appearance-change',
      source: 'calendar',
    },
  }));

  window.dispatchEvent(new CustomEvent('yanta-dashboard-refresh', {
    detail: {
      noteId: note.id,
      reason: 'appearance-change',
      source: 'calendar',
    },
  }));
}

function calendarEventForNoteIdExcept(noteId, exceptEventId = null) {
  if (!noteId) return null;

  if (!calendarHydrated || state.calendarEvents.size === 0) {
    hydrateCalendarStateFromVault({
      silent: true,
    });
  }

  return [...state.calendarEvents.values()]
    .find((ev) => ev.noteId === noteId && ev.id !== exceptEventId) || null;
}

export async function linkCalendarEventToNote(eventId, noteId, {
  ask = true,
} = {}) {
  const event = state.calendarEvents.get(String(eventId || ''));
  const note = state.notes.get(String(noteId || ''));

  if (!event || !note) {
    toast(i18n('calendar.link.failed'), 'error');
    return false;
  }

  if (event.noteId === note.id) {
    toast(i18n('calendar.link.already'), 'success');
    renderCalendarNoteAttachments(note.id);
    return true;
  }

  /*
    Linking a note to an event in a shared calendar shares the note's
    content with everyone in that calendar — never let that happen
    silently.
  */
  if (ask && categoryIsSharedAnyRole(event.categoryId) && !note.spaceId) {
    const cat = state.calendarCategories.get(event.categoryId);

    const ok = await yantaConfirm({
      title: i18n('calendar.link.shareTitle'),
      message: [
        i18n('calendar.link.shareLives', { title: event.title || i18n('calendarWidget.untitledEvent'), name: cat ? calendarCategoryLabel(cat) : i18n('calendarShare.untitled') }),
        '',
        i18n('calendar.link.shareReadable', { note: note.title || i18n('note.untitled') }),
      ].join('\n'),
      confirmLabel: i18n('calendar.link.shareConfirm'),
      cancelLabel: i18n('common.cancel'),
      icon: 'users',
    });

    if (!ok) return false;
  }

  const noteExistingEvent = calendarEventForNoteIdExcept(note.id, event.id);
  const oldNote = event.noteId ? state.notes.get(event.noteId) : null;

  if (ask && (noteExistingEvent || oldNote)) {
    const parts = [];

    if (oldNote) {
      parts.push(i18n('calendar.link.eventLinkedTo', { note: oldNote.title || i18n('note.untitled') }));
    }

    if (noteExistingEvent) {
      parts.push(i18n('calendar.link.noteLinkedTo', { title: noteExistingEvent.title || i18n('calendarWidget.untitledEvent') }));
    }

    parts.push(i18n('calendar.link.question', { title: event.title || i18n('calendarWidget.untitledEvent'), note: note.title || i18n('note.untitled') }));

    const choice = await calendarChoiceDialog({
      title: i18n('calendar.link.linkTitle'),
      message: parts.join('\n\n'),
      choices: [
        {
          id: 'replace',
          label: noteExistingEvent ? i18n('calendar.link.replace') : i18n('calendar.link.move'),
          primary: true,
          icon: 'link',
        },
        {
          id: 'cancel',
          label: i18n('common.cancel'),
        },
      ],
    });

    if (choice !== 'replace') {
      return false;
    }
  }

  if (noteExistingEvent) {
    putCalendarEvent({
      ...noteExistingEvent,
      noteId: null,
    });
  }

  putCalendarEvent({
    ...event,
    noteId: note.id,
    color: event.color || note.color || undefined,
    icon: event.icon || note.icon || 'calendar-days',
  });

  renderCalendarNoteAttachments(note.id);

  if (oldNote?.id && oldNote.id !== note.id) {
    renderCalendarNoteAttachments(oldNote.id);
  }

  toast(i18n('calendar.link.linked'), 'success');

  return true;
}

async function deleteLinkedNoteById(noteId) {
  const note = state.notes.get(noteId);
  if (!note) return false;

  await moveNoteToTrash(noteId, {
    source: 'calendar',
    toastMessage: i18n('calendar.link.noteTrashed'),
  });

  return true;
}

async function createLinkedNoteForEvent(ev) {
  const noteId = uid();
  const cat = categoryForEvent(ev);
  const noteColor =
    ev.color ||
    defaultEventColorForCategory(cat) ||
    cssVar('--accent', '#6ea8fe');
    
  const note = {
    id: noteId,
    title: ev.title || i18n('calendar.link.noteDefaultTitle'),
    type: 'markdown',
    folderId: null,
    tags: ['calendar'],
    icon: ev.icon || 'calendar-days',
    color: noteColor,
    pinned: false,
    created: now(),
    updated: now(),
  };

  state.notes.set(noteId, note);
  await store.notes.put(note);

  const entry = getNoteDoc(noteId);
  await entry.ready;

  // Important:
  // Event attachment is virtual. No event block is written to Markdown.
  // The note body stays user-owned.
  const ytext = entry.doc.getText('markdown');
  if (ytext.length === 0) {
    ytext.insert(0, '');
  }

  state.searchIndex.set(
    noteId,
    [
      note.title || '',
      (note.tags || []).join(' '),
    ].join(' ').toLowerCase()
  );

  rebuildWikilinkIndex();
  renderTree();

  window.dispatchEvent(new CustomEvent('yanta-note-updated', {
    detail: {
      noteId,
      reason: 'calendar-note-created',
      source: 'calendar',
    },
  }));

  return noteId;
}

// ============================================================
// Calendar note picker
// ============================================================

function noteFolderPathForPicker(folderId) {
  if (!folderId) return '';

  const parts = [];
  const seen = new Set();
  let f = state.folders.get(folderId);

  while (f && !seen.has(f.id)) {
    seen.add(f.id);
    parts.unshift(f.name || i18n('items.folderFallback'));
    f = f.parentId ? state.folders.get(f.parentId) : null;
  }

  return parts.join(' / ');
}

function notesForPicker(query = '') {
  const q = String(query || '').trim().toLowerCase();

  return [...state.notes.values()]
    .filter((note) => {
      if (!q) return true;

      const hay = [
        note.title || '',
        note.id,
        noteFolderPathForPicker(note.folderId),
        (note.tags || []).join(' '),
      ].join(' ').toLowerCase();

      return hay.includes(q);
    })
    .sort((a, b) => {
      const at = (a.title || '').toLowerCase();
      const bt = (b.title || '').toLowerCase();

      const aStarts = q && at.startsWith(q) ? 1 : 0;
      const bStarts = q && bt.startsWith(q) ? 1 : 0;

      return bStarts - aStarts || (b.updated || 0) - (a.updated || 0);
    });
}

function ensureCalendarNotePickerModal() {
  if (calendarNotePickerModal) return calendarNotePickerModal;

  calendarNotePickerModal = document.createElement('div');
  calendarNotePickerModal.className = 'modal yanta-calendar-note-picker-modal';
  calendarNotePickerModal.hidden = true;
  document.body.append(calendarNotePickerModal);

  return calendarNotePickerModal;
}

function openCalendarNotePicker({
  title = i18n('calendar.notePicker.title'),
} = {}) {
  return new Promise((resolve) => {
    const modal = ensureCalendarNotePickerModal();

    let query = '';
    let activeIndex = 0;

    const close = (value) => {
      modal.hidden = true;
      resolve(value || null);
    };

    const render = () => {
      const notes = notesForPicker(query);
      activeIndex = Math.max(0, Math.min(activeIndex, Math.max(0, notes.length - 1)));

      modal.innerHTML = `
        <div class="modal-card yanta-calendar-note-picker-card">
          <header class="modal-head">
            <h3>${escapeHtml(title)}</h3>
            <button class="icon-btn" data-picker-cancel aria-label="${escapeAttr(i18n('common.close'))}">&times;</button>
          </header>

          <div class="modal-body yanta-calendar-note-picker-body">
            <div class="yanta-calendar-note-picker-search-row">
              ${lucide('search', 15)}
              <input
                class="text-input"
                data-picker-search
                value="${escapeAttr(query)}"
                placeholder="${escapeAttr(i18n('calendar.notePicker.search'))}"
                autocomplete="off"
                spellcheck="false" />
            </div>

            <div class="yanta-calendar-note-picker-list">
              ${
                notes.length
                  ? notes.map((note, index) => {
                      const folder = noteFolderPathForPicker(note.folderId);
                      const icon = note.icon || (note.type === 'list' ? 'list' : 'file-text');
                      const color = safeNotePickerColor(note.color);

                      return `
                        <button
                          class="yanta-calendar-note-picker-item ${index === activeIndex ? 'active' : ''}"
                          data-note-id="${escapeAttr(note.id)}"
                          data-index="${index}"
                          type="button"
                          style="${color ? `--note-color:${escapeAttr(color)}` : ''}">
                          <span class="yanta-calendar-note-picker-icon">${lucide(icon, 15)}</span>
                          <span class="yanta-calendar-note-picker-text">
                            <strong>${escapeHtml(note.title || i18n('note.untitled'))}</strong>
                            <small>${escapeHtml(folder || i18n('graphPreview.noFolder'))}</small>
                          </span>
                        </button>
                      `;
                    }).join('')
                  : `<div class="tree-empty">${escapeHtml(i18n('note.link.noNotes'))}</div>`
              }
            </div>

            <div class="compress-actions">
              <button class="btn" data-picker-cancel>${escapeHtml(i18n('common.cancel'))}</button>
              <button class="btn primary" data-picker-choose ${notes.length ? '' : 'disabled'}>
                ${lucide('link', 14)}
                ${escapeHtml(i18n('calendar.notePicker.choose'))}
              </button>
            </div>
          </div>
        </div>
      `;

      const input = modal.querySelector('[data-picker-search]');

      input?.addEventListener('input', () => {
        query = input.value || '';
        activeIndex = 0;
        render();
      });

      input?.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          close(null);
          return;
        }

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          activeIndex = Math.min(notes.length - 1, activeIndex + 1);
          render();
          return;
        }

        if (e.key === 'ArrowUp') {
          e.preventDefault();
          activeIndex = Math.max(0, activeIndex - 1);
          render();
          return;
        }

        if (e.key === 'Enter') {
          e.preventDefault();
          close(notes[activeIndex] || null);
        }
      });

      modal.querySelectorAll('[data-picker-cancel]').forEach((btn) => {
        btn.addEventListener('click', () => close(null));
      });

      modal.querySelectorAll('[data-note-id]').forEach((btn) => {
        btn.addEventListener('mouseenter', () => {
          activeIndex = Number(btn.dataset.index || 0);
          modal.querySelectorAll('[data-note-id]').forEach((x) => {
            x.classList.toggle('active', x === btn);
          });
        });

        btn.addEventListener('click', () => {
          const note = state.notes.get(btn.dataset.noteId);
          close(note || null);
        });
      });

      modal.querySelector('[data-picker-choose]')?.addEventListener('click', () => {
        close(notes[activeIndex] || null);
      });

      requestAnimationFrame(() => {
        input?.focus();
        input?.setSelectionRange(query.length, query.length);
      });
    };

    modal.addEventListener('click', function onBackdrop(e) {
      if (e.target !== modal) return;
      modal.removeEventListener('click', onBackdrop);
      close(null);
    }, { once: true });

    modal.hidden = false;
    render();
  });
}

function safeNotePickerColor(color) {
  const s = String(color || '').trim();

  if (!s) return '';

  if (/^#[0-9a-f]{3,8}$/i.test(s)) return s;

  return '';
}

// ============================================================
// Event modal
// ============================================================

// ============================================================
// Event export menu — .ics download plus "add to" deep links for
// third-party calendars, each openable directly or copyable.
// ============================================================

let eventExportMenu = null;

function closeEventExportMenu() {
  if (!eventExportMenu) return;

  eventExportMenu.remove();
  eventExportMenu = null;

  document.removeEventListener('click', onEventExportMenuOutsideClick, true);
  window.removeEventListener('keydown', onEventExportMenuKeydown, true);
}

function onEventExportMenuOutsideClick(e) {
  if (eventExportMenu?.contains(e.target)) return;
  closeEventExportMenu();
}

function onEventExportMenuKeydown(e) {
  if (e.key !== 'Escape') return;

  // Only dismiss the menu — the event editor stays open.
  e.preventDefault();
  e.stopPropagation();
  closeEventExportMenu();
}

function exportProviderRowHtml({ id, icon, label }) {
  return `
    <div class="yanta-calendar-export-row">
      <button type="button" class="has-icon" data-export-open="${escapeAttr(id)}" title="${escapeAttr(i18n('calendar.export.openIn', { provider: label }))}">
        <span class="ctx-menu-icon">${lucide(icon, 14)}</span>
        <span class="ctx-menu-label">${escapeHtml(label)}</span>
      </button>
      <button type="button" class="icon-btn yanta-calendar-export-copy" data-export-copy="${escapeAttr(id)}" title="${escapeAttr(i18n('calendar.export.copyLink', { provider: label }))}">
        ${lucide('copy', 13)}
      </button>
    </div>
  `;
}

function openEventExportMenu(anchor, ev) {
  closeEventExportMenu();
  if (!anchor || !ev?.start) return;

  const links = {
    google: googleCalendarEventUrl(ev),
    outlook: outlookCalendarEventUrl(ev),
    office365: outlookCalendarEventUrl(ev, { office: true }),
  };

  const menu = document.createElement('div');
  menu.className = 'ctx-menu yanta-calendar-export-menu';

  menu.innerHTML = `
    <button type="button" class="has-icon" data-export-ics title="${escapeAttr(i18n('calendar.export.icsHint'))}">
      <span class="ctx-menu-icon">${lucide('download', 14)}</span>
      <span class="ctx-menu-label">${escapeHtml(i18n('calendar.export.ics'))}</span>
    </button>
    <hr />
    ${exportProviderRowHtml({ id: 'google', icon: 'calendar-plus', label: 'Google Calendar' })}
    ${exportProviderRowHtml({ id: 'outlook', icon: 'calendar-plus', label: 'Outlook.com' })}
    ${exportProviderRowHtml({ id: 'office365', icon: 'calendar-plus', label: 'Office 365' })}
  `;

  menu.querySelector('[data-export-ics]')?.addEventListener('click', () => {
    closeEventExportMenu();

    exportEventsAsIcs([ev], {
      filename: `${safeFilename(ev.title || 'event')}.ics`,
      calendarName: 'YANTA',
    });

    toast(i18n('calendar.export.done'), 'success');
  });

  menu.querySelectorAll('[data-export-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = links[btn.dataset.exportOpen] || '';
      closeEventExportMenu();

      if (!url) return;
      window.open(url, '_blank', 'noopener');
    });
  });

  menu.querySelectorAll('[data-export-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = links[btn.dataset.exportCopy] || '';
      closeEventExportMenu();

      if (!url) return;

      try {
        await navigator.clipboard.writeText(url);
        toast(i18n('calendar.export.linkCopied'), 'success');
      } catch (err) {
        console.warn('[YANTA Calendar] Could not copy export link', err);
        toast(i18n('calendar.export.copyFailed'), 'error');
      }
    });
  });

  document.body.append(menu);
  eventExportMenu = menu;
  window.addEventListener('keydown', onEventExportMenuKeydown, true);

  // Anchored under the button; flips above when the footer sits too low.
  const r = anchor.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  const margin = 8;

  let left = Math.min(r.left, window.innerWidth - m.width - margin);
  let top = r.bottom + 6;

  if (top + m.height > window.innerHeight - margin) {
    top = r.top - m.height - 6;
  }

  menu.style.left = `${Math.max(margin, Math.round(left))}px`;
  menu.style.top = `${Math.max(margin, Math.round(top))}px`;

  setTimeout(() => {
    if (eventExportMenu === menu) document.addEventListener('click', onEventExportMenuOutsideClick, true);
  }, 0);
}

function ensureEventModal() {
  registerCalendarEventOverlayRoute();

  if (eventModal) return eventModal;

  eventModal = document.createElement('div');
  eventModal.className = 'modal yanta-calendar-event-modal';
  eventModal.hidden = true;

  document.body.append(eventModal);

  eventModal.addEventListener('click', (e) => {
    if (e.target === eventModal) closeEventModal();
    if (e.target.closest('[data-cal-close]')) closeEventModal();
  });

  return eventModal;
}

function closeEventModal({
  fromHistory = false,
} = {}) {
  closeEventExportMenu();

  if (!eventModal) return;

  closeCalendarOverlayBackedModal(
    CALENDAR_OVERLAY_IDS.EVENT_EDITOR,
    () => {
      eventModal.hidden = true;
    },
    {
      fromHistory,
    }
  );
}

export function openNewCalendarEvent(input = {}) {
  if (!calendarHydrated) {
    hydrateCalendarStateFromVault();
  }

  ensureDefaultCalendarCategory();

  const allDay = input.allDay === true;

  let start = input.start
    ? new Date(input.start)
    : allDay
      ? new Date()
      : nextHalfHourDate();

  if (Number.isNaN(start.getTime())) {
    start = allDay ? new Date() : nextHalfHourDate();
  }

  start.setSeconds(0, 0);

  const end = input.end
    ? new Date(input.end)
    : allDay
      ? null
      : new Date(start.getTime() + 30 * 60 * 1000);

  const eventDraft = {
    ...input,
    title: input.title && input.title !== 'Untitled event'
      ? input.title
      : '',
    start: start.toISOString(),
    end: end && !Number.isNaN(end.getTime()) ? end.toISOString() : null,
    allDay,
  };

  openEventEditor({
    ...eventDraft,
    reminders: Array.isArray(input.reminders)
      ? input.reminders
      : defaultCalendarRemindersForEvent(eventDraft),
  });
}

/*
  Two calendars with one name — your own "Couple Calendar" and the one
  someone shares with you — must not look alike where an entry is filed:
  that is how entries ended up in the private one. Shared calendars say
  whose they are; your own says it is yours.
*/
let sharedOwnerNames = new Map();
export function setSharedCalendarOwnerName(categoryId, name) {
  if (categoryId && name) sharedOwnerNames.set(categoryId, name);
}

function calendarDisplayName(cat, all = [...state.calendarCategories.values()]) {
  const rawName = cat?.name || 'Calendar';
  const name = calendarCategoryLabel(cat);
  const twin = all.some((other) => other.id !== cat.id && normName(other.name) === normName(rawName));
  if (!twin || name !== rawName && cat.spaceId) return name;
  if (cat.spaceId && !calendarBridgeForCategory(cat.id)?.isOwner) {
    const owner = sharedOwnerNames.get(cat.id);
    return owner ? i18n('calendarShare.sharedBy', { name, owner }) : i18n('calendarShare.sharedWithYou', { name });
  }
  return i18n('calendarShare.yours', { name });
}

function categoryOptionsHtml(selectedId) {
  ensureDefaultCalendarCategory();
  const all = [...state.calendarCategories.values()];

  return all
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .map((cat) => `
      <option value="${escapeAttr(cat.id)}" ${cat.id === selectedId ? 'selected' : ''}>
        ${escapeHtml(calendarDisplayName(cat, all))}
      </option>
    `)
    .join('');
}

/*
  Entries nobody here may change — holidays, subscriptions, calendars
  shared for viewing only — open a look at them, not an editor that
  lets you type and then refuses to save. `ev` is in the generated
  (FullCalendar) shape: all-day end exclusive.
*/
function openReadOnlyPeek(ev, anchor = null) {
  import('./calendar-peek.js').then(({ openCalendarPeek }) => openCalendarPeek(ev, anchor, {
    calendarName: calendarCategoryLabel(state.calendarCategories.get(ev.categoryId)),
    // A copy in an own calendar: to change it, or to be reminded.
    // An accepted invitation already is in the calendar.
    onCopy: ev.mailOnly ? null : (e) => openNewCalendarEvent({
      title: e.title,
      start: e.allDay ? fromLocalInput(String(e.start).slice(0, 10), true) : e.start,
      end: e.allDay
        ? (e.end ? fcExclusiveAllDayEndToStoredInclusive(new Date(`${String(e.end).slice(0, 10)}T00:00:00`)) : null)
        : e.end,
      allDay: !!e.allDay,
      location: e.location || '',
      description: e.description || '',
      categoryId: DEFAULT_CATEGORY_ID,
    }),
  })).catch((err) => console.warn('[Calendar] peek failed', err));
}

/** A stored entry in a calendar this person may only view. */
function storedEventIsReadOnlyForMe(ev) {
  if (ev?.mailOnly) return true;
  if (!ev?.categoryId) return false;
  if (mountedSpaceEventProviderForCategory(ev.categoryId)) return true;
  const cat = state.calendarCategories.get(ev.categoryId);
  return !!cat?.readonly;
}

/** The stored (inclusive-end) entry in the shape the peek reads. */
function peekShapeForStoredEvent(ev) {
  if (!ev.allDay) return { ...ev };
  const startKey = localDateKeyFromDate(dateLikeToLocalDate(ev.start) || new Date(ev.start));
  const endDate = ev.end ? dateLikeToLocalDate(ev.end) : null;
  let endKey = null;
  if (endDate) {
    endDate.setDate(endDate.getDate() + 1);
    endKey = localDateKeyFromDate(endDate);
  }
  return { ...ev, start: startKey, end: endKey };
}

// ---------------- one event in several calendars ------------------

/** Calendars an entry can be added to as a copy. */
function groupTargetCategories() {
  ensureDefaultCalendarCategory();
  const all = [...state.calendarCategories.values()];

  return all
    .filter((cat) => !cat.cycle && categoryWritableHere(cat.id))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .map((cat) => ({ id: cat.id, label: calendarDisplayName(cat, all), cat }));
}

/*
  The calendar picker stays as it is; a small "+" next to it adds more
  calendars, shown as chips under it. On save the event is written once
  per calendar and the copies are tied together (calendar-groups.js).
*/
function setupCalendarGroupEditor(modal, { eventId = null } = {}) {
  const addWrap = modal.querySelector('[data-also-add-wrap]');
  const addSelect = modal.querySelector('[data-also-add]');
  const row = modal.querySelector('[data-also-row]');
  const primarySelect = modal.querySelector('[data-field="categoryId"]');
  if (!addWrap || !addSelect || !row || !primarySelect) return null;

  const group = eventId ? groupForEvent(eventId) : null;
  const self = eventId ? state.calendarEvents.get(eventId) : null;
  const members = new Map(); // categoryId -> id of the copy there
  const diverged = [];

  for (const id of group?.ids || []) {
    if (id === eventId) continue;
    const copy = state.calendarEvents.get(id);
    if (!copy || members.has(copy.categoryId)) continue;

    members.set(copy.categoryId, id);
    if (self && !sameOccasion(self, copy)) diverged.push(copy);
  }

  const wanted = new Set(members.keys());

  const render = () => {
    const primary = primarySelect.value || DEFAULT_CATEGORY_ID;
    // Moved into a calendar that already has a copy: that one is it now.
    wanted.delete(primary);

    const targets = groupTargetCategories();
    const candidates = targets.filter((t) => t.id !== primary && !wanted.has(t.id));

    addSelect.innerHTML = `
      <option value="">${escapeHtml(i18n('calendar.group.addPlaceholder'))}</option>
      ${candidates.map((t) => `<option value="${escapeAttr(t.id)}">${escapeHtml(t.label)}</option>`).join('')}
    `;
    addSelect.value = '';
    addWrap.hidden = candidates.length === 0;

    const chips = [...wanted].map((catId) => {
      const cat = state.calendarCategories.get(catId);
      const name = cat ? calendarCategoryLabel(cat) : '';
      const color = resolveCssColor(cat?.color || '', cssVar('--accent', '#6ea8fe'));
      const removable = categoryWritableHere(catId);

      return `
        <span class="yanta-calendar-also-chip" data-also-chip="${escapeAttr(catId)}">
          <span class="yanta-calendar-also-chip-dot" style="background:${escapeAttr(color)}"></span>
          <span class="yanta-calendar-also-chip-name">${escapeHtml(name)}</span>
          ${categoryIsSharedAnyRole(catId) ? `<span class="yanta-calendar-also-chip-shared" title="${escapeAttr(i18n('calendar.group.sharedChip'))}">${lucide('users', 11)}</span>` : ''}
          ${removable ? `<button type="button" class="yanta-calendar-also-chip-remove" data-also-remove="${escapeAttr(catId)}" aria-label="${escapeAttr(i18n('calendar.group.remove', { name }))}">${lucide('x', 11)}</button>` : ''}
        </span>
      `;
    });

    const notes = diverged
      .filter((copy) => wanted.has(copy.categoryId))
      .map((copy) => {
        const cat = state.calendarCategories.get(copy.categoryId);
        const editor = eventEditorIfOther(copy);
        return `<span class="yanta-calendar-also-note">${lucide('split', 12)} ${escapeHtml(i18n('calendar.group.diverged', {
          name: editor?.name || i18n('calendar.group.someone'),
          calendar: cat ? calendarCategoryLabel(cat) : '',
        }))}</span>`;
      });

    row.innerHTML = chips.join('') + notes.join('');
    row.hidden = !chips.length;
  };

  addSelect.addEventListener('change', () => {
    if (addSelect.value) wanted.add(addSelect.value);
    render();
  });

  primarySelect.addEventListener('change', render);

  row.addEventListener('click', (e) => {
    const remove = e.target.closest('[data-also-remove]');
    if (!remove) return;
    wanted.delete(remove.dataset.alsoRemove);
    render();
  });

  render();

  return {
    /** What saving means for the copies. */
    plan(primaryCategoryId) {
      return {
        groupId: group?.id || null,
        remove: [...members].filter(([catId]) => !wanted.has(catId) || catId === primaryCategoryId).map(([, id]) => id),
        add: [...wanted].filter((catId) => !members.has(catId) && catId !== primaryCategoryId),
      };
    },
    otherCopies() {
      return [...members.values()].filter((id) => state.calendarEvents.has(id));
    },
  };
}

/** After the event itself is saved: new copies, and the group's members. */
function saveCalendarGroup(saved, { groupId = null, add = [] } = {}) {
  const added = [];

  for (const categoryId of add) {
    const copy = putCalendarEvent(groupCopyOf(saved, categoryId), { propagate: false });
    if (copy?.id) added.push(copy.id);
  }

  const current = groupForEvent(saved.id) || (groupId ? { id: groupId, ids: [] } : null);
  const ids = current ? [...current.ids] : [];
  if (!ids.includes(saved.id)) ids.unshift(saved.id);
  ids.push(...added);

  if (!added.length && current && ids.length === current.ids.length) return;
  if (ids.length > 1 || current) setGroupMembers(current?.id || null, ids);
}

// ---------------- "Kinder bei mir": the perspective hint ----------

const PERSPECTIVE_IGNORED_KEY = 'yanta.calendar.perspectiveHint.ignored';
// Ignored twice (dismissed, or saved without taking it): never again.
const PERSPECTIVE_IGNORE_LIMIT = 2;
const PERSPECTIVE_PAUSE_MS = 900;

let ownUserName = '';
store.settings.get('user.displayName', '').then((name) => { ownUserName = String(name || '').trim(); }).catch(() => {});

function perspectiveIgnoredCount() {
  try {
    return Number(localStorage.getItem(PERSPECTIVE_IGNORED_KEY) || 0);
  } catch {
    return 0;
  }
}

function notePerspectiveIgnored() {
  try {
    localStorage.setItem(PERSPECTIVE_IGNORED_KEY, String(perspectiveIgnoredCount() + 1));
  } catch {}
}

/** How the others in this shared calendar know me, or ''. */
function ownNameInSharedCalendar(categoryId) {
  const cat = state.calendarCategories.get(categoryId);
  const spaceId = cat?.spaceId || calendarBridgeForCategory(categoryId)?.spaceId || memberShareForCategory(categoryId)?.spaceId;
  if (!spaceId && !calendarCategoryShareInfo(categoryId).shared) return '';

  if (ownUserName) return ownUserName;

  const me = spaceId ? spacePerson(spaceId, peekOwnIdentity()) : null;
  const name = String(me?.name || '').trim();
  // An address is not a name anyone would write into a sentence.
  return name && !name.includes('@') ? name : '';
}

/*
  One grey line under the title, after a pause in typing, only in a
  shared calendar and only for a title that says "mir"/"ich"/"my".
*/
function setupPerspectiveHint(modal, { categoryOf, othersText = false }) {
  const hint = modal.querySelector('[data-perspective-hint]');
  const titleInput = modal.querySelector('[data-field="title"]');
  if (!hint || !titleInput) return null;

  let timer = null;
  let dismissed = othersText || perspectiveIgnoredCount() >= PERSPECTIVE_IGNORE_LIMIT;
  let suggestion = null;

  const hide = () => {
    hint.hidden = true;
    hint.replaceChildren();
    suggestion = null;
  };

  const evaluate = () => {
    if (dismissed) return hide();

    const name = ownNameInSharedCalendar(categoryOf());
    const next = name ? perspectiveSuggestion(titleInput.value, name) : null;
    if (!next) return hide();
    if (next === suggestion && !hint.hidden) return;

    suggestion = next;
    hint.innerHTML = `
      <span class="yanta-calendar-perspective-text">${escapeHtml(i18n('calendar.perspective.hint', { suggestion: next }))}</span>
      <button type="button" class="yanta-calendar-perspective-take" data-perspective-take>${escapeHtml(i18n('calendar.perspective.take'))}</button>
      <button type="button" class="yanta-calendar-perspective-close" data-perspective-close aria-label="${escapeAttr(i18n('common.close'))}">${lucide('x', 12)}</button>
    `;
    hint.hidden = false;
  };

  titleInput.addEventListener('input', () => {
    clearTimeout(timer);
    // Not while typing: the line would jump under the cursor.
    if (!hint.hidden && suggestion && !speaksInFirstPerson(titleInput.value)) hide();
    timer = setTimeout(evaluate, PERSPECTIVE_PAUSE_MS);
  });

  modal.querySelector('[data-field="categoryId"]')?.addEventListener('change', () => {
    if (!hint.hidden || titleInput.value) evaluate();
  });

  hint.addEventListener('click', (e) => {
    if (e.target.closest('[data-perspective-take]') && suggestion) {
      titleInput.value = suggestion;
      titleInput.dispatchEvent(new Event('change', { bubbles: true }));
      dismissed = true;
      hide();
      titleInput.focus();
    } else if (e.target.closest('[data-perspective-close]')) {
      dismissed = true;
      notePerspectiveIgnored();
      hide();
    }
  });

  return {
    saved() {
      clearTimeout(timer);
      if (!hint.hidden && suggestion) notePerspectiveIgnored();
    },
  };
}

/*
  A tap on a phone names an occurrence by its id alone. Without its own
  dates every date of a series would open as the first one.
*/
function withOccurrenceFields(input) {
  const { isOccurrence, masterId, occurrenceKey } = parseOccurrenceId(input.id || '');
  const master = isOccurrence && !input.start && state.calendarEvents.get(masterId);
  if (!master) return input;
  const day = Date.parse(occurrenceKey);
  const found = Number.isFinite(day) &&
    expandRecurringEvent(master, new Date(day - 86400000), new Date(day + 2 * 86400000)).find((o) => o.occurrenceKey === occurrenceKey);
  return { ...(found || {}), recurrenceMasterId: masterId, occurrenceKey, recurrenceOccurrence: true, ...input };
}

function openEventEditor(request = {}) {
  const input = withOccurrenceFields(request);
  registerCalendarEventOverlayRoute();

  // View-only entries never reach the editor, whichever way they come in
  // (tap, notification, the sharing panel's list of changes).
  if (!input.markdownRef && input.id) {
    const parsed = parseOccurrenceId(input.id);
    const stored = state.calendarEvents.get(input.id) ||
      (parsed.isOccurrence ? state.calendarEvents.get(input.recurrenceMasterId || parsed.masterId) : null);
    if (stored && storedEventIsReadOnlyForMe(stored)) {
      // Stepping back onto an old event route: nothing to reopen (a look
      // keeps its own history entry, so this would loop).
      if (input._fromHistory === true) return;
      const shown = { ...stored, ...(parsed.isOccurrence || input.recurrenceOccurrence ? input : {}), categoryId: stored.categoryId };
      const anchor = document.querySelector(`[data-yanta-event-id="${CSS.escape(input.id)}"]`);
      openReadOnlyPeek(peekShapeForStoredEvent(shown), anchor);
      return;
    }
  }

  const fromHistory = input._fromHistory === true;
  const shouldPushOverlay = input._pushOverlay !== false;

  const markdownRef = input.markdownRef || null;
  const isMarkdownEvent = !!markdownRef;

  const parsedOccurrence = parseOccurrenceId(input.id || '');
  const recurrenceMasterId =
    input.recurrenceMasterId ||
    (parsedOccurrence.isOccurrence ? parsedOccurrence.masterId : '');

  const occurrenceKey =
    input.occurrenceKey ||
    parsedOccurrence.occurrenceKey ||
    '';

  const recurrenceMaster =
    recurrenceMasterId
      ? state.calendarEvents.get(recurrenceMasterId)
      : null;

  const isRecurringOccurrence =
    !!recurrenceMaster &&
    !!occurrenceKey;

  const existing = !isMarkdownEvent && input.id
    ? (
        state.calendarEvents.get(input.id) ||
        recurrenceMaster ||
        null
      )
    : null;

  const sourceForEditor = isRecurringOccurrence
    ? {
        ...recurrenceMaster,
        ...input,
        id: input.id || occurrenceId(recurrenceMaster.id, occurrenceKey),
        recurrenceMasterId: recurrenceMaster.id,
        occurrenceKey,
        recurrenceOccurrence: true,
        recurrence: input.recurrence || recurrenceMaster.recurrence,
      }
    : existing || input;

  const editingExisting = !!existing || isMarkdownEvent || isRecurringOccurrence;

  const rawTitle =
    sourceForEditor
      ? sourceForEditor.title || ''
      : input.title && input.title !== 'Untitled event'
        ? input.title
        : '';

  const ev = sanitizeCalendarEvent({
    id: sourceForEditor?.id || input.id || 'evt_' + uid(),
    title: rawTitle || 'Untitled event',
    start: sourceForEditor?.start || input.start || new Date().toISOString(),
    end: sourceForEditor?.end || input.end || null,
    allDay: sourceForEditor?.allDay ?? input.allDay ?? false,
    categoryId: sourceForEditor?.categoryId || input.categoryId || DEFAULT_CATEGORY_ID,

    color: sourceForEditor?.color || input.color || undefined,
    icon: sourceForEditor?.icon || input.icon || undefined,

    location: sourceForEditor?.location || input.location || '',
    place: sourceForEditor?.place || input.place || null,
    description: sourceForEditor?.description || input.description || '',
    noteId: sourceForEditor?.noteId || input.noteId || null,
    status: sourceForEditor?.status || input.status || 'confirmed',

    recurrence: sourceForEditor?.recurrence || input.recurrence || null,
    recurrenceExceptions: sourceForEditor?.recurrenceExceptions || [],
    recurrenceOverrides: sourceForEditor?.recurrenceOverrides || {},

    reminders: Array.isArray(sourceForEditor?.reminders)
      ? sourceForEditor.reminders
      : Array.isArray(input.reminders)
        ? input.reminders
        : [],

    /*
      Scheduling data from an imported invitation. Carried explicitly
      because this rebuilds the event field by field: without these the
      editor would not only fail to show the participants, it would drop
      them — and the UID with them — the next time the event was saved.
    */
    externalUid: sourceForEditor?.externalUid || input.externalUid || '',
    organizer: sourceForEditor?.organizer || input.organizer || undefined,
    attendees: sourceForEditor?.attendees || input.attendees || [],
    sequence: sourceForEditor?.sequence ?? input.sequence,
    startTzid: sourceForEditor?.startTzid || input.startTzid || undefined,

    created: sourceForEditor?.created || now(),
    updated: sourceForEditor?.updated || now(),
  });

  if (!ev) return;

  if (isRecurringOccurrence) {
    ev.recurrenceMasterId = recurrenceMaster.id;
    ev.occurrenceKey = occurrenceKey;
    ev.recurrenceOccurrence = true;
  }

  /*
    Events in a calendar mounted from someone else's share carry no
    reminders in their shared record — reminders are personal and live
    in the local overlay.
  */
  const sharedSpaceEvent = !!sourceForEditor?.spaceId;

  if (sharedSpaceEvent) {
    ev.reminders = personalEventReminders(ev.id);
    ev.spaceId = sourceForEditor.spaceId;
  }

  let linkedNote = ev.noteId ? state.notes.get(ev.noteId) : null;

  /*
    Anzeige im Event-Editor:
    - Wenn verlinkte Note existiert: Note-Appearance anzeigen.
    - Sonst Event-Appearance.
    - Sonst Kategorie/Accent-Fallback.
  */
  const initialAppearanceIcon =
    linkedNote?.icon ||
    ev.icon ||
    'calendar-days';

  const initialAppearanceColor =
    cssColorToHex(
      linkedNote?.color ||
      ev.color ||
      defaultEventColorForCategory(categoryForEvent(ev)) ||
      cssVar('--accent', '#6ea8fe')
    ) ||
    cssColorToHex(cssVar('--accent', '#6ea8fe')) ||
    '#6ea8fe';

  const modal = ensureEventModal();

  const renderNoteSection = () => {
    const linkedNoteId = modal.querySelector('[data-field="noteId"]')?.value || '';

    linkedNote = linkedNoteId
      ? state.notes.get(linkedNoteId)
      : null;

    const linkedNoteMeta = linkedNoteId
      ? linkedNoteMetaForId(linkedNoteId)
      : null;

    const host = modal.querySelector('[data-note-section]');
    if (!host) return;

    const canCreateNote = !markdownRef;

    host.innerHTML = `
      <summary>
        ${lucide('file-text', 15)} ${escapeHtml(i18n('calendar.editor.notes'))}
        <small data-note-summary>${linkedNoteMeta ? escapeHtml(linkedNoteMeta.title || i18n('note.untitled')) : ''}</small>
        ${lucide('chevron-down', 15)}
      </summary>
      <div class="cal-note-options">
        ${linkedNoteMeta ? `
          ${editingExisting ? `<button class="btn" data-action="open-note">${lucide('corner-down-right', 14)} ${escapeHtml(i18n('calendar.editor.openNote'))}</button>` : ''}
          <button class="btn" data-action="unlink-note">${lucide('unlink', 14)} ${escapeHtml(i18n('calendar.link.unlink'))}</button>
        ` : `
          ${canCreateNote ? `<label class="switch yanta-calendar-switch">
            <input type="checkbox" data-field="createNote" />
            <span>${escapeHtml(i18n('calendar.editor.createNote'))}</span>
          </label>` : ''}
          <button class="btn" data-action="link-existing-note">${lucide('link', 14)} ${escapeHtml(i18n('calendar.editor.linkExisting'))}</button>
        `}
      </div>
    `;
    host.querySelector('[data-field="createNote"]')?.addEventListener('change', e => {
      host.querySelector('[data-note-summary]').textContent = e.target.checked ? i18n('calendar.editor.createNote') : '';
    });

    host.querySelector('[data-action="link-existing-note"]')?.addEventListener('click', async () => {
      const note = await openCalendarNotePicker({
        title: i18n('calendar.notePicker.title'),
      });

      if (!note) return;

      modal.querySelector('[data-field="noteId"]').value = note.id;

      const createCb = modal.querySelector('[data-field="createNote"]');
      if (createCb) createCb.checked = false;

      /*
        Wenn noch keine Appearance-Änderung im Event-Editor gemacht wurde,
        zeigt der Picker ab jetzt die verlinkte Note als Quelle.
      */
      const touched =
        modal.querySelector('[data-field="appearanceTouched"]')?.value === '1';

      if (!touched) {
        const previewIcon = modal.querySelector('[data-icon-preview]');
        const previewText = modal.querySelector('[data-appearance-preview-text]');
        const pickerButton = modal.querySelector('.yanta-calendar-appearance-picker');

        const noteIcon = note.icon || 'calendar-days';
        const noteColor =
          cssColorToHex(note.color) ||
          cssColorToHex(cssVar('--accent', '#6ea8fe')) ||
          '#6ea8fe';

        if (previewIcon) {
          previewIcon.innerHTML = lucide(noteIcon, 17);
        }

        if (pickerButton) {
          pickerButton.style.setProperty('--appearance-color', noteColor);
        }

        if (previewText) {
          previewText.textContent = i18n('calendar.editor.appearanceLinked');
        }
      }

      renderNoteSection();
    });

    host.querySelector('[data-action="unlink-note"]')?.addEventListener('click', async () => {
      const currentNoteId = modal.querySelector('[data-field="noteId"]').value || '';

      const choice = await calendarChoiceDialog({
        title: i18n('calendar.editor.unlinkNoteTitle'),
        message: currentNoteId && state.notes.has(currentNoteId)
          ? i18n('calendar.editor.unlinkNoteMessage', { note: state.notes.get(currentNoteId).title || i18n('note.untitled') })
          : i18n('calendar.editor.unlinkNoteMessageGeneric'),
        choices: [
          { id: 'unlink', label: i18n('calendar.link.unlink'), primary: true },
          { id: 'cancel', label: i18n('common.cancel') },
        ],
      });

      if (choice !== 'unlink') return;

      modal.querySelector('[data-field="noteId"]').value = '';

      renderNoteSection();
    });

    host.querySelector('[data-action="open-note"]')?.addEventListener('click', async () => {
      const noteId = modal.querySelector('[data-field="noteId"]')?.value || '';

      const note = await ensureLinkedNoteAvailable(noteId);

      if (!note) {
        toast(i18n('calendar.editor.noteUnavailable'), 'error');
        return;
      }

      closeEventModal();

      if (calendarMode === 'surface') {
        leaveCalendarSurface();
      }

      await openNote(note.id);
    });
  };

  /*
    Layout, top to bottom, in the order people fill it in: what (icon +
    title), when (with All day beside it), where, notes, then the
    settings most events never touch (calendar, repeat, notifications).
    Actions stay in a footer that does not scroll away.
  */
  modal.innerHTML = `
    <div class="modal-card yanta-calendar-event-card">
      <header class="modal-head">
        <h3>${escapeHtml(editingExisting ? i18n('calendar.editor.editTitle') : i18n('calendar.editor.newTitle'))}</h3>
        <button class="icon-btn" data-cal-close aria-label="${escapeAttr(i18n('common.close'))}">&times;</button>
      </header>

      <div class="modal-body yanta-calendar-event-body">
        <div class="yanta-calendar-title-row">
          <div class="yanta-calendar-appearance-box">
            <input type="hidden" data-field="color" value="${escapeAttr(ev.color || '')}" />
            <input type="hidden" data-field="icon" value="${escapeAttr(ev.icon || '')}" />
            <input type="hidden" data-field="appearanceTouched" value="0" />

            <button
              type="button"
              class="yanta-calendar-appearance-picker"
              data-action="pick-icon"
              title="${escapeAttr(i18n('calendar.editor.appearance'))}"
              aria-label="${escapeAttr(i18n('calendar.editor.appearance'))}"
              style="--appearance-color:${escapeAttr(initialAppearanceColor)}">
              <span class="yanta-calendar-appearance-picker-icon" data-icon-preview>
                ${lucide(initialAppearanceIcon, 17)}
              </span>

              <span class="yanta-calendar-appearance-picker-text">
                <strong>${escapeHtml(i18n('calendar.editor.appearance'))}</strong>
                <small data-appearance-preview-text>
                  ${escapeHtml(
                    linkedNote
                      ? i18n('calendar.editor.appearanceLinked')
                      : ev.icon || ev.color
                        ? i18n('calendar.editor.appearanceCustom')
                        : i18n('calendar.editor.appearanceDefault')
                  )}
                </small>
              </span>
            </button>
          </div>

          <input class="text-input yanta-calendar-title-input" data-field="title" value="${escapeAttr(rawTitle)}" placeholder="${escapeAttr(i18n('calendar.editor.titlePlaceholder'))}" aria-label="${escapeAttr(i18n('eventText.titleLabel'))}" />
        </div>

        <p class="yanta-calendar-perspective-hint" data-perspective-hint hidden></p>

        <section class="yanta-calendar-when">
          <div class="yanta-calendar-section-head">
            <span>${lucide('clock', 14)} ${escapeHtml(i18n('calendar.editor.when'))}</span>
            <label class="switch yanta-calendar-switch">
              <input type="checkbox" data-field="allDay" ${ev.allDay ? 'checked' : ''} />
              <span>${escapeHtml(i18n('calendarWidget.allDay'))}</span>
            </label>
          </div>

          <div class="yanta-calendar-date-grid">
            <div class="yanta-calendar-date-cell">
              <span class="yanta-calendar-date-label">${escapeHtml(i18n('calendar.editor.start'))}</span>
              <div class="yanta-calendar-date-input-row" data-datetime-field="start"></div>
              <div class="yanta-calendar-date-preview" data-date-preview="start"></div>
            </div>

            <div class="yanta-calendar-date-cell">
              <span class="yanta-calendar-date-label">${escapeHtml(i18n('calendar.editor.end'))}</span>
              <div class="yanta-calendar-date-input-row" data-datetime-field="end"></div>
              <div class="yanta-calendar-date-preview" data-date-preview="end"></div>
            </div>
          </div>
          <div class="yanta-calendar-date-preview" data-conflict hidden></div>
        </section>

        <div class="cal-place-calendar">
          <label class="yanta-calendar-field-with-icon">
            <span class="yanta-calendar-field-label">${lucide('map-pin', 13)} ${escapeHtml(i18n('calendar.editor.location'))}</span>
            <input class="text-input" data-field="location" value="${escapeAttr(ev.location || '')}" placeholder="${escapeAttr(i18n('calendar.editor.locationPlaceholder'))}" autocomplete="off" spellcheck="false" />
          </label>

          <label class="yanta-calendar-field-with-icon">
            <span class="yanta-calendar-field-label">${lucide('calendar', 13)} ${escapeHtml(i18n('calendarWidget.title'))}</span>
            <span class="yanta-calendar-category-row">
              <select class="text-input" data-field="categoryId">
                ${categoryOptionsHtml(ev.categoryId)}
              </select>
              <span class="yanta-calendar-also-add" data-also-add-wrap hidden>
                ${lucide('plus', 15)}
                <select data-also-add aria-label="${escapeAttr(i18n('calendar.group.add'))}" title="${escapeAttr(i18n('calendar.group.add'))}"></select>
              </span>
            </span>
          </label>
        </div>

        <div class="yanta-calendar-also-row" data-also-row hidden></div>

        <div class="yanta-calendar-shared-banner" data-shared-banner hidden></div>

        <div data-participant-editor></div>

        <label class="yanta-calendar-field-with-icon">
          <span class="yanta-calendar-field-label">${lucide('align-left', 13)} ${escapeHtml(i18n('calendar.editor.description'))}</span>
          <textarea class="text-input" data-field="description" rows="2" placeholder="${escapeAttr(i18n('calendar.editor.descriptionPlaceholder'))}">${escapeHtml(ev.description || '')}</textarea>
        </label>

        ${recurrenceEditorHtml(ev)}

        ${remindersEditorHtml(ev, {
          editingExisting,
          shared: sharedSpaceEvent || categoryIsSharedAnyRole(ev.categoryId),
        })}

        <input type="hidden" data-field="noteId" value="${escapeAttr(ev.noteId || '')}" />

        <details class="yanta-calendar-note-link-box cal-editor-details" data-note-section></details>
      </div>

      <footer class="compress-actions yanta-calendar-event-actions">
        ${editingExisting ? `<button class="btn danger" data-action="delete" title="${escapeAttr(i18n('calendar.editor.deleteEvent'))}">${lucide('trash', 14)}<span>${escapeHtml(i18n('common.delete'))}</span></button>` : ''}
        <span class="grow"></span>
        <button class="btn" data-action="export" aria-label="${escapeAttr(i18n('calendar.editor.export'))}" title="${escapeAttr(i18n('calendar.editor.exportHint'))}">
          ${lucide('calendar-arrow-down', 14)}<span>${escapeHtml(i18n('calendar.editor.export'))}</span> ${lucide('chevron-down', 12)}
        </button>
        <button class="btn" data-cal-close>${escapeHtml(i18n('common.cancel'))}</button>
        <button class="btn primary" data-action="save">${lucide('check', 14)} ${escapeHtml(i18n('common.save'))}</button>
      </footer>
    </div>
  `;

  const allDayInput = modal.querySelector('[data-field="allDay"]');

  /*
    Start/End sind segmentierte Felder (Datum + Stunde + Minute).
    Sie halten den kanonischen Textwert in einem versteckten
    [data-field="start"|"end"] Input, damit alles Weitere unverändert
    darauf lesen kann.
  */
  const startField = attachCalendarDateTimeField(
    modal.querySelector('[data-datetime-field="start"]'),
    {
      name: 'start',
      label: i18n('calendar.editor.start'),
      value: calendarEditorInputValue(ev.start, ev.allDay),
      allDay: !!ev.allDay,
      pickerTitle: i18n('calendar.editor.pickStart'),
      onInput: () => updateDatePreviews(),
      onChange: () => {
        syncEndToStart();
        updateDatePreviews();
      },
      onPicker: () => openPickerForField('start'),
    }
  );

  const endField = attachCalendarDateTimeField(
    modal.querySelector('[data-datetime-field="end"]'),
    {
      name: 'end',
      label: i18n('calendar.editor.end'),
      value: calendarEditorInputValue(ev.end, ev.allDay),
      allDay: !!ev.allDay,
      pickerTitle: i18n('calendar.editor.pickEnd'),
      onInput: () => {
        endTouched = !!endField.value.trim();
        updateDatePreviews();
      },
      onChange: () => {
        endTouched = !!endField.value.trim();
        updateDatePreviews();
      },
      onPicker: () => openPickerForField('end'),
    }
  );

  /*
    Location stays a plain text field; the enhancement only adds geocoding
    suggestions on top. Lazy-loaded so opening the editor never waits on it,
    and a failed import simply leaves the field as it already is.
  */
  let placeInput = null;

  import('./places/place-input.js')
    .then(({ attachPlaceInput }) => {
      const field = modal.querySelector('[data-field="location"]');

      if (!field || !modal.isConnected) return;

      placeInput = attachPlaceInput(field, { place: ev.place || null });
    })
    .catch((err) => console.warn('[YANTA Places] Location autocomplete unavailable', err));

  /*
    Shared-calendar awareness: whenever the selected category is a
    shared calendar, say so persistently right under the picker — the
    user must never be surprised about who can see an event.
  */
  const sharedBanner = modal.querySelector('[data-shared-banner]');
  const categorySelect = modal.querySelector('[data-field="categoryId"]');

  const participantEditor = markdownRef ? null : mountParticipants(
    modal.querySelector('[data-participant-editor]'), ev,
    {
      category: categorySelect, creating: !editingExisting, suggested: input.suggestedAttendees,
      save: () => saveButton.click(),
    }
  );

  const updateSharedBanner = () => {
    if (!sharedBanner || !categorySelect) return;

    const catId = categorySelect.value || DEFAULT_CATEGORY_ID;
    const cat = state.calendarCategories.get(catId);
    const bridge = calendarBridgeForCategory(catId);
    const ownShare = calendarCategoryShareInfo(catId);
    const shared = !!bridge || ownShare.shared;

    if (!shared) {
      sharedBanner.hidden = true;
      sharedBanner.innerHTML = '';
      return;
    }

    const mounted = bridge && !bridge.isOwner;

    const calendarName = cat ? calendarCategoryLabel(cat) : i18n('calendarShare.untitled');
    const visibleTo = mounted
      ? i18n('calendar.editor.visibleMounted', { name: calendarName })
      : i18n('calendar.editor.visibleOwned', { name: calendarName });

    // Names, not raw account IDs; and only for others — "you" is noise.
    const author = editingExisting && sourceForEditor ? eventAuthorIfOther(sourceForEditor) : null;
    const lastEditor = editingExisting && sourceForEditor ? eventEditorIfOther(sourceForEditor) : null;
    const attributionLines = [
      author ? i18n('calendar.author.addedBy', { name: author.name }) : '',
      lastEditor && lastEditor.id !== author?.id
        ? i18n('calendar.editor.lastEditedBy', { name: lastEditor.name })
        : '',
    ].filter(Boolean);
    const attribution = attributionLines.length
      ? `<small>${escapeHtml(attributionLines.join(' · '))}</small>`
      : '';

    sharedBanner.hidden = false;
    sharedBanner.innerHTML = `
      <span class="yanta-calendar-shared-banner-main">
        ${lucide('users', 13)}
        ${escapeHtml(visibleTo)}
      </span>
      ${attribution}
    `;
  };

  updateSharedBanner();
  categorySelect?.addEventListener('change', updateSharedBanner);

  // Several calendars at once (not for one date of a series, not for
  // an entry that lives in a note's text).
  const groupEditor = markdownRef || isRecurringOccurrence ? null : setupCalendarGroupEditor(modal, {
    eventId: existing ? ev.id : null,
  });

  const perspectiveHint = markdownRef ? null : setupPerspectiveHint(modal, {
    categoryOf: () => categorySelect?.value || DEFAULT_CATEGORY_ID,
    // Someone else's title is their sentence: no suggestions on it.
    othersText: !!(editingExisting && sourceForEditor && eventAuthorIfOther(sourceForEditor)),
  });

  modal.querySelector('[data-action="pick-icon"]')?.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();

    const iconInput = modal.querySelector('[data-field="icon"]');
    const colorInput = modal.querySelector('[data-field="color"]');
    const touchedInput = modal.querySelector('[data-field="appearanceTouched"]');

    const previewIcon = modal.querySelector('[data-icon-preview]');
    const previewText = modal.querySelector('[data-appearance-preview-text]');
    const pickerButton = modal.querySelector('.yanta-calendar-appearance-picker');

    const linkedNoteId = modal.querySelector('[data-field="noteId"]')?.value || '';
    const linked = linkedNoteId ? state.notes.get(linkedNoteId) : null;

    const currentIcon =
      iconInput?.value ||
      linked?.icon ||
      ev.icon ||
      'calendar-days';

    const currentColor =
      cssColorToHex(
        colorInput?.value ||
        linked?.color ||
        ev.color ||
        defaultEventColorForCategory(categoryForEvent(ev)) ||
        cssVar('--accent', '#6ea8fe')
      ) ||
      cssColorToHex(cssVar('--accent', '#6ea8fe')) ||
      '#6ea8fe';

    await openCalendarAppearancePicker({
      title: linked
        ? i18n('calendar.editor.appearanceForNote')
        : i18n('calendar.editor.appearanceForEvent'),
      initialIcon: currentIcon,
      initialColor: currentColor,
      allowReset: false,
      applyLabel: i18n('common.apply'),
      onApply: ({ icon, color }) => {
        const nextIcon = icon || currentIcon;
        const nextColor =
          cssColorToHex(color) ||
          cssColorToHex(currentColor) ||
          currentColor;

        if (iconInput) iconInput.value = nextIcon;
        if (colorInput) colorInput.value = nextColor;
        if (touchedInput) touchedInput.value = '1';

        if (previewIcon) {
          previewIcon.innerHTML = lucide(nextIcon, 17);
        }

        if (pickerButton) {
          pickerButton.style.setProperty('--appearance-color', nextColor);
        }

        if (previewText) {
          previewText.textContent = linked
            ? i18n('calendar.editor.appearanceWillUpdateNote')
            : i18n('calendar.editor.appearanceWillUpdateEvent');
        }
      },
    });
  });

  // A prefilled end is not a manual edit. Keep the chosen duration
  // until the user explicitly sets a different end.
  let endTouched = false;
  const originalMinutes = ev.end && !ev.allDay
    ? Math.round((Date.parse(ev.end) - Date.parse(ev.start)) / 60000) : 0;

  /*
    Set further down by setupRemindersEditor(). The All-day handler is
    registered before that call and only ever reaches it on a user
    interaction, so a null here just means "nothing to convert yet".
  */
  let remindersEditor = null;

  let conflictTimer;
  const updateDatePreviews = () => {
    const allDay = !!allDayInput?.checked;

    const startIso = parseCalendarEditorInput(startField.value, allDay);
    const endIso = parseCalendarEditorInput(endField.value, allDay);

    const startPreview = modal.querySelector('[data-date-preview="start"]');
    const endPreview = modal.querySelector('[data-date-preview="end"]');

    if (startPreview) {
      startPreview.textContent = startField.value && !startIso
        ? i18n('calendar.editor.invalidDateExpected', { format: calendarEditorDatePlaceholder(allDay) })
        : startIso
          ? formatCalendarDateTime(startIso, {
              allDay,
              editor: true,
              includeWeekday: true,
            })
          : '';
    }

    if (endPreview) {
      endPreview.textContent = endField.value && !endIso
        ? i18n('calendar.editor.invalidDateExpected', { format: calendarEditorDatePlaceholder(allDay) })
        : endIso
          ? formatCalendarDateTime(endIso, {
              allDay,
              editor: true,
              includeWeekday: true,
            })
          : '';
    }

    const rangeValidation = calendarEditorRangeIsValid({
      start: startIso,
      end: endIso,
      allDay,
    });

    const warning = modal.querySelector('[data-conflict]');
    clearTimeout(conflictTimer);
    warning.hidden = true;
    if (!allDay && startIso && endIso && rangeValidation.ok && endPreview) {
      // Debounce the overlap check while the user types date segments.
      conflictTimer = setTimeout(() => {
        if (!warning.isConnected || modal.hidden) return;
        const conflict = findConflict({ start: startIso, end: endIso, ignore: ev.recurrenceMasterId || ev.id });
        if (conflict) {
          warning.hidden = false;
          warning.textContent = i18n('invite.conflict', { title: conflict.title });
        }
      }, 180);
      const minutes = Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60000);
      endPreview.textContent += ' · ' + new Intl.NumberFormat(getLocale(), {
        style: 'unit', unit: 'minute', unitDisplay: 'short',
      }).format(minutes);
    }

    const endHasValue = !!endField.value.trim();
    const startInvalid = !!startField.value && !startIso;
    const endInvalid = endHasValue && (!endIso || !rangeValidation.ok);

    startPreview?.classList.toggle('invalid', startInvalid);
    endPreview?.classList.toggle('invalid', endInvalid);

    if (endPreview && endHasValue && endIso && !rangeValidation.ok) {
      endPreview.textContent = rangeValidation.message || i18n('calendar.editor.invalidRange');
    }
  };

  const autoFillEndFromStart = () => {
    const allDay = !!allDayInput?.checked;
    if (allDay) return;
    if (endTouched) return;

    const startIso = parseCalendarEditorInput(startField.value, false);
    if (!startIso) return;

    const endIso = addMinutesIso(startIso, originalMinutes > 0 ? originalMinutes : 30);
    if (!endIso) return;

    endField.value = calendarEditorInputValue(endIso, false);
    updateDatePreviews();
  };

  /**
   * Moves an end that the new start just invalidated.
   *
   * Picking 15:00 for a meeting that ended at 10:30 used to leave the
   * editor in an error state the user had to clear by hand, on a field
   * they had not touched. Instead the end follows, in the two steps that
   * match what people actually mean:
   *
   *   1. keep the clock time, move it onto the start's day —
   *      "10:30, but of course the new day";
   *   2. if that is still not after the start, 30 minutes after it.
   *
   * All-day events have no clock, so there only step 1 applies: an end
   * date before the start date collapses onto the start.
   *
   * Only ever runs on a start change. Typing an end earlier than the
   * start is a statement about the end, and gets the validation message
   * rather than a value the user did not ask for.
   */
  const repairEndAfterStartChange = () => {
    const allDay = !!allDayInput?.checked;

    const startIso = parseCalendarEditorInput(startField.value, allDay);
    const endIso = parseCalendarEditorInput(endField.value, allDay);

    if (!startIso || !endField.value.trim() || !endIso) return;

    const startDate = dateLikeToLocalDate(startIso);
    const endDate = dateLikeToLocalDate(endIso);

    if (!startDate || !endDate) return;

    if (allDay) {
      if (startOfLocalDay(endDate).getTime() >= startOfLocalDay(startDate).getTime()) return;

      endField.value = calendarEditorInputValue(startIso, true);
      updateDatePreviews();
      return;
    }

    if (endDate.getTime() > startDate.getTime()) return;

    const moved = new Date(startDate);
    moved.setHours(endDate.getHours(), endDate.getMinutes(), 0, 0);

    const nextIso = moved.getTime() > startDate.getTime()
      ? moved.toISOString()
      : addMinutesIso(startIso, 30);

    if (!nextIso) return;

    endField.value = calendarEditorInputValue(nextIso, false);
    updateDatePreviews();
  };

  /** Everything the end field owes the start field after a start change. */
  const syncEndToStart = () => {
    autoFillEndFromStart();
    repairEndAfterStartChange();
  };

  const readPatchFromModal = () => {
    const allDay = !!modal.querySelector('[data-field="allDay"]')?.checked;
    const nextRecurrence = readRecurrenceFromModal(modal);

    const parsedStart = parseCalendarEditorInput(startField.value, allDay);
    const parsedEnd = parseCalendarEditorInput(endField.value, allDay);

    const appearanceTouched =
      modal.querySelector('[data-field="appearanceTouched"]')?.value === '1';

    const nextColor =
      modal.querySelector('[data-field="color"]')?.value?.trim() || '';

    const nextIcon =
      modal.querySelector('[data-field="icon"]')?.value?.trim() || '';

    return {
      ...ev,
      ...participantEditor?.patch(),
      title: modal.querySelector('[data-field="title"]').value.trim() || 'Untitled event',
      categoryId: modal.querySelector('[data-field="categoryId"]').value || DEFAULT_CATEGORY_ID,

      /*
        Nur explizit speichern, wenn der Picker benutzt wurde.
        Sonst überschreiben wir nicht versehentlich Kategorie/Accent-Fallbacks
        oder Linked-Note-Appearance.
      */
      color: appearanceTouched ? (nextColor || undefined) : (ev.color || undefined),
      icon: appearanceTouched ? (nextIcon || undefined) : (ev.icon || undefined),
      _appearanceTouched: appearanceTouched,

      recurrence: nextRecurrence,
      reminders: readRemindersFromModal(modal, { allDay }),
      recurrenceExceptions: nextRecurrence
        ? (ev.recurrenceExceptions || [])
        : [],
      recurrenceOverrides: nextRecurrence
        ? (ev.recurrenceOverrides || {})
        : {},
      allDay,
      start: parsedStart,
      end: normalizeCalendarEventEnd({
        start: parsedStart,
        end: parsedEnd,
        allDay,
      }),
      location: modal.querySelector('[data-field="location"]').value.trim(),
      // null clears a previously pinned place; sanitizeCalendarEvent drops it.
      place: placeInput?.getPlace() || null,
      description: modal.querySelector('[data-field="description"]').value.trim(),
      noteId: modal.querySelector('[data-field="noteId"]').value.trim() || null,
    };
  };

  const validatePatch = (patch) => {
    const allDay = !!patch.allDay;

    if (!patch.start) {
      toast(i18n('calendar.editor.startRequiredExpected', { format: calendarEditorDatePlaceholder(allDay) }), 'error');
      updateDatePreviews();
      return false;
    }

    const endRaw = endField.value.trim();
    const parsedEnd = parseCalendarEditorInput(endRaw, allDay);

    if (endRaw && !parsedEnd) {
      toast(i18n('calendar.editor.endInvalidExpected', { format: calendarEditorDatePlaceholder(allDay) }), 'error');
      updateDatePreviews();
      return false;
    }

    const rangeValidation = calendarEditorRangeIsValid({
      start: patch.start,
      end: parsedEnd,
      allDay,
    });

    if (!rangeValidation.ok) {
      toast(rangeValidation.message || i18n('calendar.editor.invalidRange'), 'error');
      updateDatePreviews();
      return false;
    }

    const recurrenceMessage = recurrenceValidationMessageForPatch(patch, modal);

    if (recurrenceMessage) {
      toast(recurrenceMessage, 'error');
      return false;
    }

    return true;
  };

  const openPickerForField = (which) => {
    const field = which === 'start' ? startField : endField;
    const allDay = !!allDayInput?.checked;
    const parsed =
      parseCalendarEditorInput(field.value, allDay) ||
      (which === 'start' ? ev.start : ev.end) ||
      ev.start ||
      new Date().toISOString();
    openCalendarDateTimePicker({
      title: which === 'start' ? i18n('calendar.editor.start') : i18n('calendar.editor.end'),
      value: parsed,
      allDay,
      allowClear: which === 'end',
      onPick: (iso, meta = {}) => {
        const nextAllDay =
          typeof meta.allDay === 'boolean'
            ? meta.allDay
            : allDay;
        /*
          Wenn All-Day im Picker geändert wurde:
          Editor-Checkbox synchronisieren. Der change-Handler formatiert
          Start/End passend um; danach den gepickten Wert setzen.
        */
        if (allDayInput && !!allDayInput.checked !== nextAllDay) {
          allDayInput.checked = nextAllDay;
          allDayInput.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (which === 'end') {
          endTouched = !!iso;
        }
        field.value = iso
          ? calendarEditorInputValue(iso, nextAllDay)
          : '';
        if (which === 'start') {
          syncEndToStart();
        }
        updateDatePreviews();
      },
    });
  };

  allDayInput?.addEventListener('change', () => {
    const allDay = allDayInput.checked;
    const previousAllDay = !allDay;
    /*
      Defensiv doppelt parsen:
      Falls das Feld bereits im "anderen" Format steht (z. B. Datum ohne
      Uhrzeit nach einem früheren All-Day-Toggle), trotzdem übernehmen.
    */
    const startIso =
      parseCalendarEditorInput(startField.value, previousAllDay) ||
      parseCalendarEditorInput(startField.value, allDay) ||
      ev.start;
    const endIso =
      parseCalendarEditorInput(endField.value, previousAllDay) ||
      parseCalendarEditorInput(endField.value, allDay) ||
      ev.end;
    const endHadValue = !!endField.value.trim();
    startField.allDay = allDay;
    endField.allDay = allDay;
    if (!allDay) {
      const nextStartIso = applyCurrentDefaultTimeToDate(startIso);
      startField.value = calendarEditorInputValue(nextStartIso, false);
      /*
        Nach All-Day -> Timed darf im End-Feld nie ein reines Datum ohne
        Uhrzeit stehen bleiben (war vorher als "Invalid date" markiert).
        - End leer + nicht angefasst: Start + 30 min auto-füllen.
        - End gleicher Tag: Start + 30 min.
        - End mehrtägig: End-Datum behalten, Uhrzeit vom Start übernehmen.
      */
      const endHasValue = endHadValue;
      let nextEndIso = addMinutesIso(nextStartIso, 30);
      if (endHasValue && endIso && !sameLocalDay(nextStartIso, endIso)) {
        const endDate = dateLikeToLocalDate(endIso);
        const startDate = dateLikeToLocalDate(nextStartIso);
        if (endDate && startDate) {
          endDate.setHours(startDate.getHours(), startDate.getMinutes(), 0, 0);
          nextEndIso = endDate.toISOString();
        }
      }
      if ((endHasValue || !endTouched) && nextEndIso) {
        endField.value = calendarEditorInputValue(nextEndIso, false);
        endTouched = endHasValue;
      }
    } else {
      startField.value = calendarEditorInputValue(startIso, true);
      endField.value = endIso ? calendarEditorInputValue(endIso, true) : '';
    }
    /*
      "10 minutes before" on an all-day event means 23:50 the night before —
      a lead time nobody chose. The notifications follow the switch.
    */
    remindersEditor?.setAllDay(allDay);
    updateDatePreviews();
  });

  modal.querySelector('[data-action="export"]')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (eventExportMenu) {
      closeEventExportMenu();
      return;
    }

    // Export what the user sees — including unsaved edits.
    const patch = readPatchFromModal();
    if (!validatePatch(patch)) return;

    openEventExportMenu(e.currentTarget, patch);
  });

  const saveButton = modal.querySelector('[data-action="save"]');
  const saveDraft = async () => {
    // An address that was typed but not confirmed is meant all the same.
    if (participantEditor && !participantEditor.commit()) return;

    const patch = readPatchFromModal();
    if (!validatePatch(patch)) return;

    perspectiveHint?.saved();

    const finish = saved => {
      const invite = participantEditor?.invited() || [];
      queueMail(saved, { invite });
      if (participantEditor?.inviteAfterSave()) {
        swapOverlay('calendar-invites', {
          from: closeEventModal,
          to: () => participantEditor.openInvites(saved),
        });
      } else {
        closeEventModal();
        if (invite.length) return i18n('invite.sent', { count: invite.length });
      }
      return '';
    };
    const prepare = async () => {
      if (!patch.noteId && modal.querySelector('[data-field="createNote"]')?.checked) {
        patch.noteId = await createLinkedNoteForEvent(patch);
      }
      await applyCalendarEventAppearanceSideEffects(patch);
    };

    if (isRecurringOccurrence && !markdownRef) {
      const saved = await saveRecurringOccurrencePatch(ev, patch, prepare);

      if (saved) {
        toast(finish(saved) || i18n('calendar.toast.seriesUpdated'), 'success');
      }

      return;
    }

    if (markdownRef) {
      const nextToken = serializeMarkdownCalendarRef({
        ...patch,
        markdownRef,
      }, markdownRef.kind);

      const ok = updateMarkdownCalendarRef({
        ...markdownRef,
        nextToken,
      });

      closeEventModal();

      if (ok) {
        toast(i18n('calendar.toast.linkUpdated'), 'success');

        window.dispatchEvent(new CustomEvent('yanta-calendar-markdown-changed', {
          detail: {
            noteId: markdownRef.noteId,
            eventId: ev.id,
          },
        }));

        scheduleCalendarRender();
      } else {
        toast(i18n('calendar.toast.linkUpdateFailed'), 'error');
      }

      return;
    }

    if (editingExisting) {
      const ok = await confirmCalendarShareMove({
        fromCategoryId: existing?.categoryId || ev.categoryId,
        toCategoryId: patch.categoryId,
        title: patch.title,
      });

      if (!ok) return;
    }

    await prepare();

    const groupPlan = groupEditor?.plan(patch.categoryId) || null;
    for (const id of groupPlan?.remove || []) deleteCalendarEvent(id);

    const saved = putCalendarEvent(patch);
    if (saved && groupPlan) saveCalendarGroup(saved, groupPlan);

    if (saved) {
      toast(finish(saved) || i18n('calendar.toast.saved'), 'success');
    }
  };
  saveButton.addEventListener('click', async () => {
    if (saveButton.disabled) return;
    saveButton.disabled = true;
    try {
      await saveDraft();
    } finally {
      saveButton.disabled = false;
    }
  });

  modal.querySelector('[data-action="delete"]')?.addEventListener('click', async () => {
    if (isRecurringOccurrence) {
      const deleted = await deleteRecurringOccurrence(ev);

      if (deleted) {
        closeEventModal();
        toast(i18n('calendar.toast.seriesDeleted'), 'success');
      }

      return;
    }

    const copies = groupEditor?.otherCopies() || [];

    if (copies.length) {
      const here = state.calendarCategories.get(ev.categoryId);
      const groupChoice = await calendarChoiceDialog({
        title: i18n('calendar.editor.deleteEvent'),
        message: i18n('calendar.group.deleteMessage', {
          title: ev.title || i18n('calendarWidget.untitledEvent'),
          count: copies.length + 1,
        }),
        choices: [
          { id: 'here', label: i18n('calendar.group.deleteHere', { name: here ? calendarCategoryLabel(here) : '' }), primary: true, danger: true },
          { id: 'all', label: i18n('calendar.group.deleteAll'), danger: true },
          { id: 'cancel', label: i18n('common.cancel') },
        ],
      });

      if (groupChoice === 'cancel' || !groupChoice) return;

      if (groupChoice === 'all') {
        for (const id of copies) {
          const copy = state.calendarEvents.get(id);
          if (copy && categoryWritableHere(copy.categoryId)) deleteCalendarEvent(id);
        }
      }

      deleteCalendarEvent(ev.id);
      closeEventModal();
      toast(i18n('calendar.toast.deleted'), 'success');
      return;
    }

    const noteId = ev.noteId || '';
    const note = noteId ? state.notes.get(noteId) : null;

    const choice = await calendarChoiceDialog({
      title: i18n('calendar.editor.deleteEvent'),
      message: note
        ? i18n('calendar.delete.linkedMessage', { note: note.title || i18n('note.untitled') })
        : i18n('calendar.delete.message', { title: ev.title || i18n('calendarWidget.untitledEvent') }),
      choices: note
        ? [
            { id: 'event-only', label: i18n('calendar.delete.eventOnly'), primary: true, danger: true },
            { id: 'event-and-note', label: i18n('calendar.delete.eventAndNote'), danger: true },
            { id: 'cancel', label: i18n('common.cancel') },
          ]
        : [
            { id: 'event-only', label: i18n('calendar.editor.deleteEvent'), primary: true, danger: true },
            { id: 'cancel', label: i18n('common.cancel') },
          ],
    });

    if (choice === 'cancel') return;

    if (choice === 'event-and-note' && noteId) {
      await deleteLinkedNoteById(noteId);
      deleteCalendarEvent(ev.id);
    } else {
      deleteCalendarEvent(ev.id);
    }

    closeEventModal();

    toast(i18n('calendar.toast.deleted'), 'success');
  });

  setupRecurrenceEditor(modal, ev);
  remindersEditor = setupRemindersEditor(modal, ev, { editingExisting });

  // Read the localized labels already shown in the reminder controls.
  const reminderBox = modal.querySelector('[data-reminders-box]');
  const summarizeReminders = () => {
    const labels = [...reminderBox.querySelectorAll('[data-reminder-row]')]
      .filter(row => row.querySelector('[data-reminder-enabled]')?.checked)
      .map(row => {
        const select = row.querySelector('select');
        if (select?.value === 'custom') {
          return row.querySelector('[data-reminder-custom]').value + ' ' + i18n('calendar.reminders.minBefore');
        }
        return [select?.selectedOptions[0]?.textContent.trim(), row.querySelector('[data-reminder-time]')?.value].filter(Boolean).join(' ');
      });
    reminderBox.querySelector('[data-reminder-summary]').textContent = labels.join(' · ') || i18n('calendar.reminders.empty');
  };
  reminderBox.addEventListener('toggle', summarizeReminders);
  reminderBox.addEventListener('change', summarizeReminders);
  reminderBox.addEventListener('click', e => {
    if (e.target.closest('[data-reminder-add], [data-reminder-remove]')) summarizeReminders();
  });
  allDayInput?.addEventListener('change', summarizeReminders);
  summarizeReminders();
  renderNoteSection();
  updateDatePreviews();

  const wasClosed = modal.hidden !== false;

  modal.hidden = false;
  armCalendarModalInputGuard();

  /*
    An event opened by link (#calendar/<id>: dashboard, notification, AI)
    leaves an app entry that names the event. Every later Back onto that
    entry — closing this editor, closing a new-event editor opened from
    the calendar afterwards — made the app router open the event again.
    The editor's own overlay entry carries the event from here on; the
    entry underneath becomes the plain calendar.
  */
  if (!history.state?.yantaOverlay && history.state?.surface === 'calendar' && history.state?.eventId) {
    replaceCalendarHistory();
  }

  if (!fromHistory && shouldPushOverlay && wasClosed) {
    const overlayData =
      editingExisting && !isMarkdownEvent
        ? {
            eventId: ev.id,
          }
        : {
            input: {
              title: rawTitle || '',
              start: ev.start,
              end: ev.end || null,
              allDay: !!ev.allDay,
              categoryId: ev.categoryId || DEFAULT_CATEGORY_ID,
              noteId: ev.noteId || null,
              location: ev.location || '',
              description: ev.description || '',
            },
          };

    openCalendarOverlayState(
      CALENDAR_OVERLAY_IDS.EVENT_EDITOR,
      overlayData,
      {
        fromHistory,
      }
    );
  }

  setTimeout(() => {
    modal.querySelector('[data-field="title"]')?.focus();
  }, 0);
}

// ============================================================
// Calendar source modal
// ============================================================

function closeCalendarSourcesModal({
  fromHistory = false,
} = {}) {
  closeCalendarOverlayBackedModal(
    CALENDAR_OVERLAY_IDS.SOURCES,
    () => {
      if (calendarSourcesModal) {
        calendarSourcesModal.hidden = true;
      }
    },
    {
      fromHistory,
    }
  );
}

function ensureCalendarSourcesModal() {
  if (calendarSourcesModal) return calendarSourcesModal;

  calendarSourcesModal = document.createElement('div');
  calendarSourcesModal.className = 'modal yanta-calendar-sources-modal';
  calendarSourcesModal.hidden = true;

  calendarSourcesModal.addEventListener('click', (e) => {
    if (e.target === calendarSourcesModal) closeCalendarSourcesModal();
    if (e.target.closest('[data-cal-source-close]')) closeCalendarSourcesModal();
  });

  document.body.append(calendarSourcesModal);

  return calendarSourcesModal;
}

function renderCalendarSourcesModal({
  fromHistory = false,
} = {}) {
  const modal = ensureCalendarSourcesModal();

  registerCalendarFullscreenModalRoutes();

  openCalendarOverlayState(
    CALENDAR_OVERLAY_IDS.SOURCES,
    {},
    {
      fromHistory,
    }
  );

  // In front of the calendar list it was opened from.
  document.body.append(modal);
  modal.hidden = false;

  import('./calendar-subscribe.js')
    .then(({ renderSubscribeDialog }) => renderSubscribeDialog(modal, {
      putCalendarCategory,
      // Re-render the list underneath in place: it must not push its
      // overlay state on top of this dialog's.
      onAdded: () => {
        if (categoriesModal && !categoriesModal.hidden) renderCategoriesModal({ fromHistory: true });
      },
    }))
    .catch((err) => {
      console.error(err);
      toast(err?.message || i18n('calendar.toast.subscriptionsFailed'), 'error');
    });
}

// ============================================================
// Categories modal
// ============================================================

function ensureCategoriesModal() {
  if (categoriesModal) return categoriesModal;

  categoriesModal = document.createElement('div');
  categoriesModal.className = 'modal yanta-calendar-categories-modal';
  categoriesModal.hidden = true;

  categoriesModal.addEventListener('click', (e) => {
    if (e.target === categoriesModal) closeCategoriesModal();
    if (e.target.closest('[data-cal-cat-close]')) closeCategoriesModal();
  });

  document.body.append(categoriesModal);

  return categoriesModal;
}

function closeCategoriesModal({
  fromHistory = false,
} = {}) {
  closeCalendarOverlayBackedModal(
    CALENDAR_OVERLAY_IDS.CATEGORIES,
    () => {
      if (categoriesModal) categoriesModal.hidden = true;
    },
    {
      fromHistory,
    }
  );
}

// ---------------- cycle calendars (src/cycle/) ----------------------

async function openCyclePanelFor(categoryId) {
  if (!categoryId || !state.calendarCategories.get(categoryId)?.cycle) return;
  const { openCyclePanel } = await import('./cycle/cycle-panel.js');
  openCyclePanel(categoryId);
}

export { openCyclePanelFor as openCyclePanel };

/** Re-draw the calendar after a change that is not an event write (e.g. personal view prefs). */
export function refreshCalendarSoon() {
  scheduleCalendarRender();
  window.dispatchEvent(new CustomEvent('yanta-calendar-updated'));
}

/** A new cycle calendar: private, hidden from nobody, opened right away. */
export function createCycleCalendar() {
  const existing = [...state.calendarCategories.values()].find((c) => c.cycle && !c.spaceId);
  if (existing) return openCyclePanelFor(existing.id);
  const cat = putCalendarCategory({ name: i18n('cycle.defaultName'), color: '#d6336c', visible: true, cycle: {} });
  if (!cat) return null;
  if (categoriesModal && !categoriesModal.hidden) renderCategoriesModal();
  return openCyclePanelFor(cat.id);
}

/*
  An existing calendar becomes a cycle calendar. Its all-day entries
  become period starts; "repeats monthly" placeholders are what this
  replaces, so the panel offers to remove them.
*/
async function convertToCycleCalendar(categoryId) {
  const cat = state.calendarCategories.get(categoryId);
  if (!cat) return;
  putCalendarCategory({ ...cat, cycle: {} });
  if (categoriesModal && !categoriesModal.hidden) renderCategoriesModal();
  await openCyclePanelFor(categoryId);
}

function renderCategoriesModal({
  fromHistory = false,
} = {}) {
  const modal = ensureCategoriesModal();

  registerCalendarFullscreenModalRoutes();

  openCalendarOverlayState(
    CALENDAR_OVERLAY_IDS.CATEGORIES,
    {},
    {
      fromHistory,
    }
  );

  ensureDefaultCalendarCategory();

  const defaultReminderOptions = (categoryId) => {
    const current = defaultRemindersForCategory(categoryId);
    const selected = current.length ? Number(current[0].minutesBefore) : -1;

    const options = [
      { value: -1, label: i18n('calendar.reminders.noDefault') },
      { value: 0, label: i18n('calendar.reminders.atTime') },
      { value: 10, label: i18n('calendarList.reminder10') },
      { value: 30, label: i18n('calendarList.reminder30') },
      { value: 60, label: i18n('calendarList.reminder60') },
      { value: 24 * 60, label: i18n('calendarList.reminderDay') },
    ];

    return options
      .map((opt) => `
        <option value="${opt.value}" ${opt.value === selected ? 'selected' : ''}>
          ${escapeHtml(opt.label)}
        </option>
      `)
      .join('');
  };

  const all = [...state.calendarCategories.values()]
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));

  /*
    One line per calendar, in the order of what people look for: is it
    on (the swatch is the switch, as in every calendar app), what is it
    called, who sees it. Everything else lives behind the row's menu.
  */
  const statusFor = (cat) => {
    const sourceDesc = calendarCategorySourceDescription(cat.source, cat.id);
    if (sourceDesc) return { icon: cat.source?.type === 'feed' ? 'rss' : 'calendar-days', text: sourceDesc };

    const folderProvider = mountedSpaceEventProviderForCategory(cat.id);
    if (folderProvider) {
      return { icon: 'folder', text: i18n('calendarList.fromFolder', { folder: folderProvider.title || '…' }) };
    }

    if (cat.spaceId && !calendarCategoryShareInfo(cat.id).shared) {
      const owner = sharedOwnerNames.get(cat.id) || i18n('calendarShare.twinSomeone');
      return { icon: 'users', text: cat.readonly ? i18n('calendarList.sharedByView', { owner }) : i18n('calendarList.sharedByEdit', { owner }), shared: true };
    }

    const info = calendarCategoryShareInfo(cat.id);
    if (info.shared) {
      let names = [];
      try {
        names = spacePeople(info.session.spaceId).map((p) => p.name).filter(Boolean);
      } catch {}
      return {
        icon: 'users',
        text: names.length ? i18n('calendarList.sharedWith', { names: names.slice(0, 3).join(', ') }) : i18n('calendarList.sharedByLink'),
        shared: true,
      };
    }

    return { icon: 'lock', text: i18n('calendarList.private') };
  };

  const rows = all.map((cat) => {
    const count = [...state.calendarEvents.values()].filter((ev) => ev.categoryId === cat.id).length;
    const status = statusFor(cat);
    const visible = cat.visible !== false;
    const color = cat.color || '#6ea8fe';
    const renamable = !(cat.spaceId && cat.readonly) && !mountedSpaceEventProviderForCategory(cat.id);

    return `
      <li class="ycl-row ${visible ? '' : 'is-hidden'}" data-cat-id="${escapeAttr(cat.id)}">
        <button type="button" class="ycl-swatch" data-cat-visible role="switch" aria-checked="${visible}"
          style="--c:${escapeAttr(color)}" title="${escapeAttr(visible ? i18n('calendarList.hide') : i18n('calendarList.show'))}">
          ${visible ? lucide('check', 12) : ''}
        </button>
        <div class="ycl-main">
          <input class="ycl-name" data-cat-name value="${escapeAttr(cat.id === DEFAULT_CATEGORY_ID ? calendarCategoryLabel(cat) : cat.name || '')}" ${renamable ? '' : 'readonly'} aria-label="${escapeAttr(i18n('calendarList.name'))}" />
          <span class="ycl-status">${lucide(status.icon, 12)}<span>${escapeHtml(status.text)}</span>${cat.cycle ? `<span class="ycl-dot-sep">·</span>${lucide('droplet', 12)}<span>${escapeHtml(i18n('cycle.listBadge'))}</span>` : ''}${cat.aiHidden ? `<span class="ycl-dot-sep">·</span>${lucide('eye-off', 12)}<span>${escapeHtml(i18n('calendarList.hiddenFromAi'))}</span>` : ''}</span>
        </div>
        <span class="ycl-count" title="${escapeAttr(i18n('calendarList.entries', { count }))}">${calendarCategorySourceDescription(cat.source) ? '' : count}</span>
        <button type="button" class="icon-btn ycl-more" data-cat-menu aria-label="${escapeAttr(i18n('calendarList.more'))}">${lucide('ellipsis', 16)}</button>
        <input type="color" data-cat-color value="${escapeAttr(color)}" hidden />
      </li>`;
  }).join('');

  modal.innerHTML = `
    <div class="modal-card yanta-calendar-categories-card ycl">
      <header class="modal-head ycl-head">
        <h3>${escapeHtml(i18n('calendarList.title'))}</h3>
        <span class="grow"></span>
        <button class="btn primary ycl-add" data-action="add-category" aria-haspopup="menu">${lucide('plus', 14)} ${escapeHtml(i18n('calendarList.add'))}</button>
        <button class="icon-btn" data-action="more" aria-label="${escapeAttr(i18n('calendarList.more'))}">${lucide('ellipsis', 18)}</button>
        <button class="icon-btn" data-cal-cat-close aria-label="${escapeAttr(i18n('common.close'))}">${lucide('x', 18)}</button>
      </header>
      <div class="modal-body ycl-body">
        <ul class="ycl-list">${rows}</ul>
      </div>
    </div>
  `;

  const menuAt = (el) => {
    const r = el.getBoundingClientRect();
    return [Math.max(8, r.right - 220), r.bottom + 4];
  };

  // "Shared with …" needs the people of each own share, folded per person.
  for (const row of modal.querySelectorAll('.ycl-row')) {
    const info = calendarCategoryShareInfo(row.dataset.catId);
    if (!info.shared) continue;
    import('./spaces/space-people.js')
      .then(({ spaceParticipants }) => spaceParticipants(info.session.spaceId))
      .then((people) => {
        const names = people.filter((p) => !p.isMe).map((p) => p.name);
        const target = row.querySelector('.ycl-status > span');
        if (names.length && target) target.textContent = i18n('calendarList.sharedWith', { names: names.slice(0, 3).join(', ') });
      })
      .catch(() => {});
  }

  modal.querySelector('[data-action="more"]')?.addEventListener('click', (e) => {
    showMenu(...menuAt(e.currentTarget), [
      { label: i18n('calendarList.exportAllIcs'), icon: 'calendar-arrow-down', action: () => exportEventsAsIcs(currentEventsForCategory(null), { filename: 'yanta-calendar.ics', calendarName: 'YANTA' }) },
      { label: i18n('calendarList.exportAllJson'), icon: 'download', action: () => exportCalendarJson({ filename: 'yanta-calendar.calendar.json' }) },
    ]);
  });

  // A new calendar appears in the list, its name selected for typing.
  const addBlank = () => {
    const palette = ['#6ea8fe', '#f59f00', '#37b24d', '#e8590c', '#ae3ec9', '#1098ad', '#d6336c'];
    const cat = putCalendarCategory({ name: i18n('calendarList.newName'), color: palette[state.calendarCategories.size % palette.length], visible: true });
    renderCategoriesModal({ fromHistory: true });
    requestAnimationFrame(() => {
      const input = modal.querySelector(`.ycl-row[data-cat-id="${CSS.escape(cat?.id || '')}"] [data-cat-name]`);
      input?.focus();
      input?.select();
    });
  };

  // What can be added, in one place: an own calendar, a subscription
  // (holidays, school holidays, a link), a cycle calendar, a file.
  modal.querySelector('[data-action="add-category"]')?.addEventListener('click', (e) => {
    const hasCycle = [...state.calendarCategories.values()].some((c) => c.cycle && !c.spaceId);
    showMenu(...menuAt(e.currentTarget), [
      { label: i18n('calendarList.newName'), icon: 'calendar-plus', action: addBlank },
      { label: i18n('calendarList.addSource'), icon: 'rss', action: () => renderCalendarSourcesModal() },
      { label: hasCycle ? i18n('cycle.open') : i18n('cycle.addMenuItem'), icon: 'droplet', action: () => createCycleCalendar() },
      'hr',
      { label: i18n('calendarList.importFile'), icon: 'calendar-arrow-up', action: openCalendarImportPicker },
    ]);
  });

  const defaultReminderChoice = async (catId) => {
    const { yantaChoice } = await import('./dialogs.js');
    const current = defaultRemindersForCategory(catId)[0]?.minutesBefore;
    const options = [
      [-1, i18n('calendarList.reminderNone')], [0, i18n('calendarList.reminderAt')], [10, i18n('calendarList.reminder10')],
      [30, i18n('calendarList.reminder30')], [60, i18n('calendarList.reminder60')], [1440, i18n('calendarList.reminderDay')],
    ];
    const choice = await yantaChoice({
      title: i18n('calendarList.reminderTitle'),
      message: i18n('calendarList.reminderHint'),
      icon: 'bell',
      choices: options.map(([v, label]) => ({ id: String(v), label, icon: (current ?? -1) === v ? 'check' : 'circle' })),
      cancelLabel: i18n('common.cancel'),
    });
    if (choice == null) return;
    const minutes = Number(choice);
    setDefaultRemindersForCategory(catId, minutes >= 0 ? [{ id: `rem_default_${minutes}`, label: '', minutesBefore: minutes, enabled: true }] : []);
  };

  for (const row of modal.querySelectorAll('.ycl-row')) {
    const catId = row.dataset.catId;
    const cat = () => state.calendarCategories.get(catId);

    row.querySelector('[data-cat-visible]')?.addEventListener('click', () => {
      const c = cat();
      if (!c) return;
      putCalendarCategory({ ...c, visible: c.visible === false });
      renderCategoriesModal();
    });

    const nameInput = row.querySelector('[data-cat-name]');
    nameInput?.addEventListener('change', () => {
      const c = cat();
      if (c) putCalendarCategory({ ...c, name: nameInput.value.trim() || c.name || 'Calendar' });
    });
    nameInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameInput.blur(); });

    const colorInput = row.querySelector('[data-cat-color]');
    colorInput?.addEventListener('input', () => {
      const c = cat();
      if (!c) return;
      putCalendarCategory({ ...c, color: colorInput.value });
      row.querySelector('.ycl-swatch')?.style.setProperty('--c', colorInput.value);
    });

    row.querySelector('[data-cat-menu]')?.addEventListener('click', (e) => {
      const c = cat();
      if (!c) return;
      const mounted = !!c.spaceId && !calendarCategoryShareInfo(catId).shared;
      const folder = !!mountedSpaceEventProviderForCategory(catId);
      const source = !!calendarCategorySourceDescription(c.source);
      const owned = calendarCategoryShareInfo(catId).shared;
      // Offered where it plausibly fits only: nobody else needs to see it.
      const cycleCandidate = !c.cycle && !mounted && !folder && !source && catId !== DEFAULT_CATEGORY_ID &&
        /period|perioden?|zyklus|cycle|menstru|regel|règles|regla|cicl|生理/i.test(c.name || '');

      const feed = c.source?.type === 'feed';

      showMenu(...menuAt(e.currentTarget), [
        ...(feed ? [{ label: i18n('subscribe.refresh'), icon: 'refresh-cw', action: () => row.dispatchEvent(new CustomEvent('ycl-refresh')) }] : []),
        ...(feed && c.source.kind === 'ics' ? [{ label: i18n('subscribe.copyLink'), icon: 'link', action: () => navigator.clipboard?.writeText(c.source.url).then(() => toast(i18n('subscribe.linkCopied'), 'success')).catch(() => {}) }, 'hr'] : feed ? ['hr'] : []),
        ...(c.cycle ? [{ label: i18n('cycle.open'), icon: 'droplet', action: () => openCyclePanelFor(catId) }, 'hr'] : []),
        ...(cycleCandidate ? [{ label: i18n('cycle.convert'), icon: 'droplet', action: () => convertToCycleCalendar(catId) }, 'hr'] : []),
        ...(!mounted && !folder && !source ? [{ label: owned ? i18n('calendarList.manageSharing') : i18n('calendarList.share'), icon: 'share-2', action: () => row.dispatchEvent(new CustomEvent('ycl-share')) }] : []),
        { label: i18n('calendarList.color'), icon: 'palette', action: () => colorInput?.click() },
        { label: i18n('calendarList.defaultReminder'), icon: 'bell', action: () => defaultReminderChoice(catId) },
        { label: c.aiHidden ? i18n('privacy.showToAi') : i18n('privacy.hideFromAi'), icon: c.aiHidden ? 'eye' : 'eye-off', action: () => row.dispatchEvent(new CustomEvent('ycl-ai')) },
        'hr',
        ...(c.cycle && !mounted ? [{ label: i18n('cycle.unconvert'), icon: 'calendar', action: () => { putCalendarCategory({ ...c, cycle: undefined }); renderCategoriesModal(); } }] : []),
        { label: i18n('calendarList.exportIcs'), icon: 'calendar-arrow-down', action: () => row.dispatchEvent(new CustomEvent('ycl-export-ics')) },
        { label: i18n('calendarList.exportJson'), icon: 'download', action: () => row.dispatchEvent(new CustomEvent('ycl-export-json')) },
        ...(catId === DEFAULT_CATEGORY_ID || folder ? [] : ['hr', {
          label: mounted ? i18n('calendarList.leave') : source ? i18n('subscribe.end') : i18n('calendarList.delete'),
          icon: mounted ? 'log-out' : source ? 'calendar-x' : 'trash-2',
          danger: true,
          action: () => row.dispatchEvent(new CustomEvent('ycl-delete')),
        }]),
      ]);
    });
  }

  for (const row of modal.querySelectorAll('.ycl-row')) {
    const catId = row.dataset.catId;

    // Hidden from YANTA AI: every event in this calendar (ai-visibility.js).
    row.addEventListener('ycl-ai', () => {
      const cat = state.calendarCategories.get(catId);
      if (!cat) return;
      putCalendarCategory({ ...cat, aiHidden: !cat.aiHidden });
      toast(cat.aiHidden ? i18n('privacy.calendarVisible') : i18n('privacy.calendarHidden'), 'success');
      renderCategoriesModal();
    });

    row.addEventListener('ycl-refresh', async () => {
      const cat = state.calendarCategories.get(catId);
      if (!cat) return;
      const { refreshFeed, feedStatus } = await import('./calendar-feeds.js');
      const target = row.querySelector('.ycl-status > span');
      if (target) target.textContent = i18n('subscribe.refreshing');
      await refreshFeed(cat, { force: true });
      const st = feedStatus(catId);
      toast(st.state === 'error' ? i18n('subscribe.refreshFailed', { reason: st.error }) : i18n('subscribe.refreshed', { count: st.count }), st.state === 'error' ? 'error' : 'success');
      renderCategoriesModal();
    });

    row.addEventListener('ycl-export-ics', () => {
      const cat = state.calendarCategories.get(catId);
      exportEventsAsIcs(currentEventsForCategory(catId), {
        filename: `${cat?.name || 'calendar'}.ics`,
        calendarName: cat?.name || 'YANTA',
      });
    });

    row.addEventListener('ycl-export-json', () => {
      const cat = state.calendarCategories.get(catId);
      exportCalendarJson({
        categoryId: catId,
        filename: `${cat?.name || 'calendar'}.calendar.json`,
      });
    });

    row.addEventListener('ycl-delete', async () => {
      const cat = state.calendarCategories.get(catId);
      if (!cat || cat.id === DEFAULT_CATEGORY_ID) return;

      // Mounted shared calendar: leaving is the only "delete".
      if (cat.spaceId) {
        await leaveMountedCalendar(cat);
        renderCategoriesModal();
        return;
      }

      // Own shared calendar: deleting it ends the share for everyone.
      const shareInfo = calendarCategoryShareInfo(catId);

      if (shareInfo.shared) {
        const ok = await yantaConfirm({
          title: i18n('calendar.deleteShared.title'),
          message: [
            i18n('calendar.deleteShared.isShared', { name: cat.name || i18n('calendarShare.untitled') }),
            '',
            i18n('calendar.deleteShared.message'),
          ].join('\n'),
          confirmLabel: i18n('calendar.deleteShared.confirm'),
          cancelLabel: i18n('common.cancel'),
          danger: true,
          icon: 'users',
        });

        if (!ok) return;

        try {
          const { stopSpaceShare } = await import('./spaces/space-session.js');
          await stopSpaceShare(shareInfo.session.spaceId);
        } catch (err) {
          console.error(err);
          toast(err?.message || i18n('calendar.deleteShared.stopFailed'), 'error');
          return;
        }
      }

      // A subscription holds no entries of its own: ending it is all there is.
      if (cat.source?.type) {
        const ok = await yantaConfirm({
          title: i18n('subscribe.endTitle', { name: cat.name || '' }),
          message: i18n('subscribe.endMessage'),
          confirmLabel: i18n('subscribe.end'),
          cancelLabel: i18n('common.cancel'),
          danger: true,
          icon: 'calendar-x',
        });
        if (!ok) return;
        deleteCalendarCategory(catId, { eventAction: 'delete' });
        import('./calendar-feeds.js').then(({ forgetFeed }) => forgetFeed(catId)).catch(() => {});
        renderCategoriesModal();
        return;
      }

      const choice = await openDeleteCalendarCategoryDialog(catId);

      if (!choice) return;

      deleteCalendarCategory(catId, {
        eventAction: choice.eventAction,
        targetCategoryId: choice.targetCategoryId,
      });

      renderCategoriesModal();

      toast(
        choice.eventAction === 'delete'
          ? i18n('calendar.deleteDialog.deletedWithEvents')
          : i18n('calendar.deleteDialog.deletedMoved'),
        'success'
      );
    });
  }

  for (const row of modal.querySelectorAll('.ycl-row')) {
    const catId = row.dataset.catId;

    row.addEventListener('ycl-share', async () => {
      const { openUnifiedShareModal } = await import('./public-share/public-share-ui.js');
      await openUnifiedShareModal({ calendarCategoryId: catId });
    });
  }

  modal.hidden = false;
  armCalendarModalInputGuard();
}

// ============================================================
// Calendar surface
// ============================================================

function subtractOneDayKey(dateKey) {
  const d = localDateOnlyToDate(dateKey);
  if (!d) return dateKey;

  d.setDate(d.getDate() - 1);

  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');

  return `${y}-${m}-${day}`;
}

function toNewEventInputFromSelect(info) {
  if (info.allDay) {
    const start = String(info.startStr || '').slice(0, 10);
    const rawEnd = String(info.endStr || '').slice(0, 10);

    const inclusiveEnd =
      rawEnd && rawEnd !== start
        ? subtractOneDayKey(rawEnd)
        : null;

    return {
      title: '',
      start,
      end: inclusiveEnd && inclusiveEnd !== start ? inclusiveEnd : null,
      allDay: true,
    };
  }

  return {
    title: '',
    start: info.start?.toISOString?.() || info.startStr,
    end: info.end?.toISOString?.() || null,
    allDay: false,
  };
}

function toNewEventInputFromDateClick(info) {
  if (!info) return null;

  /*
    Month/dayGrid:
    dateStr ist typischerweise YYYY-MM-DD.
    Wir speichern lokale Mitternacht als ISO, passend zum restlichen Code.
  */
  if (info.allDay) {
    const date = String(info.dateStr || '').slice(0, 10);
    const start = date
      ? new Date(`${date}T00:00:00`).toISOString()
      : info.date?.toISOString?.();

    if (!start) return null;

    return {
      title: '',
      start,
      end: null,
      allDay: true,
    };
  }

  /*
    TimeGrid:
    Tap auf Slot erzeugt standardmäßig ein 1h-Event.
  */
  const startDate = info.date instanceof Date
    ? info.date
    : new Date(info.dateStr || Date.now());

  if (Number.isNaN(startDate.getTime())) return null;

  const endDate = new Date(startDate.getTime() + 60 * 60 * 1000);

  return {
    title: '',
    start: startDate.toISOString(),
    end: endDate.toISOString(),
    allDay: false,
  };
}

export function closeCalendar({
  surface = calendarReturnSurface || 'note',
  fromRouteChange = false,
} = {}) {
  if (calendarMode === 'pane') {
    return;
  }

  const calendarSurface = $('calendarSurface');

  // No-op, wenn der fullscreen calendar gar nicht offen ist.
  // Verhindert unbeabsichtigte Surface-Mutationen durch defensive Aufrufe.
  if (calendarSurface?.hidden !== false && state.surface !== 'calendar') {
    closeEventModal({
      fromHistory: true,
    });

    closeCategoriesModal({
      fromHistory: true,
    });

    closeCalendarSourcesModal({
      fromHistory: true,
    });

    closeCalendarDateTimePicker({
      fromHistory: true,
    });

    closeKnownIconPickerModal();
    return;
  }

  if (calendarSurface) {
    calendarSurface.hidden = true;
  }
  const targetSurface = surface || 'note';

  state.surface = targetSurface;

  const app = $('app');

  if (app) {
    app.dataset.surface = targetSurface;
  }

  const dash = $('dashboard');

  if (dash) {
    dash.hidden = targetSurface !== 'dashboard';
  }

  closeEventModal({
    fromHistory: fromRouteChange,
  });

  closeCategoriesModal({
    fromHistory: fromRouteChange,
  });

  closeCalendarSourcesModal({
    fromHistory: fromRouteChange,
  });

  closeCalendarDateTimePicker({
    fromHistory: fromRouteChange,
  });

  closeKnownIconPickerModal();

  /*
    Die transiente Tagesansicht endet mit der Surface. Sonst öffnet der
    nächste Kalender-Besuch unerwartet im Tag statt in der eigentlichen
    Nutzer-Präferenz (Monat/Woche).
  */
  exitCalendarTransientDayView();
}

function leaveCalendarSurface() {
  closeCalendar({ surface: 'note' });
}

export function openCalendar({
  push = true,
  replace = false,
} = {}) {
  const surface = $('calendarSurface');

  if (!surface) {
    toast('Calendar surface missing in index.html', 'error');
    return;
  }

  /*
    Idempotenz:
    Wenn der Kalender bereits als Fullscreen-Surface offen ist, darf ein
    erneuter Klick nicht noch einmal einen History-Eintrag pushen.
    Das war die Ursache für "Kalender mehrfach öffnen".
  */
  const alreadySurfaceOpen =
    calendarMode === 'surface' &&
    state.surface === 'calendar' &&
    surface.hidden === false;

  if (calendarMode === 'pane') {
    closeCalendarPane({ silent: true });
  }

  const stillAlreadySurfaceOpen =
    calendarMode === 'surface' &&
    state.surface === 'calendar' &&
    surface.hidden === false;

  if (!stillAlreadySurfaceOpen) {
    calendarReturnSurface =
      state.surface && state.surface !== 'calendar'
        ? state.surface
        : location.hash === '#dashboard'
          ? 'dashboard'
          : 'note';
  }

  state.surface = 'calendar';

  /*
    Nur beim ersten Öffnen pushen.
    Wenn der Kalender schon offen ist, nur Layout/Render aktualisieren.
  */
  if (push && !stillAlreadySurfaceOpen) {
    if (replace) {
      replaceCalendarHistory();
    } else {
      pushCalendarHistory();
    }
  } else if (
    push &&
    replace &&
    history.state?.surface !== 'calendar'
  ) {
    replaceCalendarHistory();
  }

  const app = $('app');
  if (app) app.dataset.surface = 'calendar';

  const dash = $('dashboard');
  if (dash) dash.hidden = true;

  surface.hidden = false;

  calendarMode = 'surface';

  if (!calendarOriginalParent) {
    const calendarEl = $('calendar');
    calendarOriginalParent = calendarEl?.parentElement || null;
  }

  const calendarEl = $('calendar');

  if (
    calendarOriginalParent &&
    calendarEl &&
    calendarEl.parentElement !== calendarOriginalParent
  ) {
    calendarOriginalParent.append(calendarEl);
  }

  if (!calendarHydrated) {
    hydrateCalendarStateFromVault();
  }

  renderCalendarTopbar();

  withFullCalendar(() => {
    // Closed again while FullCalendar was loading.
    if (surface.hidden) return;

    if (!fc) {
      setupCalendar();
    }

    renderCalendarTopbar();

    setupCalendarResizeObserver();

    applyCalendarThemeIfChanged();
    applyCalendarThemeToDom();

    resizeCalendarNow({ render: true });

    requestAnimationFrame(() => {
      resizeCalendarNow();
      applyMountedCalendarEventsTheme();
      scheduleCalendarSwipePrewarm();
    });
  });
}

export function openCalendarFromHistory() {
  openCalendar({
    push: false,
    replace: false,
  });
}

// ============================================================
// Setup
// ============================================================

function fcEventDateToStoredValue(date, allDay = false) {
  if (!date) return null;

  if (allDay) {
    return localInputValue(date, true);
  }

  return date.toISOString();
}

function fcEventEndDateToStoredValue(date, allDay = false) {
  if (!date) return null;

  if (allDay) {
    return fcExclusiveAllDayEndToStoredInclusive(date);
  }

  return date.toISOString();
}

function updateMarkdownEventFromFullCalendarInfo(info) {
  const raw = info.event.extendedProps?.raw;
  const markdownRef = raw?.markdownRef || info.event.extendedProps?.markdownRef;

  if (!raw || !markdownRef) {
    info.revert?.();
    return false;
  }

  const next = {
    ...raw,
    start: fcEventDateToStoredValue(info.event.start, info.event.allDay),
    end: raw.end || info.event.end
      ? fcEventDateToStoredValue(info.event.end, info.event.allDay)
      : null,
    allDay: !!info.event.allDay,
    markdownRef,
  };

  if (!next.start) {
    info.revert?.();
    return false;
  }

  const preferredKind =
    markdownRef.kind === 'due' && !next.allDay
      ? 'date'
      : markdownRef.kind;

  const nextToken = serializeMarkdownCalendarRef(
    next,
    preferredKind
  );

  const ok = updateMarkdownCalendarRef({
    ...markdownRef,
    nextToken,
  });

  if (!ok) {
    info.revert?.();
    toast(i18n('calendar.toast.linkedEventUpdateFailed'), 'error');
    return false;
  }

  window.dispatchEvent(new CustomEvent('yanta-calendar-markdown-changed', {
    detail: {
      noteId: markdownRef.noteId,
      eventId: raw.id,
    },
  }));

  scheduleCalendarRender();

  return true;
}

function applyCalendarPreferencesToFullCalendar() {
  if (!fc) return;

  const prefs = getCalendarPreferences();

  try {
    fc.setOption('locale', fullCalendarLocale(prefs));
    ensureAllFullCalendarLocales(fc, fullCalendarLocale(prefs));
    fc.setOption('firstDay', Number(prefs.weekStart));
    fc.setOption('weekNumbers', !!prefs.weekNumbers);
    fc.setOption('weekNumberCalculation', 'ISO');
    fc.setOption('weekText', fullCalendarWeekText(prefs));
    fc.setOption('eventTimeFormat', fullCalendarTimeFormat(prefs));
    fc.setOption('slotLabelFormat', fullCalendarSlotLabelFormat(prefs));
  } catch (err) {
    console.warn('[YANTA Calendar] Could not apply preferences', err);
  }

  renderCalendarTopbar();
  scheduleCalendarResize({ render: true });
}

export function openCalendarEvent(eventId, {
  push = true,
  replace = false,
} = {}) {
  const id = String(eventId || '').trim();
  if (!id) {
    openCalendar({ push, replace });
    return;
  }

  /*
    A view-only entry opens as a look, which keeps its own history entry;
    an event route underneath would reopen it on every way back.
  */
  const parsedId = parseOccurrenceId(id);
  const storedForPeek = state.calendarEvents.get(id) ||
    (parsedId.isOccurrence ? state.calendarEvents.get(parsedId.masterId) : null);
  const viewOnly = !!storedForPeek && storedEventIsReadOnlyForMe(storedForPeek);

  if (push && !viewOnly) {
    if (replace) {
      replaceCalendarEventHistory(id);
    } else {
      pushCalendarEventHistory(id);
    }
  }

  openCalendar({
    push: viewOnly ? push : false,
    replace: viewOnly ? replace : false,
  });

  requestAnimationFrame(() => {
    if (!calendarHydrated) {
      hydrateCalendarStateFromVault();
    }

    /*
      Occurrence links (#calendar/<masterId>--<key>) resolve through their
      master: openEventEditor understands the composite id, but only the
      master carries the stored record.
    */
    const occurrence = parseOccurrenceId(id);

    const ev =
      state.calendarEvents.get(id) ||
      (occurrence.isOccurrence
        ? state.calendarEvents.get(occurrence.masterId)
        : null);

    if (!ev) {
      toast(i18n('calendar.toast.eventNotFound'), 'error');
      return;
    }

    try {
      fc?.gotoDate?.(occurrence.occurrenceKey || ev.start);
    } catch {}

    requestAnimationFrame(() => {
      const date = occurrence.isOccurrence ? new Date(occurrence.occurrenceKey) : null;
      openEventEditor({
        ...(date && Number.isFinite(date.getTime()) ? makeOccurrenceFromMaster(ev, date) : {}),
        id,
        _fromHistory: !push,
      });
    });
  });
}

/**
 * Single entry point for native surfaces (Android widgets, notifications).
 *
 * Widgets deep-link into three things — a day, an event, a new event — and
 * all three have to work from a cold start as well as while the app is
 * already running. Routing them here (instead of through URL hashes) keeps
 * the app's history invariants untouched: openCalendar pushes exactly one
 * entry, so device-Back leaves the calendar rather than unwinding a
 * synthetic route stack.
 */
export function openCalendarFromNative({
  date = null,
  eventId = '',
  create = false,
} = {}) {
  const target = dateLikeToLocalDate(date);
  const id = String(eventId || '').trim();

  if (id) {
    openCalendarEvent(id);
    return;
  }

  openCalendar();

  requestAnimationFrame(() => {
    if (target) {
      try {
        fc?.gotoDate?.(target);
      } catch {}
    }

    if (create) {
      openNewCalendarEvent(
        target
          ? {
              start: applyCurrentDefaultTimeToDate(target),
            }
          : {}
      );

      return;
    }

    if (target) {
      openCalendarDayViewAt(target);
    }
  });
}

let calendarVaultBridgeInstalled = false;

export function setupCalendarVaultBridge() {
  if (calendarVaultBridgeInstalled) return;

  calendarVaultBridgeInstalled = true;
  window.addEventListener('yanta-calendar-mail', () => {
    hydrateCalendarStateFromVault({ silent: true });
    scheduleCalendarRender();
  });
  setupInvites(openCalendarEvent);
  setupInboxBadge();

  // Personal overlays (shared-calendar colors, default reminders) are
  // needed synchronously by render paths — hydrate the cache early.
  loadCalendarPersonal().catch(() => {});

  /*
    A shared-calendar space applied remote changes (or was unmounted).
    Mounted categories/events live outside the vault, so a full re-merge
    of vault + mounted spaces is the simplest correct refresh.
  */
  // Entries waiting for a share that was still connecting at the last run.
  loadPendingShared().then((pending) => {
    if (Object.keys(pending).length) hydrateCalendarStateFromVault({ silent: true });
  }).catch(() => {});

  window.addEventListener('yanta-calendar-space-applied', () => {
    hydrateCalendarStateFromVault({
      silent: false,
    });

    refreshCalendarShareIntroBanner();

    // Bridges mount after the toolbar is drawn: the people button has to
    // appear when the first one arrives, not on the next redraw.
    refreshCalendarFeedChip().catch(() => {});

    scheduleSharedCalendarRepair();

    if (state.currentNoteId) {
      requestAnimationFrame(() => {
        renderCalendarNoteAttachments(state.currentNoteId);
      });
    }
  });

  window.addEventListener('yanta-calendar-feed-updated', async (e) => {
    refreshCalendarFeedChip().catch(() => {});

    /*
      Someone else changed a shared calendar: say so, wherever the user
      is, with a way straight to it. One toast per batch.
    */
    const spaceId = e.detail?.spaceId;
    if (!spaceId) return;
    const feed = await calendarFeedFor(spaceId).catch(() => null);
    const fresh = (feed?.entries || []).filter((entry) => entry.ts > (feed.lastSeenAt || 0) && Date.now() - entry.ts < 60_000);
    const last = fresh[fresh.length - 1];
    if (!last) return;
    const { spaceParticipants } = await import('./spaces/space-people.js');
    const people = await spaceParticipants(spaceId).catch(() => []);
    const who = people.find((p) => p.ids.includes(last.actor))?.name || last.actor || i18n('calendarShare.someone');
    const verb = last.action === 'added' ? 'added' : last.action === 'removed' ? 'removed' : 'changed';
    actionToast(
      fresh.length > 1
        ? i18n('calendarShare.changedMany', { who, count: fresh.length })
        : i18n(`calendarShare.change.${verb}`, { who, title: last.title || i18n('calendarShare.untitledEvent') }),
      {
        actionLabel: i18n('calendarShare.show'),
        onAction: () => (last.eventId && last.action !== 'removed' && state.calendarEvents.has(last.eventId)
          ? openCalendarEvent(last.eventId)
          : openCalendar({ push: true })),
      }
    );
  });

  /*
    A share turned out to be unopenable (or was cleaned up). The event
    chips carry that state, so they have to be redrawn.
  */
  window.addEventListener('yanta-space-health-changed', () => {
    hydrateCalendarStateFromVault({
      silent: true,
    });
  });

  window.addEventListener('yanta-vault-hydrated', (e) => {
    /*
      Calendar events/categories live in VaultDoc but the Calendar module may
      not be mounted yet. Remote sync can therefore update event->note links
      without triggering normal calendar UI setup.
    */
    hydrateCalendarStateFromVault({
      silent: true,
    });

    if (state.currentNoteId) {
      requestAnimationFrame(() => {
        renderCalendarNoteAttachments(state.currentNoteId);
      });
    }

    if (calendarSurfaceVisible()) {
      scheduleCalendarRender();
    }

    window.dispatchEvent(new CustomEvent('yanta-calendar-links-refreshed', {
      detail: {
        source: e.detail?.source || 'vault',
        reason: e.detail?.reason || 'vault-hydrated',
      },
    }));
  });

  window.addEventListener('yanta-note-opened', (e) => {
    const noteId = e.detail?.noteId || state.currentNoteId;

    if (!noteId) return;

    hydrateCalendarStateFromVault({
      silent: true,
    });

    requestAnimationFrame(() => {
      renderCalendarNoteAttachments(noteId);
    });
  });
}

export function setupCalendar() {
  if (initialized) return;
  initialized = true;

  installCalendarModalInputGuard();
  registerCalendarFullscreenModalRoutes();

  ensureDefaultCalendarCategory();

  if (!calendarHydrated) {
    hydrateCalendarStateFromVault();
  }

  const host = $('calendar');

  if (!host) {
    console.warn('[YANTA Calendar] #calendar host missing');
    return;
  }

  applyCalendarThemeVarsTo(host);

  fc = new fcLib.Calendar(host, {
    plugins: fcLib.FC_PLUGINS,

    locales: fcLib.CORE_FC_LOCALES,
    locale: fullCalendarLocale(getCalendarPreferences()),
    firstDay: Number(getCalendarPreferences().weekStart),
    weekNumbers: !!getCalendarPreferences().weekNumbers,
    weekNumberCalculation: 'ISO',
    weekText: fullCalendarWeekText(getCalendarPreferences()),
    eventTimeFormat: fullCalendarTimeFormat(getCalendarPreferences()),
    slotLabelFormat: fullCalendarSlotLabelFormat(getCalendarPreferences()),

    initialView: state.currentCalendarView || 'dayGridMonth',

    height: measuredCalendarHeight(),
    contentHeight: measuredCalendarHeight(),
    expandRows: true,
    stickyHeaderDates: true,
    handleWindowResize: true,
    windowResizeDelay: 80,

    nowIndicator: true,

    /*
      FullCalendar long-press selection stays enabled.
      YANTA only suppresses it after a horizontal swipe has been claimed.
    */
    selectable: true,

    /*
      Desktop:
      FullCalendar-DnD bleibt aktiv.

      Mobile:
      FullCalendar-DnD ist aus, damit keine FC-Drag-Mirror entstehen.
      Mobile-DnD läuft über YANTA custom gesture.
    */
    editable: !calendarMobile(),
    selectMirror: true,

    selectMinDistance: calendarMobile() ? 18 : 0,
    eventDragMinDistance: calendarMobile()
      ? CALENDAR_MOBILE_EVENT_DRAG_MIN_DISTANCE_PX
      : 5,

    longPressDelay: calendarMobile() ? 650 : 1000,
    selectLongPressDelay: calendarMobile() ? 650 : 1000,
    eventLongPressDelay: calendarMobile()
      ? CALENDAR_MOBILE_EVENT_LONG_PRESS_MS
      : 1000,
      

    selectAllow() {
      const t = performance.now();
      const p = calendarSwipePointer;

      if (calendarInteractiveSwipeState) return false;
      if (calendarSwipeSelectionSuppressed) return false;
      if (t < calendarSuppressSelectUntil) return false;

      /*
        Während früher Bewegung keine versehentliche Drag-Selection.
        Nach Long-Press darf FullCalendar normal selektieren.
      */
      if (
        calendarMobile() &&
        p?.pointerType === 'touch' &&
        p.mode === 'pending'
      ) {
        /*
          Frühe Bewegung soll keine versehentliche Selection starten.
          Nach Long-Press auf leerer Zelle muss FullCalendar aber wieder
          Range-Selection erlauben.
        */
        if (!p.startedOnEvent && performance.now() - p.startT >= CALENDAR_CELL_SELECT_LONG_PRESS_MS) {
          return true;
        }

        return false;
      }

      if (
        calendarMobile() &&
        p?.pointerType === 'touch' &&
        p.mode === 'cell-longpress'
      ) {
        return false;
      }

      return true;
    },

    dayMaxEvents: true,

    events(fetchInfo, successCallback) {
      const events = buildFullCalendarEventsForRange(
        fetchInfo.start,
        fetchInfo.end
      );

      successCallback(events);
      refreshCycleLayer();
    },

    eventContent: calendarEventContent,

    eventDidMount(info) {
      applyThemeToMountedEvent(info);
      bindCalendarEventDragToMarkdown(info);
    },

    dayCellDidMount(info) {
      paintCycleCell(info.el);
    },

    buttonText: {
      today: i18n('calendarWidget.today'),
      month: i18n('calendarWidget.viewLabels.month'),
      week: i18n('calendarWidget.viewLabels.week'),
      day: i18n('calendarWidget.viewLabels.day'),
      list: i18n('calendarWidget.viewLabels.list'),
    },

    headerToolbar: false,

    customButtons: {
      categories: {
        text: i18n('calendarList.title'),
        click: renderCategoriesModal,
      },

      import: {
        text: i18n('calendar.toolbar.import'),
        click: openCalendarImportPicker,
      },

      exportIcs: {
        text: i18n('calendarList.exportAllIcs'),
        click: () => {
          exportEventsAsIcs(currentEventsForCategory(null), {
            filename: 'yanta-calendar.ics',
            calendarName: 'YANTA',
          });
        },
      },
    },

    datesSet(info) {
      if (calendarTransientDayView && info.view.type === 'timeGridDay') {
        /*
          Transienter Tap-Wechsel in die Tagesansicht:
          currentCalendarView bewusst NICHT aktualisieren.
        */
      } else {
        calendarTransientDayView = false;
        state.currentCalendarView = info.view.type;
      }
      setCalendarToolbarTitle(info.view.title);
      setCalendarToolbarView(info.view.type);
      paintCycleLayer();

      invalidateCalendarSwipeCache();
      scheduleCalendarSwipePrewarm();
    },

    dateClick(info) {
      /*
        Mobile wird über YANTA pointerup gehandhabt, weil FullCalendar dateClick
        mit unserer custom Swipe-Schicht nicht zuverlässig genug ist.
        Desktop kann dateClick optional ignorieren; Select bleibt dort aktiv.
      */
      if (calendarMobile()) return;
    },

    select(info) {
      if (
        performance.now() < calendarSuppressSelectUntil ||
        calendarSwipeSelectionSuppressed ||
        calendarInteractiveSwipeState ||
        calendarSwipePointer?.mode === 'swipe' ||
        calendarSwipePointer?.mode === 'manual-scroll'
      ) {
        try {
          fc.unselect();
        } catch {}

        return;
      }

      openEventEditor(toNewEventInputFromSelect(info));

      try {
        fc.unselect();
      } catch {}
    },

    eventClick(info) {
      if (performance.now() < calendarExternalEventSuppressClickUntil) {
        info.jsEvent?.preventDefault?.();
        return;
      }
      /*
        Wenn gerade ein Swipe/Scroll geclaimed wurde, darf ein synthetischer
        Click danach nicht noch den Event-Editor öffnen.
      */
      if (
        calendarInteractiveSwipeState ||
        calendarSwipePointer?.mode === 'swipe' ||
        calendarSwipePointer?.mode === 'manual-scroll' ||
        performance.now() < calendarSuppressSelectUntil
      ) {
        info.jsEvent?.preventDefault?.();
        return;
      }

/*
        Mobil in Monats-/Wochenansicht:
        Jeder Event-Tap navigiert erst in die Tagesansicht.
        (Gespeicherte Events werden bereits im pointerup abgefangen;
        hier landen v. a. Markdown-/Holiday-/Source-Events.)
      */
        if (calendarMobileTapShouldOpenDay()) {
          info.jsEvent?.preventDefault?.();
          openCalendarDayViewAt(info.event.start || new Date());
          return;
        }
        const kind = info.event.extendedProps?.yantaKind;
        if (kind === 'markdown-event') {
        info.jsEvent?.preventDefault?.();

        const raw = info.event.extendedProps?.raw;

        if (raw?.markdownRef) {
          openEventEditor({
            ...raw,
            markdownRef: raw.markdownRef,
          });
        }

        return;
      }

      if (kind === 'holiday' || kind === 'calendar-source') {
        info.jsEvent?.preventDefault?.();

        const raw = info.event.extendedProps?.raw;
        if (raw) openReadOnlyPeek(raw, info.el);

        return;
      }

      if (kind === 'task') {
        const noteId = info.event.extendedProps?.noteId;

        if (noteId && state.notes.has(noteId)) {
          leaveCalendarSurface();
          openNote(noteId);
        }

        return;
      }

      const raw = info.event.extendedProps?.raw;

      if (raw?.recurrenceOccurrence) {
        openEventEditor(raw);
      } else {
        openEventEditor({
          id: info.event.id,
        });
      }
    },

    async eventDrop(info) {
      const kind = info.event.extendedProps?.yantaKind;

      if (kind === 'markdown-event') {
        updateMarkdownEventFromFullCalendarInfo(info);
        return;
      }

      const raw = info.event.extendedProps?.raw;
      if (!raw) return;

      if (raw.readonly || info.event.extendedProps?.readonly) {
        info.revert?.();
        return;
      }

      const patch = {
        ...raw,
        start: fcEventDateToStoredValue(info.event.start, info.event.allDay),
        end: raw.end || info.event.end
          ? fcEventEndDateToStoredValue(info.event.end, info.event.allDay)
          : null,
        allDay: info.event.allDay,
      };

      if (raw.recurrenceOccurrence) {
        const saved = await saveRecurringOccurrencePatch(raw, patch);

        if (!saved) {
          info.revert?.();
        }

        return;
      }

      putCalendarEvent(patch);
    },

    async eventResize(info) {
      const kind = info.event.extendedProps?.yantaKind;

      if (kind === 'markdown-event') {
        updateMarkdownEventFromFullCalendarInfo(info);
        return;
      }

      const raw = info.event.extendedProps?.raw;
      if (!raw) return;

      if (raw.readonly || info.event.extendedProps?.readonly) {
        info.revert?.();
        return;
      }

      const patch = {
        ...raw,
        start: fcEventDateToStoredValue(info.event.start, info.event.allDay),
        end: raw.end || info.event.end
          ? fcEventEndDateToStoredValue(info.event.end, info.event.allDay)
          : null,
        allDay: info.event.allDay,
      };

      if (raw.recurrenceOccurrence) {
        const saved = await saveRecurringOccurrencePatch(raw, patch);

        if (!saved) {
          info.revert?.();
        }

        return;
      }

      putCalendarEvent(patch);
    },

  });

  fc.render();

  ensureAllFullCalendarLocales(fc, fullCalendarLocale(getCalendarPreferences()));

  setupSmoothCalendarNavigation();
  setupCalendarSwipeNavigation();
  installDelegatedCalendarEventDrag();
  installPointerCalendarEventExternalDrag();

  applyCalendarThemeToDom();
  applyMountedCalendarEventsTheme();

  setupCalendarResizeObserver();
  resizeCalendarNow();

  requestAnimationFrame(() => {
    scheduleCalendarSwipePrewarm();
  });

  window.addEventListener('yanta-calendar-updated', () => {
    scheduleCalendarRender();
  });

  // Names and rosters arrive after the events: the author chips follow.
  for (const name of ['yanta-space-people-changed', 'yanta-own-identity-changed']) {
    window.addEventListener(name, () => {
      if (calendarSurfaceVisible()) scheduleCalendarRender();
    });
  }

  window.addEventListener('yanta-vault-hydrated', (e) => {
    hydrateCalendarStateFromVault({
      silent: true,
    });

    if (calendarSurfaceVisible()) {
      scheduleCalendarRender();
    }

    if (state.currentNoteId) {
      requestAnimationFrame(() => {
        renderCalendarNoteAttachments(state.currentNoteId);
      });
    }
  });

  window.addEventListener('yanta-note-updated', (e) => {
    scheduleCalendarRender();

    const noteId = e.detail?.noteId;

    if (noteId && noteId === state.currentNoteId) {
      requestAnimationFrame(() => {
        renderCalendarNoteAttachments(noteId);
      });
    }
  });

  window.addEventListener('yanta-preview-rendered', () => {
    scheduleCalendarRender();
  });

  window.addEventListener('yanta-calendar-markdown-changed', () => {
    scheduleCalendarRender();
  });

  window.addEventListener('yanta-calendar-preferences-changed', () => {
    applyCalendarPreferencesToFullCalendar();
  });
}

// ============================================================
// ZIP export integration
// ============================================================

export function exportCalendarZipEntries(enc = new TextEncoder()) {
  const events = [...state.calendarEvents.values()];
  const categories = [...state.calendarCategories.values()];

  const entries = [];

  entries.push({
    path: 'calendar/events.calendar.json',
    data: enc.encode(JSON.stringify({
      yantaCalendar: 1,
      exported: new Date().toISOString(),
      categories,
      events,
    }, null, 2)),
  });

  entries.push({
    path: 'calendar/yanta-calendar.ics',
    data: enc.encode(eventsToIcs(events, {
      calendarName: 'YANTA',
    })),
  });

  for (const cat of categories) {
    const catEvents = events.filter((ev) => ev.categoryId === cat.id);

    entries.push({
      path: `calendar/categories/${safeFilename(cat.name || cat.id)}.ics`,
      data: enc.encode(eventsToIcs(catEvents, {
        calendarName: cat.name || 'YANTA',
      })),
    });
  }

  return entries;
}
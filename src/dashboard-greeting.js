// ============================================================
// YANTA Dashboard — personal greeting
//
// Replaces the static "Notes" title on the dashboard root with a
// time-aware greeting. The name comes from the user's own setting;
// without one, nameless variants are used. One greeting is picked per session so
// the title doesn't shuffle on every re-render.
// ============================================================

import { store } from './core.js';
import { yantaPrompt } from './dialogs.js';
import { getLocale, t, tList } from './i18n/index.js';

// The greetings live in the locale catalogs (src/i18n/locales/greeting/):
// each language has its own lists, with its own wordplay. "{name}" is
// optional in every entry; without a known name the name segment is
// stripped, punctuation intact.

// Only the greeting uses it; other people see the account's address.
const DISPLAY_NAME_SETTING = 'user.displayName';
const readName = async () => String(await store.settings.get(DISPLAY_NAME_SETTING, '') || '').trim();

const WEEKDAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function timeOfDayKey(hour) {
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 13) return 'midday';
  if (hour >= 13 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'night';
}

function localWeekday(date) {
  try {
    return date.toLocaleDateString(getLocale(), { weekday: 'long' });
  } catch {
    return date.toLocaleDateString('en-US', { weekday: 'long' });
  }
}

function fillName(template, name) {
  if (name) {
    return template.replace('{name}', name);
  }

  // Strip the name segment but keep trailing punctuation:
  // "Back at it, {name}" -> "Back at it" · "…oil, {name}?" -> "…oil?"
  return template
    // Japanese: "…、{name}さん" loses the honorific along with the name.
    .replace(/[,、\s]*\{name\}(さん)?/, '')
    .replace(/\s+([?!.])/, '$1');
}

// One template per session; the resolved name may still arrive async.
let sessionTemplate = '';

function pickTemplate() {
  if (sessionTemplate) return sessionTemplate;

  const now = new Date();

  const pool = [
    ...tList(`greeting.${timeOfDayKey(now.getHours())}`),
    ...tList('greeting.generic'),
    ...tList('greeting.puns'),
    ...tList('greeting.weekdayGeneric'),
    ...tList(`greeting.${WEEKDAY_KEYS[now.getDay()]}`),
  ];

  if (!pool.length) return 'YANTA';

  sessionTemplate = pool[Math.floor(Math.random() * pool.length)]
    .replaceAll('{weekday}', localWeekday(now));

  return sessionTemplate;
}

let cachedGreeting = '';
let lastOnUpdate = null;

function refreshGreeting() {
  const template = pickTemplate();

  readName()
    .then((name) => {
      const next = fillName(template, name);

      if (next !== cachedGreeting) {
        cachedGreeting = next;
        lastOnUpdate?.(next);
      }
    })
    .catch(() => {});
}

/**
 * Synchronous accessor for render paths: returns the last resolved
 * greeting immediately (a nameless one on first call) and refreshes
 * it in the background via onUpdate.
 */
export function currentGreeting({ onUpdate = null } = {}) {
  const template = pickTemplate();

  if (!cachedGreeting) {
    cachedGreeting = fillName(template, '');
  }

  if (onUpdate) lastOnUpdate = onUpdate;

  refreshGreeting();

  return cachedGreeting;
}

/**
 * Let the user pick the name greetings address them by.
 * Returns true when the setting changed.
 */
export async function editGreetingDisplayName() {
  const current = await readName();
  const next = await yantaPrompt({
    title: t('dashboard.displayName.title'),
    message: t('dashboard.displayName.message'),
    label: t('dashboard.displayName.label'),
    initial: current,
    placeholder: t('dashboard.displayName.placeholder'),
  });
  if (next === null || String(next).trim() === current) return false;
  await store.settings.set(DISPLAY_NAME_SETTING, String(next).trim());

  // Re-resolve with the new name on the next render.
  cachedGreeting = '';

  return true;
}

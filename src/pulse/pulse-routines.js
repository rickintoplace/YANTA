// ============================================================
// YANTA Pulse — the routine model
//
// A routine is a Skill note carrying a `pulse:` frontmatter block.
// There is deliberately no separate routine store: routines inherit
// E2E sync, versioning, the tree UI and skill_manage for free, and
// YANTA AI can author one with the tools it already has.
//
//   ---
//   name: morning-brief
//   description: Weekday overview before the first meeting
//   pulse:
//     when: "0 7 * * 1-5"
//     on: [calendar-soon]
//     output: [inbox, journal]
//     tools: read
//     cooldown: 4h
//     maxPerDay: 2
//     check: "a meeting today needs preparation"
//     rank: true
//   ---
//
// `check` and `rank` call a decision model (see pulse-decider.js): one
// asks before the run whether the sensor data matches a condition, the
// other grades the finished card and sends minor ones to the journal.
// ============================================================

import { state, store } from '../core.js';

import { destroyNoteDoc } from '../yjs.js';
import { renderTree } from '../tree.js';

import {
  ensureAiBrain,
  AI_BRAIN_IDS,
  isAiBrainNote,
  writeBrainNote,
} from '../ai/brain.js';

import {
  parseSkillFrontmatter,
  listInstalledSkills,
} from '../ai/skills.js';

import {
  PULSE_EVENTS,
  PULSE_OUTPUTS,
  PULSE_TOOL_PROFILES,
  PULSE_TOOL_PROFILE_ORDER,
} from './pulse-config.js';

import { parseDuration } from './pulse-schedule.js';
// Imported as i18n: describeTrigger() and friends take a `t` parameter.
import { t as i18n } from '../i18n/index.js';

const VALID_EVENTS = new Set(Object.values(PULSE_EVENTS));
const VALID_OUTPUTS = new Set(Object.values(PULSE_OUTPUTS));

const DEFAULT_COOLDOWN_MS = 30 * 60 * 1000;
const MIN_COOLDOWN_MS = 5 * 60 * 1000;
const DEFAULT_MAX_PER_DAY = 4;
const DEFAULT_CHECK_MIN = 0.5;
const DEFAULT_INBOX_MIN = 2;

// ---------------- frontmatter -------------------------------------

/**
 * Reads the indented block under `key:` out of raw frontmatter.
 * Deliberately not a YAML parser — the schema is one level deep and a
 * predictable subset beats a dependency plus surprising coercions.
 */
function readIndentedBlock(rawFrontmatter, key) {
  const lines = String(rawFrontmatter || '').split('\n');
  const start = lines.findIndex((line) => new RegExp(`^${key}\\s*:\\s*$`).test(line));

  if (start < 0) return null;

  const out = {};

  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) break;

    const m = /^\s+([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].trim();
  }

  return out;
}

function coerceBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return !/^(false|0|no|off)$/i.test(String(value).trim());
}

function coerceList(value) {
  const raw = String(value ?? '').trim();

  if (!raw) return [];

  return raw
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((part) => part.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

function stripQuotes(value) {
  return String(value ?? '').trim().replace(/^["']|["']$/g, '');
}

function clampNumber(value, min, max, fallback) {
  const n = Number(stripQuotes(value));
  if (value === undefined || stripQuotes(value) === '' || !Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function decisionQuestion(value) {
  const raw = stripQuotes(value);
  if (!raw || /^(false|0|no|off)$/i.test(raw)) return '';
  if (/^(true|yes|on)$/i.test(raw)) return true;
  return raw.slice(0, 400);
}

// ---------------- model -------------------------------------------

/**
 * Builds a routine from a skill's markdown, or null when the skill
 * carries no `pulse:` block. `invalid` collects human-readable reasons
 * a routine will never fire, so the settings UI can explain itself
 * instead of silently doing nothing.
 */
export function routineFromSkill(skill, markdown = skill?.markdown || '') {
  const parsed = parseSkillFrontmatter(markdown);
  const block = readIndentedBlock(parsed.rawFrontmatter, 'pulse');

  if (!block) return null;

  const invalid = [];

  const when = stripQuotes(block.when);
  const events = coerceList(block.on).filter((name) => {
    if (VALID_EVENTS.has(name)) return true;
    // Trigger of the retired chat: older routines may still name it.
    if (name === 'chat-unread') return false;
    invalid.push(i18n('pulse.invalid.unknownTrigger', { name }));
    return false;
  });

  if (!when && !events.length) {
    invalid.push(i18n('pulse.invalid.noSchedule'));
  }

  const outputs = coerceList(block.output).filter((name) => {
    if (VALID_OUTPUTS.has(name)) return true;
    invalid.push(i18n('pulse.invalid.unknownOutput', { name }));
    return false;
  });

  const requestedProfile = String(block.tools || '').trim().toLowerCase();

  if (requestedProfile && !PULSE_TOOL_PROFILE_ORDER.includes(requestedProfile)) {
    invalid.push(i18n('pulse.invalid.unknownToolProfile', { name: requestedProfile }));
  }

  const cooldownMs = block.cooldown
    ? Math.max(MIN_COOLDOWN_MS, parseDuration(block.cooldown) || DEFAULT_COOLDOWN_MS)
    : DEFAULT_COOLDOWN_MS;

  const maxPerDay = Math.max(1, Math.min(24, Number(block.maxPerDay) || DEFAULT_MAX_PER_DAY));

  const check = decisionQuestion(block.check);
  const rank = decisionQuestion(block.rank);

  if (check && !events.length) {
    invalid.push(i18n('pulse.invalid.checkWithoutTriggers'));
  }

  return {
    name: skill.name,
    noteId: skill.noteId,
    title: skill.title || `Skill: ${skill.name}`,
    description: skill.description || '',
    created: Number(skill.created || 0),
    markdown,

    enabled: coerceBool(block.enabled, true),
    when,
    events,
    outputs: outputs.length ? outputs : [PULSE_OUTPUTS.INBOX],
    toolProfile: PULSE_TOOL_PROFILE_ORDER.includes(requestedProfile)
      ? requestedProfile
      : PULSE_TOOL_PROFILES.READ,
    notify: coerceBool(block.notify, true),
    respectQuietHours: coerceBool(block.quietHours, true),
    // Empty means "follow the app language" — resolved at run time.
    language: stripQuotes(block.language),
    cooldownMs,
    maxPerDay,
    // '' = off, true = the default question, else the user's own wording.
    check,
    checkMin: clampNumber(block.checkMin, 0, 1, DEFAULT_CHECK_MIN),
    rank,
    inboxMin: clampNumber(block.inboxMin, 0, 3, DEFAULT_INBOX_MIN),
    invalid,
  };
}

/**
 * Every routine in the vault, including disabled and invalid ones.
 *
 * Deduplicated by name, oldest note wins. Two devices that seeded the
 * starters before the vault finished hydrating each created their own
 * copy; without this the list shows both and a toggle only ever
 * reaches one of them, so the switch appears not to work.
 */
export async function listRoutines() {
  await ensureAiBrain();

  const skills = await listInstalledSkills({ includeMarkdown: true });
  const byName = new Map();

  for (const skill of skills) {
    const routine = routineFromSkill(skill);
    if (!routine) continue;

    const existing = byName.get(routine.name);

    if (!existing || (routine.created || 0) < (existing.created || 0)) {
      byName.set(routine.name, routine);
    }
  }

  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Routine notes shadowed by an older note of the same name. Surfaced so
 * the overview can offer to clean them up — they are user-visible notes,
 * so they are never deleted behind the user's back.
 */
export async function findDuplicateRoutineNotes() {
  await ensureAiBrain();

  const skills = await listInstalledSkills({ includeMarkdown: true });
  const seen = new Map();
  const duplicates = [];

  for (const skill of skills) {
    const routine = routineFromSkill(skill);
    if (!routine) continue;

    const existing = seen.get(routine.name);

    if (!existing) {
      seen.set(routine.name, routine);
      continue;
    }

    const [keep, drop] = (routine.created || 0) < (existing.created || 0)
      ? [routine, existing]
      : [existing, routine];

    seen.set(routine.name, keep);
    duplicates.push(drop);
  }

  return duplicates;
}

export async function getRoutine(name) {
  const clean = String(name || '').trim().toLowerCase();
  const routines = await listRoutines();

  return routines.find((routine) => routine.name === clean) || null;
}

// ---------------- mutation ----------------------------------------

/**
 * Rewrites one key inside the `pulse:` block, preserving everything
 * else in the note. Used by the Inbox "pause this routine" action, so
 * a user can silence a noisy routine from the card that annoyed them.
 */
export function patchPulseBlock(markdown, key, value) {
  const parsed = parseSkillFrontmatter(markdown);

  if (!parsed.rawFrontmatter) return markdown;

  const lines = parsed.rawFrontmatter.split('\n');
  const start = lines.findIndex((line) => /^pulse\s*:\s*$/.test(line));

  if (start < 0) return markdown;

  let end = start + 1;
  while (end < lines.length && (!lines[end].trim() || /^\s/.test(lines[end]))) end++;

  const indent = /^(\s+)/.exec(lines[start + 1] || '  ')?.[1] || '  ';
  const existing = lines
    .slice(start + 1, end)
    .findIndex((line) => new RegExp(`^\\s+${key}\\s*:`).test(line));

  const entry = `${indent}${key}: ${value}`;

  if (existing >= 0) lines[start + 1 + existing] = entry;
  else lines.splice(end, 0, entry);

  return markdown.replace(parsed.rawFrontmatter, lines.join('\n'));
}

/**
 * Deletes the shadowed copies found by findDuplicateRoutineNotes. Only
 * ever called from an explicit user action — these are notes in the
 * tree, and the older copy of each name is always the one kept.
 */
export async function removeDuplicateRoutineNotes() {
  const duplicates = await findDuplicateRoutineNotes();

  for (const routine of duplicates) {
    state.notes.delete(routine.noteId);
    state.searchIndex.delete(routine.noteId);

    await store.notes.del(routine.noteId).catch(() => {});
    await destroyNoteDoc(routine.noteId).catch(() => {});
  }

  if (duplicates.length) {
    renderTree();

    window.dispatchEvent(new CustomEvent('yanta-pulse-routines-changed', {
      detail: { removedDuplicates: duplicates.length },
    }));
  }

  return duplicates.length;
}

export async function setRoutineEnabled(name, enabled) {
  const routine = await getRoutine(name);

  if (!routine) throw new Error(`Routine not found: ${name}`);

  await writeBrainNote({
    noteId: routine.noteId,
    body: patchPulseBlock(routine.markdown, 'enabled', enabled ? 'true' : 'false'),
    mode: 'replace',
    target: 'skill',
  });

  window.dispatchEvent(new CustomEvent('yanta-pulse-routines-changed', {
    detail: { name: routine.name, enabled: !!enabled },
  }));

  return { ok: true, name: routine.name, enabled: !!enabled };
}

/** True when the note is a Skill note (routines live in AI Brain / Skills). */
export function isRoutineNote(noteId) {
  const note = state.notes.get(String(noteId || ''));

  return !!note &&
    isAiBrainNote(note) &&
    note.folderId === AI_BRAIN_IDS.skillsFolder;
}

/**
 * Plain-English restatement of a routine's trigger. The settings and
 * Inbox UIs show this instead of cron syntax — the markdown stays the
 * power-user surface, this is the one everyone else reads.
 */
export function describeTrigger(routine, { t }) {
  const parts = [];

  if (routine.when) {
    parts.push(describeWhen(routine.when, { t }));
  }

  for (const event of routine.events) {
    parts.push(t(`pulse.events.${camel(event)}`));
  }

  return parts.filter(Boolean).join(' · ');
}

function camel(value) {
  return String(value).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function describeWhen(when, { t }) {
  const interval = parseDuration(when);

  if (interval) {
    return t('pulse.trigger.every', { duration: when });
  }

  const fields = String(when).trim().split(/\s+/);

  if (fields.length !== 5) return when;

  const [minute, hour, dom, month, dow] = fields;

  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour)) return when;

  const time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

  if (dom === '*' && month === '*' && dow === '*') {
    return t('pulse.trigger.daily', { time });
  }

  if (dow === '1-5') {
    return t('pulse.trigger.weekdays', { time });
  }

  if (/^\d$/.test(dow)) {
    return t('pulse.trigger.weekly', {
      day: t(`pulse.weekday.${WEEKDAY_KEYS[Number(dow) % 7]}`),
      time,
    });
  }

  return t('pulse.trigger.at', { time });
}

// ============================================================
// YANTA — Floating Quick Create settings
//
// Free interactive bubble layout with automatic minimum-distance
// constraint. Runtime still receives simple { id, label, icon, x, y }.
// ============================================================

import {
  normalizeLucideName,
} from './core.js';

import { isChatEnabled } from './chat/chat-enabled.js';
import { t } from './i18n/index.js';

export const FLOATING_CREATE_SETTINGS_KEY = 'yanta.floatingCreate.v2';

export const FLOATING_CREATE_MIN_DISTANCE = 58;

// Trigger icon morphs — implementations live in floating-create-icons.js,
// keyed by these ids. This list is the canonical set for validation.
export const FLOATING_CREATE_ICON_STYLES = Object.freeze(['bubbles', 'loader', 'gamepad']);

export const DEFAULT_FLOATING_CREATE_ICON_STYLE = 'bubbles';

export const FLOATING_CREATE_BOUNDS = Object.freeze({
  minX: -260,
  maxX: 34,
  minY: -300,
  maxY: 18,
});

export const FLOATING_CREATE_ACTION_CATALOG = [
  {
    id: 'capture',
    defaultLabel: 'Quick capture',
    labelKey: 'floatingCreate.action.capture',
    defaultIcon: 'zap',
  },
  {
    id: 'note',
    defaultLabel: 'New note',
    labelKey: 'floatingCreate.action.note',
    defaultIcon: 'file-text',
  },
  {
    id: 'folder',
    defaultLabel: 'New folder',
    labelKey: 'floatingCreate.action.folder',
    defaultIcon: 'folder-plus',
  },
  {
    id: 'list',
    defaultLabel: 'New checklist',
    labelKey: 'floatingCreate.action.list',
    defaultIcon: 'list-checks',
  },
  {
    id: 'drawing',
    defaultLabel: 'New drawing',
    labelKey: 'floatingCreate.action.drawing',
    defaultIcon: 'line-squiggle',
  },
  {
    id: 'image',
    defaultLabel: 'New image',
    labelKey: 'floatingCreate.action.image',
    defaultIcon: 'image',
  },
  {
    id: 'event',
    defaultLabel: 'New event',
    labelKey: 'floatingCreate.action.event',
    defaultIcon: 'calendar-plus',
  },
  {
    id: 'recipe',
    defaultLabel: 'Import recipe',
    labelKey: 'floatingCreate.action.recipe',
    defaultIcon: 'chef-hat',
  },
  {
    id: 'rss',
    defaultLabel: 'Sources',
    labelKey: 'floatingCreate.action.rss',
    defaultIcon: 'rss',
  },
  {
    id: 'ai',
    defaultLabel: 'AI',
    labelKey: 'floatingCreate.action.ai',
    defaultIcon: 'bot',
  },
  /*
    Chat omitted while chat is off — see chat/chat-enabled.js. The catalog
    is the single source: normalizeFloatingCreateSettings() filters stored
    actions against it, so a button someone had enabled disappears too
    rather than becoming a dead tap target.
  */
  ...(isChatEnabled() ? [{
    id: 'chat',
    defaultLabel: 'Chat',
    labelKey: 'floatingCreate.action.chat',
    defaultIcon: 'messages-square',
  }] : []),
];

export const DEFAULT_FLOATING_CREATE_SETTINGS = {
  version: 2,
  minDistance: 58,
  iconStyle: DEFAULT_FLOATING_CREATE_ICON_STYLE,
  actions: [
    {
      id: 'note',
      enabled: true,
      label: 'New note',
      icon: 'file-text',
      x: -68,
      y: -19,
      order: 0,
    },
    {
      id: 'list',
      enabled: true,
      label: 'New checklist',
      icon: 'list-checks',
      x: -119,
      y: -53,
      order: 1,
    },
    {
      id: 'drawing',
      enabled: true,
      label: 'New drawing',
      icon: 'line-squiggle',
      x: -140,
      y: -111,
      order: 2,
    },
    {
      id: 'event',
      enabled: true,
      label: 'New event',
      icon: 'calendar-plus',
      x: -137,
      y: -176,
      order: 3,
    },
    {
      id: 'ai',
      enabled: true,
      label: 'AI',
      icon: 'bot',
      x: 0,
      y: -73,
      order: 4,
    },
    {
      id: 'chat',
      enabled: true,
      label: 'Chat',
      icon: 'messages-square',
      x: -63,
      y: -135,
      order: 8,
    },
    {
      id: 'capture',
      enabled: true,
      label: 'Quick capture',
      icon: 'zap',
      x: -6,
      y: -160,
      order: 9,
    },
    {
      id: 'folder',
      enabled: false,
      label: 'New folder',
      icon: 'folder-plus',
      x: -136,
      y: -24,
      order: 5,
    },
    {
      id: 'image',
      enabled: false,
      label: 'New image',
      icon: 'image',
      x: -214,
      y: -96,
      order: 6,
    },
    {
      id: 'recipe',
      enabled: false,
      label: 'Import recipe',
      icon: 'chef-hat',
      x: -212,
      y: -30,
      order: 10,
    },
    {
      id: 'rss',
      enabled: false,
      label: 'Sources',
      icon: 'rss',
      x: -204,
      y: -166,
      order: 7,
    },
  ],
};

function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function cloneJson(value) {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value ?? null));
  }
}

function numberOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

/*
  Action labels. `defaultLabel` is the stored default (English, and what
  older builds wrote into localStorage), so it doubles as the "not renamed"
  marker: a stored label equal to it — or empty — shows the catalog label
  in the app language, resolved at render time. Anything else is the user's
  own name for the action and wins.
*/
export function floatingCreateDefaultLabel(actionId) {
  const cat = FLOATING_CREATE_ACTION_CATALOG.find((a) => a.id === actionId);
  if (!cat) return String(actionId || '');
  const label = t(cat.labelKey);
  return label === cat.labelKey ? cat.defaultLabel : label;
}

export function isCustomFloatingCreateLabel(actionId, label) {
  const value = String(label || '').trim();
  if (!value) return false;
  const cat = FLOATING_CREATE_ACTION_CATALOG.find((a) => a.id === actionId);
  if (!cat) return true;
  return value !== cat.defaultLabel && value !== floatingCreateDefaultLabel(actionId);
}

export function floatingCreateActionLabel(action) {
  return isCustomFloatingCreateLabel(action?.id, action?.label)
    ? String(action.label).trim()
    : floatingCreateDefaultLabel(action?.id);
}

/*
  What to store for a label typed in Settings: the default marker when it
  is empty or just the app-language default, so the action keeps following
  the language; the typed text otherwise.
*/
export function floatingCreateLabelToStore(actionId, label) {
  if (isCustomFloatingCreateLabel(actionId, label)) return String(label).trim();
  const cat = FLOATING_CREATE_ACTION_CATALOG.find((a) => a.id === actionId);
  return cat ? cat.defaultLabel : String(actionId || '');
}

function catalogById() {
  return new Map(FLOATING_CREATE_ACTION_CATALOG.map((a) => [a.id, a]));
}

function defaultById() {
  return new Map(DEFAULT_FLOATING_CREATE_SETTINGS.actions.map((a) => [a.id, a]));
}

function normalizedOrder(actions) {
  return [...actions]
    .sort((a, b) =>
      Number(a.order || 0) - Number(b.order || 0) ||
      String(a.label || '').localeCompare(String(b.label || ''))
    )
    .map((a, index) => ({
      ...a,
      order: index,
    }));
}

function deterministicAngle(id) {
  let h = 2166136261;

  for (let i = 0; i < String(id || '').length; i++) {
    h ^= String(id).charCodeAt(i);
    h = Math.imul(h, 16777619);
  }

  return ((h >>> 0) / 4294967295) * Math.PI * 2;
}

function distance(a, b) {
  return Math.hypot(
    Number(a.x || 0) - Number(b.x || 0),
    Number(a.y || 0) - Number(b.y || 0)
  );
}

function clampPoint(point, bounds = FLOATING_CREATE_BOUNDS) {
  return {
    x: clamp(Number(point.x || 0), bounds.minX, bounds.maxX),
    y: clamp(Number(point.y || 0), bounds.minY, bounds.maxY),
  };
}

export function constrainFloatingCreateLayout(actions, {
  activeId = '',
  candidate = null,
  minDistance = FLOATING_CREATE_MIN_DISTANCE,
  bounds = FLOATING_CREATE_BOUNDS,
  iterations = 22,
} = {}) {
  const next = actions.map((a) => ({ ...a }));

  const enabled = next.filter((a) => a.enabled !== false);

  for (const a of enabled) {
    const p = clampPoint(a, bounds);
    a.x = p.x;
    a.y = p.y;
  }

  const active = activeId
    ? enabled.find((a) => a.id === activeId)
    : null;

  if (active && candidate) {
    const p = clampPoint(candidate, bounds);
    active.x = p.x;
    active.y = p.y;
  }

  for (let iter = 0; iter < iterations; iter++) {
    let changed = false;

    for (let i = 0; i < enabled.length; i++) {
      for (let j = i + 1; j < enabled.length; j++) {
        const a = enabled[i];
        const b = enabled[j];

        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);

        if (d < 0.001) {
          const angle = deterministicAngle(`${a.id}:${b.id}:${iter}`);
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          d = 1;
        }

        if (d >= minDistance) continue;

        const overlap = minDistance - d;
        const nx = dx / d;
        const ny = dy / d;

        const aFixed = active && a.id === active.id;
        const bFixed = active && b.id === active.id;

        let moveA = 0.5;
        let moveB = 0.5;

        if (aFixed && !bFixed) {
          moveA = 0;
          moveB = 1;
        } else if (bFixed && !aFixed) {
          moveA = 1;
          moveB = 0;
        }

        if (!aFixed) {
          a.x -= nx * overlap * moveA;
          a.y -= ny * overlap * moveA;

          const p = clampPoint(a, bounds);
          a.x = p.x;
          a.y = p.y;
        }

        if (!bFixed) {
          b.x += nx * overlap * moveB;
          b.y += ny * overlap * moveB;

          const p = clampPoint(b, bounds);
          b.x = p.x;
          b.y = p.y;
        }

        changed = true;
      }
    }

    if (!changed) break;
  }

  return next.map((a) => ({
    ...a,
    x: Math.round(numberOr(a.x, 0)),
    y: Math.round(numberOr(a.y, 0)),
  }));
}

export function suggestFloatingCreatePosition(actions, {
  minDistance = FLOATING_CREATE_MIN_DISTANCE,
  bounds = FLOATING_CREATE_BOUNDS,
} = {}) {
  const enabled = actions
    .filter((a) => a.enabled !== false)
    .map((a) => clampPoint(a, bounds));

  let best = { x: -76, y: 0 };
  let bestScore = -Infinity;

  const radii = [76, 112, 148, 184, 220, 256, 292];

  const degrees = [
    180, 195, 210, 225, 240, 255, 270, 285,
    168, 202, 236, 270, 304,
  ];

  for (const r of radii) {
    for (const deg of degrees) {
      const angle = (deg * Math.PI) / 180;

      const raw = {
        x: Math.cos(angle) * r,
        y: Math.sin(angle) * r,
      };

      const p = clampPoint(raw, bounds);

      const minD = enabled.length
        ? Math.min(...enabled.map((a) => distance(a, p)))
        : Infinity;

      const boundsPenalty =
        Math.abs(raw.x - p.x) +
        Math.abs(raw.y - p.y);

      const upwardPreference = -Math.abs(p.y + 150) * 0.05;
      const leftPreference = -Math.abs(p.x + 120) * 0.035;

      const score =
        minD -
        boundsPenalty * 1.8 +
        upwardPreference +
        leftPreference;

      if (score > bestScore) {
        bestScore = score;
        best = p;
      }

      if (minD >= minDistance && boundsPenalty === 0) {
        return {
          x: Math.round(p.x),
          y: Math.round(p.y),
        };
      }
    }
  }

  return {
    x: Math.round(best.x),
    y: Math.round(best.y),
  };
}

export function normalizeFloatingCreateSettings(raw = {}) {
  const catalog = catalogById();
  const defaults = defaultById();

  const rawActions = Array.isArray(raw.actions)
    ? raw.actions
    : [];

  const rawById = new Map();

  for (const action of rawActions) {
    if (!action || !catalog.has(action.id)) continue;
    rawById.set(action.id, action);
  }

  let actions = [];

  for (let i = 0; i < FLOATING_CREATE_ACTION_CATALOG.length; i++) {
    const cat = FLOATING_CREATE_ACTION_CATALOG[i];
    const saved = rawById.get(cat.id) || {};
    const def = defaults.get(cat.id) || {};

    actions.push({
      id: cat.id,
      enabled: Object.prototype.hasOwnProperty.call(saved, 'enabled')
        ? saved.enabled !== false
        : def.enabled !== false,
      label: typeof saved.label === 'string' && saved.label.trim()
        ? saved.label.trim()
        : cat.defaultLabel,
      icon: normalizeLucideName(saved.icon || cat.defaultIcon),
      x: numberOr(saved.x, def.x ?? -76),
      y: numberOr(saved.y, def.y ?? 0),
      order: numberOr(saved.order, def.order ?? i),
    });
  }

  actions = normalizedOrder(actions);

  actions = constrainFloatingCreateLayout(actions, {
    minDistance: numberOr(raw.minDistance, FLOATING_CREATE_MIN_DISTANCE),
  });

  return {
    version: 2,
    // The round button itself; off for people who never use it.
    visible: raw.visible !== false,
    minDistance: numberOr(raw.minDistance, FLOATING_CREATE_MIN_DISTANCE),
    iconStyle: FLOATING_CREATE_ICON_STYLES.includes(raw.iconStyle)
      ? raw.iconStyle
      : DEFAULT_FLOATING_CREATE_ICON_STYLE,
    actions,
  };
}

export function getFloatingCreateSettings() {
  const raw = localStorage.getItem(FLOATING_CREATE_SETTINGS_KEY);

  return normalizeFloatingCreateSettings(
    raw
      ? safeJsonParse(raw, DEFAULT_FLOATING_CREATE_SETTINGS)
      : DEFAULT_FLOATING_CREATE_SETTINGS
  );
}

export function saveFloatingCreateSettings(next) {
  const clean = normalizeFloatingCreateSettings(next);

  localStorage.setItem(
    FLOATING_CREATE_SETTINGS_KEY,
    JSON.stringify(clean)
  );

  window.dispatchEvent(new CustomEvent('yanta-floating-create-settings-changed', {
    detail: cloneJson(clean),
  }));

  return clean;
}

export function resetFloatingCreateSettings() {
  return saveFloatingCreateSettings(DEFAULT_FLOATING_CREATE_SETTINGS);
}

export function floatingCreateActionsForRuntime(settings = getFloatingCreateSettings()) {
  return normalizeFloatingCreateSettings(settings)
    .actions
    .filter((a) => a.enabled !== false)
    .sort((a, b) => a.order - b.order)
    .map((a) => ({
      id: a.id,
      label: floatingCreateActionLabel(a),
      icon: normalizeLucideName(a.icon),
      x: Math.round(a.x),
      y: Math.round(a.y),
    }));
}
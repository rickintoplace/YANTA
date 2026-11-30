// ============================================================
// YANTA — "Zutaten-Gedächtnis": the foods the user picked
//
// When the user says "Mandelmus (hell)" is BLS entry H… — or that a line
// should not count — every recipe on every device asks no more. Picks
// are keyed by the normalized ingredient name and hold a food code (or
// "-" for "don't count"): { c, u } = code, time of the pick.
//
// They live in a Y.Map on one system note, like the Sources state
// (rss-item-sync.js): two devices picking different ingredients at the
// same time both keep theirs, and the vault stays small.
// ============================================================

import { state, store } from '../../core.js';
import { getNoteDoc } from '../../yjs.js';
import { ensureAiBrain, AI_BRAIN_IDS } from '../../ai/brain.js';
import { normalizeForTable as memoryKey } from './units.js';

export const INGREDIENT_MEMORY_NOTE_ID = 'system_recipe_ingredients';
const ORIGIN = 'yanta-ingredient-memory';

const BODY = `# Ingredients

The foods you picked for recipe ingredients, so nutrients are counted the
same way in every recipe and on every device.

Editing this text does nothing.
`;

let ensured = null;

function ensureNote() {
  if (ensured) return ensured;

  ensured = (async () => {
    await ensureAiBrain();
    const existing = state.notes.get(INGREDIENT_MEMORY_NOTE_ID);
    if (!existing) {
      const note = {
        id: INGREDIENT_MEMORY_NOTE_ID,
        title: 'Recipe ingredients',
        type: 'markdown',
        folderId: AI_BRAIN_IDS.rootFolder,
        tags: ['ai-brain', 'recipes'],
        pinned: false,
        icon: 'chef-hat',
        color: '#f97316',
        created: Date.now(),
        updated: Date.now(),
        system: true,
        aiBrain: true,
        dashboardHidden: true,
        hiddenFromDashboard: true,
      };
      state.notes.set(note.id, note);
      await store.notes.put(note);
    }

    const entry = getNoteDoc(INGREDIENT_MEMORY_NOTE_ID);
    await entry.ready;
    const text = entry.doc.getText('markdown');
    if (text.length === 0) text.insert(0, BODY);

    const map = entry.doc.getMap('picks');
    map.observe((event) => {
      if (event.transaction.origin !== ORIGIN) notify();
    });
    return { doc: entry.doc, map };
  })().catch((err) => {
    ensured = null;
    throw err;
  });

  return ensured;
}

const listeners = new Set();
let version = 0;

function notify() {
  version++;
  for (const fn of listeners) {
    try {
      fn();
    } catch {}
  }
}

/** Changes from this or another device. Returns an unsubscribe. */
export function onIngredientMemoryChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function ingredientMemoryVersion() {
  return version;
}

/** { [memoryKey]: code } */
export async function readIngredientMemory() {
  try {
    const { map } = await ensureNote();
    const out = {};
    for (const [key, rec] of map) if (rec?.c) out[key] = String(rec.c);
    return out;
  } catch (err) {
    console.warn('[YANTA Recipes] ingredient memory unavailable', err);
    return {};
  }
}

/** code: a food code, "-" (don't count) or null (forget the pick). */
export async function rememberIngredient(name, code) {
  const key = memoryKey(name);
  if (!key) return;
  const { doc, map } = await ensureNote();
  doc.transact(() => {
    if (code) map.set(key, { c: String(code), u: Date.now() });
    else map.delete(key);
  }, ORIGIN);

  const note = state.notes.get(INGREDIENT_MEMORY_NOTE_ID);
  if (note) {
    note.updated = Date.now();
    store.notes.put(note).catch(() => {});
  }
  notify();
}

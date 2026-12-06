// ============================================================
// YANTA — how much of a recipe the user is cooking right now
//
// One factor per note ("× 1.5" = 18 instead of 12 Lebkuchen). It is a way
// of looking at the recipe, not an edit: nothing goes into the note. It
// stays on this device for half a day — long enough to survive the phone
// locking while the dough rests, short enough that the recipe is back to
// its own amounts the next time.
// ============================================================

const KEY = 'yanta.recipes.scale';
const TTL_MS = 12 * 60 * 60 * 1000;

let cache = null;
const listeners = new Set();

function load() {
  if (cache) return cache;
  cache = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    const now = Date.now();
    for (const [id, rec] of Object.entries(raw || {})) {
      if (rec && rec.f > 0 && now - Number(rec.at || 0) < TTL_MS) cache[id] = rec;
    }
  } catch {}
  return cache;
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(cache || {}));
  } catch {}
}

/** The factor for a note; 1 when it is shown as written. */
export function recipeScale(noteId) {
  if (!noteId) return 1;
  return load()[noteId]?.f || 1;
}

export function setRecipeScale(noteId, factor) {
  if (!noteId) return;
  const f = Number(factor);
  const all = load();
  if (!(f > 0) || Math.abs(f - 1) < 1e-9) delete all[noteId];
  else all[noteId] = { f, at: Date.now() };
  save();
  for (const fn of listeners) {
    try {
      fn(noteId);
    } catch {}
  }
}

/** Changes from the stepper (in the editor or the preview). */
export function onRecipeScaleChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ============================================================
// YANTA — which folder is the Recipes folder (cheap, synchronous)
//
// Context menus and drops need to know right away whether a folder is
// the Recipes folder or one of its subfolders ("Rezept einfügen" in the
// menu, a link dropped on it goes straight into the recipe sheet). The
// folder id lives in the settings (async); this module keeps it at hand
// and falls back to the name, as recipe-import.js does when it adopts a
// folder another device made.
// ============================================================

import { state, store } from '../core.js';

export const RECIPES_SETTING_KEY = 'recipes.v1';
export const RECIPES_FOLDER_NAMES = ['Recipes', 'Rezepte', 'Recetas', 'Recettes', 'レシピ'];

let rootId = null;
let primed = false;

/** Reads the configured folder once; call early (idle) and after a save. */
export async function primeRecipesFolder() {
  try {
    const config = await store.settings.get(RECIPES_SETTING_KEY, {});
    rootId = config?.folderId || null;
  } catch {}
  primed = true;
}

export function rememberRecipesFolder(id) {
  rootId = id || null;
  primed = true;
}

function alive(folder) {
  return folder && folder.trashed !== true && !folder.spaceId && !folder.privateFolderId && !folder.system;
}

/** The Recipes folder's id, or null when there is none yet. */
export function recipesFolderIdSync() {
  if (!primed) primeRecipesFolder();
  if (rootId && alive(state.folders.get(rootId))) return rootId;
  const names = new Set(RECIPES_FOLDER_NAMES.map((n) => n.toLowerCase()));
  for (const f of state.folders.values()) {
    if (alive(f) && !f.parentId && names.has(String(f.name || '').trim().toLowerCase())) return f.id;
  }
  return null;
}

/** True for the Recipes folder and everything inside it. */
export function isRecipesFolder(folderId) {
  if (!folderId) return false;
  const root = recipesFolderIdSync();
  if (!root) return false;
  const seen = new Set();
  for (let f = state.folders.get(folderId); f && !seen.has(f.id); f = state.folders.get(f.parentId)) {
    if (f.id === root) return true;
    if (f.trashed === true) return false;
    seen.add(f.id);
  }
  return false;
}

/** "Rezept einfügen": the recipe sheet, saving into `folderId`. */
export async function openRecipeImportIn(folderId = null, options = {}) {
  const { openRecipeImport } = await import('./recipe-sheet.js');
  return openRecipeImport({ ...options, folderId: folderId || null });
}

/** The menu row for a folder inside Recipes (none for other folders). */
export function addRecipeMenuItems(folderId, label) {
  if (!isRecipesFolder(folderId)) return [];
  return [{ label, icon: 'chef-hat', action: () => openRecipeImportIn(folderId) }];
}

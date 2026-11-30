// ============================================================
// YANTA — recipe nutrients, off the main thread
//
// Loading the food table (~310 KB gzip) and indexing it takes ~80 ms on
// a laptop and several times that on a phone; doing it here keeps the
// editor responsive while a recipe opens. Messages:
//   { id, type: 'analyse', lines, memory }  → { rows, totals, … }
//   { id, type: 'search', query }            → [{ code, name, … }]
// ============================================================

import { loadFoodData } from './food-data.js';
import { analyseRecipeLines, searchFoodTable } from './nutrition-core.js';

self.onmessage = async (e) => {
  const { id, type } = e.data || {};
  try {
    const food = await loadFoodData();
    let result;
    if (type === 'analyse') result = analyseRecipeLines(food, e.data.lines || [], e.data.memory || {});
    else if (type === 'search') result = searchFoodTable(food, String(e.data.query || ''));
    else throw new Error(`unknown request ${type}`);
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};

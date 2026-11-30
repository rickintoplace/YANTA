// ============================================================
// YANTA — what the nutrition worker answers (pure, serializable)
//
// Shared by the worker and the in-thread fallback (and the tests), so the
// sheet gets the same plain objects either way.
// ============================================================

import { matchFood } from './bls-match.js';
import { sourceOf } from './food-data.js';
import { analyseIngredients, memoryKey, per100, sumNutrients } from './nutrition.js';
import { normalizeForTable } from './units.js';

// Lines the user did not ask to count, and so are not "missing".
const NOT_WANTED = new Set(['to-taste', 'optional', 'excluded']);

export function analyseRecipeLines({ data, index }, lines, memory = {}) {
  const rows = analyseIngredients(lines, index, { memory });
  const sums = sumNutrients(rows, data);

  const out = rows.map((r) => ({
    line: r.line,
    name: r.part.name || '',
    key: memoryKey(r.part.name || ''),
    grams: r.grams == null ? null : Math.round(r.grams * 10) / 10,
    status: r.status,
    code: r.code,
    food: r.name,
    source: r.code ? sourceOf(r.code) : null,
    confidence: r.confidence,
    kcal: r.code && r.grams != null ? Math.round((r.grams / 100) * per100(data, r.code, 'ENERCC')) : null,
    alternatives: r.part.alternatives || [],
    candidates: r.candidates.slice(0, 5).map((c) => ({ code: c.code, name: c.name, source: sourceOf(c.code) })),
  }));

  const wanted = out.filter((r) => !NOT_WANTED.has(r.status));
  return {
    rows: out,
    totals: sums.totals,
    gramsCounted: sums.gramsCounted,
    gramsKnown: sums.gramsKnown,
    coverage: sums.coverage,
    counted: wanted.filter((r) => r.status === 'counted' || r.status === 'negligible').length,
    considered: wanted.length,
    open: out.filter((r) => r.status === 'ask' || r.status === 'unmatched').length,
    sources: [...new Set(out.filter((r) => r.status === 'counted').map((r) => r.source))],
  };
}

function searchKeys(index) {
  if (!index._searchKeys) {
    index._searchKeys = index.foods.map((f) => ` ${f.de.join(' ')} ${f.en.join(' ')} `);
  }
  return index._searchKeys;
}

/** Foods for the picker: the matcher's best guesses, then plain name hits. */
export function searchFoodTable({ data, index }, query, limit = 24) {
  const q = normalizeForTable(query);
  if (!q) return [];
  const seen = new Set();
  const out = [];
  const add = (code, name) => {
    if (seen.has(code) || out.length >= limit) return;
    seen.add(code);
    out.push({ code, name, source: sourceOf(code), kcal: Math.round(per100(data, code, 'ENERCC')) });
  };

  for (const c of matchFood(index, query, { limit: 8 }).candidates) add(c.code, c.name);

  const words = q.split(' ');
  const keys = searchKeys(index);
  const hits = [];
  for (let i = 0; i < keys.length; i++) {
    if (words.every((w) => keys[i].includes(w))) {
      // Names that start with the word first, then shorter names.
      const starts = keys[i].startsWith(` ${words[0]}`) ? 0 : 1;
      hits.push([starts, index.foods[i].name.length, i]);
    }
  }
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [, , i] of hits) add(index.foods[i].code, index.foods[i].name);
  return out;
}

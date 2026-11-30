// ============================================================
// YANTA — the food table behind recipe nutrients
//
// BLS 4.0 (Max Rubner-Institut, CC BY 4.0) plus a few dozen spices and
// herbs from USDA FoodData Central (CC0) that the BLS does not list.
// Both use the same columnar shape and nutrient keys; codes tell the
// source apart ("US…" = USDA, "@…" = our own chemistry entries).
//
// loadFoodData() is the lazy entry point for the app: ~310 KB gzip,
// fetched the first time a recipe shows its nutrients, then cached by
// the service worker like any other chunk.
// ============================================================

import { buildBlsIndex } from './bls-match.js';

export const SOURCES = {
  bls: {
    name: 'Bundeslebensmittelschlüssel (BLS) 4.0',
    by: 'Max Rubner-Institut',
    license: 'CC BY 4.0',
    url: 'https://blsdb.de',
  },
  usda: {
    name: 'FoodData Central (SR Legacy)',
    by: 'USDA Agricultural Research Service',
    license: 'CC0',
    url: 'https://fdc.nal.usda.gov',
  },
};

export function sourceOf(code = '') {
  if (code.startsWith('US')) return 'usda';
  if (code.startsWith('@')) return 'custom';
  return 'bls';
}

/** One table from several of the same shape (same nutrient keys). */
export function mergeFoodTables(base, ...more) {
  const out = {
    nutrients: base.nutrients,
    code: [...base.code],
    de: [...base.de],
    en: [...base.en],
    values: Object.fromEntries(base.nutrients.map((n) => [n.key, [...base.values[n.key]]])),
  };
  for (const t of more) {
    out.code.push(...t.code);
    out.de.push(...t.de);
    out.en.push(...t.en);
    for (const { key } of base.nutrients) {
      const col = t.values[key] || [];
      for (let i = 0; i < t.code.length; i++) out.values[key].push(col[i] || 0);
    }
  }
  return out;
}

let loading = null;

/** { data, index } — loaded and indexed once per session. */
export function loadFoodData() {
  loading ||= Promise.all([
    import('./bls-4.0.json'),
    import('./usda-foods.json'),
  ]).then(([bls, usda]) => {
    const data = mergeFoodTables(bls.default || bls, usda.default || usda);
    return { data, index: buildBlsIndex(data) };
  }).catch((err) => {
    loading = null;
    throw err;
  });
  return loading;
}

// ============================================================
// YANTA — a recipe's ingredient lines → nutrients
//
// Every line gets a status, and only "counted" lines add to the sum:
//   counted     amount known, food matched (sure/likely, or the user's pick)
//   negligible  under 5 g and no sure match (spices: Zimt, Muskat …)
//   ask         amount known, match unsure — offered for a pick
//   unmatched   amount known, no candidate at all
//   to-taste / optional / no-amount / unknown-unit — nothing to count
// Coverage = counted grams / all grams we know of; the UI shows it and
// withholds micronutrients when it is low.
//
// Pure: data (bls-4.0.json) and index come from the caller.
// ============================================================

import { parseIngredientLine } from './ingredient-parse.js';
import { CUSTOM_FOODS, matchFood } from './bls-match.js';
import { normalizeForTable } from './units.js';

const NEGLIGIBLE_G = 5;

// By the spoon, "Paprika" and "Chili" are the ground spice, not the pod.
const SPOON_UNITS = new Set(['tl', 'el', 'prise', 'msp']);
const SPOON_POWDER = { paprika: 'Paprikapulver', chili: 'Chilipulver', chilli: 'Chilipulver' };

/** What a user's pick of "don't count this" is stored as. */
export const EXCLUDED = '-';

/** Key under which a user's pick is remembered ("mandelmus hell"). */
export function memoryKey(name = '') {
  return normalizeForTable(name);
}

/**
 * @param lines   ingredient lines (strings)
 * @param index   buildBlsIndex(data)
 * @param memory  { [memoryKey]: code } — the user's earlier picks
 */
export function analyseIngredients(lines, index, { memory = {} } = {}) {
  const rows = [];
  for (const line of lines) {
    const { parts } = parseIngredientLine(line);
    for (const part of parts) {
      const row = { line, part, grams: part.grams, status: part.skip, code: null, name: '', confidence: 'none', candidates: [] };

      if (!part.skip || part.skip === 'unknown-unit') {
        const remembered = memory[memoryKey(part.name)];
        if (remembered === EXCLUDED) {
          row.status = 'excluded';
          row.confidence = 'user';
        } else if (remembered && foodIndex(index.data, remembered) != null) {
          row.code = remembered;
          row.confidence = 'user';
          row.name = foodName(index.data, remembered);
        } else if (part.name) {
          const powder = SPOON_UNITS.has(part.unit) && SPOON_POWDER[normalizeForTable(part.name)];
          const m = matchFood(index, powder || part.name, { variants: part.variants, notes: part.notes });
          row.confidence = m.confidence;
          row.candidates = m.candidates;
          if (m.candidates[0] && (m.confidence === 'sure' || m.confidence === 'likely')) {
            row.code = m.candidates[0].code;
            row.name = m.candidates[0].name;
          }
        }
      }

      if (!row.status) {
        if (row.code) row.status = 'counted';
        else if (row.grams < NEGLIGIBLE_G) row.status = 'negligible';
        else row.status = row.candidates.length ? 'ask' : 'unmatched';
      }
      rows.push(row);
    }
  }
  return rows;
}

function foodIndex(data, code) {
  if (CUSTOM_FOODS[code]) return -1;
  if (!data._byCode) data._byCode = new Map(data.code.map((c, i) => [c, i]));
  return data._byCode.get(code);
}

export function foodName(data, code) {
  if (CUSTOM_FOODS[code]) return CUSTOM_FOODS[code].de;
  const i = foodIndex(data, code);
  return i == null ? code : data.de[i];
}

/** Nutrient value per 100 g of a food (BLS or custom). */
export function per100(data, code, key) {
  if (CUSTOM_FOODS[code]) return CUSTOM_FOODS[code].values[key] || 0;
  const i = foodIndex(data, code);
  return i == null ? 0 : (data.values[key]?.[i] || 0);
}

/**
 * Sum the counted rows.
 * Returns { totals: { KEY: amount }, gramsCounted, gramsKnown, coverage }.
 */
export function sumNutrients(rows, data) {
  const totals = Object.fromEntries(data.nutrients.map((n) => [n.key, 0]));
  let gramsCounted = 0;
  let gramsKnown = 0;
  for (const row of rows) {
    if (row.grams == null) continue;
    if (row.status === 'counted') {
      gramsCounted += row.grams;
      gramsKnown += row.grams;
      for (const n of data.nutrients) totals[n.key] += (row.grams / 100) * per100(data, row.code, n.key);
    } else if (row.status === 'ask' || row.status === 'unmatched' || row.status === 'unknown-unit') {
      gramsKnown += row.grams;
    } else if (row.status === 'negligible') {
      // Tiny amounts count as covered: they cannot move the totals.
      gramsCounted += row.grams;
      gramsKnown += row.grams;
    }
  }
  return { totals, gramsCounted, gramsKnown, coverage: gramsKnown ? gramsCounted / gramsKnown : 0 };
}

export { servingsFromYield } from './recipe-sections.js';

export function divideTotals(totals, count) {
  return Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v / count]));
}

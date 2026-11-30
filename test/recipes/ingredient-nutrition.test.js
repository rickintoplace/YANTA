import { describe, expect, it } from 'vitest';

import data from '../../src/recipes/nutrition/bls-4.0.json';
import { buildBlsIndex } from '../../src/recipes/nutrition/bls-match.js';
import { parseIngredientLine } from '../../src/recipes/nutrition/ingredient-parse.js';
import { analyseIngredients, divideTotals, servingsFromYield, sumNutrients } from '../../src/recipes/nutrition/nutrition.js';
import corpus from './ingredient-corpus.js';

const index = buildBlsIndex(data);

describe('ingredient lines', () => {
  it('reads variants in brackets and keeps the first', () => {
    const [p] = parseIngredientLine('150g Vollkornmehl (Weizen, Dinkel)').parts;
    expect(p.grams).toBe(150);
    expect(p.name).toBe('Vollkornmehl');
    expect(p.variants).toEqual(['Weizen', 'Dinkel']);
    const [row] = analyseIngredients(['150g Vollkornmehl (Weizen, Dinkel)'], index);
    expect(row.code).toBe('C211000'); // Weizen Vollkornmehl
  });

  it('splits "+", prefers grams in brackets and never counts the "oder" alternative', () => {
    const { parts } = parseIngredientLine('0,5 TL Natron (2,5g) + 2 EL Apfelessig (oder 2 TL Backpulver 1/2 Pck)');
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatchObject({ name: 'Natron', grams: 2.5, gramsBasis: 'hint' });
    expect(parts[1]).toMatchObject({ name: 'Apfelessig', unit: 'el', qty: 2 });
    expect(parts[1].alternatives).toEqual(['2 TL Backpulver 1/2 Pck']);
    const rows = analyseIngredients(['0,5 TL Natron (2,5g) + 2 EL Apfelessig (oder 2 TL Backpulver 1/2 Pck)'], index);
    expect(rows.map((r) => r.code)).toEqual(['@natron', 'R123100']);
  });

  it('handles ranges, fractions, sizes per piece and second measures', () => {
    expect(parseIngredientLine('60-80ml Pflanzenmilch').parts[0].qty).toBe(70);
    expect(parseIngredientLine('1 1/2 cups milk').parts[0].qty).toBe(1.5);
    expect(parseIngredientLine('1/2 Vanilleschote (Mark)').parts[0].qty).toBe(0.5);
    expect(parseIngredientLine('2 (6 ounce) cans tomato paste').parts[0].grams).toBeCloseTo(340.2, 0);
    expect(parseIngredientLine('2 Pck. Blattspinat (TK à 500 g)').parts[0].grams).toBe(1000);
    expect(parseIngredientLine('800g / 28 oz canned crushed tomato').parts[0]).toMatchObject({ grams: 800, name: 'canned crushed tomato' });
  });

  it('knows what not to count', () => {
    expect(parseIngredientLine('Salz und Pfeffer').parts[0].skip).toBe('to-taste');
    expect(parseIngredientLine('etwas Öl zum Braten').parts[0].skip).toBe('optional');
    expect(parseIngredientLine('n. B. Röstzwiebeln (ca. 2 - 3 EL)').parts[0].skip).toBe('optional');
    expect(parseIngredientLine('Muskatnuss, frisch geriebene').parts[0].skip).toBe('no-amount');
  });

  it('takes juice and zest, not the whole fruit', () => {
    expect(parseIngredientLine('Saft einer Zitrone').parts[0]).toMatchObject({ name: 'Zitronensaft', grams: 40 });
    expect(parseIngredientLine('1 Bio-Zitrone(n) (Abrieb davon)').parts[0].grams).toBe(2);
  });
});

describe('corpus of real ingredient lines', () => {
  const stats = { parts: 0, gramsChecked: 0, gramsOk: 0, codesChecked: 0, codesOk: 0, wrongSilently: [], statusOff: [] };

  for (const item of corpus) {
    const rows = analyseIngredients([item.line], index);
    item.expect.forEach((e, k) => {
      const r = rows[k];
      stats.parts++;
      if (!r) {
        stats.statusOff.push(`${item.line} — part ${k} missing`);
        return;
      }
      if (e.status && !e.status.includes(r.status)) stats.statusOff.push(`${item.line} — ${r.status}, expected ${e.status.join('/')}`);
      if (e.grams && r.grams != null) {
        stats.gramsChecked++;
        if (r.grams >= e.grams[0] - 0.01 && r.grams <= e.grams[1] + 0.01) stats.gramsOk++;
      }
      if (e.codes && r.status === 'counted') {
        stats.codesChecked++;
        if (e.codes.includes(r.code)) stats.codesOk++;
        else stats.wrongSilently.push(`${item.line} → ${r.code} ${r.name}`);
      }
    });
  }

  it('reads amounts and matches foods as labelled', () => {
    // A wrong food counted without asking is the one failure that hurts.
    expect(stats.wrongSilently).toEqual([]);
    expect(stats.statusOff).toEqual([]);
    expect(stats.gramsOk / stats.gramsChecked).toBeGreaterThanOrEqual(0.98);
    expect(stats.codesOk / stats.codesChecked).toBe(1);
  });
});

describe('a whole recipe', () => {
  // Linzer cookies from the first test reel (26 pieces).
  const lines = [
    '75g Dinkel-Vollkornmehl', '75g Dinkelmehl (630)', '40g Dattelzucker', '30g Mandelkerne', '50g Mandelmus (hell)',
    '60-80ml Pflanzenmilch', '1/2 TL Zitronenabrieb', '1/2 Vanilleschote (Mark)', 'Prise Salz',
    '100g gefrorene Himbeeren', '20g Datteln (entkernt, getrocknet)', '10g Chiasamen',
  ];

  it('adds up to a plausible cookie', () => {
    const rows = analyseIngredients(lines, index);
    const { totals, coverage } = sumNutrients(rows, data);
    const per = divideTotals(totals, servingsFromYield('26 Stück').count);
    expect(coverage).toBeGreaterThan(0.95);
    // By hand: 150 g flour ≈ 510, almonds + almond butter ≈ 500, dates ≈ 170,
    // chia, oat drink, raspberries ≈ 125 → ≈ 1,300 kcal, ≈ 50 per cookie.
    expect(totals.ENERCC).toBeGreaterThan(1150);
    expect(totals.ENERCC).toBeLessThan(1450);
    expect(per.ENERCC).toBeGreaterThan(44);
    expect(per.ENERCC).toBeLessThan(56);
  });

  it('is fast enough for a phone', () => {
    const t0 = performance.now();
    const fresh = buildBlsIndex(data);
    const t1 = performance.now();
    analyseIngredients([...lines, ...lines], fresh);
    const t2 = performance.now();
    // Generous bounds for CI; locally ≈50 ms and ≈30 ms.
    expect(t1 - t0).toBeLessThan(600);
    expect(t2 - t1).toBeLessThan(400);
  });
});

describe('servings', () => {
  it('reads yield texts', () => {
    expect(servingsFromYield('4 Portionen')).toEqual({ count: 4, unit: 'portion' });
    expect(servingsFromYield('26 Stück')).toEqual({ count: 26, unit: 'piece' });
    expect(servingsFromYield('Makes 12')).toEqual({ count: 12, unit: 'portion' });
    expect(servingsFromYield('')).toBeNull();
  });
});

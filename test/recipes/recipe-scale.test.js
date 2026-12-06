import { describe, expect, it } from 'vitest';
import { applySpans, scaleLineSpans, yieldLabelFor } from '../../src/recipes/recipe-scale.js';

const scaled = (line, factor, opts) => applySpans(line, scaleLineSpans(line, factor, opts));

describe('scaling an ingredient line', () => {
  it('multiplies the amounts and keeps how they are written', () => {
    expect(scaled('150g Vollkornmehl (Weizen, Dinkel)', 2)).toBe('300g Vollkornmehl (Weizen, Dinkel)');
    expect(scaled('100 g gemahlene Mandeln (oder Haselnüsse)', 1.5)).toBe('150 g gemahlene Mandeln (oder Haselnüsse)');
    expect(scaled('1EL Kakaopulver (10g)', 2)).toBe('2EL Kakaopulver (20g)');
    expect(scaled('1TL Zimt', 1.5)).toBe('1½TL Zimt');
    expect(scaled('1/2 TL Zitronenabrieb', 2)).toBe('1 TL Zitronenabrieb');
    expect(scaled('1/2 Vanilleschote (Mark)', 0.5)).toBe('¼ Vanilleschote (Mark)');
    expect(scaled('60-80ml Pflanzenmilch', 2)).toBe('120-160ml Pflanzenmilch');
    expect(scaled('180-200 ml Pflanzenmilch ((siehe Anmerkungen))', 0.5)).toBe('90-100 ml Pflanzenmilch ((siehe Anmerkungen))');
    expect(scaled('2 TL Kokosöl', 0.5)).toBe('1 TL Kokosöl');
  });

  it('does the whole "Natron" line, alternative included', () => {
    expect(scaled('0,5 TL Natron (2,5g) + 2 EL Apfelessig (oder 2 TL Backpulver 1/2 Pck)', 2))
      .toBe('1 TL Natron (5g) + 4 EL Apfelessig (oder 4 TL Backpulver 1 Pck)');
    expect(scaled('0,5 TL Natron (2,5g)', 1.5)).toBe('0,75 TL Natron (4g)');
  });

  it('rounds grams the way one weighs', () => {
    expect(scaled('150g Vollkornmehl', 13 / 12)).toBe('165g Vollkornmehl');
    expect(scaled('75g Dinkelmehl', 1 / 3)).toBe('25g Dinkelmehl');
    expect(scaled('10g Chiasamen', 0.5)).toBe('5g Chiasamen');
    expect(scaled('1,5 kg Kartoffeln', 1.5)).toBe('2,25 kg Kartoffeln');
  });

  it('leaves numbers alone that are not amounts', () => {
    expect(scaled('75g Dinkelmehl (630)', 2)).toBe('150g Dinkelmehl (630)');
    expect(scaled('Mehl Type 1050, 200 g', 2)).toBe('Mehl Type 1050, 400 g');
    expect(scaled('100g Schokolade (100%ige/ Dattelschokolade)', 2)).toBe('200g Schokolade (100%ige/ Dattelschokolade)');
    expect(scaled('2 Dosen (à 400 g) Tomaten', 1.5)).toBe('3 Dosen (à 400 g) Tomaten');
    expect(scaled('1 (400 g) Dose Kichererbsen', 2)).toBe('2 (400 g) Dose Kichererbsen');
    expect(scaled('1 Dose Kokosmilch (400 ml)', 2)).toBe('2 Dose Kokosmilch (400 ml)');
    expect(scaled('2 x 400g passierte Tomaten', 2)).toBe('4 x 400g passierte Tomaten');
    expect(scaled('Prise Salz', 3)).toBe('Prise Salz');
    expect(scaled('Vitamin B12 Tropfen', 2)).toBe('Vitamin B12 Tropfen');
  });

  it('counts things', () => {
    expect(scaled('2 Eier', 1.5)).toBe('3 Eier');
    expect(scaled('Saft von 1 Zitrone', 2)).toBe('Saft von 2 Zitrone');
    expect(scaled('800g / 28 oz Tomaten', 0.5)).toBe('400g / 14 oz Tomaten');
    expect(scaled('大さじ2 醤油', 1.5)).toBe('大さじ3 醤油');
  });

  it('says "Portion" for one', () => {
    expect(yieldLabelFor('Portionen', 1)).toBe('Portion');
    expect(yieldLabelFor('Lebkuchen', 1)).toBe('Lebkuchen');
    expect(yieldLabelFor('Portionen', 3)).toBe('Portionen');
  });
});

describe('the yield the stepper starts from', async () => {
  const { findRecipeSections } = await import('../../src/recipes/nutrition/recipe-sections.js');
  it('reads "> 12 Lebkuchen" and where its number stands', () => {
    const s = findRecipeSections('> 12 Lebkuchen · Vorbereitung: 10 Min.\n\n## Zutaten\n\n- 150g Mehl\n- 1 TL Zimt\n');
    expect(s.yield).toMatchObject({ count: 12, unit: 'piece', label: 'Lebkuchen', source: { line: 0, from: 2, to: 4 } });
    expect(s.ingredients[0]).toMatchObject({ raw: '150g Mehl', offset: 2, line: 4 });
  });
  it('keeps the label of "26 Stück" and "4 Portionen"', () => {
    expect(findRecipeSections('> 26 Stück\n\n## Zutaten\n\n- 75g Mehl\n- 40g Zucker\n').yield).toMatchObject({ count: 26, label: 'Stück' });
    expect(findRecipeSections('> 4 Portionen\n\n## Zutaten\n\n- 75g Mehl\n- 40g Zucker\n').yield).toMatchObject({ count: 4, unit: 'portion', label: 'Portionen' });
  });
  it('does not take a time for a yield', () => {
    expect(findRecipeSections('> 20 Min.\n\n## Zutaten\n\n- 75g Mehl\n- 40g Zucker\n').yield).toBe(null);
  });
});

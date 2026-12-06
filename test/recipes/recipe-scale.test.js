import { describe, expect, it } from 'vitest';
import { applySpans, ingredientWords, scaleLineSpans, yieldLabelFor } from '../../src/recipes/recipe-scale.js';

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
    expect(scaled('1 Dose Kokosmilch (400 ml)', 2)).toBe('2 Dosen Kokosmilch (400 ml)');
    expect(scaled('2 x 400g passierte Tomaten', 2)).toBe('4 x 400g passierte Tomaten');
    expect(scaled('Prise Salz', 3)).toBe('Prise Salz');
    expect(scaled('Vitamin B12 Tropfen', 2)).toBe('Vitamin B12 Tropfen');
  });

  it('counts things', () => {
    expect(scaled('2 Eier', 1.5)).toBe('3 Eier');
    expect(scaled('Saft von 1 Zitrone', 2)).toBe('Saft von 2 Zitronen');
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

describe('a handier unit for big and small amounts', () => {
  it('goes to kg and l from 1000 up, and back below 1', () => {
    expect(scaled('300g Wasser', 12)).toBe('3,6kg Wasser');
    expect(scaled('750 ml Brühe', 2)).toBe('1,5 l Brühe');
    expect(scaled('1 kg Kartoffeln', 0.5)).toBe('500 g Kartoffeln');
    expect(scaled('1,5 L Milch', 0.5)).toBe('750 ml Milch');
    expect(scaled('600-800 g Mehl', 2)).toBe('1,2-1,6 kg Mehl');
    // The recipe's own units stay: it wrote 1200 g and 0,125 l itself.
    expect(scaled('800-1200 g Mehl', 1.5)).toBe('1200-1800 g Mehl');
    expect(scaled('2 TL Zimt', 12)).toBe('24 TL Zimt');
    expect(scaled('0.125 l Wasser', 2)).toBe('0.25 l Wasser');
  });
});

describe('the counted word follows the number', () => {
  it('in German, adjectives included', () => {
    expect(scaled('1/2 Vanilleschote (Mark)', 3)).toBe('1½ Vanilleschoten (Mark)');
    expect(scaled('1 Ei (Größe M)', 2)).toBe('2 Eier (Größe M)');
    expect(scaled('2 Eier', 0.5)).toBe('1 Ei');
    expect(scaled('1 kleiner Apfel', 2)).toBe('2 kleine Äpfel');
    expect(scaled('2 kleine Äpfel', 0.5)).toBe('1 kleiner Apfel');
    expect(scaled('1 große Zwiebel, gewürfelt', 3)).toBe('3 große Zwiebeln, gewürfelt');
    expect(scaled('2 Knoblauchzehen', 0.5)).toBe('1 Knoblauchzehe');
    expect(scaled('2 Dosen Tomaten', 0.5)).toBe('1 Dose Tomaten');
    expect(scaled('1 Prise Salz', 2)).toBe('2 Prisen Salz');
    expect(scaled('1 Kartoffelbrei-Packung', 2)).toBe('2 Kartoffelbrei-Packungen');
  });

  it('in English', () => {
    expect(scaled('1 large egg', 2)).toBe('2 large eggs');
    expect(scaled('2 cans tomatoes', 0.5)).toBe('1 can tomatoes');
    expect(scaled('1 cup flour', 2)).toBe('2 cups flour');
  });

  it('leaves words written for either number', () => {
    expect(scaled('1 Zwiebel(n)', 2)).toBe('2 Zwiebel(n)');
    expect(scaled('1 Scheibe/n Butter', 2)).toBe('2 Scheibe/n Butter');
    expect(scaled('1 kleine Zwiebel(n), rote', 2)).toBe('2 kleine Zwiebel(n), rote');
  });

  it('leaves words it does not know', () => {
    expect(scaled('1 Lebkuchenherz', 2)).toBe('2 Lebkuchenherz');
    expect(scaled('2 Eier', 2)).toBe('4 Eier');
  });
});

describe('amounts in the preparation text', () => {
  const words = ingredientWords(['75g Dinkelmehl', '50g Mandelmus (hell)', '60-80ml Pflanzenmilch', '1/2 TL Zitronenabrieb', '150 g Zartbitterschokolade', '2 TL Kokosöl']);
  const step = (line, factor) => scaled(line, factor, { steps: { words } });

  it('scales an amount that names an ingredient', () => {
    expect(step('Mandelmus, 60ml Milch, Vanillemark und Zitronenabrieb cremig rühren.', 2))
      .toBe('Mandelmus, 120ml Milch, Vanillemark und Zitronenabrieb cremig rühren.');
  });

  it('leaves times, temperatures, sizes and amounts per piece', () => {
    const lines = [
      'Den Teig 60 Minuten im Kühlschrank ruhen lassen. Etwa 2–3 mm dünn ausrollen.',
      'Bei 170 °C Ober-/Unterhitze etwa 12-15 Minuten backen.',
      'Auf die unteren Kekse immer je 1 Klecks (ca. 1/2 TL) Marmelade mittig setzen.',
      'Ich habe eine Form für 12 große, weiche Lebkuchen verwendet, von denen jeder etwa 60 g wiegt.',
      'Die Schokolade in 10-15-Sekunden-Schritten schmelzen.',
      'Falls zu trocken, esslöffelweise mehr Milch dazugeben.',
    ];
    for (const l of lines) expect(step(l, 2)).toBe(l);
  });
});

describe('the preparation text a recipe has', async () => {
  const { findRecipeSections } = await import('../../src/recipes/nutrition/recipe-sections.js');
  it('ends at the source line', () => {
    const s = findRecipeSections('## Zutaten\n\n- 75g Mehl\n- 60ml Milch\n\n## Zubereitung\n\n1. Mehl mit 60ml Milch verrühren.\n2. Backen.\n\n---\n\nQuelle: [Instagram](https://x.y) · 12 Likes\n');
    expect(s.steps.map((x) => x.raw)).toEqual(['Mehl mit 60ml Milch verrühren.', 'Backen.']);
    expect(s.steps[0]).toMatchObject({ offset: 3, line: 7 });
  });
});

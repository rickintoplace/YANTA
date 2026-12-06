import { describe, expect, it } from 'vitest';

import { findRecipeSections, yieldFromText } from '../../src/recipes/nutrition/recipe-sections.js';

describe('recipe sections in a note', () => {
  it('reads what the importer writes', () => {
    const md = [
      '![](img://x)', '', '> 26 Stück · Vorbereitung: 20 Min.', '',
      '## Zutaten', '', '### Teig', '', '- 75g Dinkel-Vollkornmehl', '- 40g Dattelzucker', '',
      '### Füllung', '', '- 100g Himbeeren', '', '## Zubereitung', '', '1. Mischen', '2. Backen',
    ].join('\n');
    const s = findRecipeSections(md);
    expect(s.ingredients.map((i) => i.text)).toEqual(['75g Dinkel-Vollkornmehl', '40g Dattelzucker', '100g Himbeeren']);
    expect(s.yield).toMatchObject({ count: 26, unit: 'piece' });
    // Under the facts line, not above the heading.
    expect(s.anchor).toEqual({ line: 2, place: 'after' });
  });

  it('reads hand-written notes', () => {
    const bold = findRecipeSections('Kuchen\n\n**Zutaten für 4 Portionen:**\n- 200 g Mehl\n- 2 Eier\n\nDann alles verrühren.');
    expect(bold.ingredients).toHaveLength(2);
    expect(bold.yield).toMatchObject({ count: 4, unit: 'portion' });

    const plain = findRecipeSections('# Pasta\nZutaten:\n200 g Spaghetti\n1 Dose Tomaten\nSalz\n\nZubereitung:\nKochen.');
    expect(plain.ingredients.map((i) => i.text)).toEqual(['200 g Spaghetti', '1 Dose Tomaten', 'Salz']);

    const en = findRecipeSections('## Ingredients (serves 6)\n\n- 1 cup flour\n- 2 eggs\n\n## Method\n\n- whisk');
    expect(en.yield).toMatchObject({ count: 6, unit: 'portion' });
    expect(en.ingredients).toHaveLength(2);
  });

  it('takes the yield from a group title', () => {
    const s = findRecipeSections('> Vorbereitung: 20 Min.\n\n## Zutaten\n\nFür 12 Muffins:\n- 200 g Mehl\n- 100 g Zucker\n');
    expect(s.yield).toMatchObject({ count: 12, unit: 'piece' });
    expect(s.ingredients).toHaveLength(2);
  });

  it('ends at an inserted nutrition table and reads Japanese', () => {
    const md = '## Zutaten\n\n- 1 Ei\n- 2 EL Zucker\n\n### Nährwerte\n\n| a | b |\n\n## Zubereitung\n';
    expect(findRecipeSections(md).end).toBe(3);
    const ja = findRecipeSections('## 材料\n\n- 卵 2個\n- 砂糖 30g\n\n## 作り方\n\n1. 混ぜる\n');
    expect(ja.ingredients).toHaveLength(2);
  });

  it('is not fooled by times or a lone mention', () => {
    expect(yieldFromText('Vorbereitung: 20 Min.')).toBeNull();
    expect(yieldFromText('Portionen: 4')).toMatchObject({ count: 4, unit: 'portion' });
    expect(findRecipeSections('Die Zutaten kaufe ich morgen.')).toBeNull();
    expect(findRecipeSections('## Zutaten\n\n- Mehl')).toBeNull();
  });
});

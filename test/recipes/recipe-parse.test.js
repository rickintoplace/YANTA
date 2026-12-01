import { describe, expect, it } from 'vitest';

import {
  cleanSocialCaption,
  durationToMinutes,
  extractPageMeta,
  extractStructuredRecipe,
  isLikelyRecipeUrl,
  recipeUrlKind,
  parseRecipeText,
  recipeCounts,
  recipeToMarkdown,
  socialPlatform,
  urlsInText,
} from '../../src/recipes/recipe-parse.js';

const LABELS = {
  ingredients: 'Zutaten',
  steps: 'Zubereitung',
  notes: 'Notizen',
  source: 'Quelle',
  servings: 'Portionen',
  prep: 'Vorbereitung',
  cook: 'Kochen',
  total: 'Gesamt',
  formatMinutes: (n) => `${n} Min.`,
};

const page = (jsonld, extra = '') => `<!doctype html><html><head>
<title>Ignored title</title>
<meta property="og:title" content="Lasagne &amp; mehr">
<meta property="og:image" content="/img/hero.jpg">
<script type="application/ld+json">${JSON.stringify(jsonld)}</script>
</head><body>${extra}</body></html>`;

describe('JSON-LD recipes', () => {
  it('finds a Recipe inside a Yoast @graph and normalizes it', () => {
    const html = page({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', name: 'Page' },
        {
          '@type': ['Recipe'],
          name: 'Klassische Lasagne',
          description: 'Die beste &quot;Lasagne&quot;.',
          image: [{ '@type': 'ImageObject', url: '/img/a.jpg' }, 'https://cdn.example.com/b.jpg'],
          author: { '@type': 'Person', name: 'Anna' },
          recipeYield: ['4', '4 Portionen'],
          prepTime: 'PT20M',
          cookTime: 'PT1H',
          recipeIngredient: ['500 g Hackfleisch', '1 Dose Tomaten', '12 Lasagneplatten'],
          recipeInstructions: [
            {
              '@type': 'HowToSection',
              name: 'Soße',
              itemListElement: [
                { '@type': 'HowToStep', text: 'Hack anbraten.' },
                { '@type': 'HowToStep', text: 'Tomaten zugeben.' },
              ],
            },
            {
              '@type': 'HowToSection',
              name: 'Schichten',
              itemListElement: [{ '@type': 'HowToStep', name: 'Schichten', text: 'Abwechselnd schichten und 45 Min. backen.' }],
            },
          ],
        },
      ],
    });

    const { recipe, source } = extractStructuredRecipe(html, 'https://blog.example.com/lasagne/');
    expect(source).toBe('json-ld');
    expect(recipe.name).toBe('Klassische Lasagne');
    expect(recipe.description).toBe('Die beste "Lasagne".');
    expect(recipe.images).toEqual(['https://blog.example.com/img/a.jpg', 'https://cdn.example.com/b.jpg']);
    expect(recipe.author).toBe('Anna');
    expect(recipe.yield).toBe('4 Portionen');
    expect(recipe.prepMinutes).toBe(20);
    expect(recipe.cookMinutes).toBe(60);
    expect(recipe.totalMinutes).toBe(80);
    expect(recipe.ingredients[0].items).toHaveLength(3);
    expect(recipe.steps.map((g) => g.title)).toEqual(['Soße', 'Schichten']);
    expect(recipe.steps[0].items).toEqual(['Hack anbraten.', 'Tomaten zugeben.']);
  });

  it('splits one HTML instruction string into steps and drops their numbers', () => {
    const html = page({
      '@type': 'Recipe',
      name: 'Pfannkuchen',
      recipeIngredient: ['200 g Mehl', '2 Eier', '300 ml Milch'],
      recipeInstructions: '<p>1. Alles verrühren.</p><p>2. Ausbacken.</p>',
    });
    const { recipe } = extractStructuredRecipe(html, 'https://x.example/');
    expect(recipe.steps).toEqual([{ title: '', items: ['Alles verrühren.', 'Ausbacken.'] }]);
  });

  it('survives raw newlines and trailing commas in the JSON', () => {
    const html = `<script type="application/ld+json">{"@type":"Recipe","name":"Suppe","recipeIngredient":["1 l Brühe","2 Karotten",],"recipeInstructions":"Kochen.
Fertig."}</script>`;
    const result = extractStructuredRecipe(html, 'https://x.example/');
    expect(result?.recipe.name).toBe('Suppe');
    expect(recipeCounts(result.recipe)).toEqual({ ingredients: 2, steps: 1 });
  });

  it('falls back to microdata', () => {
    const html = `<div itemscope itemtype="http://schema.org/Recipe">
      <h1 itemprop="name">Kuchen</h1>
      <li itemprop="recipeIngredient">250 g Butter</li>
      <li itemprop="recipeIngredient">4 Eier</li>
      <div itemprop="recipeInstructions"><p>Rühren.</p><p>Backen.</p></div>
      <meta itemprop="totalTime" content="PT1H10M">
    </div>`;
    const result = extractStructuredRecipe(html, 'https://x.example/');
    expect(result.source).toBe('microdata');
    expect(result.recipe.name).toBe('Kuchen');
    expect(result.recipe.totalMinutes).toBe(70);
    expect(recipeCounts(result.recipe)).toEqual({ ingredients: 2, steps: 2 });
  });

  it('returns null for a page without a recipe', () => {
    expect(extractStructuredRecipe(page({ '@type': 'Article', name: 'News' }), 'https://x.example/')).toBeNull();
  });
});

describe('page meta', () => {
  it('reads Open Graph and resolves relative images', () => {
    const meta = extractPageMeta(page({}), 'https://blog.example.com/a/b');
    expect(meta.title).toBe('Lasagne & mehr');
    expect(meta.image).toBe('https://blog.example.com/img/hero.jpg');
  });
});

describe('free-text recipes (captions)', () => {
  it('parses a German Instagram-style caption', () => {
    const caption = `Cremige One-Pot-Pasta 🍝
Perfekt für den Feierabend!

Zutaten für 2 Personen:
• 250 g Spaghetti
• 1 Zwiebel
• 2 Zehen Knoblauch
• 400 ml Gemüsebrühe
• 100 g Frischkäse
• Salz, Pfeffer

Zubereitung:
1. Zwiebel und Knoblauch fein hacken.
2. Alles mit der Brühe in einen Topf geben und 10 Minuten köcheln.
3. Frischkäse unterrühren.

Speichere dir das Rezept!
#pasta #onepot #rezept`;
    const { recipe, score } = parseRecipeText(caption);
    expect(score).toBeGreaterThanOrEqual(3);
    expect(recipe.name).toBe('Cremige One-Pot-Pasta');
    expect(recipe.yield).toBe('2 Personen');
    expect(recipe.ingredients[0].items).toEqual([
      '250 g Spaghetti', '1 Zwiebel', '2 Zehen Knoblauch', '400 ml Gemüsebrühe', '100 g Frischkäse', 'Salz, Pfeffer',
    ]);
    expect(recipe.steps[0].items).toHaveLength(3);
    expect(recipe.steps[0].items[0]).toBe('Zwiebel und Knoblauch fein hacken.');
    expect(recipe.description).toBe('Perfekt für den Feierabend!');
  });

  it('parses an English caption without headings', () => {
    const caption = `Easy banana bread
2 cups flour
1 tsp baking soda
3 ripe bananas
1/2 cup sugar
1. Mash the bananas and mix everything together well.
2. Bake at 350°F for about 60 minutes until golden.`;
    const { recipe, score } = parseRecipeText(caption);
    expect(score).toBeGreaterThanOrEqual(3);
    expect(recipe.name).toBe('Easy banana bread');
    expect(recipe.ingredients[0].items).toHaveLength(4);
    expect(recipe.steps[0].items).toHaveLength(2);
  });

  it('keeps sub-groups like "Für den Teig:"', () => {
    const { recipe } = parseRecipeText(`Zutaten
Für den Teig:
200 g Mehl
100 g Butter
Für die Füllung:
3 Äpfel
Zubereitung
Teig kneten.`);
    expect(recipe.ingredients.map((g) => g.title)).toEqual(['', 'Für den Teig', 'Für die Füllung'].filter(Boolean));
  });

  it('scores a caption without a recipe low', () => {
    const { score } = parseRecipeText('So lecker 😍 Rezept gibt es über den Link in Bio! #food #yummy');
    expect(score).toBeLessThan(3);
  });

  it('unwraps Instagram og:description', () => {
    expect(cleanSocialCaption('1,234 likes, 56 comments - koch.anna on May 3, 2026: "Pasta!\nZutaten: …".'))
      .toBe('Pasta!\nZutaten: …');
    expect(cleanSocialCaption('Anna on Instagram: "Rezept unten 👇"')).toBe('Rezept unten 👇');
    expect(cleanSocialCaption('plain text')).toBe('plain text');
  });
});

describe('urls and platforms', () => {
  it('tells a recipe site from a social post', () => {
    expect(recipeUrlKind('https://www.chefkoch.de/rezepte/123/x.html')).toBe('recipe');
    expect(recipeUrlKind('https://example.com/blog/recipes/best-bread')).toBe('recipe');
    expect(recipeUrlKind('https://www.instagram.com/reel/abc/')).toBe('social');
    expect(recipeUrlKind('https://www.youtube.com/watch?v=abc')).toBe('social');
    expect(recipeUrlKind('https://example.com/news')).toBeNull();
  });

  it('detects platforms', () => {
    expect(socialPlatform('https://www.instagram.com/reel/abc/?igsh=x')).toBe('instagram');
    expect(socialPlatform('https://vm.tiktok.com/ZMabc/')).toBe('tiktok');
    expect(socialPlatform('https://pin.it/3xyz')).toBe('pinterest');
    expect(socialPlatform('https://www.pinterest.de/pin/12345/')).toBe('pinterest');
    expect(socialPlatform('https://youtu.be/abc')).toBe('youtube');
    expect(socialPlatform('https://www.chefkoch.de/rezepte/1/x.html')).toBe('');
  });

  it('knows recipe-like links', () => {
    expect(isLikelyRecipeUrl('https://www.chefkoch.de/rezepte/123/lasagne.html')).toBe(true);
    expect(isLikelyRecipeUrl('https://someblog.de/2024/01/rezept-zimtschnecken/')).toBe(true);
    expect(isLikelyRecipeUrl('https://www.instagram.com/p/xyz/')).toBe(true);
    expect(isLikelyRecipeUrl('https://www.spiegel.de/politik/a-123')).toBe(false);
  });

  it('finds links in captions without trailing punctuation', () => {
    expect(urlsInText('Rezept: https://blog.example.com/pasta/. Viel Spaß')).toEqual(['https://blog.example.com/pasta/']);
  });

  it('parses durations', () => {
    expect(durationToMinutes('PT1H30M')).toBe(90);
    expect(durationToMinutes('P0DT0H45M')).toBe(45);
    expect(durationToMinutes('1 Std. 15 Min.')).toBe(75);
    expect(durationToMinutes('')).toBe(0);
  });
});

describe('markdown', () => {
  it('renders a recipe note', () => {
    const { recipe } = parseRecipeText(`Zutaten
200 g Mehl
# 2 Eier
Zubereitung
1. Rühren.`);
    recipe.name = 'Teig';
    recipe.yield = '4';
    recipe.totalMinutes = 30;
    const md = recipeToMarkdown(recipe, {
      labels: LABELS,
      imageMarkdown: '![Teig](yanta-img://abc)',
      sourceUrl: 'https://www.example.com/teig',
    });
    expect(md).toContain('![Teig](yanta-img://abc)');
    expect(md).toContain('> Portionen: 4 · Gesamt: 30 Min.');
    expect(md).toContain('## Zutaten\n\n- 200 g Mehl');
    expect(md).toContain('## Zubereitung\n\n1. Rühren.');
    expect(md).toContain('Quelle: [example.com](https://www.example.com/teig)');
  });
});

describe('tidying', () => {
  it('moves nutrition lines out of the steps and drops a redundant group title', () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      '@type': 'Recipe',
      name: 'Auflauf',
      recipeIngredient: ['1 Pck. Maultaschen', '500 g Spinat'],
      recipeInstructions: [{ '@type': 'HowToSection', name: 'Zubereitung', itemListElement: [
        { '@type': 'HowToStep', text: 'Backen.' },
        { '@type': 'HowToStep', text: 'Nährwertangaben' },
        { '@type': 'HowToStep', text: 'Pro Portion ca. 2220 kJ, 530 kcal' },
      ] }],
      recipeYield: '4 Portionen',
    })}</script>`;
    const { recipe } = extractStructuredRecipe(html, 'https://x.example/');
    expect(recipe.steps).toEqual([{ title: '', items: ['Backen.'] }]);
    expect(recipe.notes).toEqual(['Nährwertangaben · Pro Portion ca. 2220 kJ, 530 kcal']);
    const md = recipeToMarkdown(recipe, { labels: LABELS });
    expect(md).toContain('> 4 Portionen');
  });

  it('reads Japanese headings', () => {
    const { recipe, score } = parseRecipeText('材料\n砂糖 大さじ2\n卵 2個\n作り方\n混ぜる');
    expect(score).toBeGreaterThanOrEqual(3);
    expect(recipe.steps[0].items).toEqual(['混ぜる']);
  });
});

describe('caption with a story before the recipe', () => {
  // Same shape as many food creators' captions: story, ad, marker, dish line, lists, paragraphs.
  const caption = `Im Winter backe ich am liebsten etwas Fruchtiges, das bringt Abwechslung in die Keksdose. Vegan und ohne Ersatzprodukte!

🎁 Mein Kochbuch gibt es auf meiner Website – mit über 100 Rezepten.

#############
## REZEPT ##
#############
-----------------------
Hafer-Taler mit Apfelmus (20 Stück, ∅ 5cm)
-----------------------
100g Haferflocken
80g Dinkelmehl (630)
30g Rohrzucker
40-60ml Hafermilch
Prise Salz

Apfelmus:
2 Äpfel
1 TL Zimt
-----------------------
Apfelmus: Äpfel schälen, würfeln und mit etwas Wasser weich kochen. Mit Zimt fein pürieren und abkühlen lassen.

Taler: Alle trockenen Zutaten mischen, die Milch zugeben und zu einem Teig kneten. Taler formen und bei 170 °C etwa 12 Minuten backen.`;

  it('finds the dish, the servings, the groups and the steps', () => {
    const { recipe, score } = parseRecipeText(caption);
    expect(score).toBeGreaterThanOrEqual(3);
    expect(recipe.name).toBe('Hafer-Taler mit Apfelmus');
    expect(recipe.yield).toBe('20 Stück');
    expect(recipe.ingredients.map((g) => g.title)).toEqual(['', 'Apfelmus']);
    expect(recipe.ingredients[0].items).toEqual(['100g Haferflocken', '80g Dinkelmehl (630)', '30g Rohrzucker', '40-60ml Hafermilch', 'Prise Salz']);
    expect(recipe.ingredients[1].items).toEqual(['2 Äpfel', '1 TL Zimt']);
    expect(recipe.steps[0].items).toHaveLength(2);
    expect(recipe.steps[0].items[0]).toMatch(/^Apfelmus: Äpfel schälen/);
    expect(recipe.description).toMatch(/^Im Winter/);
  });
});

describe('caption with an ad opener, "Für 12 …:" and a tip', () => {
  const caption = `Anzeige/ ✨Saftige Haferkekse ohne Zucker. Versprochen, die schmecken allen! 😍 Ich backe sie jedes Jahr.

👉Für 12 Kekse:
- 120g Datteln
- 150g Haferflocken
- 1TL Zimt

Für die Glasur:
- 100g Schokolade

👉ZUBEREITUNG
1. Datteln einweichen und pürieren.
2. Alles mischen und 15min bei 180 Grad backen.

TIPP beim Glasieren: Etwas Kokosöl macht die Schokolade flüssiger.`;

  it('reads servings, groups, steps and the tip', () => {
    const { recipe } = parseRecipeText(caption);
    expect(recipe.name).toBe('Saftige Haferkekse ohne Zucker');
    expect(recipe.yield).toBe('12 Kekse');
    expect(recipe.ingredients.map((g) => [g.title, g.items.length])).toEqual([['', 3], ['Für die Glasur', 1]]);
    expect(recipe.steps[0].items).toHaveLength(2);
    expect(recipe.notes).toEqual(['TIPP beim Glasieren: Etwas Kokosöl macht die Schokolade flüssiger.']);
  });
});

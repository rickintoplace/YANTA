// ============================================================
// YANTA — recipe parsing (pure, no DOM, no fetch)
//
// Shared by the Cloud Worker (/api/recipe/extract parses the page there,
// so a phone only receives a few KB of JSON) and the app (text a user
// shares or pastes is parsed on the device and goes nowhere).
//
// Three sources, most reliable first:
//   1. schema.org/Recipe as JSON-LD — nearly every recipe blog has it,
//      because Google's recipe cards need it. Exact, no guessing.
//   2. schema.org/Recipe as microdata — older sites.
//   3. Free text (Instagram/TikTok/YouTube captions, copied text):
//      headings and line shapes ("200 g Mehl", "1. Ofen vorheizen").
//
// Everything returns the same normalized shape (see emptyRecipe()).
// ============================================================

export function emptyRecipe() {
  return {
    name: '',
    description: '',
    images: [],
    author: '',
    yield: '',
    prepMinutes: 0,
    cookMinutes: 0,
    totalMinutes: 0,
    ingredients: [], // [{ title: '', items: ['200 g Mehl', …] }]
    steps: [],       // [{ title: '', items: ['Ofen vorheizen', …] }]
    notes: [],
    keywords: [],
    category: '',
    cuisine: '',
  };
}

// ---------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bdquo: '„', sbquo: '‚',
  deg: '°', frac12: '½', frac14: '¼', frac34: '¾', frac13: '⅓', frac23: '⅔',
  times: '×', middot: '·', bull: '•', eacute: 'é', egrave: 'è', ecirc: 'ê',
  agrave: 'à', aacute: 'á', acirc: 'â', ccedil: 'ç', ntilde: 'ñ', iacute: 'í',
  oacute: 'ó', uacute: 'ú', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä',
  Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', shy: '', zwj: '', zwnj: '',
};

export function decodeEntities(input = '') {
  return String(input || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X'
        ? parseInt(code.slice(2), 16)
        : parseInt(code.slice(1), 10);
      try {
        return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : m;
      } catch {
        return m;
      }
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, code) ? NAMED_ENTITIES[code] : m;
  });
}

/** HTML fragment → one clean line of text. */
export function cleanText(input = '') {
  return decodeEntities(
    String(input ?? '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    // Entities can encode tags (&lt;p&gt;) — strip what decoding revealed.
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** HTML fragment → text that keeps paragraph and list breaks. */
function cleanMultiline(input = '') {
  return decodeEntities(
    String(input ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|li|div|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

function hasType(node, type) {
  const t = node?.['@type'];
  return asArray(t).some((x) => String(x).toLowerCase() === type.toLowerCase() ||
    String(x).toLowerCase().endsWith(`/${type.toLowerCase()}`));
}

function absUrl(raw, baseUrl) {
  const s = String(raw || '').trim();
  if (!s || s.startsWith('data:')) return '';
  try {
    const u = new URL(s, baseUrl || undefined);
    return /^https?:$/.test(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------
// Durations — ISO 8601 ("PT1H30M", "P0DT0H45M") and loose text
// ---------------------------------------------------------------

export function durationToMinutes(value) {
  if (value == null || value === '') return 0;
  if (typeof value === 'number') return value > 0 ? Math.round(value) : 0;

  const s = String(value).trim();
  const iso = s.match(/^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
  if (iso) {
    const [, d, h, m, sec] = iso;
    const total = (Number(d || 0) * 1440) + (Number(h || 0) * 60) + Number(m || 0) + Number(sec || 0) / 60;
    return total > 0 ? Math.round(total) : 0;
  }

  let total = 0;
  const hours = s.match(/(\d+(?:[.,]\d+)?)\s*(?:h|std|stunden?|hours?|hrs?)\b/i);
  const mins = s.match(/(\d+)\s*(?:m|min|minuten?|minutes?|mins?)\b/i);
  if (hours) total += Number(hours[1].replace(',', '.')) * 60;
  if (mins) total += Number(mins[1]);
  return total > 0 ? Math.round(total) : 0;
}

// ---------------------------------------------------------------
// JSON-LD
// ---------------------------------------------------------------

function parseJsonLenient(raw) {
  const text = String(raw || '')
    .replace(/^\s*<!--/, '')
    .replace(/-->\s*$/, '')
    .replace(/^\s*\/\/\s*<!\[CDATA\[/, '')
    .replace(/\/\/\s*\]\]>\s*$/, '')
    .trim();

  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {}

  // Common publisher mistakes: raw newlines/tabs inside strings, trailing commas.
  try {
    return JSON.parse(
      text
        .replace(/[\u0000-\u001f]+/g, ' ')
        .replace(/,\s*([\]}])/g, '$1')
    );
  } catch {
    return null;
  }
}

export function extractJsonLd(html = '') {
  const out = [];
  const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    const parsed = parseJsonLenient(m[1]);
    if (parsed != null) out.push(parsed);
  }
  return out;
}

/** Depth-first search for the first schema.org Recipe node. */
export function findRecipeNode(roots) {
  const seen = new Set();
  const stack = [...asArray(roots)];

  while (stack.length) {
    const node = stack.shift();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);

    if (Array.isArray(node)) {
      stack.unshift(...node);
      continue;
    }

    if (hasType(node, 'Recipe')) return node;

    for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'hasPart', 'about']) {
      if (node[key] && typeof node[key] === 'object') stack.push(node[key]);
    }
  }

  return null;
}

/** Every node with an @id, so references like {"@id": "…#primaryimage"} resolve. */
export function buildIdIndex(roots) {
  const index = new Map();
  const seen = new Set();
  const stack = [...asArray(roots)];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      stack.push(...node);
      continue;
    }
    if (typeof node['@id'] === 'string' && Object.keys(node).length > 1) index.set(node['@id'], node);
    for (const v of Object.values(node)) if (v && typeof v === 'object') stack.push(v);
  }
  return index;
}

function imageUrls(value, baseUrl, index = null) {
  const urls = [];
  for (let img of asArray(value)) {
    if (!img) continue;
    if (typeof img === 'object' && !img.url && !img.contentUrl && index?.has(img['@id'])) {
      img = index.get(img['@id']);
    }
    if (typeof img === 'string') urls.push(absUrl(img, baseUrl));
    else if (typeof img === 'object') {
      urls.push(absUrl(img.url || img.contentUrl || '', baseUrl));
    }
  }
  // An unresolved "page#primaryimage" reference is not a picture.
  return [...new Set(urls.filter((u) => u && !/#[\w-]*image[\w-]*$/i.test(u)))];
}

function personName(value) {
  const names = asArray(value)
    .map((a) => (typeof a === 'string' ? a : a?.name || ''))
    .map((s) => cleanText(s))
    .filter(Boolean);
  return [...new Set(names)].join(', ');
}

function yieldText(value) {
  const parts = asArray(value).map((v) => cleanText(String(v ?? ''))).filter(Boolean);
  if (!parts.length) return '';
  // "4" next to "4 Portionen": keep the one that says what it counts.
  return parts.find((p) => /\D/.test(p)) || parts[0];
}

function textList(value) {
  return asArray(value)
    .flatMap((v) => (typeof v === 'string' ? cleanMultiline(v).split('\n') : [cleanText(v?.name || v?.text || '')]))
    .map((s) => s.trim())
    .filter(Boolean);
}

/*
  recipeInstructions comes in every shape the spec allows and some it
  doesn't: one HTML string, an array of strings, HowToStep objects, or
  HowToSection groups of steps (WP Recipe Maker, Tasty Recipes).
*/
function instructionGroups(value) {
  const groups = [];
  let loose = null;

  const pushLoose = (text) => {
    if (!text) return;
    if (!loose) {
      loose = { title: '', items: [] };
      groups.push(loose);
    }
    loose.items.push(text);
  };

  const stepText = (step) => {
    if (typeof step === 'string') return cleanMultiline(step);
    const text = cleanMultiline(step?.text || step?.description || '');
    const name = cleanText(step?.name || '');
    // Many plugins repeat the text as the name; a distinct name is a short title.
    if (name && text && !text.startsWith(name.replace(/[.…]+$/, '')) && name.length < 80) {
      return `**${name}** ${text}`;
    }
    return text || name;
  };

  for (const item of asArray(value)) {
    if (!item) continue;

    if (typeof item === 'string') {
      cleanMultiline(item).split('\n').map((s) => s.trim()).filter(Boolean).forEach(pushLoose);
      continue;
    }

    if (hasType(item, 'HowToSection') || (Array.isArray(item.itemListElement) && !item.text)) {
      loose = null;
      const items = asArray(item.itemListElement)
        .flatMap((sub) => (hasType(sub, 'HowToSection') ? asArray(sub.itemListElement) : [sub]))
        .map(stepText)
        .flatMap((s) => s.split('\n'))
        .map((s) => s.trim())
        .filter(Boolean);
      if (items.length) groups.push({ title: cleanText(item.name || ''), items });
      continue;
    }

    stepText(item).split('\n').map((s) => s.trim()).filter(Boolean).forEach(pushLoose);
  }

  return groups.map((g) => ({ ...g, items: g.items.map(stripStepNumber) }));
}

// "1. Ofen vorheizen" → "Ofen vorheizen" (the list numbers it again).
function stripStepNumber(s) {
  return String(s).replace(/^\s*(?:schritt|step|étape|paso)?\s*\d{1,2}\s*[.):\-–]\s+/i, '').trim();
}

const NUTRITION_LINE = /^(?:nährwert\w*|nutrition\w*|valeurs? nutritionnelles?|información nutricional|pro portion\b|per serving\b|par portion\b|por (?:porción|ración)\b|(?:ca\.?\s*)?\d+\s*(?:kcal|kj)\b|[EFK]H?\s+\d+\s*g\b)/i;

/*
  Tidy what publishers put around the steps: a lone group titled
  "Zubereitung" under the heading "Zubereitung", and nutrition facts
  appended as the last "steps" (Chefkoch) — those become notes.
*/
function tidyRecipe(r) {
  for (const key of ['ingredients', 'steps']) {
    const groups = r[key];
    if (groups.length === 1 && (INGREDIENT_HEADING.test(groups[0].title) || STEP_HEADING.test(groups[0].title))) {
      groups[0].title = '';
    }
  }
  const last = r.steps[r.steps.length - 1];
  if (last) {
    const cut = last.items.findIndex((s) => NUTRITION_LINE.test(s));
    if (cut > 0) {
      r.notes.push(last.items.slice(cut).join(' · '));
      last.items = last.items.slice(0, cut);
    }
  }
  return r;
}

export function normalizeRecipeNode(node, baseUrl = '', index = null) {
  const r = emptyRecipe();
  if (!node || typeof node !== 'object') return r;

  r.name = cleanText(node.name || node.headline || '');
  r.description = cleanText(node.description || '');
  r.images = imageUrls(node.image || node.thumbnailUrl, baseUrl, index);
  r.author = personName(node.author || node.creator);
  r.yield = yieldText(node.recipeYield ?? node.yield);
  r.prepMinutes = durationToMinutes(node.prepTime);
  r.cookMinutes = durationToMinutes(node.cookTime);
  r.totalMinutes = durationToMinutes(node.totalTime) || (r.prepMinutes + r.cookMinutes);

  const ingredients = textList(node.recipeIngredient || node.ingredients);
  if (ingredients.length) r.ingredients = [{ title: '', items: ingredients }];

  r.steps = instructionGroups(node.recipeInstructions);

  r.keywords = (Array.isArray(node.keywords) ? node.keywords : String(node.keywords || '').split(','))
    .map((k) => cleanText(k))
    .filter(Boolean)
    .slice(0, 12);
  r.category = asArray(node.recipeCategory).map(cleanText).filter(Boolean).join(', ');
  r.cuisine = asArray(node.recipeCuisine).map(cleanText).filter(Boolean).join(', ');

  return tidyRecipe(r);
}

// ---------------------------------------------------------------
// Microdata (itemprop) — a fallback for sites without JSON-LD
// ---------------------------------------------------------------

function itempropValues(html, prop) {
  const out = [];
  const re = new RegExp(
    `<(\\w+)\\b([^>]*\\bitemprop\\s*=\\s*["'][^"']*\\b${prop}\\b[^"']*["'][^>]*)>([\\s\\S]*?)</\\1>`,
    'gi'
  );
  let m;
  while ((m = re.exec(html)) !== null) {
    const attrs = m[2];
    const content = attrs.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1];
    out.push(content != null ? content : m[3]);
  }
  // Void elements (<meta itemprop=… content=…>)
  const voidRe = new RegExp(`<(?:meta|link|img)\\b[^>]*\\bitemprop\\s*=\\s*["'][^"']*\\b${prop}\\b[^"']*["'][^>]*>`, 'gi');
  while ((m = voidRe.exec(html)) !== null) {
    const v = m[0].match(/\b(?:content|href|src)\s*=\s*["']([^"']*)["']/i)?.[1];
    if (v) out.push(v);
  }
  return out;
}

export function extractMicrodataRecipe(html = '', baseUrl = '') {
  const s = String(html || '');
  const start = s.search(/itemtype\s*=\s*["']https?:\/\/schema\.org\/Recipe["']/i);
  if (start < 0) return null;

  const scope = s.slice(Math.max(0, start - 200));
  const ingredients = [
    ...itempropValues(scope, 'recipeIngredient'),
    ...itempropValues(scope, 'ingredients'),
  ].map(cleanText).filter(Boolean);
  const steps = itempropValues(scope, 'recipeInstructions')
    .flatMap((v) => cleanMultiline(v).split('\n'))
    .map((v) => stripStepNumber(v))
    .filter(Boolean);

  if (!ingredients.length && !steps.length) return null;

  const r = emptyRecipe();
  r.name = cleanText(itempropValues(scope, 'name')[0] || '');
  r.description = cleanText(itempropValues(scope, 'description')[0] || '');
  r.images = imageUrls(itempropValues(scope, 'image'), baseUrl);
  r.yield = cleanText(itempropValues(scope, 'recipeYield')[0] || '');
  r.prepMinutes = durationToMinutes(itempropValues(scope, 'prepTime')[0]);
  r.cookMinutes = durationToMinutes(itempropValues(scope, 'cookTime')[0]);
  r.totalMinutes = durationToMinutes(itempropValues(scope, 'totalTime')[0]) || (r.prepMinutes + r.cookMinutes);
  if (ingredients.length) r.ingredients = [{ title: '', items: [...new Set(ingredients)] }];
  if (steps.length) r.steps = [{ title: '', items: steps }];
  return r;
}

// ---------------------------------------------------------------
// Page meta (Open Graph, Twitter, <title>)
// ---------------------------------------------------------------

export function extractPageMeta(html = '', baseUrl = '') {
  const s = String(html || '').slice(0, 600_000);
  const meta = {};

  const tagRe = /<meta\b[^>]*>/gi;
  let m;
  while ((m = tagRe.exec(s)) !== null) {
    const tag = m[0];
    const key = (tag.match(/\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i)?.[1] || '').toLowerCase();
    const content = tag.match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1] ?? tag.match(/\bcontent\s*=\s*'([^']*)'/i)?.[1];
    if (key && content != null && meta[key] == null) meta[key] = decodeEntities(content).trim();
  }

  const canonical = s.match(/<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>/i)?.[0]
    ?.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1] || '';

  return {
    title: cleanText(meta['og:title'] || meta['twitter:title'] || s.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || ''),
    description: (meta['og:description'] || meta['twitter:description'] || meta.description || '').trim(),
    image: absUrl(meta['og:image'] || meta['og:image:url'] || meta['og:image:secure_url'] || meta['twitter:image'] || '', baseUrl),
    siteName: cleanText(meta['og:site_name'] || ''),
    author: cleanText(meta.author || meta['article:author'] || ''),
    canonical: absUrl(canonical, baseUrl),
  };
}

// ---------------------------------------------------------------
// Free text: captions and copied recipes
// ---------------------------------------------------------------

const INGREDIENT_HEADING = /^(?:zutaten|zutatenliste|einkaufsliste|ingredients?|ingrédients?|ingredientes?|ingredienti|ingrediënten|材料|食材)(?=$|[^\p{L}\p{N}])/iu;
const STEP_HEADING = /^(?:zubereitung|anleitung|so geht'?s|so wird'?s gemacht|schritte|instructions?|directions?|method|preparation|steps?|how to make( it)?|préparation|étapes|instrucciones|preparación|elaboración|procedimento|preparazione|bereiding|作り方|手順)(?=$|[^\p{L}\p{N}])/iu;
const NOTE_HEADING = /^(?:tipps?|hinweise?|notizen|notes?|tips?|astuces?|consejos?|notas?|ポイント)(?=$|[^\p{L}\p{N}])/iu;
// "## REZEPT ##" between the story and the recipe: what follows is the dish.
const RECIPE_MARKER = /^(?:das )?(?:rezept|recipe|the recipe|recette|receta|ricetta|recept|レシピ)$/iu;
const SEPARATOR_LINE = /^[-–—_=#*~•·.+]{3,}$/;
const SERVINGS_WORD = /\b(?:stück|stk|portionen?|personen|servings?|serves|pieces?|cookies|kekse|plätzchen|muffins?|portions?|personnes|raciones|porciones|人分|個)\b/iu;
const FOR_HEADING = /^(?:für (?:den|die|das)|for the|pour (?:la|le|les)|para (?:el|la|los|las))\s+.{2,40}:?$/i;

const UNIT = [
  'g', 'gr', 'kg', 'mg', 'ml', 'cl', 'dl', 'l', 'el', 'tl', 'msp', 'prise', 'prisen', 'pck', 'pkg', 'päckchen', 'pkt',
  'becher', 'dose', 'dosen', 'bund', 'stk', 'stück', 'zehe', 'zehen', 'scheibe', 'scheiben', 'tasse', 'tassen', 'handvoll',
  'cup', 'cups', 'tbsp', 'tbs', 'tsp', 'oz', 'lb', 'lbs', 'pinch', 'clove', 'cloves', 'can', 'cans', 'slice', 'slices',
  'tablespoons?', 'teaspoons?', 'c\\.\\s?à\\.\\s?s', 'c\\.\\s?à\\.\\s?c', 'cs', 'cc', 'cucharadas?', 'cucharaditas?', 'taza', 'tazas',
  '大さじ', '小さじ', 'カップ', '個', '本', '枚',
].join('|');

const QTY = '(?:\\d+(?:[.,/]\\d+)?|[½¼¾⅓⅔⅛]|\\d+\\s*[½¼¾⅓⅔])(?:\\s*(?:-|–|bis|to)\\s*\\d+(?:[.,]\\d+)?)?';
const INGREDIENT_LINE = new RegExp(`^(?:${QTY})\\s*(?:(?:${UNIT})\\.?\\b|x\\b)?\\s*\\S`, 'i');
const UNIT_FIRST_LINE = new RegExp(`^(?:${UNIT})\\.?\\s+\\S`, 'i');
const BULLET = /^\s*(?:[-–—•·*▪︎◦●○✓✔☑️]|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]️?)\s*/u;
const NUMBERED = /^\s*(?:schritt|step|étape|paso)?\s*(\d{1,2})\s*[.):\-–]\s+(.+)$/i;
const NUMBER_EMOJI = /^\s*(\d)️?⃣\s*(.+)$/u;

function headingText(line) {
  return line
    .replace(BULLET, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}️]/gu, '')
    .replace(/^[#*_\s]+|[#*_\s]+$/g, '')
    .replace(/[:：]\s*$/, '')
    .trim();
}

function isNoiseLine(line) {
  return /^https?:\/\/\S+$/i.test(line) ||                          // a bare link (the share URL)
    /^(?:#\w[\w-]*\s*)+$/u.test(line) ||                         // only hashtags
    /^(?:@[\w.]+\s*)+$/.test(line) ||                               // only mentions
    /\b(?:link in (?:der )?bio|link im profil|folge? (?:mir|uns)|follow (?:me|us)|speicher(?:e|t)? (?:dir )?(?:das|den) (?:rezept|post)|save (?:this|for later)|comment\b.*\bfor the recipe)\b/i.test(line);
}

/** Lines that look like a quantity followed by something. */
export function looksLikeIngredient(line) {
  const s = String(line || '').replace(BULLET, '').trim();
  if (!s || s.length > 120) return false;
  return INGREDIENT_LINE.test(s) || UNIT_FIRST_LINE.test(s);
}

/**
 * Parse a free-text recipe (a caption or copied text).
 * Returns { recipe, score } — score ≥ 3 means "this is a recipe".
 */
export function parseRecipeText(text = '', { title = '' } = {}) {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+$/g, '').replace(/^\s+/, ''))
    .filter((l, i, arr) => l || (arr[i - 1] && arr[i - 1].trim()));

  const r = emptyRecipe();
  r.name = cleanText(title);

  let mode = 'intro';
  let group = null;
  const intro = [];
  const notes = [];
  let sawIngredientHeading = false;
  let sawStepHeading = false;
  let expectName = false;

  const startGroup = (kind, groupTitle = '') => {
    group = { title: groupTitle, items: [] };
    (kind === 'ingredients' ? r.ingredients : r.steps).push(group);
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (isNoiseLine(line) || SEPARATOR_LINE.test(line.replace(/\s+/g, ''))) continue;

    const head = headingText(line);
    const shortish = head.length <= 48;

    if (shortish && RECIPE_MARKER.test(head)) {
      expectName = true;
      continue;
    }

    // The line after the marker names the dish: "Linzer Plätzchen (26 Stück, ∅ 4,5 cm)".
    if (expectName && mode === 'intro' && !looksLikeIngredient(line) && head.length <= 120 &&
        !INGREDIENT_HEADING.test(head) && !STEP_HEADING.test(head)) {
      expectName = false;
      const paren = head.match(/\(([^)]*)\)\s*$/);
      r.name = head.replace(/\s*\([^)]*\)\s*$/, '').replace(/[:!.]+$/, '').trim();
      const servings = paren?.[1].split(/[,;]/).map((x) => x.trim()).find((x) => /\d/.test(x) && SERVINGS_WORD.test(x));
      if (servings && !r.yield) r.yield = servings;
      continue;
    }
    expectName = false;

    if (shortish && INGREDIENT_HEADING.test(head)) {
      mode = 'ingredients';
      sawIngredientHeading = true;
      const rest = head.replace(INGREDIENT_HEADING, '').replace(/^[\s(:–-]+|[\s):]+$/g, '');
      // "Zutaten für 4 Personen" → yield
      const servings = rest.match(/(?:für|for|pour|para)\s+(.+)$/i)?.[1];
      if (servings && !r.yield) r.yield = servings.trim();
      startGroup('ingredients');
      continue;
    }

    if (shortish && STEP_HEADING.test(head)) {
      mode = 'steps';
      sawStepHeading = true;
      startGroup('steps');
      continue;
    }

    if (shortish && NOTE_HEADING.test(head)) {
      mode = 'notes';
      continue;
    }

    // "Für 12 Lebkuchen:" opens the ingredient list and says how many.
    const forYield = head.match(/^(?:zutaten\s+)?(?:für|for|pour|para|per)\s+(\d[^:]{0,40}?)\s*[:：]?$/i);
    if (forYield && (mode === 'intro' || mode === 'ingredients')) {
      if (!r.yield) r.yield = forYield[1].trim();
      sawIngredientHeading = true;
      if (mode !== 'ingredients' || group?.items.length) startGroup('ingredients');
      mode = 'ingredients';
      continue;
    }

    // "TIPP beim Überziehen: Wenn du …" — a tip, wherever it stands.
    if (mode !== 'intro' && /^(?:tipps?|tip|hinweis|note|astuce|consejo|nota)\b[^:：]{0,30}[:：]\s*\S/i.test(head)) {
      notes.push(line.replace(BULLET, '').trim());
      mode = 'notes';
      continue;
    }

    // "Für den Teig:" inside the ingredient list starts a sub-group.
    // "Für den Teig:" / "Himbeer-Marmelade:" inside a list starts a sub-group.
    if ((mode === 'ingredients' || mode === 'steps') && /[:：]\s*$/.test(line.trim()) &&
        (FOR_HEADING.test(head) || (head.length <= 40 && !looksLikeIngredient(line)))) {
      startGroup(mode, head);
      continue;
    }

    const numbered = line.match(NUMBERED) || line.match(NUMBER_EMOJI);

    if (mode === 'intro' && looksLikeIngredient(line)) {
      mode = 'ingredients';
      startGroup('ingredients');
    }

    if (mode === 'ingredients') {
      // A numbered sentence after the ingredients is the first step.
      if (numbered && !looksLikeIngredient(numbered[2]) && numbered[2].length > 25) {
        mode = 'steps';
        startGroup('steps');
        group.items.push(numbered[2].trim());
        continue;
      }
      if (!looksLikeIngredient(line) && !BULLET.test(raw) && line.length > 70 && !sawStepHeading) {
        mode = 'steps';
        startGroup('steps');
        group.items.push(stripStepNumber(line));
        continue;
      }
      group.items.push(line.replace(BULLET, '').trim());
      continue;
    }

    if (mode === 'steps') {
      group.items.push(numbered ? numbered[2].trim() : stripStepNumber(line.replace(BULLET, '').trim()));
      continue;
    }

    if (mode === 'notes') {
      notes.push(line.replace(BULLET, '').trim());
      continue;
    }

    if (numbered) {
      // Numbered lines before any ingredient: steps without a heading.
      mode = 'steps';
      startGroup('steps');
      group.items.push(numbered[2].trim());
      continue;
    }

    intro.push(line);
  }

  r.ingredients = r.ingredients.filter((g) => g.items.length);
  r.steps = r.steps.filter((g) => g.items.length);
  r.notes = notes;

  // The first short intro line is usually the dish ("Cremige Tomatenpasta 🍝").
  if (!r.name && intro.length) {
    const first = headingText(intro[0]);
    if (first.length <= 90) {
      r.name = first.replace(/[!.]+$/, '');
      intro.shift();
    } else {
      // A long opener: its first sentence, without "Anzeige/" and emoji, names the dish.
      const sentence = first
        .replace(/^(?:anzeige|werbung|unbezahlte werbung|ad|sponsored|publicidad|publicité)\s*[/:|–-]?\s*/i, '')
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
        .split(/(?<=[.!?])\s/)[0]
        .replace(/[!.?\s]+$/, '')
        .trim();
      if (sentence.length >= 4 && sentence.length <= 90) r.name = sentence;
    }
  }
  r.description = intro.join('\n').trim();

  const ingredientCount = r.ingredients.reduce((n, g) => n + g.items.length, 0);
  const quantified = r.ingredients.reduce((n, g) => n + g.items.filter(looksLikeIngredient).length, 0);
  const stepCount = r.steps.reduce((n, g) => n + g.items.length, 0);

  let score = 0;
  if (sawIngredientHeading) score += 2;
  if (sawStepHeading) score += 1;
  score += Math.min(4, quantified);
  if (ingredientCount >= 3 && stepCount >= 1) score += 1;

  return { recipe: r, score };
}

// ---------------------------------------------------------------
// Captions: platform wrappers around the author's text
// ---------------------------------------------------------------

/*
  Instagram's og:description reads
    "1,234 likes, 56 comments - user on May 3, 2026: "the caption""
  (localized: "Gefällt 1.234 Mal, 56 Kommentare - …"). Keep the caption.
*/
export function cleanSocialCaption(text = '') {
  let s = decodeEntities(String(text || '')).trim();
  const quoted = s.match(/^[^"“]{0,160}?(?:likes?|comments?|gefällt|kommentare|j'aime|me gusta|comentarios|いいね)[^"“]{0,160}?[:：]\s*["“]([\s\S]*)["”]\s*\.?$/i);
  if (quoted) s = quoted[1];
  const onInstagram = s.match(/^[^"“\n]{1,80}\s(?:on|auf|sur|en)\s(?:Instagram|TikTok)\s*[:：]\s*["“]([\s\S]*)["”]\s*$/i);
  if (onInstagram) s = onInstagram[1];
  return s.trim();
}

export function urlsInText(text = '') {
  return [...new Set((String(text || '').match(/https?:\/\/[^\s<>"')\]]+/g) || [])
    .map((u) => u.replace(/[.,;:!?…]+$/, '')))];
}

// ---------------------------------------------------------------
// Platforms
// ---------------------------------------------------------------

export function socialPlatform(rawUrl = '') {
  let host = '';
  try {
    host = new URL(String(rawUrl)).hostname.toLowerCase().replace(/^www\.|^m\./, '');
  } catch {
    return '';
  }
  if (host === 'instagram.com' || host === 'instagr.am') return 'instagram';
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return 'tiktok';
  if (host === 'pin.it' || /(^|\.)pinterest\.[a-z.]+$/.test(host)) return 'pinterest';
  if (host === 'youtube.com' || host === 'youtu.be' || host === 'music.youtube.com') return 'youtube';
  if (host === 'facebook.com' || host === 'fb.watch' || host.endsWith('.facebook.com')) return 'facebook';
  if (host === 'threads.net' || host === 'threads.com') return 'threads';
  return '';
}

const FOOD_HOSTS = /(chefkoch|lecker|essen-und-trinken|kitchenstories|eatsmarter|springlane|gutekueche|kochbar|einfachbacken|dr-oetker|allrecipes|bbcgoodfood|seriouseats|food52|foodnetwork|epicurious|bonappetit|tasty\.co|delish|budgetbytes|minimalistbaker|marmiton|cuisineaz|750g|recetas|directoalpaladar|giallozafferano|cookpad|kurashiru|delishkitchen|smittenkitchen|recipetineats|halfbakedharvest|loveandlemons|cookieandkate|thekitchn|nytimes\.com\/.*cooking|cooking\.nytimes)/i;

/** A recipe is a likely reason to share this link. */
export function isLikelyRecipeUrl(rawUrl = '') {
  return !!recipeUrlKind(rawUrl);
}

/**
 * 'recipe' for a food site or a recipe path (the link is a recipe),
 * 'social' for a social post (often a recipe, often not), else null.
 */
export function recipeUrlKind(rawUrl = '') {
  const s = String(rawUrl || '');
  if (!/^https?:\/\//i.test(s)) return null;
  if (FOOD_HOSTS.test(s)) return 'recipe';
  if (/\/(?:rezept|rezepte|recipe|recipes|recette|recettes|receta|recetas|ricetta|ricette|recept|recepten|kochen|backen)\b/i.test(s)) return 'recipe';
  if (/(?:rezept|recipe|recette|receta|ricetta)/i.test(s)) return 'recipe';
  // Social video is where most recipes are found nowadays.
  return ['instagram', 'tiktok', 'pinterest', 'youtube', 'facebook'].includes(socialPlatform(s)) ? 'social' : null;
}

/** Number of ingredients and steps — what makes a recipe a recipe. */
export function recipeCounts(recipe) {
  const ingredients = (recipe?.ingredients || []).reduce((n, g) => n + (g.items?.length || 0), 0);
  const steps = (recipe?.steps || []).reduce((n, g) => n + (g.items?.length || 0), 0);
  return { ingredients, steps };
}

export function isUsableRecipe(recipe) {
  const { ingredients, steps } = recipeCounts(recipe);
  return ingredients >= 2 || (ingredients >= 1 && steps >= 1);
}

// ---------------------------------------------------------------
// HTML page → recipe (structured sources only)
// ---------------------------------------------------------------

export function extractStructuredRecipe(html = '', baseUrl = '') {
  const roots = extractJsonLd(html);
  const node = findRecipeNode(roots);
  if (node) {
    const r = normalizeRecipeNode(node, baseUrl, buildIdIndex(roots));
    if (isUsableRecipe(r)) return { recipe: r, source: 'json-ld' };
  }
  const micro = extractMicrodataRecipe(html, baseUrl);
  if (micro && isUsableRecipe(micro)) return { recipe: micro, source: 'microdata' };
  return null;
}

// ---------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------

function mdEscapeLine(s) {
  // A leading "#", ">" or "1." would turn an ingredient into markup.
  return String(s || '')
    .replace(/^(#{1,6}\s|>\s?|\d+[.)]\s)/, '\\$1')
    .replace(/\n+/g, ' ')
    .trim();
}

/**
 * Render a normalized recipe as YANTA markdown.
 *
 * labels: { ingredients, steps, notes, source, servings, prep, cook, total,
 *           formatMinutes(n) }
 * imageMarkdown: '![…](yanta-img://id)' or ''
 * mode: 'recipe' (only the recipe) | 'full' (plus description/caption)
 */
export function recipeToMarkdown(recipe, {
  labels,
  imageMarkdown = '',
  mode = 'recipe',
  sourceUrl = '',
  sourceName = '',
  extraText = '',
} = {}) {
  const r = recipe || emptyRecipe();
  const out = [];
  const fm = (n) => (labels.formatMinutes ? labels.formatMinutes(n) : `${n} min`);

  if (imageMarkdown) out.push(imageMarkdown, '');

  const facts = [];
  // "4" needs its label; "4 Portionen" / "Makes 12" already says it.
  if (r.yield) facts.push(/^\d+(?:[.,]\d+)?$/.test(r.yield) ? `${labels.servings}: ${r.yield}` : mdEscapeLine(r.yield));
  if (r.prepMinutes) facts.push(`${labels.prep}: ${fm(r.prepMinutes)}`);
  if (r.cookMinutes) facts.push(`${labels.cook}: ${fm(r.cookMinutes)}`);
  if (r.totalMinutes && r.totalMinutes !== r.prepMinutes && r.totalMinutes !== r.cookMinutes) {
    facts.push(`${labels.total}: ${fm(r.totalMinutes)}`);
  }
  if (facts.length) out.push(`> ${facts.join(' · ')}`, '');

  if (mode === 'full' && r.description) {
    out.push(...r.description.split('\n').map(mdEscapeLine), '');
  }

  if (r.ingredients.length) {
    out.push(`## ${labels.ingredients}`, '');
    for (const g of r.ingredients) {
      if (g.title) out.push(`### ${mdEscapeLine(g.title)}`, '');
      for (const item of g.items) out.push(`- ${mdEscapeLine(item)}`);
      out.push('');
    }
  }

  if (r.steps.length) {
    out.push(`## ${labels.steps}`, '');
    for (const g of r.steps) {
      if (g.title) out.push(`### ${mdEscapeLine(g.title)}`, '');
      g.items.forEach((item, i) => out.push(`${i + 1}. ${String(item).replace(/\n+/g, ' ').trim()}`));
      out.push('');
    }
  }

  if (r.notes?.length) {
    out.push(`## ${labels.notes}`, '');
    for (const n of r.notes) out.push(`- ${mdEscapeLine(n)}`);
    out.push('');
  }

  if (mode === 'full' && extraText) {
    out.push(...String(extraText).split('\n').map((l) => l.trimEnd()), '');
  }

  if (sourceUrl) {
    const name = sourceName || hostLabel(sourceUrl);
    const by = r.author ? ` · ${mdEscapeLine(r.author)}` : '';
    out.push('---', '', `${labels.source}: [${name.replace(/[[\]]/g, '')}](${sourceUrl})${by}`, '');
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function hostLabel(rawUrl = '') {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return String(rawUrl || '');
  }
}

// ---------------------------------------------------------------
// Model output → recipe (shape-checked, never trusted)
// ---------------------------------------------------------------

function looseGroups(value, max = 80) {
  const groups = [];
  for (const g of asArray(value)) {
    if (typeof g === 'string') {
      const s = cleanText(g);
      if (!s) continue;
      if (!groups.length || groups[groups.length - 1].title) groups.push({ title: '', items: [] });
      groups[groups.length - 1].items.push(s);
    } else if (g && typeof g === 'object') {
      const items = asArray(g.items || g.steps || g.ingredients)
        .map((x) => cleanText(typeof x === 'string' ? x : x?.text || ''))
        .filter(Boolean);
      if (items.length) groups.push({ title: cleanText(g.title || g.name || ''), items });
    }
  }
  let n = 0;
  return groups
    .map((g) => ({ ...g, items: g.items.slice(0, Math.max(0, max - n)).map((s) => { n++; return stripStepNumber(s.slice(0, 600)); }) }))
    .filter((g) => g.items.length);
}

/** JSON a language model wrote → the normalized shape, or null. */
export function normalizeLooseRecipe(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const r = emptyRecipe();
  r.name = cleanText(obj.name || obj.title || '').slice(0, 160);
  r.description = cleanText(obj.description || '').slice(0, 1200);
  r.yield = cleanText(String(obj.yield ?? obj.servings ?? '')).slice(0, 60);
  r.prepMinutes = durationToMinutes(obj.prepMinutes ?? obj.prepTime);
  r.cookMinutes = durationToMinutes(obj.cookMinutes ?? obj.cookTime);
  r.totalMinutes = durationToMinutes(obj.totalMinutes ?? obj.totalTime) || (r.prepMinutes + r.cookMinutes);
  r.ingredients = looseGroups(obj.ingredients);
  r.steps = looseGroups(obj.steps || obj.instructions);
  r.notes = asArray(obj.notes).map((x) => cleanText(String(x || ''))).filter(Boolean).slice(0, 20);
  return isUsableRecipe(r) ? r : null;
}

/** The first JSON object in a model reply (fenced or not). */
export function jsonFromModelText(text = '') {
  const s = String(text || '');
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const candidate = fenced || s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1);
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

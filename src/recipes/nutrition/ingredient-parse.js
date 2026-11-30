// ============================================================
// YANTA — one ingredient line → amounts and a food name
//
//   "150g Vollkornmehl (Weizen, Dinkel)"
//     → 150 g "Vollkornmehl", variants [Weizen, Dinkel]
//   "0,5 TL Natron (2,5g) + 2 EL Apfelessig (oder 2 TL Backpulver 1/2 Pck)"
//     → 2.5 g "Natron" (the grams in brackets beat the spoon)
//     + 2 EL "Apfelessig", alternative "2 TL Backpulver 1/2 Pck" (shown, not counted)
//
// Rules, in the order they apply:
//   - "+" joins two ingredients; both count.
//   - "(oder …)" / "or …" is an alternative: kept for display, never counted.
//   - "(2,5 g)" / "(ca. 200 g)" are the grams; "(à 360 g)" grams per piece.
//   - Other brackets are notes; a list in them ("Weizen, Dinkel") names
//     variants, of which the first is used.
//   - "60-80 ml" counts as the middle, "½" and "1 1/2" as numbers.
//   - "Salz und Pfeffer", "nach Geschmack", "zum Bestreuen": no amount,
//     nothing counted — listed as such, so nothing disappears silently.
// Pure: no DOM, no data. Grams come from units.js.
// ============================================================

import { UNIT_ALIASES, normalizeForTable, toGrams } from './units.js';

const FRACTIONS = { '½': '1/2', '¼': '1/4', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅛': '1/8', '⅕': '1/5' };

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu;
const BULLET = /^\s*(?:[-–—•·*▪◦●○✓✔☑]+|\d+[.)](?=\s))\s*/;

const OPTIONAL = /(?:\bn\.\s?b\.|\b(?:optional|nach (?:belieben|geschmack|bedarf)|zum (?:bestreuen|servieren|garnieren|anbraten|braten|einfetten|ausrollen|bestauben|bestäuben|verzieren|frittieren)|für die form|to (?:taste|serve|garnish)|for (?:frying|greasing|serving|dusting|garnish)|al gusto|au goût|à volonté|適量|少々)\b)/i;
const NO_AMOUNT = /^(?:etwas|ein wenig|wenig|some|a little|un peu|evtl\.?|eventuell)\s+/i;

function cleanLine(raw) {
  let s = String(raw || '')
    .replace(EMOJI, ' ')
    .replace(BULLET, '')
    .replace(/[½¼¾⅓⅔⅛⅕]/g, (m) => ` ${FRACTIONS[m]}`)
    .replace(/(\d)\s+(\d\/\d)/g, '$1+$2') // "1 1/2" → "1+1/2" (resolved by num())
    .replace(/\s+/g, ' ')
    .trim();
  // "Zwiebel(n)", "Ei(er)", "Scheibe/n", "Beet/e" → the singular
  s = s.replace(/\((?:n|en|e|s|er|nen)\)/gi, '').replace(/\/(?:n|en|e|s|er)\b/gi, '');
  return s;
}

function num(token) {
  const t = String(token).replace(',', '.').trim();
  if (t.includes('+')) return t.split('+').reduce((a, b) => a + num(b), 0);
  if (/^\d+\/\d+$/.test(t)) {
    const [a, b] = t.split('/').map(Number);
    return b ? a / b : NaN;
  }
  return Number(t);
}

// Fractions first: in "1/2" the plain-number branch would stop at "1".
const QTY_RE = /^(?:ca\.?|circa|etwa|ungefähr|about|approx\.?|env\.?|environ|aprox\.?)?\s*(\d+\+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?)\s*(?:(?:-|–|bis|to|à|a)\s*(\d+(?:[.,]\d+)?|\d+\/\d+))?/i;

function unitAt(s) {
  // Longest alias that starts here, followed by a non-letter.
  const m = s.match(/^([a-zäöüß.]+|[^\s\d]{1,3})/i);
  if (!m) return null;
  const words = [m[1], m[1].replace(/\.+$/, '')];
  for (const w of words) {
    const key = w.toLowerCase();
    if (UNIT_ALIASES[key]) return { unit: UNIT_ALIASES[key], length: m[1].length };
  }
  // Japanese units directly before a number ("大さじ2") are handled by the caller.
  return null;
}

/** Split on top-level "+" and pull out bracketed groups. */
function splitTopLevel(s, sep) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if (depth === 0 && s.startsWith(sep, i)) {
      parts.push(cur);
      cur = '';
      i += sep.length - 1;
      continue;
    }
    cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

const GRAMS_EACH_ANYWHERE = /(?:^|\s)(à|je|each|per)\s*(\d+(?:[.,]\d+)?)\s*(g|gr|gramm|kg|ml|l)\b\.?/i;
const GRAMS_IN_BRACKETS = /^(?:ca\.?|circa|etwa|about|approx\.?|=)?\s*(à|je|each|per)?\s*(\d+(?:[.,]\d+)?)\s*(g|gr|gramm|kg|ml|l)\b\.?(?:\s*(?:abgetropft|drained|netto|ohne schale|geschält))?$/i;

function parsePart(text) {
  const out = {
    text,
    qty: null,
    qtyMax: null,
    unit: null,
    name: '',
    notes: [],
    variants: [],
    alternatives: [],
    gramsHint: null,
    gramsEach: null,
    optional: false,
  };

  let s = text;

  // "2 (6 ounce) cans", "1 (400 g) Dose": the bracket is the size of one.
  const size = s.match(/^(\d+(?:[.,]\d+)?|\d+\/\d+)\s*[([]\s*(\d+(?:[.,]\d+)?)\s*(g|gr|kg|ml|l|oz|ounces?|lbs?|pounds?)\.?\s*[)\]]/i);
  if (size) {
    out.gramsEach = num(size[2]) * massOrVolumeGrams(size[3]);
    s = `${size[1]} ${s.slice(size[0].length)}`;
  }

  // Brackets (innermost first, nested ones too): alternatives, grams, notes.
  const bracket = (_, inner) => {
    const v = inner.trim();
    if (!v) return ' ';
    if (/^(?:oder|or|alternativ(?:ly)?|ou|o)\b/i.test(v)) {
      out.alternatives.push(v.replace(/^(?:oder|or|alternativ(?:ly)?|ou|o)\s*:?\s*/i, ''));
      return ' ';
    }
    // "(à 560 g, Abtropfgewicht 340 g)": what ends up in the dish is the drained weight.
    const drained = v.match(/(?:abtropfgewicht|drained(?: weight)?)\s*:?\s*(\d+(?:[.,]\d+)?)\s*(g|kg)\b/i);
    if (drained) {
      out.gramsEach = num(drained[1]) * massOrVolumeGrams(drained[2]);
      out.drained = true;
      return ' ';
    }
    const g = v.match(GRAMS_IN_BRACKETS) || v.match(GRAMS_EACH_ANYWHERE);
    if (g) {
      // "(TK à 500 g)": the words before "à" stay as a note.
      const before = g.index > 0 ? v.slice(0, g.index).trim() : '';
      if (before) out.notes.push(before);
      const n = num(g[2]);
      const unit = g[3].toLowerCase();
      const grams = unit === 'kg' ? n * 1000 : unit === 'l' ? n * 1000 : n;
      if (g[1]) out.gramsEach = grams;
      else out.gramsHint = grams;
      return ' ';
    }
    if (OPTIONAL.test(v)) {
      out.optional = true;
      return ' ';
    }
    // "Röstzwiebeln (ca. 2 - 3 EL)": the amount stands in the brackets.
    const amount = v.match(/^(?:ca\.?|etwa|about)?\s*(\d+(?:[.,]\d+)?)\s*(?:-|–|bis)?\s*(\d+(?:[.,]\d+)?)?\s*([a-zäöü]+)\.?$/i);
    if (amount && UNIT_ALIASES[amount[3].toLowerCase()]) {
      out.bracketAmount = { qty: amount[2] ? (num(amount[1]) + num(amount[2])) / 2 : num(amount[1]), unit: UNIT_ALIASES[amount[3].toLowerCase()] };
      return ' ';
    }
    out.notes.push(v);
    // "(Weizen, Dinkel)" / "(Weizen oder Dinkel)" — variants of the same thing
    const list = v.split(/\s*(?:,|\/|\boder\b|\bor\b)\s*/i).map((x) => x.trim()).filter(Boolean);
    if (list.length > 1 && list.every((x) => x.length <= 24 && !/\d/.test(x))) out.variants.push(...list);
    return ' ';
  };
  for (let guard = 0; guard < 4 && /[([][^()[\]]*[)\]]/.test(s); guard++) {
    s = s.replace(/[([]([^()[\]]*)[)\]]/g, bracket);
  }
  s = s.replace(/[()[\]]/g, ' ');

  // "75g parmesan, plus extra to serve": the extra is optional, the 75 g are not.
  s = s.replace(/\s*,?\s*(?:plus|und|and|\+)\s+(?:extra|more|mehr|a little|some|etwas|ein wenig)\b.*$/i, '');

  if (OPTIONAL.test(s)) {
    out.optional = true;
    s = s.replace(OPTIONAL, ' ');
  }

  s = s.replace(/\s+/g, ' ').trim().replace(/^[,;:]\s*/, '');
  s = s.replace(NO_AMOUNT, '');

  // Japanese: "砂糖 大さじ2" / "卵 2個" — name first, unit+number after.
  const ja = s.match(/^(.+?)\s*(大さじ|小さじ|カップ)\s*(\d+(?:\.\d+)?|\d\/\d)\s*$/) ||
    s.match(/^(.+?)\s*(\d+(?:\.\d+)?)\s*(g|ml|個|本|枚)\s*$/);
  if (ja && /[぀-ヿ一-龯]/.test(s)) {
    const [, name, a, b] = ja;
    const isUnitFirst = /大さじ|小さじ|カップ/.test(a);
    out.name = name.trim();
    out.qty = num(isUnitFirst ? b : a);
    out.unit = UNIT_ALIASES[isUnitFirst ? a : b] || null;
    return out;
  }

  // "2 x 400g tins plum tomatoes": count times size.
  const times = s.match(/^(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l)\b\.?\s*/i);
  if (times) {
    out.gramsEach = num(times[2]) * massOrVolumeGrams(times[3]);
    s = `${times[1]} ${s.slice(times[0].length)}`;
  }

  // Leading quantity.
  const q = s.match(QTY_RE);
  if (q && q.index === 0 && q[0].trim()) {
    const a = num(q[1].replace(/^\+/, ''));
    const b = q[2] ? num(q[2]) : null;
    if (Number.isFinite(a)) {
      out.qty = b && b > a ? (a + b) / 2 : a;
      out.qtyMax = b && b > a ? b : null;
      s = s.slice(q[0].length).trim();
    }
  }

  // Unit right after the number ("150g", "3TL", "2 EL", "1 Pck.").
  const u = unitAt(s);
  if (u) {
    out.unit = u.unit;
    s = s.slice(u.length).replace(/^\.\s*/, '').trim();
    // "Prise Salz", "Msp. Zimt", "Handvoll Spinat" — a unit without a number means one.
    if (out.qty == null) out.qty = 1;
  }
  // "800g / 28 oz tomatoes", "60g / 4 tbsp butter": the second measure repeats the first.
  s = s.replace(/^\/\s*\d+(?:[.,]\d+)?(?:\s*-\s*\d+)?\s*[a-zäöü]+\.?\s*/i, '').trim();
  if (out.qty == null && out.bracketAmount) {
    out.qty = out.bracketAmount.qty;
    out.unit = out.bracketAmount.unit;
  }

  // "Mehl: 200 g" / "Butter 100 g" — amount at the end.
  if (out.qty == null) {
    const tail = s.match(/[:\s](\d+(?:[.,]\d+)?)\s*(g|kg|ml|l|el|tl)\.?\s*$/i);
    if (tail) {
      out.qty = num(tail[1]);
      out.unit = UNIT_ALIASES[tail[2].toLowerCase()] || null;
      s = s.slice(0, tail.index).replace(/[:\s]+$/, '');
    }
  }

  // "von 1 Zitrone", "of 1 lemon" after "Saft"/"Abrieb" stay in the name.
  s = s.replace(/^(?:of|de|d’|d')\s+/i, '');

  // "Muskatnuss, frisch gerieben" → name "Muskatnuss", note "frisch gerieben"
  const comma = s.indexOf(',');
  if (comma > 0) {
    out.notes.push(s.slice(comma + 1).trim());
    s = s.slice(0, comma);
  }

  // "… plus a little extra for frying", "+ etwas mehr": not part of the amount.
  s = s.replace(/\s+(?:plus|und|and)\s+(?:a little|some|etwas|ein wenig)\b.*$/i, '').trim();

  // "Öl oder Butter" → Öl, alternative Butter.
  // "sunflower or vegetable oil" → the noun is shared: sunflower oil, alternative vegetable oil.
  const or = s.match(/^(.*?)\s+(?:oder|or|ou|o)\s+(.+)$/i);
  if (or) {
    const [, left, right] = or;
    const rightWords = right.trim().split(/\s+/);
    if (!/\d/.test(right) && left.trim().split(/\s+/).length === 1 && rightWords.length >= 2 && /^[a-z]/.test(left.trim())) {
      s = `${left.trim()} ${rightWords[rightWords.length - 1]}`;
    } else {
      s = left;
    }
    out.alternatives.push(right.trim());
  }

  // "… Vollkornmehl - funktioniert auch mit Hafermehl": a remark, not the name.
  const dash = s.match(/^(.*?)\s+[-–—]\s+(\S+(?:\s+\S+){2,}.*)$/);
  if (dash) {
    out.notes.push(dash[2].trim());
    s = dash[1];
  }

  // "cornflour / corn starch": two names for one thing — keep the first.
  s = s.replace(/\s+\/\s+.*$/, '');

  // "carrots trimmed and finely chopped": how it is cut is not what it is.
  // ("canned crushed tomatoes" keeps "crushed": nothing but "canned" would be left.)
  const prep = s.match(/^(.*?\S)\s+(?:trimmed|peeled|deseeded|seeded|finely|roughly|thinly|coarsely|chopped|sliced|diced|minced|grated|picked|halved|crushed|cut|drained|rinsed|torn|shredded|softened|melted|beaten|cubed)\b.*$/i);
  if (prep && !/^(?:(?:canned|tinned|fresh|frozen|dried|large|small|medium|whole|ripe)\s*)+$/i.test(prep[1].trim())) s = prep[1];

  // "garlic cloves", "celery stick", "beef bouillon cubes": the unit after the name.
  const words = s.trim().split(/\s+/);
  const tailUnit = words.length > 1 ? UNIT_ALIASES[words[words.length - 1].toLowerCase()] : null;
  if (tailUnit && !MEASURE_UNITS.has(tailUnit)) {
    if (!out.unit || out.unit === 'stk') out.unit = tailUnit;
    s = words.slice(0, -1).join(' ');
  }

  out.name = s.replace(/\s+/g, ' ').trim()
    // Brand names in capitals ("BÜRGER Maultaschen") say nothing about the food.
    .replace(/\b[A-ZÄÖÜ]{3,}\b\s*/g, (w) => (/^(?:TK|EL|TL)$/.test(w.trim()) ? w : ''))
    .replace(/^(?:EACH|each|je)\s+/, '')
    .trim();

  // "Salz und Pfeffer", "salt and black pepper", "Salz, Pfeffer": to taste.
  // A lone "Salz" or "Pfeffer" too; a lone "Paprika" may be the vegetable.
  if (SEASONING_ONLY.test(normalizeForTable(out.name)) &&
      (/\s/.test(out.name.trim()) || /^(?:salz|pfeffer|salt|pepper)$/.test(normalizeForTable(out.name)))) {
    out.seasoning = true;
  }

  // "salt and black pepper" with an amount: the salt is what counts (sodium).
  if (out.seasoning) out.name = out.name.split(/\s+(?:und|and|,)\s+|,\s*/)[0];

  // Brühe by the spoon or cube is the powder, by the litre the broth.
  if (/(bruhe|bouillon|fond|stock)$/.test(normalizeForTable(out.name)) &&
      (['tl', 'el', 'wurfel', 'pck', 'prise'].includes(out.unit) || /\b(gekornt|gekornte|instant|pulver|granulat)\b/.test(normalizeForTable(out.notes.join(' '))) && ['tl', 'el'].includes(out.unit))) {
    out.name = `${out.name} Pulver`;
  }

  // Juice and zest of a citrus fruit: not the whole fruit.
  const lower = normalizeForTable(`${out.name} ${out.notes.join(' ')}`);
  const citrus = lower.match(/(zitrone|limette|orange|lemon|lime)/);
  if (citrus && /\b(saft|juice|ausgepresst)\b/.test(lower) && !/saft$/.test(normalizeForTable(out.name).split(' ').pop() || '')) {
    out.juiceOf = citrus[1];
  } else if (citrus && /(abrieb|schale|zest|gerieben|grated)/.test(lower)) {
    out.zestOf = citrus[1];
  }
  if (/^(?:saft|juice)\s+(?:einer|eines|von|of|from|1)\s+/i.test(out.name)) {
    out.qty = out.qty ?? 1;
  }
  return out;
}

// Units that measure (g, ml, EL …), as opposed to the ones that count things.
const MEASURE_UNITS = new Set(['g', 'kg', 'mg', 'oz', 'lb', 'ml', 'cl', 'dl', 'l', 'el', 'tl', 'cup']);

const SEASONING_ONLY = /^(?:(?:salz|pfeffer|salt|pepper|black|schwarzer?|weisser?|bunter?|muskat|muskatnuss|nutmeg|zucker|sugar|chili|paprika|and|und|oder|or|etwas|frisch|gemahlener?|ground|fresh)\s*)+$/;

/**
 * Parse one ingredient line.
 * Returns { raw, parts: [...] } — each part with qty/unit/name, notes,
 * variants, alternatives and, where knowable, grams:
 *   grams: number|null, gramsBasis: 'mass'|'volume'|'piece'|'unit'|'hint'|null,
 *   skip: null | 'no-amount' | 'optional' | 'unknown-unit'
 */
export function parseIngredientLine(raw) {
  const line = cleanLine(raw);
  const parts = splitTopLevel(line, ' + ').flatMap((p) => splitTopLevel(p, '+ '))
    .map(parsePart)
    .filter((p) => p.name || p.qty != null);

  for (const p of parts) {
    const amount = resolveGrams(p);
    p.grams = amount?.grams ?? null;
    p.gramsBasis = amount?.basis ?? null;
    // Optional things ("zum Bestreuen", "n. B.") keep their grams for display but are not summed.
    p.skip = p.seasoning && p.grams == null ? 'to-taste'
      : p.optional ? 'optional'
      : p.grams != null ? null : p.qty == null ? 'no-amount' : 'unknown-unit';
  }

  return { raw: String(raw || ''), parts };
}

function massOrVolumeGrams(unit) {
  const u = String(unit).toLowerCase();
  if (u === 'kg' || u === 'l') return 1000;
  if (u.startsWith('oz') || u.startsWith('ounce')) return 28.35;
  if (u.startsWith('lb') || u.startsWith('pound')) return 453.6;
  return 1;
}

// Juice of one fruit, zest of one fruit (g).
const JUICE_G = { zitrone: 40, lemon: 40, limette: 25, lime: 25, orange: 80 };
const ZEST_G = { zitrone: 2, lemon: 2, limette: 1, lime: 1, orange: 3 };
const JUICE_NAME = { zitrone: 'Zitronensaft', lemon: 'Zitronensaft', limette: 'Limettensaft', lime: 'Limettensaft', orange: 'Orangensaft' };

function resolveGrams(p) {
  if (p.gramsHint != null) return { grams: p.gramsHint, basis: 'hint' };
  if (p.juiceOf) {
    p.name = JUICE_NAME[p.juiceOf];
    if (!p.unit || p.unit === 'stk') return { grams: (p.qty ?? 1) * JUICE_G[p.juiceOf], basis: 'piece' };
  }
  if (p.zestOf && (!p.unit || p.unit === 'stk')) {
    return { grams: (p.qty ?? 1) * ZEST_G[p.zestOf], basis: 'piece' };
  }
  if (p.qty == null) {
    // "Salz und Pfeffer", "Öl zum Braten": nothing to count.
    return null;
  }
  if (p.gramsEach != null && (!p.unit || ['stk', 'pck', 'dose', 'glas', 'becher'].includes(p.unit))) {
    return { grams: p.qty * p.gramsEach, basis: 'hint' };
  }
  return toGrams(p.qty, p.unit, p.name);
}

/** The words that name the food, for matching ("Kirschtomate", "Vollkornmehl"). */
export function foodNameOf(part) {
  return normalizeForTable(part?.name || '');
}

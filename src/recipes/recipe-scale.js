// ============================================================
// YANTA — recipe amounts for another number of servings
//
// "12 Lebkuchen" → 18: every amount in the ingredient list is multiplied
// by 1.5, where the line says how much — and only there:
//
//   "150g Vollkornmehl (Weizen, Dinkel)"      → "225g Vollkornmehl (Weizen, Dinkel)"
//   "0,5 TL Natron (2,5g) + 2 EL Apfelessig"  → "¾ TL Natron (3,5g) + 3 EL Apfelessig"
//   "60-80ml Pflanzenmilch"                   → "90-120ml Pflanzenmilch"
//   "75g Dinkelmehl (630)"                    → the flour type stays 630
//   "2 Dosen (à 400 g) Tomaten"               → 3 Dosen, still 400 g each
//   "100g Schokolade (100%ige)"               → 100 % stays
//
// A number scales when it starts the line (or a part after "+", "oder",
// "/"), when a unit follows it, or after "Saft von"; it stays when it is
// a size per piece ("à 400 g", "2 x 400 g", "1 (400 g) Dose", the grams of
// a can), a percentage, a temperature, a time, a flour type or a size.
//
// The result keeps the line's own way of writing numbers: "150g" stays
// without a space, "1/2" becomes "1" or "¾", a comma stays a comma.
// Grams are rounded the way one weighs (to 5 g from 100 g up), spoons
// and pieces to quarters and thirds.
//
// Pure: works on text, returns spans. The editor and the preview show
// the spans in place of the numbers; nothing is written unless the user
// asks for it.
// ============================================================

import { UNIT_ALIASES } from './nutrition/units.js';

const FRACTION_CHARS = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8 };
const NICE_FRACTIONS = [[0, ''], [1 / 4, '¼'], [1 / 3, '⅓'], [1 / 2, '½'], [2 / 3, '⅔'], [3 / 4, '¾'], [1, '']];

// "1 1/2", "1/2", "1½", "½", "0,5", "150"
const NUMBER = /(\d+\s+\d+\/\d+|\d+\/\d+|\d*[½¼¾⅓⅔⅛]|\d+(?:[.,]\d+)?)/g;

const SMALL_METRIC = new Set(['g', 'mg', 'ml', 'cl', 'dl']);
const BIG_METRIC = new Set(['kg', 'l']);
const IMPERIAL = new Set(['oz', 'lb']);
// Grams in brackets after these are the size of one, not an amount.
const CONTAINERS = new Set(['dose', 'glas', 'pck', 'becher', 'beutel', 'rolle']);

const NEVER_AFTER = /^\s*(?:%|‰|°|grad\b|min\b|minuten|minutes?|std\b|stunden?|hours?|sek|sec|-?korn|er\b|cm\b|mm\b|kcal|kj\b|mal\b|times\b|jahre?|years?)/iu;
const NEVER_BEFORE = /(?:(?<![\p{L}])(?:type|typ|größe|groesse|gr\.|nr\.?|no\.?|size|grad|à|a|je|each|per|pro)|[x×*])\s*$/iu;
const PER_PIECE_BRACKET = /^\s*(?:à|a|je|each|per)\b/iu;
const DRAINED = /(?:abtropfgewicht|drained(?:\s+weight)?|netto)\s*:?\s*$/iu;
const PART_START = /(?:^|[+/;]|\boder\b|\bor\b|\bund\b|\band\b|\bvon\b|\bof\b|\bca\.?|\betwa|\bcirca|\babout|\bapprox\.?|\(|,)\s*$/iu;
const RANGE_JOIN = /^\s*(?:-|–|—|bis|to|a)\s*$/iu;
const JP_UNIT_BEFORE = /(?:大さじ|小さじ|カップ)\s*$/u;

/** The value of one number token, or NaN. */
export function parseAmount(token) {
  const s = String(token).trim();
  const mixed = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = s.match(/^(\d+)\/(\d+)$/);
  if (frac) return Number(frac[2]) ? Number(frac[1]) / Number(frac[2]) : NaN;
  const uni = s.match(/^(\d*)([½¼¾⅓⅔⅛])$/);
  if (uni) return Number(uni[1] || 0) + FRACTION_CHARS[uni[2]];
  return Number(s.replace(',', '.'));
}

/** The unit right after position `at`, canonical ('g', 'el', 'dose' …), or null. */
function unitAfter(text, at) {
  const m = text.slice(at).match(/^\s?([\p{L}.]+)/u);
  if (!m) return null;
  const word = m[1].toLowerCase();
  return UNIT_ALIASES[word] || UNIT_ALIASES[word.replace(/\.+$/, '')] || null;
}

function unitKind(unit) {
  if (SMALL_METRIC.has(unit)) return 'small';
  if (BIG_METRIC.has(unit)) return 'big';
  if (IMPERIAL.has(unit)) return 'imperial';
  return 'count';
}

/** Is `at` inside a bracket, and where does that bracket open? */
function openBracketBefore(text, at) {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch === ')' || ch === ']') depth++;
    else if (ch === '(' || ch === '[') {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

const trimNumber = (s) => s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/**
 * One amount in the line's style.
 * @param style { fraction: bool, decimal: ',' | '.' }
 */
export function formatAmount(value, kind, style) {
  const dec = (s) => (style.decimal === ',' ? s.replace('.', ',') : s);
  if (!(value > 0)) return '0';

  if (kind === 'small') {
    if (value >= 100) return String(Math.round(value / 5) * 5);
    if (value >= 10) return String(Math.round(value));
    return dec(trimNumber((Math.round(value * 2) / 2).toFixed(1)));
  }
  if (kind === 'big') return dec(trimNumber((Math.round(value * 100) / 100).toFixed(2)));

  // Spoons, cups, pieces, ounces: quarters and thirds.
  if (value >= 10) return String(Math.round(value));
  const whole = Math.floor(value);
  let best = NICE_FRACTIONS[0];
  for (const f of NICE_FRACTIONS) {
    if (Math.abs(value - whole - f[0]) < Math.abs(value - whole - best[0])) best = f;
  }
  const w = whole + (best[0] === 1 ? 1 : 0);
  if (!best[1]) return String(w || (kind === 'count' ? '¼' : '0'));
  if (!style.fraction) {
    // "0,5 TL" stays decimal: "0,75 TL", thirds round to quarters.
    const q = Math.round(value * 4) / 4;
    return dec(trimNumber(q.toFixed(2)));
  }
  return `${w || ''}${best[1]}`;
}

/**
 * The amounts in one ingredient line, scaled.
 * @returns [{ from, to, text }] — replace text.slice(from, to) with `text`
 */
export function scaleLineSpans(line, factor, { decimal = ',' } = {}) {
  const text = String(line || '');
  if (!(factor > 0) || factor === 1) return [];

  const spans = [];
  let prev = null; // last number looked at: { end, scaled, kind }
  let leadingUnit = null; // unit of the line's first amount
  let sawAmount = false;

  for (const m of text.matchAll(NUMBER)) {
    const token = m[1];
    const from = m.index;
    const to = from + token.length;
    const before = text.slice(0, from);
    const after = text.slice(to);

    // Part of a word or code ("B12", "3-Korn", "x2"): not an amount.
    if (/[\p{L}\d]$/u.test(before) && !JP_UNIT_BEFORE.test(before)) { prev = null; continue; }
    if (/^\d/.test(after)) { prev = null; continue; }

    // "1.000 g" in a recipe that writes "0,5": a thousands separator.
    const thousands = decimal === ',' && /^\d{1,3}\.\d{3}$/.test(token);
    const value = thousands ? Number(token.replace('.', '')) : parseAmount(token);
    if (!Number.isFinite(value)) { prev = null; continue; }

    // "60-80 ml": the unit after the range is the first number's too.
    const range = after.match(/^\s*(?:-|–|—|bis|to)\s*(?:\d+\/\d+|\d+(?:[.,]\d+)?)/u);
    const unit = unitAfter(text, to) || (range ? unitAfter(text, to + range[0].length) : null);
    const bracketAt = openBracketBefore(text, from);
    const inBracket = bracketAt >= 0;
    const bracketHead = inBracket ? text.slice(bracketAt + 1, from) : '';

    let scale = false;
    let kind = unit ? unitKind(unit) : 'count';

    const rangeEnd = prev && prev.scaled && RANGE_JOIN.test(text.slice(prev.end, from));

    if (NEVER_AFTER.test(after)) {
      scale = false;
    } else if (rangeEnd) {
      scale = true;
      if (!unit) kind = prev.kind;
    } else if (NEVER_BEFORE.test(before) || DRAINED.test(before)) {
      scale = false;
    } else if (inBracket && PER_PIECE_BRACKET.test(bracketHead)) {
      scale = false;
    } else if (inBracket && /^\s*$/.test(text.slice(0, bracketAt).replace(/^\s*(?:[-–•*]\s*)?\d+(?:[.,]\d+)?\s*$/, ''))) {
      // "1 (400 g) Dose": the bracket right after a bare count is one piece.
      scale = false;
    } else if (inBracket && leadingUnit && CONTAINERS.has(leadingUnit) && unit && unitKind(unit) !== 'count' && !/^\s*(?:oder|or)\b/iu.test(bracketHead)) {
      // "1 Dose Tomaten (400 g)": the size of the can.
      scale = false;
    } else if (unit || JP_UNIT_BEFORE.test(before)) {
      scale = true;
    } else if (!inBracket || /^\s*(?:oder|or|ou|o)\b/iu.test(bracketHead)) {
      // No unit: a count ("2 Eier", "1/2 Vanilleschote") where a part starts.
      const head = text.slice(0, from).replace(/^\s*(?:[-–•*]|\d+[.)])\s+/, '');
      scale = !head.trim() || PART_START.test(head);
    }

    if (scale && !sawAmount) leadingUnit = unit;
    if (scale) sawAmount = true;

    if (scale) {
      const fraction = /[/½¼¾⅓⅔⅛]/.test(token);
      const outDecimal = thousands ? decimal : /,/.test(token) ? ',' : /\./.test(token) ? '.' : decimal;
      const scaled = formatAmount(value * factor, kind, { fraction: fraction || (!/[.,]/.test(token) && kind !== 'small'), decimal: outDecimal });
      if (scaled !== token) spans.push({ from, to, text: scaled, original: token });
    }

    prev = { end: to, scaled: scale, kind };
  }

  return spans;
}

/** The line with its spans applied. */
export function applySpans(line, spans) {
  let out = String(line || '');
  for (const s of [...spans].sort((a, b) => b.from - a.from)) {
    out = out.slice(0, s.from) + s.text + out.slice(s.to);
  }
  return out;
}

/** ',' when the recipe writes "0,5", '.' for "0.5", else the fallback. */
export function decimalOf(lines, fallback = ',') {
  for (const l of lines) {
    if (/\d,\d/.test(l)) return ',';
    if (/\d\.\d/.test(l)) return '.';
  }
  return fallback;
}

/** "Portionen" with 1 → "Portion", "Kekse" → "Keks"; other words as they are. */
const SINGULAR = {
  portionen: 'Portion', personen: 'Person', kekse: 'Keks', plätzchen: 'Plätzchen', scheiben: 'Scheibe',
  servings: 'serving', portions: 'portion', pieces: 'piece', cookies: 'cookie', muffins: 'muffin', people: 'person',
  slices: 'slice', bars: 'bar', balls: 'ball', kugeln: 'Kugel', waffeln: 'Waffel', taler: 'Taler',
};

export function yieldLabelFor(label, count) {
  const s = String(label || '').trim();
  if (count !== 1) return s;
  return s.replace(/[\p{L}]+$/u, (w) => {
    const one = SINGULAR[w.toLowerCase()];
    if (!one) return w;
    return w[0] === w[0].toUpperCase() ? one[0].toUpperCase() + one.slice(1) : one;
  });
}

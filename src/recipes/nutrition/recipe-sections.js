// ============================================================
// YANTA — where a note keeps its recipe
//
// Finds the ingredient list and the yield in any note, not only the ones
// the recipe importer wrote: "## Zutaten" (any heading level, any of the
// app's languages), "**Zutaten für 4 Portionen**" or a plain "Zutaten:"
// line. Group titles ("### Teig", "Für die Creme:") are skipped, the
// list ends at the next heading of the same level or at "Zubereitung".
//
// The yield comes from the facts line the importer writes
// ("> 4 Portionen · Vorbereitung: 20 Min."), a "Portionen: 4" line, or
// the heading itself ("Zutaten für 26 Stück"). It needs a yield word —
// "Vorbereitung: 20 Min." is not 20 servings.
//
// Pure and cheap (one pass over the lines): the editor runs it on every
// change.
// ============================================================

const INGREDIENTS = '(?:zutaten|ingredients?|ingredientes|ingr[ée]dients|ingredienti|材料)';
// Also ends the list: a nutrition table the user inserted under it.
const STEPS = /^(?:nährwerte|naehrwerte|nutrients|nutrition|nutrientes|valeurs nutritionnelles|栄養成分|zubereitung|anleitung|so geht'?s|steps|instructions|method|directions|preparation|preparaci[óo]n|pr[ée]paration|procedimento|作り方|手順)(?![\p{L}\p{N}])/iu;

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const LABEL_LINE = new RegExp(`^\\s*(?:\\*\\*|__)?\\s*(${INGREDIENTS})(?![\\p{L}\\p{N}])(.*?)(?:\\*\\*|__)?\\s*:?\\s*(?:\\*\\*|__)?\\s*$`, 'iu');
const INGREDIENT_TITLE = new RegExp(`^${INGREDIENTS}(?![\\p{L}\\p{N}])(.*)$`, 'iu');
const LIST_ITEM = /^\s*(?:[-*+•]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;

const YIELD_WORD = /(?:portion|person|pers\.|stück|stk\b|servings?|serves|makes|pieces?|raciones|porciones|personas|personnes|parts?\b|人分|個|枚|muffins?|kekse|plätzchen|cookies|scheiben|slices?|riegel|bars?\b|taler|brötchen|waffeln|pancakes|pfannkuchen|kugeln|balls)/iu;
const SERVINGS_LABEL = /^(?:portionen|serves|servings|raciones|porciones|portions|分量|yield)\s*:?\s*(\d+(?:[.,]\d+)?)/iu;

/**
 * "4 Portionen" → { count: 4, unit: 'portion' }, "26 Stück" → piece,
 * "Makes 12" → piece-less count. Null when no number.
 */
export function servingsFromYield(text = '') {
  const s = String(text || '');
  const m = s.match(/(\d+(?:[.,]\d+)?)/);
  if (!m) return null;
  const count = Number(m[1].replace(',', '.'));
  if (!(count > 0) || count > 500) return null;
  const unit = /stück|stk|piece|cookies|kekse|plätzchen|muffins?|taler|riegel|bars?|scheiben|slices?|個/i.test(s) ? 'piece' : 'portion';
  return { count, unit };
}

const plain = (s) => String(s || '').replace(/[*_`]/g, '').trim();

/** "4 Portionen", "Für 12 Muffins", "Serves: 4" → { count, unit } or null. */
export function yieldFromText(text = '') {
  const s = plain(text);
  const labelled = s.match(SERVINGS_LABEL);
  if (labelled) return servingsFromYield(labelled[1]);
  if (!/\d/.test(s) || !YIELD_WORD.test(s)) return null;
  return servingsFromYield(s);
}

function factsYield(line) {
  const body = line.replace(/^\s*>\s?/, '');
  for (const seg of body.split(/\s+·\s+|\s*\|\s*|,\s+/)) {
    const y = yieldFromText(seg);
    if (y) return y;
  }
  return null;
}

/** "Für den Teig:" — a short line ending in a colon names a group. */
function isGroupTitle(text) {
  const s = plain(text);
  return s.length <= 48 && /:\s*$/.test(s) && !/\d+\s*(?:g|ml|el|tl|kg)\b/i.test(s);
}

/**
 * @returns null, or {
 *   ingredients: [{ text, line }],     line = 0-based line index
 *   yield: { count, unit } | null,
 *   anchor: { line, place: 'after' | 'before' },  where the summary goes
 *   start, end                          0-based lines of the section
 * }
 */
export function findRecipeSections(markdown = '') {
  const lines = String(markdown).split('\n');
  let start = -1;
  let level = 0;
  let headingRest = '';

  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].match(HEADING);
    if (h) {
      const m = plain(h[2]).match(INGREDIENT_TITLE);
      if (m) {
        start = i;
        level = h[1].length;
        headingRest = m[1];
        break;
      }
      continue;
    }
    const l = lines[i].match(LABEL_LINE);
    if (l) {
      start = i;
      level = 0;
      headingRest = l[2];
      break;
    }
  }
  if (start < 0) return null;

  let yieldInfo = yieldFromText(headingRest);
  let factsLine = -1;

  // Facts above the list: the importer's "> 4 Portionen · …", or "Portionen: 4".
  for (let i = start - 1; i >= 0 && i >= start - 20; i--) {
    const text = lines[i];
    if (HEADING.test(text) && i < start - 1 && /^#\s/.test(text)) break;
    if (/^\s*>/.test(text)) {
      const y = factsYield(text);
      if (factsLine < 0) factsLine = i;
      if (y && !yieldInfo) yieldInfo = y;
    } else if (!yieldInfo) {
      const y = text.trim() && !LIST_ITEM.test(text) ? yieldFromText(text.length <= 60 ? text : '') : null;
      if (y) yieldInfo = y;
    }
  }

  const ingredients = [];
  let end = start;
  let blankAfterItems = false;
  for (let i = start + 1; i < lines.length; i++) {
    const text = lines[i];
    const h = text.match(HEADING);
    if (h) {
      if (level && h[1].length > level && !STEPS.test(plain(h[2]))) {
        // "### Teig" — a group inside the list; it may name the yield.
        if (!yieldInfo) yieldInfo = yieldFromText(h[2]);
        end = i;
        continue;
      }
      break;
    }
    if (STEPS.test(plain(text).replace(/:$/, ''))) break;
    if (!text.trim()) {
      if (ingredients.length) blankAfterItems = true;
      continue;
    }
    const item = text.match(LIST_ITEM);
    if (!item) {
      if (/^\s*(?:>|!\[|\||<|---|\*\*\*)/.test(text)) {
        if (ingredients.length) break;
        continue;
      }
      if (isGroupTitle(text)) {
        if (!yieldInfo) yieldInfo = yieldFromText(text);
        end = i;
        continue;
      }
      // A plain line list ends at the first paragraph after a blank line
      // when there is no heading to end it.
      if (!level && blankAfterItems) break;
    } else if (!level && blankAfterItems && !ingredients.some((x) => x.listed)) {
      break;
    }
    const raw = (item ? item[1] : text).trim();
    if (raw) ingredients.push({ text: plain(raw), line: i, listed: !!item });
    blankAfterItems = false;
    end = i;
  }

  if (ingredients.length < 2) return null;

  const anchor = factsLine >= 0 && factsLine < start
    ? { line: factsLine, place: 'after' }
    : { line: start, place: 'before' };

  // A facts block may span several "> " lines: anchor after its last one.
  if (anchor.place === 'after') {
    while (anchor.line + 1 < start && /^\s*>/.test(lines[anchor.line + 1])) anchor.line++;
  }

  return {
    ingredients: ingredients.map(({ text, line }) => ({ text, line })),
    yield: yieldInfo,
    anchor,
    start,
    end,
  };
}

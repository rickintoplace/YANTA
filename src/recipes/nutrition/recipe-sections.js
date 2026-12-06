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

/** The words after the number: "12 Lebkuchen (à 60 g)" → "Lebkuchen". */
function yieldLabel(s, numberToken) {
  const at = s.indexOf(numberToken);
  if (at < 0) return '';
  const rest = s.slice(at + numberToken.length).split(/[,(·|;:]/)[0].trim();
  return rest.split(/\s+/).slice(0, 3).join(' ').replace(/[.!]+$/, '');
}

/**
 * "4 Portionen", "Für 12 Muffins", "Serves: 4" → { count, unit, label,
 * token } or null; `token` is the number as written, `label` what is
 * counted ("Lebkuchen"; '' when the text does not say).
 */
export function yieldFromText(text = '') {
  const s = plain(text);
  const labelled = s.match(SERVINGS_LABEL);
  if (labelled) {
    const y = servingsFromYield(labelled[1]);
    return y && { ...y, token: labelled[1], label: '' };
  }
  if (!/\d/.test(s) || !YIELD_WORD.test(s)) return null;
  const y = servingsFromYield(s);
  if (!y) return null;
  const token = s.match(/(\d+(?:[.,]\d+)?)/)[1];
  return { ...y, token, label: yieldLabel(s, token) };
}

// What a count in the facts line is not: a time, a weight, an energy.
const NOT_A_YIELD = /^\s*\d+(?:[.,]\d+)?\s*(?:min|std|h\b|stunden?|hours?|minutes?|sek|g\b|kg|ml|l\b|kcal|kj|°|grad|%|cm|mm)/iu;

function factsYield(line) {
  const body = line.replace(/^\s*>\s?/, '');
  const segments = body.split(/\s+·\s+|\s*\|\s*|,\s+/);
  for (const seg of segments) {
    const y = yieldFromText(seg);
    if (y) return y;
  }
  // The importer puts the yield first: "12 Lebkuchen · Vorbereitung: …"
  // counts whatever it names.
  const first = plain(segments[0] || '');
  const m = first.match(/^(\d+(?:[.,]\d+)?)\s+(\p{L}[\p{L}\s-]{0,40})$/u);
  if (m && !NOT_A_YIELD.test(first) && !/:/.test(first)) {
    const count = Number(m[1].replace(',', '.'));
    if (count > 0 && count <= 500) {
      const unit = /portion|person|pers\.|serving|serves|raci|人分/i.test(m[2]) ? 'portion' : 'piece';
      return { count, unit, token: m[1], label: m[2].trim().split(/\s+/).slice(0, 3).join(' ') };
    }
  }
  return null;
}

/** Where in `lineText` the yield's number stands: { line, from, to }. */
function yieldSource(y, line, lineText) {
  if (!y?.token) return y;
  const label = y.label ? y.label.split(/\s+/)[0] : '';
  let at = -1;
  for (let i = lineText.indexOf(y.token); i >= 0; i = lineText.indexOf(y.token, i + 1)) {
    if (/\d$/.test(lineText.slice(0, i)) || /^\d/.test(lineText.slice(i + y.token.length))) continue;
    if (!label || lineText.slice(i, i + y.token.length + 40).includes(label)) {
      at = i;
      break;
    }
  }
  return at < 0 ? y : { ...y, source: { line, from: at, to: at + y.token.length } };
}

/** "Für den Teig:" — a short line ending in a colon names a group. */
function isGroupTitle(text) {
  const s = plain(text);
  return s.length <= 48 && /:\s*$/.test(s) && !/\d+\s*(?:g|ml|el|tl|kg)\b/i.test(s);
}

const STEPS_HEADING = /^(?:zubereitung|anleitung|so geht'?s|steps|instructions|method|directions|preparation|preparaci[óo]n|pr[ée]paration|procedimento|作り方|手順)(?![\p{L}\p{N}])/iu;
// What follows the steps in imported notes: the source, notes, nutrients.
const AFTER_STEPS = /^(?:---|\*\*\*|quelle|source|fuente|notiz|notes?|tipps?|tips?|nährwerte|nutrition)/iu;

/** The preparation text after the list: [{ raw, offset, line }]. */
function findSteps(lines, from) {
  let start = -1;
  let level = 0;
  for (let i = from; i < lines.length; i++) {
    const text = lines[i];
    const h = text.match(HEADING);
    const label = plain(h ? h[2] : text).replace(/:$/, '');
    if (STEPS_HEADING.test(label) && (h || label.length <= 30)) {
      start = i;
      level = h ? h[1].length : 0;
      break;
    }
  }
  if (start < 0) return [];

  const out = [];
  for (let i = start + 1; i < lines.length; i++) {
    const text = lines[i];
    const h = text.match(HEADING);
    if (h && (!level || h[1].length <= level)) break;
    if (AFTER_STEPS.test(plain(text).trim())) break;
    if (!text.trim() || h) continue;
    const item = text.match(LIST_ITEM);
    const raw = (item ? item[1] : text).trim();
    if (raw) out.push({ raw, offset: text.indexOf(raw), line: i });
  }
  return out;
}

/**
 * @returns null, or {
 *   ingredients: [{ text, raw, offset, line }],  line = 0-based line index,
 *                                       raw = as written, from `offset` in it
 *   yield: { count, unit, label, token, source? } | null,
 *          source = { line, from, to } of the number
 *   steps: [{ raw, offset, line }],     the preparation text after it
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

  let yieldInfo = yieldSource(yieldFromText(headingRest), start, lines[start]);
  let factsLine = -1;

  // Facts above the list: the importer's "> 4 Portionen · …", or "Portionen: 4".
  for (let i = start - 1; i >= 0 && i >= start - 20; i--) {
    const text = lines[i];
    if (HEADING.test(text) && i < start - 1 && /^#\s/.test(text)) break;
    if (/^\s*>/.test(text)) {
      const y = factsYield(text);
      if (factsLine < 0) factsLine = i;
      if (y && !yieldInfo) yieldInfo = yieldSource(y, i, text);
    } else if (!yieldInfo) {
      const y = text.trim() && !LIST_ITEM.test(text) ? yieldFromText(text.length <= 60 ? text : '') : null;
      if (y) yieldInfo = yieldSource(y, i, text);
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
        if (!yieldInfo) yieldInfo = yieldSource(yieldFromText(h[2]), i, text);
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
        if (!yieldInfo) yieldInfo = yieldSource(yieldFromText(text), i, text);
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
    // Where the text starts in the line (after "- "), for in-place edits.
    if (raw) ingredients.push({ text: plain(raw), raw, offset: text.indexOf(raw), line: i, listed: !!item });
    blankAfterItems = false;
    end = i;
  }

  if (ingredients.length < 2) return null;

  const steps = findSteps(lines, end + 1);

  const anchor = factsLine >= 0 && factsLine < start
    ? { line: factsLine, place: 'after' }
    : { line: start, place: 'before' };

  // A facts block may span several "> " lines: anchor after its last one.
  if (anchor.place === 'after') {
    while (anchor.line + 1 < start && /^\s*>/.test(lines[anchor.line + 1])) anchor.line++;
  }

  return {
    ingredients: ingredients.map(({ text, raw, offset, line }) => ({ text, raw, offset, line })),
    yield: yieldInfo,
    steps,
    anchor,
    start,
    end,
  };
}

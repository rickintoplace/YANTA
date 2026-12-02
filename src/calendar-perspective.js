// ============================================================
// YANTA — "Kinder bei mir" in a shared calendar
//
// Whoever reads an entry in a shared calendar reads "mir" as themselves.
// While someone types such a title, the editor offers the same sentence
// with their name in it ("Kinder bei Anna") — one quiet line they can
// take or ignore. Nothing is ever rewritten on its own.
//
// Only swaps that keep the sentence grammatical: object pronouns become
// the name, possessives the name's genitive. A subject ("ich", "I")
// would need the verb changed too; then the name goes in front instead
// ("Anna: Ich hole die Kinder").
// ============================================================

const EDGE_BEFORE = '(?<![\\p{L}\\p{N}_])';
const EDGE_AFTER = '(?![\\p{L}\\p{N}_])';

const word = (w, flags = 'giu') => new RegExp(`${EDGE_BEFORE}(?:${w})${EDGE_AFTER}`, flags);

const OBJECT = word('mir|mich|me');
const POSSESSIVE = word('mein|meine|meinen|meinem|meiner|meines|meins|my|mine');
// "I" only where it is the pronoun ("I am", "I'll"), not a roman numeral
// ("Kapitel I lesen"): a contraction or a common verb has to follow.
const EN_VERBS = 'am|was|have|had|will|would|can|could|need|must|go|get|pick|take|bring|drop|work|leave|drive|fly|stay|do|don’t|don\'t|won’t|won\'t|can’t|can\'t|meet|see|call|visit|cook|start|finish|travel';
const SUBJECT_EN = new RegExp(`(?<![\\p{L}\\p{N}_])I(?:['’](?:m|ll|ve|d)(?![\\p{L}])|\\s+(?:${EN_VERBS})(?![\\p{L}]))`, 'u');
const SUBJECT_DE = word('ich', 'iu');

const ANY = [OBJECT, POSSESSIVE, SUBJECT_DE, SUBJECT_EN];

/** "Anna" → "Annas", "Hans" → "Hans'" (de); "Anna" → "Anna's" (en). */
function genitive(name, english) {
  if (english) return `${name}’s`;
  return /[sßxz]$/i.test(name) ? `${name}’` : `${name}s`;
}

/** True when the title speaks in the first person. */
export function speaksInFirstPerson(title) {
  const text = String(title || '');
  return ANY.some((re) => {
    re.lastIndex = 0;
    return re.test(text);
  });
}

/**
 * The same title as others should read it, or null when there is
 * nothing to suggest (no first person, no name to put in).
 */
export function perspectiveSuggestion(title, name) {
  const text = String(title || '').trim();
  const who = String(name || '').trim();
  if (!text || !who || !speaksInFirstPerson(text)) return null;

  SUBJECT_DE.lastIndex = 0;
  if (SUBJECT_DE.test(text) || SUBJECT_EN.test(text)) {
    // Already says who? Then there is nothing to add.
    return text.toLowerCase().startsWith(`${who.toLowerCase()}:`) ? null : `${who}: ${text}`;
  }

  const out = text
    .replace(OBJECT, () => who)
    .replace(POSSESSIVE, (m) => genitive(who, /^(my|mine)$/i.test(m)));

  return out === text ? null : out;
}

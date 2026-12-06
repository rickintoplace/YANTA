// ============================================================
// YANTA — "1 Vanilleschote" / "2 Vanilleschoten" when amounts change
//
// German plurals are too irregular for rules (Ei → Eier, Apfel → Äpfel,
// Paprika stays), so this is a list: the countable words recipes use,
// with plural and gender. A word not on it stays as it is; a wrong
// singular is better than an invented word.
//
// Compounds follow their last part ("Knoblauchzehe" like "Zehe") for keys
// of four letters and more — "Ei" must not turn "Brei" into "Breier".
// The gender lets an adjective in front follow too: "1 kleiner Apfel" →
// "2 kleine Äpfel" → "1 kleiner Apfel".
// ============================================================

// [singular, plural, gender]
const DE = [
  ['Ei', 'Eier', 'n'], ['Eigelb', 'Eigelb', 'n'], ['Eiweiß', 'Eiweiß', 'n'],
  ['Zwiebel', 'Zwiebeln', 'f'], ['Schalotte', 'Schalotten', 'f'], ['Zehe', 'Zehen', 'f'],
  ['Knolle', 'Knollen', 'f'], ['Stange', 'Stangen', 'f'], ['Schote', 'Schoten', 'f'], ['Kapsel', 'Kapseln', 'f'],
  ['Zitrone', 'Zitronen', 'f'], ['Limette', 'Limetten', 'f'], ['Orange', 'Orangen', 'f'], ['Mandarine', 'Mandarinen', 'f'],
  ['Apfel', 'Äpfel', 'm'], ['Birne', 'Birnen', 'f'], ['Banane', 'Bananen', 'f'], ['Pfirsich', 'Pfirsiche', 'm'],
  ['Aprikose', 'Aprikosen', 'f'], ['Pflaume', 'Pflaumen', 'f'], ['Feige', 'Feigen', 'f'], ['Dattel', 'Datteln', 'f'],
  ['Kirsche', 'Kirschen', 'f'], ['Beere', 'Beeren', 'f'], ['Melone', 'Melonen', 'f'], ['Kiwi', 'Kiwis', 'f'],
  ['Mango', 'Mangos', 'f'], ['Avocado', 'Avocados', 'f'], ['Ananas', 'Ananas', 'f'], ['Olive', 'Oliven', 'f'], ['Kaper', 'Kapern', 'f'],
  ['Tomate', 'Tomaten', 'f'], ['Kartoffel', 'Kartoffeln', 'f'], ['Karotte', 'Karotten', 'f'], ['Möhre', 'Möhren', 'f'],
  ['Gurke', 'Gurken', 'f'], ['Zucchini', 'Zucchini', 'f'], ['Aubergine', 'Auberginen', 'f'], ['Paprika', 'Paprika', 'f'],
  ['Peperoni', 'Peperoni', 'f'], ['Chili', 'Chilis', 'f'], ['Rübe', 'Rüben', 'f'], ['Pilz', 'Pilze', 'm'], ['Champignon', 'Champignons', 'm'],
  ['Nuss', 'Nüsse', 'f'], ['Mandel', 'Mandeln', 'f'], ['Nelke', 'Nelken', 'f'], ['Blatt', 'Blätter', 'n'], ['Zweig', 'Zweige', 'm'],
  ['Kopf', 'Köpfe', 'm'], ['Dose', 'Dosen', 'f'], ['Packung', 'Packungen', 'f'], ['Päckchen', 'Päckchen', 'n'],
  ['Prise', 'Prisen', 'f'], ['Messerspitze', 'Messerspitzen', 'f'], ['Scheibe', 'Scheiben', 'f'], ['Tasse', 'Tassen', 'f'],
  ['Becher', 'Becher', 'm'], ['Glas', 'Gläser', 'n'], ['Bund', 'Bund', 'n'], ['Würfel', 'Würfel', 'm'], ['Beutel', 'Beutel', 'm'],
  ['Tüte', 'Tüten', 'f'], ['Flasche', 'Flaschen', 'f'], ['Handvoll', 'Handvoll', 'f'], ['Kugel', 'Kugeln', 'f'], ['Rolle', 'Rollen', 'f'],
  ['Platte', 'Platten', 'f'], ['Tafel', 'Tafeln', 'f'], ['Riegel', 'Riegel', 'm'], ['Tropfen', 'Tropfen', 'm'], ['Spritzer', 'Spritzer', 'm'],
  ['Hälfte', 'Hälften', 'f'], ['Brötchen', 'Brötchen', 'n'], ['Tortilla', 'Tortillas', 'f'], ['Wrap', 'Wraps', 'm'],
  ['Filet', 'Filets', 'n'], ['Steak', 'Steaks', 'n'], ['Brust', 'Brüste', 'f'], ['Keule', 'Keulen', 'f'], ['Wurst', 'Würste', 'f'],
  ['Würstchen', 'Würstchen', 'n'], ['Keks', 'Kekse', 'm'], ['Muffin', 'Muffins', 'm'], ['Portion', 'Portionen', 'f'], ['Person', 'Personen', 'f'],
];

// [singular, plural]
const EN = [
  ['egg', 'eggs'], ['yolk', 'yolks'], ['onion', 'onions'], ['shallot', 'shallots'], ['clove', 'cloves'], ['lemon', 'lemons'],
  ['lime', 'limes'], ['orange', 'oranges'], ['apple', 'apples'], ['pear', 'pears'], ['banana', 'bananas'], ['date', 'dates'],
  ['tomato', 'tomatoes'], ['potato', 'potatoes'], ['carrot', 'carrots'], ['cucumber', 'cucumbers'], ['avocado', 'avocados'],
  ['pepper', 'peppers'], ['chili', 'chilies'], ['leaf', 'leaves'], ['sprig', 'sprigs'], ['stalk', 'stalks'], ['bunch', 'bunches'],
  ['head', 'heads'], ['can', 'cans'], ['jar', 'jars'], ['cup', 'cups'], ['slice', 'slices'], ['pinch', 'pinches'],
  ['tablespoon', 'tablespoons'], ['teaspoon', 'teaspoons'], ['package', 'packages'], ['packet', 'packets'], ['bag', 'bags'],
  ['stick', 'sticks'], ['sheet', 'sheets'], ['tortilla', 'tortillas'], ['bun', 'buns'], ['cookie', 'cookies'], ['piece', 'pieces'],
  ['serving', 'servings'], ['handful', 'handfuls'], ['pound', 'pounds'], ['ounce', 'ounces'], ['fillet', 'fillets'], ['breast', 'breasts'], ['thigh', 'thighs'],
];

const de = new Map(); // lowercase form → { one, many, gender, plural: bool }
for (const [one, many, gender] of DE) {
  de.set(one.toLowerCase(), { one, many, gender, plural: false });
  if (many !== one) de.set(many.toLowerCase(), { one, many, gender, plural: true });
}
const en = new Map();
for (const [one, many] of EN) {
  en.set(one, { one, many, plural: false });
  en.set(many, { one, many, plural: true });
}
const deKeys = [...de.keys()].filter((k) => k.length >= 4).sort((a, b) => b.length - a.length);

function caseLike(model, word) {
  return model[0] === model[0].toUpperCase() ? word[0].toUpperCase() + word.slice(1) : word[0].toLowerCase() + word.slice(1);
}

/** A German noun (or compound) in the other number, with its gender; null if unknown. */
export function inflectGerman(word, wantPlural) {
  const lower = word.toLowerCase();
  let entry = de.get(lower);
  let prefix = '';
  if (!entry) {
    const key = deKeys.find((k) => lower.endsWith(k) && lower.length > k.length);
    if (!key) return null;
    entry = de.get(key);
    prefix = word.slice(0, word.length - key.length);
  }
  const target = wantPlural ? entry.many : entry.one;
  // "Vanilleschote" → "…schoten", "Kartoffelbrei-Packung" → "…-Packungen".
  const out = prefix ? prefix + caseLike(word.slice(prefix.length), target) : caseLike(word, target);
  return { word: out, gender: entry.gender };
}

/** An English noun in the other number; null if unknown. */
export function inflectEnglish(word, wantPlural) {
  const entry = en.get(word.toLowerCase());
  if (!entry) return null;
  return { word: caseLike(word, wantPlural ? entry.many : entry.one) };
}

const NOT_ADJECTIVES = new Set(['oder', 'und', 'etwa', 'circa', 'ungefähr', 'je', 'pro', 'eine', 'ganze', 'halbe', 'über', 'aber', 'sehr', 'mehr', 'weniger', 'jeder', 'jedes', 'jede', 'oben', 'unter']);

/** "kleiner" ↔ "kleine" (strong ending, no article) for the noun's gender. */
export function inflectAdjective(word, gender, wantPlural) {
  const lower = word.toLowerCase();
  if (lower.length < 4 || NOT_ADJECTIVES.has(lower)) return null;
  const stem = lower.endsWith('er') || lower.endsWith('es') ? word.slice(0, -2) : lower.endsWith('e') ? word.slice(0, -1) : null;
  if (stem == null) return null;
  const ending = wantPlural ? 'e' : gender === 'm' ? 'er' : gender === 'n' ? 'es' : 'e';
  return stem + ending;
}

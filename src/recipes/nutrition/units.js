// ============================================================
// YANTA — kitchen units → grams
//
// The BLS gives nutrients per 100 g and nothing about spoons, cups or
// pieces. These tables close that gap with typical values — good to a
// few percent for flour or sugar, rougher for "1 Zwiebel". Every result
// built on them is shown with "≈".
//
// Keys are normalized ingredient words (lowercase, ß→ss), matched as a
// substring of the ingredient name, longest key first.
// ============================================================

/** Unit words → canonical unit. Order matters only for display. */
export const UNIT_ALIASES = {
  // mass
  g: 'g', gr: 'g', gramm: 'g', gram: 'g', grams: 'g',
  kg: 'kg', kilo: 'kg', kilogramm: 'kg',
  mg: 'mg',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb', pfund: 'lb',
  // volume
  ml: 'ml', milliliter: 'ml', millilitre: 'ml',
  cl: 'cl', dl: 'dl',
  l: 'l', liter: 'l', litre: 'l', ltr: 'l',
  el: 'el', essloffel: 'el', esslöffel: 'el', tbsp: 'el', tbs: 'el', tablespoon: 'el', tablespoons: 'el', cs: 'el', 'c.s': 'el', 'c.à.s': 'el', cuillere: 'el', cucharada: 'el', cucharadas: 'el', 大さじ: 'el',
  tl: 'tl', teeloffel: 'tl', teelöffel: 'tl', tsp: 'tl', teaspoon: 'tl', teaspoons: 'tl', cc: 'tl', 'c.c': 'tl', 'c.à.c': 'tl', cucharadita: 'tl', cucharaditas: 'tl', 小さじ: 'tl',
  tasse: 'cup', tassen: 'cup', cup: 'cup', cups: 'cup', taza: 'cup', tazas: 'cup', カップ: 'cup',
  becher: 'becher',
  msp: 'msp', messerspitze: 'msp',
  prise: 'prise', prisen: 'prise', pinch: 'prise',
  spritzer: 'spritzer', schuss: 'schuss', dash: 'spritzer', splash: 'schuss',
  // things counted
  stk: 'stk', stück: 'stk', stuck: 'stk', st: 'stk', piece: 'stk', pieces: 'stk', pc: 'stk', pcs: 'stk', 個: 'stk', 本: 'stk', 枚: 'stk',
  zehe: 'zehe', zehen: 'zehe', clove: 'zehe', cloves: 'zehe',
  scheibe: 'scheibe', scheiben: 'scheibe', slice: 'scheibe', slices: 'scheibe', rasher: 'scheibe', rashers: 'scheibe',
  bund: 'bund', bunch: 'bund',
  handvoll: 'handvoll', handful: 'handvoll',
  dose: 'dose', dosen: 'dose', can: 'dose', cans: 'dose', tin: 'dose', tins: 'dose',
  glas: 'glas', jar: 'glas',
  pck: 'pck', pk: 'pck', pkg: 'pck', päckchen: 'pck', packchen: 'pck', packung: 'pck', pkt: 'pck', paket: 'pck', packet: 'pck', sachet: 'pck',
  würfel: 'wurfel', wurfel: 'wurfel', cube: 'wurfel', cubes: 'wurfel',
  blatt: 'blatt', blätter: 'blatt', blatter: 'blatt', leaf: 'blatt', leaves: 'blatt',
  zweig: 'zweig', zweige: 'zweig', sprig: 'zweig', sprigs: 'zweig',
  rolle: 'rolle', rollen: 'rolle', roll: 'rolle', beutel: 'beutel', bag: 'beutel', beet: 'beet', schale: 'schale',
  stange: 'stange', stangen: 'stange', stalk: 'stange', stick: 'stange',
  knolle: 'knolle', kopf: 'kopf', head: 'kopf',
};

export const MASS_G = { g: 1, kg: 1000, mg: 0.001, oz: 28.35, lb: 453.6 };
export const VOLUME_ML = { ml: 1, cl: 10, dl: 100, l: 1000, el: 15, tl: 5, cup: 240, spritzer: 1, schuss: 20 };

/*
  Density (g per ml) by what the ingredient is. A level kitchen spoon of
  flour is lighter than one of honey; for liquids the value is close to 1.
*/
const DENSITY = [
  ['puderzucker', 0.5], ['powdered sugar', 0.5], ['icing sugar', 0.5],
  ['zucker', 0.85], ['sugar', 0.85], ['dattelzucker', 0.7], ['kokosblutenzucker', 0.7],
  ['honig', 1.4], ['honey', 1.4], ['sirup', 1.33], ['syrup', 1.33], ['agavendicksaft', 1.33], ['ahornsirup', 1.33],
  ['mehl', 0.55], ['flour', 0.55], ['starke', 0.6], ['speisestarke', 0.6], ['cornstarch', 0.6],
  ['kakao', 0.45], ['cocoa', 0.45],
  ['backpulver', 0.75], ['baking powder', 0.75], ['natron', 1.0], ['baking soda', 1.0],
  ['salz', 1.2], ['salt', 1.2],
  ['hefe', 0.6], ['yeast', 0.6],
  ['flocken', 0.4], ['oats', 0.4], ['haferflocken', 0.4],
  ['reis', 0.85], ['rice', 0.85], ['linsen', 0.8], ['lentils', 0.8], ['couscous', 0.75], ['quinoa', 0.75],
  ['gemahlen', 0.45], ['ground', 0.45], ['zimt', 0.5], ['paprikapulver', 0.45], ['curry', 0.45], ['pfeffer', 0.5], ['gewurz', 0.5], ['kurkuma', 0.5],
  ['kreuzkummel', 0.45], ['cumin', 0.45], ['kummel', 0.45], ['piment', 0.45], ['nelken', 0.45], ['kardamom', 0.45], ['pulver', 0.5], ['powder', 0.5], ['bruhepulver', 1.0], ['bouillonpulver', 1.0],
  ['vanilleextrakt', 0.9], ['vanilla extract', 0.9], ['paprika', 0.45], ['chili', 0.45], ['masala', 0.45], ['senfsaat', 0.65],
  ['salbei', 0.2], ['sage', 0.2], ['estragon', 0.2], ['tarragon', 0.2], ['bohnenkraut', 0.2], ['kerbel', 0.2], ['seasoning', 0.3], ['herbes', 0.25],
  ['nuss', 0.55], ['nut', 0.55], ['mandel', 0.55], ['almond', 0.55], ['samen', 0.6], ['seeds', 0.6], ['chiasamen', 0.65], ['leinsamen', 0.6],
  ['mus', 1.05], ['butter', 0.96], ['margarine', 0.96],
  ['ol', 0.92], ['oil', 0.92],
  ['kase', 0.45], ['cheese', 0.45], ['parmesan', 0.4],
  ['petersilie', 0.25], ['parsley', 0.25], ['basilikum', 0.25], ['basil', 0.25], ['schnittlauch', 0.25], ['dill', 0.25],
  ['koriander', 0.25], ['cilantro', 0.25], ['minze', 0.25], ['mint', 0.25], ['krauter', 0.25], ['herbs', 0.25],
  ['oregano', 0.2], ['thymian', 0.2], ['thyme', 0.2], ['rosmarin', 0.2], ['rosemary', 0.2], ['majoran', 0.2],
  ['champignon', 0.3], ['pilze', 0.3], ['mushroom', 0.3], ['sprossen', 0.45], ['sprouts', 0.45],
  ['spinat', 0.15], ['spinach', 0.15], ['rucola', 0.1], ['salat', 0.15], ['lettuce', 0.15],
  ['beeren', 0.6], ['berries', 0.6], ['erbsen', 0.6], ['peas', 0.6], ['mais', 0.65], ['corn', 0.65],
  ['zwiebel', 0.65], ['onion', 0.65],
  ['semmelbrosel', 0.45], ['paniermehl', 0.45], ['breadcrumbs', 0.45],
  ['rosinen', 0.65], ['raisins', 0.65],
];

export function densityFor(name = '') {
  const n = normalizeForTable(name);
  let best = null;
  for (const [key, d] of DENSITY) {
    if (n.includes(key) && (!best || key.length > best[0].length)) best = [key, d];
  }
  return best ? best[1] : 1.0;
}

/*
  One piece, without shell, peel or stone (what ends up in the dish).
  "groß"/"klein" scale it by 1.3 / 0.7.
*/
const PIECE_G = [
  ['eigelb', 18], ['eiweiss', 33], ['eiklar', 33], ['egg yolk', 18], ['egg white', 33],
  ['ei', 55], ['eier', 55], ['egg', 55], ['eggs', 55],
  ['knoblauchzehe', 4], ['knoblauch', 4], ['garlic', 4],
  ['schalotte', 30], ['shallot', 30], ['fruhlingszwiebel', 15], ['lauchzwiebel', 15], ['spring onion', 15], ['scallion', 15],
  ['zwiebel', 90], ['onion', 90],
  ['kirschtomate', 15], ['cherry tomato', 15], ['cocktailtomate', 15], ['tomate', 85], ['tomato', 85],
  ['karotte', 70], ['mohre', 70], ['carrot', 70],
  ['kartoffel', 110], ['potato', 150], ['susskartoffel', 250], ['sweet potato', 250],
  ['paprikaschote', 150], ['paprika', 150], ['bell pepper', 150], ['chili', 8], ['chilischote', 8], ['peperoni', 8], ['jalapeno', 15],
  ['zucchini', 200], ['zucchino', 200], ['courgette', 200], ['aubergine', 280], ['eggplant', 280],
  ['gurke', 350], ['cucumber', 350], ['avocado', 140], ['lauch', 200], ['porree', 200], ['leek', 200],
  ['staudensellerie', 40], ['selleriestange', 40], ['celery', 40], ['champignon', 20], ['mushroom', 20],
  ['apfel', 150], ['apple', 150], ['birne', 160], ['pear', 160], ['banane', 115], ['banana', 115],
  ['zitrone', 90], ['lemon', 90], ['limette', 55], ['lime', 55], ['orange', 170], ['mandarine', 70],
  ['dattel', 8], ['date', 8], ['feige', 50], ['pflaume', 40],
  ['vanilleschote', 3], ['vanilla bean', 3], ['lorbeerblatt', 0.2], ['bay leaf', 0.2],
  ['nelke', 0.1], ['gewurznelke', 0.1], ['clove', 0.1], ['kardamomkapsel', 0.2], ['cardamom pod', 0.2],
  ['wacholderbeere', 0.1], ['sternanis', 0.5], ['star anise', 0.5], ['zimtstange', 3], ['cinnamon stick', 3],
  ['brotchen', 60], ['semmel', 60], ['toast', 25], ['tortilla', 40], ['wrap', 60],
  ['maultaschen', 60], ['gnocchi', 10], ['lasagneplatte', 20], ['lasagna noodle', 20], ['lasagne sheet', 20],
  ['hahnchenbrustfilet', 150], ['hahnchenbrust', 150], ['chicken breast', 170], ['lachsfilet', 125], ['salmon fillet', 125],
];

const PER_UNIT_G = {
  zehe: [['', 4]],
  scheibe: [['kase', 20], ['cheese', 20], ['schinken', 15], ['speck', 12], ['bacon', 12], ['brot', 45], ['bread', 35], ['toast', 25], ['', 20]],
  bund: [['petersilie', 30], ['parsley', 30], ['schnittlauch', 25], ['dill', 25], ['basilikum', 30], ['koriander', 30], ['fruhlingszwiebel', 120], ['radieschen', 150], ['', 30]],
  handvoll: [['spinat', 30], ['rucola', 25], ['nusse', 30], ['', 25]],
  dose: [['kokosmilch', 400], ['coconut', 400], ['mais', 285], ['corn', 285], ['kichererbsen', 265], ['bohnen', 255], ['beans', 255], ['thunfisch', 150], ['tuna', 150], ['', 400]],
  glas: [['', 350]],
  becher: [['sahne', 200], ['cream', 200], ['schmand', 200], ['creme fraiche', 200], ['saure sahne', 200], ['quark', 250], ['joghurt', 150], ['yogurt', 150], ['', 200]],
  pck: [['backpulver', 15], ['vanillezucker', 8], ['vanillinzucker', 8], ['trockenhefe', 7], ['hefe', 7], ['puddingpulver', 37], ['gelatine', 9], ['sahnesteif', 8], ['zitronenschale', 5], ['', 0]],
  wurfel: [['hefe', 42], ['bruhe', 10], ['bouillon', 10], ['stock', 10], ['', 10]],
  blatt: [['gelatine', 1.7], ['lorbeer', 0.2], ['basilikum', 0.5], ['minze', 0.3], ['salbei', 0.5], ['', 0.5]],
  zweig: [['rosmarin', 1], ['thymian', 0.5], ['', 1]],
  stange: [['zimt', 3], ['lauch', 200], ['porree', 200], ['sellerie', 40], ['rhabarber', 100], ['vanille', 3], ['', 50]],
  knolle: [['knoblauch', 40], ['fenchel', 250], ['sellerie', 600], ['', 200]],
  kopf: [['salat', 300], ['blumenkohl', 600], ['brokkoli', 400], ['kohl', 1000], ['', 400]],
  prise: [['', 0.4]],
  rolle: [['blatterteig', 275], ['pizzateig', 400], ['strudelteig', 120], ['', 0]],
  beutel: [['reis', 125], ['tee', 2], ['', 0]],
  beet: [['kresse', 20], ['', 20]],
  msp: [['', 0.3]],
};

export function normalizeForTable(s = '') {
  return String(s).toLowerCase()
    .replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
    // "Crème fraîche" → creme fraiche (accents off, letters kept)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function lookup(table, name) {
  const n = ` ${normalizeForTable(name)} `;
  let best = null;
  for (const [key, g] of table) {
    if (key === '') {
      if (!best) best = [key, g];
      continue;
    }
    // Whole words, or (for keys long enough not to hide in other words)
    // a word ending in the key: "Rispentomate" → tomate, but "Salbei" ≠ ei.
    const re = new RegExp(`${key.length >= 5 ? '(?:\\s|\\w)' : '\\s'}${key}(?:n|en|e|s|es|er)?\\s`);
    if (re.test(n) && (!best || key.length > best[0].length || best[0] === '')) best = [key, g];
  }
  return best;
}

/** Grams for one piece of `name`, or null. */
export function pieceGrams(name = '') {
  const hit = lookup(PIECE_G, name);
  if (!hit) return null;
  const n = normalizeForTable(name);
  // "m.-große Eier" / "mittelgroße" are the medium size the table holds.
  const medium = /\bm\s+grosse?\b|\bmittel\s?gross|\bmedium\b/.test(n);
  const scale = medium ? 1 : /\b(gross|grosse|large|big)\b/.test(n) ? 1.2 : /\b(klein|kleine|small)\b/.test(n) ? 0.7 : 1;
  return hit[1] * scale;
}

/**
 * Grams for `qty` of `unit` of `name`. Returns { grams, basis } where basis
 * is 'mass' | 'volume' | 'piece' | 'unit', or null when it cannot be known.
 */
export function toGrams(qty, unit, name = '') {
  if (!(qty > 0)) return null;
  if (unit && MASS_G[unit]) return { grams: qty * MASS_G[unit], basis: 'mass' };
  if (unit && VOLUME_ML[unit]) return { grams: qty * VOLUME_ML[unit] * densityFor(name), basis: 'volume' };
  if (unit && PER_UNIT_G[unit]) {
    const hit = lookup(PER_UNIT_G[unit], name);
    if (hit && hit[1] > 0) return { grams: qty * hit[1], basis: 'unit' };
    return null;
  }
  if (!unit || unit === 'stk') {
    const g = pieceGrams(name);
    return g ? { grams: qty * g, basis: 'piece' } : null;
  }
  return null;
}

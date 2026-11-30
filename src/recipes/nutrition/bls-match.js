// ============================================================
// YANTA — ingredient name → BLS food
//
// BLS names put the base food first and the details after it:
// "Weizen Vollkornmehl", "Speisezwiebel roh", "Tomate gekocht".
// Recipes write German compounds and plurals: "Dinkelmehl",
// "Kirschtomaten", "Zwiebel(n)". So both sides are cut into word
// parts against the BLS vocabulary ("dinkelmehl" → dinkel + mehl),
// singularised, and scored:
//
//   coverage of the recipe's words (the last word — the head noun of a
//   German compound — weighs most), minus a little for every extra
//   detail in the BLS name, minus more for a preparation the recipe did
//   not ask for ("gebraten", "Konserve", "Pulver").
//
// A synonym table maps everyday words to the entry a cook means
// ("Sahne" → Schlagsahne 30 %, "Mehl" → Weizenmehl Type 405).
// The result says how sure it is; unsure matches are offered for a pick.
// Pure: the caller passes the data (bls-4.0.json).
// ============================================================

import { normalizeForTable } from './units.js';

// Everyday words → what to look up. Keys and values are normalized text.
export const SYNONYMS = {
  ei: 'huhnerei roh', eier: 'huhnerei roh', egg: 'huhnerei roh', eggs: 'huhnerei roh',
  eigelb: 'huhnerei eigelb roh', 'egg yolk': 'huhnerei eigelb roh', eiweiss: 'huhnerei eiklar roh', eiklar: 'huhnerei eiklar roh', 'egg white': 'huhnerei eiklar roh',
  mehl: 'weizen mehl type 405', weizenmehl: 'weizen mehl type 405', flour: 'weizen mehl type 405', 'all purpose flour': 'weizen mehl type 405', 'plain flour': 'weizen mehl type 405',
  vollkornmehl: 'weizen vollkornmehl', 'wholemeal flour': 'weizen vollkornmehl', 'whole wheat flour': 'weizen vollkornmehl',
  dinkelmehl: 'dinkel mehl type 630',
  zucker: 'zucker weiss', sugar: 'zucker weiss', 'white sugar': 'zucker weiss', 'caster sugar': 'zucker weiss', 'granulated sugar': 'zucker weiss',
  rohrzucker: 'zucker braun', 'brauner zucker': 'zucker braun', 'brown sugar': 'zucker braun',
  puderzucker: 'puderzucker', 'icing sugar': 'puderzucker', 'powdered sugar': 'puderzucker',
  sahne: 'schlagsahne 30', schlagsahne: 'schlagsahne 30', 'heavy cream': 'schlagsahne 30', cream: 'schlagsahne 30', 'double cream': 'schlagsahne 36',
  'saure sahne': 'sauerrahm saure sahne', 'sour cream': 'sauerrahm saure sahne',
  milch: 'vollmilch 3 5 fett', milk: 'vollmilch 3 5 fett', 'whole milk': 'vollmilch 3 5 fett',
  pflanzenmilch: 'haferdrink ungesusst', hafermilch: 'haferdrink ungesusst', haferdrink: 'haferdrink ungesusst', 'oat milk': 'haferdrink ungesusst',
  sojamilch: 'sojadrink ungesusst', 'soy milk': 'sojadrink ungesusst', mandelmilch: 'mandeldrink ungesusst',
  butter: 'sussrahmbutter', 'unsalted butter': 'sussrahmbutter', margarine: 'margarine',
  ol: 'rapsol', speiseol: 'rapsol', pflanzenol: 'rapsol', 'vegetable oil': 'rapsol', 'sunflower oil': 'sonnenblumenol', oil: 'rapsol', 'neutrales ol': 'rapsol',
  'olive oil': 'olivenol', 'extra virgin olive oil': 'olivenol',
  salz: 'speisesalz siedesalz tafelsalz', salt: 'speisesalz siedesalz tafelsalz', meersalz: 'speisesalz siedesalz tafelsalz', 'sea salt': 'speisesalz siedesalz tafelsalz',
  pfeffer: 'pfeffer schwarz', 'black pepper': 'pfeffer schwarz',
  zwiebel: 'speisezwiebel roh', zwiebeln: 'speisezwiebel roh', onion: 'speisezwiebel roh', onions: 'speisezwiebel roh', 'rote zwiebel': 'speisezwiebel roh',
  knoblauch: 'knoblauch roh', knoblauchzehe: 'knoblauch roh', knoblauchzehen: 'knoblauch roh', garlic: 'knoblauch roh',
  hefe: 'backhefe frisch', frischhefe: 'backhefe frisch', trockenhefe: 'backhefe getrocknet', yeast: 'backhefe getrocknet',
  wasser: 'trinkwasser', water: 'trinkwasser',
  hackfleisch: 'rind hackfleisch roh', 'ground beef': 'rind hackfleisch roh', 'minced beef': 'rind hackfleisch roh', rinderhack: 'rind hackfleisch roh',
  kakao: 'kakaopulver schwach entolt', kakaopulver: 'kakaopulver schwach entolt', 'cocoa powder': 'kakaopulver schwach entolt',
  zimt: 'zimt gemahlen', cinnamon: 'zimt gemahlen',
  gemusebruhe: 'gemusebruhe', bruhe: 'gemusebruhe', 'vegetable stock': 'gemusebruhe', 'chicken stock': 'huhnerbruhe', huhnerbruhe: 'huhnerbruhe',
  'beef stock': 'fleischbruhe rind', fleischbruhe: 'fleischbruhe rind',
  tomaten: 'tomate roh', tomate: 'tomate roh', kirschtomate: 'tomate roh', kirschtomaten: 'tomate roh', cocktailtomaten: 'tomate roh', tomatoes: 'tomate roh',
  'passierte tomaten': 'tomaten passiert', 'gehackte tomaten': 'tomate geschalt konserve', 'stuckige tomaten': 'tomate geschalt konserve', 'crushed tomatoes': 'tomaten passiert',
  tomatenmark: 'tomatenmark', 'tomato paste': 'tomatenmark',
  haferflocken: 'hafer flocken', oats: 'hafer flocken', 'rolled oats': 'hafer flocken',
  quark: 'speisequark magerstufe', magerquark: 'speisequark magerstufe',
  joghurt: 'joghurt 3 5 fett', naturjoghurt: 'joghurt 3 5 fett', yogurt: 'joghurt 3 5 fett', yoghurt: 'joghurt 3 5 fett',
  backpulver: 'backpulver', 'baking powder': 'backpulver',
  vanillezucker: 'vanillezucker', vanillinzucker: 'vanillezucker',
  zitronensaft: 'zitrone saft', 'lemon juice': 'zitrone saft', limettensaft: 'limette saft', 'lime juice': 'limette saft',
  mandeln: 'mandel suss', almonds: 'mandel suss', 'gemahlene mandeln': 'mandel suss', mandelkerne: 'mandel suss',
  datteln: 'dattel getrocknet', dates: 'dattel getrocknet', dattel: 'dattel getrocknet',
  spaghetti: 'teigwaren eifrei roh', nudeln: 'teigwaren eifrei roh', pasta: 'teigwaren eifrei roh', penne: 'teigwaren eifrei roh',
  lasagneplatten: 'teigwaren eifrei roh', 'lasagna noodles': 'teigwaren eifrei roh',
  reis: 'reis poliert roh', rice: 'reis poliert roh',
  kartoffeln: 'kartoffel roh', kartoffel: 'kartoffel roh', potatoes: 'kartoffel roh',
  parmesan: 'parmesan', 'parmesan cheese': 'parmesan',
  mozzarella: 'mozzarella 45', gouda: 'gouda 48',
  'frischkase': 'doppelrahmfrischkase', 'cream cheese': 'doppelrahmfrischkase',
  honig: 'honig', honey: 'honig',
  ahornsirup: 'ahornsirup', 'maple syrup': 'ahornsirup',
  muskat: 'muskatnuss', muskatnuss: 'muskatnuss', nutmeg: 'muskatnuss',
  petersilie: 'petersilienblatt roh', parsley: 'petersilienblatt roh', 'glatte petersilie': 'petersilienblatt roh',
  staubzucker: 'puderzucker', weizenmehl: 'weizen mehl type 405', 'glattes weizenmehl': 'weizen mehl type 405', 'griffiges mehl': 'weizen mehl type 405',
  rosinen: 'rosine sultanine', raisins: 'rosine sultanine', sultaninen: 'rosine sultanine',
  haselnusse: 'haselnuss', haselnuss: 'haselnuss', hazelnuts: 'haselnuss', walnusse: 'walnuss', walnuts: 'walnuss',
  champignons: 'champignon roh', pilze: 'champignon roh', mushrooms: 'champignon roh',
  paprika: 'gemusepaprika rot roh', paprikaschote: 'gemusepaprika rot roh', paprikaschoten: 'gemusepaprika rot roh', 'bell pepper': 'gemusepaprika rot roh',
  bananen: 'banane roh', banane: 'banane roh', bananas: 'banane roh', banana: 'banane roh',
  kartoffeln: 'kartoffel geschalt roh', kartoffel: 'kartoffel geschalt roh', potatoes: 'kartoffel geschalt roh', potato: 'kartoffel geschalt roh',
  celery: 'bleichsellerie roh', 'celery stick': 'bleichsellerie roh', staudensellerie: 'bleichsellerie roh', stangensellerie: 'bleichsellerie roh',
  dattelzucker: 'dattel getrocknet', 'aceto balsamico': 'balsamicoessig', balsamico: 'balsamicoessig', 'balsamic vinegar': 'balsamicoessig',
  'tomato sauce': 'tomaten passiert', passata: 'tomaten passiert',
  kase: 'gouda 48', 'geriebener kase': 'gouda 48', reibekase: 'gouda 48', cheese: 'gouda 48', 'cheddar': 'cheddar',
  'creme fraiche': 'creme fraiche', schmand: 'sauerrahm schmand 20',
  'beef mince': 'rind hackfleisch roh', 'red wine': 'rotwein trocken', rotwein: 'rotwein trocken', 'white wine': 'weisswein trocken', weisswein: 'weisswein trocken',
  blatterteig: 'blatterteig eifrei roh', 'puff pastry': 'blatterteig eifrei roh',
  'garlic clove': 'knoblauch roh', 'lasagna sheet': 'teigwaren eifrei roh', 'lasagna sheets': 'teigwaren eifrei roh', 'fresh lasagna sheets': 'frischteigwaren eifrei roh',
  'crushed tomato': 'tomaten passiert', 'bouillon': 'gemuse bouillon bruhe suppe bruhwurfel pulver', 'beef bouillon': 'fleisch bouillon bruhe suppe bruhwurfel pulver', 'chicken bouillon': 'huhner bouillon bruhe suppe bruhwurfel pulver',
  wine: 'rotwein trocken',
  karotte: 'karotte mohre roh', karotten: 'karotte mohre roh', mohre: 'karotte mohre roh', mohren: 'karotte mohre roh', carrot: 'karotte mohre roh', carrots: 'karotte mohre roh',
  rum: 'rum 37 5 40', kresse: 'gartenkresse roh', brotbrosel: 'paniermehl semmelbrosel', semmelbrosel: 'paniermehl semmelbrosel', paniermehl: 'paniermehl semmelbrosel', breadcrumbs: 'paniermehl semmelbrosel',
  margarine: 'pflanzenmargarine vollfett', 'tomato puree': 'tomatenmark', 'tomato purée': 'tomatenmark',
  cornflour: 'mais starke', 'corn starch': 'mais starke', cornstarch: 'mais starke', speisestarke: 'mais starke', maisstarke: 'mais starke', starke: 'mais starke',
  'soy sauce': 'sojasauce sojasosse', 'light soy sauce': 'sojasauce sojasosse', 'dark soy sauce': 'sojasauce sojasosse', sojasauce: 'sojasauce sojasosse', sojasosse: 'sojasauce sojasosse',
  pepper: 'pfeffer schwarz', 'red pepper': 'gemusepaprika rot roh', 'green pepper': 'gemusepaprika grun roh',
  'cherry tomatoes': 'tomate roh', 'cherry tomato': 'tomate roh', 'plum tomatoes': 'tomate geschalt konserve',
  ananas: 'ananas roh', ananasstucke: 'ananas gezuckert konserve abgetropft', 'pineapple chunks': 'ananas gezuckert konserve abgetropft',
  schmelzkase: 'schmelzkase schnittfest 45', sahneschmelzkase: 'schmelzkasezubereitung 45 52',
  natron: '@natron', 'baking soda': '@natron', 'bicarbonate of soda': '@natron', 'kaiser natron': '@natron',
  // Spices and herbs — USDA entries (usda-foods.json), the BLS has almost none.
  'white pepper': 'pfeffer weiss', 'weisser pfeffer': 'pfeffer weiss', 'pfeffer weiss': 'pfeffer weiss',
  curry: 'currypulver', currypulver: 'currypulver', 'curry powder': 'currypulver', 'garam masala': 'currypulver', 'ras el hanout': 'currypulver',
  paprikapulver: 'paprikapulver', 'paprika edelsuss': 'paprikapulver', 'paprika rosenscharf': 'paprikapulver', 'paprika scharf': 'paprikapulver',
  'paprika suss': 'paprikapulver', 'geraeuchertes paprikapulver': 'paprikapulver', 'gerauchertes paprikapulver': 'paprikapulver', rauchpaprika: 'paprikapulver',
  'smoked paprika': 'paprikapulver', 'sweet paprika': 'paprikapulver', 'paprika powder': 'paprikapulver',
  chilipulver: 'chilipulver', 'chili powder': 'chilipulver', chiliflocken: 'chilipulver', 'chili flakes': 'chilipulver', 'red pepper flakes': 'chilipulver',
  cayenne: 'cayennepfeffer', 'cayenne pepper': 'cayennepfeffer', cayennepfeffer: 'cayennepfeffer',
  kreuzkummel: 'kreuzkummel cumin', cumin: 'kreuzkummel cumin', 'ground cumin': 'kreuzkummel cumin', 'gemahlener kreuzkummel': 'kreuzkummel cumin',
  kummel: 'kummel', caraway: 'kummel', 'caraway seeds': 'kummel',
  kurkuma: 'kurkuma gemahlen', turmeric: 'kurkuma gemahlen', gelbwurz: 'kurkuma gemahlen',
  nelken: 'gewurznelke gemahlen', gewurznelken: 'gewurznelke gemahlen', nelke: 'gewurznelke gemahlen', cloves: 'gewurznelke gemahlen',
  lorbeer: 'lorbeerblatt getrocknet', lorbeerblatt: 'lorbeerblatt getrocknet', lorbeerblatter: 'lorbeerblatt getrocknet', 'bay leaf': 'lorbeerblatt getrocknet', 'bay leaves': 'lorbeerblatt getrocknet',
  koriander: 'koriandergrun roh', cilantro: 'koriandergrun roh', 'fresh coriander': 'koriandergrun roh', korianderblatter: 'koriandergrun roh',
  'gemahlener koriander': 'koriander samen', 'koriander gemahlen': 'koriander samen', 'ground coriander': 'koriander samen', koriandersamen: 'koriander samen', 'coriander seeds': 'koriander samen',
  piment: 'piment gemahlen', allspice: 'piment gemahlen', macis: 'muskatblute macis gemahlen', muskatblute: 'muskatblute macis gemahlen', mace: 'muskatblute macis gemahlen',
  knoblauchpulver: 'knoblauchpulver', 'garlic powder': 'knoblauchpulver', 'granulated garlic': 'knoblauchpulver',
  zwiebelpulver: 'zwiebelpulver', 'onion powder': 'zwiebelpulver',
  senfsaat: 'senfsaat gemahlen', senfkorner: 'senfsaat gemahlen', 'mustard seeds': 'senfsaat gemahlen',
  minze: 'minze roh', mint: 'minze roh', 'fresh mint': 'minze roh', pfefferminze: 'pfefferminze roh',
  zitronengras: 'zitronengras roh', lemongrass: 'zitronengras roh', safran: 'safran', saffron: 'safran',
  'krauter der provence': 'thymian getrocknet', 'herbes de provence': 'thymian getrocknet', 'italienische krauter': 'oregano getrocknet', 'italian seasoning': 'oregano getrocknet',
  lebkuchengewurz: 'zimt gemahlen', spekulatiusgewurz: 'zimt gemahlen', 'pumpkin pie spice': 'zimt gemahlen',
  'rote paprika': 'gemusepaprika rot roh', 'gelbe paprika': 'gemusepaprika gelb roh', 'grune paprika': 'gemusepaprika grun roh',
  'rote paprikaschote': 'gemusepaprika rot roh', 'gelbe paprikaschote': 'gemusepaprika gelb roh', 'grune paprikaschote': 'gemusepaprika grun roh',
  chili: 'pfefferschote rot roh', chilischote: 'pfefferschote rot roh', 'rote chilischote': 'pfefferschote rot roh', 'grune chilischote': 'pfefferschote grun roh',
  huhnerbruhepulver: 'huhner bouillon bruhe suppe bruhwurfel pulver', gemusebruhepulver: 'gemuse bouillon bruhe suppe bruhwurfel pulver', bruhepulver: 'gemuse bouillon bruhe suppe bruhwurfel pulver', 'rote chili': 'pfefferschote rot roh', 'red chili': 'pfefferschote rot roh',
  'chili pepper': 'pfefferschote rot roh', 'grune chili': 'pfefferschote grun roh', 'green chili': 'pfefferschote grun roh', peperoni: 'pfefferschote rot roh',
  zimtstange: 'zimt gemahlen', 'cinnamon stick': 'zimt gemahlen',
  vanilleextrakt: 'vanilleextrakt', 'vanilla extract': 'vanilleextrakt', 'vanille extrakt': 'vanilleextrakt',
};

/*
  Foods the BLS does not list. Values are per 100 g, from chemistry, not
  measurement: sodium bicarbonate is 27.4 % sodium and has no energy.
*/
export const CUSTOM_FOODS = {
  '@natron': { de: 'Natron (Natriumhydrogencarbonat)', values: { NA: 27400, NACL: 69.6 } },
};

// Note words that name a BLS detail differently ("TK" → tiefgefroren).
const HINT_WORDS = { tk: 'tiefgefroren', frozen: 'tiefgefroren', dry: 'trocken', sweet: 'suss', dose: 'konserve', canned: 'konserve' };

const PREP = new Set([
  'gekocht', 'gebraten', 'gedunstet', 'gegart', 'gegrillt', 'gebacken', 'frittiert', 'paniert', 'geschmort',
  'konserve', 'tiefgefroren', 'getrocknet', 'pulver', 'zubereitet', 'gerostet', 'geraeuchert', 'gerauchert',
  'gesusst', 'aromatisiert', 'angereichert', 'eingelegt', 'gefullt', 'uberzogen', 'kandiert', 'gesalzen', 'instantpulver',
  'kochfertig', 'mikrowelle', 'pfanne', 'fritteuse', 'heissluft', 'saft', 'gemusesaft', 'nektar', 'schorle',
]);
const NEUTRAL = new Set(['roh', 'frisch', 'mit', 'ohne', 'und', 'fett', 'i', 'tr', 'mind', 'max', 'bis', 'type', 'schale', 'art']);
const LINKS = ['', 's', 'n', 'en', 'e', 'er', 'es'];

function stem(t) {
  if (t.length > 5) {
    for (const end of ['en', 'er', 'n', 'e', 's']) {
      if (t.endsWith(end) && t.length - end.length >= 4) return t.slice(0, -end.length);
    }
  }
  return t;
}

// Numbers stay: "Schlagsahne 30 %", "Type 405", "Gouda 48 %" tell entries apart.
const tokenize = (s) => normalizeForTable(s).split(' ').filter(Boolean);

/** Index the BLS table once (≈10 ms for 5,000 foods). */
export function buildBlsIndex(data) {
  const vocab = new Set();
  const foods = data.code.map((code, i) => {
    const de = tokenize(data.de[i]);
    const en = tokenize(data.en[i]);
    de.forEach((t) => vocab.add(stem(t)));
    return { i, code, group: code[0], name: data.de[i], de, en };
  });

  const index = { data, foods, vocab, splitCache: new Map(), df: new Map(), postings: new Map() };
  // Compounds inside BLS names ("Vollkornmehl") also count by their parts.
  for (const f of foods) {
    // Each word under its own form and its stem ("haselnuss" / "haselnus"),
    // so a plural on either side still meets.
    f.deStems = new Set(f.de.flatMap((t) => [t, stem(t)]));
    f.deParts = new Set(f.de.flatMap((t) => splitCompound(index, t)).flatMap((t) => [t, stem(t)]));
    f.enStems = new Set(f.en.flatMap((t) => [t, stem(t)]));
    const keys = new Set([...f.deStems, ...f.deParts, ...f.enStems]);
    for (const t of keys) index.df.set(t, (index.df.get(t) || 0) + 1);
    // Postings: a query only scores the foods that share a word (or the
    // first four letters of one) with it — ~50 instead of 5,000.
    for (const t of keys) post(index, t, f);
    for (const t of f.deStems) if (t.length >= 4) post(index, `~${t.slice(0, 4)}`, f);
  }
  return index;
}

function post(index, key, food) {
  let list = index.postings.get(key);
  if (!list) index.postings.set(key, (list = new Set()));
  list.add(food);
}

function candidatesFor(index, terms) {
  const out = new Set();
  for (const term of terms) {
    for (const f of [...forms(term.whole), ...forms(term.t)]) {
      index.postings.get(f)?.forEach((food) => out.add(food));
      if (f.length >= 4) index.postings.get(`~${f.slice(0, 4)}`)?.forEach((food) => out.add(food));
    }
  }
  return out;
}

/** "dinkelmehl" → ["dinkel", "mehl"] when both parts are BLS words. */
function splitCompound(index, token) {
  if (index.splitCache.has(token)) return index.splitCache.get(token);
  let best = [token];
  if (token.length >= 7) {
    for (let i = token.length - 3; i >= 3; i--) {
      const right = token.slice(i);
      if (!index.vocab.has(stem(right)) && !index.vocab.has(right)) continue;
      for (const link of LINKS) {
        const leftRaw = token.slice(0, i);
        if (link && !leftRaw.endsWith(link)) continue;
        const left = link ? leftRaw.slice(0, -link.length) : leftRaw;
        if (left.length < 3) continue;
        const leftParts = index.vocab.has(stem(left)) || index.vocab.has(left) ? [left] : splitCompound(index, left);
        if (leftParts.length > 1 || index.vocab.has(stem(left)) || index.vocab.has(left)) {
          const parts = [...leftParts, right];
          if (best.length === 1 || parts.length < best.length) best = parts;
        }
      }
      if (best.length > 1) break;
    }
  }
  index.splitCache.set(token, best);
  return best;
}

function queryTerms(index, text) {
  const words = tokenize(text);
  const terms = [];
  words.forEach((w, wi) => {
    const parts = splitCompound(index, w);
    parts.forEach((p, pi) => {
      // The head of the phrase: last part of the last word.
      const head = wi === words.length - 1 && pi === parts.length - 1;
      terms.push({ t: p, s: stem(p), whole: w, head });
    });
  });
  return terms;
}

const forms = (t) => [t, stem(t), stem(stem(t))];

function termMatch(term, food) {
  // The whole recipe word is a BLS word ("Backpulver", "Weißwein").
  if (forms(term.whole).some((f) => food.deStems.has(f))) return 1;
  if (forms(term.t).some((f) => food.deStems.has(f))) return 1;
  if (forms(term.t).some((f) => food.enStems.has(f))) return 0.95;
  if (forms(term.t).some((f) => food.deParts.has(f))) return 0.8;
  for (const fs of food.deStems) {
    if (fs.length >= 4 && term.s.length >= 4 && (fs.startsWith(term.s) || term.s.startsWith(fs))) return 0.55;
  }
  return 0;
}

/*
  Rare words carry the meaning: in "ricotta cheese" it is "ricotta",
  not "cheese" (which hundreds of entries share). Weight ≈ IDF.
*/
// Class words a recipe adds that BLS names leave out ("ricotta cheese").
const GENERIC = new Set(['chees', 'cheese', 'kase', 'leav', 'leaves', 'leaf', 'blatter', 'sorte', 'variety']);

function termWeight(index, term) {
  if (/^\d+$/.test(term.t)) return 0.5;
  if (GENERIC.has(term.s) || GENERIC.has(term.t)) return 0.3;
  const df = index.df.get(term.s) || index.df.get(stem(term.whole)) || 1;
  const idf = Math.log(1 + index.foods.length / df);
  return idf * (term.head ? 1.4 : 1);
}

function scoreFood(terms, food, queryWords, hints, index) {
  let have = 0;
  let want = 0;
  for (const term of terms) {
    const w = term.w;
    want += w;
    have += w * termMatch(term, food);
  }
  if (!want) return 0;
  let score = have / want;
  if (score === 0) return 0;

  // What the BLS name adds that the recipe did not say.
  const said = new Set([...queryWords, ...terms.map((t) => t.s)]);
  let extra = 0;
  for (const t of food.de) {
    const s = stem(t);
    if (said.has(s) || said.has(t) || NEUTRAL.has(t) || /^\d/.test(t)) continue;
    // A detail the recipe mentioned in a note ("Weißwein, trocken") fits.
    if (hints.has(s) || hints.has(t)) {
      extra -= 0.04;
      continue;
    }
    if ([...said].some((q) => q.length >= 4 && (s.startsWith(q) || q.startsWith(s)))) continue;
    extra += PREP.has(t) ? 0.22 : 0.06;
  }
  score -= Math.min(0.5, extra);

  // "(630)" in the recipe picks "Type 630" among the flours.
  if (food.de.some((t) => /^\d+$/.test(t) && hints.has(t))) score += 0.06;

  // A plain raw food beats a processed one.
  if (food.de.includes('roh')) score += 0.03;
  if ('DBNP'.includes(food.group)) score -= 0.06;
  // BLS puts the base food first: "Tomate gekocht", "Weizen Mehl".
  if (terms.some((t) => t.head && stem(food.de[0] || '') === t.s)) score += 0.05;

  return score;
}

/**
 * Candidates for an ingredient name, best first:
 * [{ code, name, score, custom? }] (at most `limit`).
 * `confidence`: 'sure' | 'likely' | 'unsure' | 'none'.
 */
function synonymFor(text) {
  for (const t of [text, stripAdjectives(text)]) {
    if (SYNONYMS[t]) return SYNONYMS[t];
    // plural on the last word: "crushed tomato(es)", "lasagna sheet(s)"
    for (const end of ['n', 'en', 's', 'es']) {
      if (t.endsWith(end) && SYNONYMS[t.slice(0, -end.length)]) return SYNONYMS[t.slice(0, -end.length)];
    }
    if (SYNONYMS[`${t}s`]) return SYNONYMS[`${t}s`];
  }
  return null;
}

export function matchFood(index, name, { variants = [], notes = [], limit = 5 } = {}) {
  let text = normalizeForTable(name);
  if (!text) return { candidates: [], confidence: 'none', query: '' };

  // "Vollkornmehl (Weizen, Dinkel)": the first variant makes it specific —
  // when it names a food (a German noun), not a colour ("white, yellow").
  const v0 = normalizeForTable(variants[0] || '');
  const variantFirst = variants.length && /^[A-ZÄÖÜ]/.test(String(variants[0]).trim()) &&
    !/\s/.test(v0) && !v0.includes(text) && !text.includes(v0);
  if (variantFirst) text = `${normalizeForTable(variants[0])} ${text}`;
  else if (variants.length) notes = [...notes, ...variants];

  const synonym = synonymFor(text);
  if (synonym?.startsWith('@')) {
    const c = CUSTOM_FOODS[synonym];
    return { candidates: [{ code: synonym, name: c.de, score: 1, custom: true }], confidence: 'sure', query: text };
  }
  const query = synonym || stripAdjectives(text);

  const terms = queryTerms(index, query);
  if (!terms.length) return { candidates: [], confidence: 'none', query };
  const queryWords = query.split(' ');
  const hints = new Set(notes.flatMap((n) => tokenize(n)).flatMap((t) => [t, stem(t), stem(stem(t)), HINT_WORDS[t]].filter(Boolean)));
  for (const term of terms) term.w = termWeight(index, term);

  let scored = scoreAll(index, terms, queryWords, hints);
  // Nothing good: try the head of the compound ("Kronenöl" → Rapsöl).
  if (!scored.length || scored[0].score < 0.6) {
    const fallback = suffixSynonym(stripAdjectives(text));
    if (fallback && !fallback.startsWith('@')) {
      const fbTerms = queryTerms(index, fallback);
      for (const term of fbTerms) term.w = termWeight(index, term);
      const better = scoreAll(index, fbTerms, fallback.split(' '), hints).map((c) => ({ ...c, score: Math.round(c.score * 0.85 * 1000) / 1000 }));
      if (better.length && (!scored.length || better[0].score > scored[0].score)) {
        // A guess from the end of a word ("Sahneschmelzkäse" → Käse) is offered, never assumed.
        return { candidates: better.slice(0, limit), confidence: 'unsure', query: fallback };
      }
    }
  }
  const candidates = scored.slice(0, limit);

  const [a, b] = candidates;
  // When the runner-up has (nearly) the same nutrients, the choice does not matter.
  const alike = a && b && nutrientsAlike(index.data, a.i, b.i);
  const confidence = !a ? 'none'
    : a.score >= 0.9 && (!b || a.score - b.score >= 0.04 || alike) ? 'sure'
    : a.score >= 0.7 || (a.score >= 0.5 && (!b || a.score - b.score >= 0.15 || alike)) ? 'likely'
    : 'unsure';

  return { candidates, confidence, query };
}

function scoreAll(index, terms, queryWords, hints) {
  const scored = [];
  for (const food of candidatesFor(index, terms)) {
    const s = scoreFood(terms, food, queryWords, hints, index);
    if (s > 0.25) scored.push({ code: food.code, name: food.name, i: food.i, score: Math.round(s * 1000) / 1000 });
  }
  return scored.sort((a, b) => b.score - a.score || a.name.length - b.name.length || a.i - b.i);
}

function nutrientsAlike(data, i, j) {
  const near = (k, tol) => {
    const x = data.values[k][i];
    const y = data.values[k][j];
    return Math.abs(x - y) <= Math.max(tol, 0.1 * Math.max(Math.abs(x), Math.abs(y)));
  };
  return near('ENERCC', 8) && near('PROT625', 1) && near('FAT', 1) && near('CHO', 1.5);
}

// Words that describe how the cook handles it, not what it is.
const ADJECTIVES = /\b(?:frisch|frische|frischer|frisches|gehackt|gehackte|gehackter|fein|feine|grob|grobe|gewurfelt|gewurfelte|geschnitten|gerieben|geriebene|geriebener|geschalt|geschalte|zimmerwarm|weich|weiche|kalt|kalte|warm|bio|tk|tiefgekuhlt|gefroren|gefrorene|gross|grosse|grosser|klein|kleine|kleiner|mittelgross|mittelgrosse|m|reif|reife|ungeschalt|ungesalzen|trocken|trockener|halbtrocken|zerlassen|geschmolzen|geschmolzene|optional|ca|fresh|chopped|finely|roughly|minced|grated|sliced|diced|large|small|medium|softened|melted|ripe|organic|frozen|unsalted|room|temperature|lean|extra|canned|glatt|glatte|glattes|griffig|griffiges|of|the|a|an)\b/g;

function stripAdjectives(text) {
  const out = text.replace(ADJECTIVES, ' ').replace(/\s+/g, ' ').trim();
  // "ricotta cheese" → ricotta; "cheese" alone stays.
  const lean = out.replace(/\s+(?:cheese|kase)$/, '');
  return lean || out;
}

/**
 * "Kronenöl" → öl, "pinot noir red wine" → red wine: the head of the
 * phrase (or of a compound) when it is a word we know.
 */
function suffixSynonym(text) {
  let best = null;
  for (const key of Object.keys(SYNONYMS)) {
    if (key.length < 2 || text.length <= key.length + 2 || !text.endsWith(key)) continue;
    // A whole last word (or words), or the end of a single compound word.
    const before = text[text.length - key.length - 1];
    if (/\s/.test(key) && before !== ' ') continue;
    if (!/\s/.test(text) || before === ' ') {
      if (!best || key.length > best.length) best = key;
    }
  }
  return best ? SYNONYMS[best] : null;
}

#!/usr/bin/env node
// ============================================================
// Spices and herbs the BLS 4.0 does not list, from USDA FoodData
// Central (SR Legacy, 2018-04) — public domain / CC0.
//
//   node scripts/build-usda-foods.mjs <FoodData_Central_sr_legacy_food_csv_2018-04 dir>
//
// Download: https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip
//
// The BLS 4.0 has three spices (dried basil, black pepper, raw ginger);
// Zimt, Muskat, Oregano, Curry and the rest are missing. They weigh a
// few grams per recipe, so they barely move energy — but paprika and
// herbs carry vitamin A, K and iron, and an unmatched line lowers the
// coverage. FOODS below names each one in German and English, so the
// matcher finds them like any BLS entry.
//
// Output: src/recipes/nutrition/usda-foods.json, in the same columnar
// shape and the same nutrient keys/units as bls-4.0.json. Codes are
// "US<fdc_id>". Conversions to the BLS definitions:
//   CHO     available carbohydrate = by difference − fibre
//   NACL    salt = sodium × 2.5
//   VITA    retinol equivalent = retinol + β-carotene/6 + (α-carotene, β-cryptoxanthin)/12
//   NIAEQ   niacin + tryptophan/60
//   VITB6   mg → µg
//   FAPUN3  ALA + EPA + DHA + DPA
// ============================================================

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'recipes', 'nutrition', 'usda-foods.json');

// fdc_id → [German name, English name]. German names follow the BLS
// pattern: base food first, then the form ("Zimt gemahlen").
const FOODS = {
  171320: ['Zimt gemahlen', 'Cinnamon ground'],
  171326: ['Muskatnuss gemahlen', 'Nutmeg ground'],
  170927: ['Muskatblüte/Macis gemahlen', 'Mace ground'],
  171328: ['Oregano getrocknet', 'Oregano dried'],
  170924: ['Currypulver', 'Curry powder'],
  172231: ['Kurkuma gemahlen', 'Turmeric ground'],
  171321: ['Gewürznelke gemahlen', 'Cloves ground'],
  171329: ['Paprikapulver', 'Paprika powder'],
  170923: ['Kreuzkümmel/Cumin', 'Cumin seed'],
  170918: ['Kümmel', 'Caraway seed'],
  171319: ['Chilipulver', 'Chili powder'],
  170932: ['Cayennepfeffer', 'Cayenne pepper'],
  170933: ['Pfeffer weiß', 'Pepper white'],
  170938: ['Thymian getrocknet', 'Thyme dried'],
  173470: ['Thymian roh', 'Thyme fresh'],
  171333: ['Rosmarin getrocknet', 'Rosemary dried'],
  173473: ['Rosmarin roh', 'Rosemary fresh'],
  170928: ['Majoran getrocknet', 'Marjoram dried'],
  170917: ['Lorbeerblatt getrocknet', 'Bay leaf'],
  170922: ['Koriander Samen', 'Coriander seed'],
  170921: ['Koriandergrün getrocknet', 'Coriander leaf dried'],
  169997: ['Koriandergrün roh', 'Coriander cilantro leaves raw'],
  170919: ['Kardamom', 'Cardamom'],
  171315: ['Piment gemahlen', 'Allspice ground'],
  171316: ['Anis', 'Anise seed'],
  171323: ['Fenchel Samen', 'Fennel seed'],
  170926: ['Ingwer gemahlen', 'Ginger ground'],
  171325: ['Knoblauchpulver', 'Garlic powder'],
  171327: ['Zwiebelpulver', 'Onion powder'],
  170929: ['Senfsaat gemahlen', 'Mustard seed ground'],
  171322: ['Dill getrocknet', 'Dill weed dried'],
  172233: ['Dill roh', 'Dill weed fresh'],
  170935: ['Salbei getrocknet', 'Sage ground'],
  170937: ['Estragon getrocknet', 'Tarragon dried'],
  170936: ['Bohnenkraut getrocknet', 'Savory ground'],
  170934: ['Safran', 'Saffron'],
  171324: ['Bockshornklee Samen', 'Fenugreek seed'],
  171318: ['Kerbel getrocknet', 'Chervil dried'],
  170920: ['Selleriesamen', 'Celery seed'],
  172239: ['Minze getrocknet', 'Spearmint dried'],
  173474: ['Pfefferminze roh', 'Peppermint fresh'],
  173475: ['Minze roh', 'Spearmint fresh'],
  168573: ['Zitronengras roh', 'Lemon grass raw'],
  173471: ['Vanilleextrakt', 'Vanilla extract'],
};

// BLS key → how to read it from USDA nutrient ids (amount per 100 g).
const READ = {
  ENERCC: (n) => n[1008],
  ENERCJ: (n) => n[1062] ?? (n[1008] != null ? n[1008] * 4.184 : null),
  PROT625: (n) => n[1003],
  FAT: (n) => n[1004],
  FASAT: (n) => n[1258],
  FAPUN3: (n) => sum(n[1404] ?? n[1270], n[1278], n[1272], n[1280]),
  CHO: (n) => (n[1005] == null ? null : Math.max(0, n[1005] - (n[1079] || 0))),
  SUGAR: (n) => n[2000],
  FIBT: (n) => n[1079],
  NACL: (n) => (n[1093] == null ? null : (n[1093] * 2.5) / 1000),
  ALC: (n) => n[1018],
  CHORL: (n) => n[1253],
  VITA: (n) => sum(n[1105], (n[1107] || 0) / 6, (n[1108] || 0) / 12, (n[1120] || 0) / 12) ?? n[1106],
  VITD: (n) => n[1114],
  VITE: (n) => n[1109],
  VITK: (n) => n[1185],
  THIA: (n) => n[1165],
  RIBF: (n) => n[1166],
  NIAEQ: (n) => sum(n[1167], n[1210] != null ? (n[1210] * 1000) / 60 : null),
  VITB6: (n) => (n[1175] == null ? null : n[1175] * 1000),
  FOL: (n) => n[1190] ?? n[1177],
  VITB12: (n) => n[1178],
  VITC: (n) => n[1162],
  NA: (n) => n[1093],
  K: (n) => n[1092],
  CA: (n) => n[1087],
  MG: (n) => n[1090],
  P: (n) => n[1091],
  FE: (n) => n[1089],
  ZN: (n) => n[1095],
  ID: (n) => n[1100],
};

function sum(...xs) {
  const known = xs.filter((x) => x != null && Number.isFinite(x));
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

function round3(x) {
  if (!x) return 0;
  const p = 10 ** (2 - Math.floor(Math.log10(Math.abs(x))));
  return Math.round(x * p) / p;
}

// Quoted CSV with no embedded newlines (true for these files).
function* csvRows(path) {
  const text = readFileSync(path, 'utf8');
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const row = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') q = false;
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch !== '\r') cur += ch;
    }
    row.push(cur);
    yield row;
  }
}

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/build-usda-foods.mjs <sr_legacy csv dir>');
  process.exit(1);
}

const wanted = new Set(Object.keys(FOODS));
const byFood = new Map([...wanted].map((id) => [id, {}]));
const described = new Map();

for (const [id, , description] of csvRows(join(dir, 'food.csv'))) {
  if (wanted.has(id)) described.set(id, description);
}
for (const [, fdc, nutrientId, amount] of csvRows(join(dir, 'food_nutrient.csv'))) {
  const n = byFood.get(fdc);
  if (n && amount !== '') n[nutrientId] = Number(amount);
}

const bls = JSON.parse(readFileSync(join(dirname(OUT), 'bls-4.0.json'), 'utf8'));
const out = {
  source: 'U.S. Department of Agriculture, Agricultural Research Service: FoodData Central, SR Legacy (2018-04), https://fdc.nal.usda.gov/',
  license: 'Public domain (CC0 1.0) — values rounded to 3 significant digits, converted to the BLS definitions (see scripts/build-usda-foods.mjs)',
  nutrients: bls.nutrients,
  code: [],
  de: [],
  en: [],
  values: Object.fromEntries(bls.nutrients.map((n) => [n.key, []])),
};

for (const [id, [de, en]] of Object.entries(FOODS)) {
  if (!described.has(id)) throw new Error(`fdc ${id} not in food.csv`);
  const n = byFood.get(id);
  out.code.push(`US${id}`);
  out.de.push(de);
  out.en.push(en);
  for (const { key } of bls.nutrients) {
    const v = READ[key](n);
    out.values[key].push(Number.isFinite(v) ? round3(v) : 0);
  }
  console.log(`US${id}`, de.padEnd(28), '←', described.get(id));
}

writeFileSync(OUT, JSON.stringify(out));
console.log(`${out.code.length} foods → ${OUT}`);

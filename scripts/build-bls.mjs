#!/usr/bin/env node
// ============================================================
// Build the compact nutrient table for recipes from the
// Bundeslebensmittelschlüssel (BLS) 4.0 of the Max Rubner-Institut.
//
//   node scripts/build-bls.mjs <BLS_4_0_Daten_2025_DE.xlsx>
//
// Source: Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS),
// Version 4.0 — Deutsche Nährstoffdatenbank. Karlsruhe.
// DOI 10.25826/Data20251217-134202-0 · Licence CC BY 4.0.
// Download: https://blsdb.de/download (zip with the xlsx inside).
//
// Output: src/recipes/nutrition/bls-4.0.json — a lazy chunk, loaded only
// when a recipe shows its nutrients. Columnar (one array per field),
// which gzips far better than an array of objects.
//
// Kept: single foods and ingredients. Dropped: groups X and Y (prepared
// dishes, soups, salads) — a recipe is made of ingredients, and a dish
// name ("Apfelkuchen") would only win matches it should not.
// ============================================================

import { readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'recipes', 'nutrition', 'bls-4.0.json');

// The nutrients a recipe card can show. Key = BLS component code.
const NUTRIENTS = [
  ['ENERCC', 'kcal'], ['ENERCJ', 'kJ'],
  ['PROT625', 'g'], ['FAT', 'g'], ['FASAT', 'g'], ['FAPUN3', 'g'],
  ['CHO', 'g'], ['SUGAR', 'g'], ['FIBT', 'g'], ['NACL', 'g'], ['ALC', 'g'], ['CHORL', 'mg'],
  ['VITA', 'µg'], ['VITD', 'µg'], ['VITE', 'mg'], ['VITK', 'µg'],
  ['THIA', 'mg'], ['RIBF', 'mg'], ['NIAEQ', 'mg'], ['VITB6', 'µg'], ['FOL', 'µg'], ['VITB12', 'µg'], ['VITC', 'mg'],
  ['NA', 'mg'], ['K', 'mg'], ['CA', 'mg'], ['MG', 'mg'], ['P', 'mg'], ['FE', 'mg'], ['ZN', 'mg'], ['ID', 'µg'],
];
const DROP_GROUPS = new Set(['X', 'Y']);

// ---- minimal xlsx (zip + sheet XML) reader ------------------------

function unzip(buf) {
  const files = new Map();
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(dataStart, dataStart + size);
    files.set(name, () => (method === 8 ? inflateRawSync(raw) : raw));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const decodeXml = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&amp;/g, '&');

function colIndex(ref) {
  let n = 0;
  for (const ch of ref.match(/^[A-Z]+/)[0]) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

function readSheet(xlsxPath) {
  const files = unzip(readFileSync(xlsxPath));
  const shared = [];
  const ssXml = files.get('xl/sharedStrings.xml')?.().toString('utf8') || '';
  for (const si of ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    shared.push(decodeXml([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('')));
  }
  const sheet = files.get('xl/worksheets/sheet1.xml')().toString('utf8');
  const rows = [];
  for (const row of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const c of row[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const v = c[3]?.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const inline = c[3]?.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1];
      let val = '';
      if (/t="s"/.test(c[2]) && v != null) val = shared[Number(v)];
      else if (/t="inlineStr"/.test(c[2])) val = decodeXml(inline || '');
      else if (v != null) val = decodeXml(v);
      cells[colIndex(c[1])] = val;
    }
    rows.push(cells);
  }
  return rows;
}

// Three significant digits are well inside the data's own precision.
function round3(x) {
  if (!Number.isFinite(x) || x === 0) return 0;
  const p = 10 ** (2 - Math.floor(Math.log10(Math.abs(x))));
  return Math.round(x * p) / p;
}

// ---- main ----------------------------------------------------------

const src = process.argv[2];
if (!src) {
  console.error('usage: node scripts/build-bls.mjs <BLS_4_0_Daten_2025_DE.xlsx>');
  process.exit(1);
}

const [header, ...rows] = readSheet(src);
const col = (key) => header.findIndex((h) => String(h || '').startsWith(`${key} `) && !/Datenherkunft|Referenz/.test(h));
const idx = { code: 0, de: 1, en: 2 };
const nutrientCols = NUTRIENTS.map(([key, unit]) => {
  const i = col(key);
  if (i < 0) throw new Error(`Column ${key} not found`);
  const label = String(header[i]).replace(/^\S+\s+/, '').replace(/\s*\[[^\]]*\]\s*$/, '');
  return { key, unit, i, label };
});

const out = {
  source: 'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0. DOI 10.25826/Data20251217-134202-0',
  license: 'CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/) — values rounded to 3 significant digits, groups X/Y (dishes) omitted except broths',
  nutrients: nutrientCols.map(({ key, unit, label }) => ({ key, unit, label })),
  code: [],
  de: [],
  en: [],
  values: Object.fromEntries(nutrientCols.map(({ key }) => [key, []])),
};

for (const r of rows) {
  const code = String(r[idx.code] || '').trim();
  // Prepared broths live among the dishes, but are an ingredient ("400 ml Gemüsebrühe").
  const keepDish = /^(?:Hühner|Gemüse|Rind(?:fleisch)?|Fleisch|Fisch|Kalb)?brühe(?: \(\w+\))?$|fond\b/i.test(String(r[idx.de] || '').trim());
  if (!code || (DROP_GROUPS.has(code[0]) && !keepDish)) continue;
  out.code.push(code);
  out.de.push(String(r[idx.de] || '').trim());
  out.en.push(String(r[idx.en] || '').trim());
  for (const { key, i } of nutrientCols) {
    const v = Number(String(r[i] ?? '').replace(',', '.'));
    out.values[key].push(Number.isFinite(v) ? round3(v) : 0);
  }
}

writeFileSync(OUT, JSON.stringify(out));
console.log(`✓ ${out.code.length} foods, ${NUTRIENTS.length} nutrients → ${OUT} (${(JSON.stringify(out).length / 1024).toFixed(0)} KB)`);

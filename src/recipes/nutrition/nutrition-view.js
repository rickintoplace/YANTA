// ============================================================
// YANTA — recipe nutrients: the line in the note and the sheet behind it
//
// The line: "≈ 140 kcal · 4 g Eiweiß · 6 g Fett · 18 g KH  pro Stück".
// A tap opens the sheet:
//   · servings stepper (starts at the recipe's yield; not saved)
//   · energy and the EU label nutrients, per serving
//   · vitamins & minerals as % of the EU reference intake — only when
//     at least 80 % of the ingredients' weight is counted
//   · every ingredient line with its food, grams and kcal, and "Change":
//     a picker with the matcher's suggestions and a search over all
//     foods; the pick goes into the synced ingredient memory and holds
//     for every recipe
//   · "Insert as table", sources (BLS 4.0 / USDA) and what it leaves out
//
// Nothing is stored in the note unless the user inserts the table: the
// numbers are recomputed from the ingredient list, so they follow edits.
// Lazy chunk; the matching itself runs in nutrition.worker.js.
// ============================================================

import { escapeHtml, escapeAttr, lucide, toast } from '../../core.js';
import { getLocale, t } from '../../i18n/index.js';
import { openSurface } from '../../ui/surface.js';
import { getNoteDoc } from '../../yjs.js';
import { analyseRecipe, searchFoods } from './nutrition-client.js';
import { ingredientMemoryVersion, onIngredientMemoryChange, readIngredientMemory, rememberIngredient } from './ingredient-memory.js';
import { findRecipeSections } from './recipe-sections.js';

const MICROS_MIN_COVERAGE = 0.8;

// EU reference intakes (Regulation (EU) 1169/2011, Annex XIII), in the
// units of the food table (BLS: vitamin B6 in µg).
const RI = {
  ENERCC: 2000, FAT: 70, FASAT: 20, CHO: 260, SUGAR: 90, PROT625: 50, NACL: 6,
  VITA: 800, VITD: 5, VITE: 12, VITK: 75, VITC: 80, THIA: 1.1, RIBF: 1.4, NIAEQ: 16, VITB6: 1400, FOL: 200, VITB12: 2.5,
  K: 2000, CA: 800, P: 700, MG: 375, FE: 14, ZN: 10, ID: 150,
};
const MACROS = [
  ['FAT', 'g'], ['FASAT', 'g', true], ['CHO', 'g'], ['SUGAR', 'g', true], ['FIBT', 'g'], ['PROT625', 'g'], ['NACL', 'g'],
];
const VITAMINS = [['VITA', 'µg'], ['VITD', 'µg'], ['VITE', 'mg'], ['VITK', 'µg'], ['VITC', 'mg'], ['THIA', 'mg'], ['RIBF', 'mg'], ['NIAEQ', 'mg'], ['VITB6', 'mg', 1000], ['FOL', 'µg'], ['VITB12', 'µg']];
const MINERALS = [['K', 'mg'], ['CA', 'mg'], ['MG', 'mg'], ['P', 'mg'], ['FE', 'mg'], ['ZN', 'mg'], ['ID', 'µg']];

// ---------------- numbers -----------------------------------------

const formats = new Map();
function num(x, digits = 0) {
  const k = `${getLocale()}:${digits}`;
  if (!formats.has(k)) formats.set(k, new Intl.NumberFormat(getLocale(), { maximumFractionDigits: digits }));
  return formats.get(k).format(x);
}

/** Grams and milligrams: whole numbers from 10 up, one decimal below. */
function amount(x) {
  if (!x || x <= 0) return num(0);
  if (x < 0.05) return `< ${num(0.1, 1)}`;
  return x >= 10 ? num(Math.round(x)) : num(Math.round(x * 10) / 10, 1);
}

/** Vitamins and minerals: two significant digits ("0,033 mg"). */
function micro(x) {
  if (!x || x <= 0) return num(0);
  const k = `${getLocale()}:sig2`;
  if (!formats.has(k)) formats.set(k, new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 2 }));
  return formats.get(k).format(x);
}

/** Energy: to 10 kcal from 100 up — the data are not finer than that. */
function kcal(x) {
  if (!x || x < 0.5) return num(0);
  return num(x >= 100 ? Math.round(x / 10) * 10 : Math.round(x));
}

/*
  What the numbers refer to: 100 g (the usual way to compare foods, and
  the default), one serving or piece of the recipe's yield, or the whole
  recipe. The choice is remembered on this device and applies to the
  line in every note too. 100 g means 100 g of the raw ingredients —
  the weight after cooking is not known.
*/
const BASIS_KEY = 'yanta.recipes.nutritionBasis';
const BASES = ['g100', 'serving', 'total'];

function readBasis() {
  try {
    const b = localStorage.getItem(BASIS_KEY);
    return BASES.includes(b) ? b : 'g100';
  } catch {
    return 'g100';
  }
}

function writeBasis(basis) {
  try {
    localStorage.setItem(BASIS_KEY, basis);
  } catch {}
}

/**
 * { divisor, label } for a result. `count` is the number of servings
 * (or pieces) the sheet's stepper shows; the line uses the yield.
 */
function basisOf(basis, result, { count = 1, unit = 'portion' } = {}) {
  if (basis === 'serving') {
    return { divisor: Math.max(1, count), label: t(unit === 'piece' ? 'recipes.nutrition.per.piece' : 'recipes.nutrition.per.portion') };
  }
  if (basis === 'total') return { divisor: 1, label: t('recipes.nutrition.per.total') };
  const grams = result?.gramsCounted || 0;
  return { divisor: grams > 0 ? grams / 100 : 1, label: t('recipes.nutrition.per.g100') };
}

function yieldOf(spec) {
  return spec.yield ? { count: spec.yield.count, unit: spec.yield.unit } : { count: 1, unit: 'portion' };
}

// ---------------- results -----------------------------------------

const results = new Map();
const inflight = new Map();

function cacheKey(spec) {
  return `${ingredientMemoryVersion()}\n${spec.key}`;
}

function compute(spec) {
  const key = cacheKey(spec);
  if (results.has(key)) return Promise.resolve(results.get(key));
  if (!inflight.has(key)) {
    inflight.set(key, (async () => {
      const memory = await readIngredientMemory();
      const result = await analyseRecipe(spec.lines, memory);
      results.set(key, result);
      if (results.size > 24) results.delete(results.keys().next().value);
      return result;
    })().finally(() => inflight.delete(key)));
  }
  return inflight.get(key);
}

// ---------------- the line ----------------------------------------

const attached = new Set();

onIngredientMemoryChange(() => {
  for (const el of attached) {
    if (!el.isConnected) attached.delete(el);
    else refreshLine(el, 0);
  }
  sheet?.refresh();
});

/** Show (or update) the line for `spec` in `el`. */
export function attachSummary(el, spec) {
  el.__spec = spec;
  attached.add(el);
  if (!el.__bound) {
    el.__bound = true;
    el.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (el.__spec) openNutritionSheet(el.__spec);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      if (el.__spec) openNutritionSheet(el.__spec);
    });
    el.setAttribute('aria-label', t('recipes.nutrition.open'));
  }
  // Typing in the list: keep the old numbers (dimmed) until it settles.
  refreshLine(el, el.__shown ? 450 : 0);
}

function refreshLine(el, delay) {
  const spec = el.__spec;
  const cached = results.get(cacheKey(spec));
  if (cached) {
    renderLine(el, spec, cached);
    return;
  }
  if (el.__shown) el.classList.add('is-stale');
  else renderLine(el, spec, null);
  clearTimeout(el.__timer);
  el.__timer = setTimeout(() => {
    const wanted = el.__spec;
    compute(wanted)
      .then((r) => {
        if (el.__spec === wanted) renderLine(el, wanted, r);
      })
      .catch((err) => {
        console.warn('[YANTA Recipes] nutrients failed', err);
        if (el.__spec === wanted) renderLine(el, wanted, null, true);
      });
  }, delay);
}

function renderLine(el, spec, result, failed = false) {
  el.classList.remove('is-stale');
  const icon = `<span class="ynl-icon" aria-hidden="true">${lucide('apple', 14)}</span>`;
  if (!result) {
    el.__shown = false;
    el.innerHTML = `${icon}<span class="ynl-text ynl-dim">${escapeHtml(t(failed ? 'recipes.nutrition.line.failed' : 'recipes.nutrition.line.loading'))}</span>`;
    return;
  }
  el.__shown = true;
  // Per serving needs a yield; without one the line shows 100 g.
  let basis = readBasis();
  if (basis === 'serving' && !spec.yield) basis = 'g100';
  const { divisor, label } = basisOf(basis, result, yieldOf(spec));
  const per = (k) => (result.totals[k] || 0) / divisor;
  const summary = t('recipes.nutrition.line.summary', {
    kcal: kcal(per('ENERCC')),
    protein: amount(per('PROT625')),
    fat: amount(per('FAT')),
    carbs: amount(per('CHO')),
  });
  const extra = [];
  if (result.open) extra.push(`<span class="ynl-open">${escapeHtml(t('recipes.nutrition.line.open', { count: result.open }))}</span>`);
  else if (result.coverage < MICROS_MIN_COVERAGE) extra.push(`<span class="ynl-dim">${escapeHtml(t('recipes.nutrition.line.partial'))}</span>`);
  el.innerHTML = `${icon}<span class="ynl-text">${escapeHtml(summary)}</span><span class="ynl-per">${escapeHtml(label)}</span>${extra.join('')}`;
}

// ---------------- preview pane ------------------------------------

/** The read-only preview gets the same line (re-added after each render). */
export function decoratePreview(previewEl, markdown, noteId) {
  if (!previewEl) return;
  previewEl.querySelectorAll(':scope > .ynl-host').forEach((n) => n.remove());
  const sections = findRecipeSections(markdown);
  if (!sections) return;
  const at = previewEl.querySelector(`:scope > .pv-line[data-line="${sections.anchor.line}"]`);
  if (!at) return;
  const host = document.createElement('div');
  host.className = 'ynl-host ynl-preview';
  const line = document.createElement('div');
  line.className = 'ynl';
  line.setAttribute('role', 'button');
  line.tabIndex = 0;
  host.append(line);
  if (sections.anchor.place === 'after') at.after(host);
  else at.before(host);
  const lines = sections.ingredients.map((i) => i.text);
  const y = sections.yield;
  attachSummary(line, { noteId, lines, yield: y, key: `${y ? `${y.count}${y.unit}` : '-'}\n${lines.join('\n')}` });
}

// ---------------- the sheet ---------------------------------------

let sheet = null;

export function openNutritionSheet(spec) {
  injectCss();
  sheet?.surface.close();

  const surface = openSurface({
    kind: 'dialog',
    title: t('recipes.nutrition.title'),
    className: 'ynut',
    width: 520,
    historyId: 'recipe-nutrition',
    onClose: () => {
      if (sheet?.surface === surface) sheet = null;
    },
  });

  const y = yieldOf(spec);
  const st = { spec, result: null, basis: readBasis(), count: y.count, unit: y.unit, view: 'main', pick: null, microsOpen: false };
  sheet = {
    surface,
    refresh: () => load(),
  };

  const load = () => {
    if (!st.result) surface.body.innerHTML = `<p class="ys-dim">${escapeHtml(t('recipes.nutrition.line.loading'))}</p>`;
    compute(st.spec)
      .then((r) => {
        st.result = r;
        if (st.view === 'main') renderMain();
      })
      .catch(() => {
        surface.body.innerHTML = `<p class="ys-dim">${escapeHtml(t('recipes.nutrition.error'))}</p>`;
      });
  };

  surface.body.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'less' || act === 'more') {
      st.count = Math.max(1, Math.min(200, st.count + (act === 'more' ? 1 : -1)));
      renderMain();
    } else if (act === 'basis') {
      st.basis = btn.dataset.basis;
      writeBasis(st.basis);
      renderMain();
      // The line in the note follows the choice.
      for (const el of attached) {
        if (!el.isConnected) attached.delete(el);
        else refreshLine(el, 0);
      }
    } else if (act === 'change') {
      const row = st.result?.rows[Number(btn.dataset.row)];
      if (row) openPicker(row);
    } else if (act === 'back') {
      st.view = 'main';
      renderMain();
    } else if (act === 'pick') {
      choose(st.pick, btn.dataset.code);
    } else if (act === 'exclude') {
      choose(st.pick, '-');
    } else if (act === 'auto') {
      choose(st.pick, null);
    } else if (act === 'table') {
      insertTable();
    }
  });
  surface.body.addEventListener('toggle', (e) => {
    if (e.target.matches?.('.ynut-micros')) st.microsOpen = e.target.open;
  }, true);

  function renderMain() {
    const r = st.result;
    if (!r) return;
    const { divisor, label: perText } = basisOf(st.basis, r, st);
    const per = (k) => (r.totals[k] || 0) / divisor;

    const macroRows = MACROS.map(([k, u, sub]) => {
      const v = per(k);
      const ri = RI[k] ? `<span class="ynut-ri">${num(Math.round((v / RI[k]) * 100))} %</span>` : '<span class="ynut-ri"></span>';
      return `<div class="ynut-row${sub ? ' is-sub' : ''}"><span>${escapeHtml(t(`recipes.nutrition.n.${k}`))}</span><span class="ynut-val">${amount(v)} ${u}</span>${ri}</div>`;
    }).join('');
    const alc = per('ALC') >= 0.5
      ? `<div class="ynut-row"><span>${escapeHtml(t('recipes.nutrition.n.ALC'))}</span><span class="ynut-val">${amount(per('ALC'))} g</span><span class="ynut-ri"></span></div>`
      : '';

    const coveragePct = Math.round(r.coverage * 100);
    const microHtml = r.coverage >= MICROS_MIN_COVERAGE
      ? `<details class="ynut-micros"${st.microsOpen ? ' open' : ''}>
          <summary>${lucide('chevron-right', 14)}<span>${escapeHtml(t('recipes.nutrition.micros.title'))}</span></summary>
          <p class="ys-dim ynut-small">${escapeHtml(t('recipes.nutrition.micros.hint'))}</p>
          ${microGroup(t('recipes.nutrition.micros.vitamins'), VITAMINS, per)}
          ${microGroup(t('recipes.nutrition.micros.minerals'), MINERALS, per)}
        </details>`
      : `<p class="ys-dim ynut-small">${escapeHtml(t('recipes.nutrition.micros.hidden'))}</p>`;

    // Lines that need an answer first, then the recipe's order.
    const needs = (row) => row.status === 'ask' || row.status === 'unmatched';
    const order = r.rows.map((row, i) => i).sort((a, b) => needs(r.rows[b]) - needs(r.rows[a]) || a - b);
    const rows = order.map((i) => rowHtml(r.rows[i], i)).join('');

    const segment = (basis, text) => `<button type="button" role="radio" data-act="basis" data-basis="${basis}" aria-checked="${st.basis === basis}">${escapeHtml(text)}</button>`;
    const stepper = st.basis === 'serving'
      ? `<div class="ynut-stepper" role="group" aria-label="${escapeAttr(t('recipes.nutrition.servings'))}">
          <button type="button" class="icon-btn" data-act="less" aria-label="${escapeAttr(t('recipes.nutrition.fewer'))}" ${st.count <= 1 ? 'disabled' : ''}>${lucide('minus', 16)}</button>
          <span>${escapeHtml(st.unit === 'piece' ? t('recipes.nutrition.pieces', { count: st.count }) : t('recipes.nutrition.portions', { count: st.count }))}</span>
          <button type="button" class="icon-btn" data-act="more" aria-label="${escapeAttr(t('recipes.nutrition.more'))}">${lucide('plus', 16)}</button>
        </div>`
      : '';
    const weightHint = st.basis === 'g100' && r.gramsCounted > 0
      ? `<div class="ys-dim ynut-small">${escapeHtml(t('recipes.nutrition.g100Hint', { grams: num(Math.round(r.gramsCounted)) }))}</div>`
      : '';

    surface.body.innerHTML = `
      <div class="ynut-seg" role="radiogroup" aria-label="${escapeAttr(t('recipes.nutrition.basis.label'))}">
        ${segment('g100', t('recipes.nutrition.basis.g100'))}
        ${segment('serving', t(st.unit === 'piece' ? 'recipes.nutrition.basis.piece' : 'recipes.nutrition.basis.serving'))}
        ${segment('total', t('recipes.nutrition.basis.total'))}
      </div>
      <div class="ynut-head">
        <div class="ynut-energy">
          <div class="ynut-kcal">≈ ${kcal(per('ENERCC'))} <small>kcal</small></div>
          <div class="ys-dim ynut-small">${num(Math.round(per('ENERCJ') / 10) * 10)} kJ · ${escapeHtml(perText)}</div>
          ${weightHint}
        </div>
        ${stepper}
      </div>
      <div class="ynut-table">${macroRows}${alc}</div>
      <p class="ynut-coverage ${r.coverage >= MICROS_MIN_COVERAGE ? '' : 'is-low'}">${lucide(r.open ? 'circle-help' : 'info', 14)}<span>${escapeHtml(t('recipes.nutrition.coverage', { counted: r.counted, total: r.considered, pct: coveragePct }))}${r.open ? ` ${escapeHtml(t('recipes.nutrition.openHint', { count: r.open }))}` : ''}</span></p>
      ${microHtml}
      <h3 class="ynut-h">${escapeHtml(t('recipes.nutrition.ingredients'))}</h3>
      <ul class="ynut-list">${rows}</ul>
      <button type="button" class="btn ynut-table-btn" data-act="table">${lucide('table', 14)}<span>${escapeHtml(t('recipes.nutrition.insertTable'))}</span></button>
      <p class="ys-dim ynut-small ynut-source">${escapeHtml(t('recipes.nutrition.disclaimer'))}<br>${sourceHtml(r)}</p>`;
  }

  function microGroup(title, list, per) {
    const items = list.map(([k, u, scale = 1]) => {
      const v = per(k);
      const pct = RI[k] ? Math.round(((v) / RI[k]) * 100) : 0;
      const shown = scale !== 1 ? v / scale : v;
      return `<div class="ynut-micro">
        <span>${escapeHtml(t(`recipes.nutrition.n.${k}`))}</span>
        <span class="ynut-val">${micro(shown)} ${u}</span>
        <span class="ynut-ri">${num(pct)} %</span>
        <span class="ynut-bar" aria-hidden="true"><i style="width:${Math.min(100, pct)}%"></i></span>
      </div>`;
    }).join('');
    return `<div class="ynut-mgroup"><div class="ynut-mtitle">${escapeHtml(title)}</div>${items}</div>`;
  }

  function rowHtml(row, i) {
    const counted = row.status === 'counted';
    const needs = row.status === 'ask' || row.status === 'unmatched';
    const changeable = row.name && !['to-taste', 'no-amount'].includes(row.status) && row.status !== 'optional';
    let detail;
    if (counted) {
      const bits = [escapeHtml(row.food)];
      if (row.grams != null) bits.push(`${amount(row.grams)} g`);
      if (row.kcal != null) bits.push(`${num(row.kcal)} kcal`);
      detail = `${lucide('check', 12)} ${bits.join(' · ')}${row.source === 'usda' ? ' <span class="ynut-badge">USDA</span>' : ''}${row.confidence === 'user' ? ` <span class="ynut-badge">${escapeHtml(t('recipes.nutrition.yours'))}</span>` : ''}`;
    } else {
      const grams = row.grams != null && row.status !== 'to-taste' ? ` · ${amount(row.grams)} g` : '';
      detail = `${escapeHtml(t(`recipes.nutrition.status.${row.status}`))}${grams}`;
    }
    const button = changeable
      ? `<button type="button" class="btn ynut-change${needs ? ' primary' : ''}" data-act="change" data-row="${i}">${escapeHtml(t(needs ? 'recipes.nutrition.check' : 'recipes.nutrition.change'))}</button>`
      : '';
    return `<li class="ynut-item is-${escapeAttr(row.status)}">
      <div class="ynut-item-text"><div class="ynut-line">${escapeHtml(row.line)}</div><div class="ynut-detail">${detail}</div></div>${button}</li>`;
  }

  function sourceHtml(r) {
    const parts = [escapeHtml(t('recipes.nutrition.source.bls'))];
    if (r.sources.includes('usda')) parts.push(escapeHtml(t('recipes.nutrition.source.usda')));
    return parts.join('<br>');
  }

  // ---- picker ----

  let searchTimer = null;
  let searchSeq = 0;

  function openPicker(row) {
    st.view = 'pick';
    st.pick = row;
    const suggestions = row.candidates.filter((c) => c.code !== row.code);
    surface.body.innerHTML = `
      <button type="button" class="ynut-back" data-act="back">${lucide('chevron-right', 14)}<span>${escapeHtml(t('recipes.nutrition.pick.back'))}</span></button>
      <p class="ynut-pick-line">${escapeHtml(row.line)}</p>
      ${row.code ? `<p class="ys-dim ynut-small">${escapeHtml(t('recipes.nutrition.pick.current', { food: row.food }))}</p>` : ''}
      <input type="search" class="ynut-search" placeholder="${escapeAttr(t('recipes.nutrition.pick.search'))}" value="${escapeAttr(row.name)}" autocomplete="off" enterkeyhint="search">
      <ul class="ynut-results" aria-live="polite">${suggestions.map(foodItemHtml).join('')}</ul>
      <div class="ynut-pick-actions">
        <button type="button" class="btn" data-act="exclude">${lucide('ban', 14)}<span>${escapeHtml(t('recipes.nutrition.pick.exclude'))}</span></button>
        ${row.confidence === 'user' ? `<button type="button" class="btn" data-act="auto">${lucide('undo-2', 14)}<span>${escapeHtml(t('recipes.nutrition.pick.auto'))}</span></button>` : ''}
      </div>
      <p class="ys-dim ynut-small">${escapeHtml(t('recipes.nutrition.pick.remembered'))}</p>`;
    const input = surface.body.querySelector('.ynut-search');
    const list = surface.body.querySelector('.ynut-results');
    const run = () => {
      const q = input.value.trim();
      const mine = ++searchSeq;
      if (!q) {
        list.innerHTML = suggestions.map(foodItemHtml).join('');
        return;
      }
      searchFoods(q).then((found) => {
        if (mine !== searchSeq || st.view !== 'pick') return;
        const seen = new Set(found.map((f) => f.code));
        const head = q === row.name ? suggestions.filter((c) => !seen.has(c.code)) : [];
        const all = [...head, ...found];
        list.innerHTML = all.length ? all.map(foodItemHtml).join('') : `<li class="ys-dim ynut-small">${escapeHtml(t('recipes.nutrition.pick.none'))}</li>`;
      }).catch(() => {});
    };
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(run, 160);
    });
    run();
    // On a phone the keyboard would cover the suggestions: no autofocus there.
    if (!window.matchMedia('(pointer: coarse)').matches) {
      input.focus();
      input.select();
    }
  }

  function foodItemHtml(f) {
    const kcalText = f.kcal != null ? `<span class="ys-dim">${num(f.kcal)} kcal/100 g</span>` : '';
    const current = st.pick?.code === f.code;
    return `<li><button type="button" class="ynut-food${current ? ' is-current' : ''}" data-act="pick" data-code="${escapeAttr(f.code)}"${current ? ' aria-current="true"' : ''}>
      <span class="ynut-food-name">${current ? `${lucide('check', 13)} ` : ''}${escapeHtml(f.name)}${f.source === 'usda' ? ' <span class="ynut-badge">USDA</span>' : ''}</span>${kcalText}</button></li>`;
  }

  async function choose(row, code) {
    if (!row) return;
    try {
      await rememberIngredient(row.name, code);
      st.view = 'main';
      st.result = null;
      load();
    } catch (err) {
      console.warn('[YANTA Recipes] could not remember the pick', err);
      toast(t('recipes.nutrition.pick.failed'), 'error');
    }
  }

  // ---- table ----

  function insertTable() {
    const r = st.result;
    if (!r || !st.spec.noteId) return;
    const { divisor, label: col } = basisOf(st.basis, r, st);
    const per = (k) => (r.totals[k] || 0) / divisor;
    const lines = [
      '',
      `### ${t('recipes.nutrition.tableTitle')}`,
      '',
      `| ${t('recipes.nutrition.tableNutrient')} | ≈ ${col} |`,
      '| --- | ---: |',
      `| ${t('recipes.nutrition.n.ENERCC')} | ${kcal(per('ENERCC'))} kcal / ${num(Math.round(per('ENERCJ') / 10) * 10)} kJ |`,
      ...MACROS.map(([k, u]) => `| ${t(`recipes.nutrition.n.${k}`)} | ${amount(per(k))} ${u} |`),
      '',
      t('recipes.nutrition.tableSource'),
      '',
    ];
    const ytext = getNoteDoc(st.spec.noteId).doc.getText('markdown');
    const md = ytext.toString();
    const sections = findRecipeSections(md);
    if (!sections) return;
    const all = md.split('\n');
    let offset = 0;
    for (let i = 0; i <= sections.end; i++) offset += all[i].length + 1;
    offset = Math.min(offset, md.length);
    const atEnd = offset === md.length && !md.endsWith('\n');
    ytext.insert(offset, (atEnd ? '\n' : '') + lines.join('\n'));
    surface.close();
    toast(t('recipes.nutrition.tableInserted'));
  }

  load();
}

// ---------------- styles ------------------------------------------

function injectCss() {
  if (document.getElementById('yanta-nutrition-css')) return;
  const style = document.createElement('style');
  style.id = 'yanta-nutrition-css';
  style.textContent = `
.ynut .ys-body > * { margin: 0; }
.ynut .ys-body > * + * { margin-top: var(--space-3); }
.ynut-small { font-size: var(--text-sm); }
.ynut-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap; }
.ynut-kcal { font-size: 1.9rem; font-weight: 700; letter-spacing: -0.02em; line-height: 1.1; font-variant-numeric: tabular-nums; }
.ynut-kcal small { font-size: var(--text-md); font-weight: 600; color: var(--text-dim); }
.ynut-seg { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); padding: 3px; gap: 3px; border-radius: var(--radius-control); background: var(--bg-elev-2); }
.ynut-seg button {
  min-width: 0; padding: 7px 6px; border: 0; border-radius: calc(var(--radius-control) - 2px);
  background: transparent; color: var(--text-dim); font: inherit; font-size: var(--text-sm); font-weight: 600;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer;
}
.ynut-seg button[aria-checked="true"] { background: var(--bg-elev); color: var(--text); box-shadow: var(--shadow-surface, 0 1px 2px rgba(0,0,0,.2)); }
.ynut-stepper { display: inline-flex; align-items: center; gap: 4px; padding: 2px; border-radius: 999px; background: var(--bg-elev-2); }
.ynut-stepper span { min-width: 7.5em; text-align: center; font-size: var(--text-sm); font-weight: 600; font-variant-numeric: tabular-nums; }
.ynut-stepper .icon-btn { width: 32px; height: 32px; border-radius: 999px; font-size: 1em; }
.ynut-stepper .icon-btn:disabled { opacity: .4; cursor: default; }
.ynut-table { border-top: 1px solid var(--border); }
.ynut-row { display: grid; grid-template-columns: 1fr auto 3.2em; gap: var(--space-2); padding: 7px 0; border-bottom: 1px solid var(--border); font-size: var(--text-md); }
.ynut-row.is-sub { padding-left: var(--space-3); color: var(--text-dim); font-size: var(--text-sm); }
.ynut-val { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ynut-ri { text-align: right; color: var(--text-dim); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
.ynut-coverage { display: flex; gap: var(--space-2); align-items: flex-start; font-size: var(--text-sm); color: var(--text-dim); }
.ynut-coverage svg { flex: none; margin-top: 2px; }
.ynut-coverage.is-low { color: var(--yellow, var(--text)); }
.ynut-micros summary { display: flex; align-items: center; gap: 6px; cursor: pointer; font-weight: 600; list-style: none; padding: 4px 0; }
.ynut-micros summary::-webkit-details-marker { display: none; }
.ynut-micros summary svg { transition: transform .15s ease; }
.ynut-micros[open] summary svg { transform: rotate(90deg); }
.ynut-micros > * + * { margin-top: var(--space-2); }
.ynut-mtitle { font-size: var(--text-sm); font-weight: 600; color: var(--text-dim); margin: var(--space-2) 0 2px; }
.ynut-micro { display: grid; grid-template-columns: 1fr auto 3.2em; grid-template-rows: auto 3px; column-gap: var(--space-2); row-gap: 3px; padding: 5px 0; font-size: var(--text-sm); }
.ynut-bar { grid-column: 1 / -1; height: 3px; border-radius: 3px; background: var(--bg-elev-2); overflow: hidden; }
.ynut-bar i { display: block; height: 100%; background: var(--accent); border-radius: 3px; }
.ynut-h { font-size: var(--text-md); font-weight: 650; }
.ynut-list { list-style: none; margin: 0; padding: 0; }
.ynut-item { display: flex; align-items: center; gap: var(--space-2); padding: 8px 0; border-bottom: 1px solid var(--border); }
.ynut-item-text { flex: 1; min-width: 0; }
.ynut-line { font-size: var(--text-md); overflow-wrap: anywhere; }
.ynut-detail { font-size: var(--text-sm); color: var(--text-dim); overflow-wrap: anywhere; }
.ynut-detail svg { vertical-align: -1px; color: var(--green, var(--accent)); }
.ynut-item:not(.is-counted):not(.is-ask):not(.is-unmatched) .ynut-line { color: var(--text-dim); }
.ynut-item.is-ask .ynut-detail, .ynut-item.is-unmatched .ynut-detail { color: var(--yellow, var(--text)); }
.ynut-change { flex: none; padding: 4px 10px; font-size: var(--text-sm); }
.ynut-change:not(.primary) { background: transparent; border-color: transparent; color: var(--text-dim); }
.ynut-change:not(.primary):hover { background: var(--bg-elev-2); color: var(--text); }
.ynut-badge { display: inline-block; padding: 0 5px; border-radius: 4px; background: var(--bg-elev-2); font-size: 0.72em; font-weight: 600; letter-spacing: 0.02em; color: var(--text-dim); vertical-align: 1px; }
.ynut-table-btn { display: inline-flex; align-items: center; gap: 6px; }
.ynut-source { line-height: 1.5; }
.ynut-back { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: var(--text-sm); cursor: pointer; }
.ynut-back svg { transform: rotate(180deg); }
.ynut-pick-line { font-weight: 600; overflow-wrap: anywhere; }
.ynut-search {
  width: 100%; min-width: 0; box-sizing: border-box; padding: 8px 11px; border: 1px solid var(--border);
  border-radius: var(--radius-control); background: var(--bg); color: var(--text); font: inherit;
}
.ynut-results { list-style: none; margin: 0; padding: 0; max-height: min(50vh, 420px); overflow-y: auto; }
.ynut-food { display: flex; width: 100%; align-items: baseline; justify-content: space-between; gap: var(--space-2); padding: 9px 4px; border: 0; border-bottom: 1px solid var(--border); background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.ynut-food:hover, .ynut-food:focus-visible { background: var(--bg-elev-2); }
.ynut-food-name { min-width: 0; overflow-wrap: anywhere; }
.ynut-food.is-current .ynut-food-name { font-weight: 600; }
.ynut-food.is-current svg { color: var(--accent); vertical-align: -2px; }
.ynut-food .ys-dim { flex: none; font-size: var(--text-sm); }
.ynut-pick-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.ynut-pick-actions .btn { display: inline-flex; align-items: center; gap: 6px; }
`;
  document.head.append(style);
}

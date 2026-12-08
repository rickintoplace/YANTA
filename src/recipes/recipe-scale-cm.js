// ============================================================
// YANTA — "für [−] 12 Lebkuchen [+]": recipe amounts for more or fewer
//
// Under the ingredient heading sits a stepper with the recipe's yield.
// Changing it shows every amount of the ingredient list (and the yield in
// the facts line) multiplied, in place — in the editor as replacements
// of the numbers, in the preview by rewriting the rendered text. The note
// itself keeps its amounts; "Übernehmen" writes the shown ones into it
// (one undoable edit) when the user wants to keep them.
//
// Without a yield the stepper is a factor (½×, 1×, 2× …).
//
// A line with the cursor on it shows the amounts as written: editing a
// number the user cannot see would be guesswork.
// ============================================================

import { RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { $, escapeAttr, escapeHtml, lucide, state as appState, toast } from '../core.js';
import { getLocale, t } from '../i18n/index.js';
import { getNoteDoc } from '../yjs.js';
import { findRecipeSections } from './nutrition/recipe-sections.js';
import { decimalOf, formatAmount, ingredientWords, scaleLineSpans, yieldLabelFor } from './recipe-scale.js';
import { onRecipeScaleChange, recipeScale, setRecipeScale } from './recipe-scale-state.js';

const LABEL_RE = /zutaten|ingredient|ingrédient|ingredienti|材料/i;
const FACTOR_STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

const scaleRefresh = StateEffect.define();

// The editor showing a note right now: "Übernehmen" goes through it, so
// the change lands in its undo history.
let activeView = null;
let activeNoteId = null;

function decimalForLocale() {
  return /^(de|fr|es|it|pt|nl)/.test(getLocale()) ? ',' : '.';
}

function formatCount(n) {
  return new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 }).format(Math.round(n * 100) / 100);
}

function parseCount(text) {
  const n = Number(String(text || '').trim().replace(',', '.').replace(/[^\d.]/g, ''));
  return n > 0 ? n : null;
}

/** Everything about a note's recipe the scaling needs, or null. */
function recipeOf(markdown) {
  if (!LABEL_RE.test(markdown)) return null;
  const sections = findRecipeSections(markdown);
  if (!sections) return null;
  const raws = sections.ingredients.map((i) => i.raw);
  return {
    sections,
    decimal: decimalOf(raws, decimalForLocale()),
    words: ingredientWords(raws),
  };
}

/**
 * Every line with amounts to show differently: the list, then the
 * preparation text (stricter there, see scaleLineSpans `steps`).
 * [{ line, offset, spans }]
 */
function scaledLines(recipe, factor) {
  const { sections, decimal, words } = recipe;
  const out = [];
  for (const ing of sections.ingredients) {
    const spans = scaleLineSpans(ing.raw, factor, { decimal });
    if (spans.length) out.push({ line: ing.line, offset: ing.offset, spans });
  }
  for (const step of sections.steps || []) {
    const spans = scaleLineSpans(step.raw, factor, { decimal, steps: { words } });
    if (spans.length) out.push({ line: step.line, offset: step.offset, spans });
  }
  return out;
}

/** The yield's number as shown for `factor` ("18" for 12 × 1.5). */
function scaledYieldText(y, factor, decimal) {
  const n = y.count * factor;
  if (Number.isInteger(Math.round(n * 1000) / 1000)) return String(Math.round(n));
  return formatAmount(n, 'big', { decimal, fraction: false });
}

// ---------------- the stepper -----------------------------------------

function buildControlDom(el) {
  el.innerHTML = `
    <span class="yrs-icon" aria-hidden="true">${lucide('scale', 14)}</span>
    <button type="button" class="yrs-btn" data-act="less" aria-label="${escapeAttr(t('recipes.scale.less'))}">${lucide('minus', 14)}</button>
    <input class="yrs-count" inputmode="decimal" enterkeyhint="done">
    <span class="yrs-label"></span>
    <button type="button" class="yrs-btn" data-act="more" aria-label="${escapeAttr(t('recipes.scale.more'))}">${lucide('plus', 14)}</button>
    <span class="yrs-actions" hidden>
      <button type="button" class="yrs-link" data-act="reset" title="${escapeAttr(t('recipes.scale.resetHint'))}"></button>
      <button type="button" class="yrs-link" data-act="apply" title="${escapeAttr(t('recipes.scale.applyHint'))}">${escapeHtml(t('recipes.scale.apply'))}</button>
    </span>`;
  el.__built = true;
}

/*
  Updates the control in place: the buttons under the finger stay the
  same elements (a rebuilt button lost the tap, and its removal moved the
  focus into the editor).
*/
function renderControl(el) {
  if (!el.__built) buildControlDom(el);
  const { noteId, yield: y } = el.__spec;
  const factor = recipeScale(noteId);
  const scaled = Math.abs(factor - 1) > 1e-9;
  const count = y ? y.count * factor : factor;
  const label = y
    ? (yieldLabelFor(y.label, count) || t(y.unit === 'piece' ? 'recipes.scale.pieces' : 'recipes.scale.servings'))
    : '';
  const value = y ? formatCount(count) : `${formatCount(factor)}×`;

  const input = el.querySelector('.yrs-count');
  // While the user types in the field, the field is theirs.
  if (document.activeElement !== input) {
    input.value = value;
    input.size = Math.max(2, value.length);
  }
  input.setAttribute('aria-label', t(y ? 'recipes.scale.count' : 'recipes.scale.factor'));
  el.querySelector('.yrs-label').textContent = label;
  el.querySelector('[data-act="reset"]').textContent = y
    ? t('recipes.scale.reset', { count: formatCount(y.count) })
    : t('recipes.scale.resetFactor');
  el.querySelector('.yrs-actions').hidden = !scaled;
  el.classList.toggle('is-scaled', scaled);
}

function step(spec, dir) {
  const { noteId, yield: y } = spec;
  const factor = recipeScale(noteId);
  if (!y) {
    const i = FACTOR_STEPS.findIndex((s) => s >= factor - 1e-9);
    const at = i < 0 ? FACTOR_STEPS.length - 1 : i;
    const exact = Math.abs(FACTOR_STEPS[at] - factor) < 1e-9;
    const next = dir > 0
      ? FACTOR_STEPS[Math.min(FACTOR_STEPS.length - 1, exact ? at + 1 : at)]
      : FACTOR_STEPS[Math.max(0, at - 1)];
    setRecipeScale(noteId, next);
    return;
  }
  const count = y.count * factor;
  let next;
  if (dir > 0) next = count < 1 ? Math.min(1, count * 2) : Math.floor(count + 1e-9) + 1;
  else if (count > 1 + 1e-9) next = Math.ceil(count - 1e-9) - 1 || 1;
  else next = Math.max(0.25, count / 2);
  setRecipeScale(noteId, next / y.count);
}

/*
  On a phone the "Original · Übernehmen" links wrap to a second line, and
  the editor answers the taller widget by moving the text: the control
  slid away under the finger. Put it back where it was once the editor
  has measured.
*/
function keepInPlace(el, top) {
  const scroller = el.closest('.cm-scroller');
  if (!scroller) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!el.isConnected) return;
    const moved = el.getBoundingClientRect().top - top;
    if (Math.abs(moved) > 1) scroller.scrollTop += moved;
  }));
}

function bindControl(el) {
  if (el.__bound) return;
  el.__bound = true;

  const run = (act) => {
    // A number typed into the field counts first.
    const input = el.querySelector('.yrs-count');
    if (document.activeElement === input) input.blur();
    const spec = el.__spec;
    const top = el.getBoundingClientRect().top;
    if (act === 'less') step(spec, -1);
    else if (act === 'more') step(spec, 1);
    else if (act === 'reset') setRecipeScale(spec.noteId, 1);
    else if (act === 'apply') applyScaleToNote(spec.noteId);
    keepInPlace(el, top);
  };

  /*
    The control sits inside the editor's contenteditable. A tap there
    put the caret into the note — the keyboard opened and the editor
    scrolled to its caret at the top. Taps on the buttons are therefore
    handled here, with the browser's own handling (focus, caret, the
    synthetic click) switched off.
  */
  el.addEventListener('touchstart', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    e.preventDefault();
    el.__touchAct = btn.dataset.act;
  }, { passive: false });
  el.addEventListener('touchend', (e) => {
    const act = el.__touchAct;
    el.__touchAct = null;
    if (!act) return;
    e.preventDefault();
    const touch = e.changedTouches[0];
    const under = touch ? document.elementFromPoint(touch.clientX, touch.clientY) : null;
    if (under?.closest(`[data-act="${act}"]`)) run(act);
  }, { passive: false });
  el.addEventListener('touchcancel', () => {
    el.__touchAct = null;
  });

  el.addEventListener('mousedown', (e) => {
    // Mouse: keep the editor's selection where it is (the field takes focus).
    if (e.target.closest('button')) e.preventDefault();
  });
  el.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    run(act);
  });
  const commit = (input) => {
    const spec = el.__spec;
    const n = parseCount(input.value);
    if (n) setRecipeScale(spec.noteId, spec.yield ? n / spec.yield.count : n);
    input.blur();
    renderControl(el);
  };
  el.addEventListener('keydown', (e) => {
    if (!e.target.matches('.yrs-count')) return;
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(e.target);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.target.blur();
      renderControl(el);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      step(el.__spec, e.key === 'ArrowUp' ? 1 : -1);
    }
  });
  el.addEventListener('focusout', (e) => {
    if (e.target.matches('.yrs-count')) commit(e.target);
  });
  el.addEventListener('focusin', (e) => {
    if (e.target.matches('.yrs-count')) e.target.select();
  });
}

const controls = new Set();

onRecipeScaleChange((noteId) => {
  for (const el of controls) {
    if (!el.isConnected) controls.delete(el);
    else if (el.__spec.noteId === noteId) renderControl(el);
  }
});

function mountControl(el, spec) {
  el.__spec = spec;
  controls.add(el);
  bindControl(el);
  renderControl(el);
}

function controlHost(extraClass = '') {
  const host = document.createElement('div');
  host.className = `yrs-host ${extraClass}`.trim();
  const el = document.createElement('div');
  el.className = 'yrs';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', t('recipes.scale.label'));
  host.append(el);
  return { host, el };
}

// ---------------- writing the shown amounts into the note -----------------

/** The edits that make the note say what is shown: [{ from, to, insert }]. */
function scaleEdits(markdown, factor) {
  const recipe = recipeOf(markdown);
  if (!recipe) return [];
  const { sections, decimal } = recipe;
  const starts = [0];
  for (let i = 0; i < markdown.length; i++) if (markdown[i] === '\n') starts.push(i + 1);

  const edits = [];
  for (const { line, offset, spans } of scaledLines(recipe, factor)) {
    const at = starts[line] + offset;
    for (const s of spans) edits.push({ from: at + s.from, to: at + s.to, insert: s.text });
  }
  const src = sections.yield?.source;
  if (src) {
    edits.push({ from: starts[src.line] + src.from, to: starts[src.line] + src.to, insert: scaledYieldText(sections.yield, factor, decimal) });
  }
  return edits.sort((a, b) => a.from - b.from);
}

export function applyScaleToNote(noteId) {
  const factor = recipeScale(noteId);
  if (!noteId || factor === 1) return;
  const ytext = getNoteDoc(noteId).doc.getText('markdown');

  if (activeView && activeNoteId === noteId) {
    const edits = scaleEdits(activeView.state.doc.toString(), factor);
    if (edits.length) activeView.dispatch({ changes: edits, userEvent: 'input.recipe-scale' });
  } else {
    const edits = scaleEdits(ytext.toString(), factor);
    ytext.doc.transact(() => {
      for (const e of [...edits].reverse()) {
        ytext.delete(e.from, e.to - e.from);
        ytext.insert(e.from, e.insert);
      }
    });
  }
  setRecipeScale(noteId, 1);
  toast(t('recipes.scale.applied'));
}

// ---------------- editor ---------------------------------------------------

class ControlWidget extends WidgetType {
  constructor(spec) {
    super();
    this.spec = spec;
  }

  eq(other) {
    return other.spec.key === this.spec.key;
  }

  toDOM() {
    const { host, el } = controlHost('yanta-cm-block');
    mountControl(el, this.spec);
    return host;
  }

  updateDOM(dom) {
    const el = dom.querySelector('.yrs');
    if (!el) return false;
    mountControl(el, this.spec);
    return true;
  }

  ignoreEvent() {
    return true;
  }
}

class AmountWidget extends WidgetType {
  constructor(text, original) {
    super();
    this.text = text;
    this.original = original;
  }

  eq(other) {
    return other.text === this.text && other.original === this.original;
  }

  toDOM() {
    const span = document.createElement('span');
    span.className = 'yrs-amount';
    span.textContent = this.text;
    span.title = t('recipes.scale.original', { value: this.original });
    return span;
  }

  ignoreEvent() {
    return false;
  }
}

function controlSpec(sections, noteId) {
  const y = sections.yield;
  return {
    noteId,
    yield: y ? { count: y.count, unit: y.unit, label: y.label || '' } : null,
    key: `${noteId}\n${y ? `${y.count}|${y.unit}|${y.label}` : '-'}`,
  };
}

function buildControl(state, getNoteId) {
  const b = new RangeSetBuilder();
  const recipe = recipeOf(state.doc.toString());
  if (!recipe) return b.finish();
  const line = state.doc.line(recipe.sections.start + 1);
  b.add(line.to, line.to, Decoration.widget({ widget: new ControlWidget(controlSpec(recipe.sections, getNoteId())), side: 1, block: true }));
  return b.finish();
}

function buildAmounts(view, noteId) {
  const b = [];
  const factor = recipeScale(noteId);
  if (factor === 1) return Decoration.none;
  const { state } = view;
  const recipe = recipeOf(state.doc.toString());
  if (!recipe) return Decoration.none;

  // Only while typing here: an unfocused editor has its caret on line 1,
  // and the yield there must not stay unscaled for it.
  const busyLines = new Set();
  if (view.hasFocus) for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number;
    const z = state.doc.lineAt(r.to).number;
    for (let n = a; n <= z; n++) busyLines.add(n - 1);
  }

  const { sections, decimal } = recipe;
  for (const { line, offset, spans } of scaledLines(recipe, factor)) {
    if (busyLines.has(line)) continue;
    const at = state.doc.line(line + 1).from + offset;
    for (const s of spans) {
      b.push(Decoration.replace({ widget: new AmountWidget(s.text, s.original) }).range(at + s.from, at + s.to));
    }
  }
  const src = sections.yield?.source;
  if (src && !busyLines.has(src.line)) {
    const at = state.doc.line(src.line + 1).from;
    b.push(Decoration.replace({ widget: new AmountWidget(scaledYieldText(sections.yield, factor, decimal), sections.yield.token) }).range(at + src.from, at + src.to));
  }
  return Decoration.set(b, true);
}

/** Stepper (a block widget: StateField) and the scaled amounts (ViewPlugin). */
export function recipeScaleExtension(getNoteId) {
  const control = StateField.define({
    create: (state) => buildControl(state, getNoteId),
    update(deco, tr) {
      return tr.docChanged ? buildControl(tr.state, getNoteId) : deco.map(tr.changes);
    },
    provide: (field) => EditorView.decorations.from(field),
  });

  const amounts = ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      this.noteId = getNoteId();
      this.decorations = buildAmounts(view, this.noteId);
      activeView = view;
      activeNoteId = this.noteId;
      this.unsub = onRecipeScaleChange((id) => {
        if (id === this.noteId) queueMicrotask(() => view.dispatch({ effects: scaleRefresh.of(null) }));
      });
    }

    update(u) {
      const refresh = u.transactions.some((tr) => tr.effects.some((e) => e.is(scaleRefresh)));
      if (u.docChanged || u.selectionSet || u.focusChanged || refresh) {
        this.noteId = getNoteId();
        activeNoteId = this.noteId;
        this.decorations = buildAmounts(u.view, this.noteId);
      }
    }

    destroy() {
      this.unsub();
      if (activeView === this.view) {
        activeView = null;
        activeNoteId = null;
      }
    }
  }, { decorations: (v) => v.decorations });

  return [control, amounts];
}

// ---------------- preview --------------------------------------------------

/** Puts the numbers of the rendered list back the way the note has them. */
function restorePreview(preview) {
  for (const span of preview.querySelectorAll('.yrs-amount[data-orig]')) {
    span.replaceWith(document.createTextNode(span.dataset.orig));
  }
  preview.querySelectorAll('.pv-line').forEach((n) => n.normalize());
}

/** `token` as a whole number in `text` (not the "1" of "1050"), from `pos`. */
function findToken(text, token, pos) {
  for (let at = text.indexOf(token, pos); at >= 0; at = text.indexOf(token, at + 1)) {
    const before = text[at - 1] || '';
    const after = text[at + token.length] || '';
    // Words ("Ei" from a plural) only whole: not the "Ei" in "Eigelb".
    if (/^\p{L}/u.test(token) && /\p{L}/u.test(before)) continue;
    if (/\p{L}$/u.test(token) && /\p{L}/u.test(after)) continue;
    if (!/[\d.,/]/.test(before) && !/\d/.test(after) && !/^[.,/]\d/.test(text.slice(at + token.length, at + token.length + 2))) return at;
  }
  return -1;
}

/**
 * Replaces, in order, the numbers of one rendered line: `spans` come from
 * the source text, the rendered text has the same numbers in the same
 * order (Markdown marks gone).
 */
function rewriteRendered(lineEl, spans) {
  if (!spans.length) return;
  const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
  let k = 0;
  for (const node of nodes) {
    if (k >= spans.length) break;
    const text = node.nodeValue;
    const parts = [];
    let pos = 0;
    while (k < spans.length) {
      const at = findToken(text, spans[k].original, pos);
      if (at < 0) break;
      parts.push(text.slice(pos, at));
      const span = document.createElement('span');
      span.className = 'yrs-amount';
      span.dataset.orig = spans[k].original;
      span.title = t('recipes.scale.original', { value: spans[k].original });
      span.textContent = spans[k].text;
      parts.push(span);
      pos = at + spans[k].original.length;
      k++;
    }
    if (!parts.length) continue;
    parts.push(text.slice(pos));
    node.replaceWith(...parts.filter((p) => p !== ''));
  }
}

function scalePreviewAmounts(preview, noteId, recipe) {
  const { sections, decimal } = recipe;
  const factor = recipeScale(noteId);
  if (factor === 1) return;
  for (const { line, spans } of scaledLines(recipe, factor)) {
    const lineEl = preview.querySelector(`:scope > .pv-line[data-line="${line}"]`);
    if (lineEl) rewriteRendered(lineEl, spans);
  }
  const src = sections.yield?.source;
  const yieldEl = src ? preview.querySelector(`:scope > .pv-line[data-line="${src.line}"]`) : null;
  if (yieldEl) {
    rewriteRendered(yieldEl, [{ original: sections.yield.token, text: scaledYieldText(sections.yield, factor, decimal) }]);
  }
}

function decoratePreview() {
  const noteId = appState.currentNoteId;
  const preview = $('preview');
  if (!noteId || !preview) return;
  preview.querySelectorAll(':scope > .yrs-host').forEach((n) => n.remove());
  restorePreview(preview);

  const markdown = getNoteDoc(noteId).doc.getText('markdown').toString();
  const recipe = recipeOf(markdown);
  if (!recipe) return;
  const { sections } = recipe;

  const heading = preview.querySelector(`:scope > .pv-line[data-line="${sections.start}"]`);
  if (heading) {
    const { host, el } = controlHost('yrs-preview');
    heading.after(host);
    mountControl(el, controlSpec(sections, noteId));
  }

  scalePreviewAmounts(preview, noteId, recipe);
}

if (typeof window !== 'undefined') {
  window.addEventListener('yanta-preview-rendered', decoratePreview);
  onRecipeScaleChange((noteId) => {
    if (noteId !== appState.currentNoteId) return;
    // Only the amounts change: no full re-render of the preview needed.
    const preview = $('preview');
    if (!preview) return;
    restorePreview(preview);
    const recipe = recipeOf(getNoteDoc(noteId).doc.getText('markdown').toString());
    if (recipe) scalePreviewAmounts(preview, noteId, recipe);
  });
}

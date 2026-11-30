// ============================================================
// YANTA — the nutrient line inside a recipe note (editor)
//
// A block widget under the recipe's facts ("> 4 Portionen · …"), or above
// "## Zutaten" when there are none. Finding the section is a cheap line
// scan (recipe-sections.js) and runs with every change; everything else —
// the food table, the matching, the sheet — loads only when a recipe is
// actually on screen (nutrition-view.js, a lazy chunk, plus a worker).
//
// The widget keeps its DOM while the list is edited: eq() compares the
// ingredient text, updateDOM() hands the new spec to the view, which
// recalculates after a pause in typing instead of rebuilding the line.
// ============================================================

import { RangeSetBuilder, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { $, state as appState } from '../../core.js';
import { getNoteDoc } from '../../yjs.js';
import { findRecipeSections } from './recipe-sections.js';

const LABEL_RE = /zutaten|ingredient|ingrédient|ingredienti|材料/i;

let viewModule = null;
function withView(fn) {
  if (viewModule) {
    fn(viewModule);
    return;
  }
  import('./nutrition-view.js')
    .then((m) => {
      viewModule = m;
      fn(m);
    })
    .catch((err) => console.warn('[YANTA Recipes] nutrition view failed to load', err));
}

/** What the line is computed from; `key` changes when any of it does. */
export function specFromSections(sections, noteId) {
  const lines = sections.ingredients.map((i) => i.text);
  const y = sections.yield;
  return {
    noteId,
    lines,
    yield: y,
    key: `${y ? `${y.count}${y.unit}` : '-'}\n${lines.join('\n')}`,
  };
}

class NutritionWidget extends WidgetType {
  constructor(spec) {
    super();
    this.spec = spec;
  }

  eq(other) {
    return other.spec.key === this.spec.key && other.spec.noteId === this.spec.noteId;
  }

  toDOM() {
    const host = document.createElement('div');
    host.className = 'yanta-cm-block ynl-host';
    const line = document.createElement('div');
    line.className = 'ynl';
    line.setAttribute('role', 'button');
    line.tabIndex = 0;
    host.append(line);
    const spec = this.spec;
    withView((m) => m.attachSummary(line, spec));
    return host;
  }

  updateDOM(dom) {
    const line = dom.querySelector('.ynl');
    if (!line) return false;
    const spec = this.spec;
    withView((m) => m.attachSummary(line, spec));
    return true;
  }

  ignoreEvent() {
    // Taps open the sheet; the editor must not move the caret there.
    return true;
  }
}

function build(state, getNoteId) {
  const b = new RangeSetBuilder();
  const text = state.doc.toString();
  // Cheap gate before the line scan: no label, no recipe.
  if (!LABEL_RE.test(text)) return b.finish();
  const sections = findRecipeSections(text);
  if (!sections) return b.finish();

  const line = state.doc.line(sections.anchor.line + 1);
  const spec = specFromSections(sections, getNoteId());
  if (sections.anchor.place === 'after') {
    b.add(line.to, line.to, Decoration.widget({ widget: new NutritionWidget(spec), side: 1, block: true }));
  } else {
    b.add(line.from, line.from, Decoration.widget({ widget: new NutritionWidget(spec), side: -1, block: true }));
  }
  return b.finish();
}

/** Block widgets come from a StateField (a ViewPlugin may not add them). */
export function recipeNutritionField(getNoteId) {
  return StateField.define({
    create: (state) => build(state, getNoteId),
    update(deco, tr) {
      return tr.docChanged ? build(tr.state, getNoteId) : deco.map(tr.changes);
    },
    provide: (field) => EditorView.decorations.from(field),
  });
}

/*
  The preview pane is rebuilt from HTML after each pause in typing; the
  line goes back in each time (from cache, so it does not flicker).
*/
if (typeof window !== 'undefined') {
  window.addEventListener('yanta-preview-rendered', () => {
    const noteId = appState.currentNoteId;
    const preview = $('preview');
    if (!noteId || !preview) return;
    const markdown = getNoteDoc(noteId).doc.getText('markdown').toString();
    if (!LABEL_RE.test(markdown)) {
      preview.querySelectorAll(':scope > .ynl-host').forEach((n) => n.remove());
      return;
    }
    withView((m) => m.decoratePreview(preview, markdown, noteId));
  });
}

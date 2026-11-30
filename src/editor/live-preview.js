// ============================================================
// YANTA — writing without seeing Markdown
//
// The note stays Markdown underneath (files, sync, export, AI all read
// it), but nobody should have to know Markdown to write one. Away from
// the cursor, the editor shows what the text means: a heading is large
// without its "#", bold is bold without "**", a link is its text, a list
// item has a bullet, a task a checkbox. Only the construct the cursor
// is in shows its characters (the "**" of the bold word being typed,
// the "# " while the cursor stands in it), so Markdown renders as you
// type, as in Typora — and nothing is hidden from someone who wants it.
//
// Line-based like the rest of editor-cm.js (classifyLine from
// markdown.js). Tables, embedded notes and callouts are drawn too, so a
// phone needs no separate preview to read a note.
// ============================================================

import { RangeSetBuilder, StateField, StateEffect } from '@codemirror/state';
import { EditorView, ViewPlugin, Decoration, WidgetType } from '@codemirror/view';
import { lucide } from '../core.js';
import { classifyLine, renderPreview } from '../markdown.js';
import { isPhoneLayout } from '../ui/surface.js';
import { openTableEditor } from './table-editor.js';
import { tableRangeAt } from './table-cm.js';

// ---------------- widgets ----------------------------------------------

class BulletWidget extends WidgetType {
  eq() { return true; }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'yanta-live-bullet';
    el.textContent = '•';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  ignoreEvent() { return false; }
}

class RuleWidget extends WidgetType {
  eq() { return true; }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'yanta-live-rule';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  ignoreEvent() { return false; }
}

// Callouts ("> [!note] Title"), as the preview draws them (markdown.js).
const CALLOUT_TYPES = new Set(['note', 'warning', 'info', 'tip', 'important', 'caution', 'fold', 'quote']);
const CALLOUT_ICONS = {
  note: 'info', info: 'info', tip: 'check', warning: 'circle-alert',
  important: 'circle-alert', caution: 'x', fold: 'eye', quote: 'quote',
};

class CalloutMarkWidget extends WidgetType {
  constructor(type, withLabel) { super(); this.type = type; this.withLabel = withLabel; }
  eq(o) { return o.type === this.type && o.withLabel === this.withLabel; }
  toDOM() {
    const el = document.createElement('span');
    el.className = `yanta-live-callout-mark yanta-live-callout-${this.type}`;
    el.innerHTML = lucide(CALLOUT_ICONS[this.type] || 'info', 16);
    if (this.withLabel) {
      const label = document.createElement('span');
      label.className = 'yanta-live-callout-label';
      label.textContent = this.type.charAt(0).toUpperCase() + this.type.slice(1);
      el.append(label);
    }
    return el;
  }
  ignoreEvent() { return false; }
}

const bullet = Decoration.replace({ widget: new BulletWidget() });
const footnoteRef = Decoration.mark({ class: 'yanta-live-fnref' });
const footnoteDef = Decoration.mark({ class: 'yanta-live-fndef' });
const rule = Decoration.replace({ widget: new RuleWidget() });
const hide = Decoration.replace({});

// ---------------- which lines show their characters ----------------------

/** Lines the cursor or a selection touches (only while the editor has focus). */
function revealedLines(view) {
  const lines = new Set();
  if (!view.hasFocus) return lines;
  const doc = view.state.doc;
  for (const r of view.state.selection.ranges) {
    const a = doc.lineAt(r.from).number;
    const b = doc.lineAt(r.to).number;
    for (let n = a; n <= b; n++) lines.add(n);
  }
  return lines;
}

// ---------------- what to hide on one line --------------------------------

/*
  Ranges (relative to the line) to hide or replace, never overlapping.
  Inline code is found first: nothing inside it is Markdown.
*/
export function lineRanges(text, info) {
  const out = [];
  const taken = [];
  const free = (a, b) => !taken.some((r) => a < r.to && b > r.from);
  // `g`: the construct the next ranges belong to. With the cursor in it,
  // that construct shows its characters (and only that one).
  let g = null;
  const add = (from, to, deco = hide) => {
    if (to <= from || !free(from, to)) return false;
    out.push({ from, to, deco, group: g });
    taken.push({ from, to });
    return true;
  };
  const block = (from, to) => taken.push({ from, to });
  // A line's prefix ("# ", "- ", "> ") hides as soon as the cursor is past
  // it, so "- " turns into a bullet the moment the space is typed.
  const prefix = (to, from = 0) => ({ from, to, strict: true });
  const span = (from, to) => ({ from, to, strict: false });
  let m;

  // ---- what the line is
  if (/^h[1-6]$/.test(info.type) && (m = /^(#{1,6}\s+)/.exec(text))) {
    g = prefix(m[1].length);
    add(0, m[1].length);
  } else if (info.type === 'quote' && (m = /^(\s*>\s*)\[!(\w+)\][+-]?(\s*)/.exec(text)) && CALLOUT_TYPES.has(m[2].toLowerCase())) {
    // "> [!note] Title": the marker becomes the callout's icon.
    const type = m[2].toLowerCase();
    const withLabel = !text.slice(m[0].length).trim();
    g = prefix(m[0].length);
    add(0, m[0].length, Decoration.replace({ widget: new CalloutMarkWidget(type, withLabel) }));
  } else if (info.type === 'quote' && (m = /^(\s*>\s?)/.exec(text))) {
    g = prefix(m[1].length);
    add(0, m[1].length);
  } else if (info.type === 'hr') return [{ from: 0, to: text.length, deco: rule, group: span(0, text.length) }];
  else if (info.type === 'task' && (m = /^(\s*)([-*+]\s+\[)([ xX])(\]\s?)/.exec(text))) {
    // The checkbox itself is drawn by the task plugin over [ ]'s middle character.
    const open = m[1].length;
    const box = open + m[2].length;
    g = prefix(box + 1 + m[4].length, open);
    add(open, box);
    block(box, box + 1);
    add(box + 1, box + 1 + m[4].length);
  } else if (info.type === 'ul' && (m = /^(\s*)([-*+])(\s+)/.exec(text))) {
    g = prefix(m[1].length + 1 + m[3].length, m[1].length);
    add(m[1].length, m[1].length + 1, bullet);
  } else if (info.type === 'image') {
    // The picture is drawn below the line; the line itself is just its address.
    return [{ from: 0, to: text.length, deco: hide, group: span(0, text.length) }];
  }

  // ---- inline
  const codeRe = /(`+)([^`\n]+?)\1/g;
  while ((m = codeRe.exec(text))) {
    const a = m.index;
    const b = a + m[0].length;
    if (!free(a, b)) continue;
    g = span(a, b);
    add(a, a + m[1].length);
    add(b - m[1].length, b);
    block(a + m[1].length, b - m[1].length);
  }

  // [[target]] and [[target|shown text]]
  const wikiRe = /\[\[([^\]|\n]+)(\|[^\]\n]+)?\]\]/g;
  while ((m = wikiRe.exec(text))) {
    const a = m.index;
    const b = a + m[0].length;
    if (!free(a, b)) continue;
    g = span(a, b);
    if (m[2]) add(a, a + 2 + m[1].length + 1);
    else add(a, a + 2);
    add(b - 2, b);
    block(a, b);
  }

  // [text](url) — the text stays, styled as a link; images are lines of their own.
  const linkRe = /(?<!!)\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  while ((m = linkRe.exec(text))) {
    const a = m.index;
    const b = a + m[0].length;
    if (!free(a, b)) continue;
    g = span(a, b);
    add(a, a + 1);
    add(a + 1 + m[1].length, b);
    block(a, b);
  }

  // Footnotes: "[^1]" reads as a small "1"; a definition line starts with it.
  const fnRe = /\[\^([^\]\s]+)\](:\s?)?/g;
  while ((m = fnRe.exec(text))) {
    const a = m.index;
    const b = a + m[0].length;
    const isDef = a === 0 && !!m[2];
    if (!free(a, b)) continue;
    if (!isDef && m[2]) continue;
    g = span(a, b);
    add(a, a + 2);
    out.push({ from: a + 2, to: a + 2 + m[1].length, deco: isDef ? footnoteDef : footnoteRef, group: g });
    taken.push({ from: a + 2, to: a + 2 + m[1].length });
    add(a + 2 + m[1].length, b);
  }

  // Math: the dollar signs go, the formula keeps its styling (editor-cm.js).
  const mathRes = [
    [/(\$\$)(?=\S)([^$\n]+?)(?<=\S)\$\$/g, 2],
    [/(?<![\\$\w])(\$)(?=[^\s$])([^$\n]+?)(?<=[^\s$\\])\$(?![\w$])/g, 1],
  ];
  for (const [re, n] of mathRes) {
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      const a = m.index;
      const b = a + m[0].length;
      if (!free(a, b)) continue;
      g = span(a, b);
      add(a, a + n);
      add(b - n, b);
      block(a + n, b - n);
    }
  }

  // Emphasis: markers on both sides, never across words in identifiers.
  const pairs = [
    [/(\*\*\*|___)(?=\S)(.+?)(?<=\S)\1/g, 3],
    [/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, 2],
    [/(~~)(?=\S)(.+?)(?<=\S)\1/g, 2],
    [/(==)(?=\S)(.+?)(?<=\S)\1/g, 2],
    [/(?<![*\w])(\*)(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![*\w])/g, 1],
    [/(?<![_\w])(_)(?=[^\s_])([^_\n]+?)(?<=[^\s_])_(?![_\w])/g, 1],
  ];
  for (const [re, n] of pairs) {
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      const a = m.index;
      const b = a + m[0].length;
      if (!free(a, a + n) || !free(b - n, b)) continue;
      g = span(a, b);
      add(a, a + n);
      add(b - n, b);
    }
  }

  return out.sort((x, y) => x.from - y.from);
}

// ---------------- the plugin ---------------------------------------------

/** Whether a selection range (line-relative) touches construct `g`. */
export function cursorIn(ranges, g) {
  if (!g) return true;
  const end = g.strict ? g.to - 1 : g.to;
  return ranges.some((r) => r.from <= end && r.to >= g.from);
}

function fenceStateBefore(doc, pos) {
  let inFence = false;
  for (let p = 0; p < pos;) {
    const line = doc.lineAt(p);
    if (/^```/.test(line.text)) inFence = !inFence;
    if (line.to >= doc.length) break;
    p = line.to + 1;
  }
  return inFence;
}

const inlinePlugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }

  update(u) {
    if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged) {
      this.decorations = this.build(u.view);
    }
  }

  build(view) {
    const b = new RangeSetBuilder();
    const doc = view.state.doc;
    const shown = revealedLines(view);
    const sel = view.hasFocus ? view.state.selection.ranges : [];
    // Block widgets (tables, embeds) split the visible part into ranges that
    // meet inside a line; a line done twice would add decorations out of order.
    let done = 0;

    for (const range of view.visibleRanges) {
      const first = doc.lineAt(range.from);
      const ctx = { inFence: fenceStateBefore(doc, first.from) };
      for (let p = first.from; p <= range.to;) {
        const line = doc.lineAt(p);
        const info = classifyLine(line.text, ctx);
        if (info.type === 'fence') ctx.inFence = !!info.opens;
        const again = line.number <= done;
        done = Math.max(done, line.number);
        const skip = again || info.type === 'code' || info.type === 'fence' || info.type === 'table';
        if (!skip) {
          // On the line being written only the construct under the cursor
          // shows its characters, as in Typora; the rest stays rendered.
          const here = shown.has(line.number)
            ? sel.filter((r) => r.to >= line.from && r.from <= line.to).map((r) => ({ from: r.from - line.from, to: r.to - line.from }))
            : null;
          for (const r of lineRanges(line.text, info)) {
            if (here && cursorIn(here, r.group)) continue;
            b.add(line.from + r.from, line.from + r.to, r.deco);
          }
        }
        if (line.to >= doc.length) break;
        p = line.to + 1;
      }
    }
    return b.finish();
  }
}, { decorations: (v) => v.decorations });

// ---------------- callouts: the box around them ---------------------------

/*
  A callout is a run of quote lines whose first one says "[!type]". Each
  line gets the callout's classes (styled like the preview's .pv-adm), so
  the box shows whether or not the cursor is in it; only the marker on
  the first line turns into an icon (lineRanges above).
*/
function calloutTypeOf(text) {
  const m = /^\s*>\s*\[!(\w+)\]/.exec(text);
  const type = m && m[1].toLowerCase();
  return type && CALLOUT_TYPES.has(type) ? type : null;
}

const isQuote = (text) => /^\s*>/.test(text);

const calloutPlugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }

  update(u) {
    if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
  }

  build(view) {
    const b = new RangeSetBuilder();
    const doc = view.state.doc;
    let done = 0;

    for (const range of view.visibleRanges) {
      let n = doc.lineAt(range.from).number;
      const last = doc.lineAt(range.to).number;
      if (last <= done) continue;
      const firstNew = Math.max(n, done + 1);

      // A callout that began above the visible part.
      let start = n;
      while (start > 1 && isQuote(doc.line(start).text) && !calloutTypeOf(doc.line(start).text)) start--;
      let type = isQuote(doc.line(start).text) ? calloutTypeOf(doc.line(start).text) : null;
      if (start < n && !type) start = n;

      for (n = start; n <= last; n++) {
        const line = doc.line(n);
        if (!isQuote(line.text)) { type = null; continue; }
        const own = calloutTypeOf(line.text);
        if (own) type = own;
        if (!type) continue;
        const next = n < doc.lines ? doc.line(n + 1).text : '';
        const isLast = !isQuote(next) || !!calloutTypeOf(next);
        const cls = [
          'yanta-live-callout',
          `yanta-live-callout-${type}`,
          own ? 'is-title' : 'is-body',
          isLast ? 'is-last' : '',
        ].filter(Boolean).join(' ');
        if (n >= firstNew) b.add(line.from, line.from, Decoration.line({ class: cls }));
      }
      done = last;
    }
    return b.finish();
  }
}, { decorations: (v) => v.decorations });

// ---------------- blocks drawn whole: tables, embedded notes ---------------

/*
  A pipe table reads as a table and "![[Note#Section]]" as that section,
  the way the preview shows them; with the cursor inside, the Markdown is
  back. On a phone a tap on a table opens it as a grid (table-editor.js) —
  editing pipes on a touch keyboard is nobody's idea of fun.
*/
class TableBlockWidget extends WidgetType {
  constructor(text) { super(); this.text = text; }
  eq(o) { return o.text === this.text; }
  toDOM(view) {
    const wrap = document.createElement('div');
    wrap.className = 'yanta-live-block yanta-live-table preview';
    wrap.innerHTML = renderPreview(this.text);
    wrap.addEventListener('mousedown', (e) => {
      if (view.state.readOnly) {
        e.preventDefault();
        return;
      }
      if (!isPhoneLayout()) return; // desktop: CodeMirror puts the cursor in, the pipes come back
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(wrap);
      if (tableRangeAt(view.state, pos)) openTableEditor(view, pos);
    });
    return wrap;
  }
  ignoreEvent(e) { return e.type === 'mousedown' && (isPhoneLayout() || e.defaultPrevented); }
}

class EmbedBlockWidget extends WidgetType {
  constructor(text) { super(); this.text = text; }
  eq(o) { return o.text === this.text; }
  toDOM(view) {
    const wrap = document.createElement('div');
    wrap.className = 'yanta-live-block yanta-live-embed preview';
    wrap.innerHTML = renderPreview(this.text.trim());
    wrap.addEventListener('mousedown', (e) => {
      const a = e.target.closest?.('a.wiki-link');
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      followWiki(a.dataset.wiki);
    });
    // Readers cannot get the cursor in to edit the line, so no reason to try.
    wrap.addEventListener('click', (e) => {
      if (view.state.readOnly) e.preventDefault();
    });
    return wrap;
  }
  ignoreEvent(e) { return !!e.target.closest?.('a.wiki-link'); }
}

const EMBED_LINE = /^\s*!\[\[[^\]\n]+\]\]\s*$/;

function selectionTouches(state, from, to) {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

/** Tables and embed lines of the document, found once per change of the text. */
function scanBlocks(doc) {
  const blocks = [];
  const ctx = { inFence: false };

  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const info = classifyLine(line.text, ctx);
    if (info.type === 'fence') {
      ctx.inFence = !!info.opens;
      continue;
    }
    if (ctx.inFence) continue;

    if (info.type === 'table') {
      let last = n;
      while (last < doc.lines && classifyLine(doc.line(last + 1).text, ctx).type === 'table') last++;
      // Only a real table (header + separator) is drawn; a lone pipe line stays text.
      if (last > n && /^\|?\s*:?-{3,}/.test(doc.line(n + 1).text)) {
        blocks.push({ kind: 'table', from: line.from, to: doc.line(last).to });
      }
      n = last;
      continue;
    }

    if (info.type === 'p' && EMBED_LINE.test(line.text)) {
      blocks.push({ kind: 'embed', from: line.from, to: line.to });
    }
  }
  return blocks;
}

function revealedBlocks(blocks, state, focused) {
  if (!focused) return '';
  return blocks.map((bl, i) => (selectionTouches(state, bl.from, bl.to) ? i : '')).join(',');
}

function blockDecorations(blocks, state, focused) {
  const b = new RangeSetBuilder();
  for (const bl of blocks) {
    if (focused && selectionTouches(state, bl.from, bl.to)) continue;
    const text = state.doc.sliceString(bl.from, bl.to);
    const widget = bl.kind === 'table' ? new TableBlockWidget(text) : new EmbedBlockWidget(text);
    b.add(bl.from, bl.to, Decoration.replace({ block: true, widget }));
  }
  return b.finish();
}

function blocksField() {
  const build = (state, blocks) => {
    const focused = state.field(focusStateField);
    return { blocks, shown: revealedBlocks(blocks, state, focused), deco: blockDecorations(blocks, state, focused) };
  };

  return StateField.define({
    create: (state) => build(state, scanBlocks(state.doc)),
    update(value, tr) {
      const focusChanged = tr.effects.some((e) => e.is(focusEffect));
      if (tr.docChanged) return build(tr.state, scanBlocks(tr.state.doc));
      if (!tr.selection && !focusChanged) return value;
      // The cursor moved: redraw only when it entered or left a block.
      const shown = revealedBlocks(value.blocks, tr.state, tr.state.field(focusStateField));
      return shown === value.shown ? value : build(tr.state, value.blocks);
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });
}

// ---------------- links open on a tap -------------------------------------

/*
  With a mouse, a click puts the cursor into a link to edit it (Ctrl/Cmd
  + click follows a note link, editor-cm.js). On a touch screen, and in a
  note that cannot be edited, a tap on a link that is shown as a link
  follows it, the way Apple Notes, Notion and Obsidian do; the keyboard
  stays down. A link the cursor is in shows its Markdown, and a tap
  there edits it.
*/
let lastPointerType = 'mouse';

function followWiki(target) {
  if (!target) return;
  window.dispatchEvent(new CustomEvent('yanta-follow-wiki', { detail: { target } }));
}

function openHref(href) {
  if (!href) return;
  const a = document.createElement('a');
  a.href = href;
  if (!href.startsWith('#')) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
}

function linkAt(view, target) {
  const wiki = target.closest('.yanta-wiki, .yanta-wiki-missing');
  if (wiki) return { kind: 'wiki', value: wiki.getAttribute('data-wiki'), el: wiki };

  const label = target.closest('.yanta-md-link-text, .yanta-md-doi');
  if (!label) return null;

  const pos = view.posAtDOM(label);
  const line = view.state.doc.lineAt(pos);
  const at = pos - line.from;

  if (label.classList.contains('yanta-md-doi')) {
    const m = /doi:(10\.\d{4,9}\/[^\s<>"']+)/i.exec(line.text.slice(at));
    return m ? { kind: 'href', value: `https://doi.org/${m[1]}`, el: label } : null;
  }

  const re = /(?<!!)\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m;
  while ((m = re.exec(line.text))) {
    if (at >= m.index && at <= m.index + 1 + m[1].length) return { kind: 'href', value: m[2], el: label };
  }
  return null;
}

function tapToFollow(view, e) {
  const readOnly = view.state.readOnly;
  if (!readOnly && lastPointerType !== 'touch') return null;
  if (e.ctrlKey || e.metaKey || e.button > 0) return null;
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return null;
  const link = linkAt(view, target);
  if (!link) return null;
  // A link the cursor is in shows its Markdown: a tap there edits it.
  if (!readOnly && view.hasFocus) {
    const from = view.posAtDOM(link.el);
    const to = from + (link.el.textContent || '').length;
    if (view.state.selection.ranges.some((r) => r.from <= to + 2 && r.to >= from - 2)) return null;
  }
  return link;
}

const linkTaps = EditorView.domEventHandlers({
  pointerdown(e) {
    lastPointerType = e.pointerType || 'mouse';
    return false;
  },
  mousedown(e, view) {
    const link = tapToFollow(view, e);
    if (!link) return false;
    e.preventDefault();
    if (link.kind === 'wiki') followWiki(link.value);
    else openHref(link.value);
    return true;
  },
  click(e, view) {
    // The mousedown above already followed it.
    if (!tapToFollow(view, e)) return false;
    e.preventDefault();
    return true;
  },
});

// ---------------- the title, said once ------------------------------------

/*
  A note whose text starts with "# Its title" shows that title twice:
  in the title field above and as the first line. Away from the cursor
  the first line is left out (it stays in the Markdown).
*/
export const refreshLiveTitle = StateEffect.define();

function titleField(getTitle) {
  const build = (state, focused) => {
    const doc = state.doc;
    const first = doc.line(1);
    const m = /^#\s+(.+?)\s*#*\s*$/.exec(first.text);
    const title = String(getTitle() || '').trim().toLowerCase();
    if (!m || !title || m[1].trim().toLowerCase() !== title) return Decoration.none;
    const head = state.selection.main.head;
    if (focused && head <= first.to) return Decoration.none;
    const to = doc.lines > 1 ? doc.line(2).from : first.to;
    return Decoration.set([Decoration.replace({ block: true }).range(first.from, to)]);
  };

  const focusState = focusStateField;

  const field = StateField.define({
    create: (state) => build(state, false),
    update(deco, tr) {
      if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(refreshLiveTitle) || e.is(focusEffect))) {
        return build(tr.state, tr.state.field(focusState));
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  return field;
}

const focusEffect = StateEffect.define();

// Whether the editor has the focus, as state (fields cannot ask the view).
const focusStateField = StateField.define({
  create: () => false,
  update: (value, tr) => {
    for (const e of tr.effects) if (e.is(focusEffect)) return e.value;
    return value;
  },
});
const focusTracker = EditorView.focusChangeEffect.of((_state, focusing) => focusEffect.of(focusing));

/** The extension; `getTitle()` returns the open note's title. */
export function livePreview({ getTitle = () => '' } = {}) {
  return [
    inlinePlugin,
    calloutPlugin,
    focusStateField,
    titleField(getTitle),
    blocksField(),
    linkTaps,
    focusTracker,
    EditorView.editorAttributes.of({ class: 'yanta-live' }),
  ];
}

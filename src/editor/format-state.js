// ============================================================
// YANTA Editor — which formats apply where the cursor is
//
// The format bars (keyboard bar, selection toolbar) light up the formats
// that hold for the text under the cursor or the selection: the line's
// kind (heading level, quote, list, code block) and the inline marks
// around it (bold, italic, strikethrough, highlight, code, link).
//
// Inline marks are found per line by their delimiters, in the order
// Markdown resolves them: code spans first (nothing inside them is a
// mark), then links, then ~~ and ==, then the */_ runs from the longest
// down, so `***x***` is bold and italic and `**a *b* c**` holds both.
//
// No CodeMirror import: the keyboard bar is in the boot bundle. Works on
// anything with CodeMirror's state shape (doc.lineAt/line, selection).
// ============================================================

import { parseLine } from './markdown-lines.js';

/** Spans in one line: { kind, from, to, size } — `to` exclusive, `size` = delimiter length. */
export function inlineSpans(text = '') {
  const spans = [];
  let masked = String(text);
  const mask = (from, to) => {
    masked = masked.slice(0, from) + '\0'.repeat(to - from) + masked.slice(to);
  };
  const maskDelims = (from, to, size) => {
    mask(from, from + size);
    mask(to - size, to);
  };

  // `code` — its content is not Markdown.
  for (const m of String(text).matchAll(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g)) {
    spans.push({ kind: 'code', from: m.index, to: m.index + m[0].length, size: m[1].length });
    mask(m.index, m.index + m[0].length);
  }

  // [text](url) — the URL is not text either.
  for (const m of masked.matchAll(/\[([^\]\n]*)\]\(([^)\n]*)\)/g)) {
    spans.push({ kind: 'link', from: m.index, to: m.index + m[0].length, size: 1 });
    mask(m.index + m[1].length + 1, m.index + m[0].length);
    mask(m.index, m.index + 1);
  }

  for (const [kind, re] of [
    ['strike', /~~(?=[^\s~])([^~]*?[^\s~])~~/g],
    ['highlight', /==(?=[^\s=])([^=]*?[^\s=])==/g],
  ]) {
    for (const m of masked.matchAll(re)) {
      spans.push({ kind, from: m.index, to: m.index + m[0].length, size: 2 });
      maskDelims(m.index, m.index + m[0].length, 2);
    }
  }

  // Emphasis runs, longest first. `_` only at word edges (snake_case is not italic).
  for (const size of [3, 2, 1]) {
    for (const ch of ['*', '_']) {
      const d = ch === '*' ? '\\*' : '_';
      const edgeBefore = ch === '_' ? '(?<![\\p{L}\\p{N}_*])' : `(?<!${d})`;
      const edgeAfter = ch === '_' ? '(?![\\p{L}\\p{N}_])' : `(?!${d})`;
      const re = new RegExp(`${edgeBefore}${d}{${size}}(?=[^\\s${d}])([^\\n]*?[^\\s${d}])${d}{${size}}${edgeAfter}`, 'gu');
      for (const m of masked.matchAll(re)) {
        const from = m.index;
        const to = m.index + m[0].length;
        if (size === 3) {
          spans.push({ kind: 'bold', from, to, size: 2 });
          spans.push({ kind: 'italic', from: from + 2, to: to - 2, size: 1 });
        } else {
          spans.push({ kind: size === 2 ? 'bold' : 'italic', from, to, size });
        }
        maskDelims(from, to, size);
      }
    }
  }

  return spans;
}

/** A cursor must sit inside the span; a selection may include the delimiters. */
export function spanCovers(span, from, to) {
  if (from === to) return span.from < from && from < span.to;
  return span.from <= from && to <= span.to;
}

const SPAN_ACTION = { bold: 'bold', italic: 'italic', strike: 'strike', highlight: 'highlight', code: 'code', link: 'link' };
const KIND_ACTION = { quote: 'quote', bullet: 'to-bullets', ordered: 'to-numbered', task: 'to-tasks', paragraph: 'clear-heading' };
const FENCE = /^\s*(`{3,}|~{3,})/;

function insideFence(doc, lineNumber) {
  // Only the lines above matter; a long note costs one pass per selection change.
  let open = false;
  const start = Math.max(1, lineNumber - 4000);
  for (let n = start; n <= lineNumber; n++) {
    if (FENCE.test(doc.line(n).text)) {
      if (n === lineNumber) return true;
      open = !open;
    }
  }
  return open;
}

/**
 * Action ids (as in format-actions.js) that hold for the main selection:
 * e.g. Set { 'h2' } or Set { 'clear-heading', 'bold', 'italic' }.
 */
export function activeFormats(state) {
  const out = new Set();
  if (!state?.doc || !state.selection) return out;
  const { doc } = state;
  const sel = state.selection.main;
  const first = doc.lineAt(sel.from);
  const last = doc.lineAt(sel.to);

  if (insideFence(doc, first.number)) {
    out.add('code-block');
    return out;
  }

  // Line kind: shared by every non-empty selected line.
  let kind = null;
  let level = null;
  let mixed = false;
  for (let n = first.number; n <= last.number && !mixed; n++) {
    const text = doc.line(n).text;
    if (!text.trim() && first.number !== last.number) continue;
    const p = parseLine(text);
    const k = p.kind === 'heading' ? `h${p.level}` : p.kind;
    if (kind == null) kind = k;
    else if (kind !== k) mixed = true;
    if (p.kind === 'heading') level = p.level;
  }
  if (kind && !mixed) {
    if (level && level <= 3) out.add(`h${level}`);
    else if (KIND_ACTION[kind]) out.add(KIND_ACTION[kind]);
  }

  if (first.number === last.number) {
    const a = sel.from - first.from;
    const b = sel.to - first.from;
    for (const span of inlineSpans(first.text)) {
      if (spanCovers(span, a, b)) out.add(SPAN_ACTION[span.kind]);
    }
  }
  return out;
}

/** Marks the buttons (`[data-fmt]`) under `root` whose format holds. */
export function markActiveFormats(root, active) {
  if (!root) return;
  for (const b of root.querySelectorAll('button[data-fmt]')) {
    const on = active.has(b.dataset.fmt);
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

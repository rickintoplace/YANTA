// ============================================================
// YANTA — the bar above the phone keyboard
//
// On a phone the note has no toolbar of its own any more. Reading, it is
// just the text (as in Apple Notes or Notion); the tools appear when you
// write, on a bar that rides on top of the on-screen keyboard and goes
// away with it:
//
//   Aa  ☐  •  1.  +   ⇥  ⇤   ↶  ↷            ⌄
//
// "Aa" opens a second row with the formats (headings, bold, italic …)
// that works without a selection: line formats apply to the line,
// inline ones to the word under the cursor. "+" inserts things that are
// not text (pictures, drawings, links). "⌄" puts the keyboard away.
//
// Buttons never take the focus from the editor (pointerdown is
// cancelled), so the keyboard stays up while you tap them.
// ============================================================

import { $, lucide } from '../core.js';
import { t } from '../i18n/index.js';
import { getView } from '../editor.js';
import { applyFormatAction, formatActionLabel, formatToolbarButton } from './format-actions.js';
import { activeFormats, markActiveFormats } from './format-state.js';

const PHONE_MQ = window.matchMedia('(max-width: 760px)');

const FORMAT_ROW = [
  'h1', 'h2', 'h3', 'clear-heading', '|',
  'bold', 'italic', 'strike', 'highlight', 'code', 'link', '|',
  'quote', 'code-block',
];

let bar = null;
let formatRow = null;
let deps = {};
let raf = 0;
let shown = false;

// List buttons in the main row, by the format they stand for.
const LIST_BUTTONS = { task: 'to-tasks', bullet: 'to-bullets', numbered: 'to-numbered' };

function button(id, icon, label, onTap, extraClass = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `yanta-kbbar-btn ${extraClass}`.trim();
  b.dataset.kb = id;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = lucide(icon, 20);
  b.addEventListener('click', (e) => {
    e.preventDefault();
    onTap(b);
  });
  return b;
}

/*
  Commands from @codemirror/commands, loaded on first use: this module is
  part of the boot bundle, CodeMirror is not (editor.js). By the time a
  note is open to tap in, the chunk is already there.
*/
function run(name) {
  const v = getView();
  if (!v || v.state.readOnly) return;
  import('@codemirror/commands')
    .then((cmds) => {
      cmds[name]?.(v);
      v.focus();
    })
    .catch((err) => console.warn('[YANTA] keyboard bar command failed', name, err));
}

function build() {
  bar = document.createElement('div');
  bar.className = 'yanta-kbbar';
  bar.id = 'keyboardBar';
  bar.hidden = true;
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('note.keyboardBar.aria'));

  formatRow = document.createElement('div');
  formatRow.className = 'yanta-kbbar-format';
  formatRow.hidden = true;
  formatRow.innerHTML = FORMAT_ROW
    .map((id) => (id === '|' ? '<span class="sep" aria-hidden="true"></span>' : formatToolbarButton(id, 18)))
    .join('');
  formatRow.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-fmt]');
    if (!b) return;
    e.preventDefault();
    applyFormatAction(b.dataset.fmt);
    // A heading or a quote is chosen once; the row has done its job.
    if (/^(h[1-3]|clear-heading|quote|code-block)$/.test(b.dataset.fmt)) setFormatRow(false);
    refreshSoon();
  });

  const row = document.createElement('div');
  row.className = 'yanta-kbbar-row';

  const scroll = document.createElement('div');
  scroll.className = 'yanta-kbbar-scroll';

  const aa = button('format', 'type', t('note.keyboardBar.format'), () => setFormatRow(formatRow.hidden), 'is-toggle');

  scroll.append(
    aa,
    button('task', 'list-todo', formatActionLabel('to-tasks'), () => applyFormatAction('to-tasks')),
    button('bullet', 'list', formatActionLabel('to-bullets'), () => applyFormatAction('to-bullets')),
    button('numbered', 'list-ordered', formatActionLabel('to-numbered'), () => applyFormatAction('to-numbered')),
    button('insert', 'plus', t('note.toolbar.addContent'), (b) => deps.openInsert?.(b)),
    button('indent', 'indent-increase', t('note.keyboardBar.indent'), () => run('indentMore')),
    button('outdent', 'indent-decrease', t('note.keyboardBar.outdent'), () => run('indentLess')),
    button('undo', 'undo-2', t('note.keyboardBar.undo'), () => run('undo')),
    button('redo', 'redo-2', t('note.keyboardBar.redo'), () => run('redo')),
  );

  const done = button('done', 'chevron-down', t('note.keyboardBar.done'), () => {
    setFormatRow(false);
    getView()?.contentDOM.blur();
  }, 'is-done');

  row.append(scroll, done);
  bar.append(formatRow, row);

  // Taps must not move the focus out of the editor: that would close the
  // keyboard the bar sits on.
  bar.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) e.preventDefault();
  });
  bar.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) e.preventDefault();
  });

  document.body.append(bar);
}

function setFormatRow(open) {
  if (!formatRow) return;
  formatRow.hidden = !open;
  bar?.querySelector('[data-kb="format"]')?.classList.toggle('active', !!open);
  bar?.querySelector('[data-kb="format"]')?.setAttribute('aria-pressed', open ? 'true' : 'false');
  refreshSoon();
}

function shouldShow() {
  if (!PHONE_MQ.matches) return false;
  if ($('app')?.dataset.surface !== 'note') return false;
  const v = getView();
  if (!v || !v.hasFocus || v.state.readOnly) return false;
  return true;
}

/** Height the bar covers at the bottom of the visible area (0 when hidden). */
export function keyboardBarHeight() {
  return shown && bar ? bar.offsetHeight : 0;
}

/** Height of the on-screen keyboard, as far as the browser tells. */
export function keyboardHeight() {
  const vv = window.visualViewport;
  if (!vv) return 0;
  return Math.max(0, window.innerHeight - (vv.offsetTop + vv.height));
}

function refresh() {
  raf = 0;
  if (!bar) return;

  const show = shouldShow();

  if (show !== shown) {
    shown = show;
    bar.hidden = !show;
    if (!show) setFormatRow(false);
    document.documentElement.classList.toggle('has-keyboard-bar', show);
  }

  if (!show) {
    document.documentElement.style.removeProperty('--yanta-kbbar-h');
    return;
  }

  // Selected text gets the selection toolbar (format-menu.js), docked
  // right above this bar; two rows of the same buttons would be one too many.
  const v = getView();
  if (v && !v.state.selection.main.empty && !formatRow.hidden) setFormatRow(false);

  // What holds where the cursor is lights up: "Aa" row and list buttons.
  if (v) {
    const active = activeFormats(v.state);
    markActiveFormats(formatRow, active);
    for (const [kb, fmt] of Object.entries(LIST_BUTTONS)) {
      const b = bar.querySelector(`[data-kb="${kb}"]`);
      b?.classList.toggle('is-active', active.has(fmt));
      b?.setAttribute('aria-pressed', active.has(fmt) ? 'true' : 'false');
    }
  }

  const vv = window.visualViewport;
  const top = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const left = vv ? vv.offsetLeft : 0;
  const width = vv ? vv.width : window.innerWidth;

  bar.style.left = `${Math.round(left)}px`;
  bar.style.width = `${Math.round(width)}px`;
  bar.style.top = `${Math.round(top - bar.offsetHeight)}px`;
  // No keyboard on screen (a hardware one): keep clear of the home indicator.
  bar.classList.toggle('no-keyboard', keyboardHeight() < 80);

  document.documentElement.style.setProperty('--yanta-kbbar-h', `${bar.offsetHeight}px`);
}

export function refreshKeyboardBarSoon() {
  if (raf) return;
  raf = requestAnimationFrame(refresh);
}

const refreshSoon = refreshKeyboardBarSoon;

export function setupKeyboardBar(options = {}) {
  deps = options;
  if (bar) return;

  build();

  window.addEventListener('yanta-selection-change', refreshSoon);
  window.addEventListener('yanta-note-opened', refreshSoon);
  window.addEventListener('yanta-note-updated', refreshSoon);
  window.addEventListener('resize', refreshSoon);
  window.visualViewport?.addEventListener('resize', refreshSoon);
  window.visualViewport?.addEventListener('scroll', refreshSoon);
  PHONE_MQ.addEventListener?.('change', refreshSoon);

  // Focus moves without a CodeMirror update when another field takes it.
  document.addEventListener('focusin', refreshSoon);
  document.addEventListener('focusout', refreshSoon);

  new MutationObserver(refreshSoon).observe($('app') || document.body, {
    attributes: true,
    attributeFilter: ['data-surface', 'data-note-readonly'],
  });

  refreshSoon();
}

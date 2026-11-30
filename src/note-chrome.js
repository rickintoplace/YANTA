// ============================================================
// YANTA — Note Chrome
// Header + mobile bottom actions for the note view.
// ============================================================

import {
  $,
  el,
  state,
  lucide,
  toast,
  uid,
  escapeHtml,
} from './core.js';
import { t } from './i18n/index.js';

import {
  insertAtCursor,
  getView,
} from './editor.js';

import {
  togglePin,
  addTag,
  removeTag,
  noteReadOnlyReason,
  setNoteLocked,
} from './notes.js';

import {
  formatMenuItems,
} from './editor/format-actions.js';

import {
  showMenu,
} from './tree.js';

import {
  duplicateNoteById,
} from './item-actions.js';

import {
  showDashboardFromNote,
} from './dashboard.js';

import {
  calendarEventUrl,
} from './navigation.js';

import {
  renderShareIndicator,
} from './sharing.js';

import {
  setupKeyboardBar,
} from './editor/keyboard-bar.js';

import {
  openSurface,
} from './ui/surface.js';

const MOBILE_MQ = window.matchMedia('(max-width: 760px)');

let initialized = false;
let desktopViewBtn = null;
let titleRow = null;
let notePicker = null;
let tagsPopover = null;

function isMobile() {
  return MOBILE_MQ.matches;
}

function currentNote() {
  return state.currentNoteId
    ? state.notes.get(state.currentNoteId)
    : null;
}

function setViewMode(view) {
  window.dispatchEvent(new CustomEvent('yanta-set-view', {
    detail: { view },
  }));

  requestAnimationFrame(refreshHeaderButtons);
}

function currentTags() {
  return currentNote()?.tags || [];
}

function tagSummaryLabel() {
  const count = currentTags().length;
  return count ? t('note.tags.summary', { count }) : t('note.tags.label');
}

function closeTagsPopover() {
  if (!tagsPopover) return;

  document.removeEventListener('pointerdown', tagsPopover.__outside, true);
  tagsPopover.remove();
  tagsPopover = null;
}

function renderTagsPopoverBody(body) {
  const note = currentNote();

  body.replaceChildren();

  if (!note) {
    body.append(el('div', { class: 'yanta-tags-empty' }, t('note.openFirst')));
    return;
  }

  const tags = note.tags || [];

  const currentWrap = el('div', { class: 'yanta-tags-section' });
  currentWrap.append(el('div', { class: 'yanta-tags-section-title' }, t('note.tags.thisNote')));

  const pills = el('div', { class: 'yanta-tags-pills' });

  if (!tags.length) {
    pills.append(el('div', { class: 'yanta-tags-empty' }, t('note.tags.noTags')));
  } else {
    for (const tag of tags) {
      const pill = el('button', {
        type: 'button',
        class: 'yanta-tags-pill active',
        title: t('note.tags.remove', { tag }),
        onclick: async () => {
          removeTag(tag);
          renderTagsPopoverBody(body);
          refreshHeaderButtons();
        },
      });

      pill.innerHTML = `<span>#${escapeHtml(tag)}</span>${lucide('x', 13)}`;
      pills.append(pill);
    }
  }

  currentWrap.append(pills);

  const input = el('input', {
    class: 'text-input yanta-tags-input',
    placeholder: t('note.tags.addPlaceholder'),
    autocomplete: 'off',
    spellcheck: 'false',
  });

  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;

    e.preventDefault();

    const value = input.value.trim();
    if (!value) return;

    addTag(value);
    input.value = '';

    renderTagsPopoverBody(body);
    refreshHeaderButtons();
  });

  const allTags = new Map();

  for (const n of state.notes.values()) {
    for (const tag of n.tags || []) {
      allTags.set(tag, (allTags.get(tag) || 0) + 1);
    }
  }

  const suggestions = [...allTags.entries()]
    .filter(([tag]) => !tags.includes(tag))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 18);

  const suggestWrap = el('div', { class: 'yanta-tags-section' });
  suggestWrap.append(el('div', { class: 'yanta-tags-section-title' }, t('note.tags.suggestions')));

  const suggestPills = el('div', { class: 'yanta-tags-pills' });

  if (!suggestions.length) {
    suggestPills.append(el('div', { class: 'yanta-tags-empty' }, t('note.tags.noSuggestions')));
  } else {
    for (const [tag, count] of suggestions) {
      const btn = el('button', {
        type: 'button',
        class: 'yanta-tags-pill',
        title: t('note.tags.add', { tag }),
        onclick: () => {
          addTag(tag);
          renderTagsPopoverBody(body);
          refreshHeaderButtons();
        },
      }, `#${tag} · ${count}`);

      suggestPills.append(btn);
    }
  }

  suggestWrap.append(suggestPills);

  body.append(currentWrap, input, suggestWrap);

  requestAnimationFrame(() => input.focus());
}

function openTagsPopover(anchor) {
  closeTagsPopover();

  tagsPopover = el('div', {
    class: 'yanta-tags-popover',
    role: 'dialog',
    'aria-label': t('note.tags.manageAria'),
  });

  const head = el('div', { class: 'yanta-tags-popover-head' },
    el('strong', {}, t('note.tags.manageTitle')),
    el('button', {
      type: 'button',
      class: 'icon-btn',
      title: t('common.close'),
      onclick: closeTagsPopover,
    })
  );

  head.querySelector('button').innerHTML = lucide('x', 16);

  const body = el('div', { class: 'yanta-tags-popover-body' });

  tagsPopover.append(head, body);
  document.body.append(tagsPopover);

  const r = anchor.getBoundingClientRect();
  const width = 340;

  tagsPopover.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, r.left))}px`;
  tagsPopover.style.top = `${Math.min(window.innerHeight - 420, r.bottom + 8)}px`;

  tagsPopover.__outside = (e) => {
    if (!tagsPopover) return;
    if (tagsPopover.contains(e.target)) return;
    closeTagsPopover();
  };

  setTimeout(() => {
    document.addEventListener('pointerdown', tagsPopover.__outside, true);
  }, 0);

  renderTagsPopoverBody(body);
}

function iconButton({
  id = '',
  icon,
  title,
  className = '',
  onClick,
}) {
  const btn = el('button', {
    id: id || null,
    type: 'button',
    class: `icon-btn ${className}`.trim(),
    title,
    'aria-label': title,
    onclick: async (e) => {
      e.preventDefault();
      e.stopPropagation();

      try {
        await onClick?.(btn, e);
      } catch (err) {
        console.error(err);
        toast(t('note.actionFailed'), 'error');
      }
    },
  });

  btn.innerHTML = lucide(icon, 18);
  return btn;
}

function mainHeader() {
  let header = document.querySelector('.main-head');

  if (!header) {
    header = el('header', { class: 'main-head' });
    document.querySelector('main.main')?.prepend(header);
  }

  return header;
}

function mainElement() {
  return document.querySelector('main.main');
}

function ensureNoteChromeNodes() {
  let noteTitle = $('noteTitle');

  if (!noteTitle) {
    noteTitle = el('input', {
      id: 'noteTitle',
      class: 'note-title yanta-canonical-note-title',
      placeholder: t('note.untitledPlaceholder'),
      autocomplete: 'off',
      spellcheck: 'false',
    });
  }

  let chips = $('chips');

  if (!chips) {
    chips = el('div', {
      id: 'chips',
      class: 'chips',
    });
  }

  let tagInput = $('tagInput');

  if (!tagInput) {
    tagInput = el('input', {
      id: 'tagInput',
      class: 'tag-input',
      placeholder: '+ tag',
      autocomplete: 'off',
      spellcheck: 'false',
    });
  }

  return {
    noteTitle,
    chips,
    tagInput,
  };
}

function createNoteBindingFields({
  noteTitle,
  chips,
  tagInput,
  includeTitle = false,
} = {}) {
  const fields = el('div', {
    class: 'yanta-note-binding-fields',
    hidden: true,
    'aria-hidden': 'true',
  });

  if (includeTitle && noteTitle) {
    fields.append(noteTitle);
  }

  if (chips) {
    fields.append(chips);
  }

  if (tagInput) {
    fields.append(tagInput);
  }

  return fields;
}

function syncMirrorInputFromCanonical(input, canonical) {
  if (!input || !canonical) return;
  if (input === document.activeElement) return;

  input.value = canonical.value || '';
}

function ensurePaneTitleRow({
  parent,
  surface,
  before = null,
}) {
  if (!parent) return null;

  let row = parent.querySelector(`:scope > [data-note-pane-title="${surface}"]`);

  if (!row) {
    row = createPaneTitleRow(surface);

    if (before && before.parentElement === parent) {
      parent.insertBefore(row, before);
    } else {
      parent.prepend(row);
    }
  }

  return row;
}

function removeDuplicatePaneTitleRows({
  surface,
  keep,
}) {
  document
    .querySelectorAll(`[data-note-pane-title="${surface}"]`)
    .forEach((row) => {
      if (row !== keep) {
        row.remove();
      }
    });
}

function renderPaneTitleRowsSoon() {
  const render = () => {
    renderPaneTitleRows();
    syncTitleMirrorValue();
  };

  requestAnimationFrame(() => {
    render();

    // CodeMirror / mobile layout can settle one frame later after view switches.
    window.setTimeout(render, 80);
  });
}

function hasEditorSelection() {
  const v = getView();
  if (!v) return false;

  const sel = v.state.selection.main;
  return !!sel && !sel.empty;
}

function updateFormatButtonState() {
  const readOnly = !!noteReadOnlyReason(currentNote());
  const active = hasEditorSelection() && !readOnly;

  // Nothing to insert into a note that cannot change.
  document
    .querySelectorAll('[data-note-action="insert"]')
    .forEach((btn) => {
      btn.disabled = readOnly;
      btn.classList.toggle('is-disabled', readOnly);
      btn.setAttribute('aria-disabled', readOnly ? 'true' : 'false');
    });

  document
    .querySelectorAll('[data-note-action="format"]')
    .forEach((btn) => {
      btn.disabled = !active;
      btn.classList.toggle('is-disabled', !active);
      btn.setAttribute('aria-disabled', active ? 'false' : 'true');
    });
}

/*
  Desktop: one switch instead of three view buttons. Writing is the view;
  the rendered preview beside it is something you turn on. The full-width
  preview (shared read-only links, "expand" on the preview pane) gets a way
  back to writing on the same button.
*/
function updateDesktopViewToggle() {
  const btn = desktopViewBtn;
  if (!btn) return;

  const preview = state.view === 'preview';
  const split = state.view === 'split';

  btn.innerHTML = lucide(preview ? 'pencil' : 'columns-2', 18);
  btn.title = preview
    ? t('note.toolbar.switchToEdit')
    : (split ? t('note.toolbar.hidePreviewBeside') : t('note.toolbar.showPreviewBeside'));
  btn.setAttribute('aria-label', btn.title);
  btn.setAttribute('aria-pressed', split ? 'true' : 'false');
  btn.classList.toggle('active', split);
  btn.hidden = preview && document.getElementById('app')?.dataset.shareMode === 'preview';
}

function toggleDesktopView() {
  setViewMode(state.view === 'edit' ? 'split' : 'edit');
}

async function goBackFromNote() {
  if (history.length > 1 && history.state?.surface === 'note') {
    history.back();
    return;
  }

  if (state.currentNoteId) {
    await showDashboardFromNote(state.currentNoteId, {
      replace: true,
    });
  }
}

function insertListItem() {
  insertAtCursor('\n- ');
}

function insertEventTextOnly() {
  /*
    Text-only Event-Link:
    Das erzeugt bewusst KEINE Event<->Note-Verknüpfung.
    Falls calendar.js später einen Picker exportiert, kann dieser Hook
    dort direkt angebunden werden.
  */
  const eventId = uid();

  insertAtCursor(`[Event](${calendarEventUrl(eventId)})`);

  toast(t('note.eventLinkInserted'), 'success');
}

async function addLinkedEventToNote() {
  if (!state.currentNoteId) {
    toast(t('note.openFirst'), 'error');
    return;
  }

  const calendar = await import('./calendar.js');

  /*
    Best effort:
    Falls calendar.js bereits eine spezialisierte Funktion besitzt,
    wird sie genutzt. Sonst öffnen wir den New-Event-Dialog mit noteId.
  */
  if (typeof calendar.openNewLinkedCalendarEventForNote === 'function') {
    calendar.openNewLinkedCalendarEventForNote(state.currentNoteId);
    return;
  }

  if (typeof calendar.openNewCalendarEvent === 'function') {
    calendar.openNewCalendarEvent({
      noteId: state.currentNoteId,
      linkedNoteId: state.currentNoteId,
      linkNote: true,
    });

    return;
  }

  toast(t('note.eventCreateUnavailable'), 'error');
}

function insertSourceLink() {
  insertAtCursor('[Source](https://)');
}

function openInsertMenu(anchor, deps) {
  const r = anchor.getBoundingClientRect();

  showMenu(r.left, r.top - 6, [
    {
      label: t('note.add.listEntry'),
      icon: 'list-plus',
      action: insertListItem,
    },
    {
      label: t('note.add.image'),
      icon: 'image-plus',
      action: deps.openImage,
    },
    {
      label: t('note.add.drawing'),
      icon: 'line-squiggle',
      action: deps.createDrawing,
    },
    {
      label: t('note.add.linkNote'),
      icon: 'brackets',
      action: () => openNoteLinkPicker(anchor),
    },
    {
      label: t('note.add.citation'),
      icon: 'quote',
      action: deps.openCitation,
    },
    {
      label: t('note.add.linkEvent'),
      icon: 'calendar-plus',
      action: insertEventTextOnly,
    },
    {
      label: t('note.add.linkSource'),
      icon: 'rss',
      action: insertSourceLink,
    },
    {
      label: t('note.add.icon'),
      icon: 'shapes',
      action: deps.openIcon,
    },
  ], {
    align: 'start',
  });
}

function openFormatMenu(anchor) {
  if (!hasEditorSelection()) return;

  const r = anchor.getBoundingClientRect();

  // Rows come from the shared format catalogue, so labels, icons and the
  // shortcut hints match the selection toolbar and Settings › Shortcuts.
  showMenu(r.left, r.top - 6, formatMenuItems([
    'h1', 'h2', 'h3', 'clear-heading',
    'hr',
    'bold', 'italic', 'strike', 'code', 'highlight', 'link',
    'hr',
    'to-bullets', 'to-numbered', 'to-tasks', 'quote', 'code-block',
  ]), {
    align: 'start',
  });
}

function lockMenuItem(note) {
  // A shared read-only note is not the reader's to lock or unlock.
  if (noteReadOnlyReason(note) === 'shared') return null;

  return note.locked
    ? { label: t('note.lock.unlock'), icon: 'lock-open', action: () => toggleLock(note) }
    : { label: t('note.lock.lock'), icon: 'lock', action: () => toggleLock(note) };
}

function toggleLock(note) {
  const locking = !note.locked;
  setNoteLocked(note.id, locking);
  refreshHeaderButtons();
  toast(locking ? t('note.lock.lockedToast') : t('note.lock.unlockedToast'), 'success');
}

/*
  On a phone the header keeps only Back, Share and this menu: pinning,
  tags, the linked event, icon and colour, the lock, and the outline with
  its backlinks all live here, so the note itself has the screen.
*/
function phoneMenuItems(note, anchor, deps) {
  const items = [
    {
      label: note.pinned ? t('note.toolbar.unpin') : t('note.toolbar.pin'),
      icon: note.pinned ? 'pin-off' : 'pin',
      action: () => {
        togglePin();
        refreshHeaderButtons();
      },
    },
    {
      label: tagSummaryLabel(),
      icon: 'tags',
      action: () => openTagsPopover(anchor),
    },
    {
      label: t('note.toolbar.addLinkedEvent'),
      icon: 'calendar-plus',
      action: addLinkedEventToNote,
    },
    {
      label: t('note.toolbar.iconColor'),
      icon: 'palette',
      action: editCurrentNoteAppearance,
    },
    lockMenuItem(note),
    'hr',
    {
      label: t('note.info.menu'),
      icon: 'list-tree',
      action: () => openNoteInfoSheet(deps),
    },
    'hr',
  ];

  return items.filter(Boolean);
}

function openMoreMenu(anchor, deps) {
  const note = currentNote();
  if (!note) return;

  const r = anchor.getBoundingClientRect();
  const lead = isMobile() ? phoneMenuItems(note, anchor, deps) : [lockMenuItem(note), 'hr'].filter(Boolean);
  if (lead[0] === 'hr') lead.shift();

  showMenu(r.right, r.top - 6, [
    ...lead,
    {
      label: t('note.more.trash'),
      icon: 'trash',
      danger: true,
      action: deps.deleteNote,
    },
    {
      label: t('note.more.duplicate'),
      icon: 'sticky-notes',
      action: () => duplicateNoteById(note.id),
    },
    {
      label: t('note.more.exportMd'),
      icon: 'download',
      action: () => deps.exportNote?.(note),
    },
  ], {
    align: 'end',
  });
}

async function editCurrentNoteAppearance() {
  const note = currentNote();
  if (!note) return;

  const { editNoteAppearance } = await import('./graph.js');
  editNoteAppearance(note);
}


function buildDesktopActions(deps) {
  const wrap = el('div', {
    class: 'yanta-desktop-note-actions',
    role: 'toolbar',
    'aria-label': t('note.toolbar.actions'),
  });

  const note = currentNote();

  // --- Right Group: Views ---
  const views = el('div', { 
    class: 'yanta-note-head-group align-right' 
  });

  desktopViewBtn = iconButton({
    icon: 'columns-2',
    title: t('note.toolbar.showPreviewBeside'),
    className: 'yanta-view-toggle',
    onClick: toggleDesktopView,
  });

  views.append(desktopViewBtn);
  updateDesktopViewToggle();

  // --- Left Group: Tags, Tools, Primary, More ---
  const leftGroup = el('div', { 
    class: 'yanta-note-head-supergroup align-left' 
  });

  // 1. Manage Tags
  const tagsBtn = buildTagsButton();
  leftGroup.append(tagsBtn);

  // 2. Tools
  const tools = el('div', { class: 'yanta-note-head-group' });

  const add = iconButton({
    icon: 'plus',
    title: t('note.toolbar.addContent'),
    className: 'primary-ish',
    onClick: (btn) => openInsertMenu(btn, deps),
  });

  add.dataset.noteAction = 'insert';

  const appearance = iconButton({
    icon: 'palette',
    title: t('note.toolbar.iconColor'),
    onClick: editCurrentNoteAppearance,
  });

  const format = iconButton({
    icon: 'pilcrow',
    title: t('note.toolbar.formatSelected'),
    onClick: openFormatMenu,
  });

  format.dataset.noteAction = 'format';

  tools.append(add, appearance, format);
  leftGroup.append(tools);

  // 3. Primary
  const primary = el('div', { class: 'yanta-note-head-group' });

  const share = iconButton({
    id: 'btn-share',
    icon: 'share-2',
    title: t('note.toolbar.share'),
    onClick: deps.openShare,
  });

  const pin = iconButton({
    id: 'btn-pin',
    icon: note?.pinned ? 'pin-off' : 'pin',
    title: note?.pinned ? t('note.toolbar.unpin') : t('note.toolbar.pin'),
    onClick: async () => {
      togglePin();
      refreshHeaderButtons();
    },
  });

  const event = iconButton({
    icon: 'calendar-plus',
    title: t('note.toolbar.addLinkedEvent'),
    onClick: addLinkedEventToNote,
  });

  primary.append(pin, event, share);
  leftGroup.append(primary);

  // 4. More (Standalone)
  const more = iconButton({
    icon: 'ellipsis-vertical',
    title: t('note.toolbar.more'),
    onClick: (btn) => openMoreMenu(btn, deps),
  });
  leftGroup.append(more);

  // Append groups to main wrapper
  wrap.append(leftGroup, views);

  return wrap;
}

/*
  Shown while the note cannot be edited. A locked note unlocks with a tap
  (as in Notion); a shared read-only one just says why.
*/
function buildLockChip() {
  const note = currentNote();
  const reason = noteReadOnlyReason(note);

  const chip = el('button', {
    type: 'button',
    class: 'yanta-lock-chip',
    hidden: !reason,
    dataset: { lockReason: reason || '' },
    onclick: (e) => {
      e.preventDefault();
      const n = currentNote();
      const why = noteReadOnlyReason(n);
      if (why === 'locked') toggleLock(n);
      else if (why === 'shared') toast(t('note.lock.sharedHint'));
    },
  });

  renderLockChip(chip);
  return chip;
}

function renderLockChip(chip) {
  const reason = noteReadOnlyReason(currentNote());

  chip.hidden = !reason;
  chip.dataset.lockReason = reason || '';

  if (!reason) return;

  const label = reason === 'shared' ? t('note.lock.readOnly') : t('note.lock.locked');
  chip.title = reason === 'locked' ? t('note.lock.tapToUnlock') : t('note.lock.sharedHint');
  chip.setAttribute('aria-label', chip.title);
  chip.innerHTML = `${lucide(reason === 'shared' ? 'eye' : 'lock', 14)}<span>${escapeHtml(label)}</span>`;
}

// ---------------- outline and backlinks (phone) -------------------------

/*
  On a desktop the preview pane carries the outline and "Linked from".
  A phone has no preview pane, so both open from the ⋯ menu as a sheet;
  a heading scrolls the note to it without bringing up the keyboard.
*/
async function openNoteInfoSheet() {
  const note = currentNote();
  if (!note) return;

  const [{ getBacklinks }, { classifyLine }, { openNote }] = await Promise.all([
    import('./features.js'),
    import('./markdown.js'),
    import('./notes.js'),
  ]);

  const v = getView();
  const doc = v?.state.doc;
  const headings = [];

  if (doc) {
    const ctx = { inFence: false };
    for (let n = 1; n <= doc.lines; n++) {
      const line = doc.line(n);
      const info = classifyLine(line.text, ctx);
      if (info.type === 'fence') {
        ctx.inFence = !!info.opens;
        continue;
      }
      const m = /^(#{1,6})\s+(.*)$/.exec(line.text);
      if (m && m[2].trim()) headings.push({ level: m[1].length, text: m[2].trim(), pos: line.from });
    }
  }

  const surface = openSurface({
    kind: 'sheet',
    title: t('note.info.title'),
    className: 'yanta-note-info',
    historyId: 'note-info',
  });

  const outline = el('section', { class: 'yanta-note-info-section' },
    el('h3', {}, t('note.info.outline')));

  if (!headings.length) {
    outline.append(el('p', { class: 'yanta-note-info-empty' }, t('note.info.noHeadings')));
  } else {
    const minLvl = Math.min(...headings.map((h) => h.level));
    for (const h of headings) {
      outline.append(el('button', {
        type: 'button',
        class: 'yanta-note-info-heading',
        style: { paddingLeft: `${12 + (h.level - minLvl) * 16}px` },
        onclick: () => {
          surface.close();
          const view = getView();
          if (!view) return;
          import('@codemirror/view').then(({ EditorView }) => {
            view.dispatch({ effects: EditorView.scrollIntoView(h.pos, { y: 'start', yMargin: 72 }) });
          });
        },
      }, h.text));
    }
  }

  const back = getBacklinks(note.id);
  const links = el('section', { class: 'yanta-note-info-section' },
    el('h3', {}, t('features.backlinks.title'), el('span', { class: 'badge' }, String(back.length))));

  if (!back.length) {
    links.append(el('p', { class: 'yanta-note-info-empty' }, t('features.backlinks.empty')));
  } else {
    for (const { note: from, line } of back) {
      links.append(el('button', {
        type: 'button',
        class: 'yanta-note-info-backlink',
        onclick: () => surface.closeThen(() => openNote(from.id)),
      },
      el('strong', {}, from.title || t('note.untitled')),
      el('span', {}, line.length > 160 ? `${line.slice(0, 160)}…` : line)));
    }
  }

  surface.body.append(outline, links);
}

function buildTagsButton() {
  const btn = iconButton({
    icon: 'tags',
    title: t('note.tags.manageTitle'),
    className: 'yanta-tags-button',
    onClick: openTagsPopover,
  });

  const label = el('span', { class: 'yanta-tags-button-label' }, tagSummaryLabel());
  btn.append(label);

  return btn;
}

function buildHeader(deps) {
  const header = mainHeader();
  const { noteTitle, chips, tagInput } = ensureNoteChromeNodes();

  header.replaceChildren();

  noteTitle.classList.add('yanta-canonical-note-title');

  const back = iconButton({
    icon: 'arrow-left',
    title: t('common.back'),
    className: 'yanta-note-back-btn',
    onClick: goBackFromNote,
  });

  if (isMobile()) {
    const bindingFields = createNoteBindingFields({
      noteTitle,
      chips,
      tagInput,
      includeTitle: true,
    });

    const spacer = el('span', {
      class: 'grow yanta-note-head-grow',
    });

    const group = el('div', {
      class: 'yanta-note-head-group yanta-note-head-plain',
      role: 'group',
      'aria-label': t('note.toolbar.actions'),
    });

    const share = iconButton({
      id: 'btn-share',
      icon: 'share-2',
      title: t('note.toolbar.shareThis'),
      onClick: deps.openShare,
    });

    const more = iconButton({
      icon: 'ellipsis-vertical',
      title: t('note.toolbar.more'),
      onClick: (btn) => openMoreMenu(btn, deps),
    });

    group.append(share, more);
    header.append(back, buildLockChip(), spacer, group, bindingFields);
  } else {
    const bindingFields = createNoteBindingFields({
      chips,
      tagInput,
      includeTitle: false,
    });

    header.append(
      back,
      noteTitle,
      buildLockChip(),
      bindingFields,
      buildDesktopActions(deps)
    );
  }

  refreshHeaderButtons();
  updateFormatButtonState();
  renderPaneTitleRowsSoon();
}

function syncTitleMirrorValue() {
  const canonical = $('noteTitle');
  if (!canonical) return;

  document
    .querySelectorAll('.yanta-note-title-mirror')
    .forEach((input) => {
      if (input === document.activeElement) return;
      input.value = canonical.value || '';
    });
}

function commitMirrorTitleInput(input) {
  const canonical = $('noteTitle');
  if (!canonical || !input) return;

  canonical.value = input.value || '';

  const note = currentNote();

  if (note) {
    note.title = input.value.trim() || note.title || t('note.untitled');
    note.updated = Date.now();
  }

  canonical.dispatchEvent(new Event('input', {
    bubbles: true,
  }));
}

function blurMirrorTitleInput(input) {
  const canonical = $('noteTitle');
  if (!canonical || !input) return;

  canonical.value = input.value || '';

  const note = currentNote();

  if (note) {
    note.title = input.value.trim() || t('note.untitled');
    note.updated = Date.now();
  }

  canonical.dispatchEvent(new Event('blur', {
    bubbles: true,
  }));
}

function createPaneTitleRow(surface) {
  const canonical = $('noteTitle');

  const row = el('div', {
    class: `yanta-pane-title-row ${surface}`,
    dataset: {
      notePaneTitle: surface,
    },
  });

  const input = el('input', {
    class: 'yanta-note-title-mirror',
    value: canonical?.value || '',
    placeholder: t('note.untitledPlaceholder'),
    autocomplete: 'off',
    spellcheck: 'false',
  });

  input.addEventListener('input', (e) => {
    e.stopPropagation();
    commitMirrorTitleInput(input);
  });

  input.addEventListener('blur', (e) => {
    e.stopPropagation();
    blurMirrorTitleInput(input);
  });

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();

    if (e.key === 'Enter') {
      e.preventDefault();
      input.blur();
    }
  });

  input.addEventListener('keyup', (e) => {
    e.stopPropagation();
  });

  input.addEventListener('keypress', (e) => {
    e.stopPropagation();
  });

  input.addEventListener('beforeinput', (e) => {
    e.stopPropagation();
  });

  row.append(input);

  return row;
}

function renderPaneTitleRows() {
  const canonical = $('noteTitle');
  if (!canonical) return;

  const panePreview = $('panePreview');
  const preview = $('preview');

  if (panePreview && preview) {
    const previewRow = ensurePaneTitleRow({
      parent: panePreview,
      surface: 'preview',
      before: preview,
    });

    const previewInput = previewRow?.querySelector('.yanta-note-title-mirror');
    syncMirrorInputFromCanonical(previewInput, canonical);
  }

  /*
    Edit-Titelzeile:
    Nicht mehr manuell ins DOM von #paneEdit oder CodeMirror einfügen.
    Sie wird jetzt sauber als CodeMirror Block Widget gerendert.
    Alte externe Reste entfernen wir defensiv.
  */
  document
    .querySelectorAll('#paneEdit > [data-note-pane-title="edit"]')
    .forEach((row) => row.remove());

  syncTitleMirrorValue();

  requestAnimationFrame(() => {
    getView()?.requestMeasure?.();
  });
}

/*
  The phone used to carry a bar of five buttons under every note (+,
  palette, format, view, more), visible while reading, half of them
  disabled most of the time. Now the note is just the text; writing tools
  come with the keyboard (editor/keyboard-bar.js) and the rest is in ⋯.
*/
function buildFooter(deps) {
  document.querySelector('.head-actions')?.replaceChildren();

  setupKeyboardBar({
    openInsert: (btn) => openInsertMenu(btn, deps),
  });
}

function refreshHeaderButtons() {
  const note = currentNote();

  document.querySelectorAll('#btn-pin').forEach((pin) => {
    if (!note) return;

    pin.innerHTML = lucide(note.pinned ? 'pin-off' : 'pin', 18);
    pin.classList.toggle('active', !!note.pinned);
    pin.title = note.pinned ? t('note.toolbar.unpin') : t('note.toolbar.pin');
    pin.setAttribute('aria-label', pin.title);
  });

  updateDesktopViewToggle();
  updateFormatButtonState();

  document.querySelectorAll('.yanta-lock-chip').forEach(renderLockChip);

  document.querySelectorAll('.yanta-tags-button-label').forEach((label) => {
    label.textContent = tagSummaryLabel();
  });

  /*
    buildHeader() ersetzt #btn-share beim Note-Wechsel.
    Danach muss der neue Button sofort aus Live-Share + Public-Share-State
    synchronisiert werden. Sonst ist der Button nach Navigation visuell inaktiv,
    obwohl die Note öffentlich geteilt ist.
  */
  renderShareIndicator();
}

function positionPopover(anchor, popover) {
  const r = anchor.getBoundingClientRect();

  popover.style.left = `${Math.max(8, Math.min(window.innerWidth - 328, r.left))}px`;
  popover.style.bottom = `${Math.max(72, window.innerHeight - r.top + 8)}px`;
}

function openNoteLinkPicker(anchor) {
  closeNoteLinkPicker();

  notePicker = el('div', {
    class: 'yanta-note-link-picker',
    role: 'dialog',
    'aria-label': t('note.link.aria'),
  });

  const input = el('input', {
    class: 'text-input',
    type: 'search',
    placeholder: t('note.link.searchPlaceholder'),
    autocomplete: 'off',
  });

  const list = el('div', { class: 'yanta-note-link-picker-list' });

  notePicker.append(input, list);
  document.body.append(notePicker);

  const render = () => {
    const q = input.value.trim().toLowerCase();

    const notes = [...state.notes.values()]
      .filter((n) => n.id !== state.currentNoteId)
      .filter((n) => !q || (n.title || '').toLowerCase().includes(q))
      .sort((a, b) => (b.updated || 0) - (a.updated || 0))
      .slice(0, 24);

    list.replaceChildren();

    if (!notes.length) {
      list.append(el('div', { class: 'yanta-note-link-empty' }, t('note.link.noNotes')));
      return;
    }

    for (const note of notes) {
      const btn = el('button', {
        type: 'button',
        class: 'yanta-note-link-option',
        onclick: () => {
          insertAtCursor(`[[${note.title || t('note.untitled')}]]`);
          closeNoteLinkPicker();
        },
      });

      btn.innerHTML = `
        <span>${lucide(note.icon || 'file-text', 15)}</span>
        <strong>${escapeHtml(note.title || t('note.untitled'))}</strong>
      `;

      list.append(btn);
    }
  };

  input.addEventListener('input', render);

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeNoteLinkPicker();
      return;
    }

    if (e.key === 'Enter') {
      const first = list.querySelector('button');
      if (first) {
        e.preventDefault();
        first.click();
      }
    }
  });

  const outside = (e) => {
    if (!notePicker) return;
    if (notePicker.contains(e.target)) return;
    closeNoteLinkPicker();
  };

  notePicker.__outside = outside;

  setTimeout(() => {
    document.addEventListener('pointerdown', outside, true);
  }, 0);

  positionPopover(anchor, notePicker);
  render();

  requestAnimationFrame(() => input.focus());
}

function closeNoteLinkPicker() {
  if (!notePicker) return;

  document.removeEventListener('pointerdown', notePicker.__outside, true);
  notePicker.remove();
  notePicker = null;
}

export function setupNoteChrome(deps = {}) {
  if (initialized) return;
  initialized = true;

  buildHeader(deps);
  buildFooter(deps);
  renderPaneTitleRowsSoon();

  window.addEventListener('yanta-selection-change', updateFormatButtonState);

  window.addEventListener('yanta-note-opened', () => {
    buildHeader(deps);
    buildFooter(deps);
    refreshHeaderButtons();
    renderPaneTitleRowsSoon();
  });

  window.addEventListener('yanta-note-updated', () => {
    refreshHeaderButtons();
    renderPaneTitleRowsSoon();

    if (tagsPopover) {
      const body = tagsPopover.querySelector('.yanta-tags-popover-body');
      if (body) renderTagsPopoverBody(body);
    }
  });

  window.addEventListener('yanta-set-view', () => {
    requestAnimationFrame(refreshHeaderButtons);
    renderPaneTitleRowsSoon();
  });

  window.addEventListener('yanta-view-changed', updateDesktopViewToggle);

  window.addEventListener('yanta-cycle-view', () => {
    requestAnimationFrame(refreshHeaderButtons);
    renderPaneTitleRowsSoon();
  });

  window.addEventListener('resize', () => {
    if (notePicker && document.activeElement) {
      positionPopover(document.activeElement, notePicker);
    }

    renderPaneTitleRowsSoon();
  });

  MOBILE_MQ.addEventListener?.('change', () => {
    buildHeader(deps);
    buildFooter(deps);
    renderPaneTitleRowsSoon();
  });
}
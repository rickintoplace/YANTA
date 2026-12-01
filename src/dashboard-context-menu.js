// ============================================================
// YANTA — Dashboard Context Menu
//
// Right-click UX for:
// - Notes
// - Folders
// - Blank dashboard space
// - Existing dashboard multi-selection
//
// Design:
// - Delegated single contextmenu listener for performance
// - Uses dashboard-multiselect selection API
// - Uses shared create-actions/item-actions where possible
// - Small native popovers for confirm/folder picking
// ============================================================

import {
    state,
    store,
    uid,
    toast,
    lucide,
    escapeHtml,
  } from './core.js';

  import { t } from './i18n/index.js';
  import { addRecipeMenuItems } from './recipes/recipe-folder.js';
  
  import {
    openNote,
    rebuildWikilinkIndex,
    clearEditor,
  } from './notes.js';
  
  import {
    getNoteDoc,
    noteMarkdown,
    destroyNoteDoc,
  } from './yjs.js';
  
  import {
    renderTree,
    showMenu,
    closeMenu,
  } from './tree.js';
  
  import {
    runCreateAction,
  } from './create-actions.js';
  
  import {
    openFolderInDashboard,
  } from './item-actions.js';
  
  import {
    getDashboardSelectedKeys,
    setDashboardSelectedKeys,
    clearDashboardSelection,
    isDashboardKeySelected,
    selectAllVisibleDashboardItems,
  } from './dashboard-multiselect.js';
  
  import {
    trashItemsWithUndo,
  } from './trash.js';

  let initialized = false;
  
  const MOBILE_CONTEXT_MOVE_DISMISS_PX = 10;
  const MOBILE_MQ = window.matchMedia('(max-width: 880px)');

  let lastCardPointerDown = null;
  let activeContextMenuGesture = null;

  function isMobileViewport() {
    return MOBILE_MQ.matches;
  }

  function rememberCardPointerDown(e) {
    if (!dashboardVisible()) return;

    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    const root = dashboardRoot();
    if (!root || !root.contains(target)) return;

    const card = cardFromTarget(target);
    if (!card) return;

    if (interactiveTarget(target)) return;

    const key = card.dataset.key || '';
    if (!key) return;

    lastCardPointerDown = {
      pointerId: e.pointerId,
      pointerType: e.pointerType || '',
      key,
      x: e.clientX,
      y: e.clientY,
      t: performance.now(),
    };
  }

  function armContextMenuDragDismiss(key) {
    if (!isMobileViewport()) return;

    const p = lastCardPointerDown;

    if (!p) return;
    if (p.key !== key) return;
    if (p.pointerType !== 'touch' && p.pointerType !== 'pen') return;
    if (performance.now() - p.t > 1800) return;

    disarmContextMenuDragDismiss();

    activeContextMenuGesture = {
      ...p,
    };

    document.addEventListener('pointermove', onContextMenuGestureMove, {
      capture: true,
      passive: true,
    });

    document.addEventListener('pointerup', disarmContextMenuDragDismiss, true);
    document.addEventListener('pointercancel', disarmContextMenuDragDismiss, true);
  }

  function disarmContextMenuDragDismiss() {
    document.removeEventListener('pointermove', onContextMenuGestureMove, true);
    document.removeEventListener('pointerup', disarmContextMenuDragDismiss, true);
    document.removeEventListener('pointercancel', disarmContextMenuDragDismiss, true);

    activeContextMenuGesture = null;
  }

  function onContextMenuGestureMove(e) {
    const g = activeContextMenuGesture;
    if (!g) return;
    if (e.pointerId !== g.pointerId) return;

    const moved = Math.hypot(
      e.clientX - g.x,
      e.clientY - g.y
    );

    if (moved < MOBILE_CONTEXT_MOVE_DISMISS_PX) return;

    closeMenu();
    disarmContextMenuDragDismiss();

    window.dispatchEvent(new CustomEvent('yanta-dashboard-context-menu-dismissed-for-drag', {
      detail: {
        key: g.key,
      },
    }));
  }

  function closeDashboardContextMenuForDrag() {
    closeMenu();
    disarmContextMenuDragDismiss();
  }

  function dashboardRoot() {
    return document.getElementById('dashboard');
  }
  
  function dashboardVisible() {
    const root = dashboardRoot();
  
    if (!root || root.hidden === true) return false;
  
    if (state.surface === 'dashboard') return true;
  
    if (root.closest?.('[data-side-pane-host="dashboard"], .yanta-dashboard-side-pane')) {
      return true;
    }
  
    return false;
  }
  
  function cardFromTarget(target) {
    return target?.closest?.('.yanta-dash-card[data-key]') || null;
  }
  
  function interactiveTarget(target) {
    const node = target instanceof Element ? target : null;
  
    return !!node?.closest?.(
      [
        'button',
        'input',
        'textarea',
        'select',
        'a',
        'iframe',
        '[contenteditable="true"]',
        '.yanta-inline-edit',
        '.yanta-dash-resize-handle',
        '.yanta-dash-card-actions',
        '.yanta-dashboard-selection-tray',
        '.yanta-dashboard-popover',
        '.modal',
        '.ctx-menu',
      ].join(',')
    );
  }
  
  function parseKey(key = '') {
    const [kind, ...rest] = String(key || '').split(':');
  
    return {
      kind,
      id: rest.join(':'),
    };
  }
  
  function noteKey(id) {
    return `note:${id}`;
  }
  
  function folderKey(id) {
    return `folder:${id}`;
  }
  
  function keyExists(key) {
    const { kind, id } = parseKey(key);
  
    if (kind === 'note') return state.notes.has(id);
    if (kind === 'folder') return state.folders.has(id);
  
    return false;
  }
  
  function selectedItemsFromKeys(keys = []) {
    const out = [];
  
    for (const key of keys) {
      const { kind, id } = parseKey(key);
  
      if (kind === 'note') {
        const note = state.notes.get(id);
        if (note) out.push({ key, kind, id, note });
      }
  
      if (kind === 'folder') {
        const folder = state.folders.get(id);
        if (folder) out.push({ key, kind, id, folder });
      }
    }
  
    return out;
  }
  
  function selectedNotes(items) {
    return items
      .filter((item) => item.kind === 'note')
      .map((item) => item.note);
  }
  
  function selectedFolders(items) {
    return items
      .filter((item) => item.kind === 'folder')
      .map((item) => item.folder);
  }
  
  function folderPath(folderId) {
    if (!folderId) return '';
  
    const parts = [];
    const seen = new Set();
    let f = state.folders.get(folderId);
  
    while (f && !seen.has(f.id)) {
      seen.add(f.id);
      parts.unshift(f.name || t('dashMenu.folderFallback'));
      f = f.parentId ? state.folders.get(f.parentId) : null;
    }
  
    return parts.join(' / ');
  }
  
  function folderIsAncestor(ancestorId, descendantId) {
    if (!ancestorId || !descendantId) return false;
  
    let cur = state.folders.get(descendantId);
    const seen = new Set();
  
    while (cur && !seen.has(cur.id)) {
      if (cur.id === ancestorId) return true;
  
      seen.add(cur.id);
      cur = cur.parentId ? state.folders.get(cur.parentId) : null;
    }
  
    return false;
  }
  
  function collectFolderIdsRecursive(folderId) {
    const out = new Set();
    const stack = [folderId];
  
    while (stack.length) {
      const id = stack.pop();
  
      if (!id || out.has(id)) continue;
  
      out.add(id);
  
      for (const folder of state.folders.values()) {
        if (folder.parentId === id) {
          stack.push(folder.id);
        }
      }
    }
  
    return out;
  }
  
  function emitDashboardRefresh(detail = {}) {
    window.dispatchEvent(new CustomEvent('yanta-dashboard-refresh', {
      detail: {
        source: 'dashboard-context-menu',
        ...detail,
      },
    }));
  }
  
  function menuAt(e, items) {
    showMenu(e.clientX, e.clientY, items);
  }
  
  async function copyText(text, success = t('dashMenu.copied')) {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      toast(success, 'success');
    } catch {
      toast(t('graph.copyFailed'), 'error');
    }
  }
  
  // ============================================================
  // Small native popovers
  // ============================================================
  
  function popoverCard({
    className = '',
    html = '',
  } = {}) {
    const host = document.createElement('div');
  
    host.className = `yanta-dashboard-popover ${className}`;
    host.innerHTML = html;
  
    document.body.append(host);
  
    return host;
  }
  
  function positionPopover(host) {
    requestAnimationFrame(() => {
      const r = host.getBoundingClientRect();
  
      let left = Math.round((window.innerWidth - r.width) / 2);
      let top = Math.round((window.innerHeight - r.height) / 2);
  
      left = Math.max(10, Math.min(window.innerWidth - r.width - 10, left));
      top = Math.max(10, Math.min(window.innerHeight - r.height - 10, top));
  
      host.style.left = `${left}px`;
      host.style.top = `${top}px`;
    });
  }
  
  function folderPickerPopover({
    title = t('dashMenu.chooseFolder'),
    keys = [],
  } = {}) {
    return new Promise((resolve) => {
      const selectedFolderIds = new Set(
        keys
          .map(parseKey)
          .filter((x) => x.kind === 'folder')
          .map((x) => x.id)
      );
  
      const folders = [...state.folders.values()]
        .sort((a, b) => folderPath(a.id).localeCompare(folderPath(b.id)));
  
      const canMoveTo = (folderId) => {
        if (!folderId) return true;
  
        for (const selectedId of selectedFolderIds) {
          if (folderId === selectedId) return false;
          if (folderIsAncestor(selectedId, folderId)) return false;
        }
  
        return true;
      };
  
      const host = popoverCard({
        className: 'yanta-dashboard-folder-popover',
        html: `
          <div class="yanta-dashboard-popover-head">
            <strong>${escapeHtml(title)}</strong>
            <button class="icon-btn" data-cancel>&times;</button>
          </div>
  
          <div class="yanta-dashboard-popover-body">
            <div class="yanta-dashboard-folder-list">
              <button class="yanta-dashboard-folder-option" data-folder-id="">
                ${lucide('home', 15)}
                <span>${escapeHtml(t('tree.trash.homeNoFolder'))}</span>
              </button>
  
              ${folders.map((folder) => {
                const disabled = !canMoveTo(folder.id);
  
                return `
                  <button
                    class="yanta-dashboard-folder-option"
                    data-folder-id="${escapeHtml(folder.id)}"
                    ${disabled ? 'disabled' : ''}>
                    ${lucide(folder.icon || 'folder', 15)}
                    <span>${escapeHtml(folderPath(folder.id) || folder.name || t('dashMenu.folderFallback'))}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        `,
      });
  
      const finish = (value) => {
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', onKey, true);
        host.remove();
        resolve(value);
      };
  
      const outside = (e) => {
        if (!host.contains(e.target)) finish(undefined);
      };
  
      const onKey = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(undefined);
        }
      };
  
      host.querySelectorAll('[data-cancel]').forEach((btn) => {
        btn.addEventListener('click', () => finish(undefined));
      });
  
      host.querySelectorAll('[data-folder-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.disabled) return;
          finish(btn.dataset.folderId || null);
        });
      });
  
      positionPopover(host);
  
      setTimeout(() => {
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', onKey, true);
      }, 0);
    });
  }
  
  // ============================================================
  // Item actions
  // ============================================================
  
  async function setPinned(keys, pinned) {
    let count = 0;
  
    for (const key of keys) {
      const { kind, id } = parseKey(key);
      if (kind !== 'note') continue;
  
      const note = state.notes.get(id);
      if (!note) continue;
  
      note.pinned = !!pinned;
      note.updated = Date.now();
  
      if (pinned && note.dashboardPinnedOrder == null) {
        note.dashboardPinnedOrder = Date.now();
      }
  
      await store.notes.put(note);
      count++;
    }
  
    emitDashboardRefresh({
      reason: pinned ? 'context-pin' : 'context-unpin',
    });
  
    window.dispatchEvent(new CustomEvent('yanta-note-updated', {
      detail: {
        reason: pinned ? 'context-pin' : 'context-unpin',
        source: 'dashboard-context-menu',
      },
    }));
  
    toast(
      pinned ? t('tree.bulk.pinnedToast', { count }) : t('tree.bulk.unpinnedToast', { count }),
      'success'
    );
  }
  
  async function archiveKeys(keys, archived) {
    let count = 0;
  
    for (const key of keys) {
      const { kind, id } = parseKey(key);
  
      if (kind === 'note') {
        const note = state.notes.get(id);
        if (!note) continue;
  
        note.archived = !!archived;
        note.updated = Date.now();
  
        await store.notes.put(note);
        count++;
  
        window.dispatchEvent(new CustomEvent('yanta-note-updated', {
          detail: {
            noteId: id,
            reason: archived ? 'archived' : 'unarchived',
            source: 'dashboard-context-menu',
          },
        }));
      }
  
      if (kind === 'folder') {
        const folder = state.folders.get(id);
        if (!folder) continue;
  
        folder.archived = !!archived;
        folder.updated = Date.now();
  
        await store.folders.put(folder);
        count++;
  
        window.dispatchEvent(new CustomEvent('yanta-folder-updated', {
          detail: {
            folderId: id,
            reason: archived ? 'archived' : 'unarchived',
            source: 'dashboard-context-menu',
          },
        }));
      }
    }
  
    renderTree();
    emitDashboardRefresh({
      reason: archived ? 'context-archive' : 'context-unarchive',
    });
  
    toast(
      archived ? t('dashMenu.archivedToast', { count }) : t('dashMenu.unarchivedToast', { count }),
      'success'
    );
  }
  
  async function duplicateNote(note) {
    const id = uid();
  
    const copy = {
      ...note,
      id,
      title: t('items.copySuffix', { title: note.title || t('note.untitled') }),
      pinned: false,
      dashboardOrder: Date.now(),
      dashboardPinnedOrder: undefined,
      created: Date.now(),
      updated: Date.now(),
    };
  
    delete copy.body;
    delete copy.bodyMigrated;
  
    state.notes.set(id, copy);
    await store.notes.put(copy);
  
    try {
      const srcEntry = getNoteDoc(note.id);
      await srcEntry.ready;
  
      const dstEntry = getNoteDoc(id);
      await dstEntry.ready;
  
      const body = noteMarkdown(note.id);
  
      if (body) {
        dstEntry.doc.getText('markdown').insert(0, body);
      }
  
      state.searchIndex.set(
        id,
        [
          copy.title || '',
          (copy.tags || []).join(' '),
          body || '',
        ].join(' ').toLowerCase()
      );
    } catch {}
  
    return copy;
  }
  
  async function duplicateNotes(keys) {
    const notes = selectedNotes(selectedItemsFromKeys(keys));
  
    let count = 0;
  
    for (const note of notes) {
      await duplicateNote(note);
      count++;
    }
  
    rebuildWikilinkIndex();
    renderTree();
    emitDashboardRefresh({
      reason: 'context-duplicate',
    });
  
    toast(t('tree.bulk.duplicatedToast', { count }), 'success');
  }
  
  async function moveKeysToFolder(keys) {
    const targetFolderId = await folderPickerPopover({
      title: t('dashMenu.moveItems'),
      keys,
    });
  
    if (targetFolderId === undefined) return;
  
    let moved = 0;
    let skipped = 0;
  
    for (const key of keys) {
      const { kind, id } = parseKey(key);
  
      if (kind === 'note') {
        const note = state.notes.get(id);
        if (!note) continue;
  
        note.folderId = targetFolderId || null;
        note.pinned = false;
        note.updated = Date.now();
  
        await store.notes.put(note);
        moved++;
      }
  
      if (kind === 'folder') {
        const folder = state.folders.get(id);
        if (!folder) continue;
  
        if (
          targetFolderId &&
          (
            targetFolderId === folder.id ||
            folderIsAncestor(folder.id, targetFolderId)
          )
        ) {
          skipped++;
          continue;
        }
  
        folder.parentId = targetFolderId || null;
        folder.updated = Date.now();
  
        await store.folders.put(folder);
        moved++;
      }
    }
  
    if (targetFolderId) {
      state.expandedFolders.add(targetFolderId);
    }
  
    renderTree();
    emitDashboardRefresh({
      reason: 'context-move',
    });
  
    toast(
      skipped
        ? t('tree.movedSkipped', { moved, skipped, count: skipped })
        : t('tree.move.movedToast', { count: moved }),
      skipped ? 'error' : 'success'
    );
  }
  
  function collectDeletePlan(keys) {
    const folderIds = new Set(
      keys
        .map(parseKey)
        .filter((x) => x.kind === 'folder')
        .map((x) => x.id)
    );
  
    const allFolderIds = new Set();
  
    for (const folderId of folderIds) {
      for (const id of collectFolderIdsRecursive(folderId)) {
        allFolderIds.add(id);
      }
    }
  
    const noteIds = new Set(
      keys
        .map(parseKey)
        .filter((x) => x.kind === 'note')
        .map((x) => x.id)
    );
  
    for (const note of state.notes.values()) {
      if (note.folderId && allFolderIds.has(note.folderId)) {
        noteIds.add(note.id);
      }
    }
  
    return {
      noteIds,
      folderIds: allFolderIds,
    };
  }
  
  async function deleteKeys(keys) {
    const directNoteIds = new Set();
    const directFolderIds = new Set();

    for (const key of keys) {
      const { kind, id } = parseKey(key);

      if (kind === 'note' && state.notes.has(id)) {
        directNoteIds.add(id);
      }

      if (kind === 'folder' && state.folders.has(id)) {
        directFolderIds.add(id);
      }
    }

    if (!directNoteIds.size && !directFolderIds.size) return;

    await trashItemsWithUndo({
      noteIds: [...directNoteIds],
      folderIds: [...directFolderIds],
      source: 'dashboard-context-menu',
    });

    clearDashboardSelection({
      sync: false,
    });

    renderTree();

    emitDashboardRefresh({
      reason: 'context-trash',
    });
  }
  
  async function editAppearance(keys) {
    const clean = keys.filter(keyExists);
  
    if (!clean.length) {
      toast(t('tree.bulk.nothingSelected'), 'error');
      return;
    }
  
    const {
      editTreeAppearanceTargets,
    } = await import('./graph.js');
  
    editTreeAppearanceTargets(clean, {
      title: clean.length === 1
        ? t('appearance.title')
        : t('tree.bulk.iconColorForCount', { count: clean.length }),
    });
  }
  
  async function openLinkedEvent(eventId) {
    try {
      const calendar = await import('./calendar.js');
  
      calendar.openCalendarEvent?.(eventId, {
        push: true,
      });
    } catch {
      toast(t('dashMenu.openEventFailed'), 'error');
    }
  }
  
  async function unlinkLinkedEvent(eventId) {
    try {
      const calendar = await import('./calendar.js');
  
      calendar.unlinkEventNote?.(eventId);
      toast(t('dashMenu.eventUnlinked'), 'success');
    } catch {
      toast(t('dashMenu.unlinkEventFailed'), 'error');
    }
  }
  
  async function linkedEventForNote(noteId) {
    try {
      const calendar = await import('./calendar.js');
  
      calendar.hydrateCalendarStateFromVault?.({
        silent: true,
      });
  
      return calendar.calendarEventForNoteId?.(noteId) || null;
    } catch {
      return null;
    }
  }
  
  // ============================================================
  // Menu builders
  // ============================================================
  
  async function buildNoteMenu(note) {
    const key = noteKey(note.id);
    const ev = await linkedEventForNote(note.id);
  
    const items = [
      {
        label: t('tree.menu.open'),
        icon: 'file-text',
        // icon: 'file-text', <-- still possible, but handled centrally
        // danger: true, <-- would give it danger color
        action: () => openNote(note.id),
      },
      {
        label: t('tree.menu.rename'),
        icon: 'pencil',
        action: () => {
          window.dispatchEvent(new CustomEvent('yanta-dashboard-rename-note', {
            detail: {
              noteId: note.id,
            },
          }));
        },
      },
      {
        label: t('tree.menu.iconColor'),
        icon: 'palette',
        action: () => editAppearance([key]),
      },
      {
        label: note.pinned ? t('tree.menu.unpin') : t('tree.menu.pin'),
        icon: note.pinned ? 'pin-off' : 'pin',
        action: () => setPinned([key], !note.pinned),
      },
      'hr',
      {
        label: t('tree.menu.moveToFolder'),
        icon: 'folder-input',
        action: () => moveKeysToFolder([key]),
      },
      {
        label: t('tree.menu.duplicate'),
        icon: 'copy',
        action: () => duplicateNotes([key]),
      },
      {
        label: t('graph.menu.copyWikilink'),
        icon: 'link',
        action: () => copyText(`[[${note.title || t('note.untitled')}]]`, t('graph.wikilinkCopied')),
      },
      {
        label: t('dashMenu.copyNoteId'),
        icon: 'hash',
        action: () => copyText(note.id, t('dashMenu.noteIdCopied')),
      },
      'hr',
      {
        label: note.spaceId ? t('tree.menu.sharedNote') : t('tree.menu.shareNote'),
        icon: 'users',
        action: async () => {
          const { openUnifiedShareModal } = await import('./public-share/public-share-ui.js');
          openUnifiedShareModal({ noteId: note.id });
        },
      },
    ];
  
    if (ev) {
      items.push(
        'hr',
        {
          label: t('dashMenu.openLinkedEvent'),
          icon: 'calendar-clock',
          action: () => openLinkedEvent(ev.id),
        },
        {
          label: t('dashMenu.unlinkEvent'),
          icon: 'calendar-x',
          action: () => unlinkLinkedEvent(ev.id),
        }
      );
    }
  
    items.push(
      'hr',
      {
        label: note.archived ? t('tree.menu.unarchive') : t('tree.menu.archive'),
        icon: note.archived ? 'archive-restore' : 'archive',
        action: () => archiveKeys([key], !note.archived),
      },
      {
        label: t('dashMenu.delete'),
        icon: 'trash',
        danger: true,
        action: () => deleteKeys([key]),
      }
    );
  
    return items;
  }
  
  function buildFolderMenu(folder) {
    const key = folderKey(folder.id);
  
    return [
      {
        label: t('dashMenu.openFolder'),
        icon: 'folder-open',
        action: () => openFolderInDashboard(folder.id, {
          push: true,
        }),
      },
      'hr',
      {
        label: t('tree.menu.newNoteHere'),
        icon: 'file-plus',
        action: () => runCreateAction('note', {
          folderId: folder.id,
          source: 'dashboard-context-menu',
        }),
      },
      {
        label: t('dashMenu.newChecklistHere'),
        icon: 'list-checks',
        action: () => runCreateAction('list', {
          folderId: folder.id,
          source: 'dashboard-context-menu',
        }),
      },
      {
        label: t('dashMenu.newDrawingHere'),
        icon: 'line-squiggle',
        action: () => runCreateAction('drawing', {
          folderId: folder.id,
          source: 'dashboard-context-menu',
        }),
      },
      {
        label: t('tree.menu.newSubFolder'),
        icon: 'folder-plus',
        action: () => runCreateAction('folder', {
          folderId: folder.id,
          source: 'dashboard-context-menu',
        }),
      },
      ...addRecipeMenuItems(folder.id, t('tree.menu.addRecipe')),
      'hr',
      {
        label: t('tree.menu.rename'),
        icon: 'pencil',
        action: () => {
          window.dispatchEvent(new CustomEvent('yanta-dashboard-rename-folder', {
            detail: {
              folderId: folder.id,
            },
          }));
        },
      },
      {
        label: t('tree.menu.iconColor'),
        icon: 'palette',
        action: () => editAppearance([key]),
      },
      {
        label: t('tree.menu.moveToFolder'),
        icon: 'folder-input',
        action: () => moveKeysToFolder([key]),
      },
      {
        label: folder.spaceId ? t('tree.menu.sharedWorkspace') : t('tree.menu.shareFolder'),
        icon: 'users',
        action: async () => {
          const { openUnifiedShareModal } = await import('./public-share/public-share-ui.js');
          openUnifiedShareModal({ folderId: folder.id });
        },
      },
      {
        label: t('dashMenu.selectContents'),
        icon: 'square-check-big',
        action: () => {
          const keys = [key];
  
          for (const folderId of collectFolderIdsRecursive(folder.id)) {
            keys.push(folderKey(folderId));
          }
  
          for (const note of state.notes.values()) {
            if (note.folderId && collectFolderIdsRecursive(folder.id).has(note.folderId)) {
              keys.push(noteKey(note.id));
            }
          }
  
          setDashboardSelectedKeys(keys);
        },
      },
      'hr',
      {
        label: folder.archived ? t('tree.menu.unarchiveFolder') : t('tree.menu.archiveFolder'),
        icon: folder.archived ? 'archive-restore' : 'archive',
        action: () => archiveKeys([key], !folder.archived),
      },
      {
        label: t('dashMenu.deleteFolder'),
        icon: 'trash',
        danger: true,
        action: () => deleteKeys([key]),
      },
    ];
  }
  
  function buildBlankMenu() {
    const folderId = state.dashboardFolderId || null;
    const hasSelection = getDashboardSelectedKeys().length > 0;
  
    const items = [
      // Inside Recipes, adding a recipe is what this folder is for.
      ...addRecipeMenuItems(folderId, t('tree.menu.addRecipe')),
      {
        label: folderId ? t('graph.menu.newNoteInFolder') : t('shareTarget.target.note'),
        icon: 'file-plus',
        action: () => runCreateAction('note', {
          folderId,
          source: 'dashboard-context-menu-empty',
        }),
      },
      {
        label: folderId ? t('dashMenu.newChecklistInFolder') : t('dashMenu.newChecklist'),
        icon: 'list-checks',
        action: () => runCreateAction('list', {
          folderId,
          source: 'dashboard-context-menu-empty',
        }),
      },
      {
        label: folderId ? t('dashMenu.newDrawingInFolder') : t('dashMenu.newDrawing'),
        icon: 'line-squiggle',
        action: () => runCreateAction('drawing', {
          folderId,
          source: 'dashboard-context-menu-empty',
        }),
      },
      {
        label: folderId ? t('dashMenu.newFolderHere') : t('tree.newFolder'),
        icon: 'folder-plus',
        action: () => runCreateAction('folder', {
          folderId,
          source: 'dashboard-context-menu-empty',
        }),
      },
      {
        label: t('shareTarget.target.event'),
        icon: 'calendar-plus',
        action: () => runCreateAction('event', {
          folderId,
          source: 'dashboard-context-menu-empty',
        }),
      },
      'hr',
      {
        label: t('dashMenu.searchNotes'),
        icon: 'search',
        action: () => {
          window.dispatchEvent(new CustomEvent('yanta-expand-sidebar-search'));
        },
      },
      {
        label: t('dashMenu.selectAllVisible'),
        icon: 'square-check-big',
        action: () => selectAllVisibleDashboardItems(),
      },
    ];
  
    if (hasSelection) {
      items.push({
        label: t('tree.bulk.clearSelection'),
        icon: 'x',
        action: () => clearDashboardSelection(),
      });
    }
  
    return items;
  }
  
  function buildBulkMenu(keys) {
    const items = selectedItemsFromKeys(keys);
    const notes = selectedNotes(items);
  
    const anyUnpinned = notes.some((n) => !n.pinned);
    const anyPinned = notes.some((n) => n.pinned);
    const anyArchived = items.some((item) => {
      if (item.kind === 'note') return !!item.note.archived;
      if (item.kind === 'folder') return !!item.folder.archived;
      return false;
    });
  
    return [
      {
        label: t('tree.bulk.selectedHeader', { count: items.length }),
        disabled: true,
        meta: true,
      },
      'hr',
      {
        label: t('tree.menu.iconColor'),
        icon: 'palette',
        action: () => editAppearance(keys),
      },
      {
        label: t('dashMenu.pinSelected'),
        icon: 'pin',
        disabled: !anyUnpinned,
        action: () => setPinned(keys, true),
      },
      {
        label: t('dashMenu.unpinSelected'),
        icon: 'pin-off',
        disabled: !anyPinned,
        action: () => setPinned(keys, false),
      },
      {
        label: t('tree.bulk.moveSelectedToFolder'),
        icon: 'folder-input',
        action: () => moveKeysToFolder(keys),
      },
      {
        label: t('dashMenu.duplicateSelected'),
        icon: 'copy',
        disabled: notes.length === 0,
        action: () => duplicateNotes(keys),
      },
      {
        label: anyArchived ? t('dashMenu.unarchiveSelected') : t('dashMenu.archiveSelected'),
        icon: anyArchived ? 'archive-restore' : 'archive',
        action: () => archiveKeys(keys, !anyArchived),
      },
      'hr',
      {
        label: t('tree.bulk.clearSelection'),
        icon: 'x',
        action: () => clearDashboardSelection(),
      },
      {
        label: t('dashMenu.deleteSelected'),
        icon: 'trash',
        danger: true,
        action: () => deleteKeys(keys),
      },
    ];
  }
  
  // ============================================================
  // Main event handler
  // ============================================================
  
  async function handleDashboardContextMenu(e) {
    if (!dashboardVisible()) return;
  
    const root = dashboardRoot();
    if (!root || !root.contains(e.target)) return;

    // Keep browser context menu inside modals/inputs/menus.
    if (interactiveTarget(e.target)) return;

    // Dashboard widgets bring their own context menus (e.g. RSS items) —
    // this capture-phase handler must not swallow them.
    if (e.target.closest?.('.yanta-dashboard-widgets')) return;
  
    const card = cardFromTarget(e.target);
  
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
  
    if (card) {
      const key = card.dataset.key || '';
  
      if (!keyExists(key)) return;
  
      const selectedKeys = getDashboardSelectedKeys();
  
      if (
        selectedKeys.length > 1 &&
        isDashboardKeySelected(key)
      ) {
        menuAt(e, buildBulkMenu(selectedKeys));
        armContextMenuDragDismiss(key);
        return;
      }
  
      setDashboardSelectedKeys([key]);
  
      const { kind, id } = parseKey(key);
  
      if (kind === 'note') {
        const note = state.notes.get(id);
        if (!note) return;
  
        menuAt(e, await buildNoteMenu(note));
        armContextMenuDragDismiss(key);
        return;
      }
  
      if (kind === 'folder') {
        const folder = state.folders.get(id);
        if (!folder) return;
  
        menuAt(e, buildFolderMenu(folder));
        armContextMenuDragDismiss(key);
        return;
      }
  
      return;
    }
  
    menuAt(e, buildBlankMenu());
  }
  
  export function setupDashboardContextMenu() {
    if (initialized) return;
    initialized = true;

    document.addEventListener('pointerdown', rememberCardPointerDown, {
      capture: true,
      passive: true,
    });
  
    document.addEventListener('contextmenu', (e) => {
      handleDashboardContextMenu(e).catch((err) => {
        console.error('[YANTA Dashboard Context Menu] failed', err);
        toast(t('dashMenu.failed'), 'error');
      });
    }, true);

    window.addEventListener('yanta-close-dashboard-context-menu', () => {
      closeDashboardContextMenuForDrag();
    });
  }
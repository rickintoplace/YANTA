// ============================================================
// YANTA — Shared Create Actions
//
// Single source of truth for:
// - Floating Create
// - Dashboard New menu
// - Sidebar New menu
// ============================================================

import {
  state,
  toast,
} from './core.js';

import { isChatEnabled } from './chat/chat-enabled.js';
import { t } from './i18n/index.js';

import {
  newNote,
  newFolder,
} from './notes.js';

import {
  insertAtCursor,
} from './editor.js';

import {
  getMarkdownText,
} from './yjs.js';

import {
  createDrawingAndInsert,
} from './draw.js';

import {
  openImageModal,
} from './image.js';

import {
  openCalendar,
  openNewCalendarEvent,
} from './calendar.js';

import {
  closeGraph,
} from './graph.js';

import {
  currentFolderForNew,
  showMenu,
} from './tree.js';

import {
  closeMobileSidebar,
} from './mobile-sidebar.js';

export const CREATE_ACTIONS = [
  {
    id: 'capture',
    label: 'Quick capture',
    labelKey: 'floatingCreate.action.capture',
    icon: 'zap',
    resultType: 'capture',
  },
  {
    id: 'folder',
    label: 'New folder',
    labelKey: 'floatingCreate.action.folder',
    icon: 'folder-plus',
    resultType: 'folder',
  },
  {
    id: 'note',
    label: 'New note',
    labelKey: 'floatingCreate.action.note',
    icon: 'file-text',
    resultType: 'note',
  },
  {
    id: 'list',
    label: 'New checklist',
    labelKey: 'floatingCreate.action.list',
    icon: 'list-checks',
    resultType: 'note',
  },
  {
    id: 'drawing',
    label: 'New drawing',
    labelKey: 'floatingCreate.action.drawing',
    icon: 'line-squiggle',
    resultType: 'note',
  },
  {
    id: 'image',
    label: 'New image',
    labelKey: 'floatingCreate.action.image',
    icon: 'image',
    resultType: 'note',
  },
  {
    id: 'recipe',
    label: 'Import recipe',
    labelKey: 'floatingCreate.action.recipe',
    icon: 'chef-hat',
    resultType: 'recipe',
  },
  {
    id: 'event',
    label: 'New event',
    labelKey: 'floatingCreate.action.event',
    icon: 'calendar-plus',
    resultType: 'calendar-event',
  },
  {
    id: 'rss',
    label: 'Open Sources',
    labelKey: 'createActions.openSources',
    icon: 'rss',
    resultType: 'sources',
  },
  /*
    Chat entry omitted while chat is off — see chat/chat-enabled.js. The
    action below stays so a stored shortcut cannot land on a dead id.
  */
  ...(isChatEnabled() ? [{
    id: 'chat',
    label: 'Open Chat',
    labelKey: 'createActions.openChat',
    icon: 'messages-square',
    resultType: 'chat',
  }] : []),
];

export function isGraphVisible() {
  const graph = document.getElementById('graphOverlay');
  return !!graph && graph.hidden === false;
}

export function dashboardSidePaneOpen() {
  return !!document.querySelector('[data-side-pane-host="dashboard"]');
}

export function defaultCreateFolderId({
  folderId,
} = {}) {
  if (folderId !== undefined) {
    return folderId || null;
  }

  if (state.surface === 'dashboard' || dashboardSidePaneOpen()) {
    return state.dashboardFolderId || null;
  }

  return currentFolderForNew?.() || null;
}

async function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

async function closeGraphIfOpen() {
  if (!isGraphVisible()) return;

  try {
    closeGraph();
  } catch {}
}

async function createTextNote(folderId) {
  await closeGraphIfOpen();
  await newNote(folderId || null, 'markdown');

  return {
    id: 'note',
    type: 'note',
    noteId: state.currentNoteId || null,
  };
}

async function createFolder(folderId, {
  source = 'unknown',
} = {}) {
  await closeGraphIfOpen();

  const renameInDashboard =
    state.surface === 'dashboard' ||
    dashboardSidePaneOpen();

  const folder = await newFolder(folderId || null, {
    name: t('tree.newFolder'),
    focusRename: !renameInDashboard,
    source,
  });

  window.dispatchEvent(new CustomEvent('yanta-dashboard-refresh', {
    detail: {
      reason: 'folder-created',
      source: 'create-actions',
      folderId: folderId || null,
      createdFolderId: folder?.id || null,
    },
  }));

  if (renameInDashboard && folder?.id) {
    requestAnimationFrame(() => {
      window.dispatchEvent(new CustomEvent('yanta-dashboard-rename-folder', {
        detail: {
          folderId: folder.id,
        },
      }));
    });
  }

  return {
    id: 'folder',
    type: 'folder',
    folderId: folder?.id || null,
  };
}

async function createListNote(folderId) {
  await closeGraphIfOpen();
  await newNote(folderId || null, 'list');

  await nextFrame();

  const noteId = state.currentNoteId;

  if (!noteId) {
    return {
      id: 'list',
      type: 'note',
      noteId: null,
    };
  }

  try {
    const ytext = getMarkdownText(noteId);

    if (ytext.length === 0) {
      insertAtCursor('- [ ] ');
    }
  } catch {
    insertAtCursor('- [ ] ');
  }

  return {
    id: 'list',
    type: 'note',
    noteId,
  };
}

async function createDrawingNote(folderId) {
  await closeGraphIfOpen();
  await newNote(folderId || null, 'markdown');

  await nextFrame();

  await createDrawingAndInsert();

  return {
    id: 'drawing',
    type: 'note',
    noteId: state.currentNoteId || null,
  };
}

async function createImageNote(folderId) {
  await closeGraphIfOpen();
  await newNote(folderId || null, 'markdown');

  await nextFrame();

  openImageModal();

  return {
    id: 'image',
    type: 'note',
    noteId: state.currentNoteId || null,
  };
}

async function createCalendarEvent() {
  await closeGraphIfOpen();

  if (state.surface !== 'calendar') {
    openCalendar({
      push: true,
    });

    await nextFrame();
    await nextFrame();
  }

  openNewCalendarEvent();

  return {
    id: 'event',
    type: 'calendar-event',
  };
}

async function openSourcesAction() {
  await closeGraphIfOpen();

  window.dispatchEvent(new CustomEvent('yanta-open-rss-fullscreen'));

  return {
    id: 'rss',
    type: 'sources',
  };
}

async function openChatAction() {
  await closeGraphIfOpen();

  // Lazy import: Chat (inkl. Matrix-SDK-Pfad) gehört nicht ins Haupt-Bundle.
  const { openChat } = await import('./chat/chat-ui.js');

  await openChat({
    push: true,
  });

  return {
    id: 'chat',
    type: 'chat',
  };
}

export async function runCreateAction(actionId, {
  folderId,
  source = 'unknown',
} = {}) {
  const targetFolderId = defaultCreateFolderId({
    folderId,
  });

  try {
    if (actionId === 'capture') {
      const { openQuickCapture } = await import('./journal.js');

      openQuickCapture({ source });

      return {
        id: 'capture',
        type: 'capture',
      };
    }

    if (actionId === 'folder') {
      return await createFolder(targetFolderId, {
        source,
      });
    }

    if (actionId === 'note') {
      return await createTextNote(targetFolderId);
    }

    if (actionId === 'list') {
      return await createListNote(targetFolderId);
    }

    if (actionId === 'drawing') {
      return await createDrawingNote(targetFolderId);
    }

    if (actionId === 'image') {
      return await createImageNote(targetFolderId);
    }

    if (actionId === 'event') {
      return await createCalendarEvent();
    }

    if (actionId === 'recipe') {
      const { openRecipeImport } = await import('./recipes/recipe-sheet.js');
      openRecipeImport();
      return { id: 'recipe', type: 'recipe' };
    }

    if (actionId === 'rss') {
      return await openSourcesAction();
    }

    if (actionId === 'chat') {
      if (!isChatEnabled()) return null;
      return await openChatAction();
    }

    if (actionId === 'ai') {
      window.dispatchEvent(new CustomEvent('yanta-open-ai-assistant'));

      return {
        id: 'ai',
        type: 'assistant',
      };
    }

    throw new Error(`Unknown create action: ${actionId}`);
  } catch (err) {
    console.error('[YANTA Create Actions] failed', {
      actionId,
      source,
      err,
    });

    toast(t('createActions.failed'), 'error');

    throw err;
  }
}

export function openCreateMenu(anchor, {
  folderId,
  source = 'menu',
  closeMobile = false,
  align = 'start',
  onAfterAction = null,
} = {}) {
  if (!anchor) return;

  const rect = anchor.getBoundingClientRect();

  const x = align === 'end'
    ? rect.right
    : rect.left;

  showMenu(
    x,
    rect.bottom + 6,
    CREATE_ACTIONS.map((action) => ({
      label: t(action.labelKey),
      icon: action.icon,
      action: async () => {
        const result = await runCreateAction(action.id, {
          folderId,
          source,
        });

        if (closeMobile) {
          closeMobileSidebar();
        }

        await onAfterAction?.(result);

        return result;
      },
    })),
    {
      align,
    }
  );
}
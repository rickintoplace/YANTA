// ============================================================
// YANTA — Native inline Excalidraw integration.
// Editor surface: editable.
// Preview surface: read-only view mode with pan/zoom, no write UI.
// Supports:
// - persisted resize via explicit resize handle
// - note wikilinks inside drawings
// - drag/drop notes from tree into drawing
// - yanta-note:// links on Excalidraw elements
// - note preview popover from drawing elements
// - drawing thumbnails for Image/Drawings library
// ============================================================

import {
  uid,
  state,
  toast,
  escapeHtml,
  escapeAttr,
  downloadBlob,
  safeFilename,
  store,
  lucide,
  debounce,
  safeCssColor,
  structuredCloneSafe,
} from './core.js';

import {
  loadReact,
  loadExcalidraw,
  currentExcalidrawTheme,
} from './draw-runtime.js';

import {
  bindDrawSelectionMenu,
  destroyDrawSelectionMenu,
} from './draw-selection-menu.js';

import {
  cleanAppState,
  createDrawingSceneWriter,
  runDrawingApiUpdateWithoutSaving,
  sanitizeElementsForPersist,
} from './draw-scene-sync.js';

import { layerSortedElements } from './layers/layers-order.js';
import { isSlideFrameElement } from './slides/slides-model.js';
import { openRecord, sealRecord } from './lock/at-rest.js';
import { menuTopSection, watchExcalidrawContextMenus } from './menu-position.js';

import { cloudFetchExcalidrawLibrary } from './cloud/cloud-api.js';
import { t } from './i18n/index.js';
import { insertAtCursor } from './editor.js';
import { openNote } from './notes.js';
import { renderPreview } from './markdown.js';
import { inlineTextEdit, inlineConfirm } from './inline-ui.js';
import { showMenu } from './tree.js';

import {
  getNoteDoc,
  isNoteDocLoaded,
  retainNoteDoc,
  unloadNoteDoc,
  getDrawing,
  getDrawingLayers,
  findDrawing,
  setDrawing,
  updateDrawingMeta,
  deleteDrawing,
  listDrawingsForNote,
  listAllDrawings,
  normalizeDrawingScene,
  noteMarkdown,
} from './yjs.js';

import {
  pushOverlayState,
  closeTopOverlay,
  isOverlayState,
  registerOverlayRoute,
} from './overlay-history.js';

let modal = null;
let host = null;
let titleEl = null;
let reactRoot = null;

let active = {
  noteId: null,
  drawingId: null,
  api: null,
  unobserve: null,
};

let injectedCss = false;
let activeEmbedCloseBound = false;
let drawOverlayRegistered = false;

function drawFullscreenIsOpen() {
  return !!modal && modal.hidden === false && !!active.drawingId;
}

function registerDrawOverlayRoute() {
  if (drawOverlayRegistered) return;

  drawOverlayRegistered = true;

  registerOverlayRoute('draw-fullscreen', {
    open: ({ data, state } = {}) => {
      const drawingId =
        data?.drawingId ||
        state?.drawingId ||
        '';

      const noteId =
        data?.noteId ||
        state?.noteId ||
        undefined;

      if (!drawingId) return;

      return openDrawModal(drawingId, noteId, {
        fromHistory: true,
        transition: false,
      });
    },

    close: () => {
      return closeDrawModal({
        fromHistory: true,
        transition: true,
      });
    },

    isOpen: drawFullscreenIsOpen,
  });
}

const inlineRoots = new WeakMap();
const inlineApis = new WeakMap();
const thumbnailCache = new Map();

export function getDrawingApiForEmbed(embed) {
  return embed ? inlineApis.get(embed) || null : null;
}


export function getActiveDrawingApi() {
  return active.api || null;
}

/**
 * The fullscreen stage's Excalidraw API, but only if it is showing exactly
 * this drawing.
 *
 * Callers need to know *which* drawing the stage owns. Without that they fall
 * back to the inline embed's instance, which is a different editor with its
 * own — empty — selection: the reason "Add selection as step" reported
 * "select something first" while something was plainly selected on the
 * fullscreen board.
 */
export function getActiveDrawingApiFor(noteId, drawingId) {
  if (!active.api || !drawingId) return null;
  if (active.drawingId !== drawingId) return null;
  if (noteId && active.noteId !== noteId) return null;

  return active.api;
}

export function getActiveDrawingHost() {
  return (
    host?.querySelector?.('.yanta-draw-fullscreen-host') ||
    host ||
    null
  );
}

function dispatchDrawApiReadyDeferred(detail) {
  /*
    Excalidraw calls excalidrawAPI while its class component can still be
    completing mount. Dispatching app-level listeners synchronously can cause
    those listeners to call api.updateScene(), which triggers React warnings:
      "Can't call setState on a component that is not yet mounted."
      
    Defer one frame so consumers receive a mounted, measurable API.
  */
  requestAnimationFrame(() => {
    window.dispatchEvent(new CustomEvent('yanta-draw-api-ready', {
      detail,
    }));
  });
}

const DRAW_LIBRARY_SETTINGS_KEY = 'drawLibraryItems.v1';

/*
  Side map { itemId: { name, url, addedAt } } tracking which imported
  Excalidraw library each item came from. Kept separate from the library
  items themselves because Excalidraw round-trips items through its own
  schema and would drop unknown fields — this survives that.
*/
const DRAW_LIBRARY_SOURCES_KEY = 'drawLibrarySources.v1';

/*
  Excalidraw's FONT_FAMILY.Nunito ("Normal"). Hard-coded on purpose: importing
  the constant would pull the whole Excalidraw bundle into the main chunk, and
  the number is part of the persisted .excalidraw scene format, so it is as
  stable as the file format itself.

  Why not Excalifont: YANTA drawings end up in notes, exports and slideshows,
  where the hand-drawn face is markedly harder to read than a plain sans.
*/
const DRAW_DEFAULT_FONT_FAMILY = 6;

const DRAW_TOOL_LOCK_SETTINGS_KEY = 'drawToolLock.v1';

/*
  "Keep selected tool active after drawing", on by default — drawing five
  arrows in a row should not mean picking the arrow tool five times.

  Excalidraw keeps this in appState.activeTool, which YANTA deliberately does
  not persist with the scene (see cleanAppState — persisting the active tool
  causes toolbar flicker on reload). So the preference lives here instead and
  applies to every drawing.
*/
let drawToolLock = true;

const saveDrawToolLockDebounced = debounce(async () => {
  try {
    await store.settings.set(DRAW_TOOL_LOCK_SETTINGS_KEY, drawToolLock);
  } catch {}
}, 300);

async function loadDrawToolLockFromSettings() {
  try {
    const stored = await store.settings.get(DRAW_TOOL_LOCK_SETTINGS_KEY);
    if (typeof stored === 'boolean') drawToolLock = stored;
  } catch {}
}

/** Mirrors the user's toolbar lock toggle back into the stored preference. */
function rememberDrawToolLock(locked) {
  if (typeof locked !== 'boolean' || locked === drawToolLock) return;

  drawToolLock = locked;
  saveDrawToolLockDebounced();
}

/** Applies YANTA's drawing defaults on top of a scene's own appState. */
function withDrawingDefaults(appState = {}) {
  const next = { ...appState };

  if (next.currentItemFontFamily == null) {
    next.currentItemFontFamily = DRAW_DEFAULT_FONT_FAMILY;
  }

  next.activeTool = {
    type: 'selection',
    ...(next.activeTool || {}),
    locked: drawToolLock,
  };

  return next;
}

const DRAW_MOBILE_MQ = window.matchMedia?.('(pointer: coarse), (max-width: 760px)');

function isMobileDrawUx() {
  return !!DRAW_MOBILE_MQ?.matches;
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

function prefersReducedMotion() {
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  } catch {
    return false;
  }
}

function drawTransitionName(drawingId) {
  return `draw-${String(drawingId || '').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

function drawSelector(drawingId) {
  try {
    return `.yanta-draw-embed[data-draw-id="${CSS.escape(drawingId)}"]`;
  } catch {
    return `.yanta-draw-embed[data-draw-id="${String(drawingId).replace(/"/g, '\\"')}"]`;
  }
}

function findInlineDrawEmbed(drawingId) {
  if (!drawingId) return null;

  const nodes = [...document.querySelectorAll(drawSelector(drawingId))];

  if (!nodes.length) return null;

  // Bevorzugt sichtbare Editor-Embeds, weil die meistens die Quelle sind.
  return (
    nodes.find((node) => {
      if (!node.isConnected) return false;
      const r = node.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && node.classList.contains('editor-surface');
    }) ||
    nodes.find((node) => {
      if (!node.isConnected) return false;
      const r = node.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }) ||
    nodes[0]
  );
}

function clearDrawingViewTransitionNames(drawingId, except = null) {
  if (!drawingId) return;

  const name = drawTransitionName(drawingId);

  const candidates = [
    ...document.querySelectorAll(drawSelector(drawingId)),
    ...document.querySelectorAll('.yanta-draw-fullscreen-host'),
  ];

  for (const node of candidates) {
    if (!node || node === except) continue;

    if (node.style.viewTransitionName === name) {
      node.style.viewTransitionName = '';
    }

    if (node.dataset?.yantaDrawVtName === name) {
      node.style.viewTransitionName = '';
      node.style.contain = '';
      delete node.dataset.yantaDrawVtName;
    }
  }
}

function markDrawingTransitionElement(node, name) {
  if (!node || !name) return null;

  const token = {
    node,
    oldViewTransitionName: node.style.viewTransitionName || '',
    oldContain: node.style.contain || '',
    name,
  };

  node.style.viewTransitionName = name;
  node.style.contain = 'layout paint';
  node.dataset.yantaDrawVtName = name;

  return token;
}

function restoreDrawingTransitionElement(token) {
  if (!token?.node) return;

  const node = token.node;

  // Wichtig:
  // Wenn vorher schon derselbe draw-* Name stale gesetzt war, NICHT wiederherstellen.
  // Genau das erzeugt sonst später duplicate view-transition-name.
  node.style.viewTransitionName =
    token.oldViewTransitionName === token.name
      ? ''
      : token.oldViewTransitionName;

  node.style.contain = token.oldContain || '';

  if (node.dataset?.yantaDrawVtName === token.name) {
    delete node.dataset.yantaDrawVtName;
  }
}

async function withDrawingViewTransition(drawingId, mutate, {
  source = null,
  targetGetter = null,
} = {}) {
  if (
    !drawingId ||
    !document.startViewTransition ||
    prefersReducedMotion()
  ) {
    await mutate?.();
    return;
  }

  const name = drawTransitionName(drawingId);

  // Vor jedem neuen Transition-Versuch stale Namen aufräumen.
  clearDrawingViewTransitionNames(drawingId);

  const sourceEl = source || findInlineDrawEmbed(drawingId);
  const sourceToken = sourceEl
    ? markDrawingTransitionElement(sourceEl, name)
    : null;

  let targetToken = null;
  let mutatePromise = null;
  let mutateError = null;

  let vt = null;

  try {
    /*
      Wichtig:
      Die update-callback von startViewTransition MUSS synchron/kurz bleiben.
      Nicht awaiten. Keine nextFrame() darin. Keine langen React-/Import-Promises.
    */
    vt = document.startViewTransition(() => {
      try {
        const result = mutate?.();

        if (result && typeof result.then === 'function') {
          mutatePromise = result.catch((err) => {
            mutateError = err;
            console.warn('[YANTA Draw] async transition mutation failed', err);
          });
        }
      } catch (err) {
        mutateError = err;
        console.warn('[YANTA Draw] transition mutation failed', err);
      }

      /*
        Kritisch:
        Beim Öffnen des Fullscreens bleibt das Inline-Embed im DOM.
        Für den NEUEN Snapshot darf aber nur das Target den Namen haben.
      */
      if (sourceEl?.isConnected) {
        sourceEl.style.viewTransitionName = '';
        sourceEl.style.contain = sourceToken?.oldContain || '';

        if (sourceEl.dataset?.yantaDrawVtName === name) {
          delete sourceEl.dataset.yantaDrawVtName;
        }
      }

      const targetEl = targetGetter?.() || null;

      if (targetEl) {
        clearDrawingViewTransitionNames(drawingId, targetEl);
        targetToken = markDrawingTransitionElement(targetEl, name);
      }
    });

    /*
      Alle Transition-Promises defensiv schlucken.
      Browser können ready/updateCallbackDone/finished unterschiedlich rejecten,
      z.B. bei Timeout, duplicate names, user navigation, display changes.
    */
    await Promise.allSettled([
      vt.ready,
      vt.updateCallbackDone,
      vt.finished,
    ].filter(Boolean));

    if (mutatePromise) {
      await mutatePromise.catch(() => {});
    }

    if (mutateError) {
      throw mutateError;
    }
  } catch (err) {
    console.warn('[YANTA Draw] view transition skipped', err);

    /*
      Fallback nur ausführen, wenn mutate noch nicht gestartet wurde.
      Wenn mutatePromise existiert, lief mutate bereits.
    */
    if (!mutatePromise) {
      await mutate?.();
    }
  } finally {
    restoreDrawingTransitionElement(sourceToken);
    restoreDrawingTransitionElement(targetToken);

    // Finale Sicherheit: niemals draw-* transition names im DOM liegen lassen.
    clearDrawingViewTransitionNames(drawingId);
  }
}

/*
  The live canvas mounts underneath whatever the embed showed before (its
  static card), so swapping a card for the editor never flashes empty: the
  card goes once Excalidraw has painted (see dropEmbedCardSoon).
*/
function ensureInlineReactMount(inlineHost) {
  let mount = inlineHost.querySelector(':scope > .yanta-draw-react-mount');

  if (!mount) {
    [...inlineHost.children].forEach((child) => {
      if (!child.classList.contains('yanta-draw-card')) child.remove();
    });

    mount = document.createElement('div');
    mount.className = 'yanta-draw-react-mount';

    inlineHost.prepend(mount);
  }

  return mount;
}

function dropEmbedCardSoon(inlineHost) {
  setTimeout(() => {
    if (!inlineRoots.has(inlineHost)) return;
    inlineHost.querySelector(':scope > .yanta-draw-card')?.remove();
    inlineHost.closest('.yanta-draw-embed')?.classList.remove('is-card', 'is-card-fluid');
  }, 90);
}

let drawLibraryItems = [];
let drawLibrarySources = {};
let drawLibraryLoaded = false;

const saveDrawLibraryItemsDebounced = debounce(async () => {
  try {
    await store.settings.set(DRAW_LIBRARY_SETTINGS_KEY, drawLibraryItems);
  } catch {}
}, 250);

const saveDrawLibrarySourcesDebounced = debounce(async () => {
  try {
    await store.settings.set(DRAW_LIBRARY_SOURCES_KEY, drawLibrarySources);
  } catch {}
}, 250);

/*
  Prunes source entries whose library item no longer exists (e.g. the user
  deleted it in the Excalidraw panel). Keeps the side map from growing stale.
*/
function pruneDrawLibrarySources() {
  const liveIds = new Set(drawLibraryItems.map((item) => String(item.id)));
  let changed = false;

  for (const id of Object.keys(drawLibrarySources)) {
    if (!liveIds.has(id)) {
      delete drawLibrarySources[id];
      changed = true;
    }
  }

  if (changed) saveDrawLibrarySourcesDebounced();
}

function normalizeDrawLibraryItem(item, index = 0) {
  if (!item) return null;

  /*
    Two on-disk shapes exist:
      - v2 (.excalidrawlib version 2): item is { elements: [...], id, name, ... }
      - v1 (version 1): item IS a bare array of elements ([el, el, ...]).
    Excalidraw's own restoreLibraryItems handles both; we must too, or every
    v1 library imports as "no items".
  */
  const elements = Array.isArray(item)
    ? item
    : Array.isArray(item.elements)
      ? item.elements
      : Array.isArray(item.libraryItems)
        ? item.libraryItems
        : [];

  if (!elements.length) return null;

  // For v1 there is no wrapper object to carry metadata.
  const meta = Array.isArray(item) ? {} : item;

  const id = String(meta.id || meta.name || `lib-${index}-${uid()}`);

  const firstText = elements.find((el) =>
    typeof el?.text === 'string' && el.text.trim()
  )?.text?.trim();

  return {
    ...structuredCloneSafe(meta),
    id,
    status: meta.status || 'published',
    created: meta.created || Date.now(),
    name: meta.name || firstText || `Library item ${index + 1}`,
    elements: structuredCloneSafe(elements),
    files: structuredCloneSafe(meta.files || {}),
  };
}

function normalizeDrawLibraryItems(items = []) {
  return (Array.isArray(items) ? items : [])
    .map((item, i) => normalizeDrawLibraryItem(item, i))
    .filter(Boolean);
}

function libraryItemsFromChangePayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.libraryItems)) return payload.libraryItems;
  if (Array.isArray(payload?.items)) return payload.items;
  return [];
}

async function loadDrawLibraryItemsFromSettings() {
  if (drawLibraryLoaded) return drawLibraryItems;

  drawLibraryLoaded = true;

  try {
    drawLibraryItems = normalizeDrawLibraryItems(
      await store.settings.get(DRAW_LIBRARY_SETTINGS_KEY, [])
    );
  } catch {
    drawLibraryItems = [];
  }

  try {
    const sources = await store.settings.get(DRAW_LIBRARY_SOURCES_KEY, {});
    drawLibrarySources = sources && typeof sources === 'object' ? sources : {};
  } catch {
    drawLibrarySources = {};
  }

  pruneDrawLibrarySources();

  window.dispatchEvent(new CustomEvent('yanta-draw-library-updated'));

  return drawLibraryItems;
}

function persistDrawLibraryItems(payload) {
  const items = normalizeDrawLibraryItems(libraryItemsFromChangePayload(payload));

  drawLibraryItems = items;
  saveDrawLibraryItemsDebounced();
  pruneDrawLibrarySources();

  window.dispatchEvent(new CustomEvent('yanta-draw-library-updated', {
    detail: { items: listDrawLibraryItems() },
  }));
}

/*
  Derives a human-readable library name from a libraries.excalidraw.com URL,
  e.g. ".../youritjang/stick-figures.excalidrawlib" -> "Stick Figures".
*/
export function excalidrawLibraryNameFromUrl(rawUrl) {
  return libraryNameFromUrl(rawUrl);
}

/*
  Return URL for Excalidraw's "Browse Libraries" flow. A DEDICATED path (not
  "/") is deliberate: libraries.excalidraw.com redirects back to
  <returnUrl>#addLibrary=<url>. If the return URL were the app root, a browser
  reusing the already-open YANTA tab could perform a same-document hash
  navigation — which, depending on PWA launch handling, may deliver neither a
  hashchange nor a launchQueue entry (deep link silently lost). A distinct
  path forces a real cross-document navigation, so the app always boots and
  the boot capture in main.js reliably picks the deep link up.
*/
function excalidrawLibraryReturnUrl() {
  return `${location.origin}/add-library`;
}

function libraryNameFromUrl(rawUrl) {
  try {
    const { pathname } = new URL(rawUrl);
    const slug = pathname
      .split('/')
      .pop()
      .replace(/\.excalidrawlib$/i, '');

    const words = decodeURIComponent(slug)
      .replace(/[-_]+/g, ' ')
      .trim();

    if (!words) return 'Excalidraw Library';

    return words.replace(/\b\w/g, (c) => c.toUpperCase());
  } catch {
    return 'Excalidraw Library';
  }
}

/*
  Imports an Excalidraw library (.excalidrawlib) from its URL into the Personal
  Library. Fetched via the YANTA Cloud proxy (CSP + privacy). New items are
  merged (deduped by id) and tagged with their source library so the image
  modal and Chat sticker picker can group them.

  An optional `confirm({ sourceName, count })` hook runs after the library is
  fetched (so it can show the real name/count) and before anything is stored;
  returning a falsy value cancels the import.

  Returns { added, total, sourceName, cancelled }.
*/
export async function importExcalidrawLibraryFromUrl(rawUrl, { confirm } = {}) {
  const url = String(rawUrl || '').trim();
  if (!url) throw new Error('Missing library URL.');

  await loadDrawLibraryItemsFromSettings();

  const payload = await cloudFetchExcalidrawLibrary(url);

  const rawItems = Array.isArray(payload?.libraryItems)
    ? payload.libraryItems
    : Array.isArray(payload?.library)
      ? payload.library
      : [];

  const incoming = normalizeDrawLibraryItems(rawItems);
  if (!incoming.length) throw new Error('This library has no items.');

  const sourceName = libraryNameFromUrl(url);

  if (typeof confirm === 'function') {
    const ok = await confirm({ sourceName, count: incoming.length });
    if (!ok) {
      return { added: 0, total: incoming.length, sourceName, cancelled: true };
    }
  }

  const existingIds = new Set(drawLibraryItems.map((item) => String(item.id)));

  let added = 0;

  for (const item of incoming) {
    // Stable id keeps re-imports idempotent while still allowing distinct
    // libraries that happen to reuse plain ids to coexist.
    const id = existingIds.has(String(item.id))
      ? `${item.id}-${uid()}`
      : String(item.id);

    const tagged = { ...item, id };

    drawLibraryItems = [...drawLibraryItems, tagged];
    existingIds.add(id);

    drawLibrarySources[id] = {
      name: sourceName,
      url,
      addedAt: Date.now(),
    };

    added += 1;
  }

  saveDrawLibraryItemsDebounced();
  saveDrawLibrarySourcesDebounced();

  window.dispatchEvent(new CustomEvent('yanta-draw-library-updated', {
    detail: { items: listDrawLibraryItems() },
  }));

  return {
    added,
    total: incoming.length,
    sourceName,
    cancelled: false,
  };
}

/**
 * Source library metadata ({ name, url } | null) for a library item id.
 */
export function drawLibrarySourceForItem(itemId) {
  const source = drawLibrarySources[String(itemId)];
  return source ? { ...source } : null;
}

/**
 * Groups the Personal Library into sections: one per imported source library,
 * plus a leading "own drawings" group for hand-made items (source === null).
 * Returns [{ key, name, url, items }].
 */
export function listDrawLibraryGroups() {
  const own = { key: '', name: '', url: '', items: [] };
  const bySource = new Map();

  for (const item of listDrawLibraryItems()) {
    const source = drawLibrarySources[String(item.id)];

    if (!source) {
      own.items.push(item);
      continue;
    }

    const key = source.url || source.name;

    if (!bySource.has(key)) {
      bySource.set(key, {
        key,
        name: source.name || 'Library',
        url: source.url || '',
        items: [],
      });
    }

    bySource.get(key).items.push(item);
  }

  const groups = [];
  if (own.items.length) groups.push(own);
  groups.push(...bySource.values());

  return groups;
}

function excalidrawLibraryInitialData(extra = {}) {
  return {
    ...extra,
    libraryItems: drawLibraryItems,
  };
}

export function listDrawLibraryItems() {
  return normalizeDrawLibraryItems(drawLibraryItems).map(structuredCloneSafe);
}

/**
 * Like listDrawLibraryItems(), but loads the persisted library first.
 * Required for consumers (e.g. Chat stickers) that run before any
 * drawing UI touched the library this session.
 */
export async function listDrawLibraryItemsAsync() {
  await loadDrawLibraryItemsFromSettings();
  return listDrawLibraryItems();
}

export async function insertDrawLibraryItemIntoCurrent(itemId) {
  if (!state.currentNoteId) {
    toast(t('draw.openNoteFirst'), 'error');
    return;
  }

  await loadDrawLibraryItemsFromSettings();

  const item = drawLibraryItems.find((x) => String(x.id) === String(itemId));

  if (!item) {
    toast(t('draw.libraryItemNotFound'), 'error');
    return;
  }

  const drawingId = uid();

  const elements = structuredCloneSafe(item.elements || []).map((el, i) => ({
    ...el,
    id: uid(),
    x: Number(el.x || 0) + 40,
    y: Number(el.y || 0) + 40,
    version: 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    updated: Date.now() + i,
    isDeleted: false,
    selected: false,
  }));

  setDrawing(state.currentNoteId, drawingId, {
    id: drawingId,
    title: item.name || t('draw.libraryDrawing'),
    canvas: { width: 760, height: 420 },
    elements,
    appState: {},
    files: structuredCloneSafe(item.files || {}),
  }, 'draw-library-insert');

  insertAtCursor(`\n\ndraw://${drawingId}\n\n`);

  toast(t('draw.libraryItemInserted'), 'success');

  window.dispatchEvent(new CustomEvent('yanta-drawing-updated', {
    detail: { noteId: state.currentNoteId, drawingId },
  }));
}

export async function drawLibraryItemThumbnailUrl(itemId) {
  await loadDrawLibraryItemsFromSettings();

  const key = `lib:${itemId}`;
  const cached = thumbnailCache.get(key);
  if (cached) return cached;

  const item = drawLibraryItems.find((x) => String(x.id) === String(itemId));
  if (!item) return '';

  try {
    const { exportToSvg } = await loadExcalidraw();

    const svg = await exportToSvg({
      elements: item.elements || [],
      appState: {
        exportBackground: true,
        viewBackgroundColor:
          currentExcalidrawTheme() === 'dark' ? '#121212' : '#ffffff',
      },
      files: item.files || {},

      // In-app thumbnail — see the note in renderSlideSvgString.
      skipInliningFonts: true,
    });

    svg.setAttribute('width', '360');
    svg.setAttribute('height', '220');

    const data = new XMLSerializer().serializeToString(svg);
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data)}`;

    thumbnailCache.set(key, url);
    return url;
  } catch {
    return '';
  }
}

/**
 * Exports a Personal Library item as a transparent PNG blob.
 * Used by Chat to send library drawings as stickers.
 */
export async function drawLibraryItemPngBlob(itemId, {
  maxSize = 512,
} = {}) {
  await loadDrawLibraryItemsFromSettings();

  const item = drawLibraryItems.find((x) => String(x.id) === String(itemId));
  if (!item) return null;

  const { exportToBlob } = await loadExcalidraw();

  if (typeof exportToBlob !== 'function') {
    throw new Error('Excalidraw exportToBlob is not available.');
  }

  return exportToBlob({
    elements: item.elements || [],
    appState: {
      // Transparent background: stickers float over chat bubbles.
      exportBackground: false,
    },
    files: item.files || {},
    mimeType: 'image/png',
    exportPadding: 12,
    maxWidthOrHeight: Math.max(64, Number(maxSize) || 512),
  });
}

function unmountInlineHost(inlineHost, { keepCard = false } = {}) {
  if (!inlineHost) return;

  const existing = inlineRoots.get(inlineHost);

  if (existing) {
    try {
      existing.unmount();
    } catch {}
    inlineRoots.delete(inlineHost);
  }

  const embed = inlineHost.closest('.yanta-draw-embed');
  if (embed) inlineApis.delete(embed);

  if (keepCard) {
    inlineHost.querySelector(':scope > .yanta-draw-react-mount')?.remove();
    embed?.classList.add('is-card');
  }
}

/** Everything an embed holds goes with it: its editor, watchers and doc pin. */
function unmountDrawEmbeds(root = document) {
  const embeds = root.matches?.('.yanta-draw-embed')
    ? [root]
    : [...root.querySelectorAll?.('.yanta-draw-embed') || []];

  for (const embed of embeds) {
    releaseEmbed(embed);
    unmountInlineHost(embed.querySelector('.yanta-draw-inline-host'));
  }
}

function injectDrawCss() {
  if (injectedCss) return;
  injectedCss = true;

  const style = document.createElement('style');
  style.id = 'yanta-draw-runtime-css';
  style.textContent = `
.yanta-draw-modal {
  position: fixed;
  inset: 0;
  z-index: 220;
  background: rgba(0,0,0,0.62);
  display: flex;
  flex-direction: column;
  animation: fade-in 0.12s ease;
}

.yanta-draw-modal[hidden] {
  display: none !important;
}

.yanta-draw-head {
  height: 48px;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev);
}

.yanta-draw-title {
  font-weight: 700;
  font-size: 14px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.yanta-draw-body {
  flex: 1 1 auto;
  min-height: 0;
  height: calc(100vh - 48px);
  background: var(--bg);
  position: relative;
  display: flex;
}

.yanta-draw-fullscreen-host {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  width: 100%;
  height: 100%;
  position: relative;
}

.yanta-draw-fullscreen-host .excalidraw {
  width: 100%;
  height: 100%;
}

.yanta-draw-body .excalidraw,
.yanta-draw-inline-host .excalidraw {
  --color-primary: var(--accent);
  --color-primary-darker: var(--accent);
  --color-primary-darkest: var(--accent);
  width: 100%;
  height: 100%;
}

.yanta-draw-embed {
  margin: 10px 0;
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
  background: var(--bg-elev);
  box-shadow: 0 1px 0 rgba(255,255,255,0.02) inset;
  display: flex;
  flex-direction: column;

  width: 100%;
  max-width: 100%;
  min-width: 0;
}

.yanta-draw-embed.missing {
  border-style: dashed;
}

.yanta-draw-embed.missing .yanta-draw-inline-host {
  height: auto !important;
}

.yanta-draw-embed.missing .yanta-draw-resize-handle {
  display: none;
}

.yanta-draw-embed-head {
  min-height: 38px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px 6px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev-2);
}

.yanta-draw-embed-icon {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
  background: rgba(110,168,254,0.10);
  flex: 0 0 auto;
}

.yanta-draw-embed-title {
  min-width: 0;
  flex: 1;
  font-size: 13px;
  font-weight: 700;
  color: var(--text);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: text;
}

.yanta-draw-embed-meta {
  font-size: 11px;
  color: var(--text-faint);
  margin-left: 6px;
  white-space: nowrap;
  display: none;
}

.yanta-draw-embed-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
  opacity: 1;
  transition: opacity 0.12s ease;
}

.yanta-draw-embed-actions .icon-btn {
  width: 26px;
  height: 26px;
}

.yanta-draw-inline-host {
  width: 100%;
  height: 420px;
  min-height: 180px;
  max-height: 5000px;
  background: var(--bg);
  overflow: hidden;
  position: relative;
}

.yanta-draw-react-mount {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.yanta-draw-is-resizing,
.yanta-draw-is-resizing * {
  cursor: ns-resize !important;
  user-select: none !important;
  -webkit-user-select: none !important;
}

/* The card: a picture of the drawing, one tap away from the editor. */
.yanta-draw-card {
  all: unset;
  box-sizing: border-box;
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  background: var(--bg);
  overflow: hidden;
  -webkit-tap-highlight-color: transparent;
}

.yanta-draw-card-img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}

.yanta-draw-card.is-empty .yanta-draw-card-img,
.yanta-draw-card-img:not([src]) {
  display: none;
}

.yanta-draw-card-hint {
  position: absolute;
  right: 10px;
  bottom: 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-elev) 90%, transparent);
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
  box-shadow: 0 6px 18px rgba(0,0,0,0.12);
  opacity: 0;
  transform: translateY(4px);
  transition: opacity 0.16s ease, transform 0.16s ease;
  pointer-events: none;
}

.yanta-draw-card:hover .yanta-draw-card-hint,
.yanta-draw-card:focus-visible .yanta-draw-card-hint,
.yanta-draw-card.is-empty .yanta-draw-card-hint {
  opacity: 1;
  transform: none;
}

.yanta-draw-card.is-empty .yanta-draw-card-hint {
  position: static;
  font-size: 13px;
  padding: 9px 14px;
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 35%, var(--border));
}

.yanta-draw-card:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

/* Phones and the reading pane: the card takes the drawing's own shape. */
.yanta-draw-embed.is-card-fluid .yanta-draw-inline-host {
  height: auto !important;
  min-height: 0;
}

.yanta-draw-embed.is-card-fluid .yanta-draw-card {
  position: relative;
  inset: auto;
  min-height: 120px;
}

.yanta-draw-embed.is-card-fluid .yanta-draw-card-img {
  width: 100%;
  height: auto;
  max-height: min(var(--yanta-draw-card-max-h, 420px), 62vh);
}

.yanta-draw-embed.is-card-fluid .yanta-draw-resize-handle {
  display: none;
}

.yanta-draw-present-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  margin-right: 2px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--border));
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  color: var(--accent);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.yanta-draw-present-btn:hover {
  background: color-mix(in srgb, var(--accent) 20%, transparent);
}

.yanta-draw-present-btn[hidden] {
  display: none !important;
}

@media (pointer: coarse), (max-width: 760px) {
  .yanta-draw-embed-actions .icon-btn {
    width: 34px;
    height: 34px;
  }

  .yanta-draw-present-btn {
    height: 32px;
  }

  .yanta-draw-card-hint {
    opacity: 1;
    transform: none;
  }
}

/* Preview: keine Excalidraw-Write-UI, aber Canvas bleibt pointerfähig für Pan/Zoom. */
.yanta-draw-embed.preview-surface:not(.is-live-edit) .excalidraw .App-toolbar,
.yanta-draw-embed.preview-surface:not(.is-live-edit) .excalidraw .FixedSideContainer,
.yanta-draw-embed.preview-surface:not(.is-live-edit) .excalidraw .HintViewer,
.yanta-draw-embed.preview-surface:not(.is-live-edit) .excalidraw .help-icon,
.yanta-draw-embed.preview-surface:not(.is-live-edit) .excalidraw .layer-ui__wrapper__top-right,
.yanta-draw-embed.preview-surface:not(.is-live-edit) .excalidraw .layer-ui__wrapper__footer-right,
.yanta-draw-embed.preview-surface:not(.is-live-edit) .excalidraw .layer-ui__wrapper__footer-left,
.yanta-draw-embed.preview-surface:not(.is-live-edit) .excalidraw .Island,
.yanta-draw-embed.preview-surface:not(.is-live-edit) .excalidraw .App-menu,
.yanta-draw-embed.preview-surface:not(.is-live-edit) .excalidraw .Stack_vertical {
  display: none !important;
  pointer-events: none !important;
}

/* Reading pane on a computer: actions appear on hover. Touch has no hover. */
@media (hover: hover) {
  .yanta-draw-embed.preview-surface:not(:hover):not(:focus-within):not(.is-active) .yanta-draw-embed-actions {
    opacity: 0;
  }
}

/* Editor-only explicit resize handle */
.yanta-draw-resize-handle {
  height: 12px;
  flex: 0 0 auto;
  border-top: 1px solid var(--border);
  background:
    linear-gradient(90deg, transparent, var(--border), transparent) center/60px 1px no-repeat,
    var(--bg-elev-2);
  cursor: ns-resize;
}

.yanta-draw-embed.preview-surface .yanta-draw-resize-handle {
  display: none;
}

.yanta-draw-resize-handle:hover {
  background:
    linear-gradient(90deg, transparent, var(--accent), transparent) center/70px 2px no-repeat,
    rgba(110,168,254,0.08);
}

.yanta-draw-missing-body {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 120px;
  height: 100%;
  padding: 18px;
  color: var(--text-faint);
  font-size: 13px;
  text-align: center;
  background: var(--bg);
}

.yanta-draw-links {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 7px 10px;
  border-top: 1px solid var(--border);
  background: var(--bg-elev);
  min-height: 34px;
}

.yanta-draw-links:empty {
  display: none;
}

.yanta-draw-link-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-elev-2);
  color: var(--accent);
  font-size: 11px;
  cursor: pointer;
  max-width: 240px;
}

.yanta-draw-link-pill:hover {
  border-color: var(--accent);
  background: rgba(110,168,254,0.10);
}

.yanta-draw-link-pill.missing {
  color: var(--text-faint);
  border-style: dashed;
}

.yanta-draw-link-pill span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.yanta-draw-editor-embed.is-selected .yanta-draw-embed {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.yanta-draw-editor-embed {
  display: block;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  margin: 8px 0;
}

/* Note picker */
.yanta-draw-note-picker {
  position: fixed;
  z-index: 260;
  inset: 0;
  background: rgba(0,0,0,0.42);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 12vh;
}

.yanta-draw-note-picker-card {
  width: min(520px, calc(100vw - 24px));
  max-height: 70vh;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: var(--shadow);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.yanta-draw-note-picker-head {
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  gap: 8px;
}

.yanta-draw-note-picker-head strong {
  flex: 1;
}

.yanta-draw-note-picker-search {
  margin: 10px 12px 8px;
}

.yanta-draw-note-picker-list {
  overflow: auto;
  padding: 4px 8px 10px;
}

.yanta-draw-note-picker-item {
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--text);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  cursor: pointer;
  text-align: left;
}

.yanta-draw-note-picker-item:hover,
.yanta-draw-note-picker-item.active {
  background: var(--bg-elev-2);
  color: var(--accent);
}

.yanta-draw-note-picker-meta {
  margin-left: auto;
  color: var(--text-faint);
  font-size: 11px;
}

/* Native Excalidraw context menu extension */
.yanta-excalidraw-context-separator {
  height: 1px;
  margin: 5px 6px;
  background: var(--border);
  opacity: 0.8;
}

.yanta-excalidraw-context-item {
  width: 100%;
  min-width: 180px;
  border: 0;
  background: transparent;
  color: var(--text);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 7px;
  cursor: pointer;
  text-align: left;
  font-size: 13px;
  font-family: var(--font);
}

.yanta-excalidraw-context-item:hover {
  background: var(--bg-elev-2);
}

.yanta-excalidraw-context-item.danger {
  color: var(--red);
}

/* [[...]] autocomplete while editing Excalidraw text */
.yanta-draw-autocomplete {
  position: fixed;
  z-index: 320;
  min-width: 240px;
  max-width: min(420px, calc(100vw - 20px));
  max-height: 280px;
  overflow: auto;
  padding: 4px;
  background: var(--bg-elev-3);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow);
  animation: fade-in 0.08s ease;
}

.yanta-draw-autocomplete[hidden] {
  display: none !important;
}

.yanta-draw-autocomplete-item {
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--text);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 7px;
  cursor: pointer;
  text-align: left;
  font-size: 13px;
}

.yanta-draw-autocomplete-item:hover,
.yanta-draw-autocomplete-item.active {
  background: var(--bg-elev-2);
  color: var(--accent);
}

.yanta-draw-autocomplete-item .meta {
  margin-left: auto;
  color: var(--text-faint);
  font-size: 11px;
}

/* Drawing note preview popover */
.yanta-draw-note-preview {
  position: fixed;
  z-index: 980;
  width: min(620px, calc(100vw - 24px));
  max-height: min(72vh, 720px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 18px 50px rgba(0,0,0,0.42);
  animation: fade-in 0.12s ease;
}

.yanta-draw-note-preview[hidden] {
  display: none !important;
}

.yanta-draw-note-preview.is-dragging {
  user-select: none;
}

.yanta-draw-note-preview-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev-2);
  cursor: move;
  touch-action: none;
}

.yanta-draw-note-preview-head button,
.yanta-draw-note-preview-head a,
.yanta-draw-note-preview-head input,
.yanta-draw-note-preview-head textarea,
.yanta-draw-note-preview-head select {
  cursor: pointer;
}

.yanta-draw-note-preview-title {
  min-width: 0;
  flex: 1;
  font-weight: 700;
  color: var(--text);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  pointer-events: none;
}

.yanta-draw-note-preview-body {
  padding: 18px 20px 26px;
  overflow: auto;
  background: var(--bg);
}

.yanta-draw-note-preview-body .preview {
  max-width: none;
  margin: 0;
  font-size: 14px;
  line-height: 1.65;
}

.yanta-draw-note-preview-body .preview .yanta-draw-embed {
  margin: 12px 0;
}

.yanta-draw-note-preview-body .backlinks,
.yanta-draw-note-preview-body .pv-outline {
  display: none !important;
}

/*
  Der normale Wiki-Hover-Tooltip muss über dem Drawing-Note-Preview liegen,
  sonst wird er vom Popover verdeckt.
*/
body > .hover-preview {
  z-index: 1200 !important;
}
/* ============================================================
   Drawing fullscreen toolbar — modern responsive
   ============================================================ */

.yanta-draw-head {
  container-type: inline-size;
}

.yanta-draw-head-btn {
  flex: 0 0 auto;
  min-width: 0;
}

.yanta-draw-head-btn.is-active {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elev));
}

.yanta-draw-btn-label {
  display: inline;
}

.yanta-draw-title {
  flex: 1 1 auto;
  min-width: 0;
  cursor: text;
}

@container (max-width: 560px) {
  .yanta-draw-head {
    gap: 6px;
  }

  .yanta-draw-head-btn {
    width: 40px;
    height: 40px;
    padding: 0 !important;
    justify-content: center;
  }

  .yanta-draw-btn-label {
    display: none !important;
  }

  .yanta-draw-title {
    font-size: 13px;
  }
}

@media (max-width: 760px) {
  .yanta-draw-modal {
    inset: 0;
    background: var(--bg);
  }

  .yanta-draw-head {
    min-height: 52px;
    height: auto;
    gap: 6px;

    padding:
      max(6px, env(safe-area-inset-top))
      max(8px, env(safe-area-inset-right))
      6px
      max(8px, env(safe-area-inset-left));

    border-bottom: 1px solid var(--border);
  }

  .yanta-draw-head-btn {
    width: 40px;
    height: 40px;
    padding: 0 !important;
    justify-content: center;
  }

  .yanta-draw-btn-label {
    display: none !important;
  }

  .yanta-draw-title {
    font-size: 13px;
    font-weight: 850;
  }

  .yanta-draw-body {
    height: auto;
    flex: 1 1 auto;
    min-height: 0;
  }

  .yanta-draw-fullscreen-host {
    height: 100%;
    min-height: 0;
  }
}
/* Drawing export menu must appear above fullscreen drawing modal */
.ctx-menu.yanta-draw-export-menu {
  z-index: 420 !important;
  min-width: 180px;
}

.ctx-menu.yanta-draw-export-menu button {
  min-height: 34px;
}

@media (max-width: 760px) {
  .ctx-menu.yanta-draw-export-menu {
    z-index: 1000 !important;
    min-width: 190px;
  }

  .ctx-menu.yanta-draw-export-menu button {
    min-height: 42px;
    font-size: 14px;
  }
}
  `;

  document.head.append(style);
}

function liveDrawingElements(drawingOrElements) {
  const elements = Array.isArray(drawingOrElements)
    ? drawingOrElements
    : drawingOrElements?.elements || [];

  return elements.filter((el) =>
    el &&
    typeof el === 'object' &&
    el.isDeleted !== true
  );
}

function canvasSizeOf(drawing) {
  const w = parseInt(drawing?.canvas?.width ?? 760, 10);
  const h = parseInt(drawing?.canvas?.height ?? 420, 10);

  return {
    width: Math.max(240, Math.min(5000, Number.isFinite(w) ? w : 760)),
    height: Math.max(180, Math.min(5000, Number.isFinite(h) ? h : 420)),
  };
}

function drawingWidthMode(drawing) {
  return drawing?.widthMode === 'wide' || drawing?.wide === true
    ? 'wide'
    : 'normal';
}

function initialDataForDrawing(drawing, extra = {}) {
  const { appState: extraAppState, ...restExtra } = extra || {};

  // A drawing that never stored a view (imported, made by the AI, synced
  // from an older version) opens on its content instead of on empty paper.
  const neverViewed = !Number.isFinite(Number(drawing?.appState?.scrollX));

  return {
    elements: drawing?.elements || [],
    files: drawing?.files || {},
    scrollToContent: neverViewed && liveDrawingElements(drawing).length > 0,
    ...restExtra,

    appState: withDrawingDefaults(
      extraAppState || cleanAppState(drawing?.appState || {})
    ),
  };
}

function noteLink(noteId) {
  return `yanta-note://${noteId}`;
}

function noteIdFromLink(link = '') {
  const s = String(link || '').trim();

  if (s.startsWith('yanta-note://')) return s.slice('yanta-note://'.length);
  if (s.startsWith('#note=')) return decodeURIComponent(s.slice('#note='.length));

  return null;
}

function noteByWikiTarget(target) {
  const key = String(target || '').trim().toLowerCase();
  if (!key) return null;

  return [...state.notes.values()].find((n) =>
    (n.title || '').trim().toLowerCase() === key
  ) || null;
}

function wikiDataForNote(note, alias = null) {
  if (!note) return null;

  return {
    noteId: note.id,
    target: note.title || 'Untitled',
    alias: alias || null,
    href: noteLink(note.id),
    updated: Date.now(),
  };
}

function noteIdFromElement(el) {
  const linkId = noteIdFromLink(el?.link);
  if (linkId && state.notes.has(linkId)) return linkId;

  return null;
}

function wikiTargetFromElement(el) {
  const linkId = noteIdFromLink(el?.link);

  if (linkId && state.notes.has(linkId)) {
    return state.notes.get(linkId)?.title || null;
  }

  // customData nur noch als aktiv behandeln, wenn der Excalidraw-Link
  // selbst noch existiert. Wenn der User den Link löscht, ist customData stale.
  const custom = el?.customData?.yanta?.wikilink;

  if (linkId && custom?.target) {
    return custom.target;
  }

  return null;
}

function extractWikiTargetsFromScene(scene = {}) {
  const elements = Array.isArray(scene.elements) ? scene.elements : [];
  const found = new Map();

  for (const el of elements) {
    if (!el || typeof el !== 'object' || el.isDeleted) continue;

    const customTarget = wikiTargetFromElement(el);
    if (customTarget) {
      found.set(customTarget.trim().toLowerCase(), customTarget.trim());
    }

    const linkNoteId = noteIdFromLink(el.link);
    if (linkNoteId && state.notes.has(linkNoteId)) {
      const n = state.notes.get(linkNoteId);
      const title = n.title || 'Untitled';
      found.set(title.toLowerCase(), title);
    }

    for (const target of wikiMarkupTargetsFromElement(el)) {
      found.set(target.toLowerCase(), target);
    }
  }

  return [...found.values()];
}

function wikiMarkupTargetsFromElement(el) {
  if (!el || typeof el !== 'object') return [];

  // Wichtig: current text/rawText bevorzugen. originalText nur als Fallback,
  // sonst bleiben alte Referenzen hängen.
  const sources = [];

  if (typeof el.text === 'string') sources.push(el.text);
  if (typeof el.rawText === 'string' && el.rawText !== el.text) sources.push(el.rawText);

  if (!sources.length && typeof el.originalText === 'string') {
    sources.push(el.originalText);
  }

  const out = [];
  const seen = new Set();

  for (const text of sources) {
    const re = /\[\[([^\]|\n]+)(?:\|[^\]\n]+)?\]\]/g;
    let m;

    while ((m = re.exec(text)) !== null) {
      const target = m[1].trim();
      const key = target.toLowerCase();

      if (target && !seen.has(key)) {
        seen.add(key);
        out.push(target);
      }
    }
  }

  return out;
}

function elementHasWikiMarkup(el) {
  return wikiMarkupTargetsFromElement(el).length > 0;
}

function cleanStaleElementWikiData(el) {
  if (!el?.customData?.yanta?.wikilink) return el;

  // Wikilink ist nur aktiv, wenn entweder:
  // - der Excalidraw-Link noch ein yanta-note:// ist
  // - oder sichtbarer/aktueller Text noch [[...]] enthält.
  const hasActiveYantaLink = !!noteIdFromLink(el.link);
  const hasActiveWikiText = elementHasWikiMarkup(el);

  if (hasActiveYantaLink || hasActiveWikiText) return el;

  const customData = structuredCloneSafe(el.customData || {});

  delete customData.yanta.wikilink;

  if (customData.yanta && Object.keys(customData.yanta).length === 0) {
    delete customData.yanta;
  }

  return {
    ...el,
    customData,
  };
}

function cleanStaleSceneWikiData(elements = []) {
  return (Array.isArray(elements) ? elements : []).map(cleanStaleElementWikiData);
}

function updateEmbedHeader(embed, drawing) {
  const title = embed.querySelector('[data-draw-title]');
  if (title) title.textContent = drawing?.title || t('draw.untitled');

  // "Present" only where there is something to present: a drawing with slides.
  const present = embed.querySelector('[data-draw-action="present"]');
  if (present) {
    const slides = (drawing?.slides || []).filter((slide) => slide && !slide.hidden);
    present.hidden = !slides.length;
  }

  embed.querySelector('[data-draw-action="more"]')?.toggleAttribute('disabled', !drawing);
  embed.querySelector('[data-draw-action="fullscreen"]')?.toggleAttribute('disabled', !drawing);
}

function applyCanvasSize(embed, drawing) {
  const inlineHost = embed.querySelector('.yanta-draw-inline-host');
  if (!inlineHost || !drawing) return;

  const { height } = canvasSizeOf(drawing);
  const wide = drawingWidthMode(drawing) === 'wide';

  // Default: Drawing füllt nur die normale Textspalte.
  // Wide mode: CSS bricht es aus der Textspalte heraus.
  embed.style.width = '100%';
  embed.style.maxWidth = '100%';

  embed.classList.toggle('is-wide', wide);

  // Für Editor-Widget-Wrapper ebenfalls markieren.
  const editorWrap = embed.closest('.yanta-draw-editor-embed');
  if (editorWrap) {
    editorWrap.classList.toggle('is-wide', wide);
  }

  inlineHost.style.height = height + 'px';
}

function renderLinkPills(host, targets) {
  host.replaceChildren();

  for (const target of targets) {
    const note = noteByWikiTarget(target);

    const btn = document.createElement('button');
    btn.className = 'yanta-draw-link-pill' + (note ? '' : ' missing');
    btn.type = 'button';
    btn.title = note ? t('draw.linkPill.preview', { target }) : t('draw.linkPill.create', { target });
    btn.innerHTML = `${lucide(note ? 'link' : 'file-plus', 12)} <span>${escapeHtml(target)}</span>`;

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();

      if (note) showNotePreview(note.id, e.clientX, e.clientY);
      else {
        window.dispatchEvent(new CustomEvent('yanta-follow-wiki', {
          detail: { target },
        }));
      }
    });

    host.append(btn);
  }
}

async function resolveDrawingRefAsync(drawingId, preferredNoteId = state.currentNoteId) {
  let hit = findDrawing(drawingId, preferredNoteId);
  if (hit) return hit;

  // Almost always the drawing lives in the note that shows it, whose doc
  // may simply not have finished loading yet.
  if (preferredNoteId && state.notes.has(preferredNoteId)) {
    await whenDocReady(preferredNoteId);

    hit = findDrawing(drawingId, preferredNoteId);
    if (hit) return hit;
  }

  // A draw:// reference to a drawing that lives in another note.
  for (const noteId of state.notes.keys()) {
    if (noteId === preferredNoteId) continue;

    const loaded = isNoteDocLoaded(noteId);
    await whenDocReady(noteId);

    try {
      const d = getDrawing(noteId, drawingId);
      if (d) return { noteId, drawingId, drawing: d };
    } catch {}

    // Do not leave every note's doc in memory behind a failed search (same
    // guards as the semantic indexer: nothing else may hold it by now).
    if (
      !loaded &&
      noteId !== state.currentNoteId &&
      !state.liveShares?.has?.(noteId) &&
      !window.yantaSync2?.engine?.noteObservers?.has?.(noteId)
    ) {
      unloadNoteDoc(noteId);
    }
  }

  return null;
}

/** Waits for a note doc's stored state, but never forever (a doc that fails to load). */
function whenDocReady(noteId, timeoutMs = 4000) {
  let timer = 0;

  return Promise.race([
    Promise.resolve(getNoteDoc(noteId).ready).catch(() => {}),
    new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
  ]).finally(() => clearTimeout(timer));
}

function sceneCoordsForClient(api, container, clientX, clientY) {
  // Excalidraw API bevorzugen, falls verfügbar.
  try {
    if (api?.screenToSceneCoords) {
      const p = api.screenToSceneCoords({ clientX, clientY });

      if (
        p &&
        Number.isFinite(Number(p.x)) &&
        Number.isFinite(Number(p.y))
      ) {
        return {
          x: Number(p.x),
          y: Number(p.y),
        };
      }

      // Kompatibilitätsfallback für Builds, die { x, y } erwarten.
      const p2 = api.screenToSceneCoords({ x: clientX, y: clientY });

      if (
        p2 &&
        Number.isFinite(Number(p2.x)) &&
        Number.isFinite(Number(p2.y))
      ) {
        return {
          x: Number(p2.x),
          y: Number(p2.y),
        };
      }
    }
  } catch {}

  /*
    Fallback:
    Wichtig: appState.offsetLeft/offsetTop NICHT zusätzlich zu rect.left/top
    abziehen. Bei Inline-Embeds entspricht offsetLeft/Top oft bereits der
    Canvas-Position; doppeltes Abziehen verschiebt Drops nach oben links.
  */
  const rect =
    container.querySelector?.('.excalidraw')?.getBoundingClientRect?.() ||
    container.getBoundingClientRect();

  const appState = api?.getAppState?.() || {};
  const zoom = Number(appState.zoom?.value ?? appState.zoom ?? 1) || 1;
  const scrollX = Number(appState.scrollX || 0);
  const scrollY = Number(appState.scrollY || 0);

  return {
    x: (clientX - rect.left) / zoom - scrollX,
    y: (clientY - rect.top) / zoom - scrollY,
  };
}

function elementBounds(el) {
  const x = Number(el?.x || 0);
  const y = Number(el?.y || 0);
  const w = Number(el?.width || 0);
  const h = Number(el?.height || 0);

  return {
    x1: Math.min(x, x + w),
    y1: Math.min(y, y + h),
    x2: Math.max(x, x + w),
    y2: Math.max(y, y + h),
  };
}

function pointInElementApprox(el, x, y, pad = 8) {
  if (!el || el.isDeleted) return false;

  const ex = Number(el.x || 0);
  const ey = Number(el.y || 0);
  const w = Math.max(1, Math.abs(Number(el.width || 0)));
  const h = Math.max(1, Math.abs(Number(el.height || 0)));
  const angle = Number(el.angle || 0);

  // Unrotated fallback / quick path.
  if (!angle) {
    const b = elementBounds(el);

    return (
      x >= b.x1 - pad &&
      x <= b.x2 + pad &&
      y >= b.y1 - pad &&
      y <= b.y2 + pad
    );
  }

  // Rotate point back into element-local coordinates around center.
  const cx = ex + w / 2;
  const cy = ey + h / 2;

  const dx = x - cx;
  const dy = y - cy;

  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);

  const localX = dx * cos - dy * sin + w / 2;
  const localY = dx * sin + dy * cos + h / 2;

  return (
    localX >= -pad &&
    localX <= w + pad &&
    localY >= -pad &&
    localY <= h + pad
  );
}

function elementAt(api, x, y) {
  const elements =
    api?.getSceneElementsIncludingDeleted?.() ||
    api?.getSceneElements?.() ||
    [];

  // Topmost first.
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];

    if (!el || el.isDeleted) continue;
    if (el.locked) continue;

    if (pointInElementApprox(el, x, y, 8)) {
      return el;
    }
  }

  return null;
}

function makeFallbackTextElement(text, x, y, linkedNoteId = null) {
  const id = uid();
  const seed = Math.floor(Math.random() * 2 ** 31);
  const versionNonce = Math.floor(Math.random() * 2 ** 31);
  const theme = currentExcalidrawTheme();

  const fontSize = 22;
  const width = Math.max(120, Math.min(560, text.length * 11));
  const height = 34;

  return {
    id,
    type: 'text',
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: theme === 'dark' ? '#f8f9fa' : '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed,
    version: 1,
    versionNonce,
    isDeleted: false,
    boundElements: null,
    updated: Date.now(),
    link: linkedNoteId ? noteLink(linkedNoteId) : null,
    locked: false,

    text,
    rawText: text,
    originalText: text,
    fontSize,
    fontFamily: 5,
    textAlign: 'left',
    verticalAlign: 'top',
    baseline: 24,
    containerId: null,
    lineHeight: 1.25,
    customData: {},
  };
}

function patchElementWithWikiLink(el, note, {
  forceText = false,
  preserveText = false,
} = {}) {
  if (!el || !note) return el;

  const title = note.title || 'Untitled';
  const wikiText = `[[${title}]]`;

  const next = {
    ...el,
    link: noteLink(note.id),
    customData: {
      ...(el.customData || {}),
      yanta: {
        ...(el.customData?.yanta || {}),
        wikilink: wikiDataForNote(note),
      },
    },
    version: (el.version || 1) + 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    updated: Date.now(),
  };

  if (forceText && !preserveText) {
    next.text = wikiText;
    next.rawText = wikiText;
    next.originalText = wikiText;
    next.width = Math.max(el.width || 120, Math.min(560, wikiText.length * 11));
    next.height = Math.max(el.height || 34, 34);
  }

  return next;
}

function stripWikiMarkupFromText(text) {
  return String(text || '').replace(
    /\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g,
    (_full, target, alias) => (alias || target || '').trim()
  );
}

function unlinkElementFromWiki(el) {
  if (!el) return el;

  const customData = structuredCloneSafe(el.customData || {});

  if (customData.yanta?.wikilink) {
    delete customData.yanta.wikilink;
  }

  if (customData.yanta && Object.keys(customData.yanta).length === 0) {
    delete customData.yanta;
  }

  const next = {
    ...el,
    link: noteIdFromLink(el.link) ? null : el.link,
    customData,
    version: (el.version || 1) + 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    updated: Date.now(),
  };

  // Wenn der Wikilink als Text eingefügt wurde, auch die sichtbare
  // Markdown-Syntax entfernen: [[Note]] -> Note, [[Note|Alias]] -> Alias.
  if (el.type === 'text') {
    const source =
      typeof el.text === 'string'
        ? el.text
        : typeof el.rawText === 'string'
          ? el.rawText
          : typeof el.originalText === 'string'
            ? el.originalText
            : '';

    const plain = stripWikiMarkupFromText(source);

    next.text = plain;
    next.rawText = plain;
    next.originalText = plain;
    next.width = Math.max(80, Math.min(900, plain.length * 11 || 120));
    next.height = Math.max(el.height || 34, 34);
  }

  return next;
}

function addFilesToExcalidrawApi(api, files = {}) {
  if (!api?.addFiles || !files) return;

  const list = Array.isArray(files)
    ? files
    : Object.values(files);

  const clean = list.filter(Boolean);

  if (!clean.length) return;

  try {
    api.addFiles(clean);
  } catch {}
}

/**
 * Apply persisted/remote Drawing content to an existing Excalidraw instance.
 *
 * Important:
 * We intentionally do NOT replay persisted appState here. appState contains
 * volatile UI state such as activeTool, selectedElementIds, editingElement, etc.
 * Replaying it is what causes tool-button flicker / wrong active-tool display.
 */
function applyPersistedDrawingToApi(api, drawing) {
  if (!api || !drawing) return false;

  // During an active slideshow, slide frames are intentionally hidden
  // (opacity 0, locked). Re-applying the persisted scene would restore their
  // original opacity and make them reappear mid-presentation. Preserve the
  // live hidden state for slide-frame elements in that case.
  const slideshowActive =
    document.body.classList.contains('yanta-slideshow-active');

  let elements = drawing.elements || [];

  if (slideshowActive) {
    let liveById = null;
    try {
      const live =
        api.getSceneElementsIncludingDeleted?.() ||
        api.getSceneElements?.() ||
        [];
      liveById = new Map(live.map((el) => [el.id, el]));
    } catch {}

    if (liveById) {
      elements = elements.map((el) => {
        const live = liveById.get(el?.id);
        // A slide frame currently hidden for presentation stays hidden.
        if (live && live.opacity === 0 && live.locked === true) {
          return {
            ...el,
            opacity: 0,
            locked: true,
          };
        }
        return el;
      });
    }
  }

  return runDrawingApiUpdateWithoutSaving(api, () => {
    addFilesToExcalidrawApi(api, drawing.files);
    api.updateScene({
      elements,
      files: drawing.files || {},
    });
  });
}

/**
 * Reads the scene from a mounted Excalidraw instance.
 *
 * An *empty* result is treated as "no answer", not as "the drawing is empty":
 * a torn-down instance reports zero elements, and deleting everything by hand
 * does not — Excalidraw keeps deleted elements as tombstones, so a real clear
 * still comes back as a non-empty array. Without this, closing a note right
 * after an edit flushed an empty scene over the whole drawing.
 */
function readElementsFromApi(api, fallbacks = []) {
  try {
    const elements =
      api?.getSceneElementsIncludingDeleted?.() ||
      api?.getSceneElements?.();

    if (Array.isArray(elements) && elements.length) return elements;
  } catch {}

  for (const fallback of fallbacks) {
    if (Array.isArray(fallback) && fallback.length) return fallback;
  }

  return [];
}

function readAppStateFromApi(api, fallback = {}) {
  try {
    const appState = api?.getAppState?.();

    if (appState && typeof appState === 'object') {
      return appState;
    }
  } catch {}

  return fallback && typeof fallback === 'object' ? fallback : {};
}

function readFilesFromApi(api, fallback = {}) {
  try {
    const files = api?.getFiles?.();

    if (files && typeof files === 'object') {
      return files;
    }
  } catch {}

  return fallback && typeof fallback === 'object' ? fallback : {};
}

function buildPersistedDrawingSceneFromApi(api, {
  drawingId,
  previous = {},
  fallback = {},
  live = null,
} = {}) {
  const base = previous || fallback || {};

  /*
    Order of trust: the mounted instance, then the last onChange payload (the
    freshest data that definitely came from a live editor), then what is
    already stored.
  */
  const elements = readElementsFromApi(api, [
    live?.elements,
    base.elements,
    fallback.elements,
  ]);

  const appState = readAppStateFromApi(api, base.appState || fallback.appState || {});
  const files = readFilesFromApi(api, base.files || fallback.files || {});

  return {
    id: drawingId,
    title: base.title || fallback.title || 'Drawing',
    canvas: base.canvas || fallback.canvas || { width: 760, height: 420 },

    /*
      Sanitize first: a running build step hides elements by setting opacity 0
      on the live scene, and that must never reach the document — otherwise an
      onChange landing outside the suppression window saves them as invisible
      and they are gone for good.
    */
    elements: cleanStaleSceneWikiData(sanitizeElementsForPersist(elements)),
    appState: cleanAppState(appState),
    files,
  };
}

/**
 * Re-establishes layer stacking after a change that reordered the scene.
 *
 * Excalidraw's own "send backward" / "bring to front" reorder the flat element
 * array with no notion of layers. Layer order has to win, or an element from a
 * lower layer can end up covering a higher one. Sorting is stable, so the
 * user's ordering *inside* a layer — which is what those actions really mean —
 * is preserved.
 *
 * Cost: skipped outright for drawings with fewer than two layers (nearly all
 * of them) and while a stroke is in progress, so the hot path stays free.
 */
function enforceLayerOrder(api, noteId, drawingId, elements, appState) {
  if (!api || appState?.cursorButton === 'down') return;

  const layers = getDrawingLayers(noteId, drawingId);
  if (layers.length < 2) return;

  const sorted = layerSortedElements(elements, layers);
  if (!sorted) return;

  /*
    Written without suppression on purpose: this IS a user-intended change to
    the scene (they asked for a z-order change), so it must be persisted like
    any other edit — the surface's own onChange picks it up.
  */
  try {
    api.updateScene({ elements: sorted });
  } catch (err) {
    console.warn('[YANTA Draw] layer reorder failed', err);
  }
}

/**
 * Creates the autosave for one mounted Excalidraw surface.
 *
 * The surface only has to forward onChange into `writer.note()` and route
 * foreign Yjs writes through `writer` — scheduling, coalescing and the
 * never-lose-a-stroke guarantees live in draw-scene-sync.js.
 */
function createSurfaceSceneWriter({
  noteId,
  drawingId,
  getApi,
  baseline,
  onPersisted = null,
}) {
  return createDrawingSceneWriter({
    noteId,
    drawingId,
    getApi,
    baseline,
    onPersisted,

    buildScene: (api, { live } = {}) => buildPersistedDrawingSceneFromApi(api, {
      drawingId,
      previous: getDrawing(noteId, drawingId) || baseline,
      fallback: baseline,
      live,
    }),
  });
}

/**
 * Reacts to a Yjs write on this drawing that did not come from this surface.
 *
 * Returns the scene to apply, or null when the surface must keep what it has.
 */
function foreignDrawingSceneToApply(writer, noteId, drawingId) {
  /*
    Local strokes that are still only inside this Excalidraw instance must
    never be replaced by a scene that was built without them. Writing them
    out here would re-enter Yjs mid-transaction, so the flush is deferred by
    one task — the resulting update is what the other surfaces then adopt.
  */
  if (writer.isDirty()) {
    writer.flushSoon();
    return null;
  }

  const next = getDrawing(noteId, drawingId);

  if (!next || writer.matchesScene(next)) return null;

  // Baseline first: the onChange that updateScene() echoes back must be
  // recognised as "nothing new" instead of scheduling a pointless write.
  writer.adopt(next);

  return next;
}

function noteVisualColor(note) {
  return safeCssColor(note?.color) ||
    (note?.type === 'list' ? '#a78bfa' : '#6ea8fe');
}

function noteVisualIcon(note) {
  return note?.icon || (note?.type === 'list' ? 'list' : 'file');
}

function svgToDataUrl(svg) {
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}

function lucideDataUrl(name, color, size = 24) {
  let svg = lucide(name || 'file', size);

  // SVG soll im Excalidraw-Image die Note-Farbe nutzen.
  svg = svg.replace(
    /<svg /,
    `<svg color="${escapeAttr(color)}" `
  );

  return svgToDataUrl(svg);
}

function makeLinkedElementData(note) {
  return {
    link: noteLink(note.id),
    customData: {
      yanta: {
        wikilink: wikiDataForNote(note),
      },
    },
  };
}

function makeRectElement({
  id = uid(),
  x,
  y,
  width,
  height,
  strokeColor,
  backgroundColor,
  opacity = 18,
  groupIds = [],
  note = null,
}) {
  const linked = note ? makeLinkedElementData(note) : {};

  return {
    id,
    type: 'rectangle',
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor,
    backgroundColor,
    fillStyle: 'solid',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity,
    groupIds,
    frameId: null,
    roundness: { type: 3 },
    seed: Math.floor(Math.random() * 2 ** 31),
    version: 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    isDeleted: false,
    boundElements: null,
    updated: Date.now(),
    locked: false,
    ...linked,
  };
}

function makeImageElement({
  id = uid(),
  fileId,
  x,
  y,
  width,
  height,
  groupIds = [],
}) {
  return {
    id,
    type: 'image',
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: 'transparent',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    groupIds,
    frameId: null,
    roundness: null,
    seed: Math.floor(Math.random() * 2 ** 31),
    version: 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    isDeleted: false,
    boundElements: null,
    updated: Date.now(),
    locked: false,
    fileId,
    scale: [1, 1],
    status: 'saved',
    link: null,
    customData: {},
  };
}

function makeLinkedTitleElement({
  note,
  text,
  x,
  y,
  width,
  color,
  groupIds = [],
}) {
  const el = makeFallbackTextElement(text, x, y, null);

  return {
    ...el,
    text,
    rawText: text,
    originalText: text,
    width,
    height: 30,
    fontSize: 20,
    strokeColor: color,
    textAlign: 'left',
    verticalAlign: 'top',
    groupIds,

    // Wichtig: Text selbst ist NICHT verlinkt.
    link: null,
    customData: {},
  };
}

async function makeNoteCardElements(note, x, y) {
  const title = note.title || 'Untitled';
  const color = noteVisualColor(note);
  const icon = noteVisualIcon(note);

  const groupId = uid();
  const fileId = uid();

  const cardW = Math.max(180, Math.min(420, title.length * 12 + 86));
  const cardH = 58;

  const iconSize = 22;

  const iconFile = {
    id: fileId,
    dataURL: lucideDataUrl(icon, color, 24),
    mimeType: 'image/svg+xml',
    created: Date.now(),
    lastRetrieved: Date.now(),
  };

  const card = makeRectElement({
    x,
    y,
    width: cardW,
    height: cardH,
    strokeColor: color,
    backgroundColor: color,
    opacity: 16,
    groupIds: [groupId],
    note,
  });

  const iconEl = makeImageElement({
    fileId,
    x: x + 16,
    y: y + 18,
    width: iconSize,
    height: iconSize,
    groupIds: [groupId],
    note,
  });

  const titleEl = makeLinkedTitleElement({
    note,
    text: title,
    x: x + 50,
    y: y + 17,
    width: cardW - 66,
    color,
    groupIds: [groupId],
  });

  return {
    elements: [card, iconEl, titleEl],
    files: {
      [fileId]: iconFile,
    },
    selectedId: card.id,
    groupId,
    elementIds: [card.id, iconEl.id, titleEl.id],
  };
}

async function makeWikiTextElement(note, x, y) {
  const title = note.title || 'Untitled';
  const text = `[[${title}]]`;

  try {
    const mod = await loadExcalidraw();
    const convert = mod.convertToExcalidrawElements;

    if (typeof convert === 'function') {
      const [el] = convert([
        {
          type: 'text',
          x,
          y,
          text,
          fontSize: 22,
        },
      ]);

      return patchElementWithWikiLink(el, note, {
        forceText: true,
      });
    }
  } catch {}

  return patchElementWithWikiLink(
    makeFallbackTextElement(text, x, y, note.id),
    note,
    { forceText: true }
  );
}

function directWikiTargetInElement(el) {
  if (!el) return null;

  const directTarget = wikiTargetFromElement(el);
  if (directTarget) return directTarget;

  const texts = [
    el.text,
    el.rawText,
    el.originalText,
  ].filter((x) => typeof x === 'string');

  for (const text of texts) {
    const m = /\[\[([^\]|\n]+)(?:\|[^\]\n]+)?\]\]/.exec(text);
    if (m?.[1]) return m[1].trim();
  }

  return null;
}

function firstWikiTargetInElement(el, api = null) {
  const direct = directWikiTargetInElement(el);
  if (direct) return direct;

  const gid = groupIdForElement(el);
  if (!gid || !api) return null;

  const elements =
    api.getSceneElementsIncludingDeleted?.() ||
    api.getSceneElements?.() ||
    [];

  // Wenn Text/Icon getroffen wurde, suche in derselben Gruppe nach dem
  // eigentlichen Link-Träger, also normalerweise dem Hintergrund-Rectangle.
  for (const candidate of elements) {
    if (!candidate || candidate.isDeleted) continue;

    const ids = Array.isArray(candidate.groupIds)
      ? candidate.groupIds
      : [];

    if (!ids.includes(gid)) continue;

    const target = directWikiTargetInElement(candidate);
    if (target) return target;
  }

  return null;
}

function patchTextElementWithWiki(el, title, noteId) {
  const text = `[[${title}]]`;

  return {
    ...el,
    text,
    rawText: text,
    originalText: text,
    link: noteLink(noteId),
    width: Math.max(el.width || 120, Math.min(560, text.length * 11)),
    height: Math.max(el.height || 34, 34),
    version: (el.version || 1) + 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    updated: Date.now(),
  };
}

function patchElementLink(el, title, noteId) {
  if (el.type === 'text') return patchTextElementWithWiki(el, title, noteId);

  return {
    ...el,
    link: noteLink(noteId),
    version: (el.version || 1) + 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    updated: Date.now(),
  };
}

function normalizeSelectedIds(value) {
  if (!value) return new Set();

  if (Array.isArray(value)) {
    return new Set(value.filter(Boolean));
  }

  if (value instanceof Set) {
    return new Set([...value].filter(Boolean));
  }

  if (typeof value === 'object') {
    return new Set(Object.keys(value).filter((id) => value[id]));
  }

  return new Set();
}

function selectedElementAndGroupIds(api) {
  const appState = api?.getAppState?.() || {};

  return {
    elementIds: normalizeSelectedIds(appState.selectedElementIds),
    groupIds: normalizeSelectedIds(appState.selectedGroupIds),
  };
}

function elementFromLinkTarget(target) {
  return target?.el || target;
}

function groupIdForElement(el) {
  const ids = Array.isArray(el?.groupIds) ? el.groupIds : [];
  if (!ids.length) return null;

  // Bei verschachtelten Gruppen nehmen wir die äußerste/letzte Gruppe.
  return ids[ids.length - 1];
}

function representativeElementForGroup(elements, groupId) {
  const members = elements.filter((el) =>
    el &&
    !el.isDeleted &&
    Array.isArray(el.groupIds) &&
    el.groupIds.includes(groupId)
  );

  if (!members.length) return null;

  // Topmost zuerst prüfen.
  const topFirst = [...members].reverse();

  // Bevorzugt ein „Container“-Element statt Text,
  // damit Text nicht zu [[Note]] überschrieben wird.
  const preferredTypes = new Set([
    'rectangle',
    'ellipse',
    'diamond',
    'image',
    'frame',
    'embeddable',
    'freedraw',
  ]);

  return (
    topFirst.find((el) => preferredTypes.has(el.type)) ||
    topFirst.find((el) => el.type !== 'text') ||
    topFirst[0]
  );
}

/**
 * Link-Targets sind gruppenbewusst:
 * - einzelne Elemente -> das Element
 * - ausgewählte Gruppe -> genau EIN Träger-Element der Gruppe
 *
 * Excalidraw hat kein echtes Group-Element, daher speichern wir den Link
 * auf einem Repräsentanten der Gruppe.
 */
function selectionLinkTargets(api, hitEl = null) {
  const elements =
    api?.getSceneElementsIncludingDeleted?.() ||
    api?.getSceneElements?.() ||
    [];

  const byId = new Map(
    elements
      .filter((el) => el && !el.isDeleted)
      .map((el) => [el.id, el])
  );

  const { elementIds, groupIds } = selectedElementAndGroupIds(api);
  const out = new Map();

  const add = (el, opts = {}) => {
    if (!el || el.isDeleted) return;

    const prev = out.get(el.id);

    // Group-carrier gewinnt gegenüber normalem Elementtarget.
    if (!prev || opts.isGroupCarrier) {
      out.set(el.id, {
        el,
        isGroupCarrier: !!opts.isGroupCarrier,
        groupId: opts.groupId || null,
      });
    }
  };

  // Keine aktive Selection: Hit-Element verwenden.
  // Wenn das Hit-Element Teil einer Gruppe ist, linke die Gruppe über
  // ein repräsentatives Element, nicht das konkrete Kind.
  if (!elementIds.size && !groupIds.size && hitEl) {
    const gid = groupIdForElement(hitEl);

    if (gid) {
      add(representativeElementForGroup(elements, gid), {
        isGroupCarrier: true,
        groupId: gid,
      });
    } else {
      add(hitEl);
    }

    return [...out.values()];
  }

  // Ausgewählte Gruppen: je Gruppe genau ein Träger-Element.
  for (const gid of groupIds) {
    add(representativeElementForGroup(elements, gid), {
      isGroupCarrier: true,
      groupId: gid,
    });
  }

  // Einzelne ausgewählte Elemente, aber nicht nochmal Kinder bereits
  // ausgewählter Gruppen aufnehmen.
  for (const id of elementIds) {
    const el = byId.get(id);
    if (!el || el.isDeleted) continue;

    const belongsToSelectedGroup =
      Array.isArray(el.groupIds) &&
      el.groupIds.some((gid) => groupIds.has(gid));

    if (belongsToSelectedGroup) continue;

    add(el);
  }

  return [...out.values()];
}

// Kompatibel halten für Stellen, die weiterhin reine Elemente brauchen.
function selectionTargetElements(api, hitEl = null) {
  return selectionLinkTargets(api, hitEl).map((target) => target.el);
}

function selectedElementIds(api) {
  return [...selectedElementAndGroupIds(api).elementIds];
}

async function addOrLinkNoteAt(api, container, note, clientX, clientY) {
  if (!api || !container || !note) return false;

  const p = sceneCoordsForClient(api, container, clientX, clientY);

  const elements =
    api.getSceneElementsIncludingDeleted?.() ||
    api.getSceneElements?.() ||
    [];

  const hit = elementAt(api, p.x, p.y);
  const targets = selectionLinkTargets(api, hit);

  let nextElements;
  let selectedId = null;

  if (targets.length) {
    const targetById = new Map(targets.map((target) => [target.el.id, target]));
    selectedId = targets[0].el.id;

    nextElements = elements.map((el) => {
      const target = targetById.get(el.id);

      return target
        ? patchElementWithWikiLink(el, note, {
            // Gruppen-Link niemals sichtbaren Text zu [[Note]] überschreiben.
            preserveText: target.isGroupCarrier,
          })
        : el;
    });
  } else {
    const card = await makeNoteCardElements(note, p.x, p.y);

    selectedId = card.selectedId;

    addFilesToExcalidrawApi(api, card.files);

    nextElements = [...elements, ...card.elements];

    const existingFiles = api.getFiles?.() || {};

    api.updateScene({
      elements: nextElements,
      files: {
        ...existingFiles,
        ...card.files,
      },
      appState: selectedId
        ? {
            selectedElementIds: Object.fromEntries(
              (card.elementIds || [selectedId]).map((id) => [id, true])
            ),
            selectedGroupIds: card.groupId
              ? { [card.groupId]: true }
              : undefined,
          }
        : undefined,
    });

    api.refresh?.();
    return true;
  }

  api.updateScene({
    elements: nextElements,
    appState: selectedId
      ? {
          selectedElementIds: { [selectedId]: true },
        }
      : undefined,
  });

  api.refresh?.();
  return true;
}

async function linkSelectedElementsToNote(api, note) {
  if (!api || !note) return false;

  const elements =
    api.getSceneElementsIncludingDeleted?.() ||
    api.getSceneElements?.() ||
    [];

  const targets = selectionLinkTargets(api, null);

  if (!targets.length) {
    const appState = api.getAppState?.() || {};
    const x = -(appState.scrollX || 0) + 40;
    const y = -(appState.scrollY || 0) + 40;

    const card = await makeNoteCardElements(note, x, y);

    addFilesToExcalidrawApi(api, card.files);

    const existingFiles = api.getFiles?.() || {};

    api.updateScene({
      elements: [...elements, ...card.elements],
      files: {
        ...existingFiles,
        ...card.files,
      },
      appState: {
        selectedElementIds: Object.fromEntries(
          (card.elementIds || [card.selectedId]).map((id) => [id, true])
        ),
        selectedGroupIds: card.groupId
          ? { [card.groupId]: true }
          : undefined,
      },
    });

    api.refresh?.();
    return true;
  }

  const targetById = new Map(targets.map((target) => [target.el.id, target]));

  api.updateScene({
    elements: elements.map((el) => {
      const target = targetById.get(el.id);

      return target
        ? patchElementWithWikiLink(el, note, {
            preserveText: target.isGroupCarrier,
          })
        : el;
    }),
  });

  api.refresh?.();
  return true;
}

/*
  Wiring for the selection quick actions. The rail itself is surface-agnostic;
  note linking lives here because this module owns the picker and the wikilink
  writers.
*/
const DRAW_SELECTION_MENU_OPTIONS = {
  editable: true,

  onLinkNote: async (api) => {
    const note = await openNoteReferencePicker();
    if (!note) return;

    if (await linkSelectedElementsToNote(api, note)) {
      toast(t('draw.linkedNote', { title: note.title || t('note.untitled') }), 'success');
    }
  },
};

function linkSpecificElementsToNote(api, targets, note) {
  if (!api || !targets?.length || !note) return false;

  const elements =
    api.getSceneElementsIncludingDeleted?.() ||
    api.getSceneElements?.() ||
    [];

  const targetById = new Map();

  for (const target of targets) {
    const el = elementFromLinkTarget(target);
    if (!el) continue;

    targetById.set(el.id, {
      el,
      isGroupCarrier: !!target?.isGroupCarrier,
    });
  }

  api.updateScene({
    elements: elements.map((el) => {
      const target = targetById.get(el.id);

      return target
        ? patchElementWithWikiLink(el, note, {
            preserveText: target.isGroupCarrier,
          })
        : el;
    }),
  });

  api.refresh?.();
  return true;
}

function unlinkSpecificElements(api, targets) {
  if (!api || !targets?.length) return false;

  const elements =
    api.getSceneElementsIncludingDeleted?.() ||
    api.getSceneElements?.() ||
    [];

  const targetIds = new Set(
    targets
      .map(elementFromLinkTarget)
      .filter(Boolean)
      .map((el) => el.id)
  );

  api.updateScene({
    elements: elements.map((el) =>
      targetIds.has(el.id)
        ? unlinkElementFromWiki(el)
        : el
    ),
  });

  api.refresh?.();
  return true;
}

function bindNoteDropToDrawing(container, apiRef, enabled = true) {
  if (!container || container.dataset.drawDropBound === '1') return;
  container.dataset.drawDropBound = '1';

  container.addEventListener('dragover', (e) => {
    if (!enabled) return;

    const types = [...(e.dataTransfer?.types || [])];
    if (!types.includes('text/yanta-note')) return;

    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  });

  container.addEventListener('drop', async (e) => {
    if (!enabled) return;

    const noteId = e.dataTransfer?.getData('text/yanta-note');
    if (!noteId) return;

    const note = state.notes.get(noteId);
    if (!note) return;

    e.preventDefault();
    e.stopPropagation();

    const api = apiRef?.current || apiRef;
    const ok = await addOrLinkNoteAt(api, container, note, e.clientX, e.clientY);

    if (ok) toast(t('draw.linkedNote', { title: note.title || t('note.untitled') }), 'success');
  }, true);
}

const drawNativeContextState = new WeakMap();

function firstLinkedNoteId(targets = []) {
  for (const target of targets) {
    const el = elementFromLinkTarget(target);
    const id = noteIdFromElement(el);

    if (id && state.notes.has(id)) return id;
  }

  return null;
}

function elementHasWikiLink(el) {
  return !!noteIdFromElement(el) || elementHasWikiMarkup(el);
}

function isElementVisible(el) {
  if (!el || !(el instanceof Element)) return false;

  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;

  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function distanceToPoint(rect, x, y) {
  const cx = Math.max(rect.left, Math.min(x, rect.right));
  const cy = Math.max(rect.top, Math.min(y, rect.bottom));
  return Math.hypot(cx - x, cy - y);
}

function findOpenExcalidrawContextMenu(ctx) {
  const candidates = [
    ...document.querySelectorAll(
      [
        '.context-menu',
        '.excalidraw .context-menu',
        '[data-testid="context-menu"]',
        '[role="menu"]',
      ].join(',')
    ),
  ].filter((el) => {
    if (!isElementVisible(el)) return false;
    if (el.closest('.yanta-draw-note-picker')) return false;
    if (el.closest('.yanta-draw-autocomplete')) return false;
    if (el.closest('.yanta-draw-context-menu')) return false;
    return true;
  });

  if (!candidates.length) return null;

  candidates.sort((a, b) => {
    const ar = a.getBoundingClientRect();
    const br = b.getBoundingClientRect();

    return (
      distanceToPoint(ar, ctx.clientX, ctx.clientY) -
      distanceToPoint(br, ctx.clientX, ctx.clientY)
    );
  });

  return candidates[0];
}

function closeNativeExcalidrawContextMenu() {
  try {
    document.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
    }));
  } catch {}
}

function makeNativeContextButton({ icon, label, danger = false, onClick }) {
  const btn = document.createElement('button');

  btn.type = 'button';
  btn.className = 'context-menu-option yanta-excalidraw-context-item' + (danger ? ' danger' : '');
  btn.setAttribute('role', 'menuitem');
  btn.setAttribute('data-yanta-draw-context-item', '1');
  btn.innerHTML = `${lucide(icon, 14)} <span>${escapeHtml(label)}</span>`;

  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  }, true);

  btn.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();

    closeNativeExcalidrawContextMenu();

    try {
      await onClick?.();
    } catch (err) {
      console.error(err);
      toast(t('draw.actionFailed'), 'error');
    }
  }, true);

  return btn;
}

function injectYantaItemsIntoNativeContextMenu(container) {
  const ctx = drawNativeContextState.get(container);
  if (!ctx?.api || !ctx.targets?.length) return;

  const menu = findOpenExcalidrawContextMenu(ctx);
  if (!menu) return;

  if (menu.querySelector('[data-yanta-draw-context-item="1"]')) return;

  // Pinned to the top of the menu — Excalidraw's own list is long enough to
  // scroll, and entries below the fold may as well not exist.
  const section = menuTopSection(menu);

  const marker = document.createElement('div');
  marker.hidden = true;
  marker.setAttribute('data-yanta-draw-context-item', '1');

  const linkedNoteId = firstLinkedNoteId(ctx.targets);
  const hasAnyWikiLink = ctx.targets.some((target) =>
    elementHasWikiLink(elementFromLinkTarget(target))
  );

  const linkBtn = makeNativeContextButton({
    icon: 'link',
    label: t('draw.ctx.linkNote'),
    onClick: async () => {
      const note = await openNoteReferencePicker();
      if (!note) return;

      if (linkSpecificElementsToNote(ctx.api, ctx.targets, note)) {
        toast(t('draw.linkedNote', { title: note.title || t('note.untitled') }), 'success');
      }
    },
  });

  section.append(marker, linkBtn);

  if (linkedNoteId && state.notes.has(linkedNoteId)) {
    const openBtn = makeNativeContextButton({
      icon: 'file-text',
      label: t('draw.ctx.openLinkedNote'),
      onClick: async () => {
        await openNote(linkedNoteId);
      },
    });

    section.append(openBtn);
  }

  if (hasAnyWikiLink) {
    const removeBtn = makeNativeContextButton({
      icon: 'unlink',
      label: t('draw.ctx.removeWikilink'),
      danger: true,
      onClick: async () => {
        if (unlinkSpecificElements(ctx.api, ctx.targets)) {
          toast(t('draw.wikilinkRemoved'), 'success');
        }
      },
    });

    section.append(removeBtn);
  }
}

function bindNativeExcalidrawContextMenuPatch(container, apiRef, editable) {
  if (!container || container.dataset.drawNativeCtxBound === '1') return;
  container.dataset.drawNativeCtxBound = '1';

  const ctx = {
    api: null,
    targets: [],
    clientX: 0,
    clientY: 0,
    observer: null,
  };

  drawNativeContextState.set(container, ctx);

  container.addEventListener('contextmenu', (e) => {
    if (!editable) return;

    const api = apiRef?.current || apiRef;
    if (!api) return;

    const p = sceneCoordsForClient(api, container, e.clientX, e.clientY);
    const hit = elementAt(api, p.x, p.y);
    const targets = selectionLinkTargets(api, hit);

    if (!targets.length) {
      ctx.api = null;
      ctx.targets = [];
      return;
    }

    ctx.api = api;
    ctx.targets = targets;
    ctx.clientX = e.clientX;
    ctx.clientY = e.clientY;

    // Do NOT prevent default. Excalidraw should open its native menu.
    setTimeout(() => injectYantaItemsIntoNativeContextMenu(container), 0);
    setTimeout(() => injectYantaItemsIntoNativeContextMenu(container), 40);
    setTimeout(() => injectYantaItemsIntoNativeContextMenu(container), 120);

    startObserving();
  }, true);

  /*
    Observe only while the native menu is opening (same as slides-ui.js).
    One permanent document-wide subtree observer per embed ran on every DOM
    change in the app, typing included, and was never disconnected — it
    kept detached drawings alive after their note closed.
  */
  const stopObserving = () => {
    ctx.observer?.disconnect();
    ctx.observer = null;
    clearTimeout(ctx.observerStopTimer);
    ctx.observerStopTimer = 0;
  };

  const startObserving = () => {
    if (ctx.observer) return;

    ctx.observer = new MutationObserver(() => {
      if (!container.isConnected) {
        stopObserving();
        return;
      }

      injectYantaItemsIntoNativeContextMenu(container);
    });

    ctx.observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    ctx.observerStopTimer = window.setTimeout(stopObserving, 1200);
  };
}

let drawAutocompleteEl = null;
let drawAutocompleteState = null;

function ensureDrawAutocomplete() {
  injectDrawCss();

  if (drawAutocompleteEl) return drawAutocompleteEl;

  drawAutocompleteEl = document.createElement('div');
  drawAutocompleteEl.className = 'yanta-draw-autocomplete';
  drawAutocompleteEl.hidden = true;
  document.body.append(drawAutocompleteEl);

  document.addEventListener('mousedown', (e) => {
    if (drawAutocompleteEl.hidden) return;
    if (drawAutocompleteEl.contains(e.target)) return;
    closeDrawAutocomplete();
  }, true);

  return drawAutocompleteEl;
}

function closeDrawAutocomplete() {
  if (drawAutocompleteEl) {
    drawAutocompleteEl.hidden = true;
    drawAutocompleteEl.replaceChildren();
  }

  drawAutocompleteState = null;
}

function drawAutocompleteOptions(query) {
  const q = String(query || '').trim().toLowerCase();

  return [...state.notes.values()]
    .filter((n) => !q || (n.title || '').toLowerCase().includes(q))
    .sort((a, b) => {
      const at = (a.title || '').toLowerCase();
      const bt = (b.title || '').toLowerCase();

      const as = at.startsWith(q) ? 1 : 0;
      const bs = bt.startsWith(q) ? 1 : 0;

      return bs - as || (b.updated || 0) - (a.updated || 0);
    })
    .slice(0, 12);
}

function patchEditingTextElementLink(api, note) {
  if (!api || !note) return;

  const appState = api.getAppState?.() || {};
  const editingId = appState.editingElement?.id;

  if (!editingId) return;

  const elements =
    api.getSceneElementsIncludingDeleted?.() ||
    api.getSceneElements?.() ||
    [];

  api.updateScene({
    elements: elements.map((el) =>
      el.id === editingId
        ? patchElementWithWikiLink(el, note, { preserveText: true })
        : el
    ),
  });

  api.refresh?.();
}

function applyDrawAutocomplete(note) {
  const st = drawAutocompleteState;
  if (!st?.input || !note) return;

  const input = st.input;
  const title = note.title || 'Untitled';
  const value = input.value || '';

  const insert = `${title}]]`;
  const nextValue = value.slice(0, st.from) + insert + value.slice(st.to);

  input.value = nextValue;
  input.selectionStart = input.selectionEnd = st.from + insert.length;

  input.dispatchEvent(new InputEvent('input', {
    bubbles: true,
    inputType: 'insertText',
    data: insert,
  }));

  patchEditingTextElementLink(st.api, note);
  closeDrawAutocomplete();
}

function renderDrawAutocomplete() {
  const st = drawAutocompleteState;
  const pop = ensureDrawAutocomplete();

  if (!st?.input) {
    closeDrawAutocomplete();
    return;
  }

  const options = drawAutocompleteOptions(st.query);
  pop.replaceChildren();

  if (!options.length) {
    closeDrawAutocomplete();
    return;
  }

  st.active = Math.max(0, Math.min(st.active || 0, options.length - 1));
  st.options = options;

  for (let i = 0; i < options.length; i++) {
    const note = options[i];

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'yanta-draw-autocomplete-item' + (i === st.active ? ' active' : '');
    btn.innerHTML = `
      ${lucide(note.icon || (note.type === 'list' ? 'list' : 'file'), 14)}
      <span>${escapeHtml(note.title || t('note.untitled'))}</span>
      <span class="meta">${escapeHtml(state.folders.get(note.folderId)?.name || '')}</span>
    `;

    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      applyDrawAutocomplete(note);
    });

    pop.append(btn);
  }

  const r = st.input.getBoundingClientRect();
  pop.hidden = false;

  requestAnimationFrame(() => {
    const pr = pop.getBoundingClientRect();

    let left = r.left;
    let top = r.bottom + 6;

    if (left + pr.width > window.innerWidth - 10) {
      left = window.innerWidth - pr.width - 10;
    }

    if (top + pr.height > window.innerHeight - 10) {
      top = r.top - pr.height - 6;
    }

    pop.style.left = Math.max(10, left) + 'px';
    pop.style.top = Math.max(10, top) + 'px';
  });
}

function updateDrawAutocompleteFromInput(input, api) {
  const value = input.value || '';
  const pos = input.selectionStart ?? value.length;

  const before = value.slice(0, pos);
  const open = before.lastIndexOf('[[');
  const close = before.lastIndexOf(']]');

  if (open < 0 || close > open) {
    closeDrawAutocomplete();
    return;
  }

  const query = before.slice(open + 2);

  if (query.includes('\n') || query.includes(']')) {
    closeDrawAutocomplete();
    return;
  }

  drawAutocompleteState = {
    input,
    api,
    query,
    from: open + 2,
    to: pos,
    active: drawAutocompleteState?.input === input ? drawAutocompleteState.active || 0 : 0,
    options: [],
  };

  renderDrawAutocomplete();
}

function bindDrawWikiAutocomplete(container, apiRef, editable) {
  if (!container || container.dataset.drawWikiAutocompleteBound === '1') return;
  container.dataset.drawWikiAutocompleteBound = '1';

  container.addEventListener('input', (e) => {
    if (!editable) return;

    const input = e.target;

    if (
      !(input instanceof HTMLTextAreaElement) &&
      !(input instanceof HTMLInputElement)
    ) {
      return;
    }

    const api = apiRef?.current || apiRef;
    updateDrawAutocompleteFromInput(input, api);
  }, true);

  container.addEventListener('keydown', (e) => {
    if (!editable) return;
    if (!drawAutocompleteState || !drawAutocompleteEl || drawAutocompleteEl.hidden) return;

    const st = drawAutocompleteState;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeDrawAutocomplete();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      st.active = Math.min((st.options?.length || 1) - 1, (st.active || 0) + 1);
      renderDrawAutocomplete();
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      st.active = Math.max(0, (st.active || 0) - 1);
      renderDrawAutocomplete();
      return;
    }

    if (e.key === 'Enter' || e.key === 'Tab') {
      const note = st.options?.[st.active || 0];

      if (note) {
        e.preventDefault();
        e.stopPropagation();
        applyDrawAutocomplete(note);
      }
    }
  }, true);
}

function bindWikiPreviewInteractions(container, apiRef, editable) {
  if (!container || container.dataset.drawWikiBound === '1') return;
  container.dataset.drawWikiBound = '1';

  container.addEventListener('click', (e) => {
    const api = apiRef?.current || apiRef;
    if (!api) return;

    if (editable && !(e.ctrlKey || e.metaKey)) return;

    const p = sceneCoordsForClient(api, container, e.clientX, e.clientY);
    const el = elementAt(api, p.x, p.y);
    const target = firstWikiTargetInElement(el, api);

    if (!target) return;

    const note = noteByWikiTarget(target);
    if (!note) {
      window.dispatchEvent(new CustomEvent('yanta-follow-wiki', {
        detail: { target },
      }));
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    showNotePreview(note.id, e.clientX, e.clientY);
  }, true);
}

let notePreviewEl = null;

function clampFixedPosition(elm, left, top) {
  const r = elm.getBoundingClientRect();
  const margin = 10;

  const maxLeft = Math.max(margin, window.innerWidth - r.width - margin);
  const maxTop = Math.max(margin, window.innerHeight - r.height - margin);

  return {
    left: Math.max(margin, Math.min(maxLeft, left)),
    top: Math.max(margin, Math.min(maxTop, top)),
  };
}

function hideNotePreviewPopover({ unmount = true } = {}) {
  if (!notePreviewEl) return;

  if (unmount) {
    try {
      unmountDrawEmbeds(notePreviewEl);
    } catch {}
  }

  notePreviewEl.hidden = true;
}

function bindNotePreviewDrag(pop) {
  if (!pop || pop.dataset.dragBound === '1') return;
  pop.dataset.dragBound = '1';

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;
  let pointerId = null;

  const stopDrag = () => {
    if (!dragging) return;

    dragging = false;
    pointerId = null;
    pop.classList.remove('is-dragging');

    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('pointerup', onUp, true);
    document.removeEventListener('pointercancel', onUp, true);
  };

  const onMove = (e) => {
    if (!dragging) return;
    if (pointerId != null && e.pointerId !== pointerId) return;

    e.preventDefault();

    const next = clampFixedPosition(
      pop,
      startLeft + (e.clientX - startX),
      startTop + (e.clientY - startY)
    );

    pop.style.left = next.left + 'px';
    pop.style.top = next.top + 'px';
  };

  const onUp = (e) => {
    if (pointerId != null && e.pointerId !== pointerId) return;
    stopDrag();
  };

  pop.addEventListener('pointerdown', (e) => {
    const head = e.target.closest?.('.yanta-draw-note-preview-head');
    if (!head || !pop.contains(head)) return;

    // Buttons/Inputs im Header sollen klickbar bleiben.
    if (e.target.closest?.('button, a, input, textarea, select, [contenteditable="true"]')) {
      return;
    }

    if (e.button != null && e.button !== 0) return;

    e.preventDefault();
    e.stopPropagation();

    const r = pop.getBoundingClientRect();

    dragging = true;
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    startLeft = r.left;
    startTop = r.top;

    pop.classList.add('is-dragging');

    try {
      pop.setPointerCapture?.(e.pointerId);
    } catch {}

    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
  }, true);
}

function bindNotePreviewContentInteractions(pop) {
  if (!pop || pop.dataset.contentBound === '1') return;
  pop.dataset.contentBound = '1';

  pop.addEventListener('click', async (e) => {
    const wiki = e.target.closest?.('a.wiki-link');

    if (wiki && pop.contains(wiki)) {
      e.preventDefault();
      e.stopPropagation();

      const target = wiki.dataset.wiki || wiki.textContent || '';
      const noteId = wiki.dataset.noteId || '';

      hideNotePreviewPopover();

      if (noteId && state.notes.has(noteId)) {
        await openNote(noteId);
        return;
      }

      if (target.trim()) {
        window.dispatchEvent(new CustomEvent('yanta-follow-wiki', {
          detail: { target: target.trim() },
        }));
      }

      return;
    }

    // Normale externe Markdown-Links dürfen normal funktionieren.
  }, true);
}

function ensureNotePreviewPopover() {
  injectDrawCss();

  if (notePreviewEl) return notePreviewEl;

  notePreviewEl = document.createElement('div');
  notePreviewEl.className = 'yanta-draw-note-preview';
  notePreviewEl.hidden = true;
  document.body.append(notePreviewEl);

  bindNotePreviewDrag(notePreviewEl);
  bindNotePreviewContentInteractions(notePreviewEl);

  document.addEventListener('mousedown', (e) => {
    if (!notePreviewEl || notePreviewEl.hidden) return;

    if (notePreviewEl.contains(e.target)) return;

    // Der normale Wikilink-Hover-Tooltip soll benutzbar bleiben.
    const hp = document.getElementById('hoverPreview');
    if (hp && hp.contains(e.target)) return;

    // Andere Drawing-UI nicht sofort schließen.
    if (e.target.closest?.('.yanta-draw-note-picker, .yanta-draw-autocomplete')) return;

    hideNotePreviewPopover();
  }, true);

  window.addEventListener('resize', () => {
    if (!notePreviewEl || notePreviewEl.hidden) return;

    const r = notePreviewEl.getBoundingClientRect();
    const next = clampFixedPosition(notePreviewEl, r.left, r.top);

    notePreviewEl.style.left = next.left + 'px';
    notePreviewEl.style.top = next.top + 'px';
  });

  return notePreviewEl;
}

function positionFloatingElement(elm, x, y) {
  elm.hidden = false;

  requestAnimationFrame(() => {
    const r = elm.getBoundingClientRect();

    let left = x + 14;
    let top = y + 14;

    if (left + r.width > window.innerWidth - 10) left = x - r.width - 14;
    if (top + r.height > window.innerHeight - 10) top = Math.max(10, window.innerHeight - r.height - 10);

    const next = clampFixedPosition(elm, left, top);

    elm.style.left = next.left + 'px';
    elm.style.top = next.top + 'px';
  });
}

function showNotePreview(noteId, clientX, clientY) {
  const note = state.notes.get(noteId);
  if (!note) return;

  const pop = ensureNotePreviewPopover();

  // Wichtig: vorherige React/Excalidraw-Embeds sauber entfernen.
  try {
    unmountDrawEmbeds(pop);
  } catch {}

  let body = '';

  try {
    body = noteMarkdown(noteId) || '';
  } catch {}

  pop.innerHTML = `
    <div class="yanta-draw-note-preview-head">
      <span>${lucide(note.icon || (note.type === 'list' ? 'list' : 'file'), 16)}</span>
      <div class="yanta-draw-note-preview-title">${escapeHtml(note.title || t('note.untitled'))}</div>
      <button class="btn" data-open>${lucide('file-text', 13)} ${escapeHtml(t('draw.notePreview.open'))}</button>
      <button class="icon-btn" data-close>${lucide('x', 15)}</button>
    </div>
    <div class="yanta-draw-note-preview-body">
      ${body.trim()
        ? `<article class="preview">${renderPreview(body)}</article>`
        : `<div class="tree-empty">${escapeHtml(t('draw.notePreview.empty'))}</div>`
      }
    </div>
  `;

  // Nach innerHTML erneut binden, weil DOM neu aufgebaut wurde.
  bindNotePreviewDrag(pop);
  bindNotePreviewContentInteractions(pop);

  pop.querySelector('[data-close]')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    hideNotePreviewPopover();
  });

  pop.querySelector('[data-open]')?.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();

    hideNotePreviewPopover();

    await openNote(noteId);
  });

  /*
    Kritisch:
    renderPreview() erzeugt draw:// Embeds mit state.currentNoteId.
    Im Note-Preview-Popover soll aber die angezeigte Note der Kontext sein.
    Sonst werden Drawings aus der Preview-Note falsch oder gar nicht gefunden.
  */
  for (const embed of pop.querySelectorAll('.yanta-draw-embed[data-draw-id]')) {
    embed.setAttribute('data-note-id', noteId);
    embed.setAttribute('data-draw-surface', 'preview');
    embed.classList.remove('editor-surface');
    embed.classList.add('preview-surface');
  }

  positionFloatingElement(pop, clientX, clientY);

  /*
    Drawings im Popover hydrieren.
    Das muss nach dem Einfügen in den DOM passieren, sonst bleibt
    .yanta-draw-inline-host leer bzw. Excalidraw misst falsche Größen.
  */
  requestAnimationFrame(() => {
    hydrateDrawEmbeds(pop).then(() => {
      requestAnimationFrame(() => {
        refreshDrawEmbeds(pop);
      });
    }).catch((err) => {
      console.warn('Could not hydrate drawings in note preview', err);
    });
  });
}

async function openNoteReferencePicker() {
  return new Promise((resolve) => {
    injectDrawCss();

    const overlay = document.createElement('div');
    overlay.className = 'yanta-draw-note-picker';

    const card = document.createElement('div');
    card.className = 'yanta-draw-note-picker-card';

    const head = document.createElement('div');
    head.className = 'yanta-draw-note-picker-head';
    head.innerHTML = `<strong>${escapeHtml(t('draw.notePicker.title'))}</strong>`;

    const close = document.createElement('button');
    close.className = 'icon-btn';
    close.innerHTML = lucide('x', 15);
    close.addEventListener('click', () => {
      overlay.remove();
      resolve(null);
    });

    head.append(close);

    const search = document.createElement('input');
    search.className = 'text-input yanta-draw-note-picker-search';
    search.placeholder = t('draw.notePicker.search');
    search.autocomplete = 'off';

    const list = document.createElement('div');
    list.className = 'yanta-draw-note-picker-list';

    let active = 0;
    let items = [];

    let pointerDown = null;
    let suppressPickerClickUntil = 0;

    list.addEventListener('pointerdown', (e) => {
      pointerDown = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        moved: false,
      };
    }, {
      passive: true,
    });

    list.addEventListener('pointermove', (e) => {
      if (!pointerDown || pointerDown.id !== e.pointerId) return;

      const dist = Math.hypot(
        e.clientX - pointerDown.x,
        e.clientY - pointerDown.y
      );

      if (dist > 8) {
        pointerDown.moved = true;
        suppressPickerClickUntil = performance.now() + 450;
      }
    }, {
      passive: true,
    });

    list.addEventListener('pointerup', (e) => {
      if (!pointerDown || pointerDown.id !== e.pointerId) return;

      const dist = Math.hypot(
        e.clientX - pointerDown.x,
        e.clientY - pointerDown.y
      );

      if (dist > 8 || pointerDown.moved) {
        suppressPickerClickUntil = performance.now() + 450;
      }

      pointerDown = null;
    }, {
      passive: true,
    });

    const render = () => {
      const q = search.value.trim().toLowerCase();

      items = [...state.notes.values()]
        .filter((n) => !q || (n.title || '').toLowerCase().includes(q))
        .sort((a, b) => (b.updated || 0) - (a.updated || 0))
        .slice(0, 80);

      active = Math.min(active, Math.max(0, items.length - 1));
      list.replaceChildren();

      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'tree-empty';
        empty.textContent = t('draw.notePicker.none');
        list.append(empty);
        return;
      }

      items.forEach((note, i) => {
        const btn = document.createElement('button');
        btn.className = 'yanta-draw-note-picker-item' + (i === active ? ' active' : '');
        btn.dataset.index = String(i);

        btn.innerHTML = `
          ${lucide(note.icon || (note.type === 'list' ? 'list' : 'file'), 14)}
          <span>${escapeHtml(note.title || t('note.untitled'))}</span>
          <span class="yanta-draw-note-picker-meta">${escapeHtml(state.folders.get(note.folderId)?.name || '')}</span>
        `;

        const accept = (e) => {
          if (performance.now() < suppressPickerClickUntil) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }

          e.preventDefault();
          e.stopPropagation();

          if (!overlay.isConnected) return;

          overlay.remove();
          resolve(note);
        };

        btn.addEventListener('mouseenter', () => {
          active = i;

          for (const child of list.children) {
            child.classList?.toggle(
              'active',
              parseInt(child.dataset.index || '-1', 10) === active
            );
          }
        });

        /*
          Wichtig:
          Kein pointerdown-accept mehr.
          Sonst wird beim Touch-Scroll direkt eine Note ausgewählt.
        */
        btn.addEventListener('click', accept, true);

        list.append(btn);
      });
    };

    search.addEventListener('input', () => {
      active = 0;
      render();
    });

    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        overlay.remove();
        resolve(null);
        return;
      }

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        active = Math.min(items.length - 1, active + 1);
        render();
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        active = Math.max(0, active - 1);
        render();
        return;
      }

      if (e.key === 'Enter') {
        e.preventDefault();

        const note = items[active];

        overlay.remove();
        resolve(note || null);
      }
    });

    card.append(head, search, list);
    overlay.append(card);
    document.body.append(overlay);

    overlay.addEventListener('mousedown', (e) => {
      if (e.target === overlay) {
        overlay.remove();
        resolve(null);
      }
    });

    render();

    setTimeout(() => {
      search.focus();
    }, 0);
  });
}

function setModalDrawingTitle(drawingId, drawing) {
  if (!titleEl) return;

  const title = drawing?.title || t('draw.untitled');

  titleEl.textContent = title;
  titleEl.title = t('draw.clickToRename');
}

async function commitDrawingTitle(noteId, drawingId, title) {
  const clean = String(title || '').trim() || t('draw.untitled');

  updateDrawingMeta(noteId, drawingId, { title: clean }, 'draw-rename');

  toast(t('draw.renamed'), 'success');

  window.dispatchEvent(new CustomEvent('yanta-drawing-updated', {
    detail: { noteId, drawingId },
  }));

  return clean;
}

async function renameDrawing(noteId, drawingId, { anchor = null, prefix = '' } = {}) {
  const d = getDrawing(noteId, drawingId);
  if (!d) return;

  const target = anchor || titleEl;
  if (!target) return;

  inlineTextEdit(target, {
    initial: d.title || t('draw.untitled'),
    placeholder: t('draw.titlePlaceholder'),
    emptyFallback: t('draw.untitled'),
    displayValue: (value) => prefix + value,
    onCommit: async (value) => {
      await commitDrawingTitle(noteId, drawingId, value);
      return prefix + value;
    },
  });
}

function confirmDeleteDrawing(noteId, drawingId, {
  anchor,
  onDeleted,
} = {}) {
  if (!noteId || !drawingId || !anchor) return;

  inlineConfirm(anchor, {
    message: t('draw.deleteConfirm'),
    confirmLabel: t('common.delete'),
    cancelLabel: t('common.cancel'),
    danger: true,
    onConfirm: async () => {
      deleteDrawing(noteId, drawingId);
      deletePersistedThumb(`${noteId}:${drawingId}`);
      deletePersistedThumb(`preview:${noteId}:${drawingId}`);
      thumbnailCache.delete(`${noteId}:${drawingId}`);
      toast(t('draw.deleted'));

      window.dispatchEvent(new CustomEvent('yanta-drawing-updated', {
        detail: { noteId, drawingId },
      }));

      await onDeleted?.();
    },
  });
}

function ensureModal() {
  injectDrawCss();

  if (modal) return;

  modal = document.createElement('div');
  modal.className = 'yanta-draw-modal';
  modal.hidden = true;

  const head = document.createElement('div');
  head.className = 'yanta-draw-head';

  titleEl = document.createElement('div');
  titleEl.className = 'yanta-draw-title';
  titleEl.textContent = t('draw.untitled');
  titleEl.title = t('draw.rename');

  titleEl.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (!active.noteId || !active.drawingId) return;

    await renameDrawing(active.noteId, active.drawingId, {
      anchor: titleEl,
    });
  });

  const spacer = document.createElement('span');
  spacer.style.flex = '1';

  const slidesBtn = document.createElement('button');
    slidesBtn.className = 'btn yanta-draw-head-btn';
    slidesBtn.title = t('draw.slidesTitle');
    slidesBtn.setAttribute('data-draw-head-slides', '1');
    slidesBtn.setAttribute('aria-pressed', 'false');
    slidesBtn.innerHTML = `
      ${lucide('gallery-horizontal', 14)}
      <span class="yanta-draw-btn-label">${escapeHtml(t('draw.slides'))}</span>
    `;

    slidesBtn.addEventListener('click', () => {
      if (!active.noteId || !active.drawingId) return;

      window.dispatchEvent(new CustomEvent('yanta-toggle-fullscreen-slides', {
        detail: {
          noteId: active.noteId,
          drawingId: active.drawingId,
        },
      }));
    });

  const openLayers = async () => {
    if (!active.noteId || !active.drawingId) return;

    const { openLayersPanel, closeLayersPanel, isLayersPanelOpen } =
      await import('./layers/layers-ui.js');

    if (isLayersPanelOpen()) {
      closeLayersPanel();
      return;
    }

    openLayersPanel({
      noteId: active.noteId,
      drawingId: active.drawingId,
      getApi: () => active.api,
    });
  };

  // Present is the one action that deserves a label: everything else about
  // a drawing is one menu away.
  const presentBtn = document.createElement('button');
  presentBtn.className = 'btn primary yanta-draw-head-btn yanta-draw-head-present';
  presentBtn.title = t('draw.presentTitle');
  presentBtn.setAttribute('data-draw-head-present', '1');
  presentBtn.innerHTML = `
    ${lucide('play', 14)}
    <span class="yanta-draw-btn-label">${escapeHtml(t('draw.present'))}</span>
  `;

  presentBtn.addEventListener('click', () => {
    if (!active.noteId || !active.drawingId) return;

    window.dispatchEvent(new CustomEvent('yanta-present-drawing', {
      detail: {
        noteId: active.noteId,
        drawingId: active.drawingId,
        fromFullscreen: true,
      },
    }));
  });

  const moreBtn = document.createElement('button');
  moreBtn.className = 'icon-btn yanta-draw-head-more';
  moreBtn.title = t('draw.more');
  moreBtn.setAttribute('aria-label', t('draw.more'));
  moreBtn.innerHTML = lucide('ellipsis', 18);

  moreBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (!active.noteId || !active.drawingId) return;

    const rect = moreBtn.getBoundingClientRect();
    const readOnly = state.notes.get(active.noteId)?.spaceRole === 'read';

    const items = [
      {
        label: t('draw.layers'),
        icon: 'layers',
        action: openLayers,
      },
      {
        label: t('draw.download'),
        icon: 'download',
        action: () => {
          clearDrawingViewTransitionNames(active.drawingId);
          openDrawingExportMenu(moreBtn, active.noteId, active.drawingId);
        },
      },
    ];

    if (!readOnly) {
      items.push('hr', {
        label: t('draw.delete'),
        icon: 'trash',
        danger: true,
        action: () => confirmDeleteDrawing(active.noteId, active.drawingId, {
          anchor: moreBtn,
          onDeleted: async () => {
            await closeDrawModal({
              transition: true,
            });
          },
        }),
      });
    }

    showMenu(rect.right, rect.bottom + 6, items, { align: 'end' });

    // The drawing modal sits at z-index 220; menus must open above it.
    const menu = [...document.querySelectorAll('body > .ctx-menu')].at(-1);
    if (menu) menu.style.zIndex = '640';
  });

  const closeBtn = document.createElement('button');
  closeBtn.className = 'icon-btn';
  closeBtn.title = t('draw.close');
  closeBtn.setAttribute('aria-label', t('draw.close'));
  closeBtn.innerHTML = lucide('x', 18);

  closeBtn.addEventListener('click', () => {
    closeDrawModal({
      transition: true,
    });
  });

  host = document.createElement('div');
  host.className = 'yanta-draw-body';

  head.append(titleEl, spacer, slidesBtn, presentBtn, moreBtn, closeBtn);
  modal.append(head, host);
  document.body.append(modal);

  /*
    Fallback for the case where the drawing is on screen without a history
    entry of its own. Whenever it does have one — the normal path — the
    central overlay router already handles Escape and stops the event before
    it reaches here, so a panel or a presentation stacked on top closes first
    instead of taking the whole drawing down with it.
  */
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !e.isTrusted || e.defaultPrevented) return;
    if (isOverlayState()) return;
    if (!modal || modal.hidden) return;

    closeDrawModal({
      transition: true,
    });
  });
}

export async function createDrawingAndInsert({
  openFullscreen = isMobileDrawUx(),
} = {}) {
  if (!state.currentNoteId) {
    toast(t('draw.openNoteFirst'), 'error');
    return;
  }

  const noteId = state.currentNoteId;
  const drawingId = uid();

  const emptyScene = {
    id: drawingId,
    title: t('draw.untitled'),
    canvas: {
      width: 760,
      height: 420,
    },
    elements: [],
    appState: {},
    files: {},
  };

  setDrawing(noteId, drawingId, emptyScene, 'draw-create');
  insertAtCursor(`\n\ndraw://${drawingId}\n\n`);

  requestAnimationFrame(() => {
    window.dispatchEvent(new CustomEvent('yanta-drawing-updated', {
      detail: { noteId, drawingId },
    }));
  });

  if (openFullscreen) {
    await nextFrame();
    await nextFrame();

    await Promise.allSettled([
      loadReact(),
      loadExcalidraw(),
    ]);

    openDrawModal(drawingId, noteId, {
      initialTool: 'freedraw',
      transition: false,
    }).catch((err) => {
      console.error('[YANTA Draw] could not open new drawing fullscreen', err);
      toast(t('draw.openFailed'), 'error');
    });
  }
}

function updateEmbedFromDrawing(embed, drawing) {
  updateEmbedHeader(embed, drawing);
  applyCanvasSize(embed, drawing);

  const linksHost = embed.querySelector('.yanta-draw-links');
  if (linksHost && drawing) {
    renderLinkPills(linksHost, extractWikiTargetsFromScene(drawing));
  }
}

function bindResizeHandle(embed, sourceNoteId, drawingId) {
  const surface = embed.getAttribute('data-draw-surface') || 'preview';
  if (surface !== 'editor') return;

  const handle = embed.querySelector('.yanta-draw-resize-handle');
  const inlineHost = embed.querySelector('.yanta-draw-inline-host');
  if (!handle || !inlineHost || handle.dataset.bound === '1') return;

  handle.dataset.bound = '1';

  let startY = 0;
  let startH = 0;
  let dragging = false;
  let pointerId = null;

  const cleanupDrag = () => {
    dragging = false;
    pointerId = null;

    document.documentElement.classList.remove('yanta-draw-is-resizing');

    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('pointerup', onUp, true);
    document.removeEventListener('pointercancel', onUp, true);
  };

  const onMove = (e) => {
    if (!dragging) return;
    if (pointerId != null && e.pointerId !== pointerId) return;

    e.preventDefault();
    e.stopPropagation();

    const nextH = Math.max(180, Math.min(5000, startH + (e.clientY - startY)));

    inlineHost.style.height = Math.round(nextH) + 'px';

    const api = inlineApis.get(embed);

    try {
      api?.refresh?.();
    } catch {}
  };

  const onUp = (e) => {
    if (!dragging) return;
    if (pointerId != null && e.pointerId !== pointerId) return;

    e?.preventDefault?.();
    e?.stopPropagation?.();

    try {
      handle.releasePointerCapture?.(pointerId);
    } catch {}

    cleanupDrag();

    const current = getDrawing(sourceNoteId, drawingId);
    if (!current) return;

    const oldSize = canvasSizeOf(current);
    const nextHeight = Math.round(inlineHost.getBoundingClientRect().height);

    if (Math.abs(nextHeight - oldSize.height) < 3) return;

    updateDrawingMeta(sourceNoteId, drawingId, {
      canvas: {
        width: oldSize.width,
        height: nextHeight,
      },
    }, 'draw-resize');

    window.dispatchEvent(new CustomEvent('yanta-drawing-updated', {
      detail: { noteId: sourceNoteId, drawingId },
    }));

    toast(t('draw.heightSet', { height: nextHeight }), 'success');
  };

  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();

    dragging = true;
    pointerId = e.pointerId;
    startY = e.clientY;
    startH = inlineHost.getBoundingClientRect().height;

    document.documentElement.classList.add('yanta-draw-is-resizing');

    try {
      handle.setPointerCapture?.(e.pointerId);
    } catch {}

    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
  }, true);

  handle.addEventListener('dblclick', (e) => {
    e.preventDefault();
    e.stopPropagation();

    const current = getDrawing(sourceNoteId, drawingId);
    if (!current) return;

    const oldSize = canvasSizeOf(current);
    const nextHeight = 420;

    inlineHost.style.height = nextHeight + 'px';

    updateDrawingMeta(sourceNoteId, drawingId, {
      canvas: {
        width: oldSize.width,
        height: nextHeight,
      },
    }, 'draw-resize-reset');

    window.dispatchEvent(new CustomEvent('yanta-drawing-updated', {
      detail: { noteId: sourceNoteId, drawingId },
    }));

    toast(t('draw.heightReset'), 'success');
  });
}

async function mountInlineDrawing(embed, sourceNoteId, drawingId, drawing) {
  const inlineHost = embed.querySelector('.yanta-draw-inline-host');
  const linksHost = embed.querySelector('.yanta-draw-links');

  if (!inlineHost) return;

  const reactMount = ensureInlineReactMount(inlineHost);

  const surface = embed.getAttribute('data-draw-surface') || 'preview';
  const readOnlyShare = state.notes.get(sourceNoteId)?.spaceRole === 'read';
  const editable = (surface === 'editor' || embed.dataset.drawLive === '1') && !readOnlyShare;

  embed.setAttribute('data-note-id', sourceNoteId);

  updateEmbedFromDrawing(embed, drawing);
  bindResizeHandle(embed, sourceNoteId, drawingId);

  const { React, ReactDOM } = await loadReact();
  const { Excalidraw } = await loadExcalidraw();

  if (inlineRoots.has(inlineHost)) {
    updateEmbedFromDrawing(embed, drawing);
    return;
  }

  const root = ReactDOM.createRoot(reactMount);
  inlineRoots.set(inlineHost, root);

  function InlineDrawing() {
    const apiRef = React.useRef(null);

    const [theme, setTheme] = React.useState(currentExcalidrawTheme());
    const [links, setLinks] = React.useState(extractWikiTargetsFromScene(drawing));

    const writerRef = React.useRef(null);

    if (!writerRef.current && editable) {
      writerRef.current = createSurfaceSceneWriter({
        noteId: sourceNoteId,
        drawingId,
        baseline: drawing,
        getApi: () => apiRef.current,
        onPersisted: (scene) => {
          updateEmbedFromDrawing(embed, scene);
          setLinks(extractWikiTargetsFromScene(scene));
        },
      });
    }

    React.useEffect(() => {
      return () => writerRef.current?.dispose();
    }, []);

    React.useEffect(() => {
      const entry = getNoteDoc(sourceNoteId);
      const drawings = entry.doc.getMap('drawings');

      const observer = (event) => {
        if (!event.keysChanged.has(drawingId)) return;

        const writer = writerRef.current;

        if (writer?.isOwnOrigin(event.transaction.origin)) return;

        const next = writer
          ? foreignDrawingSceneToApply(writer, sourceNoteId, drawingId)
          : getDrawing(sourceNoteId, drawingId);

        if (!next) return;

        updateEmbedFromDrawing(embed, next);
        setLinks(extractWikiTargetsFromScene(next));

        if (apiRef.current) {
          applyPersistedDrawingToApi(apiRef.current, next);
        }
      };

      drawings.observe(observer);

      return () => {
        try {
          drawings.unobserve(observer);
        } catch {}
      };
    }, []);

    React.useEffect(() => {
      const update = () => {
        setTheme(currentExcalidrawTheme());

        requestAnimationFrame(() => {
          try {
            apiRef.current?.refresh?.();
          } catch {}
        });
      };

      window.addEventListener('yanta-theme-change', update);

      return () => {
        window.removeEventListener('yanta-theme-change', update);
      };
    }, []);

    React.useEffect(() => {
      if (linksHost) renderLinkPills(linksHost, links);
    }, [links.join('\n')]);

    React.useEffect(() => {
      const ro = new ResizeObserver(() => {
        requestAnimationFrame(() => {
          try {
            apiRef.current?.refresh?.();
          } catch {}
        });
      });

      ro.observe(inlineHost);

      return () => ro.disconnect();
    }, []);

    React.useEffect(() => {
    bindWikiPreviewInteractions(inlineHost, apiRef, editable);

    if (editable) {
        bindNoteDropToDrawing(inlineHost, apiRef, true);
        bindNativeExcalidrawContextMenuPatch(inlineHost, apiRef, true);
        bindDrawWikiAutocomplete(inlineHost, apiRef, true);
    }

    return () => destroyDrawSelectionMenu(inlineHost);
    }, []);

    const saveScene = (elements, appState, files) => {
      rememberDrawToolLock(appState?.activeTool?.locked);
      enforceLayerOrder(apiRef.current, sourceNoteId, drawingId, elements, appState);
      writerRef.current?.note(elements, appState, files);
    };

    const onLinkOpen = (element, event) => {
      const noteId = noteIdFromLink(element?.link);
      if (noteId && state.notes.has(noteId)) {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        showNotePreview(noteId, event?.clientX || window.innerWidth / 2, event?.clientY || window.innerHeight / 2);
        return;
      }
    };

    return React.createElement(Excalidraw, {
      initialData: initialDataForDrawing(
        drawing,
        excalidrawLibraryInitialData()
      ),
      theme,
      name: drawing.title || t('draw.untitled'),
      libraryReturnUrl: excalidrawLibraryReturnUrl(),

      excalidrawAPI: (api) => {
        apiRef.current = api;
        inlineApis.set(embed, api);
        dropEmbedCardSoon(inlineHost);

        dispatchDrawApiReadyDeferred({
          noteId: sourceNoteId,
          drawingId,
          api,
          embed,
          surface,
        });

        if (editable) {
          bindDrawSelectionMenu(inlineHost, api, DRAW_SELECTION_MENU_OPTIONS);
        }

        addFilesToExcalidrawApi(api, drawing.files);

        setTimeout(() => {
          try {
            api.refresh?.();
          } catch {}
        }, 60);
      },

      viewModeEnabled: !editable,
      zenModeEnabled: false,
      gridModeEnabled: false,

      UIOptions: {
        canvasActions: editable
          ? {
              loadScene: false,
              saveAsImage: false,
              export: false,
              clearCanvas: true,
              toggleTheme: false,
            }
          : {
              loadScene: false,
              saveAsImage: false,
              export: false,
              clearCanvas: false,
              toggleTheme: false,
            },
      },

      detectScroll: true,
      autoFocus: false,
      onChange: editable ? saveScene : undefined,
      onLibraryChange: persistDrawLibraryItems,
      onLinkOpen,
    });
  }

  root.render(React.createElement(InlineDrawing));
}

// ------------------------------------------------------------
// Embeds: a live canvas or a static card
//
// A drawing in a note is either the live Excalidraw editor or a card — a
// rendered picture of it. Phones always show the card; a tap opens the
// fullscreen editor, which is the only place drawing on a phone works well.
// On a computer the editor pane draws in place (while the text around it
// stays readable), and the reading pane shows the card until it is clicked.
//
// Live editors mount only near the viewport and fall back to their card
// after a minute off screen: every live Excalidraw is a React tree, a canvas
// and a scene writer, and a long note with several drawings used to keep
// them all running.
// ------------------------------------------------------------

const DRAW_EMBED_PARK_AFTER_MS = 60_000;

let liveEmbedObserver = null;

function wantsLiveEmbed(embed) {
  if (isMobileDrawUx()) return false;

  return (
    embed.getAttribute('data-draw-surface') === 'editor' ||
    embed.dataset.drawLive === '1'
  );
}

function embedRef(embed) {
  return {
    drawingId: embed.getAttribute('data-draw-id') || '',
    noteId: embed.getAttribute('data-note-id') || state.currentNoteId || '',
  };
}

function observeLiveEmbed(embed) {
  liveEmbedObserver ||= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const target = entry.target;

      if (entry.isIntersecting) {
        clearTimeout(target._drawParkTimer);
        target._drawParkTimer = 0;
        mountLiveEmbed(target).catch((err) => console.warn('[YANTA Draw] could not mount drawing', err));
        continue;
      }

      if (!liveEmbedMounted(target)) continue;

      clearTimeout(target._drawParkTimer);
      target._drawParkTimer = setTimeout(() => parkLiveEmbed(target), DRAW_EMBED_PARK_AFTER_MS);
    }
  }, { rootMargin: '600px 0px' });

  liveEmbedObserver.observe(embed);
}

function liveEmbedMounted(embed) {
  const inlineHost = embed.querySelector('.yanta-draw-inline-host');
  return !!inlineHost && inlineRoots.has(inlineHost);
}

async function mountLiveEmbed(embed) {
  if (!embed.isConnected || !wantsLiveEmbed(embed) || liveEmbedMounted(embed)) return;

  const { drawingId, noteId } = embedRef(embed);
  const hit = findDrawing(drawingId, noteId);

  if (!hit) {
    await hydrateDrawEmbed(embed);
    return;
  }

  await mountInlineDrawing(embed, hit.noteId, drawingId, hit.drawing);
}

/** Puts a live editor that has been off screen for a while back to its card. */
function parkLiveEmbed(embed) {
  embed._drawParkTimer = 0;

  if (!embed.isConnected || !liveEmbedMounted(embed)) return;

  // Never under the user's hands.
  if (embed.classList.contains('is-active') || embed.contains(document.activeElement)) return;

  const { drawingId, noteId } = embedRef(embed);
  const hit = findDrawing(drawingId, noteId);
  if (!hit) return;

  renderDrawCard(embed, hit);
  unmountInlineHost(embed.querySelector('.yanta-draw-inline-host'), { keepCard: true });
}

/** Last stored picture of a drawing, or a quiet placeholder for an empty one. */
function renderDrawCard(embed, hit) {
  const inlineHost = embed.querySelector('.yanta-draw-inline-host');
  if (!inlineHost) return;

  let card = inlineHost.querySelector(':scope > .yanta-draw-card');

  if (!card) {
    card = document.createElement('button');
    card.type = 'button';
    card.className = 'yanta-draw-card';
    card.setAttribute('data-draw-action', 'open-card');
    card.innerHTML = `
      <img class="yanta-draw-card-img" alt="" decoding="async" draggable="false">
      <span class="yanta-draw-card-hint"></span>
    `;

    if (!inlineRoots.has(inlineHost)) inlineHost.replaceChildren(card);
    else inlineHost.append(card);
  }

  const mobile = isMobileDrawUx();
  const empty = !liveDrawingElements(hit.drawing).length;
  const hint = card.querySelector('.yanta-draw-card-hint');

  embed.classList.add('is-card');
  embed.classList.toggle('is-card-fluid', !wantsLiveEmbed(embed));
  card.classList.toggle('is-empty', empty);
  card.setAttribute('aria-label', t('draw.openDrawing', { title: hit.drawing.title || t('draw.untitled') }));

  const { height } = canvasSizeOf(hit.drawing);
  embed.style.setProperty('--yanta-draw-card-max-h', `${height}px`);

  if (hint) {
    hint.innerHTML = empty
      ? `${lucide('pencil', 15)}<span>${escapeHtml(mobile ? t('draw.tapToDraw') : t('draw.clickToDraw'))}</span>`
      : `${lucide(mobile ? 'maximize-2' : 'pencil', 14)}<span>${escapeHtml(mobile ? t('draw.tapToOpen') : t('draw.clickToEdit'))}</span>`;
  }

  const img = card.querySelector('.yanta-draw-card-img');
  if (!img) return;

  if (empty) {
    img.removeAttribute('src');
    return;
  }

  drawingPreviewUrl(hit.noteId, hit.drawingId).then((url) => {
    if (url && img.getAttribute('src') !== url) img.src = url;
  }).catch(() => {});
}

/*
  A drawing that is not there (yet): the note arrived before the drawing
  synced, or its doc is still loading. Never a dead end — the embed watches
  the note's drawings and fills in by itself the moment the drawing shows up.
*/
function showMissingEmbed(embed, drawingId, noteId) {
  const inlineHost = embed.querySelector('.yanta-draw-inline-host');
  const linksHost = embed.querySelector('.yanta-draw-links');

  embed.classList.add('missing');
  embed.classList.remove('is-card', 'is-card-fluid');
  updateEmbedHeader(embed, null);

  if (linksHost) linksHost.replaceChildren();

  if (inlineHost) {
    unmountInlineHost(inlineHost);
    inlineHost.innerHTML = `
      <div class="yanta-draw-missing-body">
        ${lucide('cloud-download', 18)}
        <span>${escapeHtml(t('draw.missing'))}</span>
      </div>
    `;
  }

  if (!noteId || !state.notes.has(noteId) || embed._drawMissingWatch) return;

  const drawings = getNoteDoc(noteId).doc.getMap('drawings');
  const watch = (event) => {
    if (!event.keysChanged.has(drawingId)) return;
    stopWatchingMissing(embed);
    hydrateDrawEmbed(embed).catch(() => {});
  };

  drawings.observe(watch);
  embed._drawMissingWatch = () => {
    try {
      drawings.unobserve(watch);
    } catch {}
  };
}

function stopWatchingMissing(embed) {
  embed._drawMissingWatch?.();
  embed._drawMissingWatch = null;
}

/*
  Cards follow the drawing too — edits from another device, or from the same
  drawing open fullscreen — without anything live on screen.
*/
function watchCardDrawing(embed, noteId, drawingId) {
  if (embed._drawCardWatch?.noteId === noteId) return;

  embed._drawCardWatch?.stop();

  const drawings = getNoteDoc(noteId).doc.getMap('drawings');
  let timer = 0;

  const watch = (event) => {
    if (!event.keysChanged.has(drawingId) || liveEmbedMounted(embed)) return;

    clearTimeout(timer);
    timer = setTimeout(() => {
      const hit = findDrawing(drawingId, noteId);
      if (!hit) return;

      updateEmbedFromDrawing(embed, hit.drawing);
      renderDrawCard(embed, hit);
    }, 350);
  };

  drawings.observe(watch);

  embed._drawCardWatch = {
    noteId,
    stop: () => {
      clearTimeout(timer);
      try {
        drawings.unobserve(watch);
      } catch {}
    },
  };
}

function releaseEmbed(embed) {
  stopWatchingMissing(embed);
  embed._drawCardWatch?.stop();
  embed._drawCardWatch = null;
  clearTimeout(embed._drawParkTimer);
  embed._drawParkTimer = 0;
  liveEmbedObserver?.unobserve(embed);
  embed._drawReleaseDoc?.();
  embed._drawReleaseDoc = null;
  embed._drawHydrated = false;
}

function refreshDrawEmbeds(root = document) {
  const nodes = [...root.querySelectorAll?.('.yanta-draw-embed[data-draw-id]') || []];

  for (const embed of nodes) {
    const { drawingId, noteId } = embedRef(embed);
    if (!drawingId) continue;

    const hit = findDrawing(drawingId, noteId);

    /*
      A synchronous miss proves nothing — the doc may still be loading, or
      was swapped out by the indexer. The old code tore the live editor down
      right here and printed "Drawing not found" until the next reload.
    */
    if (!hit) {
      hydrateDrawEmbed(embed).catch(() => {});
      continue;
    }

    embed.classList.remove('missing');
    embed.setAttribute('data-note-id', hit.noteId);
    updateEmbedFromDrawing(embed, hit.drawing);
    bindResizeHandle(embed, hit.noteId, drawingId);

    if (!liveEmbedMounted(embed) && embed.querySelector('.yanta-draw-card')) {
      renderDrawCard(embed, hit);
    }
  }
}

export async function hydrateDrawEmbeds(root = document) {
  injectDrawCss();

  const nodes = [...root.querySelectorAll?.('.yanta-draw-embed[data-draw-id]') || []];

  await Promise.all(nodes.map((embed) => hydrateDrawEmbed(embed).catch((err) => {
    console.warn('[YANTA Draw] could not show drawing', err);
  })));
}

async function hydrateDrawEmbed(embed) {
  const { drawingId, noteId: preferredNoteId } = embedRef(embed);
  if (!drawingId) return;

  bindEmbedActions(embed);

  const hit = await resolveDrawingRefAsync(drawingId, preferredNoteId);

  if (!embed.isConnected) return;

  if (!hit) {
    showMissingEmbed(embed, drawingId, preferredNoteId);
    return;
  }

  stopWatchingMissing(embed);

  embed.classList.remove('missing');
  embed.setAttribute('data-note-id', hit.noteId);

  if (!embed._drawReleaseDoc) embed._drawReleaseDoc = retainNoteDoc(hit.noteId);

  updateEmbedFromDrawing(embed, hit.drawing);
  bindResizeHandle(embed, hit.noteId, drawingId);
  watchCardDrawing(embed, hit.noteId, drawingId);

  const inlineHost = embed.querySelector('.yanta-draw-inline-host');
  if (!inlineHost) return;

  if (inlineRoots.has(inlineHost)) return;

  if (!embed.querySelector('.yanta-draw-card')) renderDrawCard(embed, hit);

  if (wantsLiveEmbed(embed)) observeLiveEmbed(embed);
}

/** Desktop reading pane: the card turns into the editor where it stands. */
function activateLiveEmbed(embed) {
  embed.dataset.drawLive = '1';
  embed.classList.add('is-live-edit');
  embed.classList.add('is-active');
  observeLiveEmbed(embed);
  mountLiveEmbed(embed).catch(() => {});
}

function openEmbedMoreMenu(embed, anchor, hit) {
  const rect = anchor.getBoundingClientRect();
  const { drawingId } = embedRef(embed);
  const wide = drawingWidthMode(hit.drawing) === 'wide';
  const editorSurface = embed.getAttribute('data-draw-surface') === 'editor' || embed.dataset.drawLive === '1';
  const readOnly = state.notes.get(hit.noteId)?.spaceRole === 'read';

  const items = [
    {
      label: t('draw.rename'),
      icon: 'pencil',
      disabled: readOnly,
      action: () => renameDrawing(hit.noteId, drawingId, {
        anchor: embed.querySelector('[data-draw-title]') || anchor,
      }),
    },
  ];

  if (!isMobileDrawUx()) {
    items.push({
      label: wide ? t('draw.widthNormal') : t('draw.widthWide'),
      icon: wide ? 'fold-horizontal' : 'unfold-horizontal',
      action: () => {
        updateDrawingMeta(hit.noteId, drawingId, {
          widthMode: wide ? 'normal' : 'wide',
        }, 'draw-width-mode');

        window.dispatchEvent(new CustomEvent('yanta-drawing-updated', {
          detail: { noteId: hit.noteId, drawingId },
        }));
      },
    });
  }

  if (editorSurface && liveEmbedMounted(embed) && !readOnly) {
    items.push({
      label: t('draw.linkSelection'),
      icon: 'file-plus',
      action: async () => {
        const api = inlineApis.get(embed);
        const note = await openNoteReferencePicker();

        if (!note || !api) return;

        if (await linkSelectedElementsToNote(api, note)) {
          toast(t('draw.linkedNote', { title: note.title || t('note.untitled') }), 'success');
        }
      },
    });
  }

  items.push({
    label: t('draw.download'),
    icon: 'download',
    action: () => openDrawingExportMenu(anchor, hit.noteId, drawingId),
  });

  if (!readOnly) {
    items.push('hr', {
      label: t('draw.delete'),
      icon: 'trash',
      danger: true,
      action: () => confirmDeleteDrawing(hit.noteId, drawingId, { anchor }),
    });
  }

  showMenu(rect.right, rect.bottom + 6, items, { align: 'end' });
}

async function openEmbedFullscreen(embed, hit) {
  const drawingId = hit.drawingId;

  /*
    Vorladen vor der Transition.
    Dadurch ist openDrawModal() im Transition-Callback schnell
    und kann den Fullscreen-Host synchron erzeugen.
  */
  await Promise.allSettled([
    loadReact(),
    loadExcalidraw(),
    getNoteDoc(hit.noteId).ready,
  ]);

  await withDrawingViewTransition(
    drawingId,
    () => {
      openDrawModal(drawingId, hit.noteId, {
        transition: false,
        preparedHit: hit,
        initialTool: isMobileDrawUx() ? 'freedraw' : null,
      }).catch((err) => {
        console.error('[YANTA Draw] could not open fullscreen drawing', err);
        toast(t('draw.openFailed'), 'error');
      });
    },
    {
      source: embed,
      targetGetter: () => document.querySelector('.yanta-draw-fullscreen-host'),
    }
  );
}

function bindEmbedActions(embed) {
  if (embed.dataset.drawBound === '1') return;
  embed.dataset.drawBound = '1';

  embed.addEventListener('pointerdown', () => {
    document.querySelectorAll('.yanta-draw-embed.is-active').forEach((n) => {
      if (n !== embed) n.classList.remove('is-active');
    });

    embed.classList.add('is-active');
  });

  if (!activeEmbedCloseBound) {
    activeEmbedCloseBound = true;

    document.addEventListener('pointerdown', (e) => {
      document.querySelectorAll('.yanta-draw-embed.is-active').forEach((n) => {
        if (!n.contains(e.target)) n.classList.remove('is-active');
      });
    }, true);

    // Rotating a tablet or resizing past the phone breakpoint changes which
    // embeds are live.
    DRAW_MOBILE_MQ?.addEventListener?.('change', () => {
      document.querySelectorAll('.yanta-draw-embed[data-draw-id]').forEach((n) => {
        if (wantsLiveEmbed(n)) {
          observeLiveEmbed(n);
          return;
        }

        if (liveEmbedMounted(n)) {
          const { drawingId, noteId } = embedRef(n);
          const hit = findDrawing(drawingId, noteId);
          if (!hit) return;

          renderDrawCard(n, hit);
          unmountInlineHost(n.querySelector('.yanta-draw-inline-host'), { keepCard: true });
        }
      });
    });
  }

  embed.addEventListener('click', async (e) => {
    const btn = e.target.closest?.('[data-draw-action]');
    const title = e.target.closest?.('[data-draw-title]');

    if (!btn && !title) return;

    const action = btn?.getAttribute('data-draw-action') || '';

    e.preventDefault();
    e.stopPropagation();

    const { drawingId, noteId: preferredNoteId } = embedRef(embed);
    const hit = await resolveDrawingRefAsync(drawingId, preferredNoteId);

    if (!hit) {
      toast(t('draw.missing'), 'error');
      return;
    }

    if (title && !btn) {
      if (state.notes.get(hit.noteId)?.spaceRole === 'read') return;

      await renameDrawing(hit.noteId, drawingId, {
        anchor: title,
      });
      return;
    }

    if (action === 'open-card') {
      if (wantsLiveEmbed(embed) || (!isMobileDrawUx() && embed.getAttribute('data-draw-surface') !== 'editor')) {
        if (!isMobileDrawUx() && state.notes.get(hit.noteId)?.spaceRole !== 'read') {
          activateLiveEmbed(embed);
          return;
        }
      }

      await openEmbedFullscreen(embed, hit);
      return;
    }

    if (action === 'more') {
      openEmbedMoreMenu(embed, btn, hit);
      return;
    }

    if (action === 'present') {
      window.dispatchEvent(new CustomEvent('yanta-present-drawing', {
        detail: { noteId: hit.noteId, drawingId },
      }));
      return;
    }

    if (action === 'fullscreen') {
      await openEmbedFullscreen(embed, hit);
    }
  });
}

function setFullscreenSlidesButtonActive(open) {
  const btn = document.querySelector('[data-draw-head-slides]');
  if (!btn) return;

  btn.setAttribute('aria-pressed', open ? 'true' : 'false');
  btn.classList.toggle('is-active', !!open);
}

window.addEventListener('yanta-fullscreen-slides-visibility', (e) => {
  setFullscreenSlidesButtonActive(e.detail?.open === true);
});

window.addEventListener('yanta-draw-layers-visibility', (e) => {
  const btn = document.querySelector('[data-draw-head-layers]');
  if (!btn) return;

  const open = e.detail?.open === true;

  btn.setAttribute('aria-pressed', open ? 'true' : 'false');
  btn.classList.toggle('is-active', open);
});

/*
  The layers panel belongs to one open drawing. Loaded lazily, so it is only
  reached when the module is in memory — which it is exactly when a panel
  could still be on screen.
*/
window.addEventListener('yanta-draw-fullscreen-closed', () => {
  import('./layers/layers-ui.js')
    .then((m) => m.closeLayersPanel())
    .catch(() => {});
});

export async function openDrawModal(
  drawingId,
  noteId = state.currentNoteId,
  {
    initialTool = null,
    transition = true,
    transitionFrom = null,
    preparedHit = null,
    fromHistory = false,
  } = {}
) {
  if (!drawingId) return;

  ensureModal();

  /*
    Wichtig für View Transition:
    Wenn preparedHit übergeben wird, darf hier vor dem Erzeugen des
    Fullscreen-Hosts KEIN await passieren. Sonst existiert das Target
    im startViewTransition-updateCallback noch nicht.
  */
  const hit = preparedHit || await resolveDrawingRefAsync(drawingId, noteId);

  if (!hit) {
    toast(t('draw.notFoundId', { id: `draw://${drawingId}` }), 'error');
    return;
  }

  const sourceNoteId = hit.noteId;
  const current = hit.drawing;

  const shouldSelectInitialTool =
    initialTool &&
    Array.isArray(current.elements) &&
    current.elements.filter((el) => el && !el.isDeleted).length === 0;

  const entry = getNoteDoc(sourceNoteId);

  if (active.unobserve) {
    active.unobserve();
    active.unobserve = null;
  }

  if (reactRoot) {
    try {
      reactRoot.unmount();
    } catch {}

    reactRoot = null;
  }

  if (host) {
    unmountDrawEmbeds(host);
    host.replaceChildren();
  }

  active = {
    noteId: sourceNoteId,
    drawingId,
    api: null,
    unobserve: null,
  };

  setModalDrawingTitle(drawingId, current);

  const wasClosed = modal.hidden !== false;

  modal.hidden = false;

  registerDrawOverlayRoute();

  if (!fromHistory && wasClosed) {
    pushOverlayState('draw-fullscreen', {
      drawingId,
      noteId: sourceNoteId,
    });
  }

  /*
    Fullscreen-Host SYNCHRON erzeugen.
    Genau dieses Element braucht die View Transition als neues Target.
  */
  const fullscreenHost = document.createElement('div');
  fullscreenHost.className = 'yanta-draw-fullscreen-host';
  host.append(fullscreenHost);

  try {
    fullscreenHost.getBoundingClientRect();
  } catch {}

  /*
    Ab hier sind awaits okay, weil das Transition-Target bereits im DOM ist.
  */
  await entry.ready;

  const [
    { React, ReactDOM },
    { Excalidraw },
  ] = await Promise.all([
    loadReact(),
    loadExcalidraw(),
  ]);

  const drawings = entry.doc.getMap('drawings');

  function FullscreenDrawing() {
    const apiRef = React.useRef(null);

    const [theme, setTheme] = React.useState(currentExcalidrawTheme());

    const writerRef = React.useRef(null);

    if (!writerRef.current) {
      writerRef.current = createSurfaceSceneWriter({
        noteId: sourceNoteId,
        drawingId,
        baseline: current,
        getApi: () => apiRef.current,
      });
    }

    React.useEffect(() => {
      return () => writerRef.current?.dispose();
    }, []);

    React.useEffect(() => {
      const observer = (event) => {
        if (!event.keysChanged.has(drawingId)) return;

        const writer = writerRef.current;

        if (writer.isOwnOrigin(event.transaction.origin)) return;

        const next = foreignDrawingSceneToApply(writer, sourceNoteId, drawingId);
        if (!next) return;

        setModalDrawingTitle(drawingId, next);

        if (apiRef.current) {
          applyPersistedDrawingToApi(apiRef.current, next);
        }
      };

      drawings.observe(observer);

      let unobserved = false;

      const cleanupObserver = () => {
        if (unobserved) return;

        unobserved = true;

        try {
          drawings.unobserve(observer);
        } catch {}
      };

      active.unobserve = cleanupObserver;

      return cleanupObserver;
    }, []);

    React.useEffect(() => {
      const update = () => {
        setTheme(currentExcalidrawTheme());

        requestAnimationFrame(() => {
          try {
            apiRef.current?.refresh?.();
          } catch {}
        });
      };

      window.addEventListener('yanta-theme-change', update);

      return () => {
        window.removeEventListener('yanta-theme-change', update);
      };
    }, []);

    React.useEffect(() => {
      bindNoteDropToDrawing(fullscreenHost, apiRef, true);
      bindWikiPreviewInteractions(fullscreenHost, apiRef, true);
      bindNativeExcalidrawContextMenuPatch(fullscreenHost, apiRef, true);
      bindDrawWikiAutocomplete(fullscreenHost, apiRef, true);

      return () => destroyDrawSelectionMenu(fullscreenHost);
    }, []);

    React.useEffect(() => {
      const ro = new ResizeObserver(() => {
        requestAnimationFrame(() => {
          try {
            apiRef.current?.refresh?.();
          } catch {}
        });
      });

      ro.observe(fullscreenHost);

      const timers = [
        setTimeout(() => apiRef.current?.refresh?.(), 0),
        setTimeout(() => apiRef.current?.refresh?.(), 50),
        setTimeout(() => apiRef.current?.refresh?.(), 180),
      ];

      return () => {
        ro.disconnect();
        timers.forEach(clearTimeout);
      };
    }, []);

    const onChange = (elements, appState, files) => {
      rememberDrawToolLock(appState?.activeTool?.locked);
      enforceLayerOrder(apiRef.current, sourceNoteId, drawingId, elements, appState);
      writerRef.current?.note(elements, appState, files);
    };

    const onLinkOpen = (element, event) => {
      const noteId = noteIdFromLink(element?.link);
      if (noteId && state.notes.has(noteId)) {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        showNotePreview(noteId, event?.clientX || window.innerWidth / 2, event?.clientY || window.innerHeight / 2);
      }
    };

    return React.createElement(Excalidraw, {
      initialData: initialDataForDrawing(
        current,
        {
          ...excalidrawLibraryInitialData(),

          appState: {
            ...cleanAppState(current.appState || {}),

            ...(shouldSelectInitialTool
              ? {
                  activeTool: {
                    type: initialTool,
                  },
                }
              : {}),
          },
        }
      ),
      theme,
      name: current.title || t('draw.untitled'),
      libraryReturnUrl: excalidrawLibraryReturnUrl(),

      excalidrawAPI: (api) => {
        apiRef.current = api;
        active.api = api;

        dispatchDrawApiReadyDeferred({
          noteId: sourceNoteId,
          drawingId,
          api,
          embed: null,
          surface: 'fullscreen',
        });

        bindDrawSelectionMenu(fullscreenHost, api, DRAW_SELECTION_MENU_OPTIONS);

        addFilesToExcalidrawApi(api, current.files);

        if (shouldSelectInitialTool) {
          requestAnimationFrame(() => {
            try {
              api.setActiveTool?.({
                type: initialTool,
                locked: drawToolLock,
              });
            } catch {}
          });
        }

        requestAnimationFrame(() => {
          try {
            api.refresh?.();
          } catch {}
        });

        setTimeout(() => {
          try {
            api.refresh?.();
          } catch {}
        }, 80);
      },

      UIOptions: {
        canvasActions: {
          loadScene: false,
          saveAsImage: false,
          export: false,
          clearCanvas: true,
          toggleTheme: false,
        },
      },

      detectScroll: true,
      autoFocus: true,
      onChange,
      onLibraryChange: persistDrawLibraryItems,
      onLinkOpen,
    });
  }

  reactRoot = ReactDOM.createRoot(fullscreenHost);
  reactRoot.render(React.createElement(FullscreenDrawing));
}

function closeDrawModalRaw() {
  if (!modal) return;

  const closingDrawingId = active.drawingId;
  const closingNoteId = active.noteId;

  hideNotePreviewPopover();

  modal.hidden = true;

  if (active.unobserve) {
    const unobserve = active.unobserve;
    active.unobserve = null;
    unobserve();
  }

  if (reactRoot) {
    try {
      reactRoot.unmount();
    } catch {}

    reactRoot = null;
  }

  if (host) {
    unmountDrawEmbeds(host);
    host.replaceChildren();
  }

  window.dispatchEvent(new CustomEvent('yanta-draw-fullscreen-closed', {
    detail: {
      noteId: closingNoteId,
      drawingId: closingDrawingId,
    },
  }));

  active = {
    noteId: null,
    drawingId: null,
    api: null,
    unobserve: null,
  };
}

export async function closeDrawModal({
  transition = true,
  fromHistory = false,
} = {}) {
  if (!modal) return;

  if (!fromHistory && drawFullscreenIsOpen()) {
    closeTopOverlay(() => {
      closeDrawModal({
        transition,
        fromHistory: true,
      });
    });

    return;
  }

  const drawingId = active.drawingId;
  const source = document.querySelector('.yanta-draw-fullscreen-host');

  if (!transition || !drawingId) {
    clearDrawingViewTransitionNames(drawingId);
    closeDrawModalRaw();
    return;
  }

  /*
    Wichtig:
    Innerhalb der View-Transition nur synchron den DOM-Zustand wechseln.
    Kein await nextFrame() im startViewTransition update callback.
  */
  await withDrawingViewTransition(
    drawingId,
    () => {
      closeDrawModalRaw();
    },
    {
      source,
      targetGetter: () => findInlineDrawEmbed(drawingId),
    }
  );

  /*
    Async Nacharbeiten NACH der Transition.
  */
  await nextFrame();

  refreshDrawEmbeds(document);
  clearDrawingViewTransitionNames(drawingId);
}
export function drawingToExcalidrawJson(noteId, drawingId) {
  const d = getDrawing(noteId, drawingId);
  if (!d) return null;

  return {
    type: 'excalidraw',
    version: 2,
    source: 'https://yanta.local/draw',
    elements: d.elements || [],
    appState: cleanAppState(d.appState || {}),
    files: d.files || {},
    yanta: {
      title: d.title || 'Drawing',
      canvas: d.canvas || { width: 760, height: 420 },

      // YANTA Slides extension.
      // Kept under yanta.* so ordinary Excalidraw importers can ignore it.
      slides: Array.isArray(d.slides) ? d.slides : [],
      slideDecks: Array.isArray(d.slideDecks) ? d.slideDecks : [],
      defaultSlideDeckId: d.defaultSlideDeckId || null,
      presentationSettings: d.presentationSettings || null,
    },
  };
}

function drawingExportBaseName(noteId, drawingId) {
  const note = state.notes.get(noteId);
  const d = getDrawing(noteId, drawingId);

  return `${safeFilename(d?.title || note?.title || 'drawing')}-${drawingId}`;
}

function markLatestDrawingExportMenu() {
  const menus = [...document.querySelectorAll('body > .ctx-menu')];
  const menu = menus.at(-1);

  if (!menu) return;

  menu.classList.add('yanta-draw-export-menu');

  /*
    Inline-Fallback, falls CSS noch nicht geladen ist oder von anderer
    Runtime-CSS-Reihenfolge überstimmt wird.
  */
  menu.style.zIndex = '1000';
}

function openDrawingExportMenu(anchor, noteId, drawingId) {
  if (!anchor) return;

  /*
    Wichtig:
    Der Download-Button selbst startet keine View Transition.
    Wenn aber von einer vorherigen Drawing-Transition stale
    view-transition-name Styles im DOM liegen, kann die nächste
    startViewTransition irgendwo in der App mit duplicate-name crashen.
    Daher hier defensiv bereinigen.
  */
  clearDrawingViewTransitionNames(drawingId);

  const r = anchor.getBoundingClientRect();

  showMenu(r.left, r.bottom + 6, [
    {
      label: 'Excalidraw',
      icon: 'file-json',
      action: () => {
        clearDrawingViewTransitionNames(drawingId);

        exportDrawing(noteId, drawingId, {
          format: 'excalidraw',
        });
      },
    },
    {
      label: 'WEBP',
      icon: 'image',
      action: () => {
        clearDrawingViewTransitionNames(drawingId);

        exportDrawing(noteId, drawingId, {
          format: 'webp',
        });
      },
    },
    {
      label: 'SVG',
      icon: 'file-code',
      action: () => {
        clearDrawingViewTransitionNames(drawingId);

        exportDrawing(noteId, drawingId, {
          format: 'svg',
        });
      },
    },
    {
      label: 'PDF',
      icon: 'file-text',
      action: () => {
        clearDrawingViewTransitionNames(drawingId);

        exportDrawing(noteId, drawingId, {
          format: 'pdf',
        });
      },
    },
  ]);

  /*
    showMenu() kommt aus tree.js und gibt das Menü nicht zurück.
    Deshalb markieren wir direkt danach das zuletzt erzeugte .ctx-menu.
  */
  markLatestDrawingExportMenu();

  /*
    showMenu() korrigiert die Position synchron, aber falls Layout/Fonts
    minimal später messen, setzen wir die Klasse nochmal im nächsten Frame.
  */
  requestAnimationFrame(() => {
    markLatestDrawingExportMenu();
  });
}

function exportDrawingExcalidraw(noteId, drawingId) {
  const json = drawingToExcalidrawJson(noteId, drawingId);

  if (!json) {
    toast(t('draw.notFound'), 'error');
    return;
  }

  const name = `${drawingExportBaseName(noteId, drawingId)}.excalidraw`;

  downloadBlob(
    new Blob([JSON.stringify(json, null, 2)], {
      type: 'application/json',
    }),
    name
  );
}

async function exportDrawingSvg(noteId, drawingId) {
  const d = getDrawing(noteId, drawingId);

  if (!d) {
    toast(t('draw.notFound'), 'error');
    return;
  }

  const { exportToSvg } = await loadExcalidraw();

  if (typeof exportToSvg !== 'function') {
    toast(t('draw.export.svgUnavailable'), 'error');
    return;
  }

  const svg = await exportToSvg({
    elements: liveDrawingElements(d),
    appState: {
      ...cleanAppState(d.appState || {}),
      exportBackground: true,
      viewBackgroundColor:
        currentExcalidrawTheme() === 'dark'
          ? '#121212'
          : '#ffffff',
    },
    files: d.files || {},
  });

  const data = new XMLSerializer().serializeToString(svg);
  const name = `${drawingExportBaseName(noteId, drawingId)}.svg`;

  downloadBlob(
    new Blob([data], {
      type: 'image/svg+xml;charset=utf-8',
    }),
    name
  );
}

async function exportDrawingWebp(noteId, drawingId) {
  const d = getDrawing(noteId, drawingId);

  if (!d) {
    toast(t('draw.notFound'), 'error');
    return;
  }

  const { exportToBlob } = await loadExcalidraw();

  if (typeof exportToBlob !== 'function') {
    toast(t('draw.export.webpUnavailable'), 'error');
    return;
  }

  const elements = liveDrawingElements(d);

  const blob = await exportToBlob({
    /*
      Wichtig:
      Excalidraw behält gelöschte Elemente als { isDeleted: true } in der Scene.
      exportToBlob() rendert diese in manchen Versionen trotzdem.
      Deshalb hier explizit nur live/non-deleted elements exportieren.
    */
    elements,

    appState: {
      ...cleanAppState(d.appState || {}),
      exportBackground: true,
      viewBackgroundColor:
        currentExcalidrawTheme() === 'dark'
          ? '#121212'
          : '#ffffff',
    },

    files: d.files || {},
    mimeType: 'image/webp',
    quality: 0.92,
  });

  const name = `${drawingExportBaseName(noteId, drawingId)}.webp`;

  downloadBlob(blob, name);
}

/**
 * Exports a drawing as PNG Blob for Chat embeds.
 *
 * Warum:
 * YANTA Chat Drawings are sent as normal Matrix m.image first, so every
 * Matrix client can display them. The following YANTA embed event only adds
 * metadata/actions for YANTA clients.
 */
export async function exportDrawingPngBlob({
  noteId,
  drawingId,
} = {}) {
  try {
    const id = String(drawingId || '').trim();
    const nId = String(noteId || '').trim();

    if (!nId || !id) {
      throw new Error('noteId and drawingId are required.');
    }

    const drawing = getDrawing(nId, id);

    if (!drawing) {
      throw new Error('Drawing not found.');
    }

    const { exportToBlob } = await loadExcalidraw();

    if (typeof exportToBlob !== 'function') {
      throw new Error('PNG export unavailable in this Excalidraw build.');
    }

    const blob = await exportToBlob({
      elements: liveDrawingElements(drawing),
      appState: {
        ...cleanAppState(drawing.appState || {}),
        exportBackground: true,
        viewBackgroundColor:
          currentExcalidrawTheme() === 'dark'
            ? '#121212'
            : '#ffffff',
      },
      files: drawing.files || {},
      mimeType: 'image/png',
    });

    if (!(blob instanceof Blob) || !blob.size) {
      throw new Error('Drawing PNG export returned an empty blob.');
    }

    return blob;
  } catch (err) {
    console.warn('[YANTA Draw] PNG blob export failed', err);
    toast(t('draw.export.failed'), 'error');
    throw err;
  }
}

async function exportDrawingPdf(noteId, drawingId) {
  const d = getDrawing(noteId, drawingId);

  if (!d) {
    toast(t('draw.notFound'), 'error');
    return;
  }

  const { exportToSvg } = await loadExcalidraw();

  if (typeof exportToSvg !== 'function') {
    toast(t('draw.export.pdfUnavailable'), 'error');
    return;
  }

  const svg = await exportToSvg({
    elements: liveDrawingElements(d),
    appState: {
      ...cleanAppState(d.appState || {}),
      exportBackground: true,
      viewBackgroundColor: '#ffffff',
    },
    files: d.files || {},
  });

  const data = new XMLSerializer().serializeToString(svg);

  const win = window.open('', '_blank');

  if (!win) {
    toast(t('draw.export.popupBlocked'), 'error');
    return;
  }

  win.document.write(`
    <!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>${escapeHtml(d.title || t('draw.untitled'))}</title>
        <style>
          @page {
            size: auto;
            margin: 12mm;
          }

          html,
          body {
            margin: 0;
            padding: 0;
            background: white;
          }

          body {
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
          }

          svg {
            max-width: 100%;
            max-height: 100vh;
          }
        </style>
      </head>
      <body>
        ${data}
      </body>
    </html>
  `);

  win.document.close();

  window.setTimeout(() => {
    try {
      win.focus();
      win.print();
    } catch {}
  }, 200);

  toast(t('draw.export.printHint'), 'success');
}

export async function exportDrawing(noteId, drawingId, {
  format = 'excalidraw',
} = {}) {
  try {
    if (format === 'excalidraw') {
      exportDrawingExcalidraw(noteId, drawingId);
      return;
    }

    if (format === 'svg') {
      await exportDrawingSvg(noteId, drawingId);
      return;
    }

    if (format === 'webp') {
      await exportDrawingWebp(noteId, drawingId);
      return;
    }

    if (format === 'pdf') {
      await exportDrawingPdf(noteId, drawingId);
      return;
    }

    exportDrawingExcalidraw(noteId, drawingId);
  } catch (err) {
    console.error('[YANTA Draw] export failed', err);
    toast(t('draw.export.failed'), 'error');
  }
}

// ------------------------------------------------------------
// Persistenter Drawing-Thumbnail-Cache (eigene Mini-IndexedDB).
//
// Warum:
// Dashboard-Thumbnails dürfen NICHT das komplette Excalidraw-Bundle
// erzwingen. Nach dem ersten Rendern liegt das Thumbnail als Data-URL
// persistiert vor und wird über eine Content-Signatur invalidiert.
// Bewusst eine eigene DB: kein Versions-Bump der Haupt-DB, keine
// Kopplung an Vault-Sync, verlustfrei löschbar.
// ------------------------------------------------------------
const THUMB_DB_NAME = 'yanta-thumbs';
let thumbDbPromise = null;

function thumbDb() {
  thumbDbPromise ||= new Promise((resolve) => {
    try {
      const req = indexedDB.open(THUMB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('thumbs', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return thumbDbPromise;
}

async function readPersistedThumb(key) {
  const db = await thumbDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const r = db.transaction('thumbs').objectStore('thumbs').get(key);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).then((stored) => (stored ? openRecord(stored, 'thumbs') : null)).catch(() => null);
}

// Sealed while the app lock is on: a thumbnail shows the drawing. A
// private folder's drawings get none at all (they stay in memory only).
function writePersistedThumb(entry) {
  if (state.notes.get(String(entry?.key || '').split(':')[0])?.privateFolderId) return;
  Promise.all([thumbDb(), sealRecord(entry, ['key'], 'thumbs')]).then(([db, sealed]) => {
    if (!db) return;
    try {
      db.transaction('thumbs', 'readwrite').objectStore('thumbs').put(sealed);
    } catch {}
  }).catch(() => {});
}

function deletePersistedThumb(key) {
  thumbDb().then((db) => {
    if (!db) return;
    try {
      db.transaction('thumbs', 'readwrite').objectStore('thumbs').delete(key);
    } catch {}
  });
}

function drawingThumbSignature(d) {
  const els = liveDrawingElements(d);
  let maxUpdated = 0;
  let versionSum = 0;
  for (const el of els) {
    maxUpdated = Math.max(maxUpdated, Number(el.updated || 0));
    versionSum += Number(el.version || 0);
  }
  return [
    'v1',
    els.length,
    versionSum,
    maxUpdated,
    currentExcalidrawTheme(),
  ].join(':');
}

/*
  The picture a drawing card shows. Raster on purpose: an SVG in an <img>
  cannot reach the page's fonts, so handwriting turned into a system font;
  a canvas export draws with the fonts Excalidraw loaded. Stored per drawing
  and theme next to the thumbnails, so a card never needs Excalidraw again
  until the drawing changes.
*/
const previewUrls = new Map(); // key -> { sig, url }
const previewRenders = new Map(); // key -> Promise<string>

export async function drawingPreviewUrl(noteId, drawingId) {
  const d = getDrawing(noteId, drawingId);
  if (!d || !liveDrawingElements(d).length) return '';

  const key = `preview:${noteId}:${drawingId}`;
  const sig = drawingThumbSignature(d);

  const memo = previewUrls.get(key);
  if (memo?.sig === sig) return memo.url;

  const pending = previewRenders.get(key);
  if (pending?.sig === sig) return pending.promise;

  const promise = (async () => {
    const remember = (blob) => {
      const url = URL.createObjectURL(blob);
      const old = previewUrls.get(key);
      previewUrls.set(key, { sig, url });
      if (old?.url) setTimeout(() => URL.revokeObjectURL(old.url), 30_000);
      return url;
    };

    const persisted = await readPersistedThumb(key);
    if (persisted?.sig === sig && persisted.blob instanceof Blob) return remember(persisted.blob);

    const { exportToBlob } = await loadExcalidraw();
    const dark = currentExcalidrawTheme() === 'dark';
    const scale = Math.min(3, Math.max(1, window.devicePixelRatio || 1));

    const blob = await exportToBlob({
      elements: liveDrawingElements(d).filter((el) => !isSlideFrameElement(el)),
      appState: {
        ...cleanAppState(d.appState || {}),
        exportBackground: true,
        exportWithDarkMode: dark,
        viewBackgroundColor: d.appState?.viewBackgroundColor || '#ffffff',
      },
      files: d.files || {},
      mimeType: 'image/webp',
      quality: 0.9,
      exportPadding: 18,
      maxWidthOrHeight: Math.round(1100 * scale),
    });

    writePersistedThumb({ key, sig, blob, updated: Date.now() });
    return remember(blob);
  })().finally(() => {
    if (previewRenders.get(key)?.promise === promise) previewRenders.delete(key);
  });

  previewRenders.set(key, { sig, promise });
  return promise;
}

export async function drawingThumbnailUrl(noteId, drawingId) {
  const key = `${noteId}:${drawingId}`;
  const d = getDrawing(noteId, drawingId);
  if (!d) {
    return thumbnailCache.get(key)?.url || '';
  }
  if (!liveDrawingElements(d).length) {
    const sig = 'empty:' + currentExcalidrawTheme();
    const memo = thumbnailCache.get(key);
    if (memo?.sig === sig) return memo.url;
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`
      <svg xmlns="http://www.w3.org/2000/svg" width="360" height="220" viewBox="0 0 360 220">
        <rect width="360" height="220" rx="14" fill="#121212"/>
        <text x="180" y="112" dominant-baseline="middle" text-anchor="middle" fill="#6ea8fe" font-family="system-ui" font-size="20">${escapeHtml(t('draw.untitled'))}</text>
      </svg>
    `)}`;
    thumbnailCache.set(key, { sig, url });
    return url;
  }
  const sig = drawingThumbSignature(d);
  /*
    1. In-Memory-Memo (wird bei yanta-drawing-updated geleert).
  */
  const memo = thumbnailCache.get(key);
  if (memo?.sig === sig) return memo.url;
  /*
    2. Persistenter Cache — der eigentliche Performance-Fix:
    Nach Reload KEIN Excalidraw-Load, solange sich das Drawing
    inhaltlich nicht geändert hat.
  */
  const persisted = await readPersistedThumb(key);
  if (persisted?.sig === sig && persisted.url) {
    thumbnailCache.set(key, { sig, url: persisted.url });
    return persisted.url;
  }
  /*
    3. Nur jetzt wirklich rendern (lädt Excalidraw lazy).
  */
  try {
    const { exportToSvg } = await loadExcalidraw();
    const svg = await exportToSvg({
      elements: liveDrawingElements(d),
      appState: {
        ...cleanAppState(d.appState || {}),
        exportBackground: true,
        viewBackgroundColor:
          currentExcalidrawTheme() === 'dark' ? '#121212' : '#ffffff',
      },
      files: d.files || {},

      // In-app thumbnail — fonts are already loaded, and inlining them would
      // hit the CSP-blocked glyph subsetting (see renderSlideSvgString).
      skipInliningFonts: true,
    });
    svg.setAttribute('width', '360');
    svg.setAttribute('height', '220');
    const data = new XMLSerializer().serializeToString(svg);
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data)}`;
    thumbnailCache.set(key, { sig, url });
    writePersistedThumb({ key, sig, url, updated: Date.now() });
    return url;
  } catch {
    return '';
  }
}

export async function importExcalidrawFileIntoCurrent(file) {
  if (!state.currentNoteId) {
    await importExcalidrawFileAsNote(file);
    return;
  }

  const data = JSON.parse(await file.text());
  const scene = normalizeDrawingScene(data);
  const drawingId = uid();

  setDrawing(state.currentNoteId, drawingId, {
    id: drawingId,
    title: file.name.replace(/\.excalidraw(\.json)?$/i, '') || t('draw.untitled'),
    canvas: scene.canvas || { width: 760, height: 420 },
    ...scene,
  }, 'draw-import');

  insertAtCursor(`\n\ndraw://${drawingId}\n\n`);
  toast(t('draw.imported'), 'success');

  window.dispatchEvent(new CustomEvent('yanta-drawing-updated', {
    detail: { noteId: state.currentNoteId, drawingId },
  }));
}

export async function importSvgFileAsDrawing(file) {
  if (!state.currentNoteId) {
    toast(t('draw.openNoteFirst'), 'error');
    return;
  }

  if (!file || file.type !== 'image/svg+xml') {
    toast(t('draw.pickSvg'), 'error');
    return;
  }

  const text = await file.text();
  const dataURL = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(text)))}`;

  const drawingId = uid();
  const fileId = uid();

  const imageElement = {
    id: uid(),
    type: 'image',
    x: 0,
    y: 0,
    width: 760,
    height: 420,
    angle: 0,
    strokeColor: 'transparent',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: Math.floor(Math.random() * 2 ** 31),
    version: 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    isDeleted: false,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
    fileId,
    scale: [1, 1],
    status: 'saved',
  };

  setDrawing(state.currentNoteId, drawingId, {
    id: drawingId,
    title: file.name.replace(/\.svg$/i, '') || 'SVG drawing',
    canvas: { width: 760, height: 420 },
    elements: [imageElement],
    appState: {},
    files: {
      [fileId]: {
        id: fileId,
        dataURL,
        mimeType: 'image/svg+xml',
        created: Date.now(),
        lastRetrieved: Date.now(),
      },
    },
  }, 'draw-svg-import');

  insertAtCursor(`\n\ndraw://${drawingId}\n\n`);
  toast(t('draw.svgImported'), 'success');

  window.dispatchEvent(new CustomEvent('yanta-drawing-updated', {
    detail: { noteId: state.currentNoteId, drawingId },
  }));
}

export async function importExcalidrawFileAsNote(file) {
  const data = JSON.parse(await file.text());

  return importExcalidrawDataAsNote(
    data,
    file.name.replace(/\.excalidraw(\.json)?$/i, '') || t('draw.untitled')
  );
}

export async function importExcalidrawDataAsNote(data, title = t('draw.untitled')) {
  const scene = normalizeDrawingScene(data);
  const noteId = uid();
  const drawingId = uid();

  const note = {
    id: noteId,
    title,
    type: 'markdown',
    folderId: state.currentNoteId ? state.notes.get(state.currentNoteId)?.folderId || null : null,
    tags: ['drawing'],
    pinned: false,
    created: Date.now(),
    updated: Date.now(),
  };

  state.notes.set(noteId, note);
  await store.notes.put(note);

  const entry = getNoteDoc(noteId);
  await entry.ready;

  entry.doc.getText('markdown').insert(0, `draw://${drawingId}\n`);

  setDrawing(noteId, drawingId, {
    id: drawingId,
    title,
    canvas: scene.canvas || { width: 760, height: 420 },
    ...scene,
  }, 'draw-import');

  state.searchIndex.set(noteId, [title, scene.text || ''].join(' ').toLowerCase());

  toast(t('draw.importedAsNote'), 'success');

  return { noteId, drawingId };
}

export function setupDraw() {
  injectDrawCss();
  registerDrawOverlayRoute();
  watchExcalidrawContextMenus();
  loadDrawLibraryItemsFromSettings().catch(() => {});
  loadDrawToolLockFromSettings().catch(() => {});

  window.addEventListener('yanta-create-drawing', () => createDrawingAndInsert());

  window.addEventListener('yanta-open-drawing', (e) => {
    const drawingId = e.detail?.drawingId || e.detail?.id;
    const noteId = e.detail?.noteId || state.currentNoteId;

    if (drawingId) openDrawModal(drawingId, noteId);
  });

  window.addEventListener('yanta-preview-rendered', () => hydrateDrawEmbeds(document));

  window.addEventListener('yanta-draw-hydrate', (e) => {
    hydrateDrawEmbeds(e.detail?.root || document);
  });

  window.addEventListener('yanta-draw-unmount', (e) => {
    unmountDrawEmbeds(e.detail?.root || document);
  });

  window.addEventListener('yanta-drawing-updated', () => {
    thumbnailCache.clear();
    refreshDrawEmbeds(document);
  });

  // Slides added or removed: "Present" appears or goes in the embed header.
  window.addEventListener('yanta-slides-updated', () => refreshDrawEmbeds(document));
}

export function drawingsAsZipEntries(noteId, enc = new TextEncoder()) {
  const out = [];

  for (const d of listDrawingsForNote(noteId)) {
    const json = drawingToExcalidrawJson(noteId, d.id);
    if (!json) continue;

    out.push({
      path: `drawings/${noteId}/${d.id}.excalidraw`,
      data: enc.encode(JSON.stringify(json, null, 2)),
    });
  }

  return out;
}
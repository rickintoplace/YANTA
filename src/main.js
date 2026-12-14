// ============================================================
// YANTA — Main entry point. Wires DOM events, hotkeys, drop overlay,
// pane divider, history navigation, view modes.
// ============================================================

import { ensureUnlockedAtBoot, lockNow, setupAutoLock } from './lock/app-lock.js';
import { setupRemoteWipe } from './lock/remote-wipe.js';
import { setupPrivateFolders } from './private/private-folders.js';
import { isChatEnabled } from './chat/chat-enabled.js';
import { installMobileTabBar } from './mobile-tab-bar.js';
import { $, state, store, openDB, toast, actionToast, cssColorToHex, safeCssColor, lucide, lucideCalendarDay, ensureLucideIcons, debounce, isPrivateCarrier } from './core.js';

import {
  reconcileOwnedSpaces,
  unreportedBrokenShares,
  markBrokenSharesReported,
} from './spaces/space-health.js';
import { initI18n, t } from './i18n/index.js';
import {
  loadAppearance,
  watchSystemTheme,
  openSettings,
  cycleAppearanceMode,
} from './settings.js';
import {
  openNote,
  newNote,
  newFolder,
  saveCurrentNote,
  deleteCurrentNote,
  togglePin,
  createWelcomeNote,
  rebuildWikilinkIndex,
  setNavSuppress,
  addTag,
  createNoteWithTitle,
  toggleTaskLineInNote,
  searchHaystack,
  markNoteReadOnlyForSession,
} from './notes.js';
import { renderTree, renderTagCloud, showMenu, closeMenu, currentFolderForNew } from './tree.js';
import { renderBacklinks, renderOutline, setupWikilinkHover, handleWikilinkClick } from './features.js';
import { openPalette, closePalette, buildCommandList, paletteMove, paletteAccept, paletteFilter } from './palette/palette.js';
import { openImageModal, closeImageModal, setupImage, pickImageFile, cleanupUnusedImages, insertImageAsRef } from './image.js';
import { openIconInsertPicker, openIconPicker } from './icon-picker.js';
import { focusEditorEnd, getView, ensureEditor, refreshEditorTitle } from './editor.js';
import { setupFormatToolbar } from './format-menu.js';
import { exportAsZip, exportNoteAsMd, exportBundle, exportEveryNoteMd, openExportMenu, importFiles, importItems, walkEntry } from './io.js';
import { syncRestore, syncConnect, syncDisconnect, syncFull, openSyncSetup, closeSyncSetup, syncMenu } from './sync.js';
import { openGraph, closeGraph, setupGraphInteractions, openGraphPane } from './graph.js';
import { wikilinkIndex } from './features-state.js';
import { getNoteDoc, noteMarkdown } from './yjs.js';
import {
  closeShareModal,
  stopSharing,
  restoreSharedNotes,
  handleShareUrl,
  renderShareIndicator,
} from './sharing.js';

import {
  handleSpaceUrl,
  restoreSpaces,
  installVaultSpaceRestore,
  spaceSessionForNote,
  stopSpaceShare,
} from './spaces/space-session.js';

import { setupSpaceMatrix } from './spaces/space-matrix.js';

import {
  openUnifiedShareModal,
  closeUnifiedShareModal,
  openPublicSharesManager,
} from './public-share/public-share-ui.js';

import {
  setupPublicShareAutoPublisher,
} from './public-share/public-share-publisher.js';
import { setupDraw, createDrawingAndInsert, importExcalidrawFileIntoCurrent, importExcalidrawLibraryFromUrl, excalidrawLibraryNameFromUrl } from './draw.js';
import { setupCitations, openCitationManager } from './citations.js';
import {
  installVaultStoreBridge,
  seedVaultFromLocalState,
} from './sync2/store-bridge.js';
import {
  setupDashboard,
  showDashboard,
  showDashboardPane,
  showDashboardFromNote,
  hideDashboard,
  isDashboardVisible,
  showDashboardFolderFromHistory,
  openNoteFromDashboardHistory,
  suppressDashboardAnimationsFor,
} from './dashboard.js';

import {
  setupDashboardMultiSelect,
} from './dashboard-multiselect.js';

import {
  setupDashboardContextMenu,
} from './dashboard-context-menu.js';

import {
  setupFloatingCreate,
} from './floating-create.js';

import {
  vaultJsonSnapshot,
  getVaultDoc,
  prepareVaultDoc,
  vaultNotesMap,
  vaultFoldersMap,
  vaultImagesMap,
  vaultTombstonesMap,
  safeJsonClone,
  encodeCompactVaultState,
  encodeVaultState,
} from './sync2/vault-doc.js';

import {
  createSync2DebugAppRuntime,
  createSync2BrokerAppRuntime,
  createSync2GoogleDriveAppRuntime,
  createSync2YantaCloudAppRuntime,
} from './sync2/app-engine.js';
import {
  exportSyncCapsule,
  pickAndImportSyncCapsule,
  copySyncCapsuleRecoveryKey,
  capsuleDebugSnapshot,
} from './sync2/capsule.js';
import {
  startVaultPokeSubscription,
  publishVaultPoke,
} from './sync2/vault-poke.js';
import {
  parseAppHash,
  pushNoteHistory,
  replaceNoteHistory,
  dashboardUrl,
  dashboardState,
  noteUrl,
  noteState,
  calendarUrl,
  calendarState,
  pushCalendarHistory,
  replaceCalendarHistory,
  pushCalendarEventHistory,
  replaceCalendarEventHistory,
  chatUrl,
  chatState,
  pushChatHistory,
  replaceChatHistory,
} from './navigation.js';
import {
  openCalendar,
  openCalendarEvent,
  openCalendarFromHistory,
  openCalendarPane,
  openNewCalendarEvent,
  closeCalendar,
  closeCalendarPane,
  calendarChoiceDialog,
  setupCalendarVaultBridge,
  ensureFullCalendar,
} from './calendar.js';
import {
  loadCalendarPreferences,
} from './calendar-preferences.js';
import {
  closeSidePane,
  takeViewBeforeSidePane,
} from './side-pane.js';
import {
  setupMobileSidebarController,
  closeMobileSidebar,
  openMobileSidebar,
} from './mobile-sidebar.js';
import {
  openCreateMenu,
  runCreateAction,
} from './create-actions.js';
import {
  setupAssistant,
  openAssistantSmart,
  openAssistantPane,
  openAssistantFloating,
} from './ai/assistant-ui.js';
import {
  setupSync2ProgressUi,
} from './sync2/sync-progress-ui.js';
import {
  setupSyncReminderUi,
} from './sync2/sync-reminder-ui.js';
import {
  notifySyncAuthRequired,
} from './sync2/sync-auth-notice.js';

// A magic-link sign-in that still needs the second factor (2FA). Read at
// load, before the hash router rewrites the hash; resumed once the app runs.
const BOOT_CLOUD_MFA_HASH = /^#cloud-login-mfa=/.test(location.hash) ? location.hash : '';
// Read before the router rewrites the hash to its own route.
const BOOT_PRESENT_SCREEN_HASH = /^#present-screen=/.test(location.hash) ? location.hash : '';

// Inside the Android app: no purchase or pricing calls to action (Google
// Play's payments policy) — styles.css hides them, billing-ui.js says so.
if (window.YantaAndroid) document.documentElement.dataset.storeApp = '1';

// Registers the calendar dashboard widget (side effect).
import './calendar-widget.js';
import './today-widget.js';
// Registers the dashboard information panel (side effect).
import './dashboard-info-panel.js';
import './pulse/pulse-inbox-widget.js';

import { setupCalendarWebReminders } from './calendar-web-reminders.js';
import { setupCalendarPushScheduler } from './push/calendar-push-scheduler.js';
import { setupPulseEngine } from './pulse/pulse-engine.js';
import { setupPulseWake } from './pulse/pulse-wake.js';
import { setupPulseBadge } from './pulse/pulse-badge.js';
import { ensureStarterRoutines } from './pulse/pulse-starters.js';
import { watchPulseDocForInbox } from './pulse/pulse-store.js';
import { refreshPushActiveState } from './push/web-push-client.js';
import {
  setupRss,
  openRssInbox,
  closeRssFullscreenUI,
  closeRssSourcesManagerUI,
} from './rss/rss-ui.js';
import {
  setupOverlayHistoryRouter,
} from './overlay-history.js';
import {
  setupNoteChrome,
} from './note-chrome.js';
import {
  setupEmptyDraftNoteCleanup,
} from './draft-notes.js';
import {
  createSidebarFootActions,
  renderSidebarFootActions,
  createSidebarFootOverflowMenuItems,
} from './sidebar-foot-actions.js';
import {
  ensureAiSessionsFolder,
} from './ai/ai-sessions.js';
import {
  bindMediaTimestampClicks,
} from './media/media-timestamps.js';
import {
  ensureLegalFooter,
} from './site/legal-footer.js';
import {
  SITE_PAGE_PATHS,
} from './site/legal-links.js';
import {
  mountSidebarLegalLinks,
} from './site/sidebar-legal-links.js';
import {
  setupSlides,
} from './slides/slides-ui.js';


import { hydrateLocalMetadataFromVaultDocOnStartup } from './sync2/startup-hydrate.js';

import {
  consumeNativeQuickAction,
  consumeNativeSharedPayload,
  setupAndroidBridge,
} from './native/android-bridge.js';

import { installPredictiveBack } from './native/predictive-back.js';

/*
  Chat (≈0.5 MB incl. the Matrix glue) loads on first use only. It is
  paused (chat/chat-enabled.js), and even when on it is not needed to paint
  the first screen. Synchronous callers (closeChat on route changes, Escape)
  use the module only if it is already loaded: an unloaded chat cannot be
  open.
*/
let chatUiModule = null;

async function loadChatUi() {
  chatUiModule ||= await import('./chat/chat-ui.js');
  return chatUiModule;
}

const loadChatSession = () => import('./chat/matrix-session.js');

async function openChat(options) {
  return (await loadChatUi()).openChat(options);
}

async function openChatFloating(...args) {
  return (await loadChatUi()).openChatFloating(...args);
}

function closeChat(options) {
  return chatUiModule?.closeChat(options);
}

function closeActiveChatRoom() {
  return chatUiModule?.closeActiveChatRoom() ?? false;
}

let sharePreviewLocked = false;

// The desktop view from settings, restored when a window grows out of
// the phone layout (where the view is always the writing one).
let initialDesktopView = 'edit';

let noteTitleSaveTimer = 0;

function scheduleCurrentNoteTitleSave() {
  clearTimeout(noteTitleSaveTimer);

  // Captured now: by the time the timer fires another note may be opening.
  const noteId = state.currentNoteId;
  const title = $('noteTitle')?.value ?? null;

  noteTitleSaveTimer = window.setTimeout(() => {
    saveCurrentNote({ noteId, title }).catch((err) => {
      console.warn('[YANTA] title autosave failed', err);
    });
  }, 450);
}

async function flushCurrentNoteTitleSave() {
  clearTimeout(noteTitleSaveTimer);
  noteTitleSaveTimer = 0;

  await saveCurrentNote();
}

const MOBILE_MQ = window.matchMedia('(max-width: 880px)');
const DESKTOP_SIDEBAR_MQ = window.matchMedia('(min-width: 881px)');
let sidebarCollapsedPref = false;

function isMobileViewport() {
  return MOBILE_MQ.matches;
}

function ensureSidebarBackdropVisible(visible) {
  const backdrop = $('sidebarBackdrop') || document.querySelector('.sidebar-backdrop');

  if (!backdrop) return;

  backdrop.hidden = !visible;
}

function updateDesktopOverlaySidebarOffset() {
  const sidebar = $('sidebar');

  const offset =
    DESKTOP_SIDEBAR_MQ.matches && sidebar
      ? Math.round(sidebar.getBoundingClientRect().width || 0)
      : 0;

  document.documentElement.style.setProperty(
    '--yanta-desktop-overlay-left',
    `${offset}px`
  );
}

function updateSidebarFootCalendarIcon() {
  const foot = $('sidebarFoot') || document.querySelector('.sidebar-foot');
  if (!foot) return;

  const candidates = [
    ...foot.querySelectorAll('button, a, [role="button"]'),
  ];

  const calendarButton = candidates.find((node) => {
    const hay = [
      node.getAttribute('title') || '',
      node.getAttribute('aria-label') || '',
      node.dataset?.action || '',
      node.dataset?.key || '',
      node.textContent || '',
    ].join(' ').toLowerCase();

    return hay.includes('calendar') || hay.includes('kalender');
  });

  if (!calendarButton) return;

  const iconHtml = lucideCalendarDay(15);
  const existingSvg = calendarButton.querySelector('svg');

  if (existingSvg) {
    existingSvg.outerHTML = iconHtml;
  } else {
    calendarButton.insertAdjacentHTML('afterbegin', iconHtml);
  }
}

function scheduleSidebarFootCalendarIconRefresh() {
  updateSidebarFootCalendarIcon();

  const now = new Date();
  const nextMidnight = new Date(now);

  nextMidnight.setHours(24, 0, 5, 0);

  window.setTimeout(() => {
    updateSidebarFootCalendarIcon();

    window.setInterval(() => {
      updateSidebarFootCalendarIcon();
    }, 24 * 60 * 60 * 1000);
  }, Math.max(1000, nextMidnight.getTime() - now.getTime()));
}

function ensureChatSidebarBadgeCss() {
  if (document.getElementById('yanta-chat-sidebar-badge-css')) return;

  const style = document.createElement('style');

  style.id = 'yanta-chat-sidebar-badge-css';
  style.textContent = `
.sidebar-foot button,
.sidebar-foot a,
.sidebar-foot [role="button"] {
  position: relative;
}

.has-chat-unread {
  position: relative;
}

.yanta-chat-sidebar-badge {
  position: absolute;
  top: -2px;
  right: -1px;
  min-width: 14px;
  height: 14px;
  display: inline-grid;
  place-items: center;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--accent, #ef4444);
  color: #fff;
  font-size: 10px;
  font-weight: 850;
  line-height: 1;
  box-shadow: 0 0 0 2px var(--bg-elev);
  pointer-events: none;
}

.yanta-chat-sidebar-badge[hidden] {
  display: none !important;
}
`;

  document.head.append(style);
}

function chatSidebarButtons() {
  const scope =
    $('sidebarFoot') ||
    document.querySelector('.sidebar-foot') ||
    null;

  if (!scope) return [];

  return [
    ...scope.querySelectorAll('button, a, [role="button"]'),
  ].filter((node) => {
    const hay = [
      node.getAttribute('title') || '',
      node.getAttribute('aria-label') || '',
      node.dataset?.action || '',
      node.dataset?.key || '',
      node.textContent || '',
    ].join(' ').toLowerCase();

    return hay.includes('chat');
  });
}

function updateChatSidebarBadge(count = 0) {
  ensureChatSidebarBadgeCss();

  const n = Math.max(0, Number(count || 0));
  const buttons = chatSidebarButtons();

  for (const node of buttons) {
    let badge = node.querySelector(':scope > .yanta-chat-sidebar-badge');

    if (!n) {
      badge?.remove();
      node.classList.remove('has-chat-unread');
      node.removeAttribute('data-chat-unread-count');
      continue;
    }

    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'yanta-chat-sidebar-badge';
      node.append(badge);
    }

    badge.textContent = n > 99 ? '99+' : String(n);
    node.classList.add('has-chat-unread');
    node.dataset.chatUnreadCount = String(n);
  }
}

function installChatSidebarBadgeListener() {
  ensureChatSidebarBadgeCss();

  window.addEventListener('yanta-chat-unread-changed', (e) => {
    updateChatSidebarBadge(e.detail?.count || 0);
  });

  /*
    Warum:
    Sidebar-Foot-Actions werden später dynamisch gerendert. Wenn der Badge
    vorher schon bekannt war, wird er nach dem Render erneut angelegt.
  */
  window.addEventListener('yanta-sidebar-resized', () => {
    const last = Number(
      document.querySelector('.has-chat-unread')?.dataset?.chatUnreadCount || 0
    );

    if (last > 0) {
      updateChatSidebarBadge(last);
    }
  });
}

/*
  Shares the server still lists but this device can no longer open.

  A space is zero-knowledge: its keys exist only on the participants'
  devices, so storage loss can orphan a share permanently. That must
  never be silent — the calendar would keep accepting entries that reach
  nobody. Reported once per share (the inline markers stay), with the
  action that actually repairs it.
*/
async function reportBrokenSharesOnce() {
  await reconcileOwnedSpaces();

  const pending = await unreportedBrokenShares();
  if (!pending.length) return;

  await markBrokenSharesReported(pending.map((b) => b.spaceId));

  const { t } = await import('./i18n/index.js');
  const first = pending[0];
  const others = pending.length - 1;

  /*
    A share of something that no longer exists here (deleted, or never
    on this device) is a leftover: the useful action is removing it, not
    sharing a thing that is gone again.
  */
  if (!first.known && pending.every((b) => !b.known)) {
    actionToast(t('brokenShare.leftover', { count: pending.length }), {
      actionLabel: t('brokenShare.remove'),
      duration: 20000,
      onAction: async () => {
        const { discardBrokenShare } = await import('./spaces/space-health.js');
        const results = await Promise.all(pending.map((b) => discardBrokenShare(b.spaceId)));
        const failed = results.filter((r) => !r.ok).length;
        toast(failed ? t('brokenShare.removeFailed', { count: failed }) : t('brokenShare.removed', { count: pending.length }), failed ? 'error' : 'success');
      },
    });
    return;
  }

  const kind = first.sourceType === 'calendar' ? 'calendar' : first.sourceType === 'folder' ? 'folder' : 'note';
  const message = t(`brokenShare.stopped.${kind}`, { name: first.label }) +
    (others > 0 ? ` ${t('brokenShare.more', { count: others })}` : '');

  actionToast(message, {
    actionLabel: t('brokenShare.shareAgain'),
    duration: 20000,
    onAction: async () => {
      if (first.sourceType === 'calendar') {
        await openUnifiedShareModal({ calendarCategoryId: first.sourceId });
        return;
      }

      if (first.sourceType === 'folder') {
        await openUnifiedShareModal({ folderId: first.sourceId });
        return;
      }

      await openUnifiedShareModal({ noteId: first.sourceId });
    },
  });
}

function openMobileSidebarSafe() {
  if (!isMobileViewport()) return;

  try {
    openMobileSidebar();
  } catch {}
}

function closeMobileSidebarSafe() {
  try {
    /*
      Sidebar action cleanup must be UI-only.

      If this used the normal closeMobileSidebar(), it could call
      history.back() and accidentally close the overlay/route that was
      just opened from the sidebar.
    */
    closeMobileSidebar({
      fromHistory: true,
    });
  } catch {}
}

function replaceMobileSidebarOverlayWithCurrentRoute() {
  if (history.state?.yantaOverlay !== 'mobile-sidebar') return;
  const appSurface =
    state.surface ||
    $('app')?.dataset?.surface ||
    'dashboard';
  if (appSurface === 'chat') {
    /*
      Die Chat-Room-Id steckt noch im URL-Hash (#chat/<roomId>), da der
      Sidebar-Overlay-Eintrag die URL nicht verändert.
    */
    const route = parseAppHash();
    history.replaceState(
      chatState(route.roomId || null),
      '',
      chatUrl(route.roomId || null)
    );
    return;
  }
  if (
    appSurface === 'calendar' ||
    $('calendarSurface')?.hidden === false
  ) {
    history.replaceState(
      calendarState(),
      '',
      calendarUrl()
    );
    return;
  }
  if (appSurface === 'note' && state.currentNoteId) {
    history.replaceState(
      noteState(state.currentNoteId),
      '',
      noteUrl(state.currentNoteId)
    );
    return;
  }
  history.replaceState(
    dashboardState(state.dashboardFolderId || null),
    '',
    dashboardUrl(state.dashboardFolderId || null)
  );
}

function openCalendarRoute({
  replace = false,
} = {}) {
  /*
    If Calendar is launched from the mobile sidebar, remove the sidebar
    overlay entry first. Otherwise Back from Calendar would reopen the
    sidebar instead of returning to Dashboard/Note.
  */
  replaceMobileSidebarOverlayWithCurrentRoute();

  openCalendar({
    push: false,
    replace: false,
  });

  if (replace) {
    replaceCalendarHistory();
  } else {
    pushCalendarHistory();
  }
}

function openCalendarEventRoute(eventId, {
  replace = false,
} = {}) {
  const id = String(eventId || '').trim();

  if (!id) {
    openCalendarRoute({
      replace,
    });
    return;
  }

  replaceMobileSidebarOverlayWithCurrentRoute();

  openCalendarEvent(id, {
    push: false,
    replace: false,
  });

  if (replace) {
    replaceCalendarEventHistory(id);
  } else {
    pushCalendarEventHistory(id);
  }
}

async function openChatRoute(roomId = null, {
  replace = false,
} = {}) {
  replaceMobileSidebarOverlayWithCurrentRoute();

  const id = String(roomId || '').trim() || null;

  if (replace) {
    replaceChatHistory(id);
  } else {
    pushChatHistory(id);
  }

  await openChat({
    roomId: id || '',
    fromHistory: true,
    push: false,
    replace: false,
    mode: 'surface',
  });
}

async function openSourcesRoute(source = 'unknown') {
  /*
    If Sources is launched from the mobile sidebar, let the upcoming
    rss-fullscreen overlay replace the sidebar overlay entry.
    pushOverlayState() does that centrally.
    We only make sure the sidebar cleanup afterwards is UI-only.
  */
  return runCreateAction('rss', {
    source,
  });
}

function closeTransientFullscreenUiForAppRoute(route = {}) {
  const targetSurface = route.surface || null;

  /*
    Programmatic navigation via history.pushState does not emit popstate.
    Therefore fullscreen overlays/surfaces must be closed explicitly when
    an actual app route is opened.
  */

  // Graph fullscreen overlay.
  closeGraph({
    fromHistory: true,
  });

  // RSS fullscreen + source manager.
  closeRssSourcesManagerUI();
  closeRssFullscreenUI();

  // Chat fullscreen surface should only stay visible on chat routes.
  if (targetSurface !== 'chat') {
    closeChat({
      fromHistory: true,
    });
  }

  // Calendar fullscreen surface should only stay visible on calendar routes.
  if (targetSurface !== 'calendar') {
    closeCalendar({
      surface: targetSurface === 'dashboard' ? 'dashboard' : 'note',
      fromRouteChange: true,
    });
  }
}

let sync2Auto = {
  engine: null,
  timer: 0,
  running: false,
  started: false,

  // A request that arrived while a sync was running (reason), run after it.
  rerunReason: '',

  catchupTimer: 0,
  catchupRunning: false,

  silentResumeTimer: 0,
  silentResumeRunning: false,
};

const SYNC2_NOTE_BODY_IDLE_MS = 4_000;
const SYNC2_NOTE_META_IDLE_MS = 1_500;
const SYNC2_CALENDAR_IDLE_MS = 3_000;
const SYNC2_FOCUS_MIN_INTERVAL_MS = 20_000;

function isRemoteOrInternalSyncEvent(detail = {}) {
  const source = String(detail.source || '');
  const reason = String(detail.reason || '');

  return (
    source === 'sync' ||
    source === 'sync2' ||
    source === 'public-share' ||
    reason.startsWith('sync2-') ||
    reason.includes('sync2') ||
    reason === 'public-share-status'
  );
}

function isHighFrequencyNoteEdit(detail = {}) {
  const reason = String(detail.reason || '');

  return (
    reason === 'body-change' ||
    reason === 'drawing-change' ||
    reason === 'task-toggle' ||
    reason === 'external-insert'
  );
}

function clearPendingSync2AutoSync() {
  clearTimeout(sync2Auto.timer);
  sync2Auto.timer = 0;
}

async function flushSync2AutoSync(reason = 'flush', {
  interactive = false,
  catchUp = false,
} = {}) {
  clearPendingSync2AutoSync();

  return runSync2Now(reason, {
    interactive,
    catchUp,
  });
}

async function tryStartYantaCloudRuntime({
  syncNow = false,
  catchUp = false,
} = {}) {
  const provider = await store.settings.get('sync2.provider', null).catch(() => null);

  if (provider !== 'yanta-cloud') {
    return null;
  }

  const vaultId = await store.settings.get('sync2.yantaCloud.vaultId', null);
  const baseUrl = await store.settings.get('sync2.yantaCloud.baseUrl', '');

  if (!vaultId) {
    return null;
  }

  const runtime = await createSync2YantaCloudAppRuntime({
    baseUrl,
    vaultId,
  });

  window.yantaSync2 = runtime;

  startSync2AutoSync(runtime.engine, {
    catchUp,
  });

  if (syncNow) {
    await runSync2Now('yanta-cloud-runtime-started', {
      interactive: false,
      catchUp,
    });
  }

  return runtime;
}

async function tryStartGoogleDriveRuntime({
  prompt = '',
  syncNow = false,
  catchUp = false,
} = {}) {
  const provider = await store.settings.get('sync2.provider', null).catch(() => null);

  if (provider !== 'google-drive') {
    return null;
  }

  const runtime = await createSync2GoogleDriveAppRuntime({
    googlePrompt: prompt,
  });

  window.yantaSync2 = runtime;

  startSync2AutoSync(runtime.engine, {
    catchUp,
  });

  if (syncNow) {
    await runSync2Now('runtime-started', {
      interactive: false,
      catchUp,
    });
  }

  return runtime;
}

async function runSync2Now(reason = 'manual', {
  interactive = false,
  catchUp = false,
} = {}) {
  if (!sync2Auto.engine) {
    const provider = await store.settings.get('sync2.provider', null).catch(() => null);

    try {
      if (provider === 'google-drive') {
        await tryStartGoogleDriveRuntime({
          prompt: interactive ? 'consent' : '',
          syncNow: false,
          catchUp: false,
        });
      }

      if (provider === 'yanta-cloud') {
        await tryStartYantaCloudRuntime({
          syncNow: false,
          catchUp: false,
        });
      }
    } catch (err) {
      if (interactive) {
        throw err;
      }

      console.info('[YANTA Sync2] runtime unavailable for sync:', reason, err?.message || err);
      return null;
    }
  }

  const engine = sync2Auto.engine;

  if (!engine) return null;

  if (navigator.onLine === false) return null;

  if (engine.uploadBlockedUntil && engine.uploadBlockedUntil > Date.now()) {
    console.info('[YANTA Sync2] upload currently rate-limited; skipping sync:', reason);

    return engine.status?.();
  }

  /*
    Remember requests that arrive mid-sync instead of dropping them: the
    running pass may already be past its upload step, and a dropped
    request (the visibility-hidden flush on mobile, for one) left local
    edits waiting for the next periodic sync.
  */
  if (sync2Auto.running || engine.uploading) {
    if (!catchUp) sync2Auto.rerunReason = reason;
    return engine.status?.();
  }

  sync2Auto.running = true;
  sync2Auto.rerunReason = '';

  let succeeded = false;

  try {
    console.debug('[YANTA Sync2] sync start:', reason);

    await engine.observeAllKnownNotes();

    suppressDashboardAnimationsFor(2500);

    const hadQueuedUploads = (engine.outbox?.length || 0) > 0;

    await engine.syncNow({
      verbose: false,

      /*
        Routine sync:
        - Updates prüfen reicht.
        - Snapshot-Scan pro Note ist teuer und laut.
        - Full snapshot/pullSnapshots nur bei explizitem catchUp/Repair/Erst-Pull.
      */
      pullSnapshots: catchUp === true,
    });

    if (catchUp) {
      console.debug('[YANTA Sync2] catch-up snapshot start:', reason);

      await engine.observeAllKnownNotes();

      await engine.pushFullStateNow({
        includeSnapshots: true,
        verbose: false,
      });

      await engine.syncNow({
        verbose: false,
        pullSnapshots: true,
      });

      await store.settings.set('sync2.lastCatchupSnapshotAt', Date.now());
    }

    /*
      Local changes went up — poke the user's other devices so they
      pull now instead of on their next periodic sync (best-effort).
    */
    const ackUploaded = (engine.notificationAckSync?.uploaded || 0) > 0;

    if (hadQueuedUploads || ackUploaded || catchUp) {
      publishVaultPoke({
        syncKey: engine.syncKey,
        deviceId: engine.deviceId,
      }).catch(() => {});
    }

    console.debug('[YANTA Sync2] sync done:', reason);

    succeeded = true;

    return engine.status();
  } catch (err) {
    console.warn('[YANTA Sync2] sync failed:', reason, err);

    /*
      BYO Google Drive: Token abgelaufen/widerrufen. Hintergrund-Sync darf
      hier nie still scheitern — der User glaubt sonst, er sei gesynct.
    */
    if (err?.code === 'EAUTH_REQUIRED') {
      notifySyncAuthRequired({
        provider: 'google-drive',
      });
    }

    throw err;
  } finally {
    sync2Auto.running = false;

    const rerun = sync2Auto.rerunReason;
    sync2Auto.rerunReason = '';

    // After a failure the regular retry schedule takes over.
    if (rerun && succeeded) {
      requestSync2AutoSync(`${rerun}+rerun`, 300);
    }
  }
}

function requestSync2AutoSync(reason = 'manual', delay = 1200) {
  const blockedUntil = sync2Auto.engine?.uploadBlockedUntil || 0;

  if (blockedUntil > Date.now()) {
    delay = Math.max(delay, blockedUntil - Date.now() + 1500);
  }

  clearTimeout(sync2Auto.timer);

  sync2Auto.timer = window.setTimeout(() => {
    runSync2Now(reason, {
      interactive: false,
      catchUp: false,
    }).catch(() => {});
  }, delay);
}

function requestSync2CatchupSnapshot(reason = 'catchup', delay = 2500) {
  clearTimeout(sync2Auto.catchupTimer);

  sync2Auto.catchupTimer = window.setTimeout(() => {
    runSync2Now(reason, {
      interactive: false,
      catchUp: true,
    }).catch(() => {});
  }, delay);
}

function startSync2AutoSync(engine, {
  catchUp = true,
} = {}) {
  if (!engine) return;

  sync2Auto.engine = engine;

  /*
    Near-live pulls: when another of the user's devices uploads vault
    changes it pokes this topic; pulling right away is what makes e.g.
    the dashboard's notification-coverage item clear seconds after the
    phone synced. Re-subscribes on runtime replacement (key may change).
  */
  startVaultPokeSubscription({
    syncKey: engine.syncKey,
    deviceId: engine.deviceId,
    onPoke: () => requestSync2AutoSync('vault-poke', 800),
  }).catch(() => {});

  if (sync2Auto.started) {
    requestSync2AutoSync('runtime-replaced', 300);

    if (catchUp) {
      requestSync2CatchupSnapshot('runtime-replaced', 2500);
    }

    return;
  }

  sync2Auto.started = true;

  requestSync2AutoSync('startup', 1000);

  if (catchUp) {
    requestSync2CatchupSnapshot('startup-catchup', 2500);
  }

  let lastFocusSyncRequestAt = 0;

  window.addEventListener('focus', () => {
    const t = Date.now();

    if (t - lastFocusSyncRequestAt > SYNC2_FOCUS_MIN_INTERVAL_MS) {
      lastFocusSyncRequestAt = t;

      requestSync2AutoSync('focus', 1200);
    }

    ensureGoogleDriveSyncSilently('focus');
  });

  window.addEventListener('online', () => {
    requestSync2AutoSync('online', 300);
    ensureGoogleDriveSyncSilently('online');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flushSync2AutoSync('visibility-hidden', {
        interactive: false,
        catchUp: false,
      }).catch(() => {});

      return;
    }

    requestSync2AutoSync('visibility', 500);
    ensureGoogleDriveSyncSilently('visibility');
  });

  window.addEventListener('yanta-note-closing', () => {
    requestSync2AutoSync('note-closing', 0);
  });

  window.addEventListener('yanta-note-updated', (e) => {
    const detail = e.detail || {};

    if (isRemoteOrInternalSyncEvent(detail)) return;

    const reason = String(detail.reason || 'note-updated');

    requestSync2AutoSync(
      `note-updated:${reason}`,
      isHighFrequencyNoteEdit(detail)
        ? SYNC2_NOTE_BODY_IDLE_MS
        : SYNC2_NOTE_META_IDLE_MS
    );
  });

  window.addEventListener('yanta-folder-updated', (e) => {
    const detail = e.detail || {};

    if (isRemoteOrInternalSyncEvent(detail)) return;

    requestSync2AutoSync('folder-updated', SYNC2_NOTE_META_IDLE_MS);
  });

  /*
    Dashboard refresh is UI-only. Real data changes emit note/folder/calendar events.
  */

  window.addEventListener('yanta-calendar-updated', (e) => {
    const detail = e.detail || {};

    if (isRemoteOrInternalSyncEvent(detail)) return;

    requestSync2AutoSync('calendar-updated', SYNC2_CALENDAR_IDLE_MS);
  });

  /*
    Android wrote its notification ack into the vault device record.
    Push it out promptly — the other devices' dashboards show reminders
    as uncovered until this ack lands there.
  */
  window.addEventListener('yanta-notification-ack-recorded', () => {
    requestSync2AutoSync('notification-ack', 1000);
  });

  // A module that needs its change on the other devices promptly (a
  // Pulse run claim) asks for a sync without knowing how it happens.
  window.addEventListener('yanta-sync2-request', (e) => {
    requestSync2AutoSync(String(e.detail?.reason || 'request'), 300);
  });

  /*
    Do not sync from yanta-vault-hydrated.
    syncNow() hydrates the vault after pull. Syncing again from that event
    can create a loop.
  */

  window.setInterval(() => {
    if (!document.hidden) {
      requestSync2AutoSync('interval', 0);
      ensureGoogleDriveSyncSilently('interval');
    }
  }, 300_000);
}

async function ensureGoogleDriveSyncSilently(reason = 'silent') {
  if (sync2Auto.engine) return;
  if (navigator.onLine === false) return;

  const provider = await store.settings.get('sync2.provider', null).catch(() => null);

  if (provider !== 'google-drive') return;
  if (sync2Auto.silentResumeRunning) return;

  clearTimeout(sync2Auto.silentResumeTimer);

  sync2Auto.silentResumeTimer = window.setTimeout(async () => {
    if (sync2Auto.engine) return;
    if (sync2Auto.silentResumeRunning) return;
    if (navigator.onLine === false) return;

    sync2Auto.silentResumeRunning = true;

    try {
      console.info('[YANTA Sync2] trying silent Google Drive resume:', reason);

      const runtime = await tryStartGoogleDriveRuntime({
        prompt: '',
        syncNow: false,
        catchUp: true,
      });

      if (runtime) {
        console.info('[YANTA Sync2] silent Google Drive resume successful', {
          deviceId: runtime.deviceId,
        });
      }
    } catch (err) {
      if (err?.code === 'EAUTH_REQUIRED') {
        console.info('[YANTA Sync2] Google sign-in required.');

        notifySyncAuthRequired({
          provider: 'google-drive',
        });

        return;
      }

      console.info('[YANTA Sync2] silent Google Drive resume unavailable:', err?.message || err);
    } finally {
      sync2Auto.silentResumeRunning = false;
    }
  }, 600);
}

function registerSync2Runtime(runtime, {
  catchUp = false,
  syncNow = false,
  reason = 'runtime-registered',
} = {}) {
  if (!runtime?.engine) return null;

  window.yantaSync2 = runtime;

  startSync2AutoSync(runtime.engine, {
    catchUp,
  });

  if (syncNow) {
    requestSync2AutoSync(reason, 300);
  }

  return runtime;
}

window.yantaRegisterSync2Runtime = registerSync2Runtime;

window.addEventListener('yanta-sync2-runtime-ready', (e) => {
  const runtime = e.detail?.runtime;

  if (!runtime?.engine) return;

  registerSync2Runtime(runtime, {
    catchUp: e.detail?.catchUp === true,
    syncNow: e.detail?.syncNow !== false,
    reason: e.detail?.reason || 'runtime-event',
  });
});

window.yantaSync2Now = async (options = {}) => {
  return runSync2Now('manual-console', {
    interactive: !!options.interactive,
    catchUp: !!options.catchUp,
  });
};

window.yantaSync2CatchupNow = async (options = {}) => {
  return runSync2Now('manual-catchup-console', {
    interactive: !!options.interactive,
    catchUp: true,
  });
};

window.yantaSync2CompactNow = async (options = {}) => {
  const engine =
    sync2Auto.engine ||
    window.yantaSync2?.engine ||
    null;

  if (!engine) {
    throw new Error('YANTA Cloud Sync engine is not running.');
  }

  const {
    compactYantaCloudStorage,
  } = await import('./sync2/cloud-compaction.js');

  const result = await compactYantaCloudStorage(engine, {
    emergencyHeadroom: options.emergencyHeadroom !== false,
    minHeadroomBytes: options.minHeadroomBytes,
    keepSnapshotsPerDoc: options.keepSnapshotsPerDoc,
    dropCoveredLocalOutbox: options.dropCoveredLocalOutbox !== false,
  });

  toast(
    t('app.cloudCompacted', { mb: (result.freedBytes / 1024 / 1024).toFixed(2) }),
    'success'
  );

  return result;
};

window.yantaSync2Debug = async () => {
  const engine =
    sync2Auto.engine ||
    window.yantaSync2?.engine ||
    null;

  const [
    vaultDoc,
    cloudApi,
  ] = await Promise.all([
    import('./sync2/vault-doc.js'),
    import('./cloud/cloud-api.js'),
  ]);

  const compactVaultBytes = vaultDoc.encodeCompactVaultState().byteLength;

  let status = null;
  let breakdown = null;
  let index = [];

  try {
    status = await engine?.status?.();
  } catch {}

  try {
    index = await engine?.loadRemoteIndex?.({
      force: true,
    }) || [];
  } catch {}

  try {
    const vaultId =
      window.yantaSync2?.vaultId ||
      engine?.vaultId ||
      await store.settings.get('sync2.yantaCloud.vaultId', '');

    const deviceId =
      window.yantaSync2?.deviceId ||
      engine?.deviceId ||
      '';

    if (vaultId) {
      breakdown = await cloudApi.cloudStorageBreakdown(vaultId, {
        deviceId,
      });
    }
  } catch (err) {
    breakdown = {
      error: err?.message || String(err),
    };
  }

  const kindOf = (path = '') => {
    const p = String(path || '');

    if (p.includes('/vault/heads/')) return 'vault-head';
    if (p.includes('/vault/updates/')) return 'vault-update';
    if (p.includes('/vault/snapshots/')) return 'vault-snapshot';

    if (p.includes('/docs/') && p.includes('/heads/')) return 'note-head';
    if (p.includes('/docs/') && p.includes('/updates/')) return 'note-update';
    if (p.includes('/docs/') && p.includes('/snapshots/')) return 'note-snapshot';

    if (p.includes('/assets/')) return 'asset';

    return 'other';
  };

  const docGroup = (path = '') => {
    const m = String(path || '').match(/^yanta-sync-v1\/docs\/([^/]+)\//);
    return m ? m[1] : '';
  };

  const byKind = new Map();

  for (const entry of index) {
    const kind = kindOf(entry.path);
    const prev = byKind.get(kind) || {
      kind,
      count: 0,
      bytes: 0,
    };

    prev.count += 1;
    prev.bytes += Number(entry.size || 0);

    byKind.set(kind, prev);
  }

  const docs = new Map();

  for (const entry of index) {
    const group = docGroup(entry.path);
    if (!group) continue;

    const rec = docs.get(group) || {
      docGroup: group,
      heads: 0,
      headBytes: 0,
      headLatest: 0,
      snapshots: 0,
      snapshotBytes: 0,
      snapshotLatest: 0,
      updates: 0,
      updateBytes: 0,
      updateLatest: 0,
      updateOldest: Infinity,
    };

    const kind = kindOf(entry.path);
    const size = Number(entry.size || 0);
    const updated = Number(entry.updated || 0);

    if (kind === 'note-head') {
      rec.heads++;
      rec.headBytes += size;
      rec.headLatest = Math.max(rec.headLatest, updated);
    }

    if (kind === 'note-snapshot') {
      rec.snapshots++;
      rec.snapshotBytes += size;
      rec.snapshotLatest = Math.max(rec.snapshotLatest, updated);
    }

    if (kind === 'note-update') {
      rec.updates++;
      rec.updateBytes += size;
      rec.updateLatest = Math.max(rec.updateLatest, updated);
      rec.updateOldest = Math.min(rec.updateOldest, updated);
    }

    docs.set(group, rec);
  }

  const docGroups = [...docs.values()]
    .map((rec) => ({
      ...rec,
      updateOldest: Number.isFinite(rec.updateOldest) ? rec.updateOldest : 0,
      orphanUpdates: rec.updates > 0 && rec.heads === 0 && rec.snapshots === 0,
      updatesCoveredByHead:
        rec.updates > 0 &&
        rec.headLatest > 0 &&
        rec.updateLatest <= rec.headLatest,
      updatesCoveredBySnapshot:
        rec.updates > 0 &&
        rec.snapshotLatest > 0 &&
        rec.updateLatest <= rec.snapshotLatest,
    }))
    .sort((a, b) => b.updateBytes - a.updateBytes);

  const outbox = Array.isArray(engine?.outbox)
    ? engine.outbox.map((item) => ({
        kind: item.kind,
        noteId: item.noteId || null,
        bytes: Number(item.update?.byteLength || 0),
        full: item.full === true,
        compact: item.compact === true,
        reason: item.reason || '',
      }))
    : [];

  const result = {
    compactVaultBytes,
    status,
    outbox,
    breakdown,
    groups: [...byKind.values()].sort((a, b) => b.bytes - a.bytes),
    largestDocJournals: docGroups.slice(0, 20),
    orphanNoteUpdateBytes: docGroups
      .filter((x) => x.orphanUpdates)
      .reduce((sum, x) => sum + x.updateBytes, 0),
    headCoveredNoteUpdateBytes: docGroups
      .filter((x) => x.updatesCoveredByHead)
      .reduce((sum, x) => sum + x.updateBytes, 0),
    snapshotCoveredNoteUpdateBytes: docGroups
      .filter((x) => x.updatesCoveredBySnapshot)
      .reduce((sum, x) => sum + x.updateBytes, 0),
  };

  console.table(result.groups);
  console.table(result.largestDocJournals);

  return result;
};

window.yantaChatDebugUndecryptable = async (roomId = '') => {
  const mod = await import('./chat/matrix-session.js');

  return mod.debugChatUndecryptableEvents(window.yantaChatSession?.client, {
    roomId,
    limit: 200,
  });
};

window.yantaChatRetryDecryptNow = async () => {
  const mod = await import('./chat/matrix-session.js');

  return mod.retryDecryptKnownChatEvents(window.yantaChatSession?.client, {
    reason: 'manual-console',
    maxEvents: 2000,
  });
};

const SEARCH_INDEX_BATCH = 12;

function buildSearchIndexInBackground() {
  // Sofort: schneller Titel/Tags-Index, damit Suche ab Frame 1 funktioniert.
  for (const note of state.notes.values()) {
    if (!state.searchIndex.has(note.id)) {
      state.searchIndex.set(note.id, searchHaystack(note, ''));
    }
  }

  const ids = [...state.notes.keys()];
  let i = 0;

  const scheduleNext = (fn) => {
    if ('requestIdleCallback' in window) {
      requestIdleCallback(fn, { timeout: 800 });
    } else {
      setTimeout(fn, 24);
    }
  };

  return new Promise((resolve) => {
    const step = async () => {
      const slice = ids.slice(i, i + SEARCH_INDEX_BATCH);
      i += SEARCH_INDEX_BATCH;

      await Promise.all(slice.map(async (id) => {
        const note = state.notes.get(id);
        if (!note) return;
        try {
          const entry = getNoteDoc(id);
          await entry.ready;
          state.searchIndex.set(id, searchHaystack(note, noteMarkdown(id)));
        } catch {
          state.searchIndex.set(id, searchHaystack(note, ''));
        }
      }));

      if (i < ids.length) {
        scheduleNext(step);
      } else {
        resolve();
      }
    };
    scheduleNext(step);
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  // In dev lieber nicht cachen, sonst debuggt man alte Bundles.
  if (import.meta.env.DEV) return;

  const register = () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        console.info('[YANTA PWA] Service worker registered', reg.scope);
      })
      .catch((err) => {
        console.warn('[YANTA PWA] Service worker registration failed', err);
      });
  };

  /*
    Warum die readyState-Prüfung: registerServiceWorker() läuft weit hinten in
    der asynchronen Boot-Kette. Ist `load` da schon gefeuert, feuert ein neu
    angehängter load-Listener nie mehr — die Registrierung fand dann gar nicht
    statt. Im Desktop-Browser bootete die App meist vor `load` und es fiel nie
    auf; in der Android-WebView war das Rennen umgekehrt, weshalb dort NIE ein
    Service Worker existierte: kein Controller, leerer Cache Storage, und
    offline nur die WebView-Fehlerseite ("Webpage not available").
    Verifiziert im Emulator am 2026-08-08.
  */
  if (document.readyState === 'complete') {
    register();
    return;
  }

  window.addEventListener('load', register, { once: true });
}

const PUBLIC_SHARE_SAVED_NOTE_KEY = 'yanta.publicShare.savedNoteId';

/*
  The share viewer writes the id of a note it just kept for this visitor and
  then navigates here. Nobody used to read it, so the note landed silently in
  the tree and the visitor arrived at a dashboard that looked untouched —
  precisely the "did anything happen?" moment that kills a first contact.
  Opening it makes the handover visible.
*/
function consumePendingPublicShareSavedNote() {
  let noteId = '';

  try {
    noteId = sessionStorage.getItem(PUBLIC_SHARE_SAVED_NOTE_KEY) || '';
    sessionStorage.removeItem(PUBLIC_SHARE_SAVED_NOTE_KEY);
  } catch {}

  if (!noteId || !state.notes.has(noteId)) return false;

  requestAnimationFrame(() => {
    openNote(noteId).catch(() => {});
  });

  return true;
}

const PUBLIC_SHARE_PENDING_EVENT_KEY = 'yanta.publicShare.pendingCalendarEvent.v1';

function consumePendingPublicShareCalendarEvent() {
  let raw = '';

  try {
    raw = sessionStorage.getItem(PUBLIC_SHARE_PENDING_EVENT_KEY) || '';
    sessionStorage.removeItem(PUBLIC_SHARE_PENDING_EVENT_KEY);
  } catch {}

  if (!raw) return false;

  let event = null;

  try {
    event = JSON.parse(raw);
  } catch {
    return false;
  }

  if (!event?.start) return false;

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      openCalendar({
        push: false,
        replace: false,
      });

      openNewCalendarEvent({
        ...event,
        id: undefined,
        title: event.title || '',
      });
    });
  });

  return true;
}

/*
  A phone scanned the QR code on a screen waiting at yanta.page/present:
  …/?app#present-screen=<key>. Pick a drawing and it goes to that screen.
*/
async function handlePresentScreenHashIfNeeded(hash = location.hash) {
  const match = /^#?present-screen=([A-Za-z0-9_-]{40,})/.exec(String(hash || ''));
  if (!match) return false;

  if (/^#?present-screen=/.test(location.hash)) {
    history.replaceState({}, '', location.pathname + location.search);
  }

  try {
    const { openPresentPicker } = await import('./present/present-pick.js');
    await openPresentPicker({ screenKey: match[1] });
    return true;
  } catch (err) {
    console.error('[YANTA Present] could not open the drawing picker', err);
    return false;
  }
}

/*
  Excalidraw's "Add to Excalidraw" flow redirects to
  <app>/#addLibrary=<encoded .excalidrawlib url>&token=<token>. The redirect
  reloads YANTA, so we handle it once at boot: fetch the library through the
  Cloud proxy, confirm with the user, and merge it into the Personal Library —
  from where it becomes selectable in drawings and sendable as Chat stickers.
*/
/*
  Extracts the "addLibrary" deep-link target from a full URL (or a bare hash
  string). Checks both the fragment and the query string, exactly like
  Excalidraw's own parseLibraryTokensFromUrl — the libraries site can return
  either "#addLibrary=" or "?addLibrary=".
*/
function addLibraryUrlFrom(input = location.href) {
  let hash = '';
  let search = '';

  try {
    const u = new URL(input, location.href);
    hash = u.hash;
    search = u.search;
  } catch {
    // A bare hash string such as "#addLibrary=..." was passed.
    hash = String(input || '');
  }

  const fromHash = new URLSearchParams(String(hash).replace(/^#/, '')).get('addLibrary');
  const fromSearch = new URLSearchParams(String(search).replace(/^\?/, '')).get('addLibrary');

  return String(fromHash || fromSearch || '');
}

/*
  Removes a consumed addLibrary deep link from the URL. The dedicated
  "/add-library" return path (see draw.js excalidrawLibraryReturnUrl) is
  normalized back to the app root so reloads and bookmarks stay clean.
*/
function clearAddLibraryUrl() {
  const path = location.pathname.replace(/\/+$/, '') === '/add-library'
    ? '/'
    : location.pathname;

  history.replaceState({}, '', path + location.search);
}

/*
  Runs the actual import + confirmation for a captured library URL. Called
  AFTER the boot loader is released (bootDone) — never before, because the
  confirm modal would otherwise render behind the full-screen boot splash and
  block the whole app boot on a dialog the user cannot see. Fire-and-forget.
*/
/*
  A shared Pulse routine arrives as "#pulse-routine=<payload>". The whole
  routine is in the fragment, so nothing is fetched and no server is
  involved — see pulse-library.js.
*/
function pulseRoutinePayloadFrom(input = location.href) {
  let hash = '';
  let search = '';

  try {
    const url = new URL(input, location.href);
    hash = url.hash;
    search = url.search;
  } catch {
    hash = String(input || '');
  }

  return String(
    new URLSearchParams(String(hash).replace(/^#/, '')).get('pulse-routine') ||
    new URLSearchParams(String(search).replace(/^\?/, '')).get('pulse-routine') ||
    ''
  );
}

/*
  "Save to YANTA" from the bookmarks bar (recipes/recipe-sheet.js
  recipeBookmarkletHref) opens "#save-recipe=<page url>&text=<selection>".
  Same capture-then-clear shape as the links above; the sheet opens once
  the boot splash is gone.
*/
function saveRecipeLinkFrom(input = location.href) {
  let hash = '';
  try {
    hash = new URL(input, location.href).hash;
  } catch {
    hash = String(input || '');
  }
  const params = new URLSearchParams(String(hash).replace(/^#/, ''));
  if (!params.has('save-recipe')) return null;
  const url = String(params.get('save-recipe') || '').trim();
  const text = String(params.get('text') || '').trim();
  if (!/^https?:\/\//i.test(url) && !text) return null;
  return { url: /^https?:\/\//i.test(url) ? url : '', text };
}

let queuedSaveRecipe = null;

function requestSaveRecipe(link) {
  if (!link) return;
  if (!excalidrawImportBootFinished) {
    queuedSaveRecipe = link;
    return;
  }
  import('./recipes/recipe-sheet.js')
    .then((m) => m.openRecipeImport({ url: link.url, text: link.url ? '' : link.text }))
    .catch((err) => console.warn('[YANTA Recipes] could not open the recipe sheet', err));
}

function clearPulseRoutineUrl() {
  history.replaceState({}, '', location.pathname + location.search);
}

let activePulseRoutinePayload = '';
let queuedPulseRoutinePayload = '';

async function runPulseRoutineImport(payload) {
  // Deduped: the same deep link can arrive through several channels at once.
  if (!payload || payload === activePulseRoutinePayload) return;

  activePulseRoutinePayload = payload;

  try {
    const { openRoutineImport } = await import('./pulse/pulse-import-ui.js');
    await openRoutineImport(payload);
  } catch (err) {
    console.warn('[YANTA Pulse] routine import failed', err);
  } finally {
    activePulseRoutinePayload = '';
  }
}

/*
  Queued until the boot splash is released, for the same reason as the
  Excalidraw import: a review dialog behind the splash is a dialog the
  user cannot answer.
*/
function requestPulseRoutineImport(payload) {
  if (!payload) return;

  if (excalidrawImportBootFinished) runPulseRoutineImport(payload);
  else queuedPulseRoutinePayload = payload;
}

let activeExcalidrawLibraryImportUrl = '';

async function runExcalidrawLibraryImport(libraryUrl) {
  if (!libraryUrl) return;

  // Dedupe: the same deep link can arrive through several channels at once
  // (boot capture + launchQueue on a cold start, or hashchange + launchQueue
  // on a warm PWA launch). Only run one dialog per URL at a time.
  if (libraryUrl === activeExcalidrawLibraryImportUrl) return;
  activeExcalidrawLibraryImportUrl = libraryUrl;

  try {
    const { yantaConfirm } = await import('./dialogs.js');

    // Confirm before fetching so the dialog is independent of the network:
    // the user always sees it, and a later failure is clearly a fetch problem.
    const ok = await yantaConfirm({
      kicker: t('image.libraryImportKicker'),
      title: excalidrawLibraryNameFromUrl(libraryUrl),
      message: t('image.libraryImportConfirmShort'),
      confirmLabel: t('image.libraryImportAction'),
      icon: 'library',
    });

    if (!ok) return;

    const result = await importExcalidrawLibraryFromUrl(libraryUrl);

    toast(
      t('image.libraryImportDone', {
        count: result.added,
        name: result.sourceName,
      }),
      'success'
    );
  } catch (err) {
    console.error('[YANTA] Excalidraw library import failed', err);
    toast(t('image.libraryImportFailed'), 'error');
  } finally {
    activeExcalidrawLibraryImportUrl = '';
  }
}

/*
  Boot-aware entry point for every deep-link channel (boot capture, hashchange,
  launchQueue). Before the boot splash is released the import is queued, so its
  confirm dialog never renders behind the splash; after bootDone it runs at once.
*/
let excalidrawImportBootFinished = false;
let queuedExcalidrawLibraryUrl = '';

function requestExcalidrawLibraryImport(libraryUrl) {
  if (!libraryUrl) return;

  if (excalidrawImportBootFinished) {
    runExcalidrawLibraryImport(libraryUrl);
  } else {
    queuedExcalidrawLibraryUrl = libraryUrl;
  }
}

function flushQueuedExcalidrawLibraryImport() {
  excalidrawImportBootFinished = true;

  if (queuedExcalidrawLibraryUrl) {
    const url = queuedExcalidrawLibraryUrl;
    queuedExcalidrawLibraryUrl = '';
    runExcalidrawLibraryImport(url);
  }

  if (queuedPulseRoutinePayload) {
    const payload = queuedPulseRoutinePayload;
    queuedPulseRoutinePayload = '';
    runPulseRoutineImport(payload);
  }

  if (queuedSaveRecipe) {
    const link = queuedSaveRecipe;
    queuedSaveRecipe = null;
    requestSaveRecipe(link);
  }
}

/*
  Web Share Target: the service worker stashed the shared payload and
  303-redirected to /?share-target=1. We detect the flag, read+clear the
  payload from IDB and open the share router. Consume-once and best-effort:
  a failure must never block boot. Runs after the splash is released so the
  router isn't hidden behind it — same rule as the library import above.
*/
let shareTargetConsuming = false;

async function consumePendingShareTarget(source) {
  if (shareTargetConsuming) return;

  const params = new URLSearchParams(location.search);
  if (params.get('share-target') !== '1') return;

  shareTargetConsuming = true;

  // Clear the flag from our own URL first so it can't retrigger.
  params.delete('share-target');
  const clean =
    location.pathname +
    (params.toString() ? `?${params}` : '') +
    location.hash;
  history.replaceState(history.state, '', clean);

  try {
    const { readAndClearPendingShare } = await import('./share-target/share-inbox.js');
    const payload = await readAndClearPendingShare();

    if (payload) {
      console.info(`[YANTA] Web Share Target payload (${source})`);
      const { openShareRouter } = await import('./share-target/share-router.js');
      await openShareRouter(payload);
    }
  } catch (err) {
    console.warn('[YANTA] Web Share Target consume failed', err);
  } finally {
    shareTargetConsuming = false;
  }
}

/*
  Boot loader bridge (inline UI in index.html). Reports honest progress:
  the bundle is parsed once init() runs, then vault/notes/workspace follow.
*/
function bootStage(text, pct) {
  try {
    window.__yantaBoot?.stage(text, pct);
  } catch {}
}

function bootDone() {
  try {
    window.__yantaBoot?.done();
  } catch {}
}

async function init() {
  /*
    Capture (and immediately clear) a pending "#addLibrary=" deep link at the
    very start, before any boot-time hash routing can consume it. The import
    itself runs after bootDone() so its confirm dialog is not hidden behind the
    boot splash.
  */
  const bootLibraryUrl = addLibraryUrlFrom();
  if (bootLibraryUrl) {
    console.info('[YANTA] Pending Excalidraw library import (boot):', bootLibraryUrl);
    clearAddLibraryUrl();
    requestExcalidrawLibraryImport(bootLibraryUrl);
  }

  /*
    "#pulse-routine=" carries a shared Pulse routine in the fragment. Same
    capture-then-clear shape as the library link above, and for the same
    reason: the review dialog must not render behind the boot splash.
  */
  const bootSaveRecipe = saveRecipeLinkFrom();
  if (bootSaveRecipe) {
    history.replaceState({}, '', location.pathname + location.search);
    requestSaveRecipe(bootSaveRecipe);
  }

  const bootRoutinePayload = pulseRoutinePayloadFrom();
  if (bootRoutinePayload) {
    console.info('[YANTA] Pending Pulse routine import (boot)');
    clearPulseRoutineUrl();
    requestPulseRoutineImport(bootRoutinePayload);
  }

  /*
    Also handle the deep link when YANTA is ALREADY running. An installed PWA
    with `launch_handler: navigate-existing` is FLAKY about how it delivers a
    warm launch: sometimes a `hashchange`, sometimes only via `launchQueue`,
    sometimes just a focus after the URL was already updated. So we listen on
    all of them plus an event-independent re-check whenever the window becomes
    visible/focused — a warm launch always focuses us. Everything funnels
    through the deduped `requestExcalidrawLibraryImport`.
  */
  const consumeAddLibraryFrom = (source, input) => {
    const url = addLibraryUrlFrom(input);
    if (!url) return;

    console.info(`[YANTA] Pending Excalidraw library import (${source}):`, url);

    // Clear the deep link from our own URL so it can't retrigger.
    if (addLibraryUrlFrom(location.href)) {
      clearAddLibraryUrl();
    }

    requestExcalidrawLibraryImport(url);
  };

  window.addEventListener('hashchange', () => consumeAddLibraryFrom('hashchange', location.href));
  window.addEventListener('focus', () => consumeAddLibraryFrom('focus', location.href));

  /*
    Same delivery channels as the Excalidraw link: a warm PWA launch is
    flaky about which one it uses.

    `hashchange` reads event.newURL rather than location, because the app's
    own hash router also handles the event and has usually rewritten the
    hash to the current surface by the time this listener runs. newURL is
    the URL the event was fired for and cannot be raced.
  */
  const consumePulseRoutineFrom = (source, input) => {
    const payload = pulseRoutinePayloadFrom(input || location.href);
    if (!payload) return;

    console.info(`[YANTA] Pending Pulse routine import (${source})`);

    if (pulseRoutinePayloadFrom(location.href)) clearPulseRoutineUrl();

    requestPulseRoutineImport(payload);
  };

  window.addEventListener('hashchange', (event) => {
    consumePulseRoutineFrom('hashchange', event.newURL);
  });

  window.addEventListener('hashchange', (event) => {
    const link = saveRecipeLinkFrom(event.newURL);
    if (!link) return;
    if (saveRecipeLinkFrom(location.href)) history.replaceState({}, '', location.pathname + location.search);
    requestSaveRecipe(link);
  });

  /*
    A share link opened while YANTA is already running (pasted into the
    address bar, a link tapped in the same tab, the Android app routing
    it in): only the fragment changes, nothing reloads, and the link used
    to do nothing at all. Same handling as at boot.
  */
  let joiningSpace = false;
  window.addEventListener('hashchange', async (event) => {
    if (joiningSpace || !String(event.newURL || '').includes('#space=')) return;
    joiningSpace = true;
    try {
      const opened = await handleSpaceUrl({ url: event.newURL });
      if (opened?.noteId) {
        await openNote(opened.noteId);
        setView(opened.role === 'read' ? 'preview' : 'split');
      } else if (opened?.sourceType === 'calendar') {
        history.replaceState({}, '', '#calendar');
        openCalendar({ push: false });
      } else if (opened?.sourceType === 'folder' && opened.folderId) {
        showDashboard({ folderId: opened.folderId, replace: true });
      }
    } catch (err) {
      console.warn('[YANTA Spaces] joining from link failed', err);
    } finally {
      joiningSpace = false;
    }
  });

  window.addEventListener('focus', () => consumePulseRoutineFrom('focus'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') consumePulseRoutineFrom('visible');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      consumeAddLibraryFrom('visible', location.href);
    }
  });

  // A warm PWA launch from the share sheet can arrive as a focus/visibility
  // change (the ?share-target=1 flag doesn't fire hashchange). Re-check both.
  window.addEventListener('focus', () => consumePendingShareTarget('focus'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      consumePendingShareTarget('visible');
    }
  });

  if ('launchQueue' in window && typeof window.launchQueue?.setConsumer === 'function') {
    window.launchQueue.setConsumer((launchParams) => {
      const target = launchParams?.targetURL || '';
      if (!target) return;

      // The manifest uses launch_handler "focus-existing": a warm launch
      // focuses this window and delivers the launched URL HERE, without
      // navigating. Handle the library deep link in place; for any other deep
      // link, navigate so normal boot/routing applies (else it would be lost).
      if (addLibraryUrlFrom(target)) {
        consumeAddLibraryFrom('launchQueue', target);
        return;
      }

      try {
        if (new URL(target, location.href).href !== location.href) {
          window.location.href = target;
        }
      } catch {}
    });
  }

  // Load the active locale (+ EN fallback) before the first render, so t() and
  // [data-i18n] markup resolve on the very first paint rather than flashing keys.
  await initI18n();

  bootStage(t('boot.stage.vault'), 48);

  await openDB();

  // Removed elsewhere? Then this copy goes, locked or not (remote-wipe.js).
  setupRemoteWipe();

  // App lock: nothing of the workspace is read before the password.
  await ensureUnlockedAtBoot();

  // Create the VaultDoc first, healing any bloated local CRDT history before
  // anything else references it. Must run before installVaultStoreBridge and
  // before any chat/sync code touches the doc.
  await prepareVaultDoc();

  if (isChatEnabled()) {
    const chatSession = await loadChatSession();
    chatSession.installChatAccountReadyListener();
    chatSession.installChatDeviceRevokedListener();
  }

  window.yantaOpenChat = async ({
    account = null,
    source = 'manual',
  } = {}) => {
    if (account) {
      const { startChatSession } = await loadChatSession();
      const session = await startChatSession({
        account,
        firstDevice: source === 'chat-provision',
        reason: source,
      });

      await openChatRoute(null, {
        replace: true,
      });

      return session;
    }

    const { ensureChatAccountAndOpen } = await import('./chat/chat-onboarding-ui.js');

    return ensureChatAccountAndOpen({
      source,
    });
  };

  /**
   * Manually repairs Matrix Key Backup.
   *
   * Run this from DevTools on a device that can still decrypt old messages:
   *   await window.yantaChatRepairEncryptionNow()
   */
  window.yantaChatRepairEncryptionNow = async () => {
    const { repairChatEncryptionBackupNow } = await loadChatSession();
    return repairChatEncryptionBackupNow({
      reason: 'manual-console',
    });
  };

  window.yantaChatKeyDebug = async () => {
    const session = window.yantaChatSession;
    if (!session?.client) {
      throw new Error('Chat session is not running.');
    }

    const crypto = await import('./chat/matrix-crypto.js');

    const exported = await crypto.exportChatRoomKeysToVault(session.client, {
      reason: 'manual-debug-export',
    });

    const imported = await crypto.importChatRoomKeysFromVault(session.client, {
      reason: 'manual-debug-import',
    });

    return {
      userId: session.client.getUserId?.(),
      deviceId: session.client.getDeviceId?.(),
      exported,
      imported,
      vaultHasRoomKeys: !!(await crypto.readChatRoomKeysFromVault()),
    };
  };

  /*
    Chat auto-resume must be installed even without local Matrix credentials.
    Why:
    On a newly synced device, Matrix credentials are intentionally absent.
    The synced Vault chatAccount entry is the real cross-device signal.

    With chat off there is no homeserver to resume against, so this stays
    uninstalled — otherwise every boot ends in a "Could not resume Chat."
    toast about a feature the user cannot even see.
  */
  if (isChatEnabled()) {
    try {
      (await loadChatSession()).scheduleChatAutoResume();
    } catch (err) {
      console.warn('[YANTA Chat] auto-resume setup failed', err);
      toast(t('app.chatResumeFailed'), 'error');
    }
  }

  registerServiceWorker();

  // Initialize the native browser navigation router
  setupOverlayHistoryRouter();
  setupAndroidBridge();
  installPredictiveBack();
  installChatSidebarBadgeListener();
  setupEmptyDraftNoteCleanup();

  window.addEventListener('yanta-app-route-change', (e) => {
    const detail = e.detail || {};

    /*
      A route update inside the same fullscreen surface is not a global app
      navigation. Example:
        #chat -> #chat/<roomId>

      It must not run global fullscreen/overlay cleanup because some close
      handlers may use history.back() internally.
    */
    if (detail.sameSurface && !detail.replacedOverlay) {
      return;
    }

    closeTransientFullscreenUiForAppRoute(detail);
  });

  await installVaultStoreBridge();

  try {
    if (navigator.storage?.persist) {
      const already = await navigator.storage.persisted();
      if (!already) await navigator.storage.persist();
    }
  } catch {}

  bootStage(t('boot.stage.notes'), 60);

  const [notes, folders, images, expanded, storedView, viewDefaultReset, sidebarCollapsed] = await Promise.all([
    store.notes.all(),
    store.folders.all(),
    store.images.allMeta(),
    store.settings.get('expandedFolders', []),
    // One writing view by default: Markdown shows only on the line being
    // written (editor/live-preview.js); side-by-side preview on request.
    store.settings.get('view', 'edit'),
    store.settings.get('viewDefaultReset', false),
    store.settings.get('sidebarCollapsed', false),
  ]);

  /*
    Opening any side pane (assistant, calendar, graph …) used to store
    "split" as the view for good, so most vaults ended up with split as
    their default without anyone choosing it. Once, back to the single
    writing view; a split chosen after this stays.
  */
  let view = storedView;
  if (!viewDefaultReset) {
    if (view === 'split') {
      view = 'edit';
      store.settings.set('view', 'edit');
    }
    store.settings.set('viewDefaultReset', true);
  }
  initialDesktopView = view;

  for (const n of notes) if (!isPrivateCarrier(n)) state.notes.set(n.id, n);
  for (const f of folders) state.folders.set(f.id, f);
  for (const im of images) state.imagesMeta.set(im.id, im);

  await seedVaultFromLocalState();

  await hydrateLocalMetadataFromVaultDocOnStartup();

  // Private folders: route their writes, show each as "Private folder" until unlocked.
  await setupPrivateFolders();

  // Debug helper. Maybe remove later.
  window.yantaVaultDebug = {
    getVaultDoc,
    vaultJsonSnapshot,
  };

  try {
    const provider = await store.settings.get('sync2.provider', null);
  
    window.yantaStartGoogleDriveSync = async ({
      prompt = 'consent',
      syncNow = true,
      catchUp = true,
    } = {}) => {
      const runtime = await tryStartGoogleDriveRuntime({
        prompt,
        syncNow: false,
        catchUp,
      });
    
      if (!runtime) {
        throw new Error('Could not start Google Drive Sync runtime');
      }
    
      console.info('[YANTA Sync2] Google Drive runtime ready', {
        deviceId: runtime.deviceId,
      });
    
      if (syncNow) {
        await runSync2Now('runtime-started', {
          interactive: false,
          catchUp,
        });
      }
    
      return runtime;
    };
      
    if (provider === 'yanta-cloud') {
      console.info('[YANTA Sync2] YANTA Cloud is configured. Trying resume.');

      /*
        Wichtig:
        Für YANTA Cloud beim normalen App-Start KEIN catchUp.
        catchUp macht pushFullStateNow() und erzeugt neue Snapshots.
        Das ist nur für explizite Reparatur-/Debug-Aktionen sinnvoll.
      */
      tryStartYantaCloudRuntime({
        syncNow: false,
        catchUp: false,
      }).catch((err) => {
        console.info('[YANTA Sync2] YANTA Cloud resume unavailable:', err?.message || err);
      });
    }
    else if (provider === 'google-drive') {
      console.info('[YANTA Sync2] Google Drive is configured. Trying silent resume.');
    
      ensureGoogleDriveSyncSilently('app-start');
    } else if (import.meta.env.DEV) {
      window.yantaSync2 = await createSync2DebugAppRuntime();
    
      console.info('[YANTA Sync2] debug runtime ready', {
        deviceId: window.yantaSync2.deviceId,
        syncKey: window.yantaSync2.syncKey,
      });
    }
  } catch (err) {
    console.warn('[YANTA Sync2] runtime setup failed', err);
  }

  window.yantaConnectSync2Broker = async ({
    baseUrl = 'http://localhost:8787',
    token = 'dev',
    makeDefault = false,
  } = {}) => {
    const runtime = await createSync2BrokerAppRuntime({
      baseUrl,
      token,
    });

    window.yantaSync2Broker = runtime;

    if (makeDefault) {
      try {
        window.yantaSync2?.engine?.stop?.();
      } catch {}

      window.yantaSync2 = runtime;
    }

    console.info('[YANTA Sync2] broker runtime ready', {
      baseUrl,
      deviceId: runtime.deviceId,
      makeDefault,
    });

    return runtime;
  };

  window.yantaCapsule = {
    exportSyncCapsule,
    pickAndImportSyncCapsule,
    copySyncCapsuleRecoveryKey,
    capsuleDebugSnapshot,
  };

  window.yantaOpenGoogleDriveSyncSetup = async () => {
    const { openGoogleDriveSyncSetup } = await import('./sync2/sync-setup-ui.js');
    openGoogleDriveSyncSetup();
  };

  window.yantaOpenGoogleDriveSyncSetupWithPayload = async (payload) => {
    const { openGoogleDriveSyncSetupWithPayload } = await import('./sync2/sync-setup-ui.js');
    await openGoogleDriveSyncSetupWithPayload(payload);
  };
  
  window.yantaGoogleDriveSyncDebug = async () => {
    const { GoogleDriveObjectStore } = await import('./sync2/google-drive-object-store.js');
  
    const remote = new GoogleDriveObjectStore({
      clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID,
      initialPrompt: 'consent',
    });
  
    await remote.init();
  
    const files = await remote.listAllYantaFiles();
  
    console.table(files.map((f) => ({
      id: f.id,
      name: f.name,
      path: f.path,
      size: f.size,
      updated: f.updated,
    })));
  
    return files;
  };
  
  window.yantaGoogleDriveSyncDeleteAll = async () => {
    const { GoogleDriveObjectStore } = await import('./sync2/google-drive-object-store.js');
  
    const remote = new GoogleDriveObjectStore({
      clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID,
      initialPrompt: 'consent',
    });
  
    await remote.init();
  
    const result = await remote.deleteAllYantaFiles({
      onProgress({ deleted, total, file }) {
        console.log(`[YANTA Sync2] deleted ${deleted}/${total}`, file.path || file.name);
      },
    });
  
    console.info('[YANTA Sync2] Google Drive Sync objects deleted', result);
  
    return result;
  };

  const sync2HashPayload = (() => {
    const raw = String(location.hash || '').replace(/^#/, '');
  
    if (!raw.startsWith('sync2=')) return '';
  
    try {
      return decodeURIComponent(raw.slice('sync2='.length));
    } catch {
      return raw.slice('sync2='.length);
    }
  })();

  if (sync2HashPayload) {
    // Remove secret from browser URL/history as soon as possible.
    history.replaceState({}, '', location.pathname + location.search);

    setTimeout(async () => {
      try {
        const {
          parseSync2PairingPayload,
        } = await import('./sync2/pairing.js');

        const parsed = parseSync2PairingPayload(sync2HashPayload);

        if (parsed.provider === 'yanta-cloud') {
          const {
            openYantaCloudSetupWithPayload,
          } = await import('./sync2/yanta-cloud-setup-ui.js');

          await openYantaCloudSetupWithPayload(sync2HashPayload);
          return;
        }

        const {
          openGoogleDriveSyncSetupWithPayload,
        } = await import('./sync2/sync-setup-ui.js');

        await openGoogleDriveSyncSetupWithPayload(sync2HashPayload);
      } catch (err) {
        console.error('[YANTA Sync2] pairing payload failed', err);
        toast(err?.message || t('app.pairingLinkFailed'), 'error');
      }
    }, 700);
  }

  handlePresentScreenHashIfNeeded(BOOT_PRESENT_SCREEN_HASH).catch(() => {});

  await loadAppearance();
  await loadCalendarPreferences();

  watchSystemTheme();

  state.expandedFolders = new Set(expanded);

  sidebarCollapsedPref = !!sidebarCollapsed;
  applySidebarCollapsed(sidebarCollapsedPref, { persist: false });
  updateDesktopOverlaySidebarOffset();

  setView(view, { persist: false });

  bootStage(t('boot.stage.workspace'), 75);

  rebuildWikilinkIndex();
  buildSearchIndexInBackground();

  async function openChatSearchFromPalette() {
    try {
      const [{ resolveMatrixClient }, { openGlobalChatSearch }, { jumpToMessageFromSearch }] = await Promise.all([
        import('./chat/chat-actions.js'),
        import('./chat/chat-search.js'),
        loadChatUi(),
      ]);

      const client = await resolveMatrixClient();

      if (!client) {
        toast(t('app.chatNotConnected'), 'error');
        console.warn('[YANTA Chat] Cannot open palette chat search without client');
        return;
      }

      openGlobalChatSearch({
        client,
        onJump: jumpToMessageFromSearch,
      });
    } catch (err) {
      console.warn('[YANTA Chat] Could not open chat search from palette', err);
      toast(t('app.chatSearchFailed'), 'error');
    }
  }

  buildCommandList({
    openImageModal,
    openIconInsertPicker,
    openDraw: createDrawingAndInsert,
    openGraph,
    openDashboard: () => showDashboard({ push: true }),
    openDashboardPane: () => showDashboardPane({
      folderId: state.dashboardFolderId || null,
    }),
    openCalendar: openCalendarRoute,
    openCalendarPane,
    openChat: () => openChatFloating(),
    openAssistant: openAssistantSmart,
    openAssistantFloating,
    openSources: () => openSourcesRoute('command-palette'),
    openCitationManager,
    openPresentationPairing: () => import('./present/present-pick.js').then((m) => m.openPresentPicker()),
    exportAsZip,
    exportNoteAsMd,
    exportBundle,
    exportEveryNoteMd,
    openSyncSetup,
    syncFull,
    syncDisconnect,
    cleanupUnusedImages,
    openShareModal: openUnifiedShareModal,
    stopSharing: () => {
      const session = spaceSessionForNote(state.currentNoteId);

      if (session?.role === 'owner') {
        return stopSpaceShare(session.spaceId);
      }

      return stopSharing(state.currentNoteId);
    },
    openPublicSharesManager,
    openChatSearch: openChatSearchFromPalette,
    importChatArchive: (...args) =>
      import('./chat/chat-export.js').then((m) => m.pickAndImportYantaChatExport(...args)),
  });
  setupGraphInteractions();
  setupWikilinkHover();
  setupImage();
  setupDraw();
  setupSlides();
  setupCalendarVaultBridge();
  setupCitations();
  setupFormatToolbar();
  setupDashboard();
  setupDashboardMultiSelect();
  setupDashboardContextMenu();
  setupAssistant();
  setupFloatingCreate();
  setupRss();
  /*
    Chat is off (see chat/chat-enabled.js): no session, no notification
    listeners, no Matrix SDK load. Everything below still runs.
  */
  if (isChatEnabled()) {
    (await loadChatUi()).setupChat();
    (await import('./chat/chat-notifications.js')).setupChatNotifications();
  }
  setupCalendarWebReminders();
  setupCalendarPushScheduler();
  // Reconcile the stored push flag with the real browser subscription.
  refreshPushActiveState().catch(() => {});
  setupPulseWake();
  setupPulseBadge();
  setupPulseEngine();
  // Inbox and history live in a synced doc — reflect other devices' writes.
  watchPulseDocForInbox().catch(() => {});
  /*
    Space invites travel over Matrix DMs. With chat off there is no
    homeserver to send or receive them, so the listeners stay uninstalled
    and sharing falls back to links — which work regardless.
  */
  if (isChatEnabled()) setupSpaceMatrix();

  installVaultSpaceRestore();
  reportBrokenSharesOnce().catch(() => {});

  /*
    Shares that arrive with the vault repair themselves — re-check so the
    warning markers disappear as soon as the keys are actually back.
  */
  window.addEventListener('yanta-vault-spaces-changed', () => {
    reconcileOwnedSpaces({ force: true }).catch(() => {});
  });
  await ensureAiSessionsFolder();
  // Suggested routines are seeded disabled — see pulse-starters.js.
  ensureStarterRoutines().catch(() => {});
  window.addEventListener('yanta-public-share-changed', () => {
    renderShareIndicator();
    renderTree();
  });

  window.addEventListener('yanta-public-share-status', () => {
    renderShareIndicator();
    renderTree();
  });

  window.addEventListener('yanta-space-changed', () => {
    renderShareIndicator();
    renderTree();
  });

  setupPublicShareAutoPublisher();
  setupSync2ProgressUi();
  setupSyncReminderUi();

  window.addEventListener('yanta-cloud-quota-blocked', async (e) => {
    try {
      const { showCloudQuotaDialog } = await import('./billing/billing-ui.js');

      showCloudQuotaDialog(e.detail || {});
    } catch (err) {
      console.error('[YANTA Billing] Could not show quota dialog', err);
    }
  });

  // setupCalendar();
  await syncRestore();

  let sharedOpen = null;

  // A folder share opens ON the shared folder — see the routing below.
  let sharedFolderId = null;

  if (window.location.hash.startsWith('#space=')) {
    const spaceOpen = await handleSpaceUrl({
      onProgress: () => bootStage(t('boot.stage.sharedFolder'), 80),
    });

    if (spaceOpen?.noteId) {
      sharedOpen = spaceOpen;
      await openNote(spaceOpen.noteId);
      setView(spaceOpen.role === 'read' ? 'preview' : 'split');
    } else if (spaceOpen?.sourceType === 'calendar') {
      // A shared calendar opens on the calendar surface: route through
      // the normal hash routing below (sharedOpen has no noteId).
      history.replaceState({}, '', '#calendar');
    } else if (spaceOpen?.sourceType === 'folder' && spaceOpen.folderId) {
      sharedFolderId = spaceOpen.folderId;
    }

    await restoreSpaces();
  } else if (window.location.hash.startsWith('#share=') || window.location.hash.startsWith('#share2=')) {
    sharedOpen = await handleShareUrl();

    if (sharedOpen?.noteId) {
      if (sharedOpen.previewOnly) {
        sharePreviewLocked = true;
        $('app').dataset.shareMode = 'preview';
        // Phones have no preview view: the note opens read-only instead.
        markNoteReadOnlyForSession(sharedOpen.noteId);
      }

      await openNote(sharedOpen.noteId);
      setView(sharedOpen.view || 'preview');
    }

    await restoreSpaces();
  } else {
    await restoreSharedNotes();
    await restoreSpaces();
  }

  setupNoteChrome({
    openShare: openUnifiedShareModal,
    openImage: openImageModal,
    openCitation: openCitationManager,
    openIcon: openIconInsertPicker,
    createDrawing: createDrawingAndInsert,
    deleteNote: deleteCurrentNote,
    exportNote: (note) => {
      const n = note || state.notes.get(state.currentNoteId);
      if (n) exportNoteAsMd(n);
    },
  });

  bootStage(t('boot.stage.almost'), 90);

  renderTree();

  let initialRouteHandled = false;

  // Open initial route.
  // Dashboard is Home for normal app entry.
  // But direct note/share deep-links must respect browser Back:
  // Back should return to the previous website/history entry, not force Dashboard.
  if (!sharedOpen?.noteId) {
    const route = parseAppHash();

    if (sharedFolderId && state.folders.has(sharedFolderId)) {
      /*
        A folder-share link lands IN the shared folder. A first-time
        recipient still gets their Welcome content, but seeded quietly
        in the background — the folder they were invited to is the entry
        point, not our demo notes.
      */
      const hasOwnNotes = [...state.notes.values()].some((note) => !note.spaceId);

      if (!hasOwnNotes) {
        setNavSuppress(true);

        try {
          await createWelcomeNote({ open: false });
        } finally {
          setNavSuppress(false);
        }
      }

      showDashboard({
        folderId: sharedFolderId,
        replace: true,
      });

      initialRouteHandled = true;
    }

    else if (route.surface === 'chat') {
      /*
        A bookmarked #chat link must not open a surface that cannot work.
        Send it to the dashboard instead of failing halfway in.
      */
      if (!isChatEnabled()) {
        history.replaceState({}, '', '#dashboard');
        showDashboard({ push: false });
        initialRouteHandled = true;
      } else {
        await openChatRoute(route.roomId || null, {
          replace: true,
        });
      }

      if (route.dmUserId && isChatEnabled()) {
        // QR-/Link-Einstieg: neuen DM-Flow starten (mit Nutzer-Bestätigung).
        import('./chat/chat-ui.js')
          .then(({ startDmFromDeepLink }) => startDmFromDeepLink(route.dmUserId))
          .catch((err) => {
            console.warn('[YANTA] Could not start chat from deep link', err);
            toast(t('app.chatLinkFailed'), 'error');
          });
      }

      initialRouteHandled = true;
    }

    else if (route.surface === 'calendar') {
      if (route.eventId) {
        openCalendarEventRoute(route.eventId, {
          replace: true,
        });
      } else {
        openCalendarRoute({
          replace: true,
        });
      }

      consumePendingPublicShareCalendarEvent();
      consumePendingPublicShareSavedNote();

      initialRouteHandled = true;
    }

    else {
      const explicitNoteId =
        route.surface === 'note' &&
        route.noteId &&
        state.notes.has(route.noteId)
          ? route.noteId
          : null;

      if (explicitNoteId) {
        /*
          Direct note deep-link.
          Wichtig:
          Kein künstlicher Dashboard-Eintrag darunter.
          Sonst wirkt YANTA wie ein "Back-Trap".
        */
        setNavSuppress(true);

        try {
          await openNote(explicitNoteId);
        } finally {
          setNavSuppress(false);
        }

        replaceNoteHistory(explicitNoteId);
        hideDashboard({ push: false });
      } else {
        // Normal app entry => Dashboard/Home.
        if (!state.notes.size) {
          setNavSuppress(true);

          try {
            await createWelcomeNote();
          } finally {
            setNavSuppress(false);
          }
        }

        const folderId =
          route.surface === 'dashboard' &&
          route.folderId &&
          state.folders.has(route.folderId)
            ? route.folderId
            : null;

        showDashboard({
          folderId,
          replace: true,
        });
      }
    }
  }

  if (!initialRouteHandled && state.notes.size && state.currentNoteId) {
    syncFull(false).catch(() => {});
  }

  window.addEventListener('popstate', async (e) => {
    // Overlay states are handled by overlay-history.js.
    // Do not let the main app router interpret them as Dashboard/Note routes.
    if (e.state?.yantaOverlay) {
      return;
    }

    const st = e.state || {};
    const route = parseAppHash();

  /*
      Chat ist eine Fullscreen-Surface wie Calendar. popstate ruft aber nur die
      Ziel-Branch-Renderer auf; closeTransientFullscreenUiForAppRoute() feuert
      nur bei programmatischer Navigation (yanta-app-route-change), nicht bei
      Browser-/Geräte-Back. Ohne diesen Guard bliebe die Chat-Surface über
      Dashboard/Note/Calendar sichtbar.
    */
    if (
      state.surface === 'chat' &&
      st.surface !== 'chat' &&
      route.surface !== 'chat'
    ) {
      closeChat({
        fromHistory: true,
      });
    }

    if (st.surface === 'calendar' || route.surface === 'calendar') {
      closeGraph();
      closeCalendarPane({ silent: true });
      hideDashboard({ push: false });

      const eventId = st.eventId || route.eventId || null;

      if (eventId) {
        openCalendarEvent(eventId, {
          push: false,
          replace: false,
        });
      } else {
        openCalendarFromHistory();
      }

      return;
    }

    if (st.surface === 'chat' || route.surface === 'chat') {
      /*
        Also guard the runtime router, not just the boot route: a stored
        history entry or a pasted #chat link would otherwise open a surface
        that cannot work.
      */
      if (!isChatEnabled()) {
        history.replaceState({}, '', '#dashboard');
        showDashboard({ push: false });
        return;
      }

      closeGraph();
      closeCalendarPane({ silent: true });
      closeCalendar({
        surface: 'dashboard',
        fromRouteChange: true,
      });
      hideDashboard({ push: false });

      await openChat({
        roomId: st.roomId || route.roomId || '',
        fromHistory: true,
        push: false,
        replace: false,
      });

      return;
    }

    /*
      Dashboard-History inklusive Folder-Zurücknavigation.

      - Dashboard sichtbar + Folder zurück:
        showDashboardFolderFromHistory() nutzt intern navigateDashboardFolder()
        und erhält die Folder-Zoom-Transition.

      - Note offen + Back:
        Note -> Dashboard via showDashboardFromNote()
        und erhält die Note-Zoom-Back-Transition.
    */
    if (st.surface === 'dashboard' || route.surface === 'dashboard') {
      const folderId =
        st.folderId !== undefined
          ? st.folderId
          : route.folderId;

      const targetFolderId =
        folderId && state.folders.has(folderId)
          ? folderId
          : null;

      const calendarWasOpen =
        state.surface === 'calendar' ||
        $('calendarSurface')?.hidden === false;

      closeCalendarPane({ silent: true });

      /*
        Wichtig:
        Beim Back aus einer Note darf closeCalendar() NICHT vorher
        app.dataset.surface = 'dashboard' setzen, sonst ist .panes vor
        startViewTransition() schon display:none.
      */
      if (calendarWasOpen) {
        closeCalendar({ surface: 'dashboard' });

        showDashboard({
          folderId: targetFolderId,
          push: false,
          replace: false,
        });

        return;
      }

      await showDashboardFolderFromHistory(targetFolderId);

      return;
    }

    const id =
      st.noteId ||
      route.noteId ||
      null;

    if (id && state.notes.has(id)) {
      setNavSuppress(true);

      try {
        /*
          Browser Back/Forward must use the same visual navigation path
          as direct Dashboard card navigation.

          - Dashboard -> Note via history forward:
            dashboard card/page -> panes transition.

          - Already in note surface:
            normal note swap/open.

          Wichtig:
          setNavSuppress(true) prevents openNote() from pushing a fresh
          history entry while we are handling popstate.
        */
        if (isDashboardVisible()) {
          await openNoteFromDashboardHistory(id);
        } else {
          if (id !== state.currentNoteId) {
            await openNote(id);
          }

          hideDashboard({ push: false });
        }
      } finally {
        setNavSuppress(false);
      }

      return;
    }

    // Defensive fallback: invalid route -> Home instead of blank state.
    showDashboard({
      folderId: null,
      replace: true,
    });
  });

  bindEvents();

  // First surface is rendered and interactive — release the boot loader.
  bootDone();

  // The rest of the icon set (boot ships only the app's own icons), while
  // idle and online, so pickers and user icons are ready — and cached for
  // offline — before anyone asks.
  setTimeout(() => {
    const load = () => {
      ensureLucideIcons();
      // The calendar view's FullCalendar (~600 KB source), so opening it is instant.
      ensureFullCalendar().catch(() => {});
      // The note editor (CodeMirror, ~1.2 MB source), likewise.
      ensureEditor().catch(() => {});
    };
    if ('requestIdleCallback' in window) requestIdleCallback(load, { timeout: 10_000 });
    else load();
  }, 3000);

  // Boot splash is gone: run any Excalidraw library import queued during boot
  // (and let later hashchange/launchQueue deep links run immediately from now).
  flushQueuedExcalidrawLibraryImport();

  // Boot splash is gone: open the share router if the app was launched from
  // the OS share sheet (?share-target=1 set by the service worker redirect).
  consumePendingShareTarget('boot');

  // Native Android app: pull any payload the share intent stashed (the WebView
  // is fully booted now, so the router's targets work immediately).
  consumeNativeSharedPayload();

  // Same for a widget or launcher shortcut that cold-started the app.
  consumeNativeQuickAction();

  // Opt-in semantic index: no-op unless enabled; starts in idle time.
  import('./semantic/semantic-index.js')
    .then((m) => m.bootSemanticIfEnabled())
    .catch(() => {});
}

/*
  On a phone a note has one surface, as in Apple Notes or Notion: the
  editor, which shows Markdown as what it means while you type
  (editor/live-preview.js). There is no reading mode to switch to; a
  note that should not change is locked instead, which makes the same
  surface read-only (notes.js, editorReadOnlyFor). Split and preview
  exist only where there is room for them.
*/
function setView(v, { persist = true } = {}) {
  const phone = isMobileViewport();

  if (phone) {
    v = 'edit';
  } else if (sharePreviewLocked && v !== 'preview') {
    v = 'preview';
  }

  state.view = v;

  const app = $('app');
  if (app) app.dataset.view = v;

  $('btn-view-edit')?.classList.toggle('active', v === 'edit');
  $('btn-view-split')?.classList.toggle('active', v === 'split');
  $('btn-view-preview')?.classList.toggle('active', v === 'preview');

  if (persist && !phone) {
    store.settings.set('view', v);
  }

  window.dispatchEvent(new CustomEvent('yanta-view-changed', { detail: { view: v } }));
}

function applySidebarCollapsed(collapsed, { persist = true } = {}) {
  const app = $('app');
  const btn = $('btn-sidebar-collapse');

  if (!app) return;

  const effectiveCollapsed = !!collapsed && DESKTOP_SIDEBAR_MQ.matches;

  app.classList.toggle('sidebar-collapsed', effectiveCollapsed);
  app.dataset.sidebarCollapsed = effectiveCollapsed ? 'true' : 'false';

  if (btn) {
    btn.setAttribute('aria-expanded', effectiveCollapsed ? 'false' : 'true');
    btn.setAttribute(
      'aria-label',
      effectiveCollapsed ? t('app.sidebar.expand') : t('app.sidebar.collapse')
    );
    btn.title = effectiveCollapsed ? t('app.sidebar.expand') : t('app.sidebar.collapse');

    btn.innerHTML = lucide(
      effectiveCollapsed ? 'panel-left-open' : 'panel-left-close',
      16
    );
  }

  if (persist) {
    store.settings.set('sidebarCollapsed', !!collapsed);
  }

  // CodeMirror, Graph, Drawings etc. sollen nach Layoutwechsel sauber messen.
  // Wichtig: Tree-Floater nach der Sidebar-Transition neu setzen.
  const refreshLayout = () => {
    updateDesktopOverlaySidebarOffset();

    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new CustomEvent('yanta-sidebar-resized', {
      detail: { collapsed: effectiveCollapsed },
    }));

    // Active-Tree-Floater wird in renderTree() neu berechnet.
    renderTree();
  };

  requestAnimationFrame(() => {
    refreshLayout();

    // Sidebar/Grid transition läuft 180ms; danach finale Breite messen.
    window.setTimeout(refreshLayout, 220);
  });
}

function expandSidebarForSearch({
  focus = true,
} = {}) {
  if (DESKTOP_SIDEBAR_MQ.matches) {
    if (sidebarCollapsedPref) {
      sidebarCollapsedPref = false;
      applySidebarCollapsed(false);
    }

    if (focus) {
      window.setTimeout(() => {
        $('search')?.focus();
        $('search')?.select?.();
      }, 240);
    }

    return;
  }

  if (isMobileViewport()) {
    openMobileSidebarSafe();

    if (focus) {
      window.setTimeout(() => {
        $('search')?.focus();
        $('search')?.select?.();
      }, 240);
    }
  }
}

function setupDesktopSidebarCollapse() {
  const app = $('app');
  const sidebar = $('sidebar');
  const btn = $('btn-sidebar-collapse');

  if (!app || !sidebar || !btn) return;

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();

    sidebarCollapsedPref = !sidebarCollapsedPref;
    applySidebarCollapsed(sidebarCollapsedPref);
  });

  // Tooltips für Icon-only Tree Items: Label bleibt im DOM, wird aber visuell versteckt.
  sidebar.addEventListener('mouseover', (e) => {
    if (!app.classList.contains('sidebar-collapsed')) return;

    const row = e.target.closest?.('.tree-row');
    if (!row || !sidebar.contains(row)) return;

    const label = row.querySelector('.label')?.textContent?.trim();

    if (label) {
      row.title = label;
    }
  });

  DESKTOP_SIDEBAR_MQ.addEventListener?.('change', () => {
    applySidebarCollapsed(sidebarCollapsedPref, { persist: false });
    updateDesktopOverlaySidebarOffset();
  });
}

function switchRightPane(kind) {
  if (kind === 'preview') {
    closeSidePane();
    // Chosen here on purpose: split stays, also as the default.
    takeViewBeforeSidePane();
    setView('split');

    requestAnimationFrame(() => {
      ensurePreviewPaneSwitcher();
      window.dispatchEvent(new Event('resize'));
    });

    return;
  }

  if (kind === 'dashboard') {
    showDashboardPane({
      folderId: state.dashboardFolderId || null,
    });
    return;
  }

  if (kind === 'graph') {
    openGraphPane();
    return;
  }

  if (kind === 'calendar') {
    openCalendarPane();
    return;
  }

  if (kind === 'rss') {
    openRssInbox();
    return;
  }

  if (kind === 'ai') {
    openAssistantPane();
  }
}

function ensurePreviewPaneSwitcher() {
  const pane = $('panePreview');
  if (!pane || pane.querySelector('[data-preview-pane-switcher]')) return;

  const switcher = document.createElement('div');
  switcher.className = 'yanta-preview-pane-switcher';
  switcher.setAttribute('data-preview-pane-switcher', '');

  switcher.innerHTML = `
    <button class="icon-btn active" data-pane-kind="preview" title="${t('app.pane.preview')}">${lucide('eye', 15)}</button>
    <button class="icon-btn" data-pane-kind="dashboard" title="${t('dashboard.title')}">${lucide('layout-dashboard', 15)}</button>
    <button class="icon-btn" data-pane-kind="graph" title="${t('graph.title')}">${lucide('network', 15)}</button>
    <button class="icon-btn" data-pane-kind="calendar" title="${t('sidebar.calendar')}">${lucide('calendar-days', 15)}</button>
    <button class="icon-btn" data-pane-kind="ai" title="${t('app.pane.ai')}">${lucide('sparkles', 15)}</button>

    <span class="yanta-preview-pane-switcher-sep"></span>

    <button class="icon-btn" data-pane-expand="preview" title="${t('app.pane.expand')}">${lucide('maximize-2', 15)}</button>
    <button class="icon-btn" data-pane-close="preview" title="${t('app.pane.close')}">${lucide('x', 15)}</button>
  `;

  for (const btn of switcher.querySelectorAll('[data-pane-kind]')) {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();

      switchRightPane(btn.dataset.paneKind);
    });
  }

  switcher.querySelector('[data-pane-expand]')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();

    expandRightPane('preview');
  });

  switcher.querySelector('[data-pane-close]')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();

    closeRightPane('preview');
  });

  pane.append(switcher);
}

function expandRightPane(kind = 'preview') {
  if (kind === 'preview') {
    closeSidePane({ silent: true });
    setView('preview');
    return;
  }

  if (kind === 'calendar') {
    closeSidePane({ silent: true });
    openCalendarRoute();
    return;
  }

  if (kind === 'dashboard') {
    closeSidePane({ silent: true });
    showDashboard({
      folderId: state.dashboardFolderId || null,
      push: true,
    });
    return;
  }

  if (kind === 'graph') {
    closeSidePane({ silent: true });
    openGraph();
  }
}

function closeRightPane(kind = 'preview') {
  if (kind !== 'preview') {
    const before = takeViewBeforeSidePane();
    closeSidePane();
    // Back to what was there before the pane opened, without storing it.
    setView(before || 'edit', { persist: false });
    return;
  }

  takeViewBeforeSidePane();
  setView('edit');
}

function bindEvents() {

  // title + tags
  $('noteTitle')?.addEventListener('input', () => {
    scheduleCurrentNoteTitleSave();
  });

  $('noteTitle')?.addEventListener('blur', () => {
    flushCurrentNoteTitleSave()
      .then(() => {
        renderTree();
        // A first line repeating the title hides (or shows) by the new title.
        refreshEditorTitle();
      })
      .catch((err) => {
        console.warn('[YANTA] title blur save failed', err);
      });
  });

  $('tagInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      addTag(e.target.value);
      e.target.value = '';
    }
  });
  // sidebar

  $('btn-new-note')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
  
    openCreateMenu(e.currentTarget, {
      folderId: currentFolderForNew(),
      source: 'sidebar',
      closeMobile: true,
    });
  });
  $('btn-new-folder')?.addEventListener('click', () => newFolder(null));
  $('btn-theme')?.addEventListener('click', cycleAppearanceMode);

  // The lock button exists only while the lock is on; the guest chip only in guest mode.
  const syncLockButton = async () => {
    const { getLockConfig } = await import('./lock/lock-keys.js');
    const config = await getLockConfig();
    const btn = $('btn-lock');
    if (btn) btn.hidden = !config.enabled;
    const guest = $('btn-guest');
    if (guest) guest.hidden = !config.guest;
  };
  $('btn-lock')?.addEventListener('click', () => lockNow());
  $('btn-guest')?.addEventListener('click', async () => {
    const { confirmAndWipeThisDevice } = await import('./lock/wipe-device.js');
    await confirmAndWipeThisDevice();
  });
  window.addEventListener('yanta-lock-config-changed', syncLockButton);
  syncLockButton();
  setupAutoLock();

  // Destructive YANTA Cloud actions ask for the authenticator code (2FA).
  import('./cloud/cloud-api.js').then(({ setMfaPrompter }) => {
    setMfaPrompter(async ({ invalid }) => {
      const { yantaPrompt } = await import('./dialogs.js');
      return yantaPrompt({
        title: t('mfa.stepUp.title'),
        message: invalid ? t('mfa.stepUp.invalid') : t('mfa.stepUp.hint'),
        label: t('mfa.login.code'),
        placeholder: '123456',
        required: true,
      });
    });
  }).catch(() => {});

  if (BOOT_CLOUD_MFA_HASH) {
    if (location.hash !== BOOT_CLOUD_MFA_HASH) history.replaceState(history.state, '', BOOT_CLOUD_MFA_HASH);
    import('./sync2/yanta-cloud-setup-ui.js').then((m) => m.resumeCloudLoginFromHash()).catch(() => {});
  }

  const openImportMenuFrom = (anchor) => {
    if (!anchor) return;

    const r = anchor.getBoundingClientRect();

    showMenu(r.left, r.bottom + 4, [
      {
        label: t('app.import.files'),
        icon: 'file-up',
        action: () => $('importFile')?.click(),
      },
      {
        label: t('app.import.folder'),
        icon: 'folder-up',
        action: () => $('importFolder')?.click(),
      },
      'hr',
      {
        label: t('app.import.dropHint'),
        icon: 'hand',
        action: () => toast(t('app.import.dropToast')),
      },
    ]);
  };

  const sidebarFoot = $('sidebarFoot') || document.querySelector('.sidebar-foot');
  let sidebarFootActions = [];

  const closeMobileAfterSidebarAction = () => {
    closeMobileSidebarSafe();
  };

  const openSidebarFootMenu = (anchor) => {
    if (!anchor || !sidebarFoot) return;

    const r = anchor.getBoundingClientRect();

    const items = createSidebarFootOverflowMenuItems({
      container: sidebarFoot,
      actions: sidebarFootActions,
      menuOnlyActions: [
        {
          key: 'export',
          label: t('app.menu.export'),
          closeMobile: false,
          onClick: () => openExportMenu(anchor, showMenu),
        },
        {
          key: 'import',
          label: t('app.menu.import'),
          closeMobile: false,
          onClick: () => openImportMenuFrom(anchor),
        },
      ],
      afterAction: closeMobileAfterSidebarAction,
    });

    showMenu(r.left, r.bottom + 4, items);
  };

  sidebarFootActions = createSidebarFootActions({
    openPalette: () => openPalette(),
    openGraph,
    openCalendar: openCalendarRoute,
    openChat: () => openChatRoute(),
    openSources: () => openSourcesRoute('sidebar-foot'),
    openAssistant: openAssistantSmart,
    openMore: openSidebarFootMenu,
  });

  renderSidebarFootActions(
    sidebarFoot,
    sidebarFootActions,
    {
      afterAction: closeMobileAfterSidebarAction,
    }
  );

  /*
    The same destinations as the sidebar foot, but reachable without
    opening the drawer first. On the phone that drawer was the reason the
    app felt like it had no map: everything was one tap away, behind a tap
    nobody knew to make.
  */
  installMobileTabBar({
    openNotes: () => showDashboard({ push: true }),
    openCalendar: () => openCalendarRoute(),
    openAssistant: () => openAssistantSmart(),
    openMore: (anchor) => openSidebarFootMenu(anchor),
  });

  updateChatSidebarBadge(
    Number(document.querySelector('.has-chat-unread')?.dataset?.chatUnreadCount || 0)
  );

  // renderSidebarFootActions(
  //   $('sidebarFoot') || document.querySelector('.sidebar-foot'),
  //   createSidebarFootActions({
  //     openPalette: () => openPalette('commands'),
  //     openGraph,
  //     openCalendar: openCalendarRoute,
  //     openSources: () => openSourcesRoute('sidebar-foot'),
  //     openAssistant: openAssistantSmart,
  //     openMore: openSidebarFootMenu,
  //   }),
  //   {
  //     afterAction: () => {
  //       closeMobileSidebarSafe();
  //     },
  //   }
  // );

  mountSidebarLegalLinks({
    container: document.getElementById('sidebar'),
    showMenu,
  });

  scheduleSidebarFootCalendarIconRefresh();

  window.addEventListener('resize', () => {
    updateDesktopOverlaySidebarOffset();
    updateSidebarFootCalendarIcon();
  });

  window.addEventListener('yanta-sidebar-resized', () => {
    updateSidebarFootCalendarIcon();
  });

  $('importFile')?.addEventListener('change', (e) => { if (e.target.files.length) importFiles([...e.target.files]); e.target.value = ''; });
  $('importFolder')?.addEventListener('change', async (e) => {
    const files = [...e.target.files];
    if (!files.length) { e.target.value = ''; return; }
    const items = files.map((f) => {
      const parts = (f.webkitRelativePath || f.name).split('/');
      parts.pop();
      return { file: f, pathArr: parts };
    });
    await importItems(items);
    e.target.value = '';
  });
  $('btn-export-note')?.addEventListener('click', () => {
    const n = state.notes.get(state.currentNoteId);
    if (n) exportNoteAsMd(n);
  });
  // $('btn-images').addEventListener('click', () => { openImageModal(); });

  document.querySelector('.brand')?.addEventListener('click', (e) => {
    e.preventDefault();

    replaceMobileSidebarOverlayWithCurrentRoute();

    showDashboard({
      folderId: null,
      push: true,
    });

    closeMobileSidebarSafe();
  });

  // Sync
  $('vaultIndicator').addEventListener('click', async (e) => {
    e.stopPropagation();

    const provider = await store.settings.get('sync2.provider', null).catch(() => null);

    if (provider === 'yanta-cloud') {
      const { openYantaCloudSetup } = await import('./sync2/yanta-cloud-setup-ui.js');
      await openYantaCloudSetup();
      return;
    }

    if (provider === 'google-drive') {
      const { openGoogleDriveSyncSetup } = await import('./sync2/sync-setup-ui.js');
      openGoogleDriveSyncSetup();
      return;
    }

    /*
      SaaS UX:
      Normal click promotes YANTA Cloud Sync as the recommended path.
      Advanced legacy sync menu remains available via Shift/Alt-click.
    */
    if (e.shiftKey || e.altKey) {
      syncMenu(e.currentTarget, showMenu);
      return;
    }

    const { openYantaCloudSetup } = await import('./sync2/yanta-cloud-setup-ui.js');
    await openYantaCloudSetup();
  });
  $('syncSetupPick')?.addEventListener('click', async () => { closeSyncSetup(); await syncConnect(); });
  document.querySelectorAll('[data-sync-close]').forEach((b) => b.addEventListener('click', closeSyncSetup));
  document.querySelectorAll('[data-conflict-close]').forEach((b) => b.addEventListener('click', () => { $('conflictModal').hidden = true; }));
  window.addEventListener('focus', () => { syncFull(false).catch(() => {}); });

  // Settings
  $('btn-settings').addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();

    /*
      On mobile this button lives inside the sidebar. Opening Settings
      should replace the sidebar overlay history entry and then close
      the sidebar visually only.
    */
    openSettings();
    closeMobileSidebarSafe();
  });

  // Search
  const renderTreeDebounced = debounce(() => renderTree(), 120);

  // Dashboard mirrors the filter (its renderer reads state.searchQuery);
  // debounced separately — card grids are heavier than tree rows.
  const refreshDashboardForSearch = debounce(() => {
    window.dispatchEvent(new CustomEvent('yanta-dashboard-refresh', {
      detail: { reason: 'search-filter' },
    }));
  }, 250);

  $('search').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderTreeDebounced();
    refreshDashboardForSearch();
  });

  // Keyboard-only search: Enter opens the top match, ArrowDown walks
  // into the result list, Esc clears.
  $('search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();

      const first = $('tree')?.querySelector('.tree-row[data-tree-key^="note:"]');
      const id = first?.dataset?.treeKey?.slice('note:'.length);

      if (id && state.notes.has(id)) {
        openNote(id);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      $('tree')?.querySelector('.tree-row[data-tree-key]')?.focus();
    } else if (e.key === 'Escape' && e.target.value) {
      e.preventDefault();
      e.stopPropagation();

      e.target.value = '';
      state.searchQuery = '';
      renderTree();
      refreshDashboardForSearch();
    }
  });

  window.addEventListener('yanta-expand-sidebar-search', () => {
    expandSidebarForSearch();
  });

  window.addEventListener('yanta-open-mobile-sidebar', () => {
    openMobileSidebarSafe();
  });

  window.addEventListener('yanta-close-mobile-sidebar', () => {
    closeMobileSidebarSafe();
  });

  $('sidebarBackdrop')?.addEventListener('click', () => {
    closeMobileSidebarSafe();
  });

  // View toggles
  $('btn-view-edit')?.addEventListener('click', () => {
    hideDashboard({ push: false });
    setView('edit');
  });

  $('btn-view-split')?.addEventListener('click', () => {
    hideDashboard({ push: false });

    setView('split');
    closeSidePane();

    requestAnimationFrame(() => {
      ensurePreviewPaneSwitcher();
      window.dispatchEvent(new Event('resize'));
    });
  });

  $('btn-view-preview')?.addEventListener('click', () => {
    hideDashboard({ push: false });
    setView('preview');
  });

  setupMobileSidebarController({
    onMobileLayoutChange: () => {
      if (state.view !== 'edit') {
        setView('edit', { persist: false });
      }
    },
  });

  // Back out of the phone layout: the view the desktop had.
  MOBILE_MQ.addEventListener?.('change', async (e) => {
    if (e.matches) return;
    const stored = await store.settings.get('view', initialDesktopView);
    setView(sharePreviewLocked ? 'preview' : stored, { persist: false });
  });
  setupDesktopSidebarCollapse();

  // Share modal
  $('btn-share-copy').addEventListener('click', async () => {
    const v = $('shareLink').value;
    try { await navigator.clipboard.writeText(v); toast(t('graph.linkCopied'), 'success'); } catch { toast(t('graph.copyFailed'), 'error'); }
  });
  $('btn-share-stop').addEventListener('click', async () => { await stopSharing(state.currentNoteId); closeShareModal(); });
  document.querySelectorAll('[data-share-close]').forEach((b) => {
    b.addEventListener('click', closeShareModal);
  });

  // Divider
  setupDivider();
  setupPaneScrollSync();

  ensurePreviewPaneSwitcher();

  window.addEventListener('yanta-side-pane-expand', (e) => {
    expandRightPane(e.detail?.kind || 'preview');
  });

  window.addEventListener('yanta-side-pane-close-request', (e) => {
    closeRightPane(e.detail?.kind || 'preview');
  });

  window.addEventListener('yanta-side-pane-switch', (e) => {
    switchRightPane(e.detail?.kind || 'preview');
  });

  bindMediaTimestampClicks($('preview'), {
    onError: (message) => toast(message, 'error'),
  });

  // Preview interactions
  $('preview').addEventListener('click', (e) => {
    
    const calendarLink = e.target.closest?.('a[href^="#calendar/"]');

    if (calendarLink) {
      e.preventDefault();
      e.stopPropagation();

      const href = calendarLink.getAttribute('href') || '';
      const eventId = decodeURIComponent(href.replace(/^#calendar\//, ''));

      if (eventId) {
        openCalendarEventRoute(eventId);
      }

      return;
    }
    if (e.target.closest('a.wiki-link')) {
      handleWikilinkClick(e);
      return;
    }

    const tag = e.target.closest('.tag-ref');
    if (tag) {
      state.activeTagFilter = tag.dataset.tag;
      renderTree();
      return;
    }

    const task = e.target.closest('.task[data-line]');
    if (!task) return;

    // Normale Links in Tasks sollen weiterhin Links bleiben, nicht toggeln.
    if (e.target.closest('a, button')) return;

    const line = parseInt(task.dataset.line, 10);
    if (Number.isNaN(line)) return;

    const cb = task.querySelector('input[type=checkbox]');
    if (!cb) return;

    const checked = e.target.matches('input[type=checkbox]')
      ? e.target.checked
      : !cb.checked;

    toggleTaskLineInNote(state.currentNoteId, line, checked);
  });

  // Global keyboard
  window.addEventListener('keydown', handleGlobalKey);

  // Drop import
  setupGlobalDropImport();
  setupGlobalPaste();

  // Click anywhere in the editor pane that is BELOW the last line of
  // text (or in the gutter) → focus the end of the document. CM6 only
  // catches clicks inside .cm-content; the empty area below it is
  // .cm-scroller (or paneEdit padding), which we route here.
  $('paneEdit').addEventListener('mousedown', (e) => {
    const v = getView();

    // Alles, was innerhalb von CodeMirror passiert, soll CodeMirror selbst behandeln:
    // Textauswahl, Klicks in Padding, Selection-Layer, Widgets, Scroller usw.
    if (v?.dom?.contains(e.target)) return;

    if (e.target.closest?.('.format-toolbar')) return;
    if (e.target.closest?.('.cm-tooltip')) return;

    // Die eigene Titelzeile liegt jetzt außerhalb von CodeMirror.
    // Klicks dort dürfen NICHT ans Dokumentende fokussieren.
    if (e.target.closest?.('.yanta-pane-title-row')) return;

    e.preventDefault();
    focusEditorEnd();
  });

  // Paste image inside editor → open the image insert modal with the file.
  window.addEventListener('yanta-paste-image', async (e) => {
    openImageModal();
    await pickImageFile(e.detail.file);
  });


  window.addEventListener('yanta-editor-drop-files', async (e) => {
    const { files } = e.detail;

    for (const f of files) {
      const lower = f.name.toLowerCase();

      if (lower.endsWith('.excalidraw') || lower.endsWith('.excalidraw.json')) {
        await importExcalidrawFileIntoCurrent(f);
      } else if (lower.endsWith('.svg') || f.type === 'image/svg+xml') {
        const { importSvgFileAsDrawing } = await import('./draw.js');
        await importSvgFileAsDrawing(f);
      } else if (f.type.startsWith('image/')) {
        await insertImageAsRef(f);
      } else if (isCalendarDropFile(f) || /\.(yanta|md|markdown|txt|json|zip)$/i.test(f.name)) {
        await importFiles([f]);
      }
    }
  });

  window.addEventListener('yanta-calendar-event-drop-on-note', async (e) => {
    const detail = e.detail || {};
    const eventId = detail.eventId || '';
    const noteId = detail.noteId || state.currentNoteId || '';

    if (!eventId || !noteId) {
      toast(t('app.eventLinkHere'), 'error');
      return;
    }

    try {
      const calendar = await import('./calendar.js');

      await calendar.linkCalendarEventToNote(eventId, noteId, {
        ask: true,
      });
    } catch (err) {
      console.error(err);
      toast(t('app.eventLinkFailed'), 'error');
    }
  });

  // Slash → image insert event from editor
  window.addEventListener('yanta-open-image-modal', () => openImageModal());
  // Ctrl/Cmd+click wikilink from editor
  window.addEventListener('yanta-follow-wiki', async (e) => {
    const target = e.detail.target;
    const id = wikilinkIndex.get(target.toLowerCase());

    if (id) {
      openNote(id);
      return;
    }

    // Kein Browser-Confirm mehr.
    // In Editor/Drawing gibt es keinen sinnvollen lokalen Anchor.
    // Daher: bewusst direkte Aktion + Toast.
    await createNoteWithTitle(target);
    toast(t('app.noteCreated', { title: target }), 'success');
  });
  // Cycle view from command palette
  window.addEventListener('yanta-cycle-view', () => {
    // Phones have one view (see setView).
    if (isMobileViewport()) return;

    setView(state.view === 'split' ? 'preview' : state.view === 'preview' ? 'edit' : 'split');
  });

  window.addEventListener('yanta-set-view', (e) => {
    const view = e.detail?.view;

    if (!['edit', 'split', 'preview'].includes(view)) return;

    hideDashboard({ push: false });

    if (view === 'split') {
      closeSidePane();
    }

    setView(view);

    if (view === 'split') {
      requestAnimationFrame(() => {
        ensurePreviewPaneSwitcher();
        window.dispatchEvent(new Event('resize'));
      });
    }
  });

  $('btn-calendar-close')?.addEventListener('click', () => {
    if (history.state?.surface === 'calendar') {
      history.back();
      return;
    }

    closeCalendar({ surface: 'dashboard' });

    showDashboard({
      folderId: state.dashboardFolderId || null,
      push: true,
    });
  });
  const palEl = $('palette');
  palEl.addEventListener('click', (e) => { if (e.target === palEl) closePalette(); });
  $('paletteInput').addEventListener('input', (e) => paletteFilter(e.target.value));
  $('paletteInput').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); paletteMove(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); paletteMove(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); paletteAccept(); }
    else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  });

  window.addEventListener('yanta-open-citation-manager', () => {
    openCitationManager();
  });

  window.addEventListener('hashchange', (e) => {
    let hash = location.hash;

    try {
      hash = new URL(e.newURL).hash;
    } catch {}

    handlePresentScreenHashIfNeeded(hash).catch(() => {});
  });

  window.addEventListener('yanta-note-opened', () => {
    // Fullscreen calendar should close when opening a note.
    // Calendar side pane should stay open.
    closeCalendar({ surface: 'note' });
  });

  window.addEventListener('yanta-open-icon-insert', () => openIconInsertPicker());

  window.addEventListener('yanta-edit-inline-icon', (e) => {
    const d = e.detail || {};
    if (d.tokenFrom == null || d.tokenTo == null) return;

    openIconPicker({
      title: t('app.editIcon'),
      initialIcon: d.icon || 'square',
      initialColor: d.color || '#6ea8fe',
      allowReset: false,
      applyLabel: t('app.iconApply'),
      onApply: ({ icon, color }) => {
        if (!icon) return;

        const safeColor = safeCssColor(color);
        const insert = `:lucide[${icon}]${safeColor ? `{${safeColor}}` : ''}:`;

        replaceEditorRange(d.tokenFrom, d.tokenTo, insert);
        toast(t('settings.quickCreate.iconUpdated'), 'success');
      },
    });
  });

  window.addEventListener('yanta-edit-inline-icon-color', (e) => {
    const d = e.detail || {};
    if (d.colorFrom == null || d.colorTo == null) return;

    openNativeColorPickerForRange({
      from: d.colorFrom,
      to: d.colorTo,
      color: d.color || '#000000',
    });
  });

  // Persist expanded folders
  // Persist folder expansion only when it changed (was an IndexedDB write
  // every 5 s for the whole session).
  let lastExpandedFolders = '';

  setInterval(() => {
    const next = JSON.stringify([...state.expandedFolders].sort());
    if (next === lastExpandedFolders) return;

    lastExpandedFolders = next;
    store.settings.set('expandedFolders', [...state.expandedFolders]);
  }, 5000);

  // Unload
  // Primary flush triggers. beforeunload is too late/unreliable for async writes.
  const flushOnPageLifecycleEnd = () => {
    flushCurrentNoteTitleSave().catch((err) => {
      console.warn('[YANTA] lifecycle title flush failed', err);
    });
  };

  window.addEventListener('pagehide', flushOnPageLifecycleEnd);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushOnPageLifecycleEnd();
    }
  });

  // Best-effort fallback only. Do not rely on async completion here.
  window.addEventListener('beforeunload', () => {
    if (!state.dirty) return;

    saveCurrentNote().catch(() => {});
  });
}

function replaceEditorRange(from, to, insert) {
  const v = getView();
  if (!v) return;

  v.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
  });

  v.focus();
}

let inlineColorInput = null;

function openNativeColorPickerForRange({ from, to, color }) {
  const v = getView();
  if (!v) return;

  if (!inlineColorInput) {
    inlineColorInput = document.createElement('input');
    inlineColorInput.type = 'color';
    inlineColorInput.style.position = 'fixed';
    inlineColorInput.style.left = '-1000px';
    inlineColorInput.style.top = '-1000px';
    inlineColorInput.style.width = '1px';
    inlineColorInput.style.height = '1px';
    inlineColorInput.style.opacity = '0';
    inlineColorInput.tabIndex = -1;
    document.body.append(inlineColorInput);
  }

  inlineColorInput.value = cssColorToHex(color) || '#000000';

  inlineColorInput.onchange = () => {
    const next = inlineColorInput.value;
    replaceEditorRange(from, to, next);
    toast(t('app.colorUpdated'), 'success');
  };

  try {
    inlineColorInput.showPicker?.();
  } catch {
    inlineColorInput.click();
  }

  if (!inlineColorInput.showPicker) {
    inlineColorInput.click();
  }
}

function handleGlobalKey(e) {
  /*
    Nur echte Tastatur-Events dürfen global navigieren. Synthetische
    KeyboardEvents (z. B. Escape-Dispatches an Excalidraw) würden sonst
    surface-abhängige Navigation auslösen — etwa den aktiven Chat-Raum
    schließen.
  */
  if (!e.isTrusted) return;

  /*
    Wer die Taste schon verarbeitet hat, gewinnt. Der Editor bindet
    Ctrl+I (kursiv) oder Ctrl+E (Inline-Code) und ruft preventDefault;
    ohne diese Prüfung würde derselbe Anschlag zusätzlich global den
    Bild-Dialog bzw. den Export auslösen.
  */
  if (e.defaultPrevented) return;

  const meta = e.ctrlKey || e.metaKey;
  if (meta && e.key === 'n') { e.preventDefault(); newNote(currentFolderForNew()); }
  else if (meta && e.shiftKey && e.code === 'Space') {
    // Quick capture works from anywhere — including while typing in the
    // editor. That's the point: one keystroke, thought saved, back to work.
    e.preventDefault();

    import('./journal.js')
      .then((m) => m.openQuickCapture({ source: 'hotkey' }))
      .catch((err) => console.error('[YANTA Journal] quick capture failed', err));
  }
  else if (meta && e.key === 'k') {
    e.preventDefault();
    expandSidebarForSearch();
  }
  else if (meta && e.key === 's') {
    e.preventDefault();

    saveCurrentNote()
      .then(async () => {
        toast(t('appShell.status.saved'), 'success');

        try {
          await flushSync2AutoSync('manual-save', {
            interactive: true,
            catchUp: !sync2Auto.engine,
          });

          toast(t('app.savedSynced'), 'success');
        } catch (err) {
          console.warn('[YANTA Sync2] manual save sync failed', err);
          toast(t('app.savedLocalOnly'), 'error');
        }
      })
      .catch((err) => {
        console.error(err);
        toast(t('app.saveFailed'), 'error');
      });
  }
  else if (meta && e.key === 'i') { e.preventDefault(); openImageModal(); }
  // Ctrl+O and Ctrl+P both land in the unified palette — the old
  // switcher/commands split is now the `>` prefix inside it.
  else if (meta && (e.key === 'o' || e.key === 'p')) { e.preventDefault(); openPalette(); }
  else if (meta && e.key.toLowerCase() === 'j') {
    e.preventDefault();
    openAssistantSmart();
  }
  else if (meta && e.key === 'g') { e.preventDefault(); openGraph(); }
  else if (meta && e.shiftKey && e.key.toLowerCase() === 'c') {
    e.preventDefault();
    openCalendarRoute();
  }
  else if (meta && e.key.toLowerCase() === 'h') {
    e.preventDefault();
    showDashboard({ push: true });
  }
  else if (meta && e.key === 'e') {
    e.preventDefault();
    const n = state.notes.get(state.currentNoteId);
    if (n) exportNoteAsMd(n);
  }
  else if (!meta && e.key.toLowerCase() === 't') {
    const tag = document.activeElement?.tagName?.toLowerCase();

    if (tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable) {
      return;
    }

    e.preventDefault();
    cycleAppearanceMode();
  }
  else if (meta && e.key === '/') {
    e.preventDefault();

    if (!isMobileViewport()) {
      setView(state.view === 'split' ? 'preview' : 'split');
    }
  }
  else if (e.key === 'Escape') {
    /*
      Overlays (Chat-Settings, Graph-History-Overlays, …) behandeln ESC selbst
      über overlay-history.js. Ohne diesen Guard würde ESC zusätzlich die
      darunterliegende Surface (z. B. das ganze Chatfenster) schließen.
    */
    if (e.defaultPrevented || history.state?.yantaOverlay) return;

    closeImageModal();
    closeShareModal();
    closeUnifiedShareModal();
    closeMenu();
    closePalette();

    if (state.surface === 'calendar') {
      if (history.state?.surface === 'calendar') {
        history.back();
      } else {
        closeCalendar({ surface: 'dashboard' });
        showDashboard({
          folderId: state.dashboardFolderId || null,
          push: true,
        });
      }

      return;
    }

    if (state.surface === 'chat') {
      // Gestufte Navigation: erst offene Konversation -> Chatliste,
      // erst dann verlässt ein weiteres ESC die Chat-Surface.
      if (closeActiveChatRoom()) return;

      if (history.state?.surface === 'chat') {
        history.back();
      } else {
        closeChat();
        showDashboard({
          folderId: state.dashboardFolderId || null,
          push: true,
        });
      }

      return;
    }

    if (!$('graphOverlay').hidden) closeGraph();

    $('dropOverlay').hidden = true;
  }
}

/*
  Where an external drop lands, as far as routing cares: a folder (tree
  row or dashboard card), a calendar day, or a place that handles drops
  itself (editors, inputs, drawings, the AI panel) and must be left alone.
*/
function externalDropTarget(target) {
  const el = target?.closest ? target : target?.parentElement;
  if (!el?.closest) return { ownHandler: false, folderId: undefined, date: '' };

  const ownHandler = !!el.closest(
    '.cm-editor, input, textarea, select, [contenteditable=""], [contenteditable="true"], ' +
    '.excalidraw, .yanta-ai-panel, .yanta-ai-assistant, .yanta-chat-composer, [data-own-drop]'
  );

  const treeFolder = el.closest('.tree-folder-node[data-folder-id]');
  const dashFolder = el.closest('.yanta-dash-card[data-kind="folder"][data-folder-id]');
  const folderId = treeFolder?.dataset.folderId || dashFolder?.dataset.folderId || undefined;

  const dayCell = el.closest('.fc [data-date]');
  const date = /^\d{4}-\d{2}-\d{2}/.test(dayCell?.dataset.date || '') ? dayCell.dataset.date.slice(0, 10) : '';

  return { ownHandler, folderId, date, folderEl: treeFolder?.querySelector(':scope > .tree-row') || dashFolder || null };
}

const HTTP_URL = /https?:\/\/[^\s"'<>]+/i;

/**
 * Text and link a drop carries, from every place a browser puts them:
 * text/plain, the URI list, Firefox's text/x-moz-url ("url\ntitle"),
 * "URL", the link in text/html — and, last, the first web address in any
 * other text type (what reaches Chrome from Firefox varies by system).
 */
function textOfDrop(dt) {
  if (!dt) return { text: '', link: '' };
  const get = (type) => {
    try {
      return String(dt.getData(type) || '');
    } catch {
      return '';
    }
  };
  const firstLine = (value) => value.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#')) || '';
  const isUrl = (value) => /^https?:\/\/\S+$/i.test(value);

  const plain = get('text/plain').trim() || get('text').trim();
  let link = [get('text/uri-list'), get('text/x-moz-url'), get('URL')].map(firstLine).find(isUrl) || '';

  const html = get('text/html');
  let htmlText = '';
  if (html) {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      if (!link) link = [...doc.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')).find(isUrl) || '';
      htmlText = String(doc.body?.textContent || '').trim();
    } catch {}
  }
  if (!link && isUrl(plain)) link = plain;
  if (!link && !plain) {
    for (const type of [...(dt.types || [])]) {
      if (type === 'Files') continue;
      const found = get(type).match(HTTP_URL)?.[0];
      if (found) {
        link = found;
        break;
      }
    }
  }
  return { text: plain || htmlText, link };
}

const IMAGE_URL = /\.(?:jpe?g|png|gif|webp|avif|svg|bmp|heic)(?:[?#]|$)/i;

/**
 * The page a dragged picture links to, or ''. Browsers send the dragged
 * markup as text/html (`<a href="…"><img …></a>`); Firefox also names the
 * link in text/x-moz-url. A link to the picture itself (galleries) is not
 * a page, so the picture wins then.
 */
function linkBehindImage(dt) {
  if (!dt) return '';
  const ok = (href, src = '') => /^https?:\/\//i.test(href) && !IMAGE_URL.test(href) && href !== src;
  let src = '';
  try {
    const html = dt.getData('text/html');
    if (html) {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      src = doc.querySelector('img[src]')?.getAttribute('src') || '';
      const href = doc.querySelector('a[href]')?.getAttribute('href') || '';
      if (ok(href, src)) return href;
    }
  } catch {}
  const firstLine = (type) => String(dt.getData(type) || '').split(/\r?\n/).find((l) => l && !l.startsWith('#'))?.trim() || '';
  const moz = firstLine('text/x-moz-url');
  if (ok(moz, src)) return moz;
  // Only with the picture's own address to compare: otherwise the list
  // may just be the picture.
  const listed = src ? firstLine('text/uri-list') : '';
  return ok(listed, src) ? listed : '';
}

function setupGlobalDropImport() {
  const overlay = $('dropOverlay');
  const overlayTitle = overlay?.querySelector('.drop-overlay-title');
  const overlayHint = overlay?.querySelector('.drop-overlay-hint');
  const fileTitle = overlayTitle?.textContent || '';
  const fileHint = overlayHint?.textContent || '';

  let hideTimer = null;
  let highlighted = null;

  /*
    Drags that start inside the page are YANTA's own — moving notes,
    text within the editor — and keep their own handling.
  */
  let internalDrag = false;
  const endInternalDrag = () => { internalDrag = false; };
  document.addEventListener('dragstart', (e) => {
    internalDrag = true;
    /*
      Important: a drag whose source leaves the DOM while it runs (a card
      or tree row re-rendered under it) sends dragend to the detached node
      only — it never reaches document, and the flag used to stay set for
      good: every link dragged in from outside was then taken for an
      internal one and ignored, while files still worked. So the source
      itself reports the end, and the next pointer move ends it anyway
      (no pointer events fire while a drag is running).
    */
    e.target?.addEventListener?.('dragend', endInternalDrag, { once: true });
  }, true);
  document.addEventListener('dragend', endInternalDrag, true);
  window.addEventListener('pointermove', () => { if (internalDrag) internalDrag = false; }, { passive: true });
  window.addEventListener('pointerdown', endInternalDrag, true);

  const types = (e) => [...(e.dataTransfer?.types || [])];
  /*
    Another browser's drag reaches us through the system, and what arrives
    differs: from Firefox into Chrome on Linux a link may come as "Files"
    with no file in it, or with neither text/plain nor text/uri-list. So a
    file drag needs an actual file item, and anything else from outside
    counts as text — the drop handler then reads whatever it carries.
  */
  const fileItems = (e) => [...(e.dataTransfer?.items || [])].filter((it) => it.kind === 'file').length;
  const isFileDrag = (e) => types(e).includes('Files') && (fileItems(e) > 0 || !(e.dataTransfer?.items?.length));
  // A picture dragged from a web page carries its page context too; it may
  // be the link to a recipe rather than the picture (see linkBehindImage).
  const isWebImageDrag = (e) => isFileDrag(e) && types(e).some((t) => t === 'text/uri-list' || t === 'text/x-moz-url' || t === 'text/html');
  const isTextDrag = (e) => {
    if (internalDrag || isFileDrag(e)) return false;
    const list = types(e).filter((type) => type !== 'Files');
    if (list.some((type) => type.startsWith('text/yanta'))) return false;
    // "Files" without a file: accept the drop and see what it holds.
    return list.length > 0 || types(e).includes('Files');
  };

  const highlight = (el) => {
    if (highlighted === el) return;
    highlighted?.classList.remove('yanta-drop-folder');
    highlighted = el;
    highlighted?.classList.add('yanta-drop-folder');
  };

  const hide = () => {
    overlay.hidden = true;
    highlight(null);
  };

  window.addEventListener('dragover', (e) => {
    const file = isFileDrag(e) && !isWebImageDrag(e);
    const text = !file && (isTextDrag(e) || (!internalDrag && isWebImageDrag(e)));
    if (!file && !text) return;

    const target = externalDropTarget(e.target);
    if (text && target.ownHandler) {
      hide();
      return;
    }

    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';

    // Text drops keep the app visible: the folder under the pointer is
    // where the note goes, so it must stay readable.
    overlay.classList.toggle('is-text', text);
    if (overlayTitle) overlayTitle.textContent = text ? t('drop.overlayTitle') : fileTitle;
    if (overlayHint) overlayHint.textContent = text ? `${t('drop.overlayText')} · ${t('drop.overlayFolder')}` : fileHint;
    overlay.hidden = false;
    highlight(text ? target.folderEl : null);

    /*
      Fallback only. A pointer that holds still gets a dragover every
      350 ± 200 ms (HTML spec), so a short timer hid the hint as soon as
      the user stopped moving. Leaving the window ends it (below).
    */
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, 1500);
  });

  /*
    Enter/leave pairs per element: the drag has left the window when the
    count is back at zero. dragenter on the new element fires before
    dragleave on the old one, so moving inside the page never hits zero.
  */
  let depth = 0;
  window.addEventListener('dragenter', () => { depth++; });
  window.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) {
      clearTimeout(hideTimer);
      hide();
    }
  });
  window.addEventListener('dragend', () => {
    depth = 0;
    hide();
  });

  window.addEventListener('drop', async (e) => {
    depth = 0;
    // A linked picture from a web page means the link (a recipe card's
    // photo, a product shot): it routes like the link itself.
    const behind = !internalDrag && isWebImageDrag(e) ? linkBehindImage(e.dataTransfer) : '';
    const file = isFileDrag(e) && !behind;
    const text = !file && (isTextDrag(e) || !!behind);
    internalDrag = false;
    if (!file && !text) return;

    // Someone closer to the drop (the editor, the AI panel) took it.
    if (e.defaultPrevented) {
      hide();
      return;
    }

    const target = externalDropTarget(e.target);

    if (text) {
      if (target.ownHandler) return;
      e.preventDefault();
      clearTimeout(hideTimer);
      hide();

      const carried = behind ? { text: behind, link: behind } : textOfDrop(e.dataTransfer);
      if (!carried.text && !carried.link) {
        // Say so instead of doing nothing; the types tell what arrived.
        console.info('[YANTA Drop] nothing readable in', types(e));
        toast(t('drop.nothingReadable'), 'error');
        return;
      }

      const { routeDroppedText } = await import('./share-target/drop-router.js');
      await routeDroppedText({
        text: carried.text || carried.link,
        uriList: carried.link,
        folderId: target.folderId,
        date: target.date,
      }).catch((err) => {
        console.error('[YANTA Drop] failed', err);
        toast(t('shareTarget.failed'), 'error');
      });
      return;
    }

    e.preventDefault();
    clearTimeout(hideTimer);
    hide();
    const items = e.dataTransfer.items ? [...e.dataTransfer.items] : [];
    const entries = items.map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
    const hasDir = entries.some((en) => en && en.isDirectory);
    if (hasDir) {
      const collected = [];
      for (const en of entries) try { collected.push(...(await walkEntry(en, []))); } catch {}
      if (collected.length) await importItems(collected);
      else toast(t('app.folderEmpty'), 'error');
      return;
    }
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    if (files.length === 1 && files[0].type.startsWith('image/')) {
      openImageModal();
      await pickImageFile(files[0]);
      return;
    }
    const importable = files.filter((f) =>
      /\.(yanta|md|markdown|txt|json|zip|excalidraw|svg)$/i.test(f.name) ||
      isCalendarDropFile(f) ||
      /\.excalidraw\.json$/i.test(f.name) ||
      f.type === 'application/json' || f.type === 'application/zip' ||
      f.type === 'text/markdown' || f.type === 'text/plain' ||
      f.type === 'image/svg+xml'
    );
    if (importable.length) await importFiles(importable);
    else toast(t('app.dropUnsupported'), 'error');
  });
}

/*
  Ctrl+V on the dashboard or the calendar does what dropping the same
  thing would: events, sources, notes (drop-router.js), calendar files
  import. Only where nothing else takes a paste — a focused field, an
  editor or an open dialog keeps it.
*/
function setupGlobalPaste() {
  document.addEventListener('paste', async (e) => {
    if (e.defaultPrevented) return;
    if (!['dashboard', 'calendar'].includes(state.surface)) return;
    if (history.state?.yantaOverlay) return;
    if (document.querySelector('.modal:not([hidden]), .yanta-dialog-modal, .yanta-share-overlay')) return;
    if (externalDropTarget(e.target).ownHandler || externalDropTarget(document.activeElement).ownHandler) return;

    const data = e.clipboardData;
    if (!data) return;

    const files = [...(data.files || [])];
    const calendarFiles = files.filter(isCalendarDropFile);
    if (calendarFiles.length) {
      e.preventDefault();
      await importFiles(calendarFiles);
      return;
    }
    if (files.length) return;

    const text = data.getData('text/plain');
    if (!text.trim()) return;

    e.preventDefault();
    const { routeDroppedText } = await import('./share-target/drop-router.js');
    await routeDroppedText({ text, uriList: data.getData('text/uri-list') }).catch((err) => {
      console.error('[YANTA Paste] failed', err);
      toast(t('shareTarget.failed'), 'error');
    });
  });
}

/*
  Calendar files arrive as text/calendar from most senders and as
  application/octet-stream from plenty of mail clients — the name decides
  too (same rule as the share router).
*/
function isCalendarDropFile(f) {
  const type = String(f?.type || '').toLowerCase();
  return type === 'text/calendar' || type === 'application/ics' || type === 'text/x-vcalendar' ||
    /\.(ics|ical|ifb|vcs)$/i.test(String(f?.name || ''));
}

function setupDivider() {
  const div = $('divider');
  let dragging = false;
  div.addEventListener('mousedown', (e) => { dragging = true; div.classList.add('dragging'); document.body.style.cursor = 'col-resize'; e.preventDefault(); });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const panes = $('panes').getBoundingClientRect();
    const pct = Math.min(85, Math.max(15, ((e.clientX - panes.left) / panes.width) * 100));
    document.documentElement.style.setProperty('--split', pct + '%');
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    div.classList.remove('dragging');
    document.body.style.cursor = '';
  });
}

function setupPaneScrollSync() {
  const pvPane = $('panePreview');
  const preview = $('preview');
  if (!pvPane || !preview) return;

  const sync = {
    raf: 0,

    // Smooth follower
    followRaf: 0,
    followEl: null,
    followTarget: 0,
    followMax: 0,

    // Nur Scroll-Events dieses Elements werden als programmatic ignoriert.
    programmaticEl: null,
    programmaticUntil: 0,
    releaseTimer: 0,

    // User möchte gerade selbst in einem Pane scrollen.
    manualEl: null,
    manualUntil: 0,

    measureTimer: 0,
    measuring: false,
    measureAgain: false,

    editorTops: [],
    previewTops: [],
    maxEditor: 1,
    maxPreview: 1,
  };

  function editorScroller() {
    return getView()?.scrollDOM || null;
  }

  function paneForTarget(target) {
    const scroller = editorScroller();

    if (scroller && (target === scroller || scroller.contains(target))) {
      return scroller;
    }

    if (target === pvPane || pvPane.contains(target)) {
      return pvPane;
    }

    return null;
  }

  function markProgrammatic(el) {
    sync.programmaticEl = el;
    sync.programmaticUntil = performance.now() + 120;

    clearTimeout(sync.releaseTimer);
    sync.releaseTimer = setTimeout(() => {
      if (performance.now() >= sync.programmaticUntil) {
        sync.programmaticEl = null;
      }
    }, 140);
  }

  function stopFollower() {
    if (sync.followRaf) {
      cancelAnimationFrame(sync.followRaf);
      sync.followRaf = 0;
    }

    sync.followEl = null;
    sync.programmaticEl = null;
    sync.programmaticUntil = 0;
  }

  function noteManualIntent(el) {
    if (!el) return;

    sync.manualEl = el;
    sync.manualUntil = performance.now() + 300;

    // Wenn der User genau das Pane anfassen will, das gerade automatisch
    // bewegt wird, muss die Automatik sofort loslassen.
    if (el === sync.followEl) {
      stopFollower();
    }
  }

  document.addEventListener('wheel', (e) => {
    noteManualIntent(paneForTarget(e.target));
  }, { capture: true, passive: true });

  document.addEventListener('touchstart', (e) => {
    noteManualIntent(paneForTarget(e.target));
  }, { capture: true, passive: true });

  document.addEventListener('mousedown', (e) => {
    noteManualIntent(paneForTarget(e.target));
  }, { capture: true, passive: true });

  const setProgrammaticScrollTop = (el, top, max) => {
    if (!el) return;

    const target = Math.max(0, Math.min(max || 0, top || 0));

    sync.followEl = el;
    sync.followTarget = target;
    sync.followMax = max || 0;

    if (!sync.followRaf) {
      sync.followRaf = requestAnimationFrame(animateFollower);
    }
  };

  function animateFollower() {
    sync.followRaf = 0;

    const el = sync.followEl;
    if (!el) return;

    if (state.view !== 'split') {
      stopFollower();
      return;
    }

    // Wenn der User gerade im Ziel-Pane selbst scrollen will: loslassen.
    if (el === sync.manualEl && performance.now() < sync.manualUntil) {
      stopFollower();
      return;
    }

    const target = Math.max(0, Math.min(sync.followMax || 0, sync.followTarget || 0));
    const current = el.scrollTop;
    const diff = target - current;

    if (Math.abs(diff) < 0.6) {
      markProgrammatic(el);
      el.scrollTop = target;
      sync.followEl = null;
      return;
    }

    // Höher = direkter, niedriger = weicher/träger.
    const factor = 0.32;

    markProgrammatic(el);
    el.scrollTop = current + diff * factor;

    sync.followRaf = requestAnimationFrame(animateFollower);
  }

  const scheduleMeasure = () => {
    if (sync.measuring) {
      sync.measureAgain = true;
      return;
    }

    clearTimeout(sync.measureTimer);
    sync.measureTimer = setTimeout(() => {
      requestAnimationFrame(() => measureAndAlign(sync));
    }, 120);
  };

  function mapScroll(sourceTop, sourceTops, targetTops, fallbackRatio, sourceMax, targetMax) {
    if (!sourceTops.length || !targetTops.length) {
      return fallbackRatio * targetMax;
    }

    let lo = 0;
    let hi = sourceTops.length - 1;

    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (sourceTops[mid] <= sourceTop) lo = mid;
      else hi = mid - 1;
    }

    const i = lo;

    const a0 = sourceTops[i] ?? 0;
    const a1 = sourceTops[i + 1] ?? sourceMax;
    const b0 = targetTops[i] ?? 0;
    const b1 = targetTops[i + 1] ?? targetMax;

    const spanA = Math.max(1, a1 - a0);
    const t = Math.max(0, Math.min(1, (sourceTop - a0) / spanA));

    return b0 + t * (b1 - b0);
  }

  function editorToPreview() {
    if (state.view !== 'split') return;

    const v = getView();
    if (!v) return;

    const scroller = v.scrollDOM;
    if (!scroller) return;

    cancelAnimationFrame(sync.raf);
    sync.raf = requestAnimationFrame(() => {
      const ratio = scroller.scrollTop / Math.max(1, sync.maxEditor);

      const target = mapScroll(
        scroller.scrollTop,
        sync.editorTops,
        sync.previewTops,
        ratio,
        sync.maxEditor,
        sync.maxPreview
      );

      setProgrammaticScrollTop(pvPane, target, sync.maxPreview);
    });
  }

  function previewToEditor() {
    if (state.view !== 'split') return;

    const v = getView();
    if (!v) return;

    const scroller = v.scrollDOM;
    if (!scroller) return;

    cancelAnimationFrame(sync.raf);
    sync.raf = requestAnimationFrame(() => {
      const ratio = pvPane.scrollTop / Math.max(1, sync.maxPreview);

      const target = mapScroll(
        pvPane.scrollTop,
        sync.previewTops,
        sync.editorTops,
        ratio,
        sync.maxPreview,
        sync.maxEditor
      );

      setProgrammaticScrollTop(scroller, target, sync.maxEditor);
    });
  }

  document.addEventListener('scroll', (e) => {
    const v = getView();
    if (!v) return;

    const scroller = v.scrollDOM;
    const target = e.target;
    const now = performance.now();

    // Nur Scroll-Events des automatisch bewegten Elements ignorieren.
    // Scroll-Events des aktiven User-Panes müssen weiterhin durchkommen.
    if (
      target === sync.programmaticEl &&
      now < sync.programmaticUntil &&
      !(target === sync.manualEl && now < sync.manualUntil)
    ) {
      return;
    }

    if (target === scroller) {
      editorToPreview();
    } else if (target === pvPane) {
      previewToEditor();
    }
  }, { capture: true, passive: true });

  window.addEventListener('resize', scheduleMeasure);
  window.addEventListener('yanta-preview-rendered', scheduleMeasure);

  window.addEventListener('yanta-editor-geometry-change', () => {
    if (sync.measuring) {
      sync.measureAgain = true;
      return;
    }

    scheduleMeasure();
  });

  preview.addEventListener('load', scheduleMeasure, true);

  scheduleMeasure();
}

function measureAndAlign(sync) {
  const v = getView();
  const pvPane = $('panePreview');
  const preview = $('preview');

  if (!v || !pvPane || !preview) return;

  if (sync.measuring) {
    sync.measureAgain = true;
    return;
  }

  sync.measuring = true;

  requestAnimationFrame(() => {
    rebuildScrollMaps(sync);

    sync.measuring = false;

    if (sync.measureAgain) {
      sync.measureAgain = false;
      clearTimeout(sync.measureTimer);
      sync.measureTimer = setTimeout(() => {
        requestAnimationFrame(() => measureAndAlign(sync));
      }, 160);
    }
  });
}

function rebuildScrollMaps(sync) {
  const v = getView();
  const pvPane = $('panePreview');
  const preview = $('preview');

  if (!v || !pvPane || !preview) return;

  const scroller = v.scrollDOM;
  const doc = v.state.doc;
  const lineCount = doc.lines;

  const editorTops = new Array(lineCount).fill(0);
  const previewTops = new Array(lineCount).fill(0);

  for (let i = 1; i <= lineCount; i++) {
    const line = doc.line(i);
    const block = v.lineBlockAt(line.from);
    editorTops[i - 1] = Math.round(block.top || 0);
  }

  const paneRect = pvPane.getBoundingClientRect();

  for (const el of preview.querySelectorAll('.pv-line[data-line]')) {
    const i = parseInt(el.dataset.line, 10);
    if (Number.isNaN(i) || i < 0 || i >= lineCount) continue;

    const r = el.getBoundingClientRect();
    previewTops[i] = Math.round(r.top - paneRect.top + pvPane.scrollTop);
  }

  sync.editorTops = editorTops;
  sync.previewTops = previewTops;
  sync.maxEditor = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
  sync.maxPreview = Math.max(1, pvPane.scrollHeight - pvPane.clientHeight);
}

const normalizedPath = location.pathname.replace(/\/+$/, '') || '/';

const inviteId = new URLSearchParams(location.search).get('invite');
const isGuestInvite = /^[a-zA-Z0-9_-]{43}$/.test(inviteId || '');
const isStandalonePage = isGuestInvite ||
  SITE_PAGE_PATHS.has(normalizedPath) ||
  location.pathname.startsWith('/share/') ||
  location.pathname.startsWith('/present');

// Standalone pages (site, share viewer, presenter, slides remote) manage
// their own mount UX — the app boot loader must not sit on top of them.
if (isStandalonePage) {
  bootDone();
}

if (isGuestInvite) {
  Promise.all([initI18n(), import('./calendar-guest.js')])
    .then(([, m]) => m.mountGuest(inviteId));
} else if (SITE_PAGE_PATHS.has(normalizedPath)) {
  /*
    Standalone site pages never reach the app boot, so they have to load the
    catalogue themselves — otherwise t() renders raw keys. Both happen in
    parallel; the locale chunk is small and the page waits for neither twice.
  */
  Promise.all([initI18n(), import('./site/site-pages.js')])
    .then(([, m]) => m.mountSitePage())
    .catch((e) => {
      console.error(e);
      document.body.innerHTML = '<main style="padding:24px;font-family:system-ui">Could not load page.</main>';
    });
} else if (location.pathname.startsWith('/share/')) {
  import('./public-share/public-share-viewer.js')
    .then(async (m) => {
      await m.mountPublicShareViewer();

      ensureLegalFooter({
        parent: document.body,
        id: 'yanta-public-share-legal-footer',
        variant: 'public',
      });
    })
    .catch((e) => {
      console.error(e);
      document.body.innerHTML = '<main style="padding:24px;font-family:system-ui">Could not load share viewer.</main>';

      ensureLegalFooter({
        parent: document.body,
        id: 'yanta-public-share-error-legal-footer',
        variant: 'public',
      });
    });
} else if (location.pathname === '/present' || location.pathname.startsWith('/present/')) {
  // Screens and remotes: no vault, no account — the standalone join page.
  initI18n()
    .catch(() => {})
    .then(() => import('./present/present-join.js'))
    .then((m) => m.mountPresentJoinPage())
    .catch((e) => {
      console.error(e);
      document.body.innerHTML = '<main style="padding:24px;font-family:system-ui">Could not open YANTA Present.</main>';

      ensureLegalFooter({
        parent: document.body,
        id: 'yanta-present-error-legal-footer',
        variant: 'public',
      });
    });
  } else {
  init().catch((e) => {
    console.error(e);

    try {
      window.__yantaBoot?.fail('Could not start YANTA: ' + (e?.message || 'unknown error'));
    } catch {}

    toast('Failed to start: ' + e.message, 'error');
  });
}
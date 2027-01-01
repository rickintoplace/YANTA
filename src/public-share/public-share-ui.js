import { renderBrandedQrSvg } from '../qr.js';

import { BRAND_LOGO_SVG } from '../brand-logo.js';

import {
  state,
  store,
  escapeHtml,
  lucide,
  toast,
} from '../core.js';

import {
  stopSharing as stopLegacyLiveSharing,
} from '../sharing.js';

import {
  createSpaceForNote,
  createSpaceForFolder,
  createSpaceForCalendarCategory,
  stopSpaceShare,
  spaceSessionForNote,
  spaceSessionForFolder,
  spaceSessionForCalendarCategory,
  spaceLinksFor,
  leaveSpace,
  apiGetSpace,
  sharingConflictForNote,
  sharingConflictForFolder,
  sharingConflictForCalendarCategory,
} from '../spaces/space-session.js';

import {
  calendarBridgeForSpace,
  spaceEventProviderForSpace,
} from '../spaces/calendar-registry.js';

import { formatDateTime } from '../i18n/format.js';
import { t } from '../i18n/index.js';

import { mountSharePeople } from './share-people.js';
import { calendarLabel } from '../calendar-mail.js';
import { canOpenInOwnApp, openInOwnApp } from '../spaces/space-handoff.js';
import { serverName } from '../spaces/space-server.js';

import {
  createOrGetPublicShare,
  publishPublicShareNow,
  publicShareStateForNote,
  stopPublicShare,
  stopPublicShareById,
  stopAllPublicShares,
  isPublicShareActive,
  refreshOwnPublicShareStatusFromCloud,
  listLocalPublicSharedNotes,
  schedulePublicSharePublish,
  PUBLIC_SHARE_BRANDING_SETTING,
} from './public-share-publisher.js';

import {
  currentBillingSummary,
  openYantaPlusUpgrade,
} from '../billing/billing-ui.js';

import {
  listOwnPublicShares,
} from './public-share-api.js';

import {
  makePublicShareUrl,
} from './public-share-crypto.js';

import {
  openYantaCloudSetup,
} from '../sync2/yanta-cloud-setup-ui.js';

import {
  yantaConfirm,
} from '../dialogs.js';

import {
  pushOverlayState,
  closeTopOverlay,
  registerOverlayRoute,
  overlayIdFromState,
} from '../overlay-history.js';

let modal = null;
let shareOverlayRegistered = false;

// What the dialog is currently sharing: a single note, a folder
// subtree as a live workspace, or a calendar category as a live
// calendar. The Live and People tabs work for all three; public
// read-only snapshot links exist for notes only.
let shareTarget = { kind: 'note', id: '' };

function targetIsFolder() {
  return shareTarget.kind === 'folder';
}

function targetIsCalendar() {
  return shareTarget.kind === 'calendar';
}

function targetThing() {
  return targetIsCalendar() ? 'calendar' : targetIsFolder() ? 'folder' : 'note';
}

function targetTitle() {
  if (targetIsCalendar()) {
    const cat = state.calendarCategories.get(shareTarget.id);
    return (cat && calendarLabel(cat)) || t('publicShare.untitledCalendar');
  }

  return targetIsFolder()
    ? state.folders.get(shareTarget.id)?.name || t('publicShare.untitledFolder')
    : state.notes.get(shareTarget.id)?.title || t('note.untitled');
}

function targetSession() {
  if (targetIsCalendar()) return spaceSessionForCalendarCategory(shareTarget.id);

  return targetIsFolder()
    ? spaceSessionForFolder(shareTarget.id)
    : spaceSessionForNote(shareTarget.id);
}

async function createTargetSpace() {
  if (targetIsCalendar()) return createSpaceForCalendarCategory(shareTarget.id);

  return targetIsFolder()
    ? createSpaceForFolder(shareTarget.id)
    : createSpaceForNote(shareTarget.id);
}

function unifiedShareModalIsOpen() {
  return !!modal && modal.hidden === false;
}

function publicSharesManagerIsOpen() {
  return !!managerModal && managerModal.hidden === false;
}

function registerShareOverlayRoutes() {
  if (shareOverlayRegistered) return;

  shareOverlayRegistered = true;

  registerOverlayRoute('share-note', {
    open: ({ data, state: historyState } = {}) => {
      const folderId = data?.folderId || historyState?.folderId || '';
      const calendarCategoryId =
        data?.calendarCategoryId || historyState?.calendarCategoryId || '';

      if (folderId) {
        return openUnifiedShareModal({
          fromHistory: true,
          folderId,
        });
      }

      if (calendarCategoryId) {
        return openUnifiedShareModal({
          fromHistory: true,
          calendarCategoryId,
        });
      }

      const noteId =
        data?.noteId ||
        historyState?.noteId ||
        state.currentNoteId ||
        '';

      if (noteId && state.notes.has(noteId)) {
        state.currentNoteId = noteId;
      }

      return openUnifiedShareModal({
        fromHistory: true,
      });
    },

    close: () => {
      closeUnifiedShareModal({
        fromHistory: true,
      });
    },

    isOpen: unifiedShareModalIsOpen,
  });

  registerOverlayRoute('public-shares-manager', {
    open: () => {
      return openPublicSharesManager({
        fromHistory: true,
      });
    },

    close: () => {
      closePublicSharesManager({
        fromHistory: true,
      });
    },

    isOpen: publicSharesManagerIsOpen,
  });
}

function ensureCss() {
  if (document.getElementById('yanta-public-share-css')) return;

  const style = document.createElement('style');
  style.id = 'yanta-public-share-css';
  style.textContent = `
.yanta-public-share-card {
  width: min(620px, 94vw);
}

.yanta-share-e2ee-note {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}

.yanta-calendar-share-stats {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg-elev-2);
  color: var(--text-dim);
  font-size: 12.5px;
}

.yanta-calendar-share-stats-warn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--warn, #f59e0b);
  font-weight: 600;
}

.yanta-calendar-share-extras {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.yanta-calendar-share-note-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
}

.yanta-calendar-share-note-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  cursor: pointer;
  font-size: 13px;
}

.yanta-calendar-share-note-row:hover {
  background: var(--bg-elev-2);
}

.yanta-calendar-share-note-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.yanta-calendar-share-note-row small {
  color: var(--text-faint);
  flex: 0 0 auto;
}

.yanta-share-link-more > summary {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 42px;
  cursor: pointer;
  font-size: 13px;
  font-weight: 650;
  list-style: none;
}

.yanta-share-link-more > summary::-webkit-details-marker {
  display: none;
}

.yanta-share-link-more > summary svg:last-child {
  margin-left: auto;
  transition: transform .15s;
}

.yanta-share-link-more[open] > summary svg:last-child {
  transform: rotate(180deg);
}

.yanta-share-link-more > div {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-bottom: 8px;
}

.yanta-share-tabs {
  display: flex;
  gap: 6px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg-elev-2);
  margin-bottom: 14px;
}

.yanta-share-tabs button {
  flex: 1;
  min-height: 34px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  font-weight: 750;
}

.yanta-share-tabs button.active {
  background: var(--bg-elev-3);
  color: var(--accent);
}

.yanta-public-share-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.yanta-public-share-info {
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--bg-elev-2);
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1.5;
}

.yanta-public-share-status {
  padding: 9px 10px;
  border-radius: 10px;
  background: var(--bg);
  border: 1px solid var(--border);
  color: var(--text-dim);
  font-size: 12px;
}

.yanta-public-share-status.good {
  color: var(--green);
  border-color: color-mix(in srgb, var(--green) 38%, var(--border));
}

.yanta-public-share-status.warn {
  color: var(--yellow);
  border-color: color-mix(in srgb, var(--yellow) 38%, var(--border));
}

.yanta-public-share-status.error {
  color: var(--red);
  border-color: color-mix(in srgb, var(--red) 45%, var(--border));
}

.yanta-public-share-link-row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
}

.yanta-public-share-link-row input {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 12px;
}

  .yanta-public-share-qr {
    display: flex;
    justify-content: center;
    align-items: center;
    padding: 18px;
    border-radius: 18px;
    background: white;
    box-shadow: 0 8px 24px rgba(0,0,0,0.08);
    overflow: hidden;
    width: fit-content;
    margin: auto;
  }

  .yanta-public-share-qr svg {
    display: block;
    max-width: 100%;
    height: auto;
  }


.yanta-public-share-danger {
  border-top: 1px solid var(--border);
  padding-top: 12px;
}

.yanta-public-share-link-row .btn.success {
  color: white;
  background: var(--green);
  border-color: var(--green);
}

.yanta-public-share-link-row .btn.success svg {
  animation: yanta-public-share-copy-pop 360ms cubic-bezier(.2,.8,.2,1);
}

@keyframes yanta-public-share-copy-pop {
  0% {
    transform: scale(0.62) rotate(-18deg);
    opacity: 0;
  }
  55% {
    transform: scale(1.18) rotate(4deg);
    opacity: 1;
  }
  100% {
    transform: scale(1) rotate(0);
    opacity: 1;
  }
}

.yanta-public-shares-manager-card {
  width: min(760px, 94vw);
}

.yanta-public-shares-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.yanta-public-share-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;

  padding: 11px 12px;
  border: 1px solid var(--border);
  border-radius: 12px;

  background: var(--bg-elev-2);
}

.yanta-public-share-row-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.yanta-public-share-row-main strong {
  color: var(--text);
  font-size: 13px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.yanta-public-share-row-main small {
  color: var(--text-faint);
  font-size: 11px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.yanta-public-share-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.yanta-public-shares-empty {
  padding: 18px;
  border: 1px dashed var(--border);
  border-radius: 12px;
  color: var(--text-faint);
  text-align: center;
  font-size: 13px;
}

.compress-actions.sharing-options {
    flex-direction: row;
    flex-wrap: wrap;
}

.compress-actions.sharing-options button.btn.primary {
    flex: auto;
}

.yanta-share-link-section {
  display: grid;
  gap: 0.45rem;
}

.yanta-share-link-info {
  display: grid;
  gap: 0.2rem;
}

.yanta-share-link-title,
.yanta-share-qr-title {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}

.yanta-share-link-title svg,
.yanta-share-qr-title svg {
  color: var(--accent);
}

.yanta-copy-compact {
  width: auto;
  min-width: 2.25rem;
  padding-inline: 0.65rem;
  flex: 0 0 auto;
}

.yanta-qr-toggle {
  flex: 0 0 auto;
}

.yanta-qr-toggle.is-active {
  border-color: var(--accent);
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.yanta-share-qr-panel {
  display: grid;
  justify-items: center;
  gap: 0.75rem;
  padding-block: 0.5rem;
}

.yanta-share-qr-heading {
  display: grid;
  justify-items: center;
  gap: 0.2rem;
  text-align: center;
}

.yanta-share-qr-heading small {
  color: var(--text-faint);
}

.yanta-public-share-branding {
  display: flex;
  align-items: center;
  gap: 9px;

  padding: 9px 11px;

  border: 1px solid var(--border);
  border-radius: 10px;

  background: var(--bg-elev);

  color: var(--text-dim);
  font-size: 12.5px;
  line-height: 1.4;
}

.yanta-public-share-branding input[type="checkbox"] {
  flex: 0 0 auto;
  accent-color: var(--accent);
}

.yanta-public-share-branding .grow {
  flex: 1;
}

.yanta-public-share-branding-plus {
  flex: 0 0 auto;

  display: inline-flex;
  align-items: center;
  gap: 4px;

  min-height: 22px;
  padding: 1px 8px;

  border: 1px solid color-mix(in srgb, var(--accent) 42%, var(--border));
  border-radius: 999px;

  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 9%, transparent);

  font-size: 11px;
  font-weight: 750;

  cursor: pointer;
}

@media (max-width: 680px) {
  .yanta-public-share-row {
    grid-template-columns: 1fr;
    align-items: stretch;
  }

  .yanta-public-share-row-actions .btn {
    width: 100%;
    justify-content: center;
  }
}
  `;
  document.head.append(style);
}

function ensureModal() {
  registerShareOverlayRoutes();

  if (modal) return modal;

  ensureCss();

  modal = document.createElement('div');
  modal.className = 'modal yanta-public-share-modal';
  modal.hidden = true;

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeUnifiedShareModal();
    if (e.target.closest?.('[data-public-share-close]')) closeUnifiedShareModal();
  });

  document.body.append(modal);

  return modal;
}

export function closeUnifiedShareModal({
  fromHistory = false,
} = {}) {
  if (!modal) return;

  /*
    Only consume history if the current overlay is actually share-note.
    This prevents closing a parent overlay accidentally.
  */
  if (
    !fromHistory &&
    modal.hidden === false &&
    overlayIdFromState() === 'share-note'
  ) {
    closeTopOverlay(() => {
      closeUnifiedShareModal({
        fromHistory: true,
      });
    });

    return;
  }

  modal.hidden = true;
}

function statusText(status) {
  const map = {
    active: t('publicShare.status.active'),
    pending: t('publicShare.status.pending'),
    publishing: t('publicShare.status.publishing'),
    'up-to-date': t('publicShare.status.upToDate'),
    failed: t('publicShare.status.failed'),
    revoked: t('publicShare.status.revoked'),
  };

  return map[status] || t('publicShare.status.none');
}

function statusClass(status) {
  if (status === 'up-to-date') return 'good';
  if (status === 'failed') return 'error';
  if (status === 'pending' || status === 'publishing') return 'warn';
  return '';
}

async function renderPublicTab(noteId) {
  const body0 = modal.querySelector('[data-share-body]');

  // Notes mounted from someone else's space are not in this user's own
  // cloud vault — publishing would leak a degraded copy without assets.
  if (state.notes.get(noteId)?.spaceId) {
    if (body0) {
      body0.innerHTML = `
        <div class="yanta-public-share-box">
          <div class="yanta-public-share-info">
            <strong>${escapeHtml(t('sharing.sharedWithYou'))}</strong><br>
            ${escapeHtml(t('publicShare.public.recipientText'))}
          </div>
        </div>
      `;
    }

    return;
  }

  const share = publicShareStateForNote(noteId);
  const hasShare = isPublicShareActive(share);
  const hasPrivateKey = !!share?.shareKey;

  /*
    "Made with YANTA" badge preference. Hiding is a Plus perk; free plans see
    the toggle locked to "shown". Offline/signed-out defaults to free, which
    only locks the toggle — publishing itself enforces the plan again.
  */
  let brandingIsPlus = false;

  try {
    brandingIsPlus = (await currentBillingSummary()).plan === 'premium';
  } catch {}

  const brandingShown =
    !brandingIsPlus ||
    (await store.settings.get(PUBLIC_SHARE_BRANDING_SETTING, true)) !== false;

  const url = hasShare && hasPrivateKey
    ? share.url || makePublicShareUrl(share.shareId, share.shareKey)
    : '';

  const body = modal.querySelector('[data-share-body]');
  if (!body) return;

  body.innerHTML = `
    <div class="yanta-public-share-box">
      <div class="yanta-public-share-info">
        <strong>${escapeHtml(t('publicShare.tab.public'))}</strong><br>
        ${t('publicShare.public.info', { code: '<code>#k=</code>' })}
      </div>

      ${
        hasShare
          ? `
            <div class="yanta-public-share-status ${statusClass(share.status)}">
              ${escapeHtml(
                hasPrivateKey
                  ? statusText(share.status)
                  : t('publicShare.status.noKey')
              )}
              ${
                share.lastError
                  ? `<br>${escapeHtml(share.lastError)}`
                  : ''
              }
            </div>

            ${
              hasPrivateKey
                ? `
                  <div class="yanta-public-share-link-row">
                    <input class="text-input" data-public-share-link readonly value="${escapeHtml(url)}">
                    <button class="btn primary" data-copy-public-share>${lucide('copy', 14)} ${escapeHtml(t('common.copy'))}</button>
                  </div>

                  <div class="yanta-public-share-qr" data-public-share-qr></div>

                  ${
                    Array.isArray(share.missingAssets) && share.missingAssets.length
                      ? `
                        <div class="yanta-public-share-status warn">
                          ${escapeHtml(t('publicShare.public.missingAssets', { count: share.missingAssets.length }))}
                        </div>
                      `
                      : ''
                  }

                  <div class="compress-actions">
                    <button class="btn" data-publish-public-share>
                      ${lucide('refresh-cw', 14)}
                      ${escapeHtml(share.status === 'failed' ? t('publicShare.public.retry') : t('publicShare.public.publishPending'))}
                    </button>
                    <span class="grow"></span>
                    <button class="btn" data-open-public-shares-manager>
                      ${lucide('list', 14)}
                      ${escapeHtml(t('publicShare.public.manage'))}
                    </button>
                    <button class="btn danger" data-stop-public-share>
                      ${lucide('globe-off', 14)}
                      ${escapeHtml(t('publicShare.public.stop'))}
                    </button>
                  </div>
                `
                : `
                  <div class="yanta-public-share-info">
                    ${escapeHtml(t('publicShare.public.otherDevice'))}
                  </div>

                  <div class="compress-actions">
                    <button class="btn" data-open-public-shares-manager>
                      ${lucide('list', 14)}
                      ${escapeHtml(t('publicShare.public.manage'))}
                    </button>
                    <span class="grow"></span>
                    <button class="btn danger" data-stop-public-share>
                      ${lucide('globe-off', 14)}
                      ${escapeHtml(t('publicShare.public.stop'))}
                    </button>
                  </div>
                `
            }

            <div class="yanta-public-share-danger">
              <small style="color:var(--text-faint)">
                ${escapeHtml(t('publicShare.public.stopHint'))}
              </small>
            </div>
          `
          : `
            <label>
              ${escapeHtml(t('publicShare.public.expires'))}
              <select class="text-input" data-public-share-expiry>
                <option value="2592000000">${escapeHtml(t('publicShare.public.expiry30d'))}</option>
                <option value="86400000">${escapeHtml(t('publicShare.public.expiry1d'))}</option>
                <option value="0">${escapeHtml(t('publicShare.public.expiryNever'))}</option>
              </select>
            </label>

            <div class="compress-actions sharing-options">
              <button class="btn primary" data-create-public-share>
                ${lucide('link', 14)}
                ${escapeHtml(t('publicShare.public.create'))}
              </button>
              <button class="btn" data-open-public-shares-manager>
                ${lucide('list', 14)}
                ${escapeHtml(t('publicShare.public.manage'))}
              </button>
              <button class="btn" data-open-cloud-setup>
                ${lucide('cloud', 14)}
                ${escapeHtml(t('publicShare.public.setupCloud'))}
              </button>
            </div>
          `
      }

      <label class="yanta-public-share-branding">
        <input
          type="checkbox"
          data-public-share-branding
          ${brandingShown ? 'checked' : ''}
          ${brandingIsPlus ? '' : 'disabled'}
        >
        <span>${escapeHtml(t('publicShare.public.branding'))}</span>
        <span class="grow"></span>
        ${
          brandingIsPlus
            ? ''
            : `
              <button
                type="button"
                class="yanta-public-share-branding-plus"
                data-branding-upgrade
                title="${escapeHtml(t('publicShare.public.brandingPlus'))}"
              >
                ${lucide('sparkles', 11)} Plus
              </button>
            `
        }
      </label>
    </div>
  `;

  if (hasShare && hasPrivateKey) {
    body.querySelector('[data-public-share-qr]')?.append(renderBrandedQrSvg(url, {
      size: 220,
      logo: BRAND_LOGO_SVG,
    }));
  }

  body.querySelector('[data-copy-public-share]')?.addEventListener('click', async (e) => {
    if (!url) {
      toast(t('publicShare.public.noKey'), 'error');
      return;
    }

    const btn = e.currentTarget;
    const originalHtml = btn.dataset.originalHtml || btn.innerHTML;
    btn.dataset.originalHtml = originalHtml;

    const width = Math.ceil(btn.getBoundingClientRect().width || 0);
    const previousMinWidth = btn.style.minWidth;

    if (width) btn.style.minWidth = `${width}px`;

    try {
      await navigator.clipboard.writeText(url);

      btn.disabled = true;
      btn.classList.add('success');
      btn.innerHTML = `${lucide('check', 14)} ${escapeHtml(t('publicShare.copied'))}`;

      window.setTimeout(() => {
        btn.disabled = false;
        btn.classList.remove('success');
        btn.innerHTML = originalHtml;
        btn.style.minWidth = previousMinWidth;
      }, 1300);
    } catch {
      toast(t('publicShare.copyFailed'), 'error');
      btn.style.minWidth = previousMinWidth;
    }
  });

  body.querySelector('[data-create-public-share]')?.addEventListener('click', async () => {
    try {
      const ttl = Number(body.querySelector('[data-public-share-expiry]')?.value || 0);
      const expiresAt = ttl > 0 ? Date.now() + ttl : null;

      body.querySelector('[data-create-public-share]').disabled = true;

      await createOrGetPublicShare(noteId, {
        expiresAt,
      });

      await publishPublicShareNow(noteId, {
        force: true,
        expiresAt,
      });

      await renderPublicTab(noteId);
      toast(t('publicShare.public.created'), 'success');
    } catch (err) {
      console.error(err);
      toast(err?.message || t('publicShare.public.createFailed'), 'error');
      await renderPublicTab(noteId);
    }
  });

  body.querySelector('[data-publish-public-share]')?.addEventListener('click', async () => {
    try {
      await publishPublicShareNow(noteId, {
        force: true,
      });

      await renderPublicTab(noteId);
      toast(t('publicShare.public.published'), 'success');
    } catch (err) {
      console.error(err);
      toast(err?.message || t('publicShare.public.publishFailed'), 'error');
      await renderPublicTab(noteId);
    }
  });

  body.querySelector('[data-stop-public-share]')?.addEventListener('click', async () => {
    const ok = await yantaConfirm({
      title: t('publicShare.public.stopTitle'),
      message: t('publicShare.public.stopMessage'),
      confirmLabel: t('publicShare.public.stop'),
      cancelLabel: t('common.cancel'),
      danger: true,
      icon: 'globe-off',
    });

    if (!ok) return;

    try {
      await stopPublicShare(noteId);
      await renderPublicTab(noteId);
    } catch (err) {
      console.error(err);
      toast(err?.message || t('publicShare.public.stopFailed'), 'error');
    }
  });

  body.querySelector('[data-public-share-branding]')?.addEventListener('change', async (e) => {
    const show = !!e.currentTarget.checked;

    try {
      await store.settings.set(PUBLIC_SHARE_BRANDING_SETTING, show);
    } catch (err) {
      console.error(err);
      toast(t('publicShare.public.badgeSaveFailed'), 'error');
      return;
    }

    /*
      The badge travels inside each published payload, so already-published
      pages only pick up the change through a republish.
    */
    let republished = 0;

    for (const row of listLocalPublicSharedNotes()) {
      if (!row.share?.shareKey) continue;

      schedulePublicSharePublish(row.noteId, {
        delay: 600,
      });

      republished++;
    }

    toast(
      republished
        ? t(show ? 'publicShare.public.badgeShownUpdating' : 'publicShare.public.badgeHiddenUpdating', { count: republished })
        : t(show ? 'publicShare.public.badgeShown' : 'publicShare.public.badgeHidden'),
      'success'
    );
  });

  body.querySelector('[data-branding-upgrade]')?.addEventListener('click', async (e) => {
    e.preventDefault();

    try {
      await openYantaPlusUpgrade();
    } catch (err) {
      console.error(err);
      toast(err?.message || t('publicShare.public.upgradeFailed'), 'error');
    }
  });

  body.querySelector('[data-open-cloud-setup]')?.addEventListener('click', async () => {
    await openYantaCloudSetup();
  });

  body.querySelector('[data-open-public-shares-manager]')?.addEventListener('click', async () => {
    await openPublicSharesManager();
  });
}

function wireCopyButton(btn, value) {
  btn?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(typeof value === 'function' ? value() : value);

      const originalHtml = btn.dataset.originalHtml || btn.innerHTML;
      btn.dataset.originalHtml = originalHtml;
      btn.classList.add('success');
      btn.innerHTML = `${lucide('check', 14)} ${escapeHtml(t('publicShare.copied'))}`;

      window.setTimeout(() => {
        btn.classList.remove('success');
        btn.innerHTML = originalHtml;
      }, 1300);
    } catch {
      toast(t('publicShare.copyFailed'), 'error');
    }
  });
}

// Whether the link section was opened; kept across re-renders.
let openLinks = false;
let sharePeople = null;

async function renderLiveTab() {
  const body = modal.querySelector('[data-share-body]');
  if (!body) return;

  const isFolder = targetIsFolder();
  const isCalendar = targetIsCalendar();
  const thing = targetThing();
  const session = targetSession();
  const legacy = shareTarget.kind === 'note' ? state.liveShares.get(shareTarget.id) : null;

  // Recipient view: mounted from someone else's space.
  if (session && session.role !== 'owner') {
    const roleLabel = session.role === 'write'
      ? t(`publicShare.live.recipient.write.${thing}`)
      : t(`publicShare.live.recipient.read.${thing}`);

    body.innerHTML = `
      <div class="yanta-public-share-box">
        <div class="yanta-public-share-info">
          <strong>${escapeHtml(t('sharing.sharedWithYou'))}</strong><br>
          ${escapeHtml(roleLabel)} ${escapeHtml(t('publicShare.live.recipientSync'))}
          ${session.record.server ? `<br>${lucide('globe', 14)} ${escapeHtml(t('invite.server.on', { host: serverName(session.record.server) }))}` : ''}
        </div>

        <div class="compress-actions">
          ${canOpenInOwnApp(session) ? `<button class="btn" data-own-app>${lucide('external-link', 14)} ${escapeHtml(t('invite.server.own'))}</button>` : ''}
          <span class="grow"></span>
          <button class="btn danger" data-leave-space>${lucide('log-out', 14)} ${escapeHtml(t('publicShare.live.leave'))}</button>
        </div>
      </div>
    `;

    body.querySelector('[data-own-app]')?.addEventListener('click', () => openInOwnApp(session));

    body.querySelector('[data-leave-space]')?.addEventListener('click', async () => {
      const ok = await yantaConfirm({
        title: t('publicShare.live.leaveTitle'),
        message: t(`publicShare.live.leaveMessage.${thing}`),
        confirmLabel: t('publicShare.live.leave'),
        cancelLabel: t('common.cancel'),
        danger: true,
        icon: 'log-out',
      });

      if (!ok) return;

      await leaveSpace(session.spaceId);
      closeUnifiedShareModal();
      toast(t('publicShare.live.left'));
    });

    return;
  }

  // No session for this exact item — but it may already be covered by
  // another share (inside a shared workspace, or shared with this user).
  // Show why instead of offering a "Start live share" that would fail.
  const conflict = !session
    ? (isCalendar
        ? sharingConflictForCalendarCategory(shareTarget.id)
        : isFolder
          ? sharingConflictForFolder(shareTarget.id)
          : sharingConflictForNote(shareTarget.id))
    : '';

  if (conflict) {
    body.innerHTML = `
      <div class="yanta-public-share-box">
        <div class="yanta-public-share-info">
          <strong>${escapeHtml(t('publicShare.live.covered'))}</strong><br>
          ${escapeHtml(conflict)}
        </div>
      </div>
    `;

    return;
  }

  /*
    Owner. One view whether or not it is shared yet: naming the first
    person (or asking for a link) is what starts the share.
  */
  const links = session ? spaceLinksFor(session) : null;
  const start = async () => {
    await createTargetSpace();
    const started = targetSession();
    if (!started) throw new Error(t('publicShare.live.startFailed'));
    return started;
  };

  body.innerHTML = `
    <div class="yanta-public-share-box">
      <p class="ys-dim">${escapeHtml(t(`publicShare.live.intro.${thing}`))}</p>

      <div data-share-people></div>

      <details class="yanta-share-link-more" ${openLinks && session ? 'open' : ''}>
        <summary>${lucide('link', 15)} ${escapeHtml(t('publicShare.live.byLink'))} ${lucide('chevron-down', 15)}</summary>
        <div>
          ${links ? `
            <div class="yi-answers yi-tabs" role="group">
              <button type="button" class="btn" data-link-role="read">${lucide('eye', 14)} ${escapeHtml(t('invite.share.read'))}</button>
              ${links.write ? `<button type="button" class="btn" data-link-role="write">${lucide('pencil', 14)} ${escapeHtml(t('invite.share.write'))}</button>` : ''}
            </div>
            <p class="ys-dim" data-link-hint></p>
            <div class="yanta-public-share-link-row">
              <input class="text-input" data-space-link readonly aria-label="Link">
              <button class="btn primary yanta-copy-compact" data-copy-space type="button">${lucide('copy', 14)} ${escapeHtml(t('publicShare.live.copyLink'))}</button>
            </div>
            <div class="yanta-public-share-qr" data-space-qr></div>
            <p class="ys-dim">${escapeHtml(t('invite.server.shareHint'))}</p>
          ` : `
            <p class="ys-dim">${escapeHtml(t('publicShare.live.byLinkHint'))}</p>
            <div class="yi-answers"><button type="button" class="btn" data-start-space-share>${escapeHtml(t('publicShare.live.createLink'))}</button></div>
          `}
        </div>
      </details>

      ${session && isCalendar ? '<div data-calendar-share-extras></div>' : ''}
      ${session && isFolder ? '<div data-folder-share-extras></div>' : ''}

      ${legacy ? `
        <div class="yanta-public-share-status warn">${escapeHtml(t('publicShare.live.legacyActive'))}</div>
        <div class="compress-actions"><span class="grow"></span>
          <button class="btn danger" data-stop-legacy-share>${lucide('x', 14)} ${escapeHtml(t('publicShare.live.stopLegacy'))}</button></div>
      ` : ''}

      <div class="yanta-public-share-info yanta-share-e2ee-note">
        ${lucide('shield-check', 14)}
        ${escapeHtml(t('publicShare.live.e2ee'))}
      </div>

      ${session ? `
        <div class="compress-actions">
          <small style="color:var(--text-faint)">${escapeHtml(t('publicShare.live.stopLiveHint'))}</small>
          <span class="grow"></span>
          <button class="btn danger" data-stop-space-share>${lucide('x', 14)} ${escapeHtml(t('publicShare.live.stopLive'))}</button>
        </div>
      ` : ''}
    </div>
  `;

  const more = body.querySelector('.yanta-share-link-more');
  more.addEventListener('toggle', () => { openLinks = more.open; });

  sharePeople = mountSharePeople(body.querySelector('[data-share-people]'), {
    title: targetTitle(),
    getSession: targetSession,
    start,
    linkFor: (role) => {
      const current = spaceLinksFor(targetSession());
      return (role === 'write' && current.write) || current.read;
    },
  });

  if (links) {
    let mode = 'read';
    const show = () => {
      const url = links[mode];
      for (const button of body.querySelectorAll('[data-link-role]')) button.setAttribute('aria-pressed', String(button.dataset.linkRole === mode));
      body.querySelector('[data-link-hint]').textContent = t(mode === 'write' ? 'publicShare.live.editLinkHint' : 'publicShare.live.readLinkHint');
      body.querySelector('[data-space-link]').value = url;
      body.querySelector('[data-space-qr]').replaceChildren(renderBrandedQrSvg(url, { size: 200, logo: BRAND_LOGO_SVG }));
    };
    for (const button of body.querySelectorAll('[data-link-role]')) {
      button.addEventListener('click', () => { mode = button.dataset.linkRole; show(); });
    }
    wireCopyButton(body.querySelector('[data-copy-space]'), () => links[mode]);
    show();
  }

  body.querySelector('[data-start-space-share]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    openLinks = true;

    try {
      await start();
    } catch (err) {
      console.error(err);
      toast(err?.status === 401 ? t('publicShare.live.signIn') : err?.message || t('publicShare.live.startFailed'), 'error');
    }

    await renderLiveTab();
  });

  body.querySelector('[data-stop-legacy-share]')?.addEventListener('click', async () => {
    await stopLegacyLiveSharing(shareTarget.id);
    await renderLiveTab();
  });

  if (session && isCalendar) renderCalendarShareExtras(body, session).catch(() => {});
  if (session && isFolder) renderFolderShareExtras(body, session);

  body.querySelector('[data-stop-space-share]')?.addEventListener('click', async () => {
    const ok = await yantaConfirm({
      title: t('publicShare.live.stopLiveTitle'),
      message: t(`publicShare.live.stopLiveMessage.${thing}`),
      confirmLabel: t('publicShare.public.stop'),
      cancelLabel: t('common.cancel'),
      danger: true,
      icon: 'x',
    });

    if (!ok) return;

    try {
      await stopSpaceShare(session.spaceId);
      await renderLiveTab();
    } catch (err) {
      console.error(err);
      toast(err?.message || t('publicShare.public.stopFailed'), 'error');
    }
  });
}

// ---------------- Calendar share extras ----------------------------
//
// Owner-only panel under the links: approximate link stats (opens,
// throttling) and the linked-notes list with per-note opt-out — the
// single most important control against accidental oversharing.

async function renderCalendarShareExtras(body, session) {
  const host = body.querySelector('[data-calendar-share-extras]');
  if (!host) return;

  const bridge = calendarBridgeForSpace(session.spaceId);

  const excluded = new Set(session.record.excludedNoteIds || []);
  const referenced = bridge ? [...bridge.referencedNoteIds()] : [];

  const noteRows = referenced
    .map((noteId) => {
      const note = state.notes.get(noteId);
      const title = note?.title || t('publicShare.untitledNote');
      const checked = !excluded.has(noteId);

      return `
        <label class="yanta-calendar-share-note-row">
          <input type="checkbox" data-share-note-id="${escapeHtml(noteId)}" ${checked ? 'checked' : ''} />
          <span class="yanta-calendar-share-note-title">
            ${lucide(note?.icon || 'file-text', 13)}
            ${escapeHtml(title)}
          </span>
          <small>${escapeHtml(checked ? t('publicShare.live.noteShared') : t('publicShare.live.noteKeptPrivate'))}</small>
        </label>
      `;
    })
    .join('');

  let statsHtml = '';

  try {
    const meta = await apiGetSpace(session.spaceId, session.record);
    const stats = meta?.linkStats;

    if (stats?.linkOpens) {
      const day = 24 * 60 * 60 * 1000;
      const throttled = stats.throttledAt && Date.now() - stats.throttledAt < day;
      const quotaHit = stats.quotaHitAt && Date.now() - stats.quotaHitAt < day;

      statsHtml = `
        <div class="yanta-calendar-share-stats">
          ${lucide('eye', 13)}
          ${escapeHtml(t('publicShare.live.linkOpens', { count: Number(stats.linkOpens || 0) }))}
          ${
            throttled
              ? `<span class="yanta-calendar-share-stats-warn">${lucide('flame', 12)} ${escapeHtml(t('publicShare.live.hot'))}</span>`
              : ''
          }
          ${
            quotaHit
              ? `<span class="yanta-calendar-share-stats-warn">${lucide('triangle-alert', 12)} ${escapeHtml(t('publicShare.live.quotaHit'))}</span>`
              : ''
          }
        </div>
      `;
    }
  } catch {}

  host.innerHTML = `
    <div class="yanta-calendar-share-extras">
      ${statsHtml}

      <div class="yanta-share-link-section">
        <div class="yanta-public-share-info yanta-share-link-info">
          <div class="yanta-share-link-title">
            ${lucide('file-text', 15)}
            <strong>${escapeHtml(t('publicShare.live.linkedNotes'))}</strong>
          </div>
          <span>
            ${escapeHtml(
              referenced.length
                ? t('publicShare.live.linkedNotesHint')
                : t('publicShare.live.linkedNotesEmpty')
            )}
          </span>
        </div>

        ${noteRows ? `<div class="yanta-calendar-share-note-list">${noteRows}</div>` : ''}
      </div>
    </div>
  `;

  host.querySelectorAll('[data-share-note-id]').forEach((checkbox) => {
    checkbox.addEventListener('change', async () => {
      const noteId = checkbox.dataset.shareNoteId;
      const nextExcluded = new Set(session.record.excludedNoteIds || []);

      if (checkbox.checked) {
        nextExcluded.delete(noteId);
      } else {
        nextExcluded.add(noteId);
      }

      try {
        await bridge?.setExcludedNoteIds([...nextExcluded]);
        toast(checkbox.checked ? t('publicShare.live.noteSharedToast') : t('publicShare.live.notePrivateToast'), 'success');
      } catch (err) {
        console.error(err);
        toast(t('publicShare.live.noteToggleFailed'), 'error');
      }

      renderCalendarShareExtras(body, session).catch(() => {});
    });
  });
}

// ---------------- Folder share extras ------------------------------
//
// The mirror of the calendar panel: a folder carries the calendar
// events linked to the notes inside it, and the owner decides which of
// them travel. Same rule as everywhere — nothing leaves silently.

function renderFolderShareExtras(body, session) {
  const host = body.querySelector('[data-folder-share-extras]');
  if (!host) return;

  const provider = spaceEventProviderForSpace(session.spaceId);
  if (!provider) return;

  const excluded = provider.excludedEventIds();

  const events = provider.linkableEvents()
    .sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')));

  const eventRows = events
    .map((ev) => {
      const checked = !excluded.has(ev.id);
      const when = ev.start ? formatDateTime(ev.start) : '';

      return `
        <label class="yanta-calendar-share-note-row">
          <input type="checkbox" data-share-event-id="${escapeHtml(ev.id)}" ${checked ? 'checked' : ''} />
          <span class="yanta-calendar-share-note-title">
            ${lucide('calendar', 13)}
            ${escapeHtml(ev.title || t('publicShare.untitledEvent'))}
          </span>
          <small>${escapeHtml(when)}${checked ? '' : ` · ${escapeHtml(t('publicShare.live.eventKeptPrivate'))}`}</small>
        </label>
      `;
    })
    .join('');

  host.innerHTML = `
    <div class="yanta-calendar-share-extras">
      <div class="yanta-share-link-section">
        <div class="yanta-public-share-info yanta-share-link-info">
          <div class="yanta-share-link-title">
            ${lucide('calendar', 15)}
            <strong>${escapeHtml(t('publicShare.live.linkedEvents'))}</strong>
          </div>
          <span>
            ${escapeHtml(
              events.length
                ? t('publicShare.live.linkedEventsHint')
                : t('publicShare.live.linkedEventsEmpty')
            )}
          </span>
        </div>

        ${eventRows ? `<div class="yanta-calendar-share-note-list">${eventRows}</div>` : ''}
      </div>
    </div>
  `;

  host.querySelectorAll('[data-share-event-id]').forEach((checkbox) => {
    checkbox.addEventListener('change', async () => {
      const eventId = checkbox.dataset.shareEventId;
      const nextExcluded = new Set(provider.excludedEventIds());

      if (checkbox.checked) {
        nextExcluded.delete(eventId);
      } else {
        nextExcluded.add(eventId);
      }

      try {
        await provider.setExcludedEventIds([...nextExcluded]);
        toast(checkbox.checked ? t('publicShare.live.eventSharedToast') : t('publicShare.live.eventPrivateToast'), 'success');
      } catch (err) {
        console.error(err);
        toast(t('publicShare.live.eventToggleFailed'), 'error');
      }

      renderFolderShareExtras(body, session);
    });
  });
}

// Keep the tab fresh while it is visible (stop/start from elsewhere, an
// answer to an invitation). A name being typed survives: only the list of
// people is drawn again then.
if (typeof window !== 'undefined') {
  const liveTabVisible = () => modal?.hidden === false && !!modal.querySelector('[data-share-people]');

  window.addEventListener('yanta-space-changed', () => {
    if (!liveTabVisible()) return;
    if (modal.querySelector('[data-share-people]').contains(document.activeElement)) sharePeople?.refresh();
    else renderLiveTab().catch(() => {});
  });
  window.addEventListener('yanta-space-members-changed', () => {
    if (liveTabVisible()) sharePeople?.refresh();
  });
}

let managerModal = null;

function ensureManagerModal() {
  registerShareOverlayRoutes();
  ensureCss();

  if (managerModal) return managerModal;

  managerModal = document.createElement('div');
  managerModal.className = 'modal yanta-public-shares-manager-modal';
  managerModal.hidden = true;

  managerModal.addEventListener('click', (e) => {
    if (e.target === managerModal) {
      closePublicSharesManager();
    }

    if (e.target.closest?.('[data-public-shares-manager-close]')) {
      closePublicSharesManager();
    }
  });

  document.body.append(managerModal);

  return managerModal;
}

export function closePublicSharesManager({
  fromHistory = false,
} = {}) {
  if (!managerModal) return;

  if (
    !fromHistory &&
    managerModal.hidden === false &&
    overlayIdFromState() === 'public-shares-manager'
  ) {
    closeTopOverlay(() => {
      closePublicSharesManager({
        fromHistory: true,
      });
    });

    return;
  }

  managerModal.hidden = true;
}

function cloudShareActive(raw = {}) {
  return isPublicShareActive({
    shareId: raw.shareId || raw.id,
    status: raw.status,
    expiresAt: raw.expiresAt || raw.expires_at,
    revokedAt: raw.revokedAt || raw.revoked_at,
  });
}

async function loadPublicShareRows() {
  const rows = new Map();

  for (const note of state.notes.values()) {
    const share = publicShareStateForNote(note.id);

    if (!isPublicShareActive(share)) continue;

    const shareId = share.shareId || share.id || '';

    rows.set(shareId || `note:${note.id}`, {
      noteId: note.id,
      note,
      shareId,
      share,
      local: true,
      cloud: false,
    });
  }

  try {
    const res = await listOwnPublicShares();

    for (const raw of res?.shares || []) {
      const sourceType = raw.sourceType || raw.source_type || 'note';
      if (sourceType !== 'note') continue;
      if (!cloudShareActive(raw)) continue;

      const shareId = String(raw.shareId || raw.id || '').trim();
      const noteId = String(raw.sourceId || raw.source_id || '').trim();

      if (!shareId || !noteId) continue;

      const key = shareId || `note:${noteId}`;
      const existing = rows.get(key);

      if (existing) {
        existing.cloud = true;
        existing.cloudStatus = raw.status || 'active';
        existing.lastPublishedAt =
          raw.lastPublishedAt ||
          raw.last_published_at ||
          existing.share?.lastPublishedAt ||
          null;
        continue;
      }

      rows.set(key, {
        noteId,
        note: state.notes.get(noteId) || null,
        shareId,
        share: {
          shareId,
          enabled: true,
          status: raw.status || 'active',
          expiresAt: raw.expiresAt || raw.expires_at || null,
          lastPublishedAt: raw.lastPublishedAt || raw.last_published_at || null,
          cloudOnly: true,
        },
        local: false,
        cloud: true,
      });
    }
  } catch (err) {
    console.info('[YANTA Public Share] could not load cloud share list', err?.message || err);
  }

  return [...rows.values()].sort((a, b) => {
    const at = a.note?.title || a.noteId || '';
    const bt = b.note?.title || b.noteId || '';

    return at.localeCompare(bt);
  });
}

function formatPublicShareTime(ts) {
  if (!ts) return '';

  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '';

  return d.toLocaleString([], {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

function publicShareRowStatus(row) {
  const parts = [];

  const status = row.share?.status || row.cloudStatus || 'active';

  if (status === 'up-to-date') {
    parts.push(t('publicShare.manager.upToDate'));
  } else if (status === 'pending') {
    parts.push(t('publicShare.manager.pending'));
  } else if (status === 'publishing') {
    parts.push(t('publicShare.manager.publishing'));
  } else if (status === 'failed') {
    parts.push(t('publicShare.manager.failed'));
  } else {
    parts.push(t('publicShare.manager.active'));
  }

  if (row.share?.cloudOnly) {
    parts.push(t('publicShare.manager.cloudOnly'));
  }

  const published = row.lastPublishedAt || row.share?.lastPublishedAt;
  if (published) {
    parts.push(t('publicShare.manager.published', { time: formatPublicShareTime(published) }));
  }

  return parts.join(' · ');
}

async function renderPublicSharesManager() {
  const m = ensureManagerModal();

  m.innerHTML = `
    <div class="modal-card yanta-public-shares-manager-card">
      <header class="modal-head">
        <h3>${escapeHtml(t('publicShare.manager.title'))}</h3>
        <button class="icon-btn" data-public-shares-manager-close>&times;</button>
      </header>

      <div class="modal-body">
        <div class="yanta-public-share-info">
          ${escapeHtml(t('publicShare.manager.info'))}
        </div>

        <div class="compress-actions" style="margin:12px 0;flex-wrap:wrap">
          <button class="btn" data-refresh-public-shares-manager>
            ${lucide('refresh-cw', 14)}
            ${escapeHtml(t('publicShare.manager.refresh'))}
          </button>

          <span class="grow"></span>

          <button class="btn danger" data-stop-all-public-shares>
            ${lucide('trash', 14)}
            ${escapeHtml(t('publicShare.manager.stopAll'))}
          </button>
        </div>

        <div data-public-shares-manager-body>
          <div class="tree-empty">${escapeHtml(t('publicShare.manager.loading'))}</div>
        </div>
      </div>
    </div>
  `;

  const body = m.querySelector('[data-public-shares-manager-body]');
  const rows = await loadPublicShareRows();

  if (!rows.length) {
    body.innerHTML = `
      <div class="yanta-public-shares-empty">
        ${escapeHtml(t('publicShare.manager.empty'))}
      </div>
    `;
  } else {
    body.innerHTML = `
      <div class="yanta-public-shares-list">
        ${rows.map((row) => {
          const title =
            row.note?.title ||
            t('publicShare.manager.missingNote', { id: row.noteId });

          const status = publicShareRowStatus(row);
          const shareId = row.shareId || row.share?.shareId || '';

          return `
            <div class="yanta-public-share-row" data-share-id="${escapeHtml(shareId)}" data-note-id="${escapeHtml(row.noteId)}">
              <div class="yanta-public-share-row-main">
                <strong>${escapeHtml(title)}</strong>
                <small>${escapeHtml(status)}</small>
                <small>${escapeHtml(shareId)}</small>
              </div>

              <div class="yanta-public-share-row-actions">
                <button class="btn danger" data-stop-public-share-row>
                  ${lucide('trash', 14)}
                  ${escapeHtml(t('publicShare.public.stop'))}
                </button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  m.querySelector('[data-refresh-public-shares-manager]')?.addEventListener('click', async () => {
    await renderPublicSharesManager();
  });

  m.querySelector('[data-stop-all-public-shares]')?.addEventListener('click', async () => {
    const ok = await yantaConfirm({
      title: t('publicShare.manager.stopAllTitle'),
      message: t('publicShare.manager.stopAllMessage'),
      confirmLabel: t('publicShare.manager.stopAllConfirm'),
      cancelLabel: t('common.cancel'),
      danger: true,
      icon: 'trash',
    });

    if (!ok) return;

    try {
      await stopAllPublicShares();
      await renderPublicSharesManager();
    } catch (err) {
      console.error(err);
      toast(err?.message || t('publicShare.manager.stopAllFailed'), 'error');
    }
  });

  m.querySelectorAll('[data-stop-public-share-row]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const row = btn.closest('.yanta-public-share-row');
      const shareId = row?.dataset?.shareId || '';
      const noteId = row?.dataset?.noteId || '';

      if (!shareId) return;

      const note = state.notes.get(noteId);

      const ok = await yantaConfirm({
        title: t('publicShare.public.stopTitle'),
        message: (note?.title || noteId)
          ? t('publicShare.public.stopNamedMessage', { title: note?.title || noteId })
          : t('publicShare.public.stopMessage'),
        confirmLabel: t('publicShare.public.stop'),
        cancelLabel: t('common.cancel'),
        danger: true,
        icon: 'trash',
      });

      if (!ok) return;

      try {
        await stopPublicShareById(shareId, {
          noteId,
        });

        await renderPublicSharesManager();
      } catch (err) {
        console.error(err);
        toast(err?.message || t('publicShare.public.stopFailed'), 'error');
      }
    });
  });
}

export async function openPublicSharesManager({
  fromHistory = false,
} = {}) {
  const m = ensureManagerModal();

  const wasClosed = m.hidden !== false;

  m.hidden = false;

  if (!fromHistory && wasClosed) {
    pushOverlayState('public-shares-manager');
  }

  await refreshOwnPublicShareStatusFromCloud().catch(() => {});
  await renderPublicSharesManager();
}

/**
 * Share dialog for a note or a folder.
 *
 * People first, for everything. Notes have a second tab: a public
 * read-only page.
 */
export async function openUnifiedShareModal({
  fromHistory = false,
  folderId = '',
  calendarCategoryId = '',
  noteId: explicitNoteId = '',
} = {}) {
  registerShareOverlayRoutes();

  if (folderId) {
    if (!state.folders.has(folderId)) {
      toast(t('publicShare.folderNotFound'), 'error');
      return;
    }

    shareTarget = { kind: 'folder', id: folderId };
  } else if (calendarCategoryId) {
    if (!state.calendarCategories.has(calendarCategoryId)) {
      toast(t('publicShare.calendarNotFound'), 'error');
      return;
    }

    shareTarget = { kind: 'calendar', id: calendarCategoryId };
  } else {
    const noteId = explicitNoteId || state.currentNoteId;

    if (!noteId || !state.notes.has(noteId)) {
      toast(t('publicShare.openNoteFirst'), 'error');
      return;
    }

    shareTarget = { kind: 'note', id: noteId };
  }

  // A private folder's content never leaves it (private/private-folders.js).
  const privateTarget = shareTarget.kind === 'note'
    ? state.notes.get(shareTarget.id)?.privateFolderId
    : shareTarget.kind === 'folder' && state.folders.get(shareTarget.id)?.privateFolderId;
  if (privateTarget) {
    toast(t('private.noShare'), 'error');
    return;
  }

  const isNote = shareTarget.kind === 'note';
  const isFolder = targetIsFolder();
  const targetId = shareTarget.id;
  const m = ensureModal();

  m.innerHTML = `
    <div class="modal-card yanta-public-share-card">
      <header class="modal-head">
        <h3>${escapeHtml(t(`publicShare.dialogTitle.${targetThing()}`, { title: targetTitle() }))}</h3>
        <button class="icon-btn" data-public-share-close>&times;</button>
      </header>

      <div class="modal-body">
        ${isNote ? `<div class="yanta-share-tabs">
          <button data-share-tab="live" class="active">${escapeHtml(t('publicShare.tab.live'))}</button>
          <button data-share-tab="public">${escapeHtml(t('publicShare.tab.public'))}</button>
        </div>` : ''}

        <div data-share-body></div>
      </div>
    </div>
  `;

  const activate = (tab) => {
    m.querySelectorAll('[data-share-tab]').forEach((b) => b.classList.remove('active'));
    m.querySelector(`[data-share-tab="${tab}"]`)?.classList.add('active');
  };

  m.querySelector('[data-share-tab="public"]')?.addEventListener('click', async () => {
    activate('public');
    // Fast first paint, then reconcile: shares made elsewhere, stale status.
    await renderPublicTab(targetId);
    await refreshOwnPublicShareStatusFromCloud().catch(() => {});
    if (modal?.hidden === false && shareTarget.id === targetId && m.querySelector('[data-share-tab="public"].active')) await renderPublicTab(targetId);
  });

  m.querySelector('[data-share-tab="live"]')?.addEventListener('click', () => {
    activate('live');
    renderLiveTab();
  });

  const wasClosed = m.hidden !== false;

  m.hidden = false;

  if (!fromHistory && wasClosed) {
    pushOverlayState('share-note', {
      noteId: isNote ? targetId : '',
      folderId: isFolder ? targetId : '',
      calendarCategoryId: targetIsCalendar() ? targetId : '',
    });
  }

  openLinks = false;
  await renderLiveTab();
}

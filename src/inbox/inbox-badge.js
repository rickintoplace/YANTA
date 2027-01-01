// ============================================================
// YANTA inbox — the count on the calendar
//
// Invitations belong to the calendar, so that is where they are announced:
// on its button in the sidebar, its tab on the phone, and on the envelope
// in its toolbar, which is only there when there is something in it.
// ============================================================

import { inboxCount, newInboxCount, INBOX_CHANGES, openInvitations } from '../calendar-inbox-ui.js';
import { t } from '../i18n/index.js';
import { isPushSupported, storePushTexts } from '../push/web-push-client.js';
import { setupAndroidPush } from '../push/android-push.js';
import { setupInbox, syncInbox } from './inbox.js';

const TARGETS = '[data-sidebar-foot-action="calendar"], [data-tab="calendar"]';

function setBadge(button, count) {
  let badge = button.querySelector(':scope > .yi-badge');
  if (!count) return badge?.remove();
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'yi-badge';
    button.append(badge);
  }
  badge.textContent = count > 9 ? '9+' : String(count);
}

export function renderInboxBadge() {
  const fresh = newInboxCount();
  for (const button of document.querySelectorAll(TARGETS)) setBadge(button, fresh);
  for (const button of document.querySelectorAll('[data-cal-inbox]')) {
    // A phone has no room for it unless there is news; the calendar's menu
    // leads to the rest.
    button.hidden = !(matchMedia('(max-width: 760px)').matches ? fresh : inboxCount());
    setBadge(button, fresh);
  }
}

/** A tap on a notification: with a window open, or as the app's start. */
function followNotifications() {
  const go = async url => {
    const target = new URL(url, location.origin);
    const { openCalendar } = await import('../calendar.js');
    if (target.hash.startsWith('#calendar')) await openCalendar({ push: true });
    else if (target.hash) location.hash = target.hash;
    if (target.searchParams.get('open') !== 'inbox') return;
    await syncInbox();
    openInvitations();
  };
  navigator.serviceWorker?.addEventListener('message', event => {
    if (event.data?.type === 'yanta-notification-click' && event.data.url) go(event.data.url);
  });
  if (new URLSearchParams(location.search).get('open') === 'inbox') {
    history.replaceState(history.state, '', location.pathname + location.hash);
    syncInbox().then(() => openInvitations());
  }
}

let installed = false;

export function setupInboxBadge() {
  if (installed) return;
  installed = true;
  // The sidebar's buttons are drawn again when it is resized.
  for (const type of [...INBOX_CHANGES, 'yanta-inbox-read', 'yanta-sidebar-resized', 'yanta-app-route-change']) {
    window.addEventListener(type, () => requestAnimationFrame(renderInboxBadge));
  }
  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-cal-inbox]');
    if (button) openInvitations(button);
  });
  setupInbox();
  followNotifications();
  if (isPushSupported()) {
    storePushTexts(Object.fromEntries(['event', 'share', 'reply', 'ask'].map(type => [type, t('invite.push.' + type, { name: '{name}' })]))).catch(() => {});
  }
  setupAndroidPush();
  renderInboxBadge();
}

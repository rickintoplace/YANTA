// ============================================================
// YANTA — push to the Android app
//
// The WebView has no Web Push, so the app receives invitations through
// Firebase. The app asks Google for an address (token) only when somebody
// is signed in: without an account there is nothing to deliver.
//
// The message itself says no more than "an invitation", "a share" or "an
// answer" (yanta-cloud-worker/src/fcm.js); the texts shown for it come from
// here, in the language of the app.
// ============================================================

import { apiFetch } from '../cloud/cloud-api.js';
import { accountId } from '../inbox/account.js';
import { t } from '../i18n/index.js';
import { pushDeviceId } from './web-push-client.js';

const REGISTERED = 'yanta.push.android.v1';

async function register(token) {
  const account = accountId();
  if (!token || !account) return;
  // Once a day is enough to keep the device known.
  const stamp = [account, token, new Date().toISOString().slice(0, 10)].join(' ');
  if (localStorage.getItem(REGISTERED) === stamp) return;

  await apiFetch('/api/push/subscribe', { method: 'POST', body: { deviceId: pushDeviceId(), fcmToken: token } });
  localStorage.setItem(REGISTERED, stamp);
}

function update() {
  if (accountId()) {
    window.YantaAndroid.enablePush(JSON.stringify({
      channel: t('invite.inboxTitle'),
      event: t('invite.push.eventPlain'),
      share: t('invite.push.sharePlain'),
      reply: t('invite.push.reply'),
      ask: t('invite.push.ask'),
    }));
  } else if (localStorage.getItem(REGISTERED)) {
    // Signed out: this phone must not hear about that account any more.
    localStorage.removeItem(REGISTERED);
    window.YantaAndroid.disablePush?.();
  }
}

export function setupAndroidPush() {
  // Older versions of the app cannot do this.
  if (!window.YantaAndroid?.enablePush) return;

  window.addEventListener('yanta-android-push-token', (event) => {
    register(event.detail?.token).catch((err) => console.warn('[YANTA push] registration failed', err?.message));
  });
  window.addEventListener('yanta-account-changed', update);
  window.addEventListener('online', update);
  if (accountId()) update();
}

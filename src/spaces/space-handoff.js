// ============================================================
// YANTA Shared Spaces — from the site of a link into one's own YANTA
//
// A link opens on the site of whoever shared it. Somebody who hosts YANTA
// themselves wants the share there, among their own calendars and notes.
// ============================================================

import { yantaPrompt } from '../dialogs.js';
import { t } from '../i18n/index.js';
import { normalizeApp } from './space-server.js';
import { linkForOwnApp } from './space-session.js';

const APP_KEY = 'yanta-own-app';

/** False for shares that came with an account here: no link to take along. */
export const canOpenInOwnApp = session => !!linkForOwnApp(session, '/');

export async function openInOwnApp(session) {
  const answer = await yantaPrompt({
    title: t('invite.server.own'),
    message: t('invite.server.ownMessage'),
    label: t('invite.server.address'),
    initial: localStorage.getItem(APP_KEY) || '',
    placeholder: 'https://…',
    inputType: 'url',
    required: true,
    confirmLabel: t('invite.server.open'),
    icon: 'external-link',
    validate: value => !!normalizeApp(value) || t('invite.server.addressInvalid'),
  });
  const app = answer && normalizeApp(answer);
  if (!app) return;

  localStorage.setItem(APP_KEY, app);
  window.open(linkForOwnApp(session, app), '_blank', 'noopener');
}

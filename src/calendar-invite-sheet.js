// ============================================================
// YANTA calendar — the link for somebody without YANTA
//
// After an invitation went to an address nobody here knows, this offers the
// link for it: who uses YANTA with that address has the invitation in the
// app already, everybody else needs the link. Also the place for one open
// link for a group, and for taking links back.
// ============================================================

import { el, lucide, toast } from './core.js';
import { t } from './i18n/index.js';
import { formatDate } from './i18n/format.js';
import { openSurface } from './ui/surface.js';
import { createGuestLink, guestLinks, inviteUrl, revokeGuestLink } from './calendar-invites.js';

const canShare = () => typeof navigator.share === 'function';

async function copy(url) {
  await navigator.clipboard.writeText(url);
  toast(t('invite.copied'), 'success');
}

function linkButtons(ev, link, { onRevoke = null } = {}) {
  const url = inviteUrl(link);
  const text = t('invite.link.text', { title: ev.title });
  const row = el('div', { class: 'yi-answers' });
  if (canShare()) {
    row.append(el('button', { type: 'button', class: 'btn primary', onclick: () => navigator.share({ title: ev.title, text, url }).catch(() => {}) }, t('invite.link.share')));
  }
  if (link.email) {
    row.append(el('a', { class: 'btn', href: `mailto:${encodeURIComponent(link.email)}?subject=${encodeURIComponent(ev.title)}&body=${encodeURIComponent(text + '\n\n' + url)}` }, t('invite.link.mail')));
  }
  row.append(el('button', { type: 'button', class: canShare() ? 'btn' : 'btn primary', onclick: () => copy(url).catch(() => toast(t('invite.link.copyFailed'), 'error')) }, t('invite.link.copy')));
  if (onRevoke) {
    const revoke = el('button', { type: 'button', class: 'icon-btn', title: t('invite.link.revoke'), 'aria-label': t('invite.link.revoke'), onclick: onRevoke });
    revoke.innerHTML = lucide('trash-2', 15);
    row.append(revoke);
  }
  return row;
}

/**
 * @param people  [{ name, email }] who were just invited by address
 * @param adoptHistory see openSurface
 */
export function openInviteLinks(ev, { people = [], adoptHistory = false, onClose = null } = {}) {
  const surface = openSurface({
    title: people.length ? t('invite.link.sentTitle') : t('invite.link.title'),
    width: 440, historyId: 'calendar-invites', className: 'yi-sheet', adoptHistory, onClose,
  });

  async function personal({ name, email }) {
    const section = el('section', {}, el('strong', {}, name || email));
    try {
      const link = await createGuestLink(ev, email);
      section.append(linkButtons(ev, link));
    } catch {
      section.append(el('p', { class: 'ys-dim' }, t('invite.error')));
    }
    return section;
  }

  async function run(work) {
    for (const button of surface.body.querySelectorAll('button')) button.disabled = true;
    try { await work(); } catch { toast(t('invite.error'), 'error'); }
    await render();
  }

  async function render() {
    const fresh = await Promise.all(people.map(personal));
    const links = guestLinks(ev);
    const open = links.find(link => !link.email);
    const others = links.filter(link => link.email && !people.some(person => person.email === link.email));
    const parts = [];
    if (people.length) parts.push(el('p', { class: 'ys-dim' }, t('invite.link.sentHint', { count: people.length })), ...fresh);
    parts.push(el('section', {}, el('strong', {}, t('invite.link.open')), el('p', { class: 'ys-dim' }, t('invite.link.openHint')),
      open ? linkButtons(ev, open, { onRevoke: () => run(() => revokeGuestLink(open)) })
        : el('div', { class: 'yi-answers' }, el('button', { type: 'button', class: 'btn' + (people.length ? '' : ' primary'), onclick: () => run(() => createGuestLink(ev)) }, t('invite.link.create')))));
    for (const link of others) {
      parts.push(el('section', {}, el('strong', {}, link.email), linkButtons(ev, link, { onRevoke: () => run(() => revokeGuestLink(link)) })));
    }
    if (links.length) parts.push(el('p', { class: 'ys-dim' }, t('invite.link.until', { date: formatDate(Math.max(...links.map(link => link.expires))) })));
    surface.body.replaceChildren(...parts);
  }

  surface.body.append(el('p', { class: 'ys-dim', role: 'status' }, '…'));
  render();
  return surface;
}

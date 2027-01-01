// ============================================================
// YANTA inbox — invitations and answers, as cards
//
// Shown in two places: behind the button in the calendar (openInvitations)
// and in the inbox on the dashboard. What needs an answer comes first and
// counts on the calendar's badge until it has one; everything else counts
// until it was seen.
// ============================================================

import { el, lucide, state, toast } from './core.js';
import { t, getLocale } from './i18n/index.js';
import { openSurface } from './ui/surface.js';
import { yantaConfirm } from './dialogs.js';
import { askAgain, archiveMail, blockSender, isCancelled, isChanged, signedIn, unreadableRows } from './inbox/inbox.js';
import { androidNotificationStatus, requestAndroidNotifications } from './native/android-bridge.js';
import { isPushActive, isPushSupported, subscribeWebPush } from './push/web-push-client.js';
import {
  archiveCard, calendarLabel, contactName, eventCards, isNewCard, isStranger, markCardRead, needsAnswer, ownCalendars, personName,
} from './calendar-mail.js';
import { findConflict } from './calendar-conflicts.js';
import { replyControls } from './calendar-reply.js';
import {
  acceptShare, archiveShare, declineShare, isNewShare, markShareRead, shareCards, shareNeedsAnswer, shareTitle,
} from './spaces/space-invites.js';
import { renderPersonAvatar } from './spaces/people-avatars.js';

const CHANGES = ['yanta-inbox-changed', 'yanta-calendar-mail', 'yanta-space-changed'];

function button(label, run, { primary = false, icon = '' } = {}) {
  const node = el('button', { type: 'button', class: primary ? 'btn primary' : 'btn', onclick: async () => {
    const all = node.closest('.yi-card')?.querySelectorAll('button') || [node];
    for (const other of all) other.disabled = true;
    try { await run(); } catch { toast(t('invite.error'), 'error'); }
    for (const other of all) other.disabled = false;
  } }, label);
  if (icon) node.prepend(el('span', { class: 'yi-icon' }));
  if (icon) node.firstChild.innerHTML = lucide(icon, 14);
  return node;
}

function shell({ person, line, detail = '', fresh, onArchive = null, seen = null }) {
  const head = el('div', { class: 'yi-card-head' }, renderPersonAvatar(person),
    el('div', { class: 'yi-name' }, line, detail ? el('small', {}, detail) : ''));
  if (onArchive) {
    const close = button('', onArchive);
    close.className = 'icon-btn';
    close.title = t('invite.archive');
    close.setAttribute('aria-label', close.title);
    close.innerHTML = lucide('x', 14);
    head.append(close);
  }
  const card = el('article', { class: 'yi-card' + (fresh ? ' is-new' : '') }, head);
  if (fresh && seen) {
    // Seen is what was on the screen, not what was rendered.
    const observer = new IntersectionObserver(entries => {
      if (document.hidden || !entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      seen();
    }, { threshold: 0.35 });
    observer.observe(card);
  }
  return card;
}

const noon = day => new Date(String(day).slice(0, 10) + 'T12:00:00');

function when(event) {
  const format = new Intl.DateTimeFormat(getLocale(), {
    weekday: 'short', day: 'numeric', month: 'short', ...(event.allDay ? {} : { hour: '2-digit', minute: '2-digit' }),
    ...(new Date(event.start).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  });
  const start = event.allDay ? noon(event.start) : new Date(event.start);
  const end = event.end ? event.allDay ? noon(event.end) : new Date(event.end) : start;
  const text = end > start ? format.formatRange(start, end) : format.format(start);
  return event.recurrence ? text + ' · ' + t('invite.repeats') : text;
}

const openEvent = async id => (await import('./calendar.js')).openCalendarEvent(id);

function facts(event) {
  return el('div', { class: 'yi-facts' }, el('strong', {}, event.title),
    el('span', {}, when(event)), event.location ? el('span', {}, event.location) : '');
}

function blockButton(row, name) {
  const block = button(t('invite.block'), async () => {
    if (!await yantaConfirm({
      title: t('invite.blockTitle', { name }), message: t('invite.blockMessage'), confirmLabel: t('invite.block'),
      cancelLabel: t('common.cancel'), danger: true,
    })) return;
    await blockSender(row);
  });
  block.className = 'yi-block';
  return block;
}

function receivedEventCard(item) {
  const row = item.entries[0];
  const { event } = item;
  const name = contactName(row.sender) || row.from;
  const cancelled = isCancelled(row);
  const card = shell({
    person: { id: 'yanta:' + row.sender, name },
    line: t(cancelled ? 'invite.card.cancelled' : row.status && isChanged(row) ? 'invite.card.changed' : 'invite.card.event', { name }),
    // The address is checked by the server; the name can be one from my
    // own event or an older app.
    detail: name === row.from ? '' : row.from,
    fresh: isNewCard(item), seen: () => markCardRead(item),
    onArchive: needsAnswer(item) ? null : () => archiveCard(item),
  });
  card.append(facts(event));
  if (event.description) card.append(el('p', { class: 'yi-text' }, event.description.slice(0, 400)));
  const stored = state.calendarEvents.get(item.id);

  if (!cancelled) {
    const conflict = !event.allDay && findConflict({ start: event.start, end: event.end, ignore: item.id });
    if (conflict) card.append(el('p', { class: 'yi-warn' }, t('invite.conflict', { title: conflict.title })));

    const inSharedCalendar = stored && !stored.mailOnly;
    const calendars = inSharedCalendar ? [] : ownCalendars();
    let target = null;
    if (calendars.length > 1) {
      target = el('select', { class: 'text-input' }, ...calendars.map(cat =>
        el('option', { value: cat.id, selected: cat.id === stored?.categoryId }, calendarLabel(cat))));
    }
    card.append(replyControls(row, { calendar: target && (() => target.value) }));
    if (target) card.append(el('label', { class: 'yi-target' }, t('invite.fileIn'), target));
  }
  const actions = el('div', { class: 'yi-answers' });
  if (stored) actions.append(button(t('calendar.link.openEvent'), () => openEvent(item.id)));
  if (isStranger(row)) actions.append(blockButton(row, name));
  if (actions.children.length) card.append(actions);
  return card;
}

function answeredEventCard(item) {
  const names = item.entries.map(row => personName({ uri: (row.message.to.includes('@') ? 'mailto:' : 'yanta:') + row.message.to, name: row.message.person }));
  const card = shell({
    person: { id: item.entries[0].message.to, name: names[0] }, line: item.event.title, detail: when(item.event),
    fresh: isNewCard(item), seen: () => markCardRead(item), onArchive: () => archiveCard(item),
  });
  item.entries.forEach((row, i) => {
    const lines = [];
    if (row.status) lines.push(t('invite.reply.' + row.status, { name: names[i] }));
    for (const [day, status] of Object.entries(row.dates || {})) {
      const date = noon(day).toLocaleDateString(getLocale(), { day: 'numeric', month: 'short' });
      lines.push(t('invite.replyOn.' + status, { name: names[i], date }));
    }
    card.append(el('p', { class: 'yi-text' }, lines.join(' · '), row.note ? el('q', {}, row.note) : ''));
  });
  if (state.calendarEvents.has(item.id)) card.append(el('div', { class: 'yi-answers' }, button(t('calendar.link.openEvent'), () => openEvent(item.id))));
  return card;
}

const icons = { calendar: 'calendar-days', folder: 'folder', note: 'file-text' };

async function openSpace(spaceId) {
  const record = state.spaces.get(spaceId)?.record;
  if (!record) return;
  if (record.sourceType === 'calendar') (await import('./calendar.js')).openCalendar();
  else if (record.sourceType === 'folder') (await import('./item-actions.js')).openFolderInDashboard(record.rootFolderId);
  else (await import('./notes.js')).openNote(record.noteId);
}

function shareCard(row) {
  const { share, person, to, ref } = row.message;
  const waiting = shareNeedsAnswer(row);
  const name = row.mine ? row.person || contactName(row.recipient) || person || to : contactName(row.sender) || row.from;
  const title = shareTitle(share, row.mine ? '' : name);
  const key = row.mine ? (row.status === 'accepted' ? 'invite.share.joined' : 'invite.share.declined') : row.status === 'accepted' ? 'invite.share.shared' : 'invite.share.offer.' + share.sourceType;
  const card = shell({
    person: { id: row.mine ? to : 'yanta:' + row.sender, name }, line: t(key, { name, title }), detail: row.mine || name === row.from ? '' : row.from,
    fresh: isNewShare(row), seen: () => markShareRead(row), onArchive: waiting ? null : () => archiveShare(row),
  });
  if (row.mine) return card;

  const label = el('div', { class: 'yi-facts' }, el('strong', {}, title), el('span', {}, t(row.role === 'write' ? 'invite.share.canWrite' : 'invite.share.canRead')));
  const icon = el('span', { class: 'yi-icon' });
  icon.innerHTML = lucide(icons[share.sourceType], 15);
  label.firstChild.prepend(icon);
  card.append(label);
  const actions = el('div', { class: 'yi-answers' });
  if (waiting) {
    actions.append(
      button(t('invite.share.accept'), async () => { await acceptShare(row); surface?.close(); await openSpace(ref); }, { primary: true }),
      button(t('invite.share.decline'), () => declineShare(row)));
    if (isStranger(row)) actions.append(blockButton(row, name));
  } else if (row.status === 'accepted') {
    actions.append(button(t('invite.view'), async () => {
      if (!state.spaces.has(ref)) await acceptShare(row);
      surface?.close();
      await openSpace(ref);
    }));
  } else {
    actions.append(el('span', { class: 'yi-state' }, t('invite.share.youDeclined')));
  }
  card.append(actions);
  return card;
}

function unreadableCard(row) {
  const card = shell({ person: { id: row.sender, name: row.from }, line: t('invite.locked.title', { name: row.from }), fresh: true, onArchive: () => archiveMail([row]) });
  card.append(el('p', { class: 'yi-text' }, t(row.asked ? 'invite.locked.asked' : 'invite.locked.hint')));
  if (!row.asked) card.append(el('div', { class: 'yi-answers' }, button(t('invite.locked.ask'), () => askAgain(row), { primary: true })));
  return card;
}

const openLocked = () => unreadableRows().filter(row => row.revision > (row.archived || 0));

/** What the badge counts. */
export const newInboxCount = () => eventCards().filter(isNewCard).length + shareCards().filter(isNewShare).length + openLocked().filter(row => !row.asked).length;
/** Anything to show at all. */
export const inboxCount = () => eventCards().length + shareCards().length + openLocked().length;

function cards() {
  const all = [
    ...openLocked().map(row => ({ urgent: !row.asked, date: row.revision, kind: 'calendar', node: () => unreadableCard(row) })),
    ...eventCards().map(item => ({ urgent: needsAnswer(item), date: item.date, kind: 'calendar', node: () => (item.received ? receivedEventCard : answeredEventCard)(item) })),
    ...shareCards().map(row => ({ urgent: shareNeedsAnswer(row), date: row.mine ? row.answered : row.revision, kind: 'shares', node: () => shareCard(row) })),
  ];
  return all.sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.date - a.date);
}

/*
  A card being answered must not be replaced under somebody's fingers: a
  render waits while a field in it has the focus.
*/
const busy = host => host.contains(document.activeElement) && document.activeElement.matches('input, select');

let surface = null;

/** Once, quietly: be told when YANTA is closed. */
function pushOffer() {
  if (window.YantaAndroid) {
    // The app gets the push anyway; Android has to allow showing it.
    return !signedIn() || androidNotificationStatus().notificationsGranted ? '' : el('button', {
      type: 'button', class: 'ys-link', onclick: event => { event.target.remove(); requestAndroidNotifications(); },
    }, t('invite.pushOffer'));
  }
  if (!signedIn() || !isPushSupported() || isPushActive() || Notification.permission === 'denied') return '';
  const offer = el('button', { type: 'button', class: 'ys-link', onclick: async () => {
    offer.disabled = true;
    try {
      await subscribeWebPush();
      toast(t('invite.pushOn'), 'success');
      offer.remove();
    } catch {
      offer.disabled = false;
      toast(t('invite.pushFailed'), 'error');
    }
  } }, t('invite.pushOffer'));
  return offer;
}

export function openInvitations(anchor = null) {
  if (surface) return;
  surface = openSurface({
    kind: anchor ? 'popover' : 'dialog', anchor, width: 400, title: t('invite.inboxTitle'), historyId: 'calendar-inbox', className: 'yi-inbox',
    onClose: () => {
      surface = null;
      for (const type of CHANGES) window.removeEventListener(type, render);
    },
  });
  function render() {
    if (!surface || busy(surface.body)) return;
    const list = cards();
    const waiting = list.filter(card => card.urgent);
    const rest = list.filter(card => !card.urgent);
    surface.body.replaceChildren(
      ...(waiting.length ? [el('h3', { class: 'yi-group' }, t('invite.waitingForYou')), ...waiting.map(card => card.node())] : []),
      ...(rest.length ? [waiting.length ? el('h3', { class: 'yi-group' }, t('invite.recent')) : '', ...rest.map(card => card.node())] : []),
      list.length ? '' : el('p', { class: 'ys-dim' }, t('invite.empty')), pushOffer());
  }
  for (const type of CHANGES) window.addEventListener(type, render);
  render();
}

/** The dashboard inbox: these cards together with the results of Pulse. */
export function renderInboxSections(host, pulse, renderPulse, filter, choose) {
  if (busy(host)) return Number(host.dataset.total) || 1;
  const own = cards();
  const counts = { calendar: own.filter(card => card.kind === 'calendar').length, shares: own.filter(card => card.kind === 'shares').length, pulse: pulse.length };
  const total = own.length + pulse.length;
  host.dataset.total = total;
  host.replaceChildren();
  if (!total) return 0;
  if (!counts[filter]) filter = 'everything';
  const kinds = Object.keys(counts).filter(key => counts[key]);
  if (kinds.length > 1) {
    host.append(el('div', { class: 'yi-answers yi-tabs' }, ...['everything', ...kinds].map(key => {
      const tab = el('button', { type: 'button', class: 'btn', onclick: () => choose(key) }, key === 'pulse' ? 'Pulse' : t('invite.' + key));
      tab.setAttribute('aria-pressed', String(filter === key));
      return tab;
    })));
  }
  const list = el('div', { class: 'yanta-pulse-list' }, ...own.filter(card => filter === 'everything' || filter === card.kind).map(card => card.node()));
  if (filter === 'everything' || filter === 'pulse') list.append(...pulse.map(renderPulse));
  host.append(list);
  return total;
}

export { CHANGES as INBOX_CHANGES };

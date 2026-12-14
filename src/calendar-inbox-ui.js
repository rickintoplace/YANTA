import { el, lucide, state, store, toast } from './core.js';
import { t } from './i18n/index.js';
import { archiveMail, replyMail, mailCards, senderLabel, markMailRead, unreadMail } from './calendar-mail.js';
import { responseStatuses } from './calendar-participation.js';
import { eventSpaceId } from './spaces/event-author.js';

function button(title, run) {
  return el('button', { type: 'button', class: 'btn', onclick: async e => {
    const control = e.currentTarget;
    control.disabled = true;
    try { await run(); }
    catch { toast(t('invite.error'), 'error'); }
    finally { control.disabled = false; }
  } }, title);
}

function shell(title, archive, fresh) {
  const close = button('', archive);
  close.className = 'yanta-pulse-icon-btn';
  close.title = t('invite.archive');
  close.setAttribute('aria-label', close.title);
  close.innerHTML = lucide('x', 14);
  return el('article', { class: 'yanta-pulse-card cal-mail-card' + (fresh ? ' is-new' : '') },
    el('div', { class: 'yanta-pulse-card-head' }, el('strong', {}, title), close));
}

function calendarCard(item) {
  const { event, received, id, entries } = item;
  const row = entries[0];
  const fresh = unreadMail(item);
  const card = shell(event.title, () => archiveMail(item), fresh);
  const cancelled = event.status === 'cancelled';
  const lines = received ? [senderLabel(row), cancelled ? t('invite.cancelled') : t('invite.notice')] :
    entries.map(r => r.message.person + ' · ' + t('calendar.participants.status.' + r.status));
  const when = new Intl.DateTimeFormat(document.documentElement.lang || undefined,
    { dateStyle: 'medium', ...(!event.allDay && { timeStyle: 'short' }) });
  const start = new Date(event.start);
  const end = new Date(event.end);
  const range = end > start ? when.formatRange(start, end) : when.format(start);
  card.append(el('div', {}, lines.join(' · ')), el('small', {}, [range,event.location].filter(Boolean).join(' · ')));
  const actions = el('div', { class: 'cal-reply' });
  const stored = state.calendarEvents.get(id);
  if (received && !cancelled) {
    const target = el('select', { class: 'text-input', 'aria-label': t('invite.calendar') });
    if (stored?.mailOnly) {
      for (const cat of state.calendarCategories.values()) {
        if (cat.readonly || cat.source || cat.cycle || eventSpaceId({ categoryId: cat.id })) continue;
        const label = cat.id === 'cal_default' ? t('calendar.defaultName') : cat.name;
        target.append(el('option', { value: cat.id, selected: cat.id === stored.categoryId }, label));
      }
      if (target.length > 1) card.append(target);
    }
    for (const status of responseStatuses) {
      const control = button(t('invite.' + status), async () => {
        for (const b of actions.children) b.disabled = true;
        try {
          await replyMail(row, status, target.value);
          toast(t('invite.saved'), 'success');
        } finally { for (const b of actions.children) b.disabled = false; }
      });
      control.setAttribute('aria-pressed', String(row.status === status));
      actions.append(control);
    }
  }
  if (stored) actions.append(button(t('calendar.link.openEvent'), async () => {
    (await import('./calendar.js')).openCalendarEvent(id);
  }));
  card.append(actions);
  if (fresh) {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting) || document.hidden) return;
      observer.disconnect();
      card.classList.remove('is-new');
      markMailRead(item);
    }, { threshold: .35 });
    observer.observe(card);
  }
  return card;
}

const shareKey = 'inbox.dismissedShares';
async function sharingCards() {
  const hidden = await store.settings.get(shareKey, []);
  const cards = [];
  for (const [id, session] of state.spaces) {
    const record = session.record;
    if (!record?.invitedBy || session.role === 'owner' || hidden.includes(id)) continue;
    const card = shell(record.title || t('invite.shares'), async () => {
      const dismissed = await store.settings.get(shareKey, []);
      await store.settings.set(shareKey, [...dismissed, id]);
      window.dispatchEvent(new CustomEvent('yanta-pulse-inbox-changed'));
    });
    card.append(el('small', {}, record.invitedBy), button(t('invite.view'), async () => {
      if (record.noteId) return (await import('./notes.js')).openNote(record.noteId);
      if (record.rootFolderId) return (await import('./item-actions.js')).openFolderInDashboard(record.rootFolderId);
      (await import('./calendar.js')).openCalendar();
    }));
    cards.push(card);
  }
  return cards;
}

export async function renderInboxSections(host, pulse, renderPulse, filter, choose) {
  const calendar = mailCards();
  const shares = await sharingCards();
  const counts = { calendar: calendar.length, shares: shares.length, pulse: pulse.length };
  const total = calendar.length + shares.length + pulse.length;
  host.replaceChildren();
  if (!total) return 0;
  if (!counts[filter]) filter = 'everything';
  const tabs = el('div', { class: 'cal-reply' });
  for (const key of ['everything','calendar','shares','pulse']) {
    const control = button(key === 'pulse' ? 'Pulse' : t('invite.' + key), () => choose(key));
    control.setAttribute('aria-pressed', String(filter === key));
    control.disabled = key !== 'everything' && !counts[key];
    tabs.append(control);
  }
  const list = el('div', { class: 'yanta-pulse-list' });
  if (filter === 'everything' || filter === 'calendar') list.append(...calendar.map(calendarCard));
  if (filter === 'everything' || filter === 'shares') list.append(...shares);
  if (filter === 'everything' || filter === 'pulse') list.append(...pulse.map(renderPulse));
  if (calendar.length || shares.length) host.append(tabs);
  host.append(list);
  return total;
}

// ============================================================
// YANTA calendar — "Are you coming?"
//
// The answer to one invitation, the same in the inbox and in the look at
// the event: three buttons that answer at once, for a series also which
// dates they are for, and a message for whoever wants to say more.
// ============================================================

import { el, toast } from './core.js';
import { t } from './i18n/index.js';
import { replyMail } from './calendar-mail.js';
import { isCancelled } from './inbox/inbox.js';
import { responseStatuses } from './calendar-participation.js';

/**
 * @param row        the received mail
 * @param occurrence key of the date being looked at, for a series
 * @param calendar   () => id of the calendar to file the event in
 */
export function replyControls(row, { occurrence = '', calendar = null } = {}) {
  const box = el('div', { class: 'yi-reply' });
  if (isCancelled(row)) return box;

  let scope = occurrence && row.dates?.[occurrence] ? occurrence : '';
  const status = () => (scope && row.dates?.[scope]) || row.status;

  const note = el('input', {
    class: 'text-input yi-note', type: 'text', maxlength: 240, value: row.note || '', enterkeyhint: 'send',
    placeholder: t('invite.message'), 'aria-label': t('invite.message'),
  });
  const send = el('button', { type: 'button', class: 'btn', hidden: true }, t('invite.sendMessage'));
  const answers = el('div', { class: 'yi-answers', role: 'group', 'aria-label': t('invite.question') });

  async function answer(next) {
    const controls = box.querySelectorAll('button, input');
    for (const control of controls) control.disabled = true;
    try {
      await replyMail(row, next, { occurrence: scope, note: note.value.trim(), calendar: calendar?.() });
      toast(t('invite.saved'), 'success');
    } catch {
      toast(t('invite.error'), 'error');
    }
    for (const control of controls) control.disabled = false;
    paint();
  }

  function paint() {
    for (const button of answers.children) button.setAttribute('aria-pressed', String(button.dataset.reply === status()));
    send.hidden = !status() || note.value.trim() === (row.note || '');
    for (const choice of box.querySelectorAll('[data-scope]')) choice.setAttribute('aria-pressed', String(choice.dataset.scope === scope));
  }

  for (const value of responseStatuses) {
    answers.append(el('button', { type: 'button', class: 'btn', 'data-reply': value, onclick: () => answer(value) }, t('invite.' + value)));
  }
  note.addEventListener('input', paint);
  note.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || send.hidden) return;
    e.preventDefault();
    answer(status());
  });
  send.addEventListener('click', () => answer(status()));

  if (occurrence) {
    box.append(el('div', { class: 'yi-scope', role: 'group', 'aria-label': t('invite.scope') },
      ...[['', 'invite.all'], [occurrence, 'invite.one']].map(([value, key]) =>
        el('button', { type: 'button', 'data-scope': value, onclick: () => { scope = value; paint(); } }, t(key)))));
  }
  box.append(answers, el('div', { class: 'yi-note-row' }, note, send));
  paint();
  return box;
}

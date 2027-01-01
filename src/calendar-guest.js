import { escapeHtml as esc, escapeAttr } from './core.js';
import { t, getLocale } from './i18n/index.js';
import { YANTA_CLOUD_BASE_URL } from './cloud/cloud-api.js';
import { generateShareKeyString, parseShareKeyFromLocationHash, encryptSharePayload, decryptSharePayload } from './public-share/public-share-crypto.js';
import { exportEventsAsIcs, googleCalendarEventUrl, outlookCalendarEventUrl } from './calendar-ics.js';
import { guestEvent, responseStatuses } from './calendar-participation.js';

export async function mountGuest(id) {
  const root = document.createElement('main');
  root.className = 'cal-guest';
  document.body.replaceChildren(root);
  document.body.classList.add('cal-guest-page');
  const url = YANTA_CLOUD_BASE_URL + '/api/calendar-invites/guest/' + id;
  try {
    const key = parseShareKeyFromLocationHash();
    const res = await fetch(url, { credentials: 'omit', cache: 'no-store' });
    if (!res.ok) throw new Error();
    const { event, personal } = await decryptSharePayload(key, (await res.json()).payload);
    const ev = guestEvent(event);
    const format = value => ev.allDay
      ? new Date(String(value).slice(0, 10) + 'T12:00:00').toLocaleDateString(getLocale(), { dateStyle: 'medium' })
      : new Date(value).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'short' });
    let actor = generateShareKeyString();
    const actorKey = 'yanta.invite.' + id;
    try {
      actor = localStorage.getItem(actorKey) || actor;
      localStorage.setItem(actorKey, actor);
    } catch { /* The same tab can still revise its answer. */ }
    const providers = [['Google Calendar', googleCalendarEventUrl(ev)], ['Outlook', outlookCalendarEventUrl(ev)],
      ['Office 365', outlookCalendarEventUrl(ev, { office: true })]];
    root.innerHTML = `<strong>YANTA</strong>
      <h1>${esc(ev.title)}</h1>
      <p>${esc(format(ev.start))}${ev.end && ev.end !== ev.start ? ' – ' + esc(format(ev.end)) : ''}
      ${ev.recurrence ? ' · ' + esc(t('invite.repeats')) : ''}${ev.allDay ? '' : '<br>' + esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}</p>
      <p>${esc(ev.location || '')}</p><p>${esc(ev.description || '')}</p>
      ${ev.status === 'cancelled' ? esc(t('invite.cancelled')) : `
      <form>
        <strong>${esc(t('invite.question'))}</strong>
        ${personal ? '' : `<label>${esc(t('invite.name'))}<input class="text-input" name="guest" maxlength="80" required></label>`}
        <label>${esc(t('invite.message'))}<textarea class="text-input" name="message" rows="2" maxlength="240"></textarea></label>
        <div class="yi-answers">${responseStatuses.map(s => `<button class="btn" value="${s}">${esc(t('invite.' + s))}</button>`).join('')}</div>
        <output role="status"></output>
      </form>
      <div class="yi-answers">${providers.map(([name, href]) => `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">${name}</a>`).join('')}
        <button class="btn" data-ics>ICS</button></div>`}`;
    root.querySelector('[data-ics]')?.addEventListener('click', () => exportEventsAsIcs([{ ...ev, id }]));
    const form = root.querySelector('form');
    if (!form) return;
    form.onsubmit = async e => {
      e.preventDefault();
      const status = e.submitter?.value;
      const name = form.elements.guest?.value.trim();
      if (!responseStatuses.includes(status) || (!personal && !name)) return;
      const buttons = form.querySelectorAll('button');
      const output = form.querySelector('output');
      for (const b of buttons) b.disabled = true;
      try {
        const payload = await encryptSharePayload(key, { name, status, message: form.elements.message.value.trim() });
        const result = await fetch(url, {
          method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actor, payload }),
        });
        if (!result.ok) throw new Error();
        output.textContent = t('invite.saved');
        for (const b of buttons) b.setAttribute('aria-pressed', String(b.value === status));
      } catch { output.textContent = t('invite.error'); }
      finally { for (const b of buttons) b.disabled = false; }
    };
  } catch { root.textContent = t('invite.unavailable'); }
}

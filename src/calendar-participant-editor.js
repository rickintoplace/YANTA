import { accountUri, ownAccount } from './calendar-account.js';
import { loadingContacts, mailCandidates, lookupAccount, mailFor } from './calendar-mail.js';
import { defaultOrganizer } from './calendar-participation.js';
import { escapeHtml as esc, escapeAttr, lucide, store, toast, state } from './core.js';
import { t } from './i18n/index.js';
import { openSurface } from './ui/surface.js';
import { spaceParticipants } from './spaces/space-people.js';
import { peekOwnIdentity, hydrateOwnIdentity } from './spaces/space-identity.js';
import { eventSpaceId } from './spaces/event-author.js';
import { generateShareKeyString } from './public-share/public-share-crypto.js';
import { participantsFor, responseStatuses, personId, masterId } from './calendar-participation.js';
import { memberUri, isSelf, respond, guestLinks, inviteUrl, createGuestLink, revokeGuestLink } from './calendar-invites.js';

function replyButtons(ev) {
  const mail = mailFor(ev);
  if (ev.status === 'cancelled' || (!mail && (!ev.rsvpKey || ev.attendees?.some(ownAccount))) || !ev.attendees?.some(isSelf)) return '';
  const mine = participantsFor(ev).find(isSelf);
  return `<div class="cal-reply">
    ${ev.occurrenceKey && !mail ? `<select class="text-input" aria-label="${esc(t('invite.scope'))}">
      <option value="one">${esc(t('invite.one'))}</option><option value="all">${esc(t('invite.all'))}</option>
    </select>` : ''}
    ${responseStatuses.map(s => `<button type="button" class="btn" aria-pressed="${mine.status === s}" data-reply="${s}">${esc(t('calendar.participants.status.' + s))}</button>`).join('')}
  </div>`;
}

function bindReplies(host, ev, render) {
  for (const button of host.querySelectorAll('[data-reply]')) {
    button.onclick = async () => {
      const occurrence = host.querySelector('select')?.value === 'one' ? ev.occurrenceKey : '';
      for (const b of host.querySelectorAll('[data-reply]')) b.disabled = true;
      try {
        await respond(ev, button.dataset.reply, occurrence);
        toast(t('invite.saved'), 'success');
      } catch { toast(t('invite.error'), 'error'); }
      render();
    };
  }
}

function roster(ev, editable, hideOrganizer) {
  const organizer = ev.organizer;
  const people = participantsFor(ev);
  const rows = [hideOrganizer ? null : organizer, ...people.filter(p => personId(p) !== personId(organizer))].filter(Boolean);
  return rows.map(p => {
    const index = ev.attendees?.findIndex(a => personId(a) === personId(p)) ?? -1;
    const label = isSelf(p) ? t('invite.me') : p.name || p.email || p.uri;
    const status = p.status || 'pending';
    return `<li class="yanta-cal-participant" data-status="${escapeAttr(status)}">
      <span class="yanta-cal-participant-dot"></span>
      <span class="yanta-cal-participant-name">${esc(label)}
      ${p === organizer ? `<em>${esc(t('calendar.participants.organizer'))}</em>` : ''}
      ${p.guest ? `<em>${esc(t('invite.guest'))}</em>` : ''}
      ${p.message ? `<small>${esc(p.message)}</small>` : ''}</span>
      <span class="yanta-cal-participant-status">${p === organizer && status === 'pending' ? '' : esc(t('calendar.participants.status.' + status))}</span>
      ${editable && index >= 0 && p !== organizer ? `<button type="button" class="icon-btn" data-remove-person="${index}" aria-label="${escapeAttr(t('invite.remove') + ' ' + label)}">${lucide('x', 14)}</button>` : ''}
    </li>`;
  }).join('');
}

export function mountParticipants(host, event, { category, creating = false, readOnly = false, suggested = [] } = {}) {
  const ev = { ...event, attendees: [...(event.attendees || [])] };
  host.dataset.inviteEvent = masterId(event);
  const autoSelf = creating && !event.organizer && !event.externalUid && !ev.attendees.length;
  const originalSpace = eventSpaceId(event);
  let candidates = [];
  let version = 0;
  let share = false;
  let guestAddress = '';
  let name = '';
  let myMatrixId = '';
  const requests = new Set((Array.isArray(suggested) ? suggested : []).map(s => String(s).trim().toLowerCase()).filter(Boolean));
  let picker = null;
  let previousSpace = originalSpace;
  const self = () => defaultOrganizer(name, myMatrixId || peekOwnIdentity());
  if (autoSelf) ev.organizer = self();

  function render() {
    const ownOrganizer = autoSelf || isSelf(ev.organizer) ||
      (myMatrixId && ev.organizer?.uri === memberUri(myMatrixId)) ||
      (ev.organizer?.uri === 'urn:yanta:local' && !ev.spaceId);
    const showSelf = !readOnly && (ownOrganizer || (!ev.organizer && !ev.attendees.some(isSelf)));
    const canInvite = !readOnly && (!ev.organizer?.uri?.startsWith('yanta:') || ownOrganizer);
    const rows = roster(ev, canInvite, showSelf);
    const people = participantsFor(ev);
    const summary = ['accepted', 'declined', 'tentative', 'pending'].map(status => {
      const count = people.filter(p => p.status === status).length;
      return count ? t('calendar.participants.count.' + status, { count }) : '';
    }).filter(Boolean).join(' · ');
    if (!rows && readOnly) return;
    host.innerHTML = `<div class="yanta-cal-participants">
      <div class="yanta-cal-participants-head" role="group" aria-label="${escapeAttr(t('calendar.participants.title'))}">
        <strong>${lucide('users', 15)} ${esc(t('calendar.participants.title'))}</strong>
        ${showSelf ? `<label class="cal-attending"><input type="checkbox" data-self ${ev.organizer?.status === 'accepted' ? 'checked' : ''}><span>${esc(t('invite.me'))}</span></label>` : ''}
        ${!canInvite ? '' : `<button type="button" class="btn" data-expand aria-haspopup="dialog">${lucide('plus', 14)} ${esc(t('invite.add'))}</button>`}
      </div>
      ${summary && people.length > 1 ? `<small>${esc(summary)}</small>` : ''}
      ${rows ? `<ul>${rows}</ul>` : ''}
      ${replyButtons(ev)}
      ${requests.size ? `<small>${esc([...requests].join(', '))} · ${esc(t('invite.unmatched'))}</small>` : ''}
      ${share ? `<label class="cal-attending"><input type="checkbox" data-guests checked><span>${esc(t('invite.after'))}</span></label>` : ''}
      ${guestLinks(ev).length ? `<button type="button" class="btn" data-manage>${esc(t('invite.manage'))}</button>` : ''}
    </div>`;
    bindReplies(host, ev, render);
    host.querySelector('[data-expand]')?.addEventListener('click', openPicker);
    host.querySelector('[data-self]')?.addEventListener('change', e => {
      ev.organizer = { ...(ev.organizer || self()), status: e.target.checked ? 'accepted' : 'declined' };
    });
    host.querySelector('[data-guests]')?.addEventListener('change', () => { share = false; render(); });
    host.querySelector('[data-manage]')?.addEventListener('click', () => showGuestLinks(state.calendarEvents.get(masterId(event)) || event, render));
    for (const b of host.querySelectorAll('[data-remove-person]')) b.onclick = () => {
      ev.attendees.splice(Number(b.dataset.removePerson), 1);
      render();
    };
  }

  function openPicker() {
    if (picker) return;
    picker = openSurface({
      title: t('invite.add'), width: 460, footer: true, className: 'cal-invite-picker', historyId: 'calendar-invite-picker',
      onClose: () => { picker = null; },
    });
    const { body, foot } = picker;
    body.innerHTML = `<div class="cal-invite-options">
      <input type="search" class="text-input" data-person-search placeholder="${escapeAttr(t('invite.search'))}" aria-label="${escapeAttr(t('invite.search'))}">
      <button type="button" class="btn" data-lookup hidden></button>
      <small data-contact-loading role="status" hidden>${esc(t('invite.loading'))}</small>
      <div data-members></div>
      <small data-guest-info>${esc(t('invite.privacy'))}</small>
      <label class="cal-attending" data-guest-choice><input type="checkbox" data-guests ${share ? 'checked' : ''}><span>${esc(t('invite.after'))}</span></label>
    </div>`;
    foot.innerHTML = `<span class="ys-grow"></span><button type="button" class="btn" data-cancel>${esc(t('common.cancel'))}</button>
      <button type="button" class="btn primary" data-done>${esc(t('common.done'))}</button>`;
    const search = body.querySelector('[data-person-search]');
    const lookup = body.querySelector('[data-lookup]');
    lookup.onclick = async () => {
      lookup.disabled = true;
      try {
        const id = await lookupAccount(search.value.trim().toLowerCase().replace(/^@/, ''));
        await update();
        const option = [...body.querySelectorAll('[data-add-person]')].find(input => input.value === ('yanta:' + id).toLowerCase());
        if (option) option.checked = true;
      } catch { toast(t('invite.notFound'), 'error'); }
      finally { lookup.disabled = false; }
    };
    search.onkeydown = e => {
      if (e.key === 'Enter' && !lookup.hidden) { e.preventDefault(); lookup.click(); }
    };
    search.oninput = () => {
      const term = search.value.trim().toLowerCase();
      for (const row of body.querySelectorAll('[data-person]')) {
        row.hidden = !row.textContent.toLowerCase().includes(term) && !row.dataset.person.toLowerCase().includes(term);
      }
      for (const group of body.querySelectorAll('[data-group]')) group.hidden = !group.querySelector('[data-person]:not([hidden])');
      lookup.hidden = !accountUri() || !/^@?[a-z0-9._=-]{1,64}$/.test(term) || candidates.some(p => p.matrix?.split(':')[0].toLowerCase() === '@' + term.replace(/^@/, ''));
      lookup.textContent = t('invite.lookup') + ' @' + term.replace(/^@/, '');
    };
    foot.querySelector('[data-cancel]').onclick = () => picker.close();
    foot.querySelector('[data-done]').onclick = () => {
      const selected = new Set([...body.querySelectorAll('[data-add-person]:checked')].map(input => input.value));
      ev.attendees = ev.attendees.filter(p => {
        const match = candidates.find(c => personId(c) === personId(p) || (c.matrix && memberUri(c.matrix) === p.uri));
        return !match || (personId(match) === personId(p) && selected.has(personId(p)));
      });
      for (const person of candidates) {
        if (!selected.has(personId(person)) || ev.attendees.some(p => personId(p) === personId(person))) continue;
        if (!ev.organizer) ev.organizer = self();
        ev.attendees.push(person);
      }
      const text = search.value.trim();
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text) && !body.querySelector('[data-person]:not([hidden])')) {
        guestAddress = text;
        body.querySelector('[data-guests]').checked = true;
      }
      share = body.querySelector('[data-guest-choice]').hidden || body.querySelector('[data-guests]').checked;
      picker.close();
      render();
      host.querySelector('[data-expand]')?.focus({ preventScroll: true });
    };
    renderChoices();
  }

  function renderChoices() {
    if (!picker) return;
    const search = picker.body.querySelector('[data-person-search]');
    const list = picker.body.querySelector('[data-members]');
    const checked = new Map([...list.querySelectorAll('input')].map(el => [el.value, el.checked]));
    const options = candidates.filter(p => personId(ev.organizer) !== personId(p));
    const loading = loadingContacts() && !options.length;
    picker.body.querySelector('[data-contact-loading]').hidden = !loading;
    const guestsOnly = !loading && !accountUri() && options.length === 0;
    picker.body.querySelector('[data-guest-choice]').hidden = guestsOnly;
    picker.body.querySelector('[data-guest-info]').hidden = !guestsOnly;
    picker.setTitle(guestsOnly ? t('invite.after') : t('invite.add'));
    picker.foot.querySelector('[data-done]').textContent = guestsOnly ? t('common.continue') : t('common.done');
    search.hidden = !loading && !accountUri() && options.length <= 4;
    if (search.hidden) search.value = '';
    list.hidden = !options.length;
    list.innerHTML = ['members', 'spaces', 'chats', 'recent'].map(group => {
      const entries = options.filter(p => (p.group || 'members') === group);
      if (!entries.length) return '';
      return `<div data-group><small>${esc(t('invite.' + group))}</small>${entries.map(p => {
        const key = personId(p);
        const selected = checked.get(key) ?? ev.attendees.some(a => personId(a) === key || (p.matrix && memberUri(p.matrix) === a.uri));
        return `<label class="cal-attending" data-person="${escapeAttr(p.localEmail || '')}"><input type="checkbox" data-add-person value="${escapeAttr(key)}" ${selected ? 'checked' : ''}><span>${esc(p.name)}${p.matrix && p.name !== p.matrix.split(':')[0] ? ' · ' + esc(p.matrix.split(':')[0]) : ''}
        ${p.ready === false ? `<small>${esc(t('invite.waiting'))}</small>` : ''}</span></label>`;
      }).join('')}</div>`;
    }).join('');
    search.oninput();
  }

  async function update() {
    const revision = ++version;
    const space = category ? eventSpaceId({ categoryId: category.value }) : originalSpace;
    if (category && space !== previousSpace) {
      candidates = [];
      ev.attendees = ev.attendees.filter(p => !p.uri?.startsWith('matrix:'));
      ev.rsvpKey = undefined;
      previousSpace = space;
    }
    render();
    const [people, user] = await Promise.all([
      space ? spaceParticipants(space, { membersOnly: true }).catch(() => []) : [],
      store.settings.get('userName', '').catch(() => ''),
      hydrateOwnIdentity().catch(() => {}),
    ]);
    if (revision !== version) return;
    name = String(user || '');
    const me = people.find(p => p.isMe || p.ids.includes(peekOwnIdentity()));
    myMatrixId = me?.ids.find(id => id.startsWith('@')) || '';
    if (me?.name) name = me.name;
    if (autoSelf) ev.organizer = { ...self(), status: ev.organizer.status };
    const accounts = mailCandidates(space, people);
    candidates = people.filter(p => !p.isMe && !p.ids.includes(peekOwnIdentity())).map(p => {
      const id = p.ids.find(alias => alias.startsWith('@'));
      if (accounts.some(c => c.matrix === id)) return null;
      return id ? { uri: memberUri(id), name: p.name, status: 'pending', role: 'required', rsvp: true } : null;
    }).filter(Boolean);
    candidates.push(...accounts);
    for (const request of requests) {
      const matches = candidates.filter(p => [p.name, p.matrix?.split(':')[0], p.localEmail].some(s => s?.toLowerCase() === request));
      if (matches.length !== 1) continue;
      if (!ev.attendees.some(p => personId(p) === personId(matches[0]))) ev.attendees.push(matches[0]);
      requests.delete(request);
    }
    render();
    renderChoices();
  }

  category?.addEventListener('change', update);
  update();
  host.onrsvpchange = render;
  host.onpeoplechange = update;
  return {
    patch() {
      if (accountUri() && ev.attendees.some(p => p.uri?.startsWith('yanta:')) &&
          (!ev.organizer || autoSelf || isSelf(ev.organizer) || ev.organizer.uri === 'urn:yanta:local')) {
        ev.organizer = { ...(ev.organizer || self()), uri: accountUri() };
      }
      const internal = ev.attendees.some(p => p.uri?.startsWith('matrix:'));
      if (internal && !ev.rsvpKey) ev.rsvpKey = generateShareKeyString();
      return { attendees: ev.attendees, organizer: ev.organizer, rsvpKey: internal ? ev.rsvpKey : undefined };
    },
    inviteAfterSave: () => share,
    openInvites: saved => showGuestLinks(saved, null, true, guestAddress),
  };
}

for (const type of ['yanta-mail-contacts','yanta-space-people-changed']) window.addEventListener(type, () => {
  for (const host of document.querySelectorAll('[data-invite-event]')) {
    if (host.getClientRects().length) host.onpeoplechange?.();
  }
});

window.addEventListener('yanta-rsvp', ({ detail }) => {
  for (const host of document.querySelectorAll('[data-invite-event]')) {
    if (host.dataset.inviteEvent === detail.id) host.onrsvpchange?.();
  }
});

function showGuestLinks(ev, onClose, adoptHistory = false, address = '') {
  const surface = openSurface({ title: t('invite.manage'), width: 460, historyId: 'calendar-invites', onClose, adoptHistory });
  const host = surface.body;
  function render() {
    const links = guestLinks(ev);
    host.innerHTML = `<div class="cal-invite-options">
      <strong>${esc(ev.title)}${ev.recurrence ? ' · ' + esc(t('invite.all')) : ''}</strong><small>${esc(t('invite.privacy'))}</small>
      <form><input class="text-input" type="email" value="${escapeAttr(address)}" placeholder="${escapeAttr(t('invite.email'))}" aria-label="${escapeAttr(t('invite.email'))}" required>
      <button class="btn primary">${esc(t('invite.personal'))}</button></form>
      ${links.some(l => !l.email) ? '' : `<button class="btn" data-open-link>${esc(t('invite.open'))}</button>`}
      ${links.map((link, i) => `<section data-link="${i}">
        <strong>${esc(link.email || t('invite.open'))}</strong>
        <small>${esc(t('invite.until'))} ${esc(new Date(link.expires).toLocaleDateString())}</small>
        <div class="cal-reply">
          <button class="btn" data-copy>${esc(t('invite.copy'))}</button>
          ${link.email ? `<a class="btn" href="mailto:${encodeURIComponent(link.email)}?subject=${encodeURIComponent(ev.title)}&amp;body=${encodeURIComponent(inviteUrl(link))}">${esc(t('invite.mail'))}</a>` : ''}
          <button class="btn danger" data-revoke>${esc(t('invite.revoke'))}</button>
        </div></section>`).join('')}
    </div>`;
    async function run(work) {
      for (const b of host.querySelectorAll('button')) b.disabled = true;
      try { await work(); }
      catch { toast(t('invite.error'), 'error'); }
      render();
    }
    host.querySelector('form').onsubmit = e => {
      e.preventDefault();
      address = '';
      run(() => createGuestLink(ev, host.querySelector('input').value.trim().toLowerCase()));
    };
    host.querySelector('[data-open-link]')?.addEventListener('click', () => run(() => createGuestLink(ev)));
    for (const row of host.querySelectorAll('[data-link]')) {
      const link = links[row.dataset.link];
      row.querySelector('[data-copy]').onclick = () => run(async () => {
        await navigator.clipboard.writeText(inviteUrl(link));
        toast(t('invite.copied'), 'success');
      });
      row.querySelector('[data-revoke]').onclick = () => run(() => revokeGuestLink(link));
    }
  }
  render();
}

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
  if (!ev.rsvpKey || !ev.attendees?.some(isSelf)) return '';
  const mine = participantsFor(ev).find(isSelf);
  return `<div class="cal-reply">
    ${ev.occurrenceKey ? `<select class="text-input" aria-label="${esc(t('invite.scope'))}">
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

function roster(ev, editable) {
  const organizer = ev.organizer;
  const people = participantsFor(ev);
  const rows = [organizer, ...people.filter(p => personId(p) !== personId(organizer))].filter(Boolean);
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
  let autoSelf = creating && !event.organizer && !event.externalUid && !ev.attendees.length;
  const originalSpace = eventSpaceId(event);
  let candidates = [];
  let version = 0;
  let share = false;
  let name = '';
  let myMatrixId = '';
  const requests = new Set((Array.isArray(suggested) ? suggested : []).map(s => String(s).trim().toLowerCase()).filter(Boolean));
  let expanded = requests.size > 0;
  let previousSpace = originalSpace;
  const self = () => defaultOrganizer(name, myMatrixId || peekOwnIdentity());
  if (autoSelf) ev.organizer = self();

  function render() {
    const rows = roster(ev, !readOnly);
    const people = participantsFor(ev);
    const summary = ['accepted', 'declined', 'tentative', 'pending'].map(status => {
      const count = people.filter(p => p.status === status).length;
      return count ? t('calendar.participants.count.' + status, { count }) : '';
    }).filter(Boolean).join(' · ');
    if (!rows && readOnly) return;
    const available = candidates.filter(p => !ev.attendees.some(a => personId(a) === personId(p)) && personId(ev.organizer) !== personId(p));
    host.innerHTML = `<div class="yanta-cal-participants">
      <div class="yanta-cal-participants-head">
        <strong>${lucide('users', 15)} ${esc(t('calendar.participants.title'))}</strong>
        ${readOnly ? '' : `<button type="button" class="btn" data-expand aria-expanded="${expanded}">${lucide(expanded ? 'minus' : 'plus', 14)} ${esc(t('invite.add'))}</button>`}
      </div>
      ${summary ? `<small>${esc(summary)}</small>` : ''}
      <ul>${rows}</ul>
      ${replyButtons(ev)}
      ${expanded ? `<div class="cal-invite-options">
        ${requests.size ? `<small>${esc([...requests].join(', '))} · ${esc(t('invite.unmatched'))}</small>` : ''}
        ${available.length > 4 ? `<input type="search" class="text-input" data-person-search placeholder="${escapeAttr(t('invite.search'))}" aria-label="${escapeAttr(t('invite.search'))}">` : ''}
        ${available.map((p, i) => `<button type="button" class="btn" data-add-person="${i}">${lucide('plus', 14)} ${esc(p.name)}</button>`).join('')}
        ${!ev.organizer || autoSelf || isSelf(ev.organizer) || ev.organizer.uri === 'urn:yanta:local' && !ev.spaceId
          ? `<label class="switch yanta-calendar-switch"><input type="checkbox" data-self ${ev.organizer?.status === 'accepted' ? 'checked' : ''}><span>${esc(t('invite.attending'))}</span></label>` : ''}
        <label class="switch yanta-calendar-switch"><input type="checkbox" data-guests ${share ? 'checked' : ''}><span>${esc(t('invite.after'))}</span></label>
      </div>` : ''}
      ${guestLinks(ev).length ? `<button type="button" class="btn" data-manage>${esc(t('invite.manage'))}</button>` : ''}
    </div>`;
    bindReplies(host, ev, render);
    host.querySelector('[data-person-search]')?.addEventListener('input', e => {
      const term = e.target.value.trim().toLowerCase();
      for (const button of host.querySelectorAll('[data-add-person]')) {
        button.hidden = !button.textContent.toLowerCase().includes(term);
      }
    });
    host.querySelector('[data-expand]')?.addEventListener('click', () => { expanded = !expanded; render(); });
    host.querySelector('[data-self]')?.addEventListener('change', e => {
      autoSelf = false;
      ev.organizer = { ...(ev.organizer || self()), status: e.target.checked ? 'accepted' : 'declined' };
      render();
    });
    host.querySelector('[data-guests]')?.addEventListener('change', e => { share = e.target.checked; });
    host.querySelector('[data-manage]')?.addEventListener('click', () => showGuestLinks(state.calendarEvents.get(masterId(event)) || event, render));
    for (const b of host.querySelectorAll('[data-add-person]')) b.onclick = () => {
      if (!ev.organizer) ev.organizer = self();
      ev.attendees.push(available[Number(b.dataset.addPerson)]);
      render();
    };
    for (const b of host.querySelectorAll('[data-remove-person]')) b.onclick = () => {
      ev.attendees.splice(Number(b.dataset.removePerson), 1);
      render();
    };
  }

  async function update() {
    const revision = ++version;
    const space = category ? eventSpaceId({ categoryId: category.value }) : originalSpace;
    candidates = [];
    if (category && space !== previousSpace) {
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
    if (autoSelf) ev.organizer = self();
    candidates = people.filter(p => !p.isMe && !p.ids.includes(peekOwnIdentity())).map(p => {
      const id = p.ids.find(alias => alias.startsWith('@'));
      return id ? { uri: memberUri(id), name: p.name, status: 'pending', role: 'required', rsvp: true } : null;
    }).filter(Boolean);
    for (const request of requests) {
      const matches = candidates.filter(p => p.name.toLowerCase() === request);
      if (matches.length !== 1) continue;
      if (!ev.attendees.some(p => personId(p) === personId(matches[0]))) ev.attendees.push(matches[0]);
      requests.delete(request);
    }
    render();
  }

  category?.addEventListener('change', update);
  update();
  host.onrsvpchange = render;
  host.onpeoplechange = update;
  return {
    patch() {
      const internal = ev.attendees.some(p => p.uri?.startsWith('matrix:'));
      if (internal && !ev.rsvpKey) ev.rsvpKey = generateShareKeyString();
      return { attendees: ev.attendees, organizer: ev.organizer, rsvpKey: internal ? ev.rsvpKey : undefined };
    },
    inviteAfterSave: () => share,
    openInvites: saved => showGuestLinks(saved, null, true),
  };
}

window.addEventListener('yanta-space-people-changed', () => {
  for (const host of document.querySelectorAll('[data-invite-event]')) {
    if (host.getClientRects().length) host.onpeoplechange?.();
  }
});

window.addEventListener('yanta-rsvp', ({ detail }) => {
  for (const host of document.querySelectorAll('[data-invite-event]')) {
    if (host.dataset.inviteEvent === detail.id) host.onrsvpchange?.();
  }
});

function showGuestLinks(ev, onClose, adoptHistory = false) {
  const surface = openSurface({ title: t('invite.manage'), width: 460, historyId: 'calendar-invites', onClose, adoptHistory });
  const host = surface.body;
  function render() {
    const links = guestLinks(ev);
    host.innerHTML = `<div class="cal-invite-options">
      <strong>${esc(ev.title)}${ev.recurrence ? ' · ' + esc(t('invite.all')) : ''}</strong><small>${esc(t('invite.privacy'))}</small>
      <form><input class="text-input" type="email" placeholder="${escapeAttr(t('invite.email'))}" aria-label="${escapeAttr(t('invite.email'))}" required>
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

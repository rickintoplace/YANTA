// ============================================================
// YANTA calendar — people of an event
//
// In the editor one field ("Invite people"), and below it whoever is
// invited. Nothing else until there is somebody: an appointment of my own
// needs no list with only me on it. In the look at an event the same list,
// read-only, with my answer on top when I was invited.
// ============================================================

import { el, lucide, state } from './core.js';
import { t } from './i18n/index.js';
import { accountUri, addressOfPerson, isEmail } from './inbox/account.js';
import { findSent, inboxReady, isWaiting, signedIn } from './inbox/inbox.js';
import { mountPersonInput } from './inbox/person-input.js';
import { inviteCandidates, mailFor, personForEmail, personName } from './calendar-mail.js';
import { defaultOrganizer, isSelf, masterId, participantsFor, personId, responseStatuses } from './calendar-participation.js';
import { guestLinks } from './calendar-invites.js';
import { openInviteLinks } from './calendar-invite-sheet.js';
import { replyControls } from './calendar-reply.js';
import { renderPersonAvatar } from './spaces/people-avatars.js';
import { eventSpaceId } from './spaces/event-author.js';

const samePerson = (a, b) => personId(a) === personId(b) ||
  (!!addressOfPerson(a) && (addressOfPerson(a) === b.email || addressOfPerson(b) === a.email));

/**
 * @param category  the calendar select of the editor; people who already see
 *                  that calendar are suggested first
 * @param creating  a new event: I am the organiser
 * @param suggested names or addresses the assistant was asked to invite
 * @param save      () => void — saves the event (for the link button)
 */
export function mountParticipants(host, event, { category, creating = false, readOnly = false, suggested = [], save = null } = {}) {
  const ev = { ...event, attendees: [...(event.attendees || [])] };
  host.dataset.inviteEvent = masterId(event);

  const requests = new Set((Array.isArray(suggested) ? suggested : []).map(s => String(s).trim().toLowerCase()).filter(Boolean));
  const added = new Set(); // uris invited here; only these get a first invitation
  let linkWanted = false;
  let status = 'accepted';

  const fresh = creating && !event.organizer && !event.externalUid && !ev.attendees.length;
  const organizerIsMe = () => !ev.organizer || isSelf(ev.organizer) || (ev.organizer.uri === 'urn:yanta:local' && !ev.spaceId);
  const mayInvite = !readOnly && organizerIsMe();
  const me = () => ({ ...defaultOrganizer(), status });
  if (!fresh && ev.organizer && organizerIsMe()) status = ev.organizer.status === 'declined' ? 'declined' : 'accepted';

  const field = el('div', { class: 'yi-person-input' });
  const unmatched = el('div', { class: 'yi-hint', hidden: true });
  const list = el('ul', { class: 'yi-people' });
  const answer = el('div');
  const root = el('section', { class: 'yi', 'aria-label': t('invite.people') });

  const taken = person => isSelf(person) || ev.attendees.some(other => samePerson(other, person));
  const input = mayInvite && mountPersonInput(field, {
    candidates: () => inviteCandidates(eventSpaceId(category ? { categoryId: category.value } : event)),
    resolve: personForEmail,
    taken,
    onAdd: person => {
      invite(person);
      render();
    },
  });

  function invite({ uri, name }) {
    ev.attendees.push({ uri, name, status: 'pending', role: 'required', rsvp: true });
    added.add(uri);
  }

  function statusText(person) {
    const address = addressOfPerson(person);
    if (responseStatuses.includes(person.status)) return t('invite.state.' + person.status);
    if (!mayInvite) return organizerIsMe() ? t('invite.state.pending') : '';
    if (added.has(person.uri)) return t('invite.state.new');
    if (address && isWaiting('event', masterId(event), address)) return t('invite.state.waiting');
    return t('invite.state.pending');
  }

  // People on the list nobody has written to yet: from a copied event, or
  // added by the assistant.
  const isUnsent = person => mayInvite && !event.externalUid && !added.has(person.uri) && !!addressOfPerson(person) &&
    person.status === 'pending' && !person.guest && signedIn() &&
    !findSent('event', masterId(event), addressOfPerson(person)) && !isWaiting('event', masterId(event), addressOfPerson(person));

  function personRow(person) {
    const name = personName(person);
    const address = addressOfPerson(person);
    const detail = person.message || (isEmail(address) && address !== name ? address : '') || (person.uri?.startsWith('guest:') ? t('invite.viaLink') : '');
    const row = el('li', { class: 'yi-person', 'data-status': person.status || 'pending' },
      renderPersonAvatar({ id: person.uri, name }),
      el('span', { class: 'yi-name' }, name, detail ? el('small', {}, detail) : ''));
    if (isUnsent(person)) {
      row.append(el('button', { type: 'button', class: 'ys-link', onclick: () => { added.add(person.uri); render(); } }, t('invite.add')));
    } else {
      row.append(el('span', { class: 'yi-state' }, statusText(person)));
    }
    const index = ev.attendees.findIndex(other => personId(other) === personId(person));
    if (mayInvite && index >= 0) {
      const remove = el('button', {
        type: 'button', class: 'icon-btn', 'aria-label': t('invite.remove', { name }), title: t('invite.remove', { name }),
        onclick: () => { added.delete(person.uri); ev.attendees.splice(index, 1); render(); },
      });
      remove.innerHTML = lucide('x', 14);
      row.append(remove);
    }
    return row;
  }

  function myRow() {
    if (!mayInvite) {
      const person = ev.organizer;
      return el('li', { class: 'yi-person', 'data-status': person.status || 'accepted' },
        renderPersonAvatar({ id: person.uri, name: isSelf(person) ? t('invite.me') : personName(person) }),
        el('span', { class: 'yi-name' }, isSelf(person) ? t('invite.me') : personName(person)), el('span', { class: 'yi-state' }, t('invite.organizer')));
    }
    const going = el('input', { type: 'checkbox', 'data-self': '', onchange: e => { status = e.target.checked ? 'accepted' : 'declined'; } });
    going.checked = status === 'accepted';
    return el('li', { class: 'yi-person' }, renderPersonAvatar({ id: accountUri() || 'me', name: t('invite.me') }),
      el('span', { class: 'yi-name' }, t('invite.me')), el('label', { class: 'yi-going' }, going, el('span', {}, t('invite.going'))));
  }

  const linkButton = el('button', {
    type: 'button', class: 'ys-link yi-link', onclick: () => {
      if (inboxReady() && !signedIn()) return input.focus();
      if (!creating) return openInviteLinks(state.calendarEvents.get(masterId(event)) || event, { onClose: render });
      linkWanted = true;
      save?.();
    },
  });

  function render() {
    const people = participantsFor({ ...event, ...ev }).filter(person => !isSelf(person) && personId(person) !== personId(ev.organizer));
    const organizerShown = ev.organizer ? people.length || !mayInvite : people.length;
    list.replaceChildren(...(organizerShown ? [myRow()] : []), ...people.map(personRow));
    list.hidden = !list.children.length;
    linkButton.innerHTML = lucide('link', 13);
    linkButton.append(t(!creating && guestLinks(event).length ? 'invite.link.manage' : 'invite.link.title'));
    unmatched.hidden = !requests.size;
    unmatched.textContent = requests.size ? t('invite.unmatched', { names: [...requests].join(', ') }) : '';

    const mail = mailFor(event);
    answer.replaceChildren(...(mail ? [el('strong', { class: 'yi-question' }, t('invite.question')),
      replyControls(mail, { occurrence: event.occurrenceKey || '' })] : []));

    root.replaceChildren(...(mail ? [answer] : []), ...(mayInvite ? [field, unmatched] : []), list, ...(mayInvite ? [linkButton] : []));
    if (mayInvite || mail || list.children.length) host.replaceChildren(root);
    else host.replaceChildren();
  }

  function matchRequests() {
    const known = requests.size ? inviteCandidates(eventSpaceId(event)) : [];
    for (const request of requests) {
      // The assistant only knows the part of an address before the @.
      const matches = known.filter(({ name, email }) => [name.toLowerCase(), email, String(email || name).split('@')[0].toLowerCase()].includes(request));
      const person = matches.length === 1 ? matches[0] : isEmail(request) ? personForEmail(request) : null;
      if (!person) continue;
      if (!taken(person)) invite(person);
      requests.delete(request);
    }
  }

  function update() {
    matchRequests();
    render();
    input?.refresh?.();
  }

  category?.addEventListener('change', () => input?.refresh?.());
  host.onpeoplechange = update;
  update();

  const unknown = () => ev.attendees.filter(person => added.has(person.uri) && isEmail(addressOfPerson(person)))
    .map(person => ({ name: personName(person), email: addressOfPerson(person) }));

  return {
    /** Takes over an address still in the field; false when it is none. */
    commit: () => !input || input.commit(),
    patch() {
      if (!mayInvite) return { attendees: ev.attendees, organizer: ev.organizer };
      const organizer = fresh || ev.attendees.length || ev.organizer ? { ...ev.organizer, ...me() } : undefined;
      return { attendees: ev.attendees, organizer };
    },
    /** The uris that get an invitation with this save. */
    invited: () => [...added],
    /** True when the link dialog should follow the save. */
    inviteAfterSave: () => linkWanted || (signedIn() && unknown().length > 0),
    openInvites: saved => openInviteLinks(saved, { people: linkWanted && !unknown().length ? [] : unknown(), adoptHistory: true }),
  };
}

function refreshEditors(matches = () => true) {
  for (const host of document.querySelectorAll('[data-invite-event]')) {
    // Not while somebody types a message or an address into it.
    if (host.getClientRects().length && matches(host) && !host.contains(document.activeElement)) host.onpeoplechange?.();
  }
}

if (typeof window !== 'undefined') {
  for (const type of ['yanta-contacts-changed', 'yanta-space-people-changed']) window.addEventListener(type, () => refreshEditors());
  window.addEventListener('yanta-rsvp', ({ detail }) => refreshEditors(host => host.dataset.inviteEvent === detail.id));
}

// ============================================================
// YANTA — share with people
//
// The first thing in the share dialog: a name or an address, what the
// person may do, done. Sharing starts by itself with the first person, and
// the list says where everybody stands.
// ============================================================

import { el, lucide, toast } from '../core.js';
import { t } from '../i18n/index.js';
import { yantaConfirm } from '../dialogs.js';
import { mountPersonInput } from '../inbox/person-input.js';
import { inviteCandidates, personForEmail } from '../calendar-mail.js';
import { addressOfPerson } from '../inbox/account.js';
import { peopleOfSpace, removePerson, setPersonRole, shareWithPerson } from '../spaces/space-invites.js';
import { renderPersonAvatar } from '../spaces/people-avatars.js';

function roleSelect(value, onChange = null) {
  const select = el('select', { class: 'text-input yi-role', 'aria-label': t('invite.share.role') },
    ...['read', 'write'].map(role => el('option', { value: role, selected: role === value }, t('invite.share.' + role))));
  if (onChange) select.addEventListener('change', () => onChange(select.value, select));
  return select;
}

const problem = error => {
  if (error?.status === 401) return t('publicShare.live.signIn');
  if (error?.response?.error === 'space_full') return t('invite.share.full');
  return t('invite.error');
};

/**
 * @param getSession  () => the running share, or null
 * @param start       () => Promise<session> — begins sharing
 * @param linkFor     (role) => url that works without an account
 */
export function mountSharePeople(host, { title, getSession, start, linkFor }) {
  let people = [];
  const field = el('div', { class: 'yi-person-input' });
  const role = roleSelect('write');
  const list = el('ul', { class: 'yi-people' });
  const note = el('p', { class: 'yi-text', hidden: true });
  host.replaceChildren(el('section', { class: 'yi yi-share' }, el('div', { class: 'yi-share-row' }, field, role), list, note));

  const input = mountPersonInput(field, {
    candidates: () => inviteCandidates(getSession()?.spaceId || ''),
    resolve: personForEmail,
    taken: person => people.some(other => other.status !== 'declined' && (other.userId === addressOfPerson(person) || other.to === addressOfPerson(person) || (!!other.email && other.email === person.email))),
    async onAdd(person) {
      field.toggleAttribute('inert', true);
      try {
        const session = getSession() || await start();
        await shareWithPerson(session.spaceId, { to: addressOfPerson(person), name: person.name, role: role.value });
        toast(t('invite.share.sent', { name: person.name }), 'success');
      } catch (error) {
        console.error(error);
        toast(problem(error), 'error');
      }
      field.toggleAttribute('inert', false);
      await refresh();
    },
  });

  async function change(work) {
    host.toggleAttribute('inert', true);
    try { await work(); } catch (error) {
      console.error(error);
      toast(problem(error), 'error');
    }
    host.toggleAttribute('inert', false);
    await refresh();
  }

  async function sendLink(person) {
    const url = linkFor(person.role);
    if (navigator.share) return navigator.share({ title, url }).catch(() => {});
    await navigator.clipboard.writeText(url);
    return toast(t('invite.copied'), 'success');
  }

  function row(person) {
    const spaceId = getSession().spaceId;
    const waiting = person.status !== 'joined';
    const remove = el('button', {
      type: 'button', class: 'icon-btn', title: t('invite.remove', { name: person.name }), 'aria-label': t('invite.remove', { name: person.name }),
      onclick: async () => {
        if (!waiting && !await yantaConfirm({
          title: t('invite.share.removeTitle', { name: person.name }), message: t('invite.share.removeMessage'),
          confirmLabel: t('invite.share.remove'), cancelLabel: t('common.cancel'), danger: true, icon: 'user-x',
        })) return;
        change(() => removePerson(spaceId, person));
      },
    });
    remove.innerHTML = lucide('x', 14);
    const state = person.status === 'pending' ? t('invite.state.pending') : person.status === 'declined' ? t('invite.state.declined') : '';
    return el('li', { class: 'yi-person', 'data-status': person.status === 'joined' ? 'accepted' : person.status },
      renderPersonAvatar({ id: person.userId || person.to, name: person.name }),
      el('span', { class: 'yi-name' }, person.name, state || (person.email && person.email !== person.name) ? el('small', {}, state || person.email) : ''),
      // Somebody who does not use YANTA needs the link.
      person.status === 'pending' && person.email ? el('button', { type: 'button', class: 'ys-link', onclick: () => sendLink(person).catch(() => {}) }, t('invite.share.sendLink')) : '',
      person.status === 'declined' ? '' : roleSelect(person.role, next => change(() => setPersonRole(spaceId, person, next))),
      remove);
  }

  async function refresh() {
    const session = getSession();
    if (!session || !host.isConnected) return;
    try {
      people = await peopleOfSpace(session.spaceId);
    } catch (error) {
      console.warn('[YANTA Share] people unavailable', error);
      note.hidden = false;
      note.textContent = t('invite.share.loadFailed');
      return;
    }
    list.replaceChildren(...people.map(row));
    const pending = people.some(person => person.status === 'pending' && person.email);
    note.hidden = !pending;
    note.textContent = pending ? t('invite.share.pendingHint') : '';
    input.refresh();
  }

  refresh();
  return { refresh };
}

// ============================================================
// YANTA — naming a person
//
// One text field for everybody: it suggests people I already share
// something with, and takes any e-mail address. Used wherever somebody is
// invited (event editor, share dialog).
//
// It never says whether an address has a YANTA account. Nobody could know
// that without the server telling strangers who uses YANTA.
// ============================================================

import { el, lucide } from '../core.js';
import { t } from '../i18n/index.js';
import { renderPersonAvatar } from '../spaces/people-avatars.js';
import { accountEmail, isEmail } from './account.js';
import { inboxReady, signedIn } from './inbox.js';

const MAX_SUGGESTIONS = 6;
let count = 0;

/**
 * @param candidates () => [{ uri, name, email }], most relevant first
 * @param resolve    (email) => person for a typed address
 * @param taken      (person) => boolean — already on the list
 * @param onAdd      (person) => void | Promise
 */
export function mountPersonInput(host, { candidates, resolve, taken, onAdd }) {
  const listId = 'yi-people-' + (++count);
  const input = el('input', {
    class: 'text-input yi-input', type: 'text', inputmode: 'email', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    enterkeyhint: 'done', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': listId,
    placeholder: t('invite.placeholder'), 'aria-label': t('invite.placeholder'),
  });
  const icon = el('span', { class: 'yi-input-icon', 'aria-hidden': 'true' });
  icon.innerHTML = lucide('user-plus', 15);
  const list = el('ul', { class: 'yi-suggestions', id: listId, role: 'listbox', hidden: true });
  const hint = el('div', { class: 'yi-hint', role: 'status', hidden: true });
  host.replaceChildren(el('div', { class: 'yi-field' }, icon, input, list), hint);

  let options = [];
  let active = -1;

  const say = (...content) => {
    hint.replaceChildren(...content);
    hint.hidden = !content.length;
  };

  const needsAccount = () => inboxReady() && !signedIn();
  const askToSignIn = () => say(t('invite.signIn'), ' ', el('button', {
    type: 'button', class: 'ys-link',
    onclick: async () => (await import('../sync2/yanta-cloud-setup-ui.js')).openYantaCloudSetup(),
  }, t('invite.signInAction')));

  function close() {
    list.hidden = true;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function matches() {
    const term = input.value.trim().toLowerCase();
    const found = candidates().filter(person => !taken(person) &&
      (!term || person.name.toLowerCase().includes(term) || person.email?.includes(term))).slice(0, MAX_SUGGESTIONS);
    if (isEmail(term) && term !== accountEmail() && !found.some(person => person.email === term)) {
      const person = { ...resolve(term), email: term };
      if (!taken(person)) found.unshift({ ...person, typed: true });
    }
    return found;
  }

  function highlight(index) {
    active = index;
    [...list.children].forEach((row, i) => row.setAttribute('aria-selected', String(i === index)));
    if (index < 0) input.removeAttribute('aria-activedescendant');
    else input.setAttribute('aria-activedescendant', list.children[index].id);
  }

  function show() {
    options = needsAccount() ? [] : matches();
    list.replaceChildren(...options.map((person, i) => el('li', {
      id: `${listId}-${i}`, role: 'option', 'aria-selected': 'false',
      // Before the field loses focus, which would close the list.
      onpointerdown: e => { e.preventDefault(); },
      onclick: () => add(person),
    }, renderPersonAvatar({ id: person.uri, name: person.name }), el('span', { class: 'yi-name' }, person.name,
      person.typed || !person.email || person.email === person.name ? '' : el('small', {}, person.email)),
    person.typed ? el('span', { class: 'yi-add' }, t('invite.add')) : '')));
    list.hidden = !options.length;
    input.setAttribute('aria-expanded', String(!!options.length));
    highlight(input.value.trim() && options.length ? 0 : -1);
  }

  function add(person) {
    input.value = '';
    say();
    close();
    const { uri, name, email = '' } = person;
    onAdd({ uri, name, email });
    input.focus({ preventScroll: true });
  }

  /** Takes over what was typed. False when it names nobody. */
  function commit() {
    const term = input.value.trim().toLowerCase();
    if (!term) return true;
    if (needsAccount()) {
      askToSignIn();
      return false;
    }
    const found = matches();
    const exact = found.find(person => person.email === term || person.name.toLowerCase() === term) || (found.length === 1 ? found[0] : null);
    if (exact) {
      add(exact);
      return true;
    }
    if (isEmail(term) && term !== accountEmail()) {
      // Already on the list: nothing left to do.
      input.value = '';
      close();
      return true;
    }
    say(t(term === accountEmail() ? 'invite.ownAddress' : 'invite.needEmail'));
    input.focus();
    return false;
  }

  input.addEventListener('focus', () => {
    if (needsAccount()) askToSignIn();
    show();
  });
  input.addEventListener('input', () => {
    if (!needsAccount()) say();
    show();
  });
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) close(); }, 100));
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!options.length) return;
      e.preventDefault();
      highlight((active + (e.key === 'ArrowDown' ? 1 : active < 0 ? 0 : -1) + options.length) % options.length);
    } else if (e.key === 'Enter' || (e.key === ',' && isEmail(input.value))) {
      if (!input.value.trim() && active < 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (active >= 0 && !list.hidden) add(options[active]);
      else commit();
    } else if (e.key === 'Escape' && !list.hidden) {
      e.stopPropagation();
      close();
    }
  });

  return { commit, refresh: () => { if (!list.hidden) show(); }, focus: () => input.focus() };
}

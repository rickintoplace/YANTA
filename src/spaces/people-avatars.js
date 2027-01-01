// ============================================================
// YANTA — people avatars
//
// One way to draw a person across the app: a tinted monogram, alone or in
// an overlapping stack (dashboard cards, people lists, event chips).
// ============================================================

import { el } from '../core.js';

export function personInitials(person) {
  // Of an address, the part that says who it is.
  const name = String(person?.name || '').trim().replace(/@.*$/, '');

  const initials = name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => [...part][0]?.toUpperCase() || '')
    .join('');

  return initials || '?';
}

/**
 * Stable tint per identity: the same person keeps the same colour on
 * every device and in every list, which is what makes a monogram
 * recognisable at a glance.
 */
export function personHue(person) {
  const id = String(person?.id || person?.name || '');
  let hash = 0;

  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) % 360;
  }

  return hash;
}

export function renderPersonAvatar(person, { title = '' } = {}) {
  return el('span', {
    class: 'yanta-person-avatar',
    title: title || person.name,
    style: { '--person-hue': String(personHue(person)) },
  }, personInitials(person));
}

/**
 * Overlapping avatars, most relevant first, with a "+N" chip for the
 * rest — the compact "shared with" signal used on dashboard cards.
 */
export function renderPeopleStack(people, { max = 3, label = '' } = {}) {
  const stack = el('div', {
    class: 'yanta-people-stack',
    title: label,
  });

  const shown = people.slice(0, max);

  for (const person of shown) {
    stack.append(renderPersonAvatar(person));
  }

  const rest = people.length - shown.length;

  if (rest > 0) {
    stack.append(el('span', {
      class: 'yanta-person-avatar is-more',
    }, `+${rest}`));
  }

  return stack;
}

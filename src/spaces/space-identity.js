// ============================================================
// YANTA Shared Spaces — own identity
//
// Who "I" am inside a shared space: the e-mail address of the YANTA
// account. Everything that says who did something (createdBy, activity,
// the people list) is stamped with it.
//
//   peekOwnIdentity()     synchronous, zero-cost — usable in render
//                         paths (the dashboard excludes "me" from the
//                         collaborator avatars on every card)
//   isOwnIdentity(id)     the same question for a stamp, including names
//                         I used before (the Matrix ID of the former chat,
//                         an earlier address)
//   resolveOwnIdentity()  asks the account when nothing is known yet
//
// Why it is cached in the settings: the account answers late in the boot
// (or not at all offline), and until then people would see themselves as
// their own collaborator on every card.
// ============================================================

import { store } from '../core.js';
import { accountEmail, accountId } from '../inbox/account.js';

const CACHE_KEY = 'spaces.identity.v1';
const FORMER_KEY = 'spaces.identity.former.v1';

let cached = '';
let former = new Set();
let hydrating = null;

const announce = () => window.dispatchEvent(new CustomEvent('yanta-own-identity-changed'));
const isMatrixId = id => String(id).startsWith('@');

/** Best identity known right now, without any await. May be ''. */
export function peekOwnIdentity() {
  return accountEmail() || cached;
}

/** Names this person used before, newest last. */
export function formerIdentities() {
  return [...former];
}

export function isOwnIdentity(id) {
  const value = String(id || '');
  return !!value && (value === peekOwnIdentity() || value === cached || value === accountId() || former.has(value));
}

function remember(identity) {
  const id = String(identity || '');
  if (!id || id === cached) return cached;

  if (cached) {
    former.add(cached);
    store.settings.set(FORMER_KEY, [...former]).catch(() => {});
  }
  cached = id;
  store.settings.set(CACHE_KEY, id).catch(() => {});

  // "Added by someone else" can only be told once this is known.
  announce();
  return cached;
}

/** Restores the last known identity from disk (one settings read). */
export async function hydrateOwnIdentity() {
  hydrating ||= (async () => {
    const [saved, before] = await Promise.all([
      store.settings.get(CACHE_KEY, '').catch(() => ''),
      store.settings.get(FORMER_KEY, []).catch(() => []),
    ]);
    former = new Set([...(Array.isArray(before) ? before.map(String) : []), ...former]);

    if (saved && isMatrixId(saved)) {
      former.add(String(saved));
      store.settings.set(FORMER_KEY, [...former]).catch(() => {});
      store.settings.set(CACHE_KEY, '').catch(() => {});
    } else if (saved && !cached) {
      cached = String(saved);
    }
    if (saved) announce();
  })();

  await hydrating;
  return peekOwnIdentity();
}

/**
 * What a participant is called when nothing identifies them — no
 * account. UI that would otherwise say
 * "shared by Someone" checks against this and stays neutral instead.
 */
export const ANONYMOUS_IDENTITY_LABEL = 'Someone';

/**
 * Identity for attribution, with graceful degradation: account →
 * the anonymous label. Never asks the network
 * (callers on hot paths must stay cheap).
 */
export async function ownIdentityOrLabel() {
  return peekOwnIdentity() || (await hydrateOwnIdentity()) || ANONYMOUS_IDENTITY_LABEL;
}

/** Like ownIdentityOrLabel, but asks the account when nothing is known. */
export async function resolveOwnIdentity() {
  const known = peekOwnIdentity() || (await hydrateOwnIdentity());
  if (known) return known;

  try {
    const { cloudMe } = await import('../cloud/cloud-api.js');
    const me = await cloudMe();
    const email = me?.user?.email || me?.email;
    if (email) return remember(String(email));
  } catch {}

  return ownIdentityOrLabel();
}

if (typeof window !== 'undefined') {
  window.addEventListener('yanta-account-changed', () => {
    hydrateOwnIdentity().then(() => remember(accountEmail()));
  });
}

import { accountId } from '../inbox/account.js';
// ============================================================
// YANTA Shared Spaces — people (roster, profiles, activity)
//
// "Who is this shared with, and who touched it last?" must be answerable
// instantly, offline, on every participant — that is what makes sharing
// legible in the UI (dashboard cards, tree, share dialog).
//
// The member list lives on the worker, but only the OWNER may read it,
// and asking the network on every render is out of the question. So the
// owner publishes it into a tiny per-space Y.Doc that travels through
// the very same end-to-end encrypted channel as the content:
//
//   roster    account id   -> { role, at, emailHash, aliases }
//                                               (owner writes; the owner's
//                                                own key is its identity)
//   profiles  identity     -> { name, mailId }  (each writer writes its
//                                                own; the owner fills in
//                                                what it knows for the
//                                                rest, so read-only
//                                                members have a name too)
//   activity  itemKey      -> { by, at }        (writers stamp their own
//                                                edits; itemKey is the
//                                                doc's space-stable
//                                                remote key)
//
// The doc is attached to the space engine like any other document, so it
// inherits encryption, journal compaction and access control for free.
// The server never sees a name: it only ever stores ciphertext.
// ============================================================

import * as Y from 'yjs';
import { IndexeddbPersistence } from '../sync2/y-idb-persistence.js';

import { state } from '../core.js';

import {
  peekOwnIdentity,
  isOwnIdentity,
  formerIdentities,
  hydrateOwnIdentity,
  resolveOwnIdentity,
  ownIdentityOrLabel,
  ANONYMOUS_IDENTITY_LABEL,
} from './space-identity.js';

// Space-stable remote key — identical on every participant.
export const PEOPLE_REMOTE_KEY = 'people';

// Local doc id inside the engine. Cannot collide with note IDs.
const peopleLocalKey = (spaceId) => `people:${spaceId}`;

const PEOPLE_ORIGIN = 'space-people';

// One stamp per minute is plenty for "edited 5 minutes ago" and keeps
// a typing burst from turning into a stream of tiny uploads.
const ACTIVITY_THROTTLE_MS = 60_000;

// The owner republishes the roster at most this often per session.
const ROSTER_REFRESH_MS = 5 * 60_000;

const entries = new Map(); // spaceId -> { doc, persistence, ready, observer }
const activityStamps = new Map(); // `${spaceId}:${itemKey}` -> ts
const rosterRefreshedAt = new Map(); // spaceId -> ts

// ---------------- doc plumbing ----------------------------------

function getEntry(spaceId) {
  const existing = entries.get(spaceId);
  if (existing) return existing;

  const doc = new Y.Doc();
  const persistence = new IndexeddbPersistence(`yanta-space-people-${spaceId}`, doc);

  const ready = new Promise((resolve) => {
    persistence.once('synced', () => resolve());
  });

  const entry = { doc, persistence, ready, observer: null };
  entries.set(spaceId, entry);

  return entry;
}

function docFor(spaceId) {
  return entries.get(spaceId)?.doc || null;
}

const rosterMap = (doc) => doc.getMap('roster');
const profilesMap = (doc) => doc.getMap('profiles');
const activityMap = (doc) => doc.getMap('activity');

let emitTimer = null;

function emitPeopleChanged(spaceId) {
  clearTimeout(emitTimer);

  emitTimer = setTimeout(() => {
    window.dispatchEvent(new CustomEvent('yanta-space-people-changed', {
      detail: { spaceId },
    }));
  }, 60);
}

// ---------------- mount / unmount --------------------------------

/**
 * Attach the people doc of a mounted space to its engine and start
 * publishing what this participant knows.
 */
export async function attachSpacePeople(session) {
  const { spaceId } = session;
  const entry = getEntry(spaceId);

  await entry.ready;
  await hydrateOwnIdentity();

  await session.engine.attachDoc(peopleLocalKey(spaceId), PEOPLE_REMOTE_KEY, entry.doc);

  if (!entry.observer) {
    entry.observer = () => emitPeopleChanged(spaceId);
    entry.doc.on('update', entry.observer);
  }

  // Persisted state was applied before the observer existed.
  emitPeopleChanged(spaceId);

  publishOwnProfile(spaceId);

  // First mount on a device: the identity needs one request; publish once
  // it is known.
  if (!peekOwnIdentity()) {
    resolveOwnIdentity().then(() => publishOwnProfile(spaceId)).catch(() => {});
  }

  if (session.role === 'owner') {
    // Deferred: the roster needs the network, and a mount happens during
    // startup where every request competes with the vault sync.
    setTimeout(() => {
      refreshSpaceRoster(spaceId).catch(() => {});
    }, 4_000);
  }
}

export function detachSpacePeople(spaceId) {
  const entry = entries.get(spaceId);
  if (!entry) return;

  if (entry.observer) {
    try {
      entry.doc.off('update', entry.observer);
    } catch {}

    entry.observer = null;
  }

  rosterRefreshedAt.delete(spaceId);

  for (const key of [...activityStamps.keys()]) {
    if (key.startsWith(`${spaceId}:`)) activityStamps.delete(key);
  }
}

/** Leaving or stopping a share: drop the local copy of its people doc. */
export async function destroySpacePeopleDoc(spaceId) {
  const entry = entries.get(spaceId);
  if (!entry) return;

  detachSpacePeople(spaceId);
  entries.delete(spaceId);

  try {
    await entry.persistence.clearData();
  } catch {}

  try {
    entry.doc.destroy();
  } catch {}
}

// ---------------- publishing --------------------------------------

function canWrite(session) {
  return session?.role === 'owner' || session?.role === 'write';
}

function writeProfile(doc, id, profile, { self = false } = {}) {
  const profiles = profilesMap(doc);
  const existing = profiles.get(id);

  // A participant's own entry is authoritative — never overwrite it with
  // the second-hand copy another participant happens to have cached.
  if (existing?.self && !self) return false;

  if (
    existing &&
    existing.name === profile.name &&
    (!profile.mailId || existing.mailId === profile.mailId) &&
    !!existing.self === self
  ) {
    return false;
  }

  profiles.set(id, { ...profile, self, at: Date.now() });
  return true;
}

/**
 * Publish who this participant is: the address is also the name. Does
 * nothing until the account is known — `yanta-account-changed` retries it —
 * and a read-only member cannot write to the space at all.
 */
export function publishOwnProfile(spaceId) {
  const session = state.spaces.get(spaceId);
  const doc = docFor(spaceId);
  const id = peekOwnIdentity();

  if (!doc || !id || !canWrite(session)) return;

  // The account id is what lets others invite me (src/inbox/inbox.js). It
  // means nothing on another server.
  const mailId = session.record.server ? '' : accountId();
  const profile = { name: id, ...(mailId && { mailId }) };

  doc.transact(() => {
    writeProfile(doc, id, profile, { self: true });
  }, PEOPLE_ORIGIN);
}

/**
 * Owner only: mirror the server's member list into the space so every
 * participant — who may not ask the server — knows who else is here.
 * Callers that just fetched the member list (the share dialog) pass it
 * in; everyone else uses refreshSpaceRoster().
 */
export async function publishSpaceRoster(spaceId, members = []) {
  const session = state.spaces.get(spaceId);
  const doc = docFor(spaceId);

  if (!doc || session?.role !== 'owner') return;

  const me = await ownIdentityOrLabel();
  const roster = rosterMap(doc);

  /*
    Entries of a person keep the names they were known by: events and
    activity are stamped with the name of their time (a Matrix ID until
    2027, the e-mail address since), and must still find their author.
  */
  const aliasesFor = (id, emailHash, extra = []) => {
    const names = new Set(extra);
    for (const [key, entry] of roster) {
      if (key !== id && !(emailHash && entry?.emailHash === emailHash)) continue;
      names.add(key);
      for (const alias of entry?.aliases || []) names.add(alias);
    }
    names.delete(id);
    names.delete('');
    return [...names].sort();
  };

  const next = new Map(); // id -> { role, emailHash, aliases }

  if (me && me !== ANONYMOUS_IDENTITY_LABEL) {
    const emailHash = members.owner?.emailHash || '';
    next.set(me, { role: 'owner', emailHash, aliases: aliasesFor(me, emailHash, [members.owner?.userId || '', ...formerIdentities()]) });
  }

  for (const member of members) {
    const id = String(member.userId || '').trim();
    if (!id || isOwnIdentity(id)) continue;

    const emailHash = member.emailHash || '';
    next.set(id, { role: member.role === 'write' ? 'write' : 'read', emailHash, aliases: aliasesFor(id, emailHash) });
  }

  doc.transact(() => {
    for (const [id, entry] of next) {
      const existing = roster.get(id);

      if (
        existing?.role !== entry.role ||
        (entry.emailHash && existing?.emailHash !== entry.emailHash) ||
        JSON.stringify(existing?.aliases || []) !== JSON.stringify(entry.aliases)
      ) {
        roster.set(id, { ...entry, at: existing?.at || Date.now(), emailHash: entry.emailHash || existing?.emailHash || '' });
      }

      // A member who may only read cannot publish a name: pass on the one
      // the owner knows from inviting them.
      const name = members.find((m) => m.userId === id)?.name;
      if (name) writeProfile(doc, id, { name, mailId: id });
    }

    for (const id of [...roster.keys()]) {
      if (!next.has(id)) roster.delete(id);
    }
  }, PEOPLE_ORIGIN);
}

/**
 * Owner only: fetch the member list and publish it. Throttled, because
 * every mounted space would otherwise hit the worker on every startup.
 *
 * Warum dynamischer Import: space-session mountet uns, ein statischer
 * Import zurück wäre ein Zyklus. Beide Module liegen im Hauptbundle,
 * der Import kostet also nichts.
 */
export async function refreshSpaceRoster(spaceId, { force = false } = {}) {
  const session = state.spaces.get(spaceId);
  if (session?.role !== 'owner') return;

  const last = rosterRefreshedAt.get(spaceId) || 0;
  if (!force && Date.now() - last < ROSTER_REFRESH_MS) return;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  rosterRefreshedAt.set(spaceId, Date.now());

  try {
    const { apiListSpaceMembers } = await import('./space-session.js');
    await publishSpaceRoster(spaceId, await apiListSpaceMembers(spaceId));
  } catch (err) {
    rosterRefreshedAt.delete(spaceId);
    console.warn('[YANTA Spaces] roster refresh failed', spaceId, err);
  }
}

/**
 * Stamp "I just edited this" for one document of the space. Called by
 * the session right after the engine uploaded local changes, so it
 * reflects real edits rather than mere presence.
 */
export async function recordSpaceActivity(spaceId, itemKey) {
  const session = state.spaces.get(spaceId);
  const doc = docFor(spaceId);
  const key = String(itemKey || '');

  if (!doc || !key || key === PEOPLE_REMOTE_KEY || !canWrite(session)) return;

  const stampKey = `${spaceId}:${key}`;
  const last = activityStamps.get(stampKey) || 0;

  if (Date.now() - last < ACTIVITY_THROTTLE_MS) return;
  activityStamps.set(stampKey, Date.now());

  const by = await ownIdentityOrLabel();

  doc.transact(() => {
    activityMap(doc).set(key, { by, at: Date.now() });
  }, PEOPLE_ORIGIN);
}

// ---------------- reading ------------------------------------------

function localpart(id) {
  const raw = String(id || '');
  // An account id names nobody: callers show a neutral word instead.
  if (/^usr_/.test(raw)) return '';
  if (!raw.startsWith('@')) return raw;

  return raw.slice(1).split(':')[0] || raw;
}

/** The roster key of somebody known by any of their names. */
function rosterKey(doc, id) {
  const roster = rosterMap(doc);
  if (roster.has(id)) return id;
  const mailId = profilesMap(doc).get(id)?.mailId;
  if (mailId && roster.has(mailId)) return mailId;
  for (const [key, entry] of roster) {
    if (entry?.aliases?.includes(id)) return key;
  }
  return '';
}

function personFrom(doc, id, role) {
  const names = new Set([id, ...(rosterMap(doc).get(rosterKey(doc, id))?.aliases || [])]);
  let best = null;

  // The name a person chose beats one somebody else passed on.
  for (const [key, profile] of profilesMap(doc)) {
    if (!names.has(key) && !names.has(profile?.mailId)) continue;
    if (!best || Number(!!profile.self) - Number(!!best.self) > 0 ||
      (!!profile.self === !!best.self && Number(profile.at || 0) > Number(best.at || 0))) best = profile;
  }

  return {
    id,
    role: role || 'read',
    name: String(best?.name || '').trim() || localpart(id),
  };
}

const ROLE_ORDER = { owner: 0, write: 1, read: 2 };

/**
 * Everyone this space is shared with. Self is excluded by default —
 * collaborator avatars answer "who else", not "who".
 */
export function spacePeople(spaceId, { includeSelf = false } = {}) {
  const doc = docFor(spaceId);
  if (!doc) return [];

  const people = [];

  for (const [id, value] of rosterMap(doc)) {
    if (!includeSelf && (isOwnIdentity(id) || value?.aliases?.some(isOwnIdentity))) continue;

    people.push(personFrom(doc, id, value?.role));
  }

  return people.sort((a, b) =>
    (ROLE_ORDER[a.role] ?? 3) - (ROLE_ORDER[b.role] ?? 3) ||
    a.name.localeCompare(b.name)
  );
}

/**
 * One identity as this space knows it: { id, name, role, isMe }.
 * Synchronous (render paths). `isMe` is null while this device does not
 * know its own identity yet — "someone else" must never be a guess.
 */
export function spacePerson(spaceId, identity) {
  const id = String(identity || '');
  if (!id || id === ANONYMOUS_IDENTITY_LABEL) return null;

  const doc = docFor(spaceId);
  const me = peekOwnIdentity();
  let isMe = me ? isOwnIdentity(id) : null;

  if (!doc) return { id, name: localpart(id), role: 'write', isMe };

  const key = rosterKey(doc, id);
  const entry = rosterMap(doc).get(key);
  const person = personFrom(doc, id, entry?.role);

  if (isMe === false) {
    isMe = isOwnIdentity(key) || !!entry?.aliases?.some(isOwnIdentity);

    // An identity from before a switch that the roster does not alias: the
    // name this person chose is still theirs.
    const mine = String(profilesMap(doc).get(me)?.name || '').trim();
    const theirs = String(profilesMap(doc).get(id)?.name || '').trim();
    if (mine && theirs && mine === theirs) isMe = true;
  }

  return { ...person, isMe };
}

/** The owner of a space, or null while its roster has not arrived. */
export function spaceOwner(spaceId) {
  const doc = docFor(spaceId);
  if (!doc) return null;

  for (const [id, value] of rosterMap(doc)) {
    if (value?.role === 'owner') return spacePerson(spaceId, id);
  }

  return null;
}

async function sha256Hex(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text).trim().toLowerCase()));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Everyone who takes part, one entry per person, self included.
 *
 * A person can be known by several names in one space — a Matrix ID
 * from the chat era, the account e-mail since, "Someone" on a device
 * that knew neither. Names are folded together where the roster says
 * they are aliases or where an e-mail hashes to a member's e-mail hash;
 * the anonymous label is never a person.
 */
export async function spaceParticipants(spaceId, { membersOnly = false } = {}) {
  const doc = docFor(spaceId);
  if (!doc) return [];

  const roster = new Map(rosterMap(doc).entries());
  const people = await foldParticipants({
    roster,
    profiles: new Map(profilesMap(doc).entries()),
    activity: [...activityMap(doc).values()],
    me: peekOwnIdentity(),
    former: formerIdentities(),
  });
  // Profiles and activity outlive membership. Only the current roster
  // grants access to an invitation sent through this calendar.
  if (!membersOnly) return people;
  return people.filter(p => p.ids.some(id => roster.has(id))).map(p => ({
    ...p,
    ids: [...new Set(p.ids.flatMap(id => [id, ...(roster.get(id)?.aliases || [])]))],
  }));
}

/** Pure core of spaceParticipants (tested with real space data). */
export async function foldParticipants({ roster, profiles, activity, me = '', former = [] }) {
  const lastActive = new Map();
  for (const value of activity) {
    const by = String(value?.by || '');
    if (by) lastActive.set(by, Math.max(lastActive.get(by) || 0, Number(value?.at || 0)));
  }

  const ids = new Set([...roster.keys(), ...profiles.keys(), ...lastActive.keys()]);
  ids.delete('');
  ids.delete(ANONYMOUS_IDENTITY_LABEL);

  // Union-find over names and e-mail hashes.
  const parent = new Map();
  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    while (parent.get(x) !== x) x = parent.get(x);
    return x;
  };
  const join = (a, b) => { if (a && b) parent.set(find(a), find(b)); };

  for (const id of ids) find(id);
  for (const [id, value] of roster) {
    if (value?.emailHash) join(id, `hash:${value.emailHash}`);
    for (const alias of value?.aliases || []) join(id, alias);
  }
  for (const [id, profile] of profiles) join(id, profile?.mailId);
  for (const id of former) if (ids.has(id) && ids.has(me)) join(id, me);
  for (const id of ids) {
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(id)) join(id, `hash:${await sha256Hex(id)}`);
  }

  const groups = new Map();
  for (const id of ids) {
    const root = find(id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(id);
  }

  const rank = { owner: 0, write: 1, read: 2 };
  const people = [];

  for (const members of groups.values()) {
    const named = members
      .map((id) => ({ id, profile: profiles.get(id) }))
      .sort((a, b) => Number(b.profile?.at || 0) - Number(a.profile?.at || 0));
    const role = members
      .map((id) => roster.get(id)?.role || (lastActive.has(id) ? 'write' : ''))
      .filter(Boolean)
      .sort((a, b) => rank[a] - rank[b])[0] || 'write';
    // A name someone chose ("Rick") beats one derived from an address
    // ("rickintoplace"); among equals the most recent.
    const chosen = (n) => {
      const name = String(n.profile?.name || '').trim().toLowerCase();
      return !!name && name !== localpart(n.id).toLowerCase() && name !== String(n.id).split('@')[0].toLowerCase();
    };
    const isEmail = (id) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(id);
    const best = named.find(chosen) ||
      named.find((n) => n.profile?.name && !isEmail(n.id)) ||
      named.find((n) => n.profile?.name) ||
      named[0];

    people.push({
      id: best.id,
      ...((named.find(n => n.profile?.self && n.profile.mailId)) ? {
        mailId: named.find(n => n.profile?.self && n.profile.mailId).profile.mailId,
      } : {}),
      ids: members,
      role,
      name: String(best.profile?.name || '').trim() || localpart(best.id),
      isMe: !!me && members.includes(me),
      lastActive: Math.max(0, ...members.map((id) => lastActive.get(id) || Number(profiles.get(id)?.at || 0))),
    });
  }

  return people.sort((a, b) => (rank[a.role] ?? 3) - (rank[b.role] ?? 3) || b.lastActive - a.lastActive);
}

/**
 * The most recent edit by someone else, either for one document of the
 * space (`itemKey`) or across the whole space (no key). Own edits are
 * left out: "you edited this" is noise on your own card.
 */
export function spaceLastEdit(spaceId, itemKey = '') {
  const doc = docFor(spaceId);
  if (!doc) return null;

  const key = String(itemKey || '');

  let best = null;

  for (const [entryKey, value] of activityMap(doc)) {
    if (key && entryKey !== key) continue;

    const by = String(value?.by || '');
    const at = Number(value?.at || 0);

    if (!by || !at || isOwnIdentity(by)) continue;
    if (best && at <= best.at) continue;

    best = { by, at };
  }

  if (!best) return null;

  return {
    at: best.at,
    person: personFrom(doc, best.by, rosterMap(doc).get(rosterKey(doc, best.by))?.role),
  };
}

// ---------------- account readiness ---------------------------------

// Spaces mount long before the account has answered.
if (typeof window !== 'undefined') {
  window.addEventListener('yanta-own-identity-changed', () => {
    for (const spaceId of entries.keys()) publishOwnProfile(spaceId);
    for (const spaceId of entries.keys()) {
      refreshSpaceRoster(spaceId, { force: true }).catch(() => {});
    }
  });
}

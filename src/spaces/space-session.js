// ============================================================
// YANTA Shared Spaces — session orchestration
//
// Ties everything together for one mounted space:
//   SpaceObjectStore  (encrypted storage on the worker)
//   SpaceEngine       (upload/pull encrypted Yjs state)
//   y-webrtc          (real-time fast path, writers only)
//   poke channel      (near-live pull triggers for everyone)
//
// Entry points:
//   createSpaceForNote(noteId)  owner starts sharing a note
//   handleSpaceUrl()            recipient opens a #space= link
//   restoreSpaces()             remount persisted spaces on startup
//   stopSpaceShare(spaceId)     owner ends the share (deletes server data)
//   leaveSpace(spaceId)         recipient unmounts + cleans up locally
// ============================================================

import { state, store, toast } from '../core.js';
import { t } from '../i18n/index.js';
import { yantaConfirm } from '../dialogs.js';
import { createWebRTCProvider } from '../providers.js';
import { fetchWithRetry, errorFromResponse } from '../cloud/cloud-fetch.js';
import { removeLocalSpaceRecordOnly } from '../sync2/store-bridge.js';

import { SpaceObjectStore } from './space-object-store.js';
import { SpaceEngine } from './space-engine.js';
import { buildSpaceLink, parseSpaceFragment } from './space-link.js';
import { ownLinkServer, relayOf, serverBase, serverCredentials, serverName, serverOfLink } from './space-server.js';
import {
  generateSpaceSecret,
  generateSpaceToken,
  deriveWriterRoomCredentials,
} from './space-keys.js';
import { subscribeSpacePoke, publishSpacePoke, spacePokeConnected } from './space-poke.js';
import {
  WORKSPACE_REMOTE_KEY,
  waitForWorkspaceDoc,
  destroyWorkspaceDoc,
} from './workspace-doc.js';
import {
  installWorkspaceBridge,
  uninstallWorkspaceBridge,
  whenWorkspaceReady,
} from './workspace-bridge.js';
import {
  CALENDAR_REMOTE_KEY,
  waitForCalendarDoc,
  destroyCalendarDoc,
} from './calendar-space-doc.js';
import {
  installCalendarBridge,
  uninstallCalendarBridge,
} from './calendar-bridge.js';
import { calendarBridgeForSpace } from './calendar-registry.js';
import { clearCalendarFeed } from './calendar-feed.js';
import {
  attachSpacePeople,
  detachSpacePeople,
  destroySpacePeopleDoc,
  recordSpaceActivity,
} from './space-people.js';
import { ANONYMOUS_IDENTITY_LABEL, peekOwnIdentity, resolveOwnIdentity } from './space-identity.js';

const POLL_INTERVAL_MS = 60_000;
// While the poke channel is up, every remote change announces itself; the
// poll is only a safety net then. Each poll is a request against the
// Cloudflare quota, per mounted space, per open tab.
const POLL_INTERVAL_POKED_MS = 5 * 60_000;
const POKE_PULL_DEBOUNCE_MS = 400;

// Remote key of a note-space's single document. Local note IDs differ
// between participants (recipients mount a placeholder note), so remote
// paths derive from this space-stable key, never from local IDs.
export const MAIN_DOC_KEY = 'main';

function emitSpaceChanged(spaceId) {
  window.dispatchEvent(new CustomEvent('yanta-space-changed', { detail: { spaceId } }));
}

// ---------------- worker API ------------------------------------

// Only apiGetSpace() and the object store ever talk to another server; all
// the rest is for owners and members, who are on ours.
const apiUrl = (path, record = null) => serverBase(record) + path;

function tokenHeaders(record, extra = {}) {
  const h = { ...extra };
  if (record?.readToken) h['x-yanta-space-read-token'] = record.readToken;
  if (record?.writeToken) h['x-yanta-space-write-token'] = record.writeToken;
  return h;
}

async function apiJson(res, fallback) {
  if (!res.ok) throw await errorFromResponse(res, fallback);
  return res.json();
}

async function apiCreateSpace(body) {
  const res = await fetchWithRetry(apiUrl('/api/spaces'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }, { label: 'Create space' });

  return (await apiJson(res, 'Could not create shared space')).space;
}

export async function apiGetSpace(spaceId, record = null) {
  const res = await fetchWithRetry(apiUrl(`/api/spaces/${encodeURIComponent(spaceId)}`, record), {
    method: 'GET',
    credentials: serverCredentials(record),
    headers: tokenHeaders(record),
  }, { label: 'Get space' });

  const { space } = await apiJson(res, 'Could not load shared space');
  if (!record?.server) return space;

  /*
    Another server says what it likes. It can never make me the owner of
    something — that would open one of my own calendars or notes to it —
    nor have entries moved from one share into another.
  */
  return {
    role: space.role === 'write' ? 'write' : 'read',
    sourceType: space.sourceType,
    webrtcEpoch: Number(space.webrtcEpoch) || 1,
    signalingTopic: String(space.signalingTopic || ''),
    relay: relayOf(space.relay),
  };
}

export async function apiPatchSpace(spaceId, body) {
  const res = await fetchWithRetry(apiUrl(`/api/spaces/${encodeURIComponent(spaceId)}`), {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }, { label: 'Update space' });

  return (await apiJson(res, 'Could not update shared space')).space;
}

async function apiDeleteSpace(spaceId) {
  const res = await fetchWithRetry(apiUrl(`/api/spaces/${encodeURIComponent(spaceId)}`), {
    method: 'DELETE',
    credentials: 'include',
  }, { label: 'Delete space' });

  return apiJson(res, 'Could not delete shared space');
}

export async function apiListSpaceMembers(spaceId) {
  const res = await fetchWithRetry(apiUrl(`/api/spaces/${encodeURIComponent(spaceId)}/members`), {
    method: 'GET',
    credentials: 'include',
  }, { label: 'List members' });

  const json = await apiJson(res, 'Could not load members');
  const members = json.members || [];
  // The owner's own aliases ride along (see publishSpaceRoster).
  members.owner = json.owner || null;
  return members;
}

export async function apiRemoveSpaceMember(spaceId, userId) {
  const res = await fetchWithRetry(
    apiUrl(`/api/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}`),
    { method: 'DELETE', credentials: 'include' },
    { label: 'Remove member' }
  );

  return apiJson(res, 'Could not remove member');
}

// ---------------- session registry ------------------------------

export function spaceSessionFor(spaceId) {
  return state.spaces.get(spaceId) || null;
}

export function spaceSessionForNote(noteId) {
  for (const session of state.spaces.values()) {
    if (session.noteId === noteId) return session;
  }
  return null;
}

export function spaceLinksFor(session) {
  const base = {
    spaceId: session.spaceId,
    rootKey: session.record.rootKey,
    readToken: session.record.readToken,
    title: session.record.title || '',
    sourceType: session.record.sourceType || 'note',
    server: session.record.server || ownLinkServer(),
  };

  const links = {
    read: buildSpaceLink(base),
    write: null,
  };

  if (session.role === 'owner' && session.record.writeToken && session.record.writerSecret) {
    links.write = buildSpaceLink({
      ...base,
      writeToken: session.record.writeToken,
      writerSecret: session.record.writerSecret,
      epoch: session.record.epoch || 1,
      includeWrite: true,
    });
  }

  return links;
}

/**
 * The link to open somebody else's share in one's own YANTA at `app`.
 * '' when the access belongs to an account here instead of a link.
 */
export function linkForOwnApp({ record, role }, app) {
  if (!record.readToken && !record.writeToken) return '';
  return buildSpaceLink({ ...record, app, server: serverBase(record), includeWrite: role === 'write' });
}

async function randomColor() {
  const palette = ['#6ea8fe', '#8ab4f8', '#f78b6e', '#aed581', '#ffcc80', '#ce93d8', '#80deea'];
  return palette[Math.floor(Math.random() * palette.length)];
}

// ---------------- mounting --------------------------------------

async function mountSpace(record) {
  if (state.spaces.has(record.spaceId)) {
    return state.spaces.get(record.spaceId);
  }

  const remote = new SpaceObjectStore({
    spaceId: record.spaceId,
    readToken: record.readToken,
    writeToken: record.writeToken,
    baseUrl: serverBase(record),
    credentials: serverCredentials(record),
  });
  const relay = record.server ? record.relay || '' : undefined;

  const isFolder = record.sourceType === 'folder';
  const isCalendar = record.sourceType === 'calendar';

  const session = {
    spaceId: record.spaceId,
    noteId: record.noteId,
    sourceType: record.sourceType || 'note',
    role: record.role,
    record,
    engine: null,
    provider: null,
    workspaceDoc: null,
    calendarDoc: null,
    peers: 0,
    unsubscribePoke: null,
    pollTimer: null,
    lastPullAt: 0,
  };

  const engine = new SpaceEngine({
    spaceId: record.spaceId,
    rootKey: record.rootKey,
    role: record.role,
    remote,
    onDidUpload: ({ remoteKeys = [] } = {}) => {
      publishSpacePoke(record.signalingTopic, {
        t: 'poke',
        s: record.spaceId,
        p: engine.state?.participantId || '',
        ts: Date.now(),
      }, relay);

      // Attribution follows the upload: whatever this participant just
      // pushed is what this participant edited.
      for (const key of remoteKeys) {
        recordSpaceActivity(record.spaceId, key).catch(() => {});
      }
    },
    /*
      Edits that cannot reach the server must not look saved. Told once
      per session and space; the queue keeps them and retries.
    */
    onUploadFailed: (err) => {
      if (session.uploadFailureShown) return;
      session.uploadFailureShown = true;
      const status = Number(err?.status || 0);
      const name = record.title;
      toast(status === 401 || status === 403
        ? (name ? t('spaces.upload.forbidden', { name }) : t('spaces.upload.forbiddenUnnamed'))
        : (name ? t('spaces.upload.pending', { name }) : t('spaces.upload.pendingUnnamed')), 'error');
      emitSpaceChanged(record.spaceId);
    },
    onDidApply: (docKey) => {
      session.lastPullAt = Date.now();

      /*
        `docKey` is the local document the pull just wrote into — for a
        note in a shared folder, its note ID. Surfaces that cached the
        old (usually empty) content need exactly that to refresh: the
        note's metadata does not change when its body arrives.
      */
      window.dispatchEvent(new CustomEvent('yanta-space-doc-applied', {
        detail: {
          spaceId: record.spaceId,
          noteId: record.noteId,
          docKey: docKey || '',
        },
      }));
    },
  });

  await engine.init();

  session.engine = engine;
  state.spaces.set(record.spaceId, session);

  // Who this space is shared with — attached before the content docs so
  // the first pull already carries the roster into the UI.
  await attachSpacePeople(session).catch((err) => {
    console.warn('[YANTA Spaces] people doc unavailable', err);
  });

  if (isFolder) {
    // A folder space syncs a workspace doc (the subtree's notes and
    // folders) plus one content doc per note inside it. The bridge
    // owns attaching/detaching those note docs as items come and go.
    session.workspaceDoc = await waitForWorkspaceDoc(record.spaceId);
    await engine.attachDoc(WORKSPACE_REMOTE_KEY, WORKSPACE_REMOTE_KEY, session.workspaceDoc);
    await installWorkspaceBridge(session);
  } else if (isCalendar) {
    // A calendar space syncs one calendar doc (category meta + events +
    // linked-note metas) plus one content doc per linked note. The
    // bridge owns the vault<->doc mirroring and note attachment.
    session.calendarDoc = await waitForCalendarDoc(record.spaceId);
    await engine.attachDoc(CALENDAR_REMOTE_KEY, CALENDAR_REMOTE_KEY, session.calendarDoc);
    await installCalendarBridge(session);
  } else {
    await engine.attachDoc(record.noteId, MAIN_DOC_KEY);
  }

  // The owner guarantees a restorable full state on the server the
  // moment the share exists — this is what makes the share survive
  // the owner going offline.
  if (session.role === 'owner') {
    await engine.ensureHeads().catch((err) => {
      console.warn('[YANTA Spaces] ensureHeads failed', err);
    });
  }

  engine.pull()
    .then(() => engine.recoverUnsentOnce())
    .catch((err) => console.warn('[YANTA Spaces] first pull/recovery failed', err));

  // Near-live pull triggers: poke channel + slow polling safety net.
  let pokeTimer = null;

  session.unsubscribePoke = subscribeSpacePoke(record.signalingTopic, (data) => {
    if (data?.s !== record.spaceId) return;
    if (data?.p && data.p === engine.state?.participantId) return;

    clearTimeout(pokeTimer);
    pokeTimer = setTimeout(() => {
      engine.pull().catch(() => {});
    }, POKE_PULL_DEBOUNCE_MS);
  }, relay);

  /*
    Safety-net polling: never while the tab is hidden (a pull runs when
    it becomes visible again), and only every five minutes while the poke
    channel is connected.
  */
  let lastPollAt = Date.now();

  const poll = (force = false) => {
    if (document.hidden) return;

    const every = spacePokeConnected(relay) ? POLL_INTERVAL_POKED_MS : POLL_INTERVAL_MS;
    if (!force && Date.now() - lastPollAt < every - 1_000) return;

    lastPollAt = Date.now();
    engine.pull().catch(() => {});
  };

  session.pollTimer = setInterval(() => poll(), POLL_INTERVAL_MS);

  session.onVisible = () => {
    // Leaving the app (Android: switching away, then the process dies):
    // send what is waiting now instead of after the flush delay.
    if (document.hidden) {
      engine.flushPendingNow().catch(() => {});
      return;
    }
    if (Date.now() - lastPollAt > POLL_INTERVAL_MS) poll(true);
  };
  document.addEventListener('visibilitychange', session.onVisible);

  // Real-time fast path between writers only. Readers never receive
  // the writer secret, so they cannot join (or inject into) this room.
  //
  // Note spaces only: a folder space has many docs, and one WebRTC room
  // per note would be costly. Its writers converge over the poke channel
  // instead (a couple of seconds rather than sub-second).
  if (!isFolder && !isCalendar && engine.canWrite && record.writerSecret && relay !== '') {
    try {
      const creds = await deriveWriterRoomCredentials(record.writerSecret, record.epoch || 1);

      const provider = createWebRTCProvider({
        noteId: record.noteId,
        room: creds.room,
        password: creds.password,
        signaling: relay && [relay],
      });

      await provider.connect();

      try {
        const me = peekOwnIdentity() || 'Anonymous';
        const color = await store.settings.get('userColor', await randomColor());
        provider.awareness.setLocalStateField('user', { name: me, color });
      } catch {}

      provider.awareness.on('change', () => {
        session.peers = Math.max(0, provider.awareness.getStates().size - 1);
        emitSpaceChanged(record.spaceId);
      });

      session.provider = provider;
    } catch (err) {
      console.warn('[YANTA Spaces] WebRTC fast path unavailable', err);
    }
  }

  emitSpaceChanged(record.spaceId);
  return session;
}

function unmountSpace(spaceId) {
  const session = state.spaces.get(spaceId);
  if (!session) return;

  try {
    session.unsubscribePoke?.();
  } catch {}

  clearInterval(session.pollTimer);
  if (session.onVisible) document.removeEventListener('visibilitychange', session.onVisible);

  try {
    session.provider?.disconnect();
  } catch {}

  detachSpacePeople(spaceId);

  if (session.sourceType === 'folder') {
    uninstallWorkspaceBridge(spaceId);
  }

  if (session.sourceType === 'calendar') {
    uninstallCalendarBridge(spaceId);
  }

  try {
    session.engine?.detach();
  } catch {}

  state.spaces.delete(spaceId);
  emitSpaceChanged(spaceId);
}

// ---------------- item -> space resolution -----------------------
//
// Sharing is inherited: a note inside a shared folder is shared, even
// though only the folder carries the mark (owner side) or the space
// session (recipient side). UI that wants to SHOW sharing therefore has
// to walk the folder chain — these two helpers are that walk.

function spaceContextFromMark(item) {
  if (!item?.spaceId) return null;

  return {
    spaceId: item.spaceId,
    role: item.spaceRole === 'write' ? 'write' : 'read',
    inherited: false,
  };
}

export function spaceContextForFolder(folderId) {
  const folder = state.folders.get(folderId);
  if (!folder) return null;

  const own = spaceContextFromMark(folder) ||
    contextFromSession(spaceSessionForFolder(folderId));

  if (own) return own;

  for (const id of folderChainIds(folder.parentId)) {
    const ancestor = state.folders.get(id);

    const context =
      spaceContextFromMark(ancestor) ||
      contextFromSession(spaceSessionForFolder(id));

    if (context) return { ...context, inherited: true };
  }

  return null;
}

export function spaceContextForNote(noteId) {
  const note = state.notes.get(noteId);
  if (!note) return null;

  const own = spaceContextFromMark(note) ||
    contextFromSession(spaceSessionForNote(noteId));

  if (own) return own;

  const parent = note.folderId ? spaceContextForFolder(note.folderId) : null;

  return parent ? { ...parent, inherited: true } : null;
}

function contextFromSession(session) {
  if (!session) return null;

  return {
    spaceId: session.spaceId,
    role: session.role,
    inherited: false,
  };
}

// ---------------- sharing guards ---------------------------------

function folderChainIds(folderId) {
  const chain = [];
  const seen = new Set();

  let current = folderId;

  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = state.folders.get(current)?.parentId || null;
  }

  return chain;
}

/**
 * Why nested/foreign shares are blocked instead of allowed:
 * an item inside a shared workspace already syncs through that space.
 * A second space over the same item would double-attach its docs under
 * different keys, and a recipient re-sharing someone else's content
 * would silently widen access the owner never granted.
 *
 * Returns a human-readable conflict message, or '' when sharing is fine.
 */
export function sharingConflictForNote(noteId) {
  const note = state.notes.get(noteId);
  if (!note) return '';

  if (note.spaceId) {
    return t('spaces.conflict.noteSharedWithYou');
  }

  for (const id of folderChainIds(note.folderId)) {
    const folder = state.folders.get(id);

    if (folder?.spaceId) {
      return t('spaces.conflict.noteInSharedFolder');
    }

    const session = spaceSessionForFolder(id);

    if (session) {
      return folder?.name
        ? t('spaces.conflict.noteInWorkspace', { name: folder.name })
        : t('spaces.conflict.noteInWorkspaceUnnamed');
    }
  }

  return '';
}

export function sharingConflictForFolder(folderId) {
  const folder = state.folders.get(folderId);
  if (!folder) return '';

  if (folder.spaceId && !spaceSessionForFolder(folderId)) {
    return t('spaces.conflict.folderSharedWithYou');
  }

  // An ancestor is already a workspace root (or mounted from someone
  // else) — this folder already lives inside a shared space.
  for (const id of folderChainIds(folderId).slice(1)) {
    const ancestor = state.folders.get(id);

    if (ancestor?.spaceId) {
      return t('spaces.conflict.folderInSharedFolder');
    }

    if (spaceSessionForFolder(id)) {
      return ancestor?.name
        ? t('spaces.conflict.folderInWorkspace', { name: ancestor.name })
        : t('spaces.conflict.folderInWorkspaceUnnamed');
    }
  }

  // A descendant is already a workspace root — sharing this folder
  // would nest one space inside another.
  for (const session of state.spaces.values()) {
    if (session.sourceType !== 'folder') continue;

    const rootId = session.record.rootFolderId;
    if (!rootId || rootId === folderId) continue;

    if (folderChainIds(rootId).includes(folderId)) {
      const root = state.folders.get(rootId);

      return root?.name
        ? t('spaces.conflict.subfolderShared', { name: root.name })
        : t('spaces.conflict.subfolderSharedUnnamed');
    }
  }

  return '';
}

// ---------------- owner: create / stop ---------------------------

export async function createSpaceForNote(noteId) {
  const existing = spaceSessionForNote(noteId);
  if (existing) return existing;

  const note = state.notes.get(noteId);
  if (!note) throw new Error('Note not found');

  const conflict = sharingConflictForNote(noteId);
  if (conflict) throw new Error(conflict);

  const rootKey = generateSpaceSecret();
  const writerSecret = generateSpaceSecret();
  const readToken = generateSpaceToken();
  const writeToken = generateSpaceToken();

  const meta = await apiCreateSpace({
    sourceType: 'note',
    sourceId: noteId,
    readToken,
    writeToken,
  });

  const record = {
    spaceId: meta.id,
    noteId,
    role: 'owner',
    sourceType: 'note',
    title: note.title || '',
    rootKey,
    readToken,
    writeToken,
    writerSecret,
    epoch: meta.webrtcEpoch || 1,
    signalingTopic: meta.signalingTopic,
  };

  await store.spaces.put(record);

  // mountSpace uploads the initial full state (ensureHeads) before
  // returning, so the links are valid the moment they appear.
  return mountSpace(record);
}

export function spaceSessionForFolder(folderId) {
  for (const session of state.spaces.values()) {
    if (session.sourceType === 'folder' && session.record.rootFolderId === folderId) {
      return session;
    }
  }
  return null;
}

export function spaceSessionForCalendarCategory(categoryId) {
  for (const session of state.spaces.values()) {
    if (session.sourceType === 'calendar' && session.record.categoryId === categoryId) {
      return session;
    }
  }
  return null;
}

/**
 * Why some categories cannot be shared:
 * - A category mounted from someone else's share already syncs through
 *   that space; only its owner manages sharing.
 * - Dynamic-source categories (holidays, ICS, custom dates) generate
 *   their events client-side from a definition — sharing would publish
 *   stale copies of data the recipient can subscribe to themselves.
 *
 * Returns a human-readable conflict message, or '' when sharing is fine.
 */
export function sharingConflictForCalendarCategory(categoryId) {
  const cat = state.calendarCategories.get(categoryId);
  if (!cat) return t('spaces.conflict.calendarNotFound');

  // Mounted categories carry the spaceId mark; the owner's own never do.
  if (cat.spaceId) {
    return t('spaces.conflict.calendarSharedWithYou');
  }

  if (cat.source) {
    return t('spaces.conflict.calendarDynamic');
  }

  if (cat.readonly) {
    return t('spaces.conflict.calendarReadonly');
  }

  return '';
}

/**
 * Share a folder subtree as a live workspace. Writers can create,
 * edit and delete notes inside it; membership of the subtree stays
 * the owner's call (they move notes in and out of the folder).
 */
export async function createSpaceForFolder(folderId) {
  const existing = spaceSessionForFolder(folderId);
  if (existing) return existing;

  const folder = state.folders.get(folderId);
  if (!folder) throw new Error('Folder not found');

  const conflict = sharingConflictForFolder(folderId);
  if (conflict) throw new Error(conflict);

  const rootKey = generateSpaceSecret();
  const writerSecret = generateSpaceSecret();
  const readToken = generateSpaceToken();
  const writeToken = generateSpaceToken();

  const meta = await apiCreateSpace({
    sourceType: 'folder',
    sourceId: folderId,
    readToken,
    writeToken,
  });

  const record = {
    spaceId: meta.id,
    noteId: '',
    rootFolderId: folderId,
    role: 'owner',
    sourceType: 'folder',
    title: folder.name || '',
    rootKey,
    readToken,
    writeToken,
    writerSecret,
    epoch: meta.webrtcEpoch || 1,
    signalingTopic: meta.signalingTopic,
  };

  await store.spaces.put(record);

  return mountSpace(record);
}

/**
 * Share a calendar category as a live calendar. Writers can create,
 * edit and delete events; linked notes travel with the events (the
 * owner can exclude individual notes in the share dialog).
 */
export async function createSpaceForCalendarCategory(categoryId) {
  const existing = spaceSessionForCalendarCategory(categoryId);
  if (existing) return existing;

  const cat = state.calendarCategories.get(categoryId);
  if (!cat) throw new Error('Category not found');

  const conflict = sharingConflictForCalendarCategory(categoryId);
  if (conflict) throw new Error(conflict);

  const rootKey = generateSpaceSecret();
  const writerSecret = generateSpaceSecret();
  const readToken = generateSpaceToken();
  const writeToken = generateSpaceToken();

  const meta = await apiCreateSpace({
    sourceType: 'calendar',
    sourceId: categoryId,
    readToken,
    writeToken,
  });

  const record = {
    spaceId: meta.id,
    noteId: '',
    categoryId,
    role: 'owner',
    sourceType: 'calendar',
    title: cat.name || '',
    excludedNoteIds: [],
    rootKey,
    readToken,
    writeToken,
    writerSecret,
    epoch: meta.webrtcEpoch || 1,
    signalingTopic: meta.signalingTopic,
  };

  await store.spaces.put(record);

  return mountSpace(record);
}

export async function stopSpaceShare(spaceId, { silent = false } = {}) {
  const session = state.spaces.get(spaceId);
  const record = session?.record || await store.spaces.get(spaceId);

  // While the server still knows the space: whoever has an open offer or
  // uses it now is told. (Dynamic: space-invites builds on this module.)
  await import('./space-invites.js').then((m) => m.withdrawOffers(spaceId)).catch(() => {});

  unmountSpace(spaceId);

  if (record) {
    try {
      await session?.engine?.forgetState?.();
    } catch {}

    await store.spaces.del(spaceId);
    await destroySpacePeopleDoc(spaceId);
  }

  if (record?.sourceType === 'calendar') {
    await cleanupCalendarSpaceLocal(spaceId, record);
  }

  try {
    await apiDeleteSpace(spaceId);
  } catch (err) {
    console.warn('[YANTA Spaces] server delete failed', err);
    if (!silent) toast(t('spaces.stop.serverFailed'), 'error');
    return;
  }

  if (!silent) toast(t('spaces.stop.done'));
}

/**
 * Rotate all write credentials of a space: new write token, new
 * writer secret, epoch bump. Removed writers keep nothing usable —
 * the server rejects their old token and the WebRTC room moves.
 *
 * Handing the new keys to the remaining write members is the caller's job
 * (see renewWriteAccess in space-invites.js).
 */
export async function rotateSpaceWriteAccess(spaceId) {
  const session = state.spaces.get(spaceId);
  const record = session?.record || await store.spaces.get(spaceId);

  if (!record || record.role !== 'owner') {
    throw new Error('Only the owner can rotate write access');
  }

  const writerSecret = generateSpaceSecret();
  const writeToken = generateSpaceToken();

  const meta = await apiPatchSpace(spaceId, {
    writeToken,
    bumpEpoch: true,
  });

  record.writerSecret = writerSecret;
  record.writeToken = writeToken;
  record.epoch = meta.webrtcEpoch || (record.epoch || 1) + 1;

  await store.spaces.put(record);

  // Reconnect with the new WebRTC credentials.
  unmountSpace(spaceId);
  await mountSpace(record);

  return record;
}

// ---------------- recipient: open link / leave -------------------

/**
 * @param {object} [options]
 * @param {() => void} [options.onProgress] Called once the space is
 *   mounted and only its content is still on the way — the caller uses
 *   it to say so (boot stage text) instead of showing a frozen screen.
 */
export async function handleSpaceUrl({ onProgress, url = '' } = {}) {
  // `url`: the link as it arrived — by the time a hashchange handler runs,
  // the app's own router may already have rewritten location.hash.
  const hash = url ? (String(url).split('#')[1] ? `#${String(url).split('#').slice(1).join('#')}` : '') : location.hash;
  const parsed = parseSpaceFragment(hash);
  if (!parsed) return null;

  const server = serverOfLink(url || location.href, parsed);
  if (server === null) {
    toast(t('invite.server.insecure'), 'error');
    return null;
  }

  const existing = await store.spaces.get(parsed.spaceId);

  /*
    My own share, or one I have from elsewhere: open it as it is. The keys
    or the server of a link must never replace those.
  */
  if (existing && (existing.role === 'owner' || (existing.server || '') !== server)) {
    await mountSpace(existing);
    return openedSpace(existing);
  }

  if (server && !existing && !await joinable(server, parsed)) return null;

  // Ask the server for live metadata (signaling topic, epoch, and the
  // role the current session actually has — an owner opening their own
  // link on a second device gets 'owner' back).
  let meta = null;

  try {
    meta = await apiGetSpace(parsed.spaceId, { ...parsed, server });
  } catch (err) {
    console.error('[YANTA Spaces] space link unavailable', err);
    toast(server && !err?.status ? t('invite.server.unreachable', { host: serverName(server) }) : t('spaces.link.invalid'), 'error');
    return null;
  }

  const role = meta.role === 'owner' ? 'owner' : server ? meta.role : parsed.role;
  const sourceType = ['folder', 'calendar'].includes(meta.sourceType)
    ? meta.sourceType
    : parsed.sourceType;

  const record = {
    spaceId: parsed.spaceId,
    noteId: existing?.noteId || '',
    rootFolderId: existing?.rootFolderId || (role === 'owner' ? meta.sourceId : '') || '',
    categoryId:
      existing?.categoryId ||
      (sourceType === 'calendar' && role === 'owner' ? meta.sourceId : '') ||
      '',
    role,
    sourceType,
    title: parsed.title || '',
    excludedNoteIds: existing?.excludedNoteIds || [],
    rootKey: parsed.rootKey,
    readToken: parsed.readToken,
    writeToken: parsed.writeToken,
    writerSecret: parsed.writerSecret,
    epoch: meta.webrtcEpoch || parsed.epoch || 1,
    signalingTopic: meta.signalingTopic,
    ...(server && { server, relay: meta.relay }),
  };

  if (sourceType === 'note') {
    // Owners opening their own link (e.g. second device) reattach their
    // real note; everyone else gets a placeholder with a space-derived
    // ID that cannot collide with their own notes.
    record.noteId =
      record.noteId ||
      (role === 'owner' && meta.sourceId ? meta.sourceId : `spacenote_${parsed.spaceId}`);

    await ensurePlaceholderNote(record, parsed.title);
  }

  await store.spaces.put(record);
  await mountSpace(record);

  /*
    A folder space has nothing to show until the workspace doc has been
    pulled — a recipient's subtree is materialized from it. Waiting here
    is what makes opening the link land IN the folder; without it the
    visitor saw an empty dashboard and had to open the link a second
    time, once IndexedDB had the doc.
  */
  if (sourceType === 'folder') {
    onProgress?.();
    record.rootFolderId = await whenWorkspaceReady(parsed.spaceId);
  }

  return openedSpace(record);
}

/** Another server is asked first; the link alone must not connect to it. */
async function joinable(server, { spaceId, role }) {
  // The id becomes part of local ids.
  if (!/^space_[\w-]{8,80}$/.test(spaceId)) {
    toast(t('spaces.link.invalid'), 'error');
    return false;
  }
  // Whoever may write signs in with their address (publishOwnProfile).
  const named = role === 'write' && await resolveOwnIdentity() !== ANONYMOUS_IDENTITY_LABEL;
  return yantaConfirm({
    title: t('invite.server.title', { host: serverName(server) }),
    message: t('invite.server.message') + (named ? ' ' + t('invite.server.people') : ''),
    confirmLabel: t('invite.server.connect'),
    cancelLabel: t('common.cancel'),
    icon: 'globe',
  });
}

function openedSpace({ spaceId, sourceType, role, noteId, rootFolderId, categoryId }) {
  // A folder workspace opens on its root folder, a shared calendar on
  // the calendar surface — only note spaces open a single note.
  const openNoteId = sourceType === 'note' ? noteId : '';

  history.replaceState(
    { noteId: openNoteId },
    '',
    openNoteId ? '#' + encodeURIComponent(openNoteId) : location.pathname
  );

  return {
    noteId: openNoteId,
    folderId: rootFolderId || '',
    categoryId: categoryId || '',
    sourceType,
    role,
    spaceId,
  };
}

async function ensurePlaceholderNote(record, title = '') {
  if (state.notes.has(record.noteId)) return;

  const note = {
    id: record.noteId,
    title: title || record.title || t('sharing.sharedNoteTitle'),
    type: 'markdown',
    folderId: null,
    tags: ['shared'],
    pinned: false,
    created: Date.now(),
    updated: Date.now(),
    spaceId: record.spaceId,
    spaceRole: record.role,
  };

  state.notes.set(note.id, note);
  await store.notes.put(note);
}

/**
 * Mount a space from the key bundle of an accepted invitation
 * (space-invites.js). The server's member row is the
 * authoritative role; the bundle only carries key material.
 */
export async function mountSpaceFromInvite({
  spaceId,
  title = '',
  sourceType = 'note',
  bundle = {},
  invitedBy = '',
}) {
  if (!spaceId || !bundle.k) return null;

  const existing = await store.spaces.get(spaceId);

  if (existing?.role === 'owner' || existing?.server) return null;

  let meta = null;

  try {
    meta = await apiGetSpace(spaceId);
  } catch (err) {
    console.warn('[YANTA Spaces] invite for inaccessible space', spaceId, err);
    return null;
  }

  const role = meta.role === 'write' ? 'write' : 'read';
  const epoch = Number(bundle.ep || meta.webrtcEpoch || 1);

  // Re-deliveries with the same key material and role are no-ops.
  if (
    existing &&
    existing.role === role &&
    existing.epoch === epoch &&
    existing.rootKey === bundle.k &&
    (existing.writerSecret || '') === (bundle.ws || '')
  ) {
    return state.spaces.get(spaceId) || mountSpace(existing);
  }

  const kind = ['folder', 'calendar'].includes(meta.sourceType)
    ? meta.sourceType
    : sourceType;

  const record = {
    spaceId,
    noteId: existing?.noteId || (kind === 'note' ? `spacenote_${spaceId}` : ''),
    rootFolderId: existing?.rootFolderId || '',
    categoryId: existing?.categoryId || '',
    role,
    sourceType: kind,
    title: title || existing?.title || '',
    rootKey: bundle.k,
    readToken: '',
    writeToken: '',
    writerSecret: bundle.ws || '',
    epoch,
    signalingTopic: meta.signalingTopic,
    invitedBy,
  };

  if (kind === 'note') {
    await ensurePlaceholderNote(record, title);

    // A role change (e.g. viewer promoted to editor) must reach the
    // already-materialized note, otherwise the editor stays locked.
    const note = state.notes.get(record.noteId);

    if (note?.spaceId === spaceId && note.spaceRole !== role) {
      note.spaceRole = role;
      await store.notes.put(note);
    }
  }

  await store.spaces.put(record);

  // Rotation / role change: remount so WebRTC creds and observers
  // match the new material.
  if (state.spaces.has(spaceId)) {
    unmountSpace(spaceId);
  }

  const session = await mountSpace(record);

  if (!existing) {
    const unnamed = kind === 'folder'
      ? t('spaces.received.folder')
      : kind === 'calendar' ? t('spaces.received.calendar') : t('spaces.received.note');

    toast(record.title ? t('spaces.received.named', { name: record.title }) : unnamed, 'success');
  }

  return session;
}

export async function leaveSpace(spaceId) {
  const record = await store.spaces.get(spaceId);

  unmountSpace(spaceId);

  if (!record) return;

  if (record.role !== 'owner') {
    import('./space-invites.js').then((m) => m.returnAccess(spaceId)).catch(() => {});
  }

  try {
    await store.settings.set(`space.${spaceId}.state`, null);
  } catch {}

  await store.spaces.del(spaceId);
  await destroySpacePeopleDoc(spaceId);

  // Recipients drop everything they materialized from the space; the
  // owner keeps their own notes and folders untouched.
  if (record.role !== 'owner') {
    for (const note of [...state.notes.values()]) {
      if (note.spaceId !== spaceId) continue;

      state.notes.delete(note.id);
      await store.notes.del(note.id);

      if (state.currentNoteId === note.id) state.currentNoteId = null;
    }

    for (const folder of [...state.folders.values()]) {
      if (folder.spaceId !== spaceId) continue;

      state.folders.delete(folder.id);
      await store.folders.del(folder.id);
    }
  }

  if (record.sourceType === 'folder') {
    await destroyWorkspaceDoc(spaceId);
  }

  if (record.sourceType === 'calendar') {
    await cleanupCalendarSpaceLocal(spaceId, record);
  }

  emitSpaceChanged(spaceId);
}

/**
 * Drop everything a calendar space materialized locally: the calendar
 * doc, the change feed, and placeholder notes that only existed
 * because they were linked to shared events. The recipient's mounted
 * category and events disappear with the doc; the owner's own events
 * stay untouched in their vault.
 */
async function cleanupCalendarSpaceLocal(spaceId, record) {
  for (const note of [...state.notes.values()]) {
    if (note.spaceId !== spaceId) continue;

    state.notes.delete(note.id);
    await store.notes.del(note.id);

    if (state.currentNoteId === note.id) state.currentNoteId = null;
  }

  await destroyCalendarDoc(spaceId);
  await clearCalendarFeed(spaceId);

  // The calendar module re-hydrates and drops the mounted category.
  window.dispatchEvent(new CustomEvent('yanta-calendar-space-applied', {
    detail: { spaceId, removed: true },
  }));

  if (record?.role !== 'owner' && record?.categoryId) {
    const { forgetCategoryPersonalPrefs } = await import('../calendar-personal.js');
    forgetCategoryPersonalPrefs(record.categoryId);
  }
}

// ---------------- startup restore --------------------------------

/**
 * Mount every persisted space.
 *
 * @param {object} options
 * @param {boolean} options.prune  Drop records whose local source is gone.
 *   Only the startup pass may do this. When shares arrive later through
 *   vault sync, the note or folder they point at can still be on its way,
 *   and pruning then would delete a perfectly good share — including its
 *   keys, which nothing can hand back.
 */
export async function restoreSpaces({ prune = true } = {}) {
  let records = [];

  try {
    records = await store.spaces.all();
  } catch {
    return;
  }

  for (const record of records) {
    if (!prune) {
      mountSpace(record).catch((err) => {
        console.warn('[YANTA Spaces] restore failed', record.spaceId, err);
      });

      continue;
    }

    // A stale share: its local source is gone (owner deleted the note
    // or folder, recipient deleted their materialized copy). Calendar
    // categories are not hydrated yet at this point, so calendar spaces
    // are never dropped here — deleting a shared category stops its
    // share explicitly instead.
    const sourceGone =
      record.sourceType === 'calendar'
        ? false
        : record.sourceType === 'folder'
          ? record.rootFolderId && !state.folders.has(record.rootFolderId)
          : !state.notes.has(record.noteId);

    // Recipients of a folder space materialize their root folder on the
    // first pull, so a missing root folder is normal on a fresh mount.
    const notYetMaterialized =
      record.sourceType === 'folder' &&
      record.role !== 'owner' &&
      !record.rootFolderId;

    if (sourceGone && !notYetMaterialized) {
      // Local cleanup only — see removeLocalSpaceRecordOnly.
      await removeLocalSpaceRecordOnly(record.spaceId);
      await store.settings.set(`space.${record.spaceId}.state`, null).catch(() => {});
      continue;
    }

    mountSpace(record).catch((err) => {
      console.warn('[YANTA Spaces] restore failed', record.spaceId, err);
    });
  }

  scheduleOwnedSpaceHealthCheck(records);
}

/*
  Shares that arrive with the vault — a device that was just paired, or
  one that lost its storage and got everything back from the recovery
  key — land in store.spaces after the sync engine hydrated the vault.
  Mount them as soon as they show up instead of only on the next reload,
  and never prune on this path (see restoreSpaces).
*/
let vaultSpaceListenerInstalled = false;

export function installVaultSpaceRestore() {
  if (vaultSpaceListenerInstalled) return;
  vaultSpaceListenerInstalled = true;

  window.addEventListener('yanta-vault-spaces-changed', (e) => {
    /*
      A share stopped on another device: tear the live session down here
      too, or this device would keep writing into a space it has already
      been removed from.
    */
    for (const spaceId of e.detail?.removed || []) {
      try {
        unmountSpace(spaceId);
      } catch (err) {
        console.warn('[YANTA Spaces] unmount after unshare failed', spaceId, err);
      }
    }

    restoreSpaces({ prune: false }).catch((err) => {
      console.warn('[YANTA Spaces] restore after vault sync failed', err);
    });
  });
}

// ---------------- owner link-health notice -----------------------
//
// If a public link went viral enough to hit protective limits, the
// owner is the one who wants to know. One deferred, quiet check per
// session; one toast per space per day.

let spaceHealthCheckScheduled = false;

function scheduleOwnedSpaceHealthCheck(records) {
  if (spaceHealthCheckScheduled) return;
  spaceHealthCheckScheduled = true;

  const owned = records.filter((r) => r.role === 'owner').slice(0, 12);
  if (!owned.length) return;

  setTimeout(async () => {
    const day = 24 * 60 * 60 * 1000;

    for (const record of owned) {
      let meta = null;

      try {
        meta = await apiGetSpace(record.spaceId, record);
      } catch {
        continue;
      }

      const stats = meta?.linkStats;
      if (!stats) continue;

      const incidentAt = Math.max(Number(stats.throttledAt || 0), Number(stats.quotaHitAt || 0));
      if (!incidentAt || Date.now() - incidentAt > day) continue;

      const noticeKey = `space.${record.spaceId}.lastThrottleNotice`;
      const lastNotice = await store.settings.get(noticeKey, 0).catch(() => 0);
      if (incidentAt <= Number(lastNotice || 0)) continue;

      await store.settings.set(noticeKey, incidentAt).catch(() => {});

      const count = Number(stats.linkOpens || 0);
      toast(
        record.title
          ? t('spaces.popular.named', { name: record.title, count })
          : t('spaces.popular.unnamed', { count }),
        'success'
      );
    }
  }, 12_000);
}

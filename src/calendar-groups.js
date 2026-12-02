// ============================================================
// YANTA — one event in several calendars (storage)
//
// Groups live in the author's private VaultDoc (map `eventGroups`), so
// they follow the author to every device and never into a share:
//
//   groupId -> { id, ids: [eventId, …], updated }
//
// The first id is the entry as it was created; it is the one shown while
// its calendar is visible. A group nobody needs any more keeps its key
// with no ids (and a fresh stamp), so a device that still has the old
// value cannot bring it back on the next merge.
//
// The rules (what travels between copies, how a group is drawn) are in
// calendar-groups-core.js.
// ============================================================

import { safeJsonClone, vaultEventGroupsMap, getVaultDoc } from './sync2/vault-doc.js';

const ORIGIN = 'calendar-groups';

let indexedMap = null;
let index = null; // eventId -> groupId

function groupsMap() {
  return vaultEventGroupsMap();
}

function currentIndex() {
  const map = groupsMap();

  // The VaultDoc can be swapped (compaction, wipe): watch the live one.
  if (map !== indexedMap) {
    indexedMap = map;
    index = null;
    map.observe(() => {
      if (indexedMap === map) index = null;
    });
  }

  if (!index) {
    index = new Map();
    for (const [groupId, group] of map) {
      for (const id of group?.ids || []) index.set(String(id), String(groupId));
    }
  }

  return index;
}

/** Every group with members, as { id, ids }. */
export function calendarEventGroups() {
  const out = [];
  for (const [id, group] of groupsMap()) {
    if (group?.ids?.length > 1) out.push({ id: String(id), ids: group.ids.map(String) });
  }
  return out;
}

/** The group an event belongs to, or null. */
export function groupForEvent(eventId) {
  if (!eventId) return null;

  const groupId = currentIndex().get(String(eventId));
  if (!groupId) return null;

  const group = groupsMap().get(groupId);
  return group?.ids?.length > 1 ? { id: groupId, ids: group.ids.map(String) } : null;
}

/** Writes a group's members; one or none left dissolves it. */
export function setGroupMembers(groupId, ids) {
  const clean = [...new Set((ids || []).filter(Boolean).map(String))];
  const id = String(groupId || `grp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);

  getVaultDoc().transact(() => {
    groupsMap().set(id, safeJsonClone({
      id,
      ids: clean.length > 1 ? clean : [],
      updated: Date.now(),
    }));
  }, ORIGIN);

  index = null;
  return id;
}

/** Takes one event out of its group (it was deleted, or moved away). */
export function leaveGroup(eventId) {
  const group = groupForEvent(eventId);
  if (!group) return;

  setGroupMembers(group.id, group.ids.filter((id) => id !== String(eventId)));
}

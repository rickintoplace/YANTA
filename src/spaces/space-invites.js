// ============================================================
// YANTA Shared Spaces — sharing with people
//
// The `share` mail of the inbox (src/inbox/inbox.js): an owner offers a
// calendar, folder or note to a person, who accepts or declines. The sealed
// message carries the space keys; the row next to it names the space and the
// role, which the server turns into access the moment the person accepts.
//
//   offer      shareWithPerson()       pending until answered
//   role       setPersonRole()         same row, new role
//   remove     removePerson()          role `none` ends access and withdraws
//                                      an offer nobody answered
//
// A writer who leaves or is downgraded takes the write keys along, so those
// are rotated and sent again, silently, to everybody who still writes.
// Accepted rows apply themselves: whatever changes later (keys, role) needs
// no second tap.
// ============================================================

import { state, store, toast } from '../core.js';
import { t } from '../i18n/index.js';
import { accountEmail } from '../inbox/account.js';
import {
  answerMail, archiveMail, findSent, isOpenCard, isUnread, mailRows, markRead, recipientOf, refreshInboxContacts,
  registerContactSource, registerMail, rowStamp, sendMail, sendNow,
} from '../inbox/inbox.js';
import { contactName } from '../calendar-mail.js';
import { spaceParticipants, refreshSpaceRoster, publishSpaceRoster } from './space-people.js';
import {
  apiListSpaceMembers, apiRemoveSpaceMember, leaveSpace, mountSpaceFromInvite, rotateSpaceWriteAccess,
} from './space-session.js';

const KIND = 'share';
const sent = spaceId => mailRows(KIND).filter(row => row.mine && row.message.ref === spaceId);

// Contacts the spaces already know: names for account ids, addresses for
// hashes. Nothing of it is sent anywhere except account ids of people who
// published theirs to us.
registerContactSource(async () => {
  const found = [];
  for (const [spaceId, { record }] of state.spaces) {
    // Accounts of another server cannot be written to from here.
    if (record.server) continue;
    for (const person of await spaceParticipants(spaceId)) {
      if (person.isMe) continue;
      const email = person.ids.find(id => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(id)) || '';
      const id = person.mailId || person.ids.find(known => known.startsWith('usr_')) || '';
      const fields = { name: person.name === email ? '' : person.name, email };
      if (id) found.push({ id, ...fields });
      if (email) found.push({ emailHash: await hash(email), ...fields });
    }
  }
  return found;
});

async function hash(email) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.trim().toLowerCase()));
  return [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2, '0')).join('');
}

// ---------------- owner ------------------------------------------

function messageFor(record, to, person, role) {
  const granted = role !== 'none';
  return {
    message: {
      v: 1, kind: KIND, ref: record.spaceId, to, person: person || '', author: accountEmail(),
      share: {
        sourceType: record.sourceType || 'note',
        // The default calendar nobody renamed is "General" to its owner only.
        title: (record.sourceType === 'calendar' && record.title === 'General' ? '' : record.title) || '',
        // Only writers receive the writer secret — readers must never be
        // able to derive the writers' WebRTC room credentials.
        ...(granted && { bundle: { k: record.rootKey, ep: record.epoch || 1, ...(role === 'write' && record.writerSecret && { ws: record.writerSecret }) } }),
      },
    },
    space: record.spaceId,
    role,
  };
}

const recordOf = spaceId => state.spaces.get(spaceId)?.record || store.spaces.get(spaceId);

/** Offers a space to a person (account id or e-mail address). */
export async function shareWithPerson(spaceId, { to, name = '', role = 'read' }) {
  const delivered = await sendNow({ ...messageFor(await recordOf(spaceId), to, name, role), notify: true });
  // The first person starts the share, and with that the dialog is drawn
  // anew: whoever shows the people now has to hear of this one.
  window.dispatchEvent(new CustomEvent('yanta-space-members-changed', { detail: { spaceId } }));
  return delivered;
}

/**
 * Everybody the owner shares a space with: members, and offers that are
 * still open. { key, to, userId, name, email, role, status }
 */
export async function peopleOfSpace(spaceId) {
  const members = await apiListSpaceMembers(spaceId);
  const offers = sent(spaceId);
  const people = [];
  const named = await spaceParticipants(spaceId).catch(() => []);

  for (const member of members) {
    const offer = offers.find(row => row.recipient === member.userId);
    const known = named.find(person => person.ids.includes(member.userId) || person.mailId === member.userId);
    const email = offer?.message.to.includes('@') ? offer.message.to : known?.ids.find(id => /^[^@\s]+@[^@\s]+$/.test(id)) || '';
    member.name = offer?.person || contactName(member.userId) || known?.name || '';
    people.push({
      key: member.userId, to: offer?.message.to || member.userId, userId: member.userId,
      name: member.name || email || t('calendarShare.someone'), email, role: member.role, status: 'joined',
    });
  }
  for (const row of offers) {
    if (row.role === 'none' || people.some(person => person.userId === row.recipient)) continue;
    const to = recipientOf(row);
    people.push({
      key: row.channel, to, userId: '', name: row.message.person || contactName(to) || to,
      email: to.includes('@') ? to : '', role: row.role, status: row.status === 'declined' ? 'declined' : 'pending',
    });
  }
  publishSpaceRoster(spaceId, members).catch(() => {});
  return people;
}

/** New write keys for the space, handed on to everybody who still writes. */
async function renewWriteAccess(spaceId) {
  const record = await rotateSpaceWriteAccess(spaceId);
  const members = await apiListSpaceMembers(spaceId);
  const jobs = sent(spaceId).filter(row => row.role === 'write' && row.status !== 'declined')
    .map(row => ({ ...messageFor(record, row.message.to, row.message.person, 'write'), notify: false }));
  for (const member of members) {
    if (member.role !== 'write' || sent(spaceId).some(row => row.recipient === member.userId)) continue;
    jobs.push({ ...messageFor(record, member.userId, '', 'write'), notify: false });
  }
  await sendMail(jobs);
}

export async function setPersonRole(spaceId, person, role) {
  await sendNow({ ...messageFor(await recordOf(spaceId), person.to, person.name, role), notify: false });
  if (person.role === 'write' && role === 'read' && person.status === 'joined') await renewWriteAccess(spaceId);
  await refreshSpaceRoster(spaceId, { force: true });
}

export async function removePerson(spaceId, person) {
  if (findSent(KIND, spaceId, person.to)) {
    await sendNow({ ...messageFor(await recordOf(spaceId), person.to, person.name, 'none'), notify: false });
  } else {
    await apiRemoveSpaceMember(spaceId, person.userId);
  }
  if (person.role === 'write' && person.status === 'joined') await renewWriteAccess(spaceId);
  await refreshSpaceRoster(spaceId, { force: true });
}

/** The owner stops sharing: withdraw every offer while the space exists. */
export async function withdrawOffers(spaceId) {
  const record = await recordOf(spaceId);
  if (!record || record.role !== 'owner') return;
  await Promise.allSettled(sent(spaceId).filter(row => row.role !== 'none').map(row =>
    sendNow({ ...messageFor(record, row.message.to, row.message.person, 'none'), notify: false })));
}

// ---------------- recipient --------------------------------------

const offerFor = spaceId => mailRows(KIND).find(row => !row.mine && row.message.ref === spaceId);

function mount(row) {
  const { ref, share, author } = row.message;
  return mountSpaceFromInvite({
    spaceId: ref, title: shareTitle(share, author || row.from), sourceType: share.sourceType, bundle: share.bundle,
    invitedBy: author || row.from,
  });
}

/** Accepts an offer and opens the access it describes. */
export async function acceptShare(row) {
  if (row.status !== 'accepted') await answerMail(row, { status: 'accepted' }, { join: true });
  const session = await mount(row);
  refreshInboxContacts();
  if (!session) throw new Error('share');
  return session;
}

export const declineShare = row => answerMail(row, { status: 'declined' });

/** I left a space: give the access back, and tell the owner. */
export async function returnAccess(spaceId) {
  const row = offerFor(spaceId);
  if (row?.status === 'accepted' && row.role !== 'none') await answerMail(row, { status: 'declined' });
}

/** Everything the inbox shows about shares, newest first. */
export function shareCards() {
  return mailRows(KIND).filter(row => isOpenCard(row) && (row.mine ? row.status : row.role !== 'none'))
    .sort((a, b) => rowStamp(b) - rowStamp(a));
}
export const shareNeedsAnswer = row => !row.mine && !row.status && row.role !== 'none';
export const isNewShare = row => shareNeedsAnswer(row) || isUnread(row);
export const markShareRead = row => markRead([row]);
export const archiveShare = row => archiveMail([row]);

const sourceTypes = ['note', 'folder', 'calendar'];
const openInbox = () => import('../calendar-inbox-ui.js').then(ui => ui.openInvitations());
/** The name of what is shared; `owner` is whose it is. */
export const shareTitle = (share, owner = '') => share.title ||
  (owner && share.sourceType === 'calendar' ? t('invite.share.calendarOf', { name: owner }) : t('invite.share.untitled.' + share.sourceType));

registerMail(KIND, {
  valid({ v, ref, author, share }, item) {
    return v === 1 && item.space === ref && typeof author === 'string' && sourceTypes.includes(share?.sourceType) &&
      typeof share.title === 'string' && (item.role === 'none' || typeof share.bundle?.k === 'string');
  },
  // New keys for what I already have are no news.
  isNews: (row, previous) => (row.role === 'none') !== (previous.role === 'none'),
  async incoming(row) {
    const { ref, author, share } = row.message;
    const record = await store.spaces.get(ref);
    if (record?.role === 'owner') return null;
    if (row.role === 'none') {
      if (!record) return null;
      await leaveSpace(ref);
      toast(t('invite.share.ended', { name: author || row.from, title: shareTitle(share, author || row.from) }));
      return null;
    }
    if (record) {
      // New keys or another role for something I already have.
      await mount(row);
      if (row.status !== 'accepted') await answerMail(row, { status: 'accepted' }, { join: true, notify: false });
      return null;
    }
    if (row.status) return null;
    return { text: t('invite.notice.share', { name: author || row.from, title: shareTitle(share, author || row.from) }), open: openInbox };
  },
  async answered(row) {
    const { ref, share, person, to } = row.message;
    if (!row.status) return null;
    refreshSpaceRoster(ref, { force: true }).catch(() => {});
    window.dispatchEvent(new CustomEvent('yanta-space-members-changed', { detail: { spaceId: ref } }));
    return {
      text: t(row.status === 'accepted' ? 'invite.share.joined' : 'invite.share.declined', { name: row.person || person || to, title: shareTitle(share) }),
      open: openInbox,
    };
  },
});

export const isOwnAddress = email => String(email).trim().toLowerCase() === accountEmail();

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { inboxFixture } from './fixture.js';

/*
  Two people with their own copy of the whole client (module graph, state,
  settings, vault) talking through the real worker module.
*/
// A module imported while the app runs is resolved in the newest module
// graph, so those mocks ask who is acting instead of knowing it.
let acting;

async function device(userId, worker, settings = new Map()) {
  vi.resetModules();
  const state = { calendarEvents: new Map(), calendarCategories: new Map([['cal_default', { id: 'cal_default', name: 'Own' }], ['work', { id: 'work', name: 'Work' }]]), spaces: new Map() };
  const notices = [];
  const spaces = new Map();
  vi.doMock('../../src/core.js', () => ({
    state,
    store: {
      settings: { get: async (key, fallback) => settings.has(key) ? structuredClone(settings.get(key)) : fallback, set: async (key, value) => { settings.set(key, structuredClone(value)); } },
      spaces: { get: async id => spaces.get(id) },
    },
    toast: text => notices.push(text), actionToast: text => notices.push(text),
    isPrivateCarrier: () => false,
  }));
  vi.doMock('../../src/i18n/index.js', () => ({ getLocale: () => 'en', t: (key, vars) => vars ? key + ' ' + Object.values(vars).join('|') : key }));
  vi.doMock('../../src/cloud/cloud-api.js', () => ({
    apiFetch: async (path, options) => {
      const { data, status = 200 } = await worker.request(userId, path.slice('/api/inbox/'.length), options?.body);
      if (status >= 400) throw Object.assign(new Error(data.error), { status, response: data });
      return data;
    },
    cloudMe: async () => ({}),
  }));
  vi.doMock('../../src/sync2/app-engine.js', () => ({ getSync2SyncKey: async () => Buffer.from(acting.padEnd(32, '.')).toString('base64url') }));
  const vault = new Map();
  vault.doc = { transact: run => run() };
  vi.doMock('../../src/sync2/vault-doc.js', () => ({ vaultInvitesMap: () => vault }));
  vi.doMock('../../src/dialogs.js', () => ({}));
  const session = {
    leaveSpace: vi.fn(async id => { spaces.delete(id); }),
    mountSpaceFromInvite: vi.fn(async ({ spaceId, ...rest }) => { spaces.set(spaceId, { spaceId, role: 'write', ...rest }); return { spaceId }; }),
    rotateSpaceWriteAccess: vi.fn(async id => Object.assign(spaces.get(id), { writerSecret: 'rotated', epoch: 2 })),
    apiListSpaceMembers: async id => worker.db.prepare('SELECT user_id userId, role FROM space_members WHERE space_id=? AND revoked_at IS NULL').all(id),
    apiRemoveSpaceMember: vi.fn(),
  };
  vi.doMock('../../src/spaces/space-session.js', () => session);
  vi.doMock('../../src/spaces/space-people.js', () => ({ spaceParticipants: async () => [], refreshSpaceRoster: async () => {}, publishSpaceRoster: async () => {} }));
  vi.doMock('../../src/spaces/event-author.js', () => ({ eventSpaceId: ev => ev.spaceId || '' }));

  const inbox = await import('../../src/inbox/inbox.js');
  const mail = await import('../../src/calendar-mail.js');
  const shares = await import('../../src/spaces/space-invites.js');
  const participation = await import('../../src/calendar-participation.js');
  const account = await import('../../src/inbox/account.js');
  mail.setupMail(() => {});
  const as = module => Object.fromEntries(Object.entries(module).map(([name, value]) =>
    [name, typeof value === 'function' ? (...args) => { acting = userId; return value(...args); } : value]));
  return {
    state, settings, notices, spaces, session, vault, participation, account,
    inbox: as(inbox), mail: as(mail), shares: as(shares),
    // Contacts are asked for every ten minutes; a test does not wait.
    sync: () => { acting = userId; inbox.refreshInboxContacts(); return inbox.syncInbox(); },
    merge: () => { for (const [id, ev] of state.calendarEvents) if (ev.mailOnly) state.calendarEvents.delete(id); mail.mergeMail(ev => ({ ...ev })); },
    grid: () => [...state.calendarEvents.values()].filter(ev => ev.mailOnly),
  };
}

const ANNA = 'anna@example.org';
const dinner = { id: 'dinner', title: 'Dinner', start: '2030-01-10T18:00:00.000Z', end: '2030-01-10T20:00:00.000Z', noteId: 'secret-note', reminders: [10] };

describe('inviting somebody by address', () => {
  let worker, alex, anna;
  beforeEach(async () => {
    worker = inboxFixture();
    anna = await device('usr_annaanna', worker);
    await anna.sync();
    alex = await device('usr_alexalex', worker);
    await alex.sync();
  });

  const organise = (person, patch = {}) => {
    const ev = { ...dinner, ...patch, organizer: { uri: alex.account.accountUri(), name: 'Alex', status: 'accepted' }, attendees: [person] };
    alex.state.calendarEvents.set(ev.id, ev);
    return ev;
  };

  it('arrives in the app, is answered there, and the answer is the one of the person invited', async () => {
    const person = alex.mail.personForEmail('Anna@Example.org ');
    expect(person).toEqual({ uri: 'mailto:' + ANNA, name: ANNA });
    const ev = organise(person);
    await alex.mail.queueMail(ev, { invite: [person.uri] });
    await alex.sync();
    expect(JSON.stringify(worker.db.prepare('SELECT * FROM inbox_mail').all())).not.toMatch(/Dinner|anna@example/);
    expect(worker.pushes).toMatchObject([{ to: 'usr_annaanna', type: 'event' }]);

    await anna.sync();
    const [card] = anna.mail.eventCards();
    expect(card).toMatchObject({ received: true, event: { title: 'Dinner' } });
    expect(JSON.stringify(card.event)).not.toContain('secret-note');
    expect(anna.mail.needsAnswer(card)).toBe(true);

    // A stranger's invitation waits in the inbox and is not in the calendar.
    anna.merge();
    expect(anna.grid()).toEqual([]);
    await anna.mail.replyMail(card.entries[0], 'accepted', { note: 'I bring dessert', calendar: 'work' });
    anna.merge();
    expect(anna.grid()).toMatchObject([{ title: 'Dinner', categoryId: 'work', mailStatus: 'accepted', organizer: { name: 'alex@example.org' } }]);

    await alex.sync();
    expect(alex.participation.participantsFor(ev)).toMatchObject([{ status: 'accepted', message: 'I bring dessert' }]);
    // Now that Anna answered, the account behind the address is known.
    expect(alex.mail.personName(person)).toBe(ANNA);
    expect(alex.mail.inviteCandidates()).toMatchObject([{ uri: 'yanta:usr_annaanna', name: ANNA, email: ANNA }]);
    expect(alex.mail.personForEmail(ANNA).uri).toBe('yanta:usr_annaanna');
  });

  it('does not write to people who are merely on the list', async () => {
    organise({ uri: 'mailto:' + ANNA, name: 'Anna' });
    await alex.mail.queueMail(alex.state.calendarEvents.get('dinner'));
    await alex.sync();
    expect(worker.db.prepare('SELECT COUNT(*) n FROM inbox_mail').get().n).toBe(0);
  });

  it('interrupts for a new time, not for a new description, and says when it is off', async () => {
    const person = { uri: 'mailto:' + ANNA, name: 'Anna' };
    await alex.mail.queueMail(organise(person), { invite: [person.uri] });
    await alex.sync();
    await alex.mail.queueMail(organise(person, { description: 'Bring shoes' }));
    await alex.sync();
    expect(worker.pushes).toHaveLength(1);
    await alex.mail.queueMail(organise(person, { start: '2030-01-10T19:00:00.000Z' }));
    await alex.sync();
    expect(worker.pushes).toHaveLength(2);
    await anna.sync();
    const [opened] = anna.mail.eventCards();
    await anna.mail.replyMail(opened.entries[0], 'accepted');
    expect(anna.inbox.isChanged(opened.entries[0])).toBe(false);
    // Seen and hidden stays seen and hidden when only the wording changes.
    await anna.mail.archiveCard(opened);
    const moved = { start: '2030-01-10T19:00:00.000Z' };
    await alex.mail.queueMail(organise(person, { ...moved, description: 'Bring old shoes' }));
    await alex.sync();
    await anna.sync();
    expect(anna.mail.eventCards()).toEqual([]);
    await alex.mail.queueMail(organise(person, { ...moved, location: 'Garden' }));
    await alex.sync();
    await anna.sync();
    expect(anna.inbox.isChanged(anna.mail.eventCards()[0].entries[0])).toBe(true);
    await alex.mail.queueMail({ ...organise(person), attendees: [] });
    await alex.sync();
    await anna.sync();
    const [card] = anna.mail.eventCards();
    expect(anna.inbox.isCancelled(card.entries[0])).toBe(true);
    expect(anna.mail.needsAnswer(card)).toBe(false);
  });

  it('answers one date of a series without deciding about the others', async () => {
    const person = { uri: 'mailto:' + ANNA, name: 'Anna' };
    const ev = organise(person, { recurrence: { rrule: 'FREQ=WEEKLY' } });
    await alex.mail.queueMail(ev, { invite: [person.uri] });
    await alex.sync();
    await anna.sync();
    const [row] = anna.mail.eventCards()[0].entries;
    await anna.mail.replyMail(row, 'accepted');
    await anna.mail.replyMail(row, 'declined', { occurrence: '2030-01-17' });
    anna.merge();
    expect(anna.grid()[0]).toMatchObject({ mailStatus: 'accepted', recurrenceOverrides: { '2030-01-17': { mailStatus: 'declined' } } });
    await alex.sync();
    expect(alex.notices.at(-1)).toMatch(/^invite\.replyOn\.declined/);
    const on = occurrenceKey => alex.participation.participantsFor({ ...ev, recurrenceMasterId: ev.id, occurrenceKey })[0].status;
    expect([on('2030-01-10'), on('2030-01-17')]).toEqual(['accepted', 'declined']);
  });

  it('keeps an invitation made offline and sends it later', async () => {
    const person = { uri: 'mailto:' + ANNA, name: 'Anna' };
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await alex.mail.queueMail(organise(person), { invite: [person.uri] });
    expect(alex.inbox.isWaiting('event', 'dinner', ANNA)).toBe(true);
    online.mockRestore();
    await alex.sync();
    expect(alex.inbox.isWaiting('event', 'dinner', ANNA)).toBe(false);
  });

  it('opens without a connection on what the device already has', async () => {
    const person = { uri: 'mailto:' + ANNA, name: 'Anna' };
    await alex.mail.queueMail(organise(person), { invite: [person.uri] });
    await alex.sync();
    await anna.sync();
    const again = await device('usr_annaanna', { ...worker, request: async () => { throw new TypeError('offline'); } }, anna.settings);
    await again.sync();
    expect(again.inbox.signedIn()).toBe(true);
    expect(again.mail.eventCards()).toMatchObject([{ event: { title: 'Dinner' } }]);
    const out = await device('usr_annaanna', { ...worker, request: async () => ({ status: 401, data: {} }) }, anna.settings);
    await out.sync();
    expect(out.inbox.signedIn()).toBe(false);
  });

  it('reaches somebody who signs up afterwards, once they ask for it', async () => {
    worker.db.prepare("DELETE FROM users WHERE id='usr_maxmaxma'").run();
    const person = { uri: 'mailto:max@example.org', name: 'Max' };
    await alex.mail.queueMail(organise(person), { invite: [person.uri] });
    await alex.sync();
    expect(worker.pushes).toHaveLength(0);
    worker.db.prepare("INSERT INTO users VALUES ('usr_maxmaxma','max@example.org',NULL)").run();
    const max = await device('usr_maxmaxma', worker);
    await max.sync();
    const [locked] = max.inbox.unreadableRows();
    expect(locked.from).toBe('alex@example.org');
    await max.inbox.askAgain(locked);
    await alex.sync();
    await max.sync();
    expect(max.inbox.unreadableRows()).toEqual([]);
    expect(max.mail.eventCards()).toMatchObject([{ event: { title: 'Dinner' } }]);
  });
});

describe('sharing with somebody by address', () => {
  it('gives access when they accept, hands on new keys, and takes it back', async () => {
    const worker = inboxFixture();
    const anna = await device('usr_annaanna', worker);
    await anna.sync();
    const alex = await device('usr_alexalex', worker);
    await alex.sync();
    alex.spaces.set('space', { spaceId: 'space', role: 'owner', sourceType: 'calendar', title: 'Family', rootKey: 'root', writerSecret: 'writer', epoch: 1 });
    const members = () => worker.db.prepare('SELECT user_id, role FROM space_members WHERE revoked_at IS NULL').all().map(row => ({ ...row }));

    await alex.shares.shareWithPerson('space', { to: ANNA, name: ANNA, role: 'write' });
    expect(await alex.shares.peopleOfSpace('space')).toMatchObject([{ to: ANNA, status: 'pending', role: 'write' }]);
    expect(members()).toEqual([]);

    await anna.sync();
    const [offer] = anna.shares.shareCards();
    expect(anna.shares.shareNeedsAnswer(offer)).toBe(true);
    await anna.shares.acceptShare(offer);
    expect(anna.session.mountSpaceFromInvite).toHaveBeenLastCalledWith(expect.objectContaining({
      spaceId: 'space', title: 'Family', sourceType: 'calendar', bundle: { k: 'root', ws: 'writer', ep: 1 }, invitedBy: 'alex@example.org' }));
    expect(members()).toEqual([{ user_id: 'usr_annaanna', role: 'write' }]);

    await alex.sync();
    const [person] = await alex.shares.peopleOfSpace('space');
    expect(person).toMatchObject({ name: ANNA, email: ANNA, status: 'joined', role: 'write' });

    // May only read from now on: the write keys she had stop working.
    await alex.shares.setPersonRole('space', person, 'read');
    expect(alex.session.rotateSpaceWriteAccess).toHaveBeenCalledWith('space');
    expect(members()).toEqual([{ user_id: 'usr_annaanna', role: 'read' }]);
    await anna.sync();
    expect(anna.session.mountSpaceFromInvite.mock.lastCall[0].bundle.ws).toBeUndefined();

    await alex.shares.removePerson('space', { ...person, role: 'read' });
    expect(members()).toEqual([]);
    await anna.sync();
    expect(anna.session.leaveSpace).toHaveBeenCalledWith('space');
    expect(await alex.shares.peopleOfSpace('space')).toEqual([]);
  });

  it('gives the access back when somebody leaves', async () => {
    const worker = inboxFixture();
    const anna = await device('usr_annaanna', worker);
    await anna.sync();
    const alex = await device('usr_alexalex', worker);
    await alex.sync();
    alex.spaces.set('space', { spaceId: 'space', role: 'owner', sourceType: 'note', title: 'List', rootKey: 'root', epoch: 1 });
    await alex.shares.shareWithPerson('space', { to: ANNA, role: 'read' });
    await anna.sync();
    await anna.shares.acceptShare(anna.shares.shareCards()[0]);
    await anna.shares.returnAccess('space');
    await alex.sync();
    expect(await alex.shares.peopleOfSpace('space')).toMatchObject([{ status: 'declined' }]);
  });
});

import { beforeEach, describe, it, expect, vi } from 'vitest';

vi.mock('../../src/core.js', async importOriginal => {
  const { el, escapeHtml, escapeAttr } = await importOriginal();
  return { el, escapeHtml, escapeAttr, lucide: () => '', toast: vi.fn(), state: { calendarEvents: new Map() } };
});
vi.mock('../../src/i18n/index.js', () => ({ t: (key, vars) => vars ? key + ' ' + Object.values(vars).join('|') : key }));
vi.mock('../../src/spaces/event-author.js', () => ({ eventSpaceId: ev => ev.categoryId === 'shared' ? 'space' : '' }));
vi.mock('../../src/spaces/space-identity.js', () => ({ isOwnIdentity: () => false }));
vi.mock('../../src/inbox/inbox.js', () => ({
  registerMail: () => {}, registerContactSource: () => {}, findSent: () => null, isWaiting: () => false, isCancelled: () => false, inboxReady: () => true, signedIn: vi.fn(() => true),
}));
vi.mock('../../src/calendar-invite-sheet.js', () => ({ openInviteLinks: vi.fn() }));
vi.mock('../../src/calendar-invites.js', () => ({ guestLinks: () => [] }));
const anna = { uri: 'yanta:usr_annaanna', name: 'Anna', email: 'anna@example.org' };
vi.mock('../../src/calendar-mail.js', () => ({
  inviteCandidates: () => [anna, { uri: 'yanta:usr_maxmaxma', name: 'Max', email: '' }],
  personForEmail: email => ({ uri: 'mailto:' + email, name: email }), personName: person => person.name,
  mailFor: vi.fn(() => null), replyMail: vi.fn(async () => {}),
}));

const { setAccount } = await import('../../src/inbox/account.js');
const { signedIn } = await import('../../src/inbox/inbox.js');
const { mailFor, replyMail } = await import('../../src/calendar-mail.js');
const { openInviteLinks } = await import('../../src/calendar-invite-sheet.js');
const { mountParticipants } = await import('../../src/calendar-participant-editor.js');

let host;
const input = () => host.querySelector('.yi-input');
const type = text => { input().focus(); input().value = text; input().dispatchEvent(new Event('input')); };
const press = key => input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const names = () => [...host.querySelectorAll('.yi-people .yi-name')].map(node => node.firstChild.textContent);

beforeEach(() => {
  document.body.replaceChildren(host = document.createElement('div'));
  setAccount('usr_alexalex', 'alex@example.org');
  signedIn.mockReturnValue(true);
});

describe('people in the event editor', () => {
  it('shows one field and nothing about me until somebody is invited', () => {
    const editor = mountParticipants(host, { id: 'new' }, { creating: true });
    expect(names()).toEqual([]);
    expect(host.querySelector('[data-self]')).toBeNull();
    expect(editor.patch()).toMatchObject({ attendees: [], organizer: { uri: 'yanta:usr_alexalex', status: 'accepted' } });
  });

  it('adds a suggestion with Enter, then asks whether I am going', () => {
    const editor = mountParticipants(host, { id: 'new' }, { creating: true });
    type('ann');
    press('Enter');
    expect(names()).toEqual(['invite.me', 'Anna']);
    host.querySelector('[data-self]').click();
    expect(editor.patch()).toMatchObject({ organizer: { status: 'declined' }, attendees: [{ uri: anna.uri, status: 'pending' }] });
    expect(editor.invited()).toEqual([anna.uri]);
    // Somebody known has the invitation in the app: no link needed.
    expect(editor.inviteAfterSave()).toBe(false);
    host.querySelector('.yi-person .icon-btn').click();
    expect(names()).toEqual([]);
    expect(editor.invited()).toEqual([]);
  });

  it('takes an address left in the field on save and offers the link for it', () => {
    const editor = mountParticipants(host, { id: 'new' }, { creating: true });
    type('Lena@Example.org');
    expect(editor.commit()).toBe(true);
    expect(editor.patch().attendees).toMatchObject([{ uri: 'mailto:lena@example.org' }]);
    expect(editor.inviteAfterSave()).toBe(true);
    editor.openInvites({ id: 'new' });
    expect(openInviteLinks).toHaveBeenCalledWith({ id: 'new' }, { people: [{ name: 'lena@example.org', email: 'lena@example.org' }], adoptHistory: true });
  });

  it('stops a save for a name nobody knows or my own address, and says why', () => {
    const editor = mountParticipants(host, { id: 'new' }, { creating: true });
    type('Zoe');
    expect(editor.commit()).toBe(false);
    expect(host.querySelector('.yi-hint').textContent).toBe('invite.needEmail');
    type('alex@example.org');
    expect(editor.commit()).toBe(false);
    expect(host.querySelector('.yi-hint').textContent).toBe('invite.ownAddress');
    type('');
    expect(editor.commit()).toBe(true);
  });

  it('asks to sign in instead of collecting people nobody can write to', () => {
    signedIn.mockReturnValue(false);
    const editor = mountParticipants(host, { id: 'new' }, { creating: true });
    type('lena@example.org');
    expect(editor.commit()).toBe(false);
    expect(host.querySelector('.yi-hint').textContent).toContain('invite.signIn');
  });

  it('fills in who the assistant named, and asks for the address of the rest', () => {
    const editor = mountParticipants(host, { id: 'new' }, { creating: true, suggested: ['ANNA', 'kim@example.org', 'Zoe'] });
    expect(editor.patch().attendees.map(p => p.uri)).toEqual([anna.uri, 'mailto:kim@example.org']);
    expect(host.textContent).toContain('invite.unmatched zoe');
  });

  it('leaves an event somebody else organises to them', () => {
    const event = { id: 'x', organizer: { uri: 'mailto:boss@example.org', name: 'Boss' }, attendees: [{ uri: 'mailto:alex@example.org', name: 'Alex' }, { uri: 'mailto:kim@example.org', name: 'Kim' }] };
    const editor = mountParticipants(host, event);
    expect(input()).toBeNull();
    expect(names()).toEqual(['Boss', 'Kim']);
    expect(editor.patch()).toEqual({ attendees: event.attendees, organizer: event.organizer });
  });
});

it('answers one date or all of them from the look at the event', async () => {
  const row = { dates: {} };
  mailFor.mockReturnValue(row);
  mountParticipants(host, { id: 'mail-a', occurrenceKey: '2026-12-24', organizer: { uri: 'yanta:usr_annaanna', name: 'Anna' }, attendees: [{ uri: 'yanta:usr_alexalex' }] }, { readOnly: true });
  host.querySelector('[data-scope="2026-12-24"]').click();
  host.querySelector('.yi-note').value = 'Late';
  host.querySelector('[data-reply="accepted"]').click();
  expect(replyMail).toHaveBeenLastCalledWith(row, 'accepted', { occurrence: '2026-12-24', note: 'Late', calendar: undefined });
  mailFor.mockReturnValue(null);
});

it('keeps linked notes and reminders out of recurring mail, including individual edits', async () => {
  const { mailEvent } = await vi.importActual('../../src/calendar-mail.js');
  const event = { title: 'Series', noteId: 'private', recurrence: { rrule: 'FREQ=WEEKLY' },
    recurrenceOverrides: {
      '2026-12-15': { title: 'Changed', noteId: 'private', reminders: [10], attendees: [{ uri: 'yanta:v' }] },
      '2026-12-22': { title: 'private', attendees: [] },
    } };
  const shared = mailEvent(event, 'yanta:v');
  expect(shared.recurrenceOverrides['2026-12-15']).toEqual({ title: 'Changed' });
  expect(shared.recurrenceExceptions).toEqual(['2026-12-22']);
  expect(JSON.stringify(shared)).not.toContain('private');
});

import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/core.js', () => ({
  state: { calendarEvents: new Map() },
  store: { settings: { get: async () => 'Alex' } },
  lucide: () => '', escapeHtml: String, escapeAttr: String, toast: vi.fn(),
}));
vi.mock('../../src/i18n/index.js', () => ({ t: key => key }));
vi.mock('../../src/ui/surface.js', () => ({
  openSurface: vi.fn(({ onClose }) => ({
    body: document.createElement('div'), foot: document.createElement('footer'), close: onClose, setTitle: vi.fn(),
  })),
}));
const { openSurface } = await import('../../src/ui/surface.js');
vi.mock('../../src/spaces/space-identity.js', () => ({
  peekOwnIdentity: () => '@alex:example.org', hydrateOwnIdentity: async () => {},
}));
vi.mock('../../src/spaces/event-author.js', () => ({
  eventSpaceId: ev => ev.categoryId === 'shared' ? 'space' : '',
}));
vi.mock('../../src/spaces/space-people.js', () => ({
  spaceParticipants: async () => [
    { name: 'Alex', ids: ['@alex:example.org'], isMe: true },
    { name: 'Anna', ids: ['@anna:example.org'], role: 'read' },
    { name: 'Max', ids: ['@max:example.org'], role: 'write' },
  ],
}));
vi.mock('../../src/calendar-invites.js', () => ({
  guestLinks: () => [], isSelf: p => p?.uri === 'matrix:@alex:example.org',
  memberUri: id => 'matrix:' + id, respond: vi.fn().mockResolvedValue(),
}));

const { mountParticipants } = await import('../../src/calendar-participant-editor.js');

describe('calendar editor draft', () => {
  it('preselects self, offers readers and writers and removes shared invitees on a move to private', async () => {
    const host = document.createElement('div');
    const category = document.createElement('input');
    category.value = 'shared';
    const original = { id: 'id', categoryId: 'shared', attendees: [] };
    const editor = mountParticipants(host, original, { creating: true, category });
    await vi.waitFor(() => expect(editor.patch().organizer.name).toBe('Alex'));
    expect(editor.patch().organizer.status).toBe('accepted');
    host.querySelector('[data-expand]').click();
    const { body, foot } = openSurface.mock.results.at(-1).value;
    expect(body.querySelectorAll('[data-add-person]')).toHaveLength(2);
    body.querySelector('[data-add-person]').click();
    expect(editor.patch().attendees).toEqual([]);
    foot.querySelector('[data-done]').click();
    expect(editor.patch().attendees[0]).toMatchObject({ name: 'Anna', status: 'pending' });
    expect(editor.patch().rsvpKey).toHaveLength(43);
    expect(original.attendees).toEqual([]);
    category.value = 'private';
    category.dispatchEvent(new Event('change'));
    expect(editor.patch().attendees).toEqual([]);
    expect(editor.patch().rsvpKey).toBeUndefined();
  });

  it('lets me opt out before profiles load, without opening invitations or losing the choice on edit', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const event = { id: 'my-event', categoryId: 'shared' };
    const draft = mountParticipants(host, event, { creating: true });
    expect(host.querySelector('[data-self]').checked).toBe(true);
    expect(host.querySelector('[data-self]').closest('label').textContent).toBe('invite.me');
    host.querySelector('[data-self]').click();
    await vi.waitFor(() => expect(draft.patch().organizer.name).toBe('Alex'));
    expect(draft.patch().organizer.status).toBe('declined');
    expect(host.querySelector('[data-self]').checked).toBe(false);
    expect(host.querySelector('.yanta-cal-participant')).toBeNull();
    const saved = { ...event, ...draft.patch() };
    const edit = mountParticipants(host, saved);
    expect(host.querySelector('[data-self]').checked).toBe(false);
    host.querySelector('[data-self]').click();
    expect(edit.patch().organizer.status).toBe('accepted');
    expect(saved.organizer.status).toBe('declined');
    host.remove();
  });

  it('keeps cancelling an invitation separate from changing my participation', () => {
    const host = document.createElement('div');
    const draft = mountParticipants(host, { id: 'guest' }, { creating: true });
    host.querySelector('[data-expand]').click();
    const picker = openSurface.mock.results.at(-1).value;
    expect(picker.body.querySelector('[data-guest-choice]').hidden).toBe(true);
    picker.foot.querySelector('[data-cancel]').click();
    expect(draft.inviteAfterSave()).toBe(false);
    host.querySelector('[data-expand]').click();
    openSurface.mock.results.at(-1).value.foot.querySelector('[data-done]').click();
    expect(draft.inviteAfterSave()).toBe(true);
    expect(draft.patch().organizer.status).toBe('accepted');
  });

  it('matches an AI suggestion in a draft and only answers from the invited account', async () => {
    const host = document.createElement('div');
    const editor = mountParticipants(host, { id: 'new', categoryId: 'shared' }, { creating: true, suggested: ['ANNA'] });
    await vi.waitFor(() => expect(editor.patch().attendees).toHaveLength(1));
    expect(host.querySelector('[data-reply]')).toBeNull();
    mountParticipants(host, {
      id: 'read', categoryId: 'shared', rsvpKey: 'key', occurrenceKey: '2026-12-24',
      attendees: [{ uri: 'matrix:@alex:example.org', name: 'Alex' }],
    }, { readOnly: true });
    expect(host.querySelectorAll('[data-reply]')).toHaveLength(3);
    expect(host.querySelector('[data-expand]')).toBeNull();
    expect(host.querySelector('[data-self]')).toBeNull();
    host.querySelector('[data-reply="accepted"]').click();
    const { respond } = await import('../../src/calendar-invites.js');
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ id: 'read' }), 'accepted', '2026-12-24');
  });
});

it('keeps linked notes and reminders out of recurring mail, including individual edits', async () => {
  const { mailEvent } = await import('../../src/calendar-mail.js');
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

import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/core.js', () => ({
  state: { calendarEvents: new Map() },
  store: { settings: { get: async () => 'Alex' } },
  lucide: () => '', escapeHtml: String, escapeAttr: String, toast: vi.fn(),
}));
vi.mock('../../src/i18n/index.js', () => ({ t: key => key }));
vi.mock('../../src/ui/surface.js', () => ({ openSurface: vi.fn() }));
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
    expect(host.querySelectorAll('[data-add-person]')).toHaveLength(2);
    host.querySelector('[data-add-person]').click();
    expect(editor.patch().attendees[0]).toMatchObject({ name: 'Anna', status: 'pending' });
    expect(editor.patch().rsvpKey).toHaveLength(43);
    expect(original.attendees).toEqual([]);
    category.value = 'private';
    category.dispatchEvent(new Event('change'));
    expect(editor.patch().attendees).toEqual([]);
    expect(editor.patch().rsvpKey).toBeUndefined();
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
    host.querySelector('[data-reply="accepted"]').click();
    const { respond } = await import('../../src/calendar-invites.js');
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ id: 'read' }), 'accepted', '2026-12-24');
  });
});

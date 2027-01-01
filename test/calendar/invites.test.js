import { describe, it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { calendarInvites } from '../../yanta-cloud-worker/src/calendar-invites.js';
import { guestEvent, participationForAi, participantsFor, rememberAnswer, rememberResponse, setGuestInvitations } from '../../src/calendar-participation.js';
import { generateShareKeyString, encryptSharePayload, decryptSharePayload } from '../../src/public-share/public-share-crypto.js';

vi.mock('../../src/spaces/space-identity.js', () => ({ isOwnIdentity: id => id === '@a:example.org' }));

describe('participant read model', () => {
  const anna = { name: 'Anna', uri: 'matrix:@a:example.org', status: 'pending' };
  const max = { name: 'Max', uri: 'matrix:@m:example.org', status: 'pending' };
  const event = { id: 'team', title: 'Meeting', attendees: [anna, max], noteId: 'private', reminders: [5], tags: ['private'] };

  it('merges independent responses, ignores older updates and keeps individual exceptions', () => {
    rememberResponse(event.id, { ...anna, status: 'declined' }, '2026-12-15', 5);
    rememberResponse(event.id, { ...anna, status: 'accepted' }, '', 6);
    rememberResponse(event.id, { ...max, status: 'tentative' }, '', 7);
    expect(rememberResponse(event.id, { ...max, status: 'accepted' }, '', 2)).toBe(false);
    expect(participantsFor(event).map(p => p.status)).toEqual(['accepted', 'tentative']);
    expect(participantsFor({ ...event, id: 'team::2026-12-15', recurrenceMasterId: event.id, occurrenceKey: '2026-12-15' })[0].status).toBe('declined');
    expect(participantsFor({ ...event, attendees: [max] })).toHaveLength(1);
    expect(anna.status).toBe('pending');
    expect(participationForAi(event).attendees[0]).toEqual({ name: 'Anna', role: 'required', isMe: true, status: 'accepted' });
  });

  it('replaces single dates when somebody answers for the whole series', () => {
    const series = { id: 'series', attendees: [max] };
    const on = day => participantsFor({ id: 'series::' + day, recurrenceMasterId: 'series', occurrenceKey: day, attendees: [max] })[0].status;
    rememberAnswer('series', { ...max, status: 'accepted' }, { '2026-12-15': 'declined' }, 5);
    expect([participantsFor(series)[0].status, on('2026-12-15'), on('2026-12-22')]).toEqual(['accepted', 'declined', 'accepted']);
    rememberAnswer('series', { ...max, status: 'tentative' }, {}, 6);
    expect([on('2026-12-15'), on('2026-12-22')]).toEqual(['tentative', 'tentative']);
  });

  it('limits the guest view and omits the private guest address and comment from AI context', () => {
    expect(JSON.parse(JSON.stringify(guestEvent(event)))).toEqual({ title: 'Meeting' });
    setGuestInvitations([{ eventId: 'other', id: 'one', email: 'alex@example.org', expires: Date.now() + 10000 }]);
    expect(participantsFor({ id: 'other' })[0].status).toBe('pending');
    rememberResponse('other', { uri: 'mailto:alex@example.org', name: 'alex@example.org', message: 'private', guest: true, status: 'accepted' }, '', 1);
    expect(participationForAi({ id: 'other' }).attendees).toEqual([{ name: 'alex', status: 'accepted', unverified: true, role: 'required' }]);
  });
});

function fixture() {
  const db = new DatabaseSync(':memory:');
  const schema = readFileSync('yanta-cloud-worker/schema.sql', 'utf8');
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY);
    INSERT INTO users VALUES ('u');
    ${schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS calendar_invites'))}`);
  const DB = { prepare(query) {
    const sql = db.prepare(query);
    return { bind: (...args) => ({
      first: () => sql.get(...args), run: () => sql.run(...args), all: () => ({ results: sql.all(...args) }),
    }) };
  } };
  const request = (path, method, body, userId = 'u') => calendarInvites({ DB },
    { method, json: async () => body }, new URL('https://example.org/api/calendar-invites/' + path), {}, {
      json: (data, status) => ({ data, status }), requireUser: () => ({ userId }),
      rateLimit: () => ({ ok: true }),
    });
  return { request };
}

describe('invitation worker with SQLite', () => {
  it('keeps guest updates per browser, restricts reads and revokes access', async () => {
    const { request } = fixture();
    const path = 'guest/' + generateShareKeyString();
    const key = generateShareKeyString();
    const payload = await encryptSharePayload(key, { title: 'Meeting' });
    expect((await request(path, 'PUT', { payload, expires: Date.now() + 60000 })).status).toBe(200);
    expect(await decryptSharePayload(key, (await request(path, 'GET')).data.payload)).toEqual({ title: 'Meeting' });
    const actor = generateShareKeyString();
    await request(path, 'POST', { actor, payload: 'a' });
    await request(path, 'POST', { actor, payload: 'b' });
    await request(path, 'POST', { actor: generateShareKeyString(), payload: 'c' });
    expect((await request(path + '?responses', 'GET', null, 'v')).status).toBe(404);
    expect((await request(path + '?responses', 'GET')).data.rows.map(r => r.payload).sort()).toEqual(['b', 'c']);
    await request(path, 'DELETE');
    expect((await request(path, 'GET')).status).toBe(404);
    expect((await request(path, 'POST', { actor, payload })).status).toBe(404);
  });

  it('uses one slot for a personal link across browsers', async () => {
    const { request } = fixture();
    const path = 'guest/' + generateShareKeyString();
    await request(path, 'PUT', { personal: true, payload: 'a', expires: Date.now() + 60000 });
    for (const payload of ['b', 'c']) await request(path, 'POST', { actor: generateShareKeyString(), payload });
    expect((await request(path + '?responses', 'GET')).data.rows).toMatchObject([{ actor: 'guest', payload: 'c' }]);
  });
});

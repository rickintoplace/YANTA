import { describe, it, expect } from 'vitest';
import { x25519 } from '@noble/curves/ed25519.js';
import { generateSyncKey, base64UrlDecode } from '../../src/sync2/crypto.js';
import { generateShareKeyString, encryptSharePayload, decryptSharePayload } from '../../src/public-share/public-share-crypto.js';
import { mailboxKeys, sealMail, openMail } from '../../src/inbox/crypto.js';
import { inboxFixture } from './fixture.js';

const ALEX = 'usr_alexalex';
const ANNA = 'usr_annaanna';
const MAX = 'usr_maxmaxma';

async function person(request, id) {
  const keys = await mailboxKeys(generateSyncKey(), id);
  await request(id, 'sync', { pub: keys.pub });
  return keys;
}

describe('addressing by e-mail', () => {
  it('answers the same way whether or not an address has an account', async () => {
    const { request, pushes } = inboxFixture();
    await person(request, ALEX);
    const anna = await person(request, ANNA);

    const real = await request(ALEX, 'lookup', { email: 'Anna@Example.org ' });
    const nobody = await request(ALEX, 'lookup', { email: 'nobody@example.org' });
    expect(real.data.keys).toContain(anna.pub);
    for (const result of [real, nobody]) {
      expect(result.status).toBe(200);
      expect(Object.keys(result.data)).toEqual(['keys']);
      expect(result.data.keys).toHaveLength(3);
      // A stand-in that is not a valid key would give itself away.
      for (const pub of result.data.keys) {
        const shared = () => x25519.getSharedSecret(x25519.utils.randomSecretKey(), base64UrlDecode(pub));
        expect(shared).not.toThrow();
        expect(base64UrlDecode(pub)[31] >> 7).toBe(0);
      }
    }
    // Stand-ins are stable, or asking twice would tell them apart.
    expect((await request(ALEX, 'lookup', { email: 'nobody@example.org' })).data).toEqual(nobody.data);

    for (const to of ['anna@example.org', 'nobody@example.org']) {
      const sent = await request(ALEX, 'send', { channel: generateShareKeyString(), to, payload: 'x', notify: true });
      expect(sent.status).toBe(200);
      expect(Object.keys(sent.data)).toEqual(['revision']);
    }
    const rows = (await request(ALEX, 'list')).data.rows;
    expect(rows.map(r => r.recipient)).toEqual([null, null]);
    expect((await request(ALEX, 'sync', { pub: generateShareKeyString() })).data.contacts).toEqual([]);
    expect(pushes).toEqual([{ to: ANNA, kind: 'inbox', type: 'event', from: 'alex@example.org' }]);
  });

  it('names the account only after the other side answered', async () => {
    const { request } = inboxFixture();
    const alex = await person(request, ALEX);
    const anna = await person(request, ANNA);
    const channel = generateShareKeyString();
    const key = generateShareKeyString();
    const payload = await sealMail([ALEX, channel], { event: { title: 'Private meeting' } }, key, [alex.pub, anna.pub]);
    expect(payload).not.toContain('Private');
    const { revision } = (await request(ALEX, 'send', { channel, to: 'anna@example.org', payload })).data;

    expect((await request(MAX, 'list')).data.rows).toEqual([]);
    const row = (await request(ANNA, 'list')).data.rows[0];
    expect(row).toMatchObject({ sender: ALEX, sender_email: 'alex@example.org', mine: 0 });
    const opened = await openMail([ALEX, channel], row.payload, anna);
    expect(opened.message.event.title).toBe('Private meeting');
    await expect(openMail([MAX, channel], row.payload, anna)).rejects.toThrow();

    const answer = { channel, revision, payload: await encryptSharePayload(opened.key, { status: 'accepted' }) };
    expect((await request(ALEX, 'reply', answer)).status).toBe(404);
    expect((await request(ANNA, 'reply', answer)).status).toBe(200);
    expect((await request(ALEX, 'send', { channel, to: 'anna@example.org', payload, revision: revision - 1 })).status).toBe(404);
    expect((await request(ALEX, 'send', { channel, to: 'max@example.org', payload, revision })).status).toBe(404);

    const mine = (await request(ALEX, 'list')).data.rows[0];
    expect(mine.recipient).toBe(ANNA);
    expect(await decryptSharePayload(key, mine.answer)).toEqual({ status: 'accepted' });
    const { contacts } = (await request(ALEX, 'sync', { pub: alex.pub })).data;
    expect(contacts).toEqual([{ id: ANNA, email: 'anna@example.org', spaces: null }]);
  });

  it('hands over mail that was waiting for the account, and lets its owner ask for it again', async () => {
    const { request, db } = inboxFixture();
    const alex = await person(request, ALEX);
    const channel = generateShareKeyString();
    await request(ALEX, 'send', { channel, to: 'new@example.org', payload: 'x' });
    db.exec("INSERT INTO users VALUES ('usr_newnewne','new@example.org',NULL)");
    expect((await request('usr_newnewne', 'list')).data.rows).toHaveLength(1);
    expect((await request(ALEX, 'list')).data.rows[0].recipient).toBe(null);
    const keys = await person(request, 'usr_newnewne');
    await request('usr_newnewne', 'ask', { channel });
    expect((await request(ALEX, 'list')).data.rows[0].recipient).toBe('usr_newnewne');
    expect((await request(ALEX, 'sync', { pub: alex.pub })).data.keys).toContainEqual({ account: 'usr_newnewne', pub: keys.pub });
  });

  it('silently drops mail from somebody who was blocked', async () => {
    const { request, pushes } = inboxFixture();
    await request(ANNA, 'block', { sender: ALEX });
    const sent = await request(ALEX, 'send', { channel: generateShareKeyString(), to: 'anna@example.org', payload: 'x', notify: true });
    expect(sent.status).toBe(200);
    expect((await request(ANNA, 'list')).data.rows).toEqual([]);
    expect(pushes).toEqual([]);
  });
});

describe('share invitations', () => {
  const role = (db, user) => db.prepare('SELECT role,revoked_at FROM space_members WHERE user_id=?').get(user);

  it('grants access on acceptance only, follows role changes and ends with the invitation', async () => {
    const { request, db } = inboxFixture();
    const channel = generateShareKeyString();
    const share = { channel, to: 'anna@example.org', space: 'space', payload: 'x' };
    expect((await request(MAX, 'send', { ...share, channel: generateShareKeyString(), role: 'write' })).status).toBe(404);
    let { revision } = (await request(ALEX, 'send', { ...share, role: 'read' })).data;
    expect(role(db, ANNA)).toBeUndefined();

    await request(ANNA, 'reply', { channel, revision, payload: 'x', join: true });
    expect(role(db, ANNA)).toMatchObject({ role: 'read', revoked_at: null });

    ({ revision } = (await request(ALEX, 'send', { ...share, role: 'write', revision })).data);
    expect(role(db, ANNA).role).toBe('write');

    ({ revision } = (await request(ALEX, 'send', { ...share, role: 'none', revision })).data);
    expect(role(db, ANNA).revoked_at).toBeGreaterThan(0);
    expect((await request(ANNA, 'reply', { channel, revision, payload: 'x', join: true })).status).toBe(404);
  });

  it('lets a member leave and counts open invitations towards the limit', async () => {
    const { request, db } = inboxFixture({ memberLimit: 2 });
    const send = (to, channel = generateShareKeyString()) =>
      request(ALEX, 'send', { channel, to, space: 'space', role: 'read', payload: 'x' });
    const channel = generateShareKeyString();
    const { revision } = (await send('anna@example.org', channel)).data;
    await request(ANNA, 'reply', { channel, revision, payload: 'x', join: true });
    expect((await send('nobody@example.org')).status).toBe(200);
    expect((await send('max@example.org')).data).toEqual({ error: 'space_full', max: 2 });
    await request(ANNA, 'reply', { channel, revision, payload: 'x' });
    expect(role(db, ANNA).revoked_at).toBeGreaterThan(0);
  });
});

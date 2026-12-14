import { it, expect } from 'vitest';
import { generateSyncKey } from '../../src/sync2/crypto.js';
import { generateShareKeyString, encryptSharePayload, decryptSharePayload } from '../../src/public-share/public-share-crypto.js';
import { mailboxKeys, sealMail, openMail } from '../../src/calendar-mail-crypto.js';
import { mailboxFixture } from './mail-fixture.js';

it('delivers ciphertext for one account, binds the reply and rejects stale edits', async () => {
  const request = mailboxFixture();
  const a = await mailboxKeys(generateSyncKey(), 'u');
  const b = await mailboxKeys(generateSyncKey(), 'v');
  const c = await mailboxKeys(generateSyncKey(), 'w');
  await request('v', 'sync', { pub: b.pub, direct: [] });
  const result = await request('u', 'sync', { pub: a.pub, direct: [] });
  expect(result.data.contacts.map(c => c.id)).toEqual(['v']);
  expect(JSON.stringify(result.data)).not.toContain('anna@example.org');
  expect(result.data.keys.map(k => k.pub)).toContain(b.pub);
  expect((await request('w', 'lookup', { handle: 'ann' })).status).toBe(404);
  expect((await request('w', 'lookup', { handle: 'anna' })).data.contact.id).toBe('v');
  const channel = generateShareKeyString();
  const route = ['u','v',channel];
  const key = generateShareKeyString();
  const message = { event: { title: 'Private meeting' } };
  const payload = await sealMail(route, message, key, [a.pub, b.pub]);
  expect(payload).not.toContain(message.event.title);
  const { revision } = (await request('u','send',{ to: 'v',channel,payload })).data;
  expect(revision).toBeGreaterThan(0);
  expect((await request('w','list')).data.rows).toHaveLength(0);
  const row = (await request('v','list')).data.rows[0];
  const received = await openMail(route,row.payload,b);
  expect(received.message).toEqual(message);
  await expect(openMail(route,payload,c)).rejects.toThrow();
  await expect(openMail(['w','v',channel],payload,b)).rejects.toThrow();
  const reply = { revision, channel, payload: await encryptSharePayload(received.key,{ status:'accepted' }) };
  expect((await request('u','reply',reply)).status).toBe(404);
  expect((await request('v','reply',reply)).status).toBe(200);
  expect((await request('u','send',{ to:'v',channel,payload,revision: revision - 1 })).status).toBe(404);
  const answer = (await request('u','list')).data.rows[0];
  expect(await decryptSharePayload(key,answer.answer)).toEqual({status:'accepted'});
  await request('v','archive',{ channel });
  expect((await request('v','list')).data.rows[0].archived).toBeGreaterThanOrEqual(revision);
  expect((await request('u','list')).data.rows[0].archived).toBe(0);
});

it('matches a shared account without chat and does not return the address', async () => {
  const request = mailboxFixture({ chat: false });
  const result = await request('u', 'sync', { pub: generateShareKeyString(), direct: [] });
  expect(result.data.contacts).toEqual([
    { id: 'v', matrix: null, spaces: 'space', emailHash: expect.stringMatching(/^[a-f0-9]{64}$/) },
  ]);
  expect(JSON.stringify(result.data)).not.toContain('anna@example.org');
});

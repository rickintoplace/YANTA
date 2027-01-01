import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, createPublicKey, verify } from 'node:crypto';
import { fcmEndpoint, isFcmEndpoint, sendFcm } from '../../yanta-cloud-worker/src/fcm.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const env = { FCM_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'demo', client_email: 'push@demo', private_key: privateKey }) };
const token = 'abc:DEF_-'.repeat(16);

afterEach(() => vi.unstubAllGlobals());

describe('push to the Android app', () => {
  it('recognises app tokens and nothing else', () => {
    expect(isFcmEndpoint(fcmEndpoint(token))).toBe(true);
    for (const bad of ['', null, 'short', 'https://example.org/' + token, token + ' ', { token }]) expect(fcmEndpoint(bad)).toBe('');
    expect(isFcmEndpoint('https://fcm.googleapis.com/fcm/send/x')).toBe(false);
  });

  it('signs in once and tells Google the kind of news only', async () => {
    const calls = [];
    let status = 200;
    vi.stubGlobal('fetch', async (url, options) => {
      calls.push({ url: String(url), ...options });
      return String(url).includes('oauth2') ? Response.json({ access_token: 'secret' }) : new Response('{}', { status });
    });

    expect(await sendFcm(env, fcmEndpoint(token), { kind: 'inbox', type: 'event', from: 'alex@example.org' }, 86400)).toEqual({ ok: true, status: 200 });
    const [header, claims, signature] = calls[0].body.get('assertion').split('.');
    expect(verify('sha256', Buffer.from(header + '.' + claims), createPublicKey(publicKey), Buffer.from(signature, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(claims, 'base64url'))).toMatchObject({ iss: 'push@demo', aud: 'https://oauth2.googleapis.com/token' });
    expect(calls[1].url).toBe('https://fcm.googleapis.com/v1/projects/demo/messages:send');
    expect(JSON.parse(calls[1].body)).toEqual({
      message: { token, data: { kind: 'inbox', type: 'event' }, android: { priority: 'HIGH', ttl: '86400s' } },
    });

    status = 404;
    expect(await sendFcm(env, fcmEndpoint(token), { kind: 'inbox', type: 'reply' }, 60)).toEqual({ ok: false, reason: 'gone' });
    expect(calls.filter(call => call.url.includes('oauth2'))).toHaveLength(1);
  });

  it('stays quiet without a key', async () => {
    expect(await sendFcm({}, fcmEndpoint(token), {}, 60)).toEqual({ ok: false, reason: 'no_fcm' });
  });
});

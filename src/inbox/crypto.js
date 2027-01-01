import { x25519 } from '@noble/curves/ed25519.js';
import { base64UrlEncode as encode, base64UrlDecode as decode, deriveKeys, hmacBytes, randomBytes, sha256, utf8Encode } from '../sync2/crypto.js';
import { encryptSharePayload as encrypt, decryptSharePayload as decrypt } from '../public-share/public-share-crypto.js';

export async function mailboxKeys(syncKey, account) {
  const { nameKey, contentKey } = await deriveKeys(syncKey, { salt: 'calendar-inbox-v1:' + account });
  const secret = await hmacBytes(nameKey, 'x25519');
  return { secret, pub: encode(x25519.getPublicKey(secret)), contentKey };
}

async function wrappingKey(secret, pub, route) {
  const shared = x25519.getSharedSecret(secret, decode(pub));
  return encode(await sha256(utf8Encode(JSON.stringify(['calendar-wrap-v1', encode(shared), route]))));
}

// One independent message key per sender, subject and recipient. `route`
// ties a sealed message to its sender and channel, so the server cannot
// pass it off as somebody else's.
export async function sealMail(route, message, key, devices) {
  const secret = randomBytes(32);
  const wraps = {};
  for (const pub of devices) {
    wraps[pub] = await encrypt(await wrappingKey(secret, pub, route), key);
  }
  return JSON.stringify({ pub: encode(x25519.getPublicKey(secret)), wraps, body: await encrypt(key, { route, message }) });
}

export async function openMail(route, payload, device) {
  const { pub, wraps, body } = JSON.parse(payload);
  const key = await decrypt(await wrappingKey(device.secret, pub, route), wraps[device.pub]);
  const opened = await decrypt(key, body);
  if (JSON.stringify(opened.route) !== JSON.stringify(route)) throw new Error('Invalid mail route');
  return { key, message: opened.message, devices: Object.keys(wraps) };
}

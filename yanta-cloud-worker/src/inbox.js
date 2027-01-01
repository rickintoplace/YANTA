// ============================================================
// YANTA inbox — end-to-end encrypted mail between accounts
//
// Carries calendar invitations and share invitations. The server sees who
// writes to whom, when, and (for shares) which space and role a row grants,
// because it has to enforce that. It never sees what is in a message or an
// answer.
//
// People are addressed by e-mail. Whether an address belongs to a YANTA
// account is never told: `lookup` and `send` answer the same way for every
// address, with real-looking keys when there is no account. The sender
// learns it only when the other side acts (`known`), or from a space both
// already share.
// ============================================================

const KEYS_PER_ADDRESS = 3;
const KEY_TTL = 90 * 86400000;
const UNCLAIMED_TTL = 90 * 86400000;

const TABLES = [
  `CREATE TABLE IF NOT EXISTS inbox_keys (
    account TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pub TEXT NOT NULL, seen INTEGER NOT NULL, PRIMARY KEY(account,pub))`,
  `CREATE TABLE IF NOT EXISTS inbox_mail (
    channel TEXT PRIMARY KEY,
    sender TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient TEXT REFERENCES users(id) ON DELETE CASCADE,
    address TEXT, space TEXT, role TEXT,
    payload TEXT NOT NULL, revision INTEGER NOT NULL,
    answer TEXT, answered INTEGER,
    known INTEGER NOT NULL DEFAULT 0, joined INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0, sender_archived INTEGER NOT NULL DEFAULT 0)`,
  'CREATE INDEX IF NOT EXISTS inbox_mail_recipient ON inbox_mail(recipient,revision)',
  'CREATE INDEX IF NOT EXISTS inbox_mail_sender ON inbox_mail(sender,answered)',
  'CREATE INDEX IF NOT EXISTS inbox_mail_address ON inbox_mail(address)',
  'CREATE INDEX IF NOT EXISTS inbox_mail_space ON inbox_mail(space)',
  `CREATE TABLE IF NOT EXISTS inbox_blocks (
    account TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sender TEXT NOT NULL, PRIMARY KEY(account,sender))`,
];

// Deploying does not run schema.sql, so the tables are created on first use,
// once per isolate. (Not keyed by env.DB: that is a new proxy per request.)
let ready = null;
export function ensureInboxTables(env) {
  ready ||= (async () => {
    for (const table of TABLES) await env.DB.prepare(table).bind().run();
  })().catch(error => { ready = null; throw error; });
  return ready;
}

export async function pruneInbox(env) {
  await ensureInboxTables(env);
  await env.DB.prepare('DELETE FROM inbox_mail WHERE recipient IS NULL AND revision<?')
    .bind(Date.now() - UNCLAIMED_TTL).run();
}

/** Statements that remove every trace of an account (account deletion). */
export const INBOX_ACCOUNT_CLEANUP = [
  'DELETE FROM inbox_keys WHERE account = ?',
  'DELETE FROM inbox_mail WHERE sender = ?',
  'DELETE FROM inbox_mail WHERE recipient = ?',
  'DELETE FROM inbox_blocks WHERE account = ?',
];

const text = value => new TextEncoder().encode(value);
const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(env, value) {
  const key = await crypto.subtle.importKey('raw', text(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, text(value)));
}

const PKCS8_X25519 = [0x30, 0x2e, 2, 1, 0, 0x30, 5, 6, 3, 0x2b, 0x65, 0x6e, 4, 0x22, 4, 0x20];

/*
  Stand-in keys for an address. They must be real public keys: about half of
  all random 32-byte strings are not on the curve, which anyone could check
  and so tell a stand-in from an account.
*/
async function standInKeys(env, address) {
  const base = await crypto.subtle.importKey('raw', new Uint8Array([9, ...new Array(31).fill(0)]), { name: 'X25519' }, true, []);
  return Promise.all(Array.from({ length: KEYS_PER_ADDRESS }, async (_, i) => {
    const seed = await hmac(env, 'inbox-key:' + i + ':' + address);
    const secret = await crypto.subtle.importKey('pkcs8', new Uint8Array([...PKCS8_X25519, ...seed]), { name: 'X25519' }, false, ['deriveBits']);
    return base64url(new Uint8Array(await crypto.subtle.deriveBits({ name: 'X25519', public: base }, secret, 256)));
  }));
}

const cleanEmail = value => {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : '';
};
const isToken = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(value);
const isAccount = value => typeof value === 'string' && /^usr_[a-zA-Z0-9_-]{8,64}$/.test(value);

async function emailHash(email) {
  const digest = await crypto.subtle.digest('SHA-256', text(String(email).trim().toLowerCase()));
  return [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('');
}

export async function inbox(env, req, url, headers, { json, requireUser, getSession, rateLimit, memberLimit, notify }) {
  const reply = (data, status = 200) => json(data, status, { ...headers, 'Cache-Control': 'no-store' });
  const sql = (query, ...values) => env.DB.prepare(query).bind(...values);
  const action = url.pathname.slice('/api/inbox/'.length);
  const now = Date.now();
  const bad = () => reply({ error: 'invalid_mail' }, 400);
  const missing = () => reply({ error: 'unavailable' }, 404);
  const limited = () => reply({ error: 'rate_limited' }, 429);

  if (action === 'me' && req.method === 'GET') {
    const session = await getSession(env, req);
    return reply({ id: session?.userId || null, email: cleanEmail(session?.email) || null });
  }

  const user = await requireUser(env, req);
  const me = user.userId;
  const myEmail = cleanEmail(user.email);
  if (req.method !== 'POST') return bad();
  const b = await req.json().catch(() => null);
  // The client names the account it encrypts for: a session that changed
  // underneath it must not file mail under somebody else.
  if (!b || b.id !== me) return bad();
  await ensureInboxTables(env);

  const blob = max => typeof b.payload === 'string' && b.payload.length > 0 && b.payload.length <= max;
  const throttled = async (name, max) => !(await rateLimit(env, 'inbox:' + name + ':' + me, max, 3600000)).ok;
  const addressOf = async email => base64url(await hmac(env, 'inbox-address:' + email));
  const accountFor = email => sql('SELECT id FROM users WHERE email=? AND disabled_at IS NULL', email).first();
  const keysOf = async (account, limit) => (await sql(
    'SELECT pub FROM inbox_keys WHERE account=? AND seen>? ORDER BY seen DESC LIMIT ?', account, now - KEY_TTL, limit).all()).results.map(r => r.pub);

  if (action === 'sync') {
    if (!isToken(b.pub)) return bad();
    if (await throttled('sync', 120)) return limited();
    await sql(`INSERT INTO inbox_keys(account,pub,seen) VALUES(?,?,?)
      ON CONFLICT(account,pub) DO UPDATE SET seen=excluded.seen WHERE seen<?`, me, b.pub, now, now - 86400000).run();
    const profiles = (Array.isArray(b.profiles) ? b.profiles : []).filter(isAccount).slice(0, 100);
    const contacts = (await sql(`WITH members AS (
      SELECT id space,owner_user_id account FROM spaces WHERE status='active'
      UNION SELECT m.space_id,m.user_id FROM space_members m JOIN spaces s ON s.id=m.space_id
        WHERE m.revoked_at IS NULL AND s.status='active'
    ), known AS (
      SELECT peer.account,peer.space,NULL mailed FROM members mine JOIN members peer USING(space) WHERE mine.account=?
      UNION SELECT recipient,NULL,address FROM inbox_mail WHERE sender=? AND known=1
      UNION SELECT sender,NULL,'yes' FROM inbox_mail WHERE recipient=?
      UNION SELECT value,NULL,NULL FROM json_each(?)
    )
    SELECT u.id,u.email,group_concat(DISTINCT k.space) spaces,MAX(k.mailed) mailed
      FROM known k JOIN users u ON u.id=k.account
      WHERE u.disabled_at IS NULL AND u.id<>? GROUP BY u.id`, me, me, me, JSON.stringify(profiles), me).all()).results;
    for (const contact of contacts) {
      // A shared space shows a hash (it matches addresses already on the
      // device). The address itself only after one of the two used it.
      if (contact.spaces || profiles.includes(contact.id)) contact.emailHash = await emailHash(contact.email);
      if (!contact.mailed) delete contact.email;
      delete contact.mailed;
    }
    const keys = (await sql(`SELECT account,pub FROM inbox_keys WHERE account IN (SELECT value FROM json_each(?))
      AND seen>? ORDER BY seen DESC`, JSON.stringify([...contacts.map(c => c.id), me]), now - KEY_TTL).all()).results;
    return reply({ contacts, keys });
  }

  if (action === 'lookup') {
    const email = cleanEmail(b.email);
    if (!email) return bad();
    if (await throttled('lookup', 60)) return limited();
    const [account, standIns] = await Promise.all([accountFor(email), standInKeys(env, email)]);
    const real = await keysOf(account?.id || '', KEYS_PER_ADDRESS);
    return reply({ keys: [...real, ...standIns].slice(0, KEYS_PER_ADDRESS).sort() });
  }

  if (action === 'list') {
    if (await throttled('list', 400)) return limited();
    const since = Number(b.since) || 0;
    const after = String(b.after || '');
    // Mail that was sent before this account existed.
    if (!after && myEmail) {
      await sql('UPDATE inbox_mail SET recipient=? WHERE address=? AND recipient IS NULL AND sender<>?', me, await addressOf(myEmail), me).run();
    }
    const rows = (await sql(`SELECT m.channel,m.sender,m.payload,m.revision,m.answer,m.answered,m.space,m.role,m.joined,
      CASE WHEN m.sender=?1 THEN 1 ELSE 0 END mine,
      CASE WHEN m.sender<>?1 THEN u.email END sender_email,
      CASE WHEN m.sender<>?1 OR m.known=1 OR m.address IS NULL THEN m.recipient END recipient,
      CASE WHEN m.sender=?1 THEN m.sender_archived ELSE m.archived END archived
      FROM inbox_mail m JOIN users u ON u.id=m.sender
      WHERE (m.sender=?1 OR (m.recipient=?1 AND m.sender NOT IN (SELECT sender FROM inbox_blocks WHERE account=?1)))
        AND m.channel>?2 AND (m.revision>=?3 OR m.answered>=?3 OR m.archived>=?3 OR m.sender_archived>=?3)
      ORDER BY m.channel LIMIT 40`, me, after, since).all()).results;
    return reply({ rows, now });
  }

  if (action === 'block') {
    if (!isAccount(b.sender) || b.sender === me) return bad();
    await sql('INSERT INTO inbox_blocks(account,sender) VALUES(?,?) ON CONFLICT DO NOTHING', me, b.sender).run();
    return reply({ ok: true });
  }

  if (!isToken(b.channel)) return bad();

  if (action === 'send') {
    if (!blob(64000)) return bad();
    if (await throttled('send', 120)) return limited();
    const email = isAccount(b.to) ? '' : cleanEmail(b.to);
    if ((!email && !isAccount(b.to)) || b.to === me || (email && email === myEmail)) return bad();
    const address = email ? await addressOf(email) : null;
    const target = email ? await accountFor(email)
      : await sql('SELECT id FROM users WHERE id=? AND disabled_at IS NULL', b.to).first();
    if (!email && !target) return missing();

    const space = typeof b.space === 'string' && b.space ? b.space : null;
    const role = space ? b.role : null;
    const existing = await sql('SELECT recipient,space,joined,known FROM inbox_mail WHERE channel=? AND sender=?', b.channel, me).first();
    if (space) {
      if (!['read', 'write', 'none'].includes(role)) return bad();
      const owned = await sql("SELECT id FROM spaces WHERE id=? AND owner_user_id=? AND status='active'", space, me).first();
      if (!owned) return missing();
      if (!existing && role !== 'none') {
        const { n } = await sql(`SELECT (SELECT COUNT(*) FROM space_members WHERE space_id=?1 AND revoked_at IS NULL)
          + (SELECT COUNT(*) FROM inbox_mail WHERE space=?1 AND joined=0 AND role<>'none') n`, space).first();
        const max = await memberLimit(user);
        if (n >= max) return reply({ error: 'space_full', max }, 403);
      }
    }

    const saved = await sql(`INSERT INTO inbox_mail(channel,sender,recipient,address,space,role,payload,revision)
      VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(channel) DO UPDATE SET payload=excluded.payload,role=excluded.role,revision=MAX(excluded.revision,revision+1)
      WHERE sender=excluded.sender AND COALESCE(address,recipient)=COALESCE(excluded.address,excluded.recipient)
        AND space IS excluded.space AND revision=?
      RETURNING revision,recipient,joined`,
      b.channel, me, target?.id || null, address, space, role, b.payload, now, Number(b.revision) || 0).first();
    if (!saved) return missing();

    if (space && saved.joined) {
      if (role === 'none') {
        await sql('UPDATE space_members SET revoked_at=? WHERE space_id=? AND user_id=? AND revoked_at IS NULL', now, space, saved.recipient).run();
        await sql('UPDATE inbox_mail SET joined=0 WHERE channel=?', b.channel).run();
      } else {
        await sql('UPDATE space_members SET role=? WHERE space_id=? AND user_id=?', role, space, saved.recipient).run();
      }
    }
    if (b.notify === true && saved.recipient) {
      const blocked = await sql('SELECT 1 FROM inbox_blocks WHERE account=? AND sender=?', saved.recipient, me).first();
      if (!blocked) notify(saved.recipient, { kind: 'inbox', type: space ? 'share' : 'event', from: myEmail });
    }
    return reply({ revision: saved.revision });
  }

  if (action === 'reply') {
    if (!blob(16384) || !Number.isSafeInteger(b.revision)) return bad();
    if (await throttled('reply', 240)) return limited();
    const row = await sql('SELECT sender,space,role FROM inbox_mail WHERE channel=? AND recipient=? AND revision=?', b.channel, me, b.revision).first();
    if (!row) return missing();
    const join = !!row.space && b.join === true;
    if (join) {
      const open = await sql("SELECT id FROM spaces WHERE id=? AND owner_user_id=? AND status='active'", row.space, row.sender).first();
      if (!open || row.role === 'none') return missing();
      await sql(`INSERT INTO space_members(space_id,user_id,role,invited_by,created_at) VALUES(?,?,?,?,?)
        ON CONFLICT(space_id,user_id) DO UPDATE SET role=excluded.role,revoked_at=NULL`, row.space, me, row.role, row.sender, now).run();
    } else if (row.space) {
      await sql('UPDATE space_members SET revoked_at=? WHERE space_id=? AND user_id=? AND revoked_at IS NULL', now, row.space, me).run();
    }
    const saved = await sql(`UPDATE inbox_mail SET answer=?,answered=MAX(?,COALESCE(answered,0)+1),known=1,joined=?
      WHERE channel=? AND recipient=? RETURNING answered`, b.payload, now, join ? 1 : 0, b.channel, me).first();
    if (b.notify === true) notify(row.sender, { kind: 'inbox', type: 'reply' });
    return reply(saved);
  }

  if (action === 'ask') {
    // This device cannot open the message (new vault, or sent before the
    // account existed). The person decides to be found, then the sender's
    // app seals it again for the keys it can now see.
    const row = await sql(`UPDATE inbox_mail SET known=1,answered=MAX(?,COALESCE(answered,0)+1)
      WHERE channel=? AND recipient=? RETURNING sender`, now, b.channel, me).first();
    if (!row) return missing();
    notify(row.sender, { kind: 'inbox', type: 'ask' });
    return reply({ ok: true });
  }

  if (action === 'archive') {
    await sql(`UPDATE inbox_mail SET archived=CASE WHEN recipient=?1 THEN ?2 ELSE archived END,
      sender_archived=CASE WHEN sender=?1 THEN ?2 ELSE sender_archived END
      WHERE channel=?3 AND (sender=?1 OR recipient=?1)`, me, now, b.channel).run();
    return reply({ ok: true });
  }

  return bad();
}

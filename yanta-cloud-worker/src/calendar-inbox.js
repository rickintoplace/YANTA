// Account delivery is independent of space access. The server sees routing
// metadata and public device keys, never event fields or RSVP content.
export async function calendarInbox(env, req, url, headers, { json, requireUser, getSession, rateLimit }) {
  const reply = (data, status = 200) => json(data, status, { ...headers, 'Cache-Control': 'no-store' });
  const sql = (query, ...values) => env.DB.prepare(query).bind(...values);
  const action = url.pathname.slice('/api/calendar-inbox/'.length);
  const now = Date.now();
  const bad = () => reply({ error: 'invalid_mail' }, 400);
  const missing = () => reply({ error: 'unavailable' }, 404);
  const limited = () => reply({}, 429);
  if (action === 'me' && req.method === 'GET') return reply({ id: (await getSession(env, req))?.userId || null });
  const { userId: me } = await requireUser(env, req);
  if (req.method !== 'POST') return bad();
  const b = await req.json().catch(() => null);
  if (!b || b.id !== me) return bad();
  const token = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(s);
  const blob = n => typeof b.payload === 'string' && b.payload.length > 0 && b.payload.length <= n;
  const throttle = async (name, max) => !(await rateLimit(env, 'calmail:' + name + ':' + me, max, 3600000)).ok;
  if (action === 'sync') {
    if (!token(b.pub) || !Array.isArray(b.direct) || b.direct.length > 100 ||
        b.direct.some(id => typeof id !== 'string' || id.length > 200)) return bad();
    if (await throttle('poll', 400)) return limited();
    await sql(`INSERT INTO calendar_devices(account,pub,seen) VALUES(?,?,?)
      ON CONFLICT(account,pub) DO UPDATE SET seen=excluded.seen WHERE seen<?`,
      me, b.pub, now, now - 86400000).run();
    const profiles = Array.isArray(b.profiles) ? b.profiles.slice(0, 100).filter(id =>
      typeof id === 'string' && /^usr_[a-zA-Z0-9_-]{24}$/.test(id)) : [];
    const contacts = await sql(`WITH members AS (
      SELECT id space,owner_user_id account FROM spaces WHERE status='active'
      UNION SELECT m.space_id,m.user_id FROM space_members m JOIN spaces s ON s.id=m.space_id
        WHERE m.revoked_at IS NULL AND s.status='active'
    ), known AS (
      SELECT peer.account,peer.space FROM members mine JOIN members peer USING(space) WHERE mine.account=?
      UNION SELECT recipient,NULL FROM calendar_mail WHERE sender=?
      UNION SELECT sender,NULL FROM calendar_mail WHERE recipient=?
      UNION SELECT value,NULL FROM json_each(?)
      UNION SELECT user_id,NULL FROM chat_accounts WHERE disabled_at IS NULL
        AND matrix_user_id IN (SELECT value FROM json_each(?))
    )
    SELECT u.id,u.email,c.matrix_user_id matrix,group_concat(DISTINCT k.space) spaces
      FROM known k JOIN users u ON u.id=k.account LEFT JOIN chat_accounts c ON c.user_id=u.id AND c.disabled_at IS NULL
      WHERE u.disabled_at IS NULL AND u.id<>? GROUP BY u.id`, me,me,me,JSON.stringify(profiles),JSON.stringify(b.direct),me).all();
    // Only shared identities can be matched to addresses already on device.
    for (const contact of contacts.results) {
      if (contact.spaces || profiles.includes(contact.id)) {
        const input = new TextEncoder().encode(contact.email.trim().toLowerCase());
        const hash = await crypto.subtle.digest('SHA-256', input);
        contact.emailHash = [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join('');
      }
      delete contact.email;
    }
    const keys = await sql(`SELECT account,pub FROM calendar_devices WHERE account IN
      (SELECT value FROM json_each(?)) AND seen>? ORDER BY seen DESC`,
      JSON.stringify([...contacts.results.map(c => c.id), me]), now - 90*86400000).all();
    return reply({ contacts: contacts.results, keys: keys.results });
  }
  if (action === 'lookup') {
    if (typeof b.handle !== 'string' || !/^[a-z0-9._=-]{1,64}$/.test(b.handle)) return bad();
    if (await throttle('lookup', 40)) return limited();
    const contact = await sql(`SELECT u.id,c.matrix_user_id matrix FROM chat_accounts c JOIN users u ON u.id=c.user_id
      WHERE c.matrix_localpart=? AND c.disabled_at IS NULL AND u.disabled_at IS NULL AND u.id<>?`, b.handle, me).first();
    if (!contact) return missing();
    const keys = await sql('SELECT account,pub FROM calendar_devices WHERE account=? AND seen>? ORDER BY seen DESC LIMIT 10',
      contact.id, now - 90*86400000).all();
    return reply({ contact, keys: keys.results });
  }
  if (action === 'list') {
    const since = Number(b.since) || 0;
    const rows = await sql(`SELECT channel,sender,recipient,payload,revision,answer,answered,
      CASE WHEN sender=? THEN sender_archived ELSE archived END archived
      FROM calendar_mail WHERE (sender=? OR recipient=?) AND channel>? AND (revision>=? OR answered>=? OR archived>=? OR sender_archived>=?) ORDER BY channel LIMIT 40`,
      me,me,me,String(b.after || ''),since,since,since,since).all();
    return reply({ rows: rows.results, now });
  }
  if (!token(b.channel)) return bad();
  if (action === 'send') {
    if (!blob(64000) || typeof b.to !== 'string' || b.to === me) return bad();
    if (await throttle('send', 120)) return limited();
    const saved = await sql(`INSERT INTO calendar_mail(channel,sender,recipient,payload,revision)
      SELECT ?,?,id,?,? FROM users WHERE id=? AND disabled_at IS NULL
      ON CONFLICT(channel) DO UPDATE SET payload=excluded.payload,revision=excluded.revision
      WHERE sender=excluded.sender AND recipient=excluded.recipient AND revision=?
      RETURNING revision`, b.channel,me,b.payload,now,b.to,Number(b.revision)||0).first();
    return saved ? reply(saved) : missing();
  }
  if (action === 'reply') {
    if (!blob(4096) || !Number.isSafeInteger(b.revision)) return bad();
    if (await throttle('reply', 240)) return limited();
    const saved = await sql(`UPDATE calendar_mail SET answer=?,answered=?
      WHERE channel=? AND recipient=? AND revision=? RETURNING answered`, b.payload,now,b.channel,me,b.revision).first();
    return saved ? reply(saved) : missing();
  }
  if (action === 'archive') {
    await sql(`UPDATE calendar_mail SET archived=CASE WHEN recipient=? THEN ? ELSE archived END,
      sender_archived=CASE WHEN sender=? THEN ? ELSE sender_archived END
      WHERE channel=? AND (sender=? OR recipient=?)`,me,now,me,now,b.channel,me,me).run();
    return reply({ ok: true });
  }
  return bad();
}

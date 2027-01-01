// Event links for people without an account. The worker stores ciphertext
// only; the key never leaves the URL fragment.
const token = /^[a-zA-Z0-9_-]{20,64}$/;
const valid = value => typeof value === 'string' && token.test(value);
const blob = (value, limit) => typeof value === 'string' && value.length > 0 && value.length <= limit;

export async function calendarInvites(env, req, url, headers, {
  json, requireUser, rateLimit,
}) {
  const reply = (data, status = 200) => json(data, status, { ...headers, 'Cache-Control': 'no-store' });
  const bad = () => reply({ error: 'invalid_invitation' }, 400);
  const missing = () => reply({ error: 'unavailable' }, 404);
  const sql = (query, ...values) => env.DB.prepare(query).bind(...values);
  const now = Date.now();
  const [, , , kind, id, extra] = url.pathname.split('/');
  if (!valid(id) || extra) return bad();
  const method = req.method;
  const body = ['POST', 'PUT'].includes(method) ? await req.json().catch(() => null) : {};
  if (!body || typeof body !== 'object') return bad();

  if (kind !== 'guest') return bad();
  if (method === 'PUT' || method === 'DELETE') {
    const { userId } = await requireUser(env, req);
    if (method === 'DELETE') {
      await sql('DELETE FROM calendar_invites WHERE id=? AND owner=?', id, userId).run();
      return reply({ ok: true });
    }
    if (!blob(body.payload, 48000) || !Number.isSafeInteger(body.expires) ||
        body.expires <= now || body.expires > now + 366 * 86400000) return bad();
    if (!(await rateLimit(env, 'invite:' + userId, 120, 3600000)).ok) return reply({}, 429);
    const saved = await sql(`INSERT INTO calendar_invites(id,owner,payload,personal,expires)
      VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,
      expires=excluded.expires WHERE owner=excluded.owner RETURNING id`,
      id, userId, body.payload, body.personal ? 1 : 0, body.expires).first();
    return saved ? reply({ ok: true }) : missing();
  }
  const invite = await sql('SELECT * FROM calendar_invites WHERE id=? AND expires>?', id, now).first();
  if (!invite) return missing();
  if (method === 'GET') {
    if (!url.searchParams.has('responses')) return reply({ payload: invite.payload });
    if ((await requireUser(env, req)).userId !== invite.owner) return missing();
    const rows = await sql('SELECT actor,payload,updated FROM calendar_guest_answers WHERE invite=?', id).all();
    return reply({ rows: rows.results });
  }
  if (method !== 'POST' || !valid(body.actor) || !blob(body.payload, 2048)) return bad();
  if (!(await rateLimit(env, 'guest-rsvp:' + id, 100, 3600000)).ok) return reply({}, 429);
  const actor = invite.personal ? 'guest' : body.actor;
  const saved = await sql(`INSERT INTO calendar_guest_answers(invite,actor,payload,updated)
    SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM calendar_guest_answers WHERE invite=?) < 100
    OR EXISTS(SELECT 1 FROM calendar_guest_answers WHERE invite=? AND actor=?)
    ON CONFLICT(invite,actor) DO UPDATE SET payload=excluded.payload,updated=excluded.updated RETURNING actor`,
    id, actor, body.payload, now, id, id, actor).first();
  return saved ? reply({ ok: true }) : reply({}, 409);
}

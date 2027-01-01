// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../../yanta-cloud-worker/src/index.js';

// The real worker: what a page on another YANTA server may do here.
const SECRET = 'test';
const hash = token => createHmac('sha256', SECRET).update(token).digest('hex');
const ID = 'space_0123456789abcdef';

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=OFF;' + readFileSync('yanta-cloud-worker/schema.sql', 'utf8'));
  db.prepare(`INSERT INTO spaces (id, owner_user_id, source_id, read_token_hash, write_token_hash, signaling_topic, created_at, updated_at)
    VALUES (?,?,?,?,?,?,1,1)`).run(ID, 'usr_owner', 'cal', hash('read'), hash('write'), 'topic');
  const bound = (sql, args = []) => ({
    bind: (...a) => bound(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  const upgrades = [];
  const env = {
    SESSION_SECRET: SECRET, APP_ORIGIN: 'https://yanta.page', RELAY_ALLOWED_ORIGINS: 'https://yanta.page',
    DB: { prepare: sql => bound(sql), batch: async all => Promise.all(all.map(s => s.run())), exec: async sql => db.exec(sql) },
    SIGNAL_RELAY: { idFromName: n => n, get: () => ({ fetch: async req => { upgrades.push(req.url); return new Response('ok'); } }) },
  };
  const call = (path, { method = 'GET', headers = {} } = {}) => worker.fetch(
    new Request('https://cloud.example' + path, { method, headers: { origin: 'https://notes.example.org', ...headers } }),
    env, { waitUntil() {} },
  );
  return { call, upgrades, db };
}

describe('requests from another YANTA server', () => {
  it('open a share with its token only', async () => {
    const { call } = setup();
    const opened = await call(`/api/spaces/${ID}`, { headers: { 'x-yanta-space-read-token': 'read' } });
    expect(opened.status).toBe(200);
    expect(opened.headers.get('access-control-allow-origin')).toBe('*');
    expect(opened.headers.get('access-control-allow-credentials')).toBe(null);
    const { space } = await opened.json();
    expect(space).toMatchObject({ role: 'read', signalingTopic: 'topic' });
    expect(space.sourceId).toBeUndefined();

    const refused = await call(`/api/spaces/${ID}`, { headers: { 'x-yanta-space-read-token': 'wrong' } });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    // Readable over there, or a refusal would look like a dead server.
    expect(refused.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('never act as the person signed in here', async () => {
    const { call, db } = setup();
    db.exec(`INSERT INTO users (id, email, created_at) VALUES ('usr_owner', 'o@example.org', 1);
      INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES ('s', 'usr_owner', '${hash('session')}', ${Date.now()}, ${Date.now() + 1e9})`);
    const headers = { cookie: 'yanta_cloud_session=session' };
    const own = await call(`/api/spaces/${ID}`, { headers: { ...headers, origin: 'https://yanta.page' } });
    expect((await own.json()).space.role).toBe('owner');
    expect((await call(`/api/spaces/${ID}`, { headers })).status).toBe(401);
    expect((await call(`/api/spaces/${ID}`, { method: 'DELETE', headers })).status).toBe(403);
  });

  it('are allowed in advance for exactly that', async () => {
    const { call } = setup();
    const ask = (path, method) => call(path, { method: 'OPTIONS', headers: { 'access-control-request-method': method } });
    expect((await ask(`/api/spaces/${ID}/storage/object`, 'PUT')).status).toBe(204);
    for (const [path, method] of [[`/api/spaces/${ID}`, 'DELETE'], [`/api/spaces/${ID}`, 'PATCH'], ['/api/spaces', 'POST'], ['/api/me', 'GET'], [`/api/spaces/${ID}/members`, 'GET']]) {
      const res = await ask(path, method);
      expect(res.status).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBe(null);
    }
  });

  it('reach the relay with the ticket of a share, and not without', async () => {
    const { call, upgrades } = setup();
    const ws = { upgrade: 'websocket' };
    const { space } = await (await call(`/api/spaces/${ID}`, { headers: { 'x-yanta-space-read-token': 'read' } })).json();
    const relay = new URL(space.relay);
    expect(relay.protocol).toBe('wss:');
    expect((await call(relay.pathname + relay.search, { headers: ws })).status).toBe(200);
    expect((await call('/relay', { headers: ws })).status).toBe(403);
    expect((await call('/relay' + relay.search.replace(ID, 'space_other'), { headers: ws })).status).toBe(403);
    expect(upgrades).toHaveLength(1);
  });
});

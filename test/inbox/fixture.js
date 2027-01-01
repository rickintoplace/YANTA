import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { inbox } from '../../yanta-cloud-worker/src/inbox.js';

/** The real worker module on an in-memory SQLite with the real schema. */
export function inboxFixture({ memberLimit = 5 } = {}) {
  const db = new DatabaseSync(':memory:');
  const schema = readFileSync('yanta-cloud-worker/schema.sql', 'utf8');
  db.exec(`PRAGMA foreign_keys=OFF;
    CREATE TABLE users(id TEXT PRIMARY KEY, email TEXT, disabled_at INTEGER);
    INSERT INTO users VALUES ('usr_alexalex','alex@example.org',NULL),('usr_annaanna','anna@example.org',NULL),('usr_maxmaxma','max@example.org',NULL);
    CREATE TABLE spaces(id TEXT PRIMARY KEY,owner_user_id TEXT,status TEXT);
    INSERT INTO spaces VALUES ('space','usr_alexalex','active');
    CREATE TABLE space_members(space_id TEXT,user_id TEXT,role TEXT,invited_by TEXT,created_at INTEGER,revoked_at INTEGER,PRIMARY KEY(space_id,user_id));
    ${schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS inbox_keys'))}`);
  const DB = { prepare(query) {
    const sql = db.prepare(query);
    return { bind: (...args) => ({
      first: () => sql.get(...args) ?? null, run: () => sql.run(...args), all: () => ({ results: sql.all(...args) }),
    }) };
  } };
  const pushes = [];
  const request = async (userId, action, body = {}) => {
    const user = db.prepare('SELECT id userId,email FROM users WHERE id=?').get(userId);
    return inbox({ DB, SESSION_SECRET: 'test' },
      { method: action === 'me' ? 'GET' : 'POST', json: async () => ({ id: userId, ...body }) },
      new URL('https://example.org/api/inbox/' + action), {}, {
        json: (data, status) => ({ data: JSON.parse(JSON.stringify(data)), status }),
        requireUser: () => user, getSession: () => user, rateLimit: () => ({ ok: true }),
        memberLimit: () => memberLimit, notify: (to, payload) => pushes.push({ to, ...payload }),
      });
  };
  return { request, db, pushes };
}

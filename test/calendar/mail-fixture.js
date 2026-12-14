import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { calendarInbox } from '../../yanta-cloud-worker/src/calendar-inbox.js';

export function mailboxFixture({ chat = true } = {}) {
  const db = new DatabaseSync(':memory:');
  const schema = readFileSync('yanta-cloud-worker/schema.sql', 'utf8');
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, email TEXT, disabled_at INTEGER);
    INSERT INTO users VALUES ('u','alex@example.org',NULL),('v','anna@example.org',NULL),('w','max@example.org',NULL);
    CREATE TABLE spaces(id TEXT PRIMARY KEY,owner_user_id TEXT,status TEXT);
    INSERT INTO spaces VALUES ('space','u','active');
    CREATE TABLE space_members(space_id TEXT,user_id TEXT,revoked_at INTEGER);
    INSERT INTO space_members VALUES ('space','v',NULL),('space','w',1);
    CREATE TABLE chat_accounts(user_id TEXT, matrix_user_id TEXT, matrix_localpart TEXT, disabled_at INTEGER);
    INSERT INTO chat_accounts VALUES ('u','@alex:example.org','alex',NULL),('v','@anna:example.org','anna',NULL);
    ${schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS calendar_devices'))}`);
  if (!chat) db.exec("DELETE FROM chat_accounts");
  const DB = { prepare(query) {
    const sql = db.prepare(query);
    return { bind: (...args) => ({
      first: () => sql.get(...args), run: () => sql.run(...args), all: () => ({ results: sql.all(...args) }),
    }) };
  } };
  return (userId, action, body = {}) => calendarInbox({ DB },
    { method: action === 'me' ? 'GET' : 'POST', json: async () => ({ id: userId, ...body }) },
    new URL('https://example.org/api/calendar-inbox/' + action), {}, {
      json: (data, status) => ({ data, status }), requireUser: () => ({ userId }), getSession: () => ({ userId }),
      rateLimit: () => ({ ok: true }),
    });
}

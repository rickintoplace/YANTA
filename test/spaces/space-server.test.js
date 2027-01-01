import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ records: new Map(), toasts: [], confirmed: true, asked: [] }));
vi.mock('../../src/core.js', async original => ({
  ...await original(),
  state: { spaces: new Map(), notes: new Map(), folders: new Map(), calendarCategories: new Map() },
  store: { spaces: { get: async id => state.records.get(id), put: async r => state.records.set(r.spaceId, r), list: async () => [] }, settings: { get: async (_key, fallback) => fallback, set: async () => {} } },
  toast: text => state.toasts.push(text),
}));
vi.mock('../../src/dialogs.js', () => ({ yantaConfirm: async o => { state.asked.push(o.title); return state.confirmed; } }));
vi.mock('../../src/providers.js', () => ({ createWebRTCProvider: vi.fn() }));
vi.mock('../../src/sync2/store-bridge.js', () => ({ removeLocalSpaceRecordOnly: vi.fn() }));
vi.mock('../../src/i18n/index.js', () => ({ t: (key, vars) => key + (vars?.host ? ':' + vars.host : ''), getLocale: () => 'en' }));

const server = await import('../../src/spaces/space-server.js');
const { buildSpaceLink, parseSpaceFragment } = await import('../../src/spaces/space-link.js');
const { apiGetSpace, handleSpaceUrl, linkForOwnApp } = await import('../../src/spaces/space-session.js');
const { mountedCategoryId } = await import('../../src/spaces/space-ids.js');

const ID = 'space_0123456789abcdef';
const keys = { spaceId: ID, rootKey: 'root', readToken: 'rt', writeToken: 'wt', writerSecret: 'ws', title: 'Familie', sourceType: 'calendar' };
const link = (app, extra) => buildSpaceLink({ ...keys, app, includeWrite: true, ...extra });
const resolve = url => server.serverOfLink(url, parseSpaceFragment(new URL(url).hash));

beforeEach(() => {
  window.happyDOM.setURL('https://yanta.page/');
  Object.assign(state, { toasts: [], asked: [], confirmed: true });
  state.records.clear();
  vi.unstubAllGlobals();
});

describe('which server a link leads to', () => {
  it('is ours on our own site and the site of the link otherwise', () => {
    expect(resolve(link('https://yanta.page/'))).toBe('');
    expect(resolve(link('https://notes.example.org/'))).toBe('https://notes.example.org/cloud-api');
    expect(resolve(link('https://yanta.page/', { server: 'https://api.example.org/' }))).toBe('https://api.example.org');
    // Our own share, taken along to another app and opened here again.
    expect(resolve(link('https://notes.example.org/', { server: 'https://yanta.page/cloud-api' }))).toBe('https://yanta.page/cloud-api');
  });

  it('refuses what a page on https cannot or should not talk to', () => {
    for (const bad of ['http://example.org', 'javascript:alert(1)', 'https://user:pw@example.org', 'nonsense']) {
      expect(server.normalizeServer(bad)).toBe(null);
    }
    window.happyDOM.setURL('http://192.168.1.5/');
    expect(server.normalizeServer('http://192.168.1.6/cloud-api')).toBe('http://192.168.1.6/cloud-api');
  });

  it('finds the link in a message', () => {
    const url = link('https://notes.example.org/');
    expect(server.findSpaceLink(`Unser Kalender: ${url} Bis dann!`)).toBe(url);
    expect(server.findSpaceLink('https://example.org/#space=abc')).toBe('');
    expect(server.findSpaceLink('https://example.org/feed.ics')).toBe('');
  });

  it('takes the address of an own YANTA as people type it', () => {
    expect(server.normalizeApp('notes.example.org')).toBe('https://notes.example.org/');
    expect(server.normalizeApp('https://example.org/yanta/?app#x')).toBe('https://example.org/yanta/');
    expect(server.normalizeApp('my yanta')).toBe('');
  });
});

describe('another server', () => {
  const record = { ...keys, server: 'https://notes.example.org/cloud-api' };

  it('gets the tokens, no cookies, and grants no more than read or write', async () => {
    const fetched = vi.fn(async () => Response.json({ space: {
      role: 'owner', sourceId: 'my-calendar', supersededBy: 'space_other', sourceType: 'calendar', signalingTopic: 't',
      relay: 'wss://notes.example.org/relay?space=x&ticket=y',
    } }));
    vi.stubGlobal('fetch', fetched);
    const meta = await apiGetSpace(ID, record);
    const [url, init] = fetched.mock.calls[0];
    expect(url).toBe(`https://notes.example.org/cloud-api/api/spaces/${ID}`);
    expect(init.credentials).toBe('omit');
    expect(meta).toEqual({ role: 'read', sourceType: 'calendar', webrtcEpoch: 1, signalingTopic: 't', relay: 'wss://notes.example.org/relay?space=x&ticket=y' });
  });

  it('cannot name a relay that is not one', () => {
    expect(server.relayOf('https://example.org/relay')).toBe('');
    expect(server.relayOf('ws://example.org/relay')).toBe('');
    expect(server.relayOf(undefined)).toBe('');
  });

  it('is not contacted without being asked', async () => {
    const fetched = vi.fn(async () => Response.json({}, { status: 401 }));
    vi.stubGlobal('fetch', fetched);
    state.confirmed = false;
    expect(await handleSpaceUrl({ url: link('https://notes.example.org/') })).toBe(null);
    expect(state.asked).toEqual(['invite.server.title:notes.example.org']);
    // Only our own server, about my own account.
    expect(fetched.mock.calls.filter(([url]) => String(url).includes('example.org'))).toEqual([]);
    expect(state.records.size).toBe(0);
  });

  it('is refused when its address or the share id is unusable', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    expect(await handleSpaceUrl({ url: link('http://notes.example.org/') })).toBe(null);
    expect(await handleSpaceUrl({ url: link('https://notes.example.org/', { spaceId: 'x/../y' }) })).toBe(null);
    expect(state.toasts).toEqual(['invite.server.insecure', 'spaces.link.invalid']);
    expect(state.asked).toEqual([]);
    expect(fetched).not.toHaveBeenCalled();
  });
});

it('keeps foreign calendar ids apart from the own ones', () => {
  expect(mountedCategoryId('cal_work', ID, true)).not.toBe('cal_work');
  expect(mountedCategoryId('cal_work', ID, true)).toBe(mountedCategoryId('cal_work', ID, true));
  expect(mountedCategoryId('cal_work', ID)).toBe('cal_work');
});

it('a link for the own app names the server and keeps the role', () => {
  const at = role => new URL(linkForOwnApp({ record: keys, role }, 'https://notes.example.org/'));
  const write = parseSpaceFragment(at('write').hash);
  expect(at('write').origin).toBe('https://notes.example.org');
  expect(write).toMatchObject({ role: 'write', spaceId: ID, server: server.serverBase(keys) });
  expect(parseSpaceFragment(at('read').hash).writeToken).toBe('');
  expect(linkForOwnApp({ record: { spaceId: ID, rootKey: 'root' }, role: 'write' }, 'https://x.org/')).toBe('');
});

import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';

const doc = new Y.Doc();
vi.mock('../../src/spaces/calendar-space-doc.js', () => ({
  CALENDAR_DOC_ORIGINS: { BRIDGE: 'bridge' },
  waitForCalendarDoc: async () => doc,
  calendarMetaMap: () => doc.getMap('meta'), calendarEventsMap: () => doc.getMap('events'),
  calendarNotesMap: () => doc.getMap('notes'), calendarTombstonesMap: () => doc.getMap('tombstones'),
  isCalendarTombstoned: () => false, addCalendarTombstone: () => {},
}));
vi.mock('../../src/core.js', () => ({ state: { notes: new Map(), spaces: new Map() }, store: { spaces: { put: async () => {} } } }));
vi.mock('../../src/spaces/space-identity.js', () => ({ resolveOwnIdentity: async () => 'me' }));
vi.mock('../../src/spaces/space-engine.js', () => ({ SPACE_REMOTE_ORIGIN: 'remote' }));
vi.mock('../../src/sync2/y-idb-persistence.js', () => ({ IndexeddbPersistence: class { once() {} on() {} } }));

const { CalendarBridge } = await import('../../src/spaces/calendar-bridge.js');
const bridge = (role, categoryId = '') => Object.assign(new CalendarBridge({ spaceId: 'space_a', role, record: { categoryId } }), { doc });

describe('somebody shares their default calendar', () => {
  doc.getMap('meta').set('category', { id: 'cal_default', name: 'General' });
  doc.getMap('events').set('one', { id: 'one', title: 'Theirs', categoryId: 'cal_default' });

  it('does not take the place of my own, also in shares joined before', () => {
    for (const member of [bridge('write'), bridge('write', 'cal_default')]) {
      expect(member.category().id).toBe('cal_default_space_a');
      expect(member.events()).toMatchObject([{ id: 'one', categoryId: 'cal_default_space_a' }]);
      expect(member.session.record.categoryId).toBe('cal_default_space_a');
    }
  });

  it('is written back under the id of its owner', () => {
    const member = bridge('write');
    member.category();
    member.putEventFromLocal({ id: 'two', title: 'Mine', categoryId: member.categoryId });
    expect(doc.getMap('events').get('two').categoryId).toBe('cal_default');
    expect(bridge('owner', 'cal_default').category().id).toBe('cal_default');
  });
});

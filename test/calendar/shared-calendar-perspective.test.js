import { describe, expect, it } from 'vitest';

import { perspectiveSuggestion, speaksInFirstPerson } from '../../src/calendar-perspective.js';
import { groupChanges, groupCopyOf, planGroupDisplay } from '../../src/calendar-groups-core.js';

describe('"Kinder bei mir" in a shared calendar', () => {
  it('puts the name where the pronoun was', () => {
    expect(perspectiveSuggestion('Kinder bei mir', 'Anna')).toBe('Kinder bei Anna');
    expect(perspectiveSuggestion('Ben holt mich ab', 'Anna')).toBe('Ben holt Anna ab');
    expect(perspectiveSuggestion('Geburtstag meiner Mutter', 'Anna')).toBe('Geburtstag Annas Mutter');
    expect(perspectiveSuggestion('Meine Schicht', 'Hans')).toBe('Hans’ Schicht');
    expect(perspectiveSuggestion('Kids with me', 'Anna')).toBe('Kids with Anna');
    expect(perspectiveSuggestion('my shift', 'Anna')).toBe('Anna’s shift');
  });

  it('names the speaker when the verb would have to change', () => {
    expect(perspectiveSuggestion('Ich hole die Kinder', 'Anna')).toBe('Anna: Ich hole die Kinder');
    expect(perspectiveSuggestion("I'm away", 'Anna')).toBe("Anna: I'm away");
    expect(perspectiveSuggestion('Anna: Ich hole die Kinder', 'Anna')).toBe(null);
  });

  it('leaves everything else alone', () => {
    expect(perspectiveSuggestion('Kinder bei Anna', 'Anna')).toBe(null);
    expect(perspectiveSuggestion('Mirko kommt', 'Anna')).toBe(null);
    expect(perspectiveSuggestion('Kapitel I lesen', 'Anna')).toBe(null);
    expect(perspectiveSuggestion('Kinder bei mir', '')).toBe(null);
    expect(speaksInFirstPerson('Elternabend')).toBe(false);
    expect(speaksInFirstPerson('bei MIR')).toBe(true);
  });
});

describe('one event in several calendars', () => {
  const base = { id: 'a', categoryId: 'fam', title: 'Kinder bei Anna', start: '2026-12-05', end: '2026-12-07', allDay: true };

  it('carries only what changed, never the calendar or reminders', () => {
    const after = { ...base, start: '2026-12-06', reminders: [{ minutes: 10 }], categoryId: 'other' };
    expect(groupChanges(base, after)).toEqual({ start: '2026-12-06' });
    expect(groupChanges(base, { ...base })).toEqual({});
  });

  it('makes a copy without the note link', () => {
    const copy = groupCopyOf({ ...base, noteId: 'n1', reminders: [{ minutes: 5 }] }, 'ben');
    expect(copy).toMatchObject({ categoryId: 'ben', title: base.title, noteId: null, relatedNoteIds: [] });
    expect(copy.id).toBeUndefined();
    expect(copy.reminders).toEqual([{ minutes: 5 }]);
  });

  it('shows a group once, and a changed copy on its own', () => {
    const events = new Map([
      ['a', base],
      ['b', { ...base, id: 'b', categoryId: 'ben' }],
      ['c', { ...base, id: 'c', categoryId: 'oma', start: '2026-12-06', updatedBy: '@oma:x' }],
    ]);
    const plan = planGroupDisplay([{ id: 'g', ids: ['a', 'b', 'c', 'gone'] }], (id) => events.get(id) || null);

    expect([...plan.hidden]).toEqual(['b']);
    expect(plan.alsoIn.get('a')).toEqual(['ben']);
    expect(plan.diverged.get('c')).toBe('a');
  });

  it('lets the next copy stand in when the first one is not shown', () => {
    const events = new Map([
      ['a', base],
      ['b', { ...base, id: 'b', categoryId: 'ben' }],
    ]);
    const plan = planGroupDisplay([{ id: 'g', ids: ['a', 'b'] }], (id) => events.get(id), (ev) => ev.categoryId !== 'fam');

    expect(plan.hidden.size).toBe(0);
    expect(plan.alsoIn.size).toBe(0);
  });
});

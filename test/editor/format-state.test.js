import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';

import { activeFormats, inlineSpans } from '../../src/editor/format-state.js';
import { toggleInlineMark } from '../../src/editor/markdown-commands.js';

/** "a|b" → cursor at |, "a[b]c" → selection over b. */
function stateOf(marked) {
  const cursor = marked.indexOf('|');
  if (cursor >= 0) {
    return EditorState.create({ doc: marked.replace('|', ''), selection: EditorSelection.cursor(cursor) });
  }
  const from = marked.indexOf('[[');
  const to = marked.indexOf(']]') - 2;
  return EditorState.create({ doc: marked.replace('[[', '').replace(']]', ''), selection: EditorSelection.range(from, to) });
}

const active = (marked) => [...activeFormats(stateOf(marked))].sort();

describe('active formats', () => {
  it('names the line kind', () => {
    expect(active('## Ti|tel')).toEqual(['h2']);
    expect(active('Ein Ab|satz')).toEqual(['clear-heading']);
    expect(active('> Zi|tat')).toEqual(['quote']);
    expect(active('- Pu|nkt')).toEqual(['to-bullets']);
    expect(active('1. Ers|tens')).toEqual(['to-numbered']);
    expect(active('- [ ] Auf|gabe')).toEqual(['to-tasks']);
    expect(active('```\nco|de\n```')).toEqual(['code-block']);
  });

  it('finds the inline marks around the cursor', () => {
    expect(active('ein **fet|tes** Wort')).toEqual(['bold', 'clear-heading']);
    expect(active('ein **fettes** Wo|rt')).toEqual(['clear-heading']);
    expect(active('***bei|des***')).toEqual(['bold', 'clear-heading', 'italic']);
    expect(active('**a *b|* c**')).toEqual(['bold', 'clear-heading', 'italic']);
    expect(active('_kur|siv_ und snake_case_name')).toEqual(['clear-heading', 'italic']);
    expect(active('snake_ca|se_name')).toEqual(['clear-heading']);
    expect(active('~~weg|~~ ==gelb==')).toEqual(['clear-heading', 'strike']);
    expect(active('~~weg~~ ==ge|lb==')).toEqual(['clear-heading', 'highlight']);
    expect(active('`co*de*|`')).toEqual(['clear-heading', 'code']);
    expect(active('[Li|nk](https://x.y)')).toEqual(['clear-heading', 'link']);
    expect(active('## [[**ganz**]]')).toEqual(['bold', 'h2']);
  });

  it('keeps code content out of the marks', () => {
    expect(inlineSpans('`**nicht fett**`').map((s) => s.kind)).toEqual(['code']);
  });
});

describe('a mark that is on comes off', () => {
  function toggle(marked, kind) {
    let state = stateOf(marked);
    const view = {
      get state() { return state; },
      dispatch(tr) { state = state.update(tr).state; },
      focus() {},
    };
    toggleInlineMark(view, kind);
    return state.doc.toString();
  }

  it('removes the mark from the whole phrase the cursor is in', () => {
    expect(toggle('**zwei Wö|rter** hier', 'bold')).toBe('zwei Wörter hier');
    expect(toggle('==zwei gel|be==', 'highlight')).toBe('zwei gelbe');
    expect(toggle('**a *b|* c**', 'italic')).toBe('**a b c**');
  });

  it('still adds it where there is none', () => {
    expect(toggle('ein Wo|rt', 'bold')).toBe('ein **Wort**');
  });
});

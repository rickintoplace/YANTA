import { describe, it, expect } from 'vitest';
import { cursorIn, lineRanges } from '../../src/editor/live-preview.js';
import { classifyLine } from '../../src/markdown.js';

/** What the line reads as when the hidden ranges are taken out. */
const shown = (text) => {
  const ranges = lineRanges(text, classifyLine(text, { inFence: false }));
  let out = '';
  let at = 0;
  for (const r of ranges) {
    if (r.deco?.spec?.class) continue; // a mark styles the text, it hides nothing
    out += text.slice(at, r.from);
    if (r.deco?.widget) out += '•';
    at = r.to;
  }
  return out + text.slice(at);
};

describe('writing view', () => {
  it('shows headings, emphasis and links without their characters', () => {
    expect(shown('## Einkauf für **Samstag**')).toBe('Einkauf für Samstag');
    expect(shown('Ich brauche *frische* Milch, ~~Kaffee~~ und ==Brot==.')).toBe('Ich brauche frische Milch, Kaffee und Brot.');
    expect(shown('Siehe [Rezept](https://example.org) und [[Welcome]].')).toBe('Siehe Rezept und Welcome.');
    expect(shown('[[Projekt Alpha|das Projekt]]')).toBe('das Projekt');
  });

  it('leaves what only looks like Markdown alone', () => {
    expect(shown('snake_case_name und 2*3*4')).toBe('snake_case_name und 2*3*4');
    expect(shown('Code: `**nicht fett**`')).toBe('Code: **nicht fett**');
  });

  it('draws list items, tasks and rules', () => {
    expect(shown('- Äpfel')).toBe('• Äpfel');
    // The checkbox replaces the middle of "[ ]"; the rest of the marker goes.
    expect(shown('- [ ] Wein bestellen')).toBe(' Wein bestellen');
    expect(lineRanges('---', classifyLine('---', { inFence: false }))).toHaveLength(1);
  });
});

/** Same as `shown`, with the cursor at `pos`: what the plugin draws on the line being written. */
const shownAt = (text, pos) => {
  const here = [{ from: pos, to: pos }];
  const ranges = lineRanges(text, classifyLine(text, { inFence: false })).filter((r) => !cursorIn(here, r.group));
  let out = '';
  let at = 0;
  for (const r of ranges) {
    if (r.deco?.spec?.class) continue; // a mark styles the text, it hides nothing
    out += text.slice(at, r.from);
    if (r.deco?.widget) out += '•';
    at = r.to;
  }
  return out + text.slice(at);
};

describe('writing view: what the preview pane was needed for', () => {
  it('reads footnotes as their number', () => {
    expect(shown('und eine Fußnote[^1].')).toBe('und eine Fußnote1.');
    expect(shown('[^1]: Die Fußnote.')).toBe('1Die Fußnote.');
  });

  it('drops the dollar signs around formulas, not around prices', () => {
    expect(shown('Inline $E = mc^2$ und $$a+b$$')).toBe('Inline E = mc^2 und a+b');
    expect(shown('kostet $5 und $10')).toBe('kostet $5 und $10');
  });

  it('turns a callout marker into its icon, other quotes lose only ">"', () => {
    expect(shown('> [!note] Hinweis')).toBe('•Hinweis');
    expect(shown('> [!WARNING]')).toBe('•');
    expect(shown('> [!erfunden] Text')).toBe('[!erfunden] Text');
    expect(shown('> Ein Zitat')).toBe('Ein Zitat');
  });
});

describe('writing view: only the construct under the cursor shows Markdown', () => {
  const line = '## Einkauf für **Samstag** und *Sonntag*';

  it('keeps the rest of the line rendered', () => {
    expect(shownAt(line, line.indexOf('Samstag'))).toBe('Einkauf für **Samstag** und Sonntag');
    expect(shownAt(line, line.indexOf('Sonntag'))).toBe('Einkauf für Samstag und *Sonntag*');
    expect(shownAt(line, line.indexOf('Einkauf'))).toBe('Einkauf für Samstag und Sonntag');
  });

  it('shows a prefix only while the cursor stands in it', () => {
    expect(shownAt(line, 1)).toBe('## Einkauf für Samstag und Sonntag');
    // "- " typed: a bullet at once.
    expect(shownAt('- ', 2)).toBe('• ');
    expect(shownAt('- Brot', 0)).toBe('- Brot');
  });

  it('shows a link as Markdown with the cursor at either end', () => {
    const text = 'Siehe [Rezept](https://example.org).';
    expect(shownAt(text, text.indexOf('['))).toBe(text);
    expect(shownAt(text, text.indexOf(')') + 1)).toBe(text);
    expect(shownAt(text, 2)).toBe('Siehe Rezept.');
  });

  it('a selection reveals every construct it touches', () => {
    expect(cursorIn([{ from: 0, to: 40 }], { from: 15, to: 26, strict: false })).toBe(true);
    expect(cursorIn([{ from: 27, to: 27 }], { from: 15, to: 26, strict: false })).toBe(false);
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProject } from '../src/loader.mjs';
import { checkAst, checkProject, checkSource } from '../src/checker.mjs';

test('Stage 3: valid Studio page passes with 0 errors and 0 warnings', () => {
  const src = `
style Card {
  pad(24)
  bg(#111827)
  radius(16)
}
style ActiveCard { bg(#1d4ed8) }

page "Studio" bg(#09090b) color(#f5f5f7) {
  state count = 0
  state active = true
  col use(active ? ActiveCard : Card) gap(16) pos(rel) align(center) {
    heading "Clicks: {count}" size(48)
    button "Add +1" bg(#3b82f6) on_click {
      count += 1
    }
  }
}
`;
  const res = checkSource(src, 'studio.rk');
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.warnings, []);
});

test('Stage 3: catches unknown component, unknown style, and undefined variable', () => {
  const src = `
page "Broken" {
  MissingHero()
  col use(NoSuchStyle) {
    heading "Count: {nope}"
  }
}
`;
  const res = checkSource(src, 'broken.rk');
  assert.equal(res.ok, false);
  const msgs = res.errors.map((e) => e.message);
  assert.ok(msgs.some((m) => m.includes("Unknown component 'MissingHero'")));
  assert.ok(msgs.some((m) => m.includes("Unknown style 'NoSuchStyle'")));
  assert.ok(msgs.some((m) => m.includes("Undefined variable 'nope'")));
});

test('Stage 3: warns on AI muscle-memory slips (div, className, onClick)', () => {
  const src = `
page "Slips" {
  div className("hero") onClick { } {
    text "Hi"
  }
}
`;
  const res = checkSource(src, 'slips.rk');
  assert.equal(res.ok, true);
  const hints = res.warnings.map((w) => w.hint).join(' ');
  assert.ok(hints.includes('box'));
  assert.ok(hints.includes('use(StyleName)'));
  assert.ok(hints.includes('on_click'));
});

test('Stage 3: checks multi-file modular project across imports', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-check-'));
  try {
    fs.mkdirSync(path.join(dir, 'sections'));
    fs.writeFileSync(
      path.join(dir, 'index.rk'),
      `import "./sections/hero.rk"\npage "Site" {\n  Hero()\n}\n`
    );
    fs.writeFileSync(
      path.join(dir, 'sections', 'hero.rk'),
      `style Panel { pad(20) }\ncomponent Hero() {\n  let items = ["Fast", "Small"]\n  section use(Panel) {\n    for item in items {\n      text "{item}"\n    }\n  }\n}\n`
    );
    const bundle = loadProject(path.join(dir, 'index.rk'));
    const res = checkProject(bundle);
    assert.equal(res.ok, true);
    assert.equal(res.stats.files, 2);
    assert.equal(res.stats.components, 1);
    assert.equal(res.stats.styles, 1);
    assert.deepEqual(res.warnings, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Stage 3: catches duplicate style and component declarations', () => {
  const src = `
style Box { pad(8) }
style Box { pad(16) }
component A() { text "1" }
component A() { text "2" }
`;
  const res = checkSource(src, 'dup.rk');
  assert.equal(res.ok, false);
  assert.equal(res.errors.length, 2);
  assert.ok(res.errors[0].message.includes('Duplicate style'));
  assert.ok(res.errors[1].message.includes('Duplicate component'));
});

test('Stage 3: checkAst works standalone on parsed trees', () => {
  const res = checkAst({ kind: 'Program', file: 'empty.rk', body: [] });
  assert.equal(res.ok, true);
  assert.equal(res.errors.length, 0);
});

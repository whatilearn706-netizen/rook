import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSource } from '../src/parser.mjs';
import { loadProject } from '../src/loader.mjs';
import { emitAst, emitProject } from '../src/emit.mjs';

test('Stage 4: emits working HTML, CSS, JS, and singleHtml for Studio counter', () => {
  const src = `
page "Studio" bg(#09090b) color(#f5f5f7) {
  state count = 0
  col pad(24) gap(16) {
    heading "Clicks: {count}" size(48) tracking(-0.02em)
    button "Add +1" pad(12px 24px) bg(#3b82f6) radius(999) smooth(200ms) hover { bg(#2563eb) } on_click {
      count += 1
    }
  }
}
`;
  const out = emitAst(parseSource(src, 'studio.rk'));
  assert.ok(out.html.includes('<title>Studio</title>'));
  assert.ok(out.html.includes('<main class="'));
  assert.ok(out.html.includes('Clicks: 0'));
  assert.ok(out.html.includes('data-rk-b="b1"'));

  assert.ok(out.css.includes('background: #09090b;'));
  assert.ok(out.css.includes('padding: 12px 24px;'));
  assert.ok(out.css.includes('letter-spacing: -0.02em;'));
  assert.ok(out.css.includes('transition: all 200ms ease;'));
  assert.ok(out.css.includes(':hover { background: #2563eb; }'));

  assert.ok(out.js.includes('let count = 0;'));
  assert.ok(out.js.includes("addEventListener('click'"));
  assert.ok(out.js.includes('count += 1;'));
  assert.ok(out.js.includes('__rkRender();'));

  assert.ok(out.singleHtml.includes('<style>'));
  assert.ok(out.singleHtml.includes('<script>'));
});

test('Stage 4: emits reusable styles, mobile media queries, and universal CSS fallback', () => {
  const src = `
style Card {
  pad(20)
  radius(12)
  mobile { pad(12) }
}
style Active { bg(#3b82f6) }

page "Cards" {
  state isActive = true
  box use(isActive ? Active : Card) mix_blend_mode(screen) css("backdrop-filter: blur(12px)") {
    text "Hello" upper
  }
}
`;
  const out = emitAst(parseSource(src, 'cards.rk'));
  assert.ok(out.css.includes('.rk-style-Card { padding: 20px; border-radius: 12px; }'));
  assert.ok(out.css.includes('@media (max-width: 768px)'));
  assert.ok(out.css.includes('mix-blend-mode: screen;'));
  assert.ok(out.css.includes('backdrop-filter: blur(12px);'));
  assert.ok(out.css.includes('text-transform: uppercase;'));
  assert.ok(out.js.includes("classList.toggle('rk-style-Active'"));
});

test('Stage 4: expands multi-file modular imports and for loops into one site', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-emit-'));
  try {
    fs.mkdirSync(path.join(dir, 'sections'));
    fs.writeFileSync(
      path.join(dir, 'index.rk'),
      `import "./sections/hero.rk"\nimport "./sections/features.rk"\npage "Rook" {\n  Hero()\n  Features()\n}\n`
    );
    fs.writeFileSync(
      path.join(dir, 'sections', 'hero.rk'),
      `component Hero() { section bg(#09090b) { heading "Build Faster" size(56) } }\n`
    );
    fs.writeFileSync(
      path.join(dir, 'sections', 'features.rk'),
      `component Features() {\n  let items = ["Small", "Fast", "Universal"]\n  grid cols(3) gap(16) {\n    for item in items {\n      box pad(16) { text "{item}" }\n    }\n  }\n}\n`
    );

    const out = emitProject(loadProject(path.join(dir, 'index.rk')));
    assert.ok(out.html.includes('Build Faster'));
    assert.ok(out.html.includes('Small'));
    assert.ok(out.html.includes('Fast'));
    assert.ok(out.html.includes('Universal'));
    assert.ok(out.css.includes('grid-template-columns: repeat(3, minmax(0, 1fr));'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

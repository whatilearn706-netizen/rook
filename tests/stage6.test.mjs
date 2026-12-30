import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, RookSyntaxError } from '../src/lexer.mjs';
import { parseSource } from '../src/parser.mjs';
import { loadProject } from '../src/loader.mjs';
import { checkSource } from '../src/checker.mjs';
import { emitAst, emitProject } from '../src/emit.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('Stage 6: supports optional #hex/alpha shortcut while keeping full rgba()', () => {
  const toks = tokenize('box bg(#fff/10) color(#09090b/50) border("1px solid rgba(255,255,255,0.2)")', 'alpha.rk');
  const colors = toks.filter((t) => t.type === 'COLOR').map((t) => t.value);
  assert.deepEqual(colors, ['rgba(255, 255, 255, 0.1)', 'rgba(9, 9, 11, 0.5)']);
  assert.throws(
    () => tokenize('box bg(#fff/150)', 'bad.rk'),
    (err) => err instanceof RookSyntaxError && err.message.includes('Invalid color alpha')
  );
});

test('Stage 6: emits gradient, glow, glass, mask, multiline <br>, and auto Google Fonts', () => {
  const src = `
page "Poster" bg(#000) color(#fff) {
  box glow(#1d75ff/70 14% 72% 65%)
  box gradient(90deg #1d75ff #000)
  box glass(14px #fff/8)
  box mask("linear-gradient(180deg, #000, transparent)")
  heading "How We" font("Krona One")
  text "Breakpoint\\nDiagnosis" font("Playfair Display, Georgia, serif")
}
`;
  const out = emitAst(parseSource(src, 'poster.rk'));

  assert.ok(out.css.includes('radial-gradient(circle at 14% 72%, rgba(29, 117, 255, 0.7) 0%, transparent 65%);'));
  assert.ok(out.css.includes('linear-gradient(90deg, #1d75ff, #000);'));
  assert.ok(out.css.includes('backdrop-filter: blur(14px);'));
  assert.ok(out.css.includes('background: rgba(255, 255, 255, 0.08);'));
  assert.ok(out.css.includes('mask-image: linear-gradient(180deg, #000, transparent);'));
  assert.ok(out.html.includes('Breakpoint<br>Diagnosis'));

  assert.ok(out.html.includes('fonts.googleapis.com/css2?family=Krona+One'));
  assert.ok(out.html.includes('family=Playfair+Display'));
  assert.ok(out.singleHtml.includes('fonts.googleapis.com/css2?family=Krona+One'));
  assert.ok(!out.html.includes('family=Georgia'));
});

test('Stage 6: universal head and script escape doors emit cleanly with 0 warnings', () => {
  const src = `
head '<meta name="description" content="Rook universal test">'
page "Universal" {
  heading "Hello"
  script "function hi() { const x = 1; console.log('rook-ready', x); } hi();"
}
`;
  const check = checkSource(src, 'universal.rk');
  assert.equal(check.ok, true);
  assert.deepEqual(check.warnings, []);

  const out = emitAst(parseSource(src, 'universal.rk'));
  assert.ok(out.html.includes('<meta name="description" content="Rook universal test">'));
  assert.ok(out.singleHtml.includes('<meta name="description" content="Rook universal test">'));
  assert.ok(!out.html.includes('<body>\n  <meta'));
  assert.ok(out.js.includes('function hi() { const x = 1;'));
  assert.ok(out.singleHtml.includes("console.log('rook-ready', x);"));
});

test('Stage 6: reactive if/else, reactive for loops, and two-way input bind() emit cleanly', () => {
  const src = `
page "Interactive" {
  state tab = "monthly"
  state query = ""
  state items = ["Alpha", "Beta"]

  input bind(query) placeholder("Filter...")
  button "Switch" on_click { tab = "yearly" }

  if tab == "monthly" {
    text "Monthly Plan"
  } else {
    text "Yearly Plan"
  }

  for item in items {
    if query == "" || item.includes(query) {
      box pad(8) {
        text "{item}"
        button "Pick" on_click { tab = item }
      }
    }
  }
}
`;
  const check = checkSource(src, 'interactive.rk');
  assert.equal(check.ok, true);
  assert.deepEqual(check.errors, []);
  assert.deepEqual(check.warnings, []);

  const out = emitAst(parseSource(src, 'interactive.rk'));
  assert.ok(out.css.includes('.rk-slot { display: contents; }'));
  assert.ok(out.html.includes('data-rk-t="if1"'));
  assert.ok(out.html.includes('data-rk-f="if1"'));
  assert.ok(out.html.includes('data-rk-for="f1"'));
  assert.ok(out.js.includes("addEventListener('input'"));
  assert.ok(out.js.includes('query = e.target.value;'));
  assert.ok(out.js.includes('if (((query == "") || item.includes(query)))'));
  assert.ok(out.js.includes('tab = item;'));
  assert.doesNotThrow(() => new Function(out.js));
});

test('Stage 6: imported files emit top-level state/fn + component Google Fonts + unquoted rgba()/border() CSS', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-mod-'));
  try {
    fs.mkdirSync(path.join(dir, 'sections'));
    fs.writeFileSync(path.join(dir, 'index.rk'), 'import "./sections/card.rk"\npage "App" {\n  Card()\n}\n');
    fs.writeFileSync(
      path.join(dir, 'sections', 'card.rk'),
      `state n = 2
fn dbl(v) { return v * 2 }
component Card() {
  box border(1 #fff/14) shadow(0 20px 60px rgba(99, 102, 241, 0.25)) transform(translateX(-50%)) {
    heading "Val: {dbl(n)}" heading_font("Plus Jakarta Sans")
  }
}
`
    );

    const out = emitProject(loadProject(path.join(dir, 'index.rk')));
    assert.ok(out.js.includes('let n = 2;'));
    assert.ok(out.js.includes('function dbl(v)'));
    assert.doesNotThrow(() => new Function(out.js));
    assert.ok(out.html.includes('family=Plus+Jakarta+Sans'));
    assert.ok(out.css.includes("'Plus Jakarta Sans', system-ui, sans-serif;"));
    assert.ok(out.css.includes('border: 1px solid rgba(255, 255, 255, 0.14);'));
    assert.ok(out.css.includes('box-shadow: 0 20px 60px rgba(99, 102, 241, 0.25);'));
    assert.ok(out.css.includes('transform: translateX(-50%);'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

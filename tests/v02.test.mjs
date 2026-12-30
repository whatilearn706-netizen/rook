import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSource } from '../src/parser.mjs';
import { loadProject } from '../src/loader.mjs';
import { checkProject, checkSource } from '../src/checker.mjs';
import { emitAst, emitProject } from '../src/emit.mjs';
import { startDevServer } from '../src/cli.mjs';

test('v0.2: isolates duplicate state names across sections and multiple component instances', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-scope-'));
  try {
    fs.mkdirSync(path.join(dir, 'sections'));
    fs.writeFileSync(
      path.join(dir, 'index.rk'),
      `import "./sections/nav.rk"\nimport "./sections/faq.rk"\npage "Scoped" {\n  Nav()\n  Faq()\n  Counter()\n  Counter()\n}\ncomponent Counter() {\n  state count = 0\n  button "{count}" on_click { count += 1 }\n}\n`
    );
    fs.writeFileSync(
      path.join(dir, 'sections', 'nav.rk'),
      `state open = false\ncomponent Nav() {\n  button "Menu" on_click { open = !open }\n}\n`
    );
    fs.writeFileSync(
      path.join(dir, 'sections', 'faq.rk'),
      `state open = true\ncomponent Faq() {\n  if open { text "FAQ Open" }\n}\n`
    );

    const bundle = loadProject(path.join(dir, 'index.rk'));
    assert.equal(checkProject(bundle).ok, true);
    const out = emitProject(bundle);

    assert.doesNotThrow(() => new Function(out.js));
    assert.ok(out.js.includes('let open = false;'));
    assert.ok(out.js.includes('let _1_open = true;'));
    assert.ok(out.js.includes('let count = 0;'));
    assert.ok(out.js.includes('let _2_count = 0;'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v0.2: supports => arrow functions, select/option/label, SVG attrs, pad(12 24), and script src()', () => {
  const src = `
script src("./fx.js")
page "Complete" pad(12 24) {
  state items = [{ id: 1, done: true }, { id: 2, done: false }]
  let doneList = items.filter(x => x.done)
  let sum = (a, b) => a + b

  label "Plan" for("planSel")
  select id("planSel") name("plan") {
    option "Pro" value("pro") selected
  }

  draw viewBox("0 0 24 24") w(24) h(24) {
    path d("M4 12 L20 12") stroke(#fff) stroke_width(2) fill("none")
  }
}
`;
  const chk = checkSource(src, 'complete.rk');
  assert.equal(chk.ok, true);
  assert.deepEqual(chk.errors, []);
  assert.deepEqual(chk.warnings, []);

  const out = emitAst(parseSource(src, 'complete.rk'));
  assert.ok(out.html.includes('<script src="./fx.js" defer></script>'));
  assert.ok(out.html.includes('<label for="planSel">Plan</label>'));
  assert.ok(out.html.includes('<select id="planSel" name="plan">'));
  assert.ok(out.html.includes('<option value="pro" selected>Pro</option>'));
  assert.ok(out.html.includes('<svg class="rk-e5" viewBox="0 0 24 24">'));
  assert.ok(out.html.includes('<path d="M4 12 L20 12" stroke="#fff" stroke-width="2" fill="none">'));
  assert.ok(out.css.includes('padding: 12px 24px;'));
  assert.ok(out.js.includes('((x) => x.done)'));
  assert.ok(out.js.includes('((a, b) => (a + b))'));
  assert.doesNotThrow(() => new Function(out.js));
});

test('v0.2: rook dev serves live auto-reloading project HTML', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-dev-'));
  let srv = null;
  try {
    fs.writeFileSync(path.join(dir, 'index.rk'), 'page "DevApp" { heading "Live Reload Ready" }\n');
    srv = await startDevServer(path.join(dir, 'index.rk'), 0);
    const res = await fetch(srv.url);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('Live Reload Ready'));
    assert.ok(html.includes('/__rook_reload'));
  } finally {
    if (srv) await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v0.3 universal: bare col/row flags, closed SVG tags, loud unknown-flag warn, and full JS syntax', () => {
  const src = `
page "UniversalV3" {
  state items = [{ id: 1, title: "A", done: false }]
  let y = new Date().getFullYear()
  let extra = { tag: "v3" }

  async fn syncAll(id) {
    try {
      const { tag } = extra
      items = items.map(t => t.id == id ? { ...t, done: !t.done } : t)
      let copy = [...items, { id, title: tag, done: true }]
      return copy?.length ?? 0
    } catch (err) {
      return -1
    }
  }

  section col gap(20) mobile { col align(stretch) } {
    draw viewBox("0 0 24 24") w(16) h(16) {
      circle cx(11) cy(11) r(7) stroke("currentColor") fill("none")
      path d("M20 20l-3.5-3.5") stroke("currentColor") fill("none")
    }
  }
}
`;
  const chk = checkSource(src, 'v3.rk');
  assert.equal(chk.ok, true);
  assert.deepEqual(chk.errors, []);
  assert.deepEqual(chk.warnings, []);

  const out = emitAst(parseSource(src, 'v3.rk'));
  assert.ok(out.css.includes('display: flex; flex-direction: column; gap: 20px;'));
  assert.ok(out.css.includes('@media (max-width: 768px)'));
  assert.ok(out.html.includes('</circle>'));
  assert.ok(out.html.includes('</path>'));
  assert.ok(out.js.includes('async function syncAll(id)'));
  assert.ok(out.js.includes('...t'));
  assert.ok(out.js.includes('new Date()'));
  assert.ok(out.js.includes('copy?.length ?? 0'));
  assert.doesNotThrow(() => new Function(out.js));

  const badBare = checkSource('page "Warn" { box mysteryFlag { text "hi" } }', 'warn.rk');
  assert.ok(badBare.warnings.some((w) => w.message.includes("Unknown bare flag 'mysteryFlag'")));
});

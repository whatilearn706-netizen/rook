import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RookSyntaxError } from '../src/lexer.mjs';
import { parseSource } from '../src/parser.mjs';
import { loadProject } from '../src/loader.mjs';

test('Stage 2: parses Studio page with state, interpolation, negative unit, hover, and on_click', () => {
  const src = `
page "Studio" bg(#09090b) color(#f5f5f7) {
  state count = 0
  col pad(12px 24px) gap(16) {
    heading "Clicks: {count}" size(48) tracking(-0.02em) upper
    button "Add +1" bg(#3b82f6) hover { bg(#2563eb) } on_click {
      count += 1
    }
  }
}
`;
  const ast = parseSource(src, 'studio.rk');
  assert.equal(ast.kind, 'Program');
  const page = ast.body[0];
  assert.equal(page.kind, 'Node');
  assert.equal(page.tag, 'page');
  assert.equal(page.text.value, 'Studio');

  const stateDecl = page.children[0];
  assert.equal(stateDecl.kind, 'State');
  assert.equal(stateDecl.name, 'count');
  assert.equal(stateDecl.init.value, 0);

  const col = page.children[1];
  const padProp = col.props.find((p) => p.name === 'pad');
  assert.deepEqual(padProp.args.map((a) => a.value), ['12px', '24px']);

  const heading = col.children[0];
  assert.equal(heading.text.kind, 'Template');
  assert.equal(heading.text.parts[0].value, 'Clicks: ');
  assert.equal(heading.text.parts[1].value.name, 'count');
  const tracking = heading.props.find((p) => p.name === 'tracking');
  assert.equal(tracking.args[0].value, '-0.02em');
  assert.ok(heading.props.find((p) => p.name === 'upper'));

  const btn = col.children[1];
  assert.equal(btn.modifiers[0].name, 'hover');
  assert.equal(btn.events[0].name, 'on_click');
  assert.equal(btn.events[0].body[0].expr.op, '+=');
});

test('Stage 2: parses style, component, conditional use, if/else, for..in, lists, and objects', () => {
  const src = `
style Card {
  pad(20)
  radius(12)
  mobile { pad(12) }
}
style ActiveCard { bg(#3b82f6) }

component ItemList(items = []) {
  let active = true
  col use(active ? ActiveCard : Card) {
    if active {
      for item in items {
        text "{item.title}"
      }
    } else {
      text "Empty"
    }
  }
}
let meta = { count: 2, tags: ["a", "b"] }
`;
  const ast = parseSource(src, 'reuse.rk');
  assert.equal(ast.body[0].kind, 'Style');
  assert.equal(ast.body[0].modifiers[0].name, 'mobile');

  const comp = ast.body[2];
  assert.equal(comp.kind, 'Component');
  assert.equal(comp.params[0].name, 'items');
  assert.equal(comp.params[0].defaultValue.kind, 'List');

  const useProp = comp.body[1].props.find((p) => p.name === 'use');
  assert.equal(useProp.args[0].kind, 'Ternary');

  const ifNode = comp.body[1].children[0];
  assert.equal(ifNode.kind, 'If');
  assert.equal(ifNode.consequent[0].kind, 'For');
  assert.equal(ifNode.alternate[0].tag, 'text');

  const meta = ast.body[3];
  assert.equal(meta.init.kind, 'Object');
  assert.equal(meta.init.entries[1].value.kind, 'List');
});

test('Stage 2: loads modular imports and catches missing/circular files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-loader-'));
  try {
    fs.mkdirSync(path.join(dir, 'sections'));
    fs.writeFileSync(
      path.join(dir, 'index.rk'),
      `import "./sections/hero.rk"\nimport "./sections/features"\npage "Site" {\n  Hero()\n  Features()\n}\n`
    );
    fs.writeFileSync(
      path.join(dir, 'sections', 'hero.rk'),
      `component Hero() { section bg(#09090b) { heading "Hello" } }\n`
    );
    fs.writeFileSync(
      path.join(dir, 'sections', 'features.rk'),
      `style Box { pad(16) }\ncomponent Features() { grid cols(3) { box use(Box) { text "Fast" } } }\n`
    );

    const bundle = loadProject(path.join(dir, 'index.rk'));
    assert.equal(bundle.files.length, 3);
    assert.ok(bundle.components.Hero);
    assert.ok(bundle.components.Features);
    assert.ok(bundle.styles.Box);

    fs.writeFileSync(path.join(dir, 'bad-import.rk'), `import "./missing.rk"\n`);
    assert.throws(
      () => loadProject(path.join(dir, 'bad-import.rk')),
      (err) => err instanceof RookSyntaxError && err.message.includes('not found')
    );

    fs.writeFileSync(path.join(dir, 'a.rk'), `import "./b.rk"\n`);
    fs.writeFileSync(path.join(dir, 'b.rk'), `import "./a.rk"\n`);
    assert.throws(
      () => loadProject(path.join(dir, 'a.rk')),
      (err) => err instanceof RookSyntaxError && err.message.includes('Circular import')
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Stage 2: reports clear line:col errors on invalid syntax', () => {
  assert.throws(
    () => parseSource('page "Studio" {\n  col { text "hi"\n', 'unclosed.rk'),
    (err) => err instanceof RookSyntaxError && err.message.includes("Expected '}'")
  );
  assert.throws(
    () => parseSource('for item items { text "hi" }', 'badfor.rk'),
    (err) => err instanceof RookSyntaxError && err.message.includes("Expected 'in'")
  );
});

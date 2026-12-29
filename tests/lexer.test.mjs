import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tokenize, RookSyntaxError } from '../src/lexer.mjs';
import { countTokens, compareTokens } from '../src/tokens.mjs';

test('Stage 1: tokenizes Rook Studio syntax cleanly (#hex, units, interpolation strings, ops)', () => {
  const src = `
// Hero studio card
page "Studio" bg(#09090b) color(#f5f5f7) {
  state count = 0

  col pad(12px 24px) pad_left(24) gap(16) {
    heading "Clicks: {count}" size(48)
    button "Add +1" bg(#3b82f6) radius(999) on_click {
      count += 1
    }
  }
}
`;
  const toks = tokenize(src, 'studio.rk');
  assert.equal(toks[0].type, 'IDENT');
  assert.equal(toks[0].value, 'page');
  assert.equal(toks[1].type, 'STRING');
  assert.equal(toks[1].value, 'Studio');

  const colors = toks.filter((t) => t.type === 'COLOR').map((t) => t.value);
  assert.deepEqual(colors, ['#09090b', '#f5f5f7', '#3b82f6']);

  const units = toks.filter((t) => t.type === 'UNIT').map((t) => t.value);
  assert.deepEqual(units, ['12px', '24px']);

  const plusEq = toks.find((t) => t.type === 'OP' && t.value === '+=');
  assert.ok(plusEq);
  assert.equal(toks[toks.length - 1].type, 'EOF');
});

test('Stage 1: reports exact line:col on invalid hex or unclosed string', () => {
  assert.throws(
    () => tokenize('page "Studio" {\n  text "oops\n}', 'bad.rk'),
    (err) => err instanceof RookSyntaxError && err.line === 2 && err.col === 8
  );
  assert.throws(
    () => tokenize('box bg(#12)', 'bad.rk'),
    (err) => err instanceof RookSyntaxError && err.message.includes('Invalid hex color')
  );
});

test('Stage 1: SPEC.md stays compact (~600 tokens) and token calculator measures real savings', () => {
  const spec = fs.readFileSync(new URL('../SPEC.md', import.meta.url), 'utf8');
  const specStats = countTokens(spec);
  assert.ok(specStats.tokens < 750, `Expected compact SPEC.md <750 tokens, got ${specStats.tokens}`);

  const rkSnippet = `
page "Studio" bg(#09090b) color(#f5f5f7) {
  state count = 0
  col pad(24) gap(16) {
    heading "Clicks: {count}" size(48)
    button "Add +1" pad(12px 24px) bg(#3b82f6) radius(999) on_click { count += 1 }
  }
}`;

  const reactEquivalent = `
import React, { useState } from 'react';
export default function Studio() {
  const [count, setCount] = useState(0);
  return (
    <main className="min-h-screen bg-[#09090b] text-[#f5f5f7] p-6 flex flex-col gap-4">
      <h1 className="text-5xl font-bold m-0">Clicks: {count}</h1>
      <button
        type="button"
        onClick={() => setCount((c) => c + 1)}
        className="px-6 py-3 bg-[#3b82f6] rounded-full w-fit cursor-pointer"
      >
        Add +1
      </button>
    </main>
  );
}`;

  const cmp = compareTokens(rkSnippet, reactEquivalent);
  assert.ok(cmp.codeTokensSavedPct >= 30, `Expected >=30% token savings, got ${cmp.codeTokensSavedPct}%`);
  assert.ok(cmp.linesSavedPct >= 40, `Expected >=40% line savings, got ${cmp.linesSavedPct}%`);
});

test('Stage 1: handles single quotes, leading-dot decimals, block comments, extra CSS units, %, and ; hint', () => {
  const src = `
/* Hero section
   with multi-line comment */
box opacity(.5) w(100svw) h(100lvh) pad(2cqmin) rotate(.25turn) {
  text 'Hello'
  state rem = idx % 2
}
`;
  const toks = tokenize(src, 'edges.rk');

  const nums = toks.filter((t) => t.type === 'NUMBER').map((t) => t.value);
  assert.deepEqual(nums, [0.5, 2]);

  const units = toks.filter((t) => t.type === 'UNIT').map((t) => t.value);
  assert.deepEqual(units, ['100svw', '100lvh', '2cqmin', '0.25turn']);

  const strings = toks.filter((t) => t.type === 'STRING').map((t) => t.value);
  assert.deepEqual(strings, ['Hello']);

  assert.ok(toks.find((t) => t.type === 'OP' && t.value === '%'));

  assert.throws(
    () => tokenize('box { text "hi"; }', 'semi.rk'),
    (err) => err instanceof RookSyntaxError && err.hint.includes('semicolons')
  );
  assert.throws(
    () => tokenize('/* unclosed comment', 'comment.rk'),
    (err) => err instanceof RookSyntaxError && err.message.includes('Unclosed block comment')
  );
});

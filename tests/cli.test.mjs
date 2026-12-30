import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli, compileSnippet, startPlaygroundServer } from '../src/cli.mjs';

test('Stage 5: CLI init, check, build, and tokens work end-to-end', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-cli-'));
  try {
    assert.equal(await runCli(['init', dir]), 0);
    assert.ok(fs.existsSync(path.join(dir, 'index.rk')));
    assert.ok(fs.existsSync(path.join(dir, 'sections', 'hero.rk')));
    assert.ok(fs.existsSync(path.join(dir, 'SPEC.md')));
    assert.ok(fs.existsSync(path.join(dir, 'AGENTS.md')));
    assert.ok(fs.existsSync(path.join(dir, '.cursorrules')));

    assert.equal(await runCli(['check', path.join(dir, 'index.rk')]), 0);

    const outDir = path.join(dir, 'dist');
    assert.equal(await runCli(['build', path.join(dir, 'index.rk'), '--out', outDir]), 0);
    assert.ok(fs.existsSync(path.join(outDir, 'index.html')));
    assert.ok(fs.existsSync(path.join(outDir, 'style.css')));
    assert.ok(fs.existsSync(path.join(outDir, 'app.js')));

    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
    assert.ok(html.includes('Built with Rook'));

    assert.equal(await runCli(['tokens', path.join(dir, 'index.rk')]), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Stage 5: playground compileSnippet returns live preview, diagnostics, and token stats', () => {
  const good = compileSnippet('page "Demo" { heading "Hi" }');
  assert.equal(good.ok, true);
  assert.ok(good.singleHtml.includes('<title>Demo</title>'));
  assert.ok(good.stats.rook.tokens > 0);
  assert.ok(good.stats.baseline.tokens > good.stats.rook.tokens);

  const bad = compileSnippet('page "Oops" { text "unclosed');
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 1);
  assert.ok(bad.errors[0].line >= 1);
});

test('Stage 5: playground HTTP server serves HTML and /api/compile cleanly', async () => {
  const { server, url } = await startPlaygroundServer(0);
  try {
    const pageRes = await fetch(url);
    assert.equal(pageRes.status, 200);
    const pageHtml = await pageRes.text();
    assert.ok(pageHtml.includes('Rook<span>.rk</span> Playground'));

    const apiRes = await fetch(`${url}/api/compile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'page "Live" { button "Go" }' }),
    });
    assert.equal(apiRes.status, 200);
    const json = await apiRes.json();
    assert.equal(json.ok, true);
    assert.ok(json.singleHtml.includes('<button'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

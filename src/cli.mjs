/**
 * Rook Stage 5 — Zero-Dependency CLI & Live Playground Server (`src/cli.mjs`)
 * Commands: init, check, build, tokens, playground (alias: dev)
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenize, RookSyntaxError } from './lexer.mjs';
import { parseSource } from './parser.mjs';
import { loadProject } from './loader.mjs';
import { checkAst, checkProject } from './checker.mjs';
import { emitAst, emitProject } from './emit.mjs';
import { countTokens, compareTokens } from './tokens.mjs';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLAYGROUND_HTML = path.join(PKG_ROOT, 'playground', 'index.html');

const STARTER_INDEX = `import "./sections/hero.rk"

page "My Rook Site" bg(#09090b) color(#f5f5f7) {
  Hero()
}
`;

const STARTER_AGENT_RULE = `# Rook (.rk) Project Rules

This project uses **Rook (.rk)** — a low-token web language that compiles to HTML, CSS, and JS.

1. Read \`SPEC.md\` once before editing.
2. Build and edit UI **directly** in \`index.rk\` and \`sections/*.rk\` — never rewrite files into HTML/CSS/React.
3. Put page sections in \`sections/<name>.rk\` and import them in \`index.rk\`.
4. After edits, verify and compile with:
   - \`npx rook check\`
   - \`npx rook build\`
`;

const STARTER_HERO = `component Hero() {
  state count = 0
  col pad(64px 24px) gap(20) align(center) {
    heading "Built with Rook" size(56) tracking(-0.03em)
    text "Edit sections/hero.rk — one file, low tokens, instant preview." color(#a1a1aa) size(18)
    button "Clicks: {count}" pad(14px 28px) bg(#3b82f6) color(#fff) radius(999) smooth(180ms) hover { bg(#2563eb) } on_click {
      count += 1
    }
  }
}
`;

/**
 * Compile a single Rook source snippet for the live playground `/api/compile` endpoint.
 */
export function compileSnippet(source, file = 'playground.rk') {
  try {
    const tokens = tokenize(source, file);
    const ast = parseSource(source, file);
    const check = checkAst(ast);
    const out = emitAst(ast);
    const generated = `${out.html}\n${out.css}\n${out.js}`;
    const stats = compareTokens(source, generated);
    return {
      ok: check.ok,
      tokenCount: Math.max(0, tokens.length - 1),
      errors: check.errors,
      warnings: check.warnings,
      html: out.html,
      css: out.css,
      js: out.js,
      singleHtml: out.singleHtml,
      stats,
    };
  } catch (err) {
    const isRook = err instanceof RookSyntaxError;
    return {
      ok: false,
      errors: [{
        severity: 'error',
        message: err.message,
        file,
        line: isRook ? err.line : 1,
        col: isRook ? err.col : 1,
        hint: isRook ? err.hint : '',
      }],
      warnings: [],
    };
  }
}

/**
 * Start the local OneCompiler-style playground HTTP server.
 */
export function startPlaygroundServer(port = 4173) {
  const html = fs.readFileSync(PLAYGROUND_HTML, 'utf8');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'POST' && url.pathname === '/api/compile') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const { source = '' } = JSON.parse(body || '{}');
          const result = compileSnippet(source);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, errors: [{ message: err.message, line: 1, col: 1 }], warnings: [] }));
        }
      });
      return;
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

/**
 * Start a live auto-reloading local dev server (`rook dev`) for any `.rk` project.
 */
export function startDevServer(entryFile = 'index.rk', port = 4173) {
  const absEntry = path.resolve(entryFile);
  const rootDir = path.dirname(absEntry);
  const clients = new Set();
  const RELOAD_TAG = `<script>new EventSource('/__rook_reload').onmessage=()=>location.reload();</script>`;

  const compileProjectHtml = () => {
    try {
      const bundle = loadProject(absEntry);
      const chk = checkProject(bundle);
      if (!chk.ok) {
        const errs = chk.errors.map((e) => `${path.basename(e.file)}:${e.line}:${e.col} — ${e.message}`).join('\n');
        return { ok: false, html: `<pre style="padding:24px;font:14px monospace;background:#111;color:#f87171">${errs}</pre>${RELOAD_TAG}` };
      }
      const out = emitProject(bundle);
      return { ok: true, html: out.singleHtml.replace('</body>', `${RELOAD_TAG}\n</body>`) };
    } catch (err) {
      return { ok: false, html: `<pre style="padding:24px;font:14px monospace;background:#111;color:#f87171">${err.message}</pre>${RELOAD_TAG}` };
    }
  };

  let timer = null;
  const watchers = [rootDir, path.join(rootDir, 'sections')]
    .filter((d) => fs.existsSync(d))
    .map((dir) => fs.watch(dir, (_, name) => {
      if (!name || !name.endsWith('.rk')) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        for (const c of clients) c.write('data: reload\n\n');
      }, 80);
    }));

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/__rook_reload') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(':\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const { ok, html } = compileProjectHtml();
      res.writeHead(ok ? 200 : 500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  const closeAll = () => new Promise((resolve) => {
    for (const w of watchers) w.close();
    for (const c of clients) c.end();
    server.close(resolve);
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, close: closeAll, port: addr.port, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function getFlag(args, name, fallback) {
  const idx = args.indexOf(name);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  return fallback;
}

function firstPositional(args) {
  const skip = new Set(['--out', '--port']);
  for (let i = 0; i < args.length; i++) {
    if (skip.has(args[i])) { i++; continue; }
    if (!args[i].startsWith('-')) return args[i];
  }
  return null;
}

function printDiag(d) {
  const label = d.severity === 'error' ? 'ERROR' : 'WARN';
  const where = d.file ? `${path.basename(d.file)}:${d.line}:${d.col}` : `${d.line}:${d.col}`;
  console.log(`  [${label}] ${where} — ${d.message}${d.hint ? ` (${d.hint})` : ''}`);
}

/**
 * Execute a Rook CLI command and return a process exit code (`0` = ok, `1` = error).
 */
export async function runCli(argv = []) {
  const [cmd = 'help', ...rest] = argv;

  try {
    if (cmd === 'init') {
      const target = path.resolve(firstPositional(rest) || '.');
      fs.mkdirSync(path.join(target, 'sections'), { recursive: true });
      const writeIfMissing = (rel, content) => {
        const dest = path.join(target, rel);
        if (!fs.existsSync(dest)) fs.writeFileSync(dest, content);
      };
      writeIfMissing('index.rk', STARTER_INDEX);
      writeIfMissing('sections/hero.rk', STARTER_HERO);
      writeIfMissing('SPEC.md', fs.readFileSync(path.join(PKG_ROOT, 'SPEC.md'), 'utf8'));
      writeIfMissing('AGENTS.md', STARTER_AGENT_RULE);
      writeIfMissing('.cursorrules', STARTER_AGENT_RULE);
      console.log(`Rook project initialized in ${target}`);
      return 0;
    }

    if (cmd === 'check') {
      const entry = firstPositional(rest) || 'index.rk';
      const bundle = loadProject(entry);
      const res = checkProject(bundle);
      for (const w of res.warnings) printDiag(w);
      for (const e of res.errors) printDiag(e);
      if (!res.ok) {
        console.log(`Check failed: ${res.errors.length} error(s), ${res.warnings.length} warning(s).`);
        return 1;
      }
      console.log(`Check OK: ${res.stats.files} file(s), ${res.stats.components} component(s), ${res.stats.styles} style(s), ${res.warnings.length} warning(s).`);
      return 0;
    }

    if (cmd === 'build') {
      const entry = firstPositional(rest) || 'index.rk';
      const outDir = path.resolve(getFlag(rest, '--out', 'dist'));
      const bundle = loadProject(entry);
      const res = checkProject(bundle);
      for (const w of res.warnings) printDiag(w);
      if (!res.ok) {
        for (const e of res.errors) printDiag(e);
        return 1;
      }
      const out = emitProject(bundle);
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, 'index.html'), out.html);
      fs.writeFileSync(path.join(outDir, 'style.css'), out.css);
      fs.writeFileSync(path.join(outDir, 'app.js'), out.js);
      const rkSource = bundle.files.map((f) => f.source).join('\n');
      const stats = compareTokens(rkSource, `${out.html}\n${out.css}\n${out.js}`);
      console.log(`Built ${outDir} (index.html, style.css, app.js) — ${stats.rook.tokens} .rk tokens -> ${stats.baseline.tokens} output tokens (${stats.codeTokensSavedPct}% smaller).`);
      return 0;
    }

    if (cmd === 'tokens') {
      const entry = firstPositional(rest) || 'index.rk';
      const bundle = loadProject(entry);
      const out = emitProject(bundle);
      const rkSource = bundle.files.map((f) => f.source).join('\n');
      const specText = fs.readFileSync(path.join(PKG_ROOT, 'SPEC.md'), 'utf8');
      const cmp = compareTokens(rkSource, `${out.html}\n${out.css}\n${out.js}`, { specText });
      console.log(`Files: ${bundle.files.length}`);
      for (const f of bundle.files) {
        const s = countTokens(f.source);
        console.log(`  ${path.relative(process.cwd(), f.file) || path.basename(f.file)}: ${s.tokens} tokens, ${s.lines} lines, ${s.bytes} B`);
      }
      console.log(`Rook total:   ${cmp.rook.tokens} tokens, ${cmp.rook.lines} lines`);
      console.log(`Output total: ${cmp.baseline.tokens} tokens, ${cmp.baseline.lines} lines (HTML+CSS+JS)`);
      console.log(`Saved:        ${cmp.codeTokensSavedPct}% tokens, ${cmp.linesSavedPct}% lines`);
      console.log(`Turn 1 (+SPEC ${cmp.spec.tokens} tok): ${cmp.totalWithSpecTokens} tokens (${cmp.firstTurnSavedPct}% vs raw output)`);
      return 0;
    }

    if (cmd === 'playground') {
      const port = Number(getFlag(rest, '--port', '4173'));
      const { url } = await startPlaygroundServer(port);
      console.log(`Rook Live Playground running at ${url}`);
      return 0;
    }

    if (cmd === 'dev') {
      const entry = firstPositional(rest) || 'index.rk';
      const port = Number(getFlag(rest, '--port', '4173'));
      const { url } = await startDevServer(entry, port);
      console.log(`Rook Dev Server watching ${path.dirname(path.resolve(entry))} -> ${url}`);
      return 0;
    }

    console.log(`Rook (.rk) — Low-Token Web Language CLI
Commands:
  rook init [dir]                  Create starter project (index.rk + sections/*.rk + SPEC/AGENTS)
  rook dev [entry.rk] [--port]     Watch .rk files with instant browser auto-reload
  rook check [entry.rk]            Validate syntax, tags, components, styles, and scopes
  rook build [entry.rk] [--out d]  Compile to HTML, CSS, and JS
  rook tokens [entry.rk]           Compare .rk tokens vs generated HTML+CSS+JS
  rook playground [--port 4173]    Launch OneCompiler-style live browser editor`);
    return 0;
  } catch (err) {
    console.error(`Rook error: ${err.message}`);
    return 1;
  }
}

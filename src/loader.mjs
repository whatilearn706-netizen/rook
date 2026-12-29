/**
 * Rook Stage 2 — Multi-File Module Loader (`src/loader.mjs`)
 * Resolves `import "./sections/hero.rk"` trees with caching and cycle detection.
 */
import fs from 'node:fs';
import path from 'node:path';
import { RookSyntaxError } from './lexer.mjs';
import { parseSource } from './parser.mjs';

/**
 * Load a Rook entry file and recursively resolve all imported `.rk` files.
 */
export function loadProject(entryFile) {
  const absEntry = path.resolve(entryFile);
  if (!fs.existsSync(absEntry)) {
    throw new RookSyntaxError(`Entry file not found: ${entryFile}`, 1, 1);
  }

  const cache = new Map();
  const visiting = [];
  const components = new Map();
  const styles = new Map();
  const imports = [];

  const loadFile = (filePath, fromFile = null, line = 1, col = 1) => {
    const resolved = resolveRkPath(filePath, fromFile);
    if (!fs.existsSync(resolved)) {
      const where = fromFile ? ` (imported from ${path.basename(fromFile)})` : '';
      throw new RookSyntaxError(`Imported file not found: ${filePath}${where}`, line, col);
    }

    const cycleIdx = visiting.indexOf(resolved);
    if (cycleIdx !== -1) {
      const chain = [...visiting.slice(cycleIdx), resolved].map((p) => path.basename(p)).join(' -> ');
      throw new RookSyntaxError(`Circular import detected: ${chain}`, line, col);
    }

    if (cache.has(resolved)) return cache.get(resolved);

    visiting.push(resolved);
    const source = fs.readFileSync(resolved, 'utf8');
    const ast = parseSource(source, resolved);

    const fileImports = [];
    for (const stmt of ast.body) {
      if (stmt.kind === 'Import') {
        const dep = loadFile(stmt.path, resolved, stmt.line, stmt.col);
        fileImports.push(dep.file);
        imports.push({ from: resolved, to: dep.file, raw: stmt.path });
      } else if (stmt.kind === 'Component') {
        components.set(stmt.name, { ...stmt, file: resolved });
      } else if (stmt.kind === 'Style') {
        styles.set(stmt.name, { ...stmt, file: resolved });
      }
    }

    visiting.pop();
    const record = { file: resolved, source, ast, imports: fileImports };
    cache.set(resolved, record);
    return record;
  };

  const entryRecord = loadFile(absEntry);
  return {
    entry: absEntry,
    files: Array.from(cache.values()),
    ast: entryRecord.ast,
    imports,
    components: Object.fromEntries(components),
    styles: Object.fromEntries(styles),
  };
}

function resolveRkPath(target, fromFile) {
  const base = fromFile ? path.dirname(fromFile) : process.cwd();
  const candidate = path.resolve(base, target);
  if (path.extname(candidate)) return candidate;
  if (fs.existsSync(`${candidate}.rk`)) return `${candidate}.rk`;
  return candidate;
}

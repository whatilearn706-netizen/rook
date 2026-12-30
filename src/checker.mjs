/**
 * Rook Stage 3 — Semantic Checker (`src/checker.mjs`)
 * Validates tags, components, styles, variables, and catches common AI slip-ups.
 */
import { parseSource } from './parser.mjs';
import { BARE_FLAGS, HTML_ATTRS, SVG_ATTRS, SVG_TAGS } from './css.mjs';

export const KNOWN_TAGS = new Set([
  'page', 'col', 'row', 'grid', 'layer', 'box', 'section', 'nav', 'header', 'footer',
  'aside', 'article', 'main', 'form', 'divider', 'spacer', 'br', 'heading', 'text', 'span',
  'strong', 'em', 'code', 'pre', 'ul', 'ol', 'li', 'image', 'video', 'audio',
  'button', 'link', 'input', 'textarea', 'select', 'option', 'label',
  'draw', 'svg', 'canvas', 'g', 'path', 'circle', 'rect', 'line', 'polygon', 'polyline', 'ellipse',
  'head', 'script',
]);

const BUILTIN_GLOBALS = new Set([
  'window', 'document', 'console', 'Math', 'Number', 'String', 'Boolean',
  'Array', 'Object', 'JSON', 'Date', 'URL', 'fetch', 'setTimeout',
  'setInterval', 'event', 'e', 'pin_p', 'true', 'false', 'null',
]);

const TAG_HINTS = {
  div: "Use 'box', 'col', or 'row' instead of 'div'",
  h1: "Use 'heading' instead of 'h1'",
  h2: "Use 'heading' instead of 'h2'",
  h3: "Use 'heading' instead of 'h3'",
  p: "Use 'text' instead of 'p'",
  img: "Use 'image' instead of 'img'",
  a: "Use 'link' instead of 'a'",
};

const PROP_HINTS = {
  className: "Use 'use(StyleName)' or Rook props instead of 'className'",
  class: "Use 'use(StyleName)' or Rook props instead of 'class'",
  onClick: "Use 'on_click' instead of 'onClick'",
  onChange: "Use 'on_input' or 'on_change' instead of 'onChange'",
  onSubmit: "Use 'on_submit' instead of 'onSubmit'",
  fontSize: "Use 'size(...)' instead of 'fontSize'",
  borderRadius: "Use 'radius(...)' instead of 'borderRadius'",
  backgroundColor: "Use 'bg(...)' instead of 'backgroundColor'",
};

/**
 * Convenience wrapper: parse raw `.rk` text and run all semantic checks.
 */
export function checkSource(source, file = 'index.rk') {
  return checkAst(parseSource(source, file));
}

/**
 * Check a single parsed `Program` AST (used by tests and the live playground).
 */
export function checkAst(ast, { components = null, styles = null } = {}) {
  const compMap = new Map(Object.entries(components || {}));
  const styleMap = new Map(Object.entries(styles || {}));
  return runChecker([{ file: ast.file || 'index.rk', ast }], compMap, styleMap);
}

/**
 * Check a multi-file project bundle returned by `loadProject()`.
 */
export function checkProject(bundle) {
  const compMap = new Map(Object.entries(bundle.components || {}));
  const styleMap = new Map(Object.entries(bundle.styles || {}));
  const files = bundle.files || [{ file: bundle.entry, ast: bundle.ast }];
  return runChecker(files, compMap, styleMap);
}

function runChecker(files, compMap, styleMap) {
  const errors = [];
  const warnings = [];
  const rootScope = new Set(BUILTIN_GLOBALS);
  const seenStyles = new Map();
  const seenComps = new Map();

  const addError = (msg, file, line = 1, col = 1, hint = '') => {
    errors.push({ severity: 'error', message: msg, file, line, col, hint });
  };
  const addWarn = (msg, file, line = 1, col = 1, hint = '') => {
    warnings.push({ severity: 'warning', message: msg, file, line, col, hint });
  };

  // Pass 1: Collect top-level declarations across all files (supports forward refs).
  for (const rec of files) {
    for (const stmt of rec.ast.body) {
      if (stmt.kind === 'Style') {
        if (seenStyles.has(stmt.name)) {
          addError(`Duplicate style '${stmt.name}'`, rec.file, stmt.line, stmt.col, 'Rename one of the style blocks');
        } else {
          seenStyles.set(stmt.name, rec.file);
          if (!styleMap.has(stmt.name)) styleMap.set(stmt.name, stmt);
        }
      } else if (stmt.kind === 'Component') {
        if (seenComps.has(stmt.name)) {
          addError(`Duplicate component '${stmt.name}'`, rec.file, stmt.line, stmt.col, 'Rename one of the components');
        } else {
          seenComps.set(stmt.name, rec.file);
          if (!compMap.has(stmt.name)) compMap.set(stmt.name, stmt);
        }
        rootScope.add(stmt.name);
      } else if (stmt.kind === 'State' || stmt.kind === 'Let' || stmt.kind === 'Fn') {
        rootScope.add(stmt.name);
      }
    }
  }

  // Pass 2: Validate every file body with nested lexical scopes.
  const checkUseExpr = (expr, file, scope) => {
    if (!expr) return;
    if (expr.kind === 'Ident') {
      if (!styleMap.has(expr.name)) {
        addError(`Unknown style '${expr.name}' in use(...)`, file, expr.line, expr.col, `Define \`style ${expr.name} { ... }\` first`);
      }
    } else if (expr.kind === 'Ternary') {
      checkExpr(expr.test, file, scope);
      checkUseExpr(expr.consequent, file, scope);
      checkUseExpr(expr.alternate, file, scope);
    }
  };

  const checkExpr = (expr, file, scope) => {
    if (!expr) return;
    switch (expr.kind) {
      case 'Ident':
        if (!scope.has(expr.name)) {
          addError(`Undefined variable '${expr.name}'`, file, expr.line, expr.col, `Declare it with \`state ${expr.name} = ...\` or \`let ${expr.name} = ...\``);
        }
        break;
      case 'Template':
        for (const p of expr.parts) {
          if (p.kind === 'expr') checkExpr(p.value, file, scope);
        }
        break;
      case 'Assign':
        checkExpr(expr.left, file, scope);
        checkExpr(expr.right, file, scope);
        break;
      case 'Binary':
        checkExpr(expr.left, file, scope);
        checkExpr(expr.right, file, scope);
        break;
      case 'Unary':
      case 'Postfix':
      case 'Spread':
        checkExpr(expr.arg, file, scope);
        break;
      case 'New':
        checkExpr(expr.target, file, scope);
        break;
      case 'Ternary':
        checkExpr(expr.test, file, scope);
        checkExpr(expr.consequent, file, scope);
        checkExpr(expr.alternate, file, scope);
        break;
      case 'Member':
        checkExpr(expr.object, file, scope);
        break;
      case 'Index':
        checkExpr(expr.object, file, scope);
        checkExpr(expr.index, file, scope);
        break;
      case 'Call':
        checkExpr(expr.callee, file, scope);
        for (const a of expr.args) checkExpr(a, file, scope);
        break;
      case 'List':
        for (const item of expr.items) checkExpr(item, file, scope);
        break;
      case 'Object':
        for (const entry of expr.entries) checkExpr(entry.value, file, scope);
        break;
      case 'Arrow': {
        const inner = new Set(scope);
        for (const p of expr.params) inner.add(p);
        checkExpr(expr.body, file, inner);
        break;
      }
      default:
        break;
    }
  };

  const checkProps = (props, modifiers, file, scope, tag = '') => {
    for (const p of props) {
      if (PROP_HINTS[p.name]) {
        addWarn(`Non-Rook prop '${p.name}'`, file, p.line, p.col, PROP_HINTS[p.name]);
      }
      if (p.args.length === 0 && !BARE_FLAGS[p.name] && !HTML_ATTRS.has(p.name) && p.name !== 'curtain' && !(SVG_TAGS.has(tag) && SVG_ATTRS.has(p.name))) {
        addWarn(`Unknown bare flag '${p.name}'`, file, p.line, p.col, `Pass a value like ${p.name}(...) or use css("...")`);
      }
      if (p.name === 'use') {
        for (const a of p.args) checkUseExpr(a, file, scope);
      } else if (p.name === 'bind' && p.args[0]) {
        checkExpr(p.args[0], file, scope);
      }
    }
    for (const m of modifiers) {
      checkProps(m.props, m.modifiers, file, scope, tag);
    }
  };

  const precollectScope = (stmts, parentScope) => {
    const scope = new Set(parentScope);
    for (const s of stmts) {
      if (s.kind === 'State' || s.kind === 'Let' || s.kind === 'Fn') scope.add(s.name);
    }
    return scope;
  };

  const checkStmtList = (stmts, file, parentScope) => {
    const scope = precollectScope(stmts, parentScope);
    for (const stmt of stmts) checkStmt(stmt, file, scope);
  };

  const checkStmt = (stmt, file, scope) => {
    switch (stmt.kind) {
      case 'Import':
        break;
      case 'Style':
        checkProps(stmt.props, stmt.modifiers, file, scope);
        break;
      case 'State':
      case 'Let':
        checkExpr(stmt.init, file, scope);
        scope.add(stmt.name);
        break;
      case 'Fn': {
        const fnScope = new Set(scope);
        for (const p of stmt.params) {
          if (p.defaultValue) checkExpr(p.defaultValue, file, scope);
          fnScope.add(p.name);
        }
        checkStmtList(stmt.body, file, fnScope);
        break;
      }
      case 'Component': {
        const compScope = new Set(scope);
        for (const p of stmt.params) {
          if (p.defaultValue) checkExpr(p.defaultValue, file, scope);
          compScope.add(p.name);
        }
        checkStmtList(stmt.body, file, compScope);
        break;
      }
      case 'If':
        checkExpr(stmt.test, file, scope);
        checkStmtList(stmt.consequent, file, scope);
        if (stmt.alternate) checkStmtList(stmt.alternate, file, scope);
        break;
      case 'For': {
        checkExpr(stmt.iterable, file, scope);
        const loopScope = new Set(scope);
        loopScope.add(stmt.item);
        checkStmtList(stmt.body, file, loopScope);
        break;
      }
      case 'Return':
        checkExpr(stmt.value, file, scope);
        break;
      case 'ExprStmt':
        checkExpr(stmt.expr, file, scope);
        break;
      case 'RawJs':
        break;
      case 'Node': {
        if (stmt.isComponent) {
          if (!compMap.has(stmt.tag)) {
            addError(`Unknown component '${stmt.tag}'`, file, stmt.line, stmt.col, `Define \`component ${stmt.tag}() { ... }\` or import its file`);
          }
          for (const a of stmt.args) checkExpr(a, file, scope);
        } else if (!KNOWN_TAGS.has(stmt.tag)) {
          const hint = TAG_HINTS[stmt.tag] || 'Check SPEC.md for valid Rook element tags';
          addWarn(`Unknown element tag '${stmt.tag}'`, file, stmt.line, stmt.col, hint);
        }
        if (stmt.text && stmt.text.kind === 'Template') checkExpr(stmt.text, file, scope);
        checkProps(stmt.props, stmt.modifiers, file, scope, stmt.tag);
        for (const ev of stmt.events) {
          if (PROP_HINTS[ev.name]) {
            addWarn(`Non-Rook event '${ev.name}'`, file, ev.line, ev.col, PROP_HINTS[ev.name]);
          }
          checkStmtList(ev.body, file, scope);
        }
        checkStmtList(stmt.children, file, scope);
        break;
      }
      default:
        break;
    }
  };

  for (const rec of files) {
    checkStmtList(rec.ast.body, rec.file, rootScope);
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: { files: files.length, components: compMap.size, styles: styleMap.size },
  };
}

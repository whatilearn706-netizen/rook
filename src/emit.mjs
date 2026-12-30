/**
 * Rook Stage 4 — HTML / CSS / JS Emitter (`src/emit.mjs`)
 * Compiles a checked Rook AST or project bundle into real browser code.
 */
import { BASE_CSS, HTML_ATTRS, SVG_ATTRS, SVG_TAGS, isCssProp, emitRuleSet } from './css.mjs';
import {
  escapeHtml, escapeText, exprToJs, stmtToJs, templateToJs,
  exprUsesAny, compileDynamicFor, remapStmt,
} from './runtime.mjs';

const HTML_TAGS = {
  page: { tag: 'main', cls: '' },
  col: { tag: 'div', cls: 'rk-col' },
  row: { tag: 'div', cls: 'rk-row' },
  grid: { tag: 'div', cls: 'rk-grid' },
  layer: { tag: 'div', cls: 'rk-layer' },
  box: { tag: 'div', cls: '' },
  section: { tag: 'section', cls: '' },
  nav: { tag: 'nav', cls: '' },
  header: { tag: 'header', cls: '' },
  footer: { tag: 'footer', cls: '' },
  aside: { tag: 'aside', cls: '' },
  article: { tag: 'article', cls: '' },
  main: { tag: 'main', cls: '' },
  form: { tag: 'form', cls: '' },
  divider: { tag: 'hr', cls: '', void: true },
  spacer: { tag: 'div', cls: 'rk-spacer' },
  br: { tag: 'br', cls: '', void: true },
  heading: { tag: 'h1', cls: '' },
  text: { tag: 'p', cls: '' },
  span: { tag: 'span', cls: '' },
  strong: { tag: 'strong', cls: '' },
  em: { tag: 'em', cls: '' },
  code: { tag: 'code', cls: '' },
  pre: { tag: 'pre', cls: '' },
  ul: { tag: 'ul', cls: '' },
  ol: { tag: 'ol', cls: '' },
  li: { tag: 'li', cls: '' },
  image: { tag: 'img', cls: '', void: true },
  video: { tag: 'video', cls: '' },
  audio: { tag: 'audio', cls: '' },
  button: { tag: 'button', cls: '', attrs: 'type="button"' },
  link: { tag: 'a', cls: '' },
  input: { tag: 'input', cls: '', void: true },
  textarea: { tag: 'textarea', cls: '' },
  select: { tag: 'select', cls: '' },
  option: { tag: 'option', cls: '' },
  label: { tag: 'label', cls: '' },
  draw: { tag: 'svg', cls: '' },
  svg: { tag: 'svg', cls: '' },
  g: { tag: 'g', cls: '' },
  canvas: { tag: 'canvas', cls: '' },
  path: { tag: 'path', cls: '' },
  circle: { tag: 'circle', cls: '' },
  rect: { tag: 'rect', cls: '' },
  line: { tag: 'line', cls: '' },
  polygon: { tag: 'polygon', cls: '' },
  polyline: { tag: 'polyline', cls: '' },
  ellipse: { tag: 'ellipse', cls: '' },
};

const EVENT_DOM = {
  on_click: 'click',
  on_input: 'input',
  on_submit: 'submit',
  on_move: 'mousemove',
  on_key: 'keydown',
  on_change: 'change',
  on_scroll: 'scroll',
};

/**
 * Emit HTML, CSS, JS, and a self-contained single HTML file from a `loadProject()` bundle.
 */
export function emitProject(bundle) {
  return emitInternal(bundle.ast, bundle.components || {}, bundle.styles || {}, bundle.files || []);
}

/**
 * Emit HTML, CSS, JS, and a self-contained single HTML file from a single `Program` AST.
 */
export function emitAst(ast) {
  const components = {};
  const styles = {};
  for (const stmt of ast.body) {
    if (stmt.kind === 'Component') components[stmt.name] = stmt;
    if (stmt.kind === 'Style') styles[stmt.name] = stmt;
  }
  return emitInternal(ast, components, styles, []);
}

const SYSTEM_FONTS = new Set([
  'system-ui', '-apple-system', 'sans-serif', 'serif', 'monospace',
  'cursive', 'fantasy', 'georgia', 'arial', 'helvetica', 'times new roman',
  'courier new', 'ui-monospace', 'ui-sans-serif', 'ui-serif', 'inherit',
]);

function collectGoogleFonts(ast, components, styles, files) {
  const fonts = new Set();
  const inspectProps = (props = []) => {
    for (const p of props) {
      if ((p.name === 'font' || p.name === 'heading_font') && p.args[0]?.kind === 'String') {
        const primary = p.args[0].value.split(',')[0].trim().replace(/^['"]|['"]$/g, '');
        if (primary && !SYSTEM_FONTS.has(primary.toLowerCase())) fonts.add(primary);
      }
    }
  };
  const walk = (stmts = []) => {
    for (const s of stmts) {
      if (!s) continue;
      if (s.props) inspectProps(s.props);
      if (s.modifiers) for (const m of s.modifiers) inspectProps(m.props);
      if (s.children) walk(s.children);
      if (s.body) walk(s.body);
      if (s.consequent) walk(s.consequent);
      if (s.alternate) walk(s.alternate);
    }
  };
  for (const s of Object.values(styles || {})) {
    inspectProps(s.props);
    if (s.modifiers) for (const m of s.modifiers) inspectProps(m.props);
  }
  for (const c of Object.values(components || {})) walk(c.body);
  for (const f of files || []) walk(f.ast?.body);
  walk(ast.body);
  return Array.from(fonts);
}

function buildFontLinks(fonts) {
  if (fonts.length === 0) return '';
  const query = fonts
    .map((f) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}:wght@400;500;600;700;800;900`)
    .join('&');
  return [
    '  <link rel="preconnect" href="https://fonts.googleapis.com">',
    '  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    `  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?${query}&display=swap">`,
  ].join('\n');
}

function emitInternal(ast, components, styles, files = []) {
  let title = 'Rook App';
  let idSeq = 0;
  let bindSeq = 0;
  let ifSeq = 0;
  let forSeq = 0;
  let scopeSeq = 0;
  const cssBuckets = { base: [], mobile: [], tablet: [] };
  const jsDecls = [];
  const jsBindings = [];
  const jsEvents = [];
  const jsClassBindings = [];
  const jsIfs = [];
  const jsFors = [];
  const jsExtras = [];
  const headExtras = [];
  const scopeVals = new Map();
  const stateNames = new Set();
  const usedJsNames = new Set();
  const compModuleAliases = new Map();
  const allocName = (raw) => {
    if (!usedJsNames.has(raw)) { usedJsNames.add(raw); return raw; }
    const uniq = `_${++scopeSeq}_${raw}`;
    usedJsNames.add(uniq);
    return uniq;
  };
  const fontLinks = buildFontLinks(collectGoogleFonts(ast, components, styles, files));

  // Emit declared `style` blocks as reusable `.rk-style-Name` classes.
  for (const [name, styleDef] of Object.entries(styles)) {
    emitRuleSet(`.rk-style-${name}`, styleDef.props, styleDef.modifiers, cssBuckets);
  }

  const evalStatic = (expr, localEnv) => {
    if (!expr) return undefined;
    if (expr.kind === 'String' || expr.kind === 'Number' || expr.kind === 'Bool' || expr.kind === 'Null') return expr.value;
    if (expr.kind === 'Unit' || expr.kind === 'Color') return expr.value;
    if (expr.kind === 'Ident') {
      if (localEnv.has(expr.name)) return localEnv.get(expr.name);
      if (scopeVals.has(expr.name)) return scopeVals.get(expr.name);
    }
    if (expr.kind === 'List') return expr.items.map((i) => evalStatic(i, localEnv));
    if (expr.kind === 'Object') {
      const obj = {};
      for (const e of expr.entries) obj[e.key] = evalStatic(e.value, localEnv);
      return obj;
    }
    if (expr.kind === 'Member') {
      const obj = evalStatic(expr.object, localEnv);
      return obj && typeof obj === 'object' ? obj[expr.property] : undefined;
    }
    if (expr.kind === 'Template') {
      return expr.parts.map((p) => (p.kind === 'text' ? p.value : evalStatic(p.value, localEnv) ?? '')).join('');
    }
    return undefined;
  };

  const renderStmts = (stmts, localEnv, indent = '  ') => {
    const out = [];
    for (const stmt of stmts) {
      if (stmt.kind === 'Import' || stmt.kind === 'Style' || stmt.kind === 'Component') continue;
      if (stmt.kind === 'State' || stmt.kind === 'Let') {
        const val = evalStatic(stmt.init, localEnv);
        if (val !== undefined) scopeVals.set(stmt.name, val);
        if (stmt.kind === 'State') stateNames.add(stmt.name);
        const kw = stmt.kind === 'State' ? 'let' : 'const';
        jsDecls.push(`${kw} ${stmt.name} = ${exprToJs(stmt.init)};`);
        continue;
      }
      if (stmt.kind === 'Fn') {
        const params = stmt.params.map((p) => p.name).join(', ');
        const body = stmt.body.map((s) => stmtToJs(s)).join(' ');
        jsDecls.push(`${stmt.async ? 'async ' : ''}function ${stmt.name}(${params}) { ${body} }`);
        continue;
      }
      if (stmt.kind === 'For') {
        const list = evalStatic(stmt.iterable, localEnv);
        const localKeys = new Set(localEnv.keys());
        const isReactive = !exprUsesAny(stmt.iterable, localKeys) && (exprUsesAny(stmt.iterable, stateNames) || !Array.isArray(list));
        if (isReactive) {
          const dyn = compileDynamicFor(stmt, {
            HTML_TAGS,
            EVENT_DOM,
            nextId: () => `e${++idSeq}`,
            nextForId: () => `f${++forSeq}`,
            cssBuckets,
          });
          jsFors.push(dyn.renderFnBody);
          out.push(`${indent}<div class="rk-slot" data-rk-for="${dyn.fId}"></div>`);
        } else if (Array.isArray(list)) {
          for (const item of list) {
            const inner = new Map(localEnv);
            inner.set(stmt.item, item);
            out.push(renderStmts(stmt.body, inner, indent));
          }
        }
        continue;
      }
      if (stmt.kind === 'If') {
        const cond = evalStatic(stmt.test, localEnv);
        const localKeys = new Set(localEnv.keys());
        const isReactive = !exprUsesAny(stmt.test, localKeys) && (exprUsesAny(stmt.test, stateNames) || cond === undefined);
        if (isReactive) {
          const ifId = `if${++ifSeq}`;
          const thenHtml = renderStmts(stmt.consequent, localEnv, `${indent}  `);
          const elseHtml = stmt.alternate ? renderStmts(stmt.alternate, localEnv, `${indent}  `) : '';
          const showThen = cond !== false;
          out.push(`${indent}<div class="rk-slot" style="display:${showThen ? 'contents' : 'none'}" data-rk-t="${ifId}">\n${thenHtml}\n${indent}</div>`);
          if (stmt.alternate) {
            out.push(`${indent}<div class="rk-slot" style="display:${showThen ? 'none' : 'contents'}" data-rk-f="${ifId}">\n${elseHtml}\n${indent}</div>`);
          }
          const testJs = exprToJs(stmt.test);
          jsIfs.push(`  { const ok = !!(${testJs}); const t = document.querySelector('[data-rk-t="${ifId}"]'); if (t) t.style.display = ok ? 'contents' : 'none';${stmt.alternate ? ` const f = document.querySelector('[data-rk-f="${ifId}"]'); if (f) f.style.display = ok ? 'none' : 'contents';` : ''} }`);
        } else {
          const branch = cond === false ? stmt.alternate : stmt.consequent;
          if (branch) out.push(renderStmts(branch, localEnv, indent));
        }
        continue;
      }
      if (stmt.kind === 'Node') {
        out.push(renderNode(stmt, localEnv, indent));
      }
    }
    return out.filter(Boolean).join('\n');
  };

  const renderNode = (node, localEnv, indent) => {
    // Expand component call inline with parameter bindings + isolated instance scope.
    if (node.isComponent && components[node.tag]) {
      const comp = components[node.tag];
      const inner = new Map(localEnv);
      comp.params.forEach((p, idx) => {
        const passed = node.args[idx] ?? p.defaultValue;
        const val = evalStatic(passed, localEnv);
        if (val !== undefined) inner.set(p.name, val);
      });
      const instAliases = new Map(compModuleAliases.get(node.tag) || []);
      for (const st of comp.body) {
        if (st.kind === 'State' || st.kind === 'Let' || st.kind === 'Fn') {
          instAliases.set(st.name, allocName(st.name));
        }
      }
      const scopedBody = comp.body.map((st) => {
        const renamed = (st.kind === 'State' || st.kind === 'Let' || st.kind === 'Fn')
          ? { ...st, name: instAliases.get(st.name) }
          : st;
        return remapStmt(renamed, instAliases);
      });
      return renderStmts(scopedBody, inner, indent);
    }

    if (node.tag === 'head' && node.text?.value) {
      headExtras.push(node.text.value);
      return '';
    }
    if (node.tag === 'script') {
      const srcProp = node.props.find((p) => p.name === 'src' && p.args[0]);
      if (srcProp) {
        const s = evalStatic(srcProp.args[0], localEnv) || '';
        if (s) headExtras.push(`<script src="${escapeHtml(String(s))}" defer></script>`);
        return '';
      }
      if (node.text?.value) {
        jsExtras.push(node.text.value);
        return '';
      }
    }

    if (node.tag === 'page' && node.text?.kind === 'String') {
      title = node.text.value;
    }

    const meta = HTML_TAGS[node.tag] || { tag: 'div', cls: '' };
    const elId = `e${++idSeq}`;
    const classes = [];
    if (meta.cls) classes.push(meta.cls);
    const attrs = meta.attrs ? [meta.attrs] : [];
    let needsDataId = node.events.length > 0;

    const isSvg = SVG_TAGS.has(node.tag);
    for (const p of node.props) {
      if (p.name === 'use' && p.args[0]) {
        const u = p.args[0];
        if (u.kind === 'Ident') classes.push(`rk-style-${u.name}`);
        else if (u.kind === 'Ternary' && u.consequent.kind === 'Ident' && u.alternate.kind === 'Ident') {
          needsDataId = true;
          const initial = evalStatic(u.test, localEnv) ? u.consequent.name : u.alternate.name;
          classes.push(`rk-style-${initial}`);
          jsClassBindings.push({ id: elId, test: exprToJs(u.test), a: `rk-style-${u.consequent.name}`, b: `rk-style-${u.alternate.name}` });
        }
      } else if (p.name === 'bind' && p.args[0]?.kind === 'Ident') {
        needsDataId = true;
        const vName = p.args[0].name;
        jsBindings.push(`const _bv_${elId} = document.querySelector('[data-rk="${elId}"]'); if (_bv_${elId} && document.activeElement !== _bv_${elId}) _bv_${elId}.value = ${vName} ?? '';`);
        jsEvents.push(`document.querySelector('[data-rk="${elId}"]')?.addEventListener('input', (e) => { ${vName} = e.target.value; __rkRender(); });`);
      } else if (p.name === 'curtain') {
        classes.push('rk-curtain');
      } else if (HTML_ATTRS.has(p.name) || (isSvg && SVG_ATTRS.has(p.name))) {
        const attrName = p.name.replace(/_/g, '-');
        if (!p.args[0]) attrs.push(attrName);
        else {
          const val = evalStatic(p.args[0], localEnv) ?? '';
          attrs.push(`${attrName}="${escapeHtml(String(val))}"`);
        }
      }
    }

    const hasStyles = node.props.some((p) => isCssProp(p.name, node.tag)) || node.modifiers.length > 0;
    if (hasStyles) {
      const cls = `rk-${elId}`;
      classes.push(cls);
      emitRuleSet(`.${cls}`, node.props, node.modifiers, cssBuckets);
    }

    if (classes.length > 0) attrs.unshift(`class="${classes.join(' ')}"`);
    if (needsDataId) attrs.push(`data-rk="${elId}"`);

    // Wire interactive events.
    for (const ev of node.events) {
      const domEv = EVENT_DOM[ev.name] || ev.name.replace(/^on_/, '');
      const bodyJs = ev.body.map((s) => stmtToJs(s)).join(' ');
      jsEvents.push(`document.querySelector('[data-rk="${elId}"]')?.addEventListener('${domEv}', (e) => { ${bodyJs} __rkRender(); });`);
    }

    const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
    if (meta.void) return `${indent}<${meta.tag}${attrStr}>`;

    let innerContent = '';
    if (node.tag !== 'page' && node.text) {
      if (node.text.kind === 'Template') {
        const bindId = `b${++bindSeq}`;
        const initial = evalStatic(node.text, localEnv) ?? '';
        const tmplJs = templateToJs(node.text);
        const insideLocal = localEnv.size > 0 && node.text.parts.some((p) => p.kind === 'expr' && p.value.kind === 'Ident' && localEnv.has(p.value.name));
        if (insideLocal) {
          innerContent = escapeText(String(initial));
        } else {
          innerContent = `<span data-rk-b="${bindId}">${escapeText(String(initial))}</span>`;
          jsBindings.push(`const _${bindId} = document.querySelector('[data-rk-b="${bindId}"]'); if (_${bindId}) _${bindId}.textContent = ${tmplJs};`);
        }
      } else {
        innerContent = escapeText(node.text.value);
      }
    }

    const childHtml = renderStmts(node.children, localEnv, `${indent}  `);
    if (!childHtml) return `${indent}<${meta.tag}${attrStr}>${innerContent}</${meta.tag}>`;
    return `${indent}<${meta.tag}${attrStr}>${innerContent}\n${childHtml}\n${indent}</${meta.tag}>`;
  };

  // Emit module-level state/let/fn/head/script from imported `.rk` files with isolated scopes.
  const emptyEnv = new Map();
  for (const rec of files) {
    if (rec.ast === ast) continue;
    const modAliases = new Map();
    for (const s of rec.ast.body) {
      if (s.kind === 'State' || s.kind === 'Let' || s.kind === 'Fn') {
        modAliases.set(s.name, allocName(s.name));
      } else if (s.kind === 'Component') {
        compModuleAliases.set(s.name, modAliases);
      }
    }
    for (const stmt of rec.ast.body) {
      if (stmt.kind === 'State' || stmt.kind === 'Let' || stmt.kind === 'Fn') {
        const remapped = remapStmt({ ...stmt, name: modAliases.get(stmt.name) || stmt.name }, modAliases);
        renderStmts([remapped], emptyEnv, '  ');
      } else if (stmt.kind === 'Node' && (stmt.tag === 'head' || stmt.tag === 'script')) {
        renderNode(remapStmt(stmt, modAliases), emptyEnv, '  ');
      }
    }
  }

  const bodyHtml = renderStmts(ast.body, new Map(), '  ');

  const cssParts = [BASE_CSS.trim()];
  if (cssBuckets.base.length > 0) cssParts.push(cssBuckets.base.join('\n'));
  if (cssBuckets.tablet.length > 0) cssParts.push(`@media (max-width: 1024px) {\n  ${cssBuckets.tablet.join('\n  ')}\n}`);
  if (cssBuckets.mobile.length > 0) cssParts.push(`@media (max-width: 768px) {\n  ${cssBuckets.mobile.join('\n  ')}\n}`);
  const css = `${cssParts.join('\n\n')}\n`;

  const classRenderLines = jsClassBindings.map(
    (c) => `  { const el = document.querySelector('[data-rk="${c.id}"]'); if (el) { el.classList.toggle('${c.a}', !!(${c.test})); el.classList.toggle('${c.b}', !(${c.test})); } }`
  );
  const jsLines = [...jsDecls];
  if (jsFors.length > 0) {
    jsLines.push(`const __rkEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');`);
    jsLines.push(`const __rkEscText = (s) => __rkEsc(s).replace(/\\n/g, '<br>');`);
  }
  jsLines.push(`function __rkRender() {`);
  for (const b of jsBindings) jsLines.push(`  ${b}`);
  for (const c of classRenderLines) jsLines.push(c);
  for (const iLine of jsIfs) jsLines.push(iLine);
  for (const fBody of jsFors) jsLines.push(fBody);
  jsLines.push(`}`);
  jsLines.push(...jsEvents);
  jsLines.push(`__rkRender();`);
  jsLines.push(...jsExtras);
  const js = `${jsLines.join('\n')}\n`;

  const extraHead = headExtras.length > 0 ? `\n${headExtras.map((h) => `  ${h}`).join('\n')}` : '';
  const fontHead = fontLinks ? `\n${fontLinks}` : '';
  const html = `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${escapeHtml(title)}</title>${fontHead}${extraHead}\n  <link rel="stylesheet" href="./style.css">\n</head>\n<body>\n${bodyHtml}\n  <script src="./app.js"></script>\n</body>\n</html>\n`;

  const singleHtml = `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${escapeHtml(title)}</title>${fontHead}${extraHead}\n  <style>\n${css}\n  </style>\n</head>\n<body>\n${bodyHtml}\n  <script>\n${js}\n  </script>\n</body>\n</html>\n`;

  return { html, css, js, singleHtml };
}

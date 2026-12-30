/**
 * Rook Stage 4/6 — Reactive JS Runtime & Dynamic Loop Compiler (`src/runtime.mjs`)
 * Converts Rook expressions, statements, and reactive `for` blocks into browser JS.
 */
import { emitRuleSet } from './css.mjs';

export function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function escapeText(s) {
  return escapeHtml(s).replace(/\n/g, '<br>');
}

function escapeTpl(s) {
  return String(s).replace(/`/g, '\\`').replace(/\$/g, '\\$');
}

export function templateToJs(tmpl) {
  const inner = tmpl.parts.map((p) => (p.kind === 'text' ? escapeTpl(p.value) : `\${${exprToJs(p.value)}}`)).join('');
  return `\`${inner}\``;
}

export function exprToJs(expr) {
  if (!expr) return 'null';
  switch (expr.kind) {
    case 'String': return JSON.stringify(expr.value);
    case 'Template': return templateToJs(expr);
    case 'Number': return String(expr.value);
    case 'Bool': return String(expr.value);
    case 'Null': return 'null';
    case 'Unit':
    case 'Color': return JSON.stringify(expr.value);
    case 'Ident': return expr.name;
    case 'Unary': return `${expr.op}${exprToJs(expr.arg)}`;
    case 'Binary': return `(${exprToJs(expr.left)} ${expr.op} ${exprToJs(expr.right)})`;
    case 'Assign': return `${exprToJs(expr.left)} ${expr.op} ${exprToJs(expr.right)}`;
    case 'Ternary': return `(${exprToJs(expr.test)} ? ${exprToJs(expr.consequent)} : ${exprToJs(expr.alternate)})`;
    case 'Member': return `${exprToJs(expr.object)}.${expr.property}`;
    case 'Index': return `${exprToJs(expr.object)}[${exprToJs(expr.index)}]`;
    case 'Call': return `${exprToJs(expr.callee)}(${expr.args.map(exprToJs).join(', ')})`;
    case 'List': return `[${expr.items.map(exprToJs).join(', ')}]`;
    case 'Object': return `{ ${expr.entries.map((e) => `${JSON.stringify(e.key)}: ${exprToJs(e.value)}`).join(', ')} }`;
    default: return 'null';
  }
}

export function stmtToJs(stmt) {
  if (!stmt) return '';
  if (stmt.kind === 'ExprStmt') return `${exprToJs(stmt.expr)};`;
  if (stmt.kind === 'State' || stmt.kind === 'Let') return `let ${stmt.name} = ${exprToJs(stmt.init)};`;
  if (stmt.kind === 'Return') return stmt.value ? `return ${exprToJs(stmt.value)};` : 'return;';
  if (stmt.kind === 'If') {
    const alt = stmt.alternate ? ` else { ${stmt.alternate.map(stmtToJs).join(' ')} }` : '';
    return `if (${exprToJs(stmt.test)}) { ${stmt.consequent.map(stmtToJs).join(' ')} }${alt}`;
  }
  return '';
}

export function exprUsesAny(expr, names) {
  if (!expr || !names || names.size === 0) return false;
  switch (expr.kind) {
    case 'Ident': return names.has(expr.name);
    case 'Template': return expr.parts.some((p) => p.kind === 'expr' && exprUsesAny(p.value, names));
    case 'Unary': return exprUsesAny(expr.arg, names);
    case 'Binary': return exprUsesAny(expr.left, names) || exprUsesAny(expr.right, names);
    case 'Assign': return exprUsesAny(expr.left, names) || exprUsesAny(expr.right, names);
    case 'Ternary': return exprUsesAny(expr.test, names) || exprUsesAny(expr.consequent, names) || exprUsesAny(expr.alternate, names);
    case 'Member': return exprUsesAny(expr.object, names);
    case 'Index': return exprUsesAny(expr.object, names) || exprUsesAny(expr.index, names);
    case 'Call': return exprUsesAny(expr.callee, names) || expr.args.some((a) => exprUsesAny(a, names));
    case 'List': return expr.items.some((i) => exprUsesAny(i, names));
    case 'Object': return expr.entries.some((e) => exprUsesAny(e.value, names));
    default: return false;
  }
}

/**
 * Compile a reactive `for item in stateList { ... }` block into CSS rules + JS DOM renderer.
 */
export function compileDynamicFor(forStmt, { HTML_TAGS, EVENT_DOM, NON_CSS_PROPS, nextId, nextForId, cssBuckets }) {
  const fId = nextForId();
  const loopEvents = [];

  const buildStmtsJs = (stmts) => {
    const chunks = [];
    for (const st of stmts) {
      if (st.kind === 'If') {
        const alt = st.alternate ? `else { ${buildStmtsJs(st.alternate)} }` : '';
        chunks.push(`if (${exprToJs(st.test)}) { ${buildStmtsJs(st.consequent)} } ${alt}`);
      } else if (st.kind === 'For') {
        chunks.push(`for (const ${st.item} of (${exprToJs(st.iterable)} || [])) { ${buildStmtsJs(st.body)} }`);
      } else if (st.kind === 'Node') {
        chunks.push(buildNodeJs(st));
      }
    }
    return chunks.join(' ');
  };

  const buildNodeJs = (node) => {
    const meta = HTML_TAGS[node.tag] || { tag: 'div', cls: '' };
    const elId = nextId();
    const classes = [];
    if (meta.cls) classes.push(meta.cls);
    const attrs = meta.attrs ? [meta.attrs] : [];

    for (const p of node.props) {
      if (p.name === 'use' && p.args[0]?.kind === 'Ident') classes.push(`rk-style-${p.args[0].name}`);
      else if (p.name === 'curtain') classes.push('rk-curtain');
      else if (['src', 'alt', 'href', 'type', 'placeholder', 'name', 'id'].includes(p.name) && p.args[0]) {
        attrs.push(`${p.name}="\${__rkEsc(${exprToJs(p.args[0])})}"`);
      }
    }

    const hasStyles = node.props.some((p) => !NON_CSS_PROPS.has(p.name)) || node.modifiers.length > 0;
    if (hasStyles) {
      const cls = `rk-${elId}`;
      classes.push(cls);
      emitRuleSet(`.${cls}`, node.props, node.modifiers, cssBuckets);
    }

    if (classes.length > 0) attrs.unshift(`class="${classes.join(' ')}"`);
    if (node.events.length > 0) {
      attrs.push(`data-rk-le="\${__idx}_${elId}"`);
      for (const ev of node.events) {
        const domEv = EVENT_DOM[ev.name] || ev.name.replace(/^on_/, '');
        const bodyJs = ev.body.map((s) => stmtToJs(s)).join(' ');
        loopEvents.push({ elId, domEv, bodyJs });
      }
    }

    const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
    if (meta.void) return `_h += \`<${meta.tag}${attrStr}>\`;`;

    let textPart = '';
    if (node.text) {
      const txtExpr = node.text.kind === 'Template' ? templateToJs(node.text) : JSON.stringify(node.text.value);
      textPart = `\${__rkEscText(${txtExpr})}`;
    }

    return `_h += \`<${meta.tag}${attrStr}>${textPart}\`; ${buildStmtsJs(node.children)} _h += '</${meta.tag}>';`;
  };

  const bodyRenderJs = buildStmtsJs(forStmt.body);
  const evAttachJs = loopEvents.map(
    (e) => `el.querySelector('[data-rk-le="' + __idx + '_${e.elId}"]')?.addEventListener('${e.domEv}', (e) => { ${e.bodyJs} __rkRender(); });`
  ).join(' ');

  const renderFnBody = `
  {
    const slot = document.querySelector('[data-rk-for="${fId}"]');
    if (slot) {
      const _list = ${exprToJs(forStmt.iterable)} || [];
      let _h = '';
      for (let __idx = 0; __idx < _list.length; __idx++) {
        const ${forStmt.item} = _list[__idx];
        _h += '<div class="rk-slot" data-rk-row="' + __idx + '">';
        ${bodyRenderJs}
        _h += '</div>';
      }
      slot.innerHTML = _h;
      ${loopEvents.length > 0 ? `for (let __idx = 0; __idx < _list.length; __idx++) { const ${forStmt.item} = _list[__idx]; const el = slot.querySelector('[data-rk-row="' + __idx + '"]'); if (el) { ${evAttachJs} } }` : ''}
    }
  }`;

  return { fId, renderFnBody };
}

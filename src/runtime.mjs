/**
 * Rook Stage 4/6 — Reactive JS Runtime & Dynamic Loop Compiler (`src/runtime.mjs`)
 * Converts Rook expressions, statements, and reactive `for` blocks into browser JS.
 */
import { emitRuleSet, HTML_ATTRS, SVG_ATTRS, SVG_TAGS, isCssProp } from './css.mjs';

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
    case 'Postfix': return `${exprToJs(expr.arg)}${expr.op}`;
    case 'Spread': return `...${exprToJs(expr.arg)}`;
    case 'New': return `new ${exprToJs(expr.target)}`;
    case 'Binary': return `(${exprToJs(expr.left)} ${expr.op} ${exprToJs(expr.right)})`;
    case 'Assign': return `${exprToJs(expr.left)} ${expr.op} ${exprToJs(expr.right)}`;
    case 'Ternary': return `(${exprToJs(expr.test)} ? ${exprToJs(expr.consequent)} : ${exprToJs(expr.alternate)})`;
    case 'Member': return `${exprToJs(expr.object)}${expr.optional ? '?.' : '.'}${expr.property}`;
    case 'Index': return `${exprToJs(expr.object)}[${exprToJs(expr.index)}]`;
    case 'Call': return `${exprToJs(expr.callee)}(${expr.args.map(exprToJs).join(', ')})`;
    case 'List': return `[${expr.items.map(exprToJs).join(', ')}]`;
    case 'Object': return `{ ${expr.entries.map((e) => (e.spread ? `...${exprToJs(e.value)}` : `${JSON.stringify(e.key)}: ${exprToJs(e.value)}`)).join(', ')} }`;
    case 'Arrow': {
      const body = Array.isArray(expr.body) ? `{ ${expr.body.map(stmtToJs).join(' ')} }` : exprToJs(expr.body);
      return `((${expr.params.join(', ')}) => ${body})`;
    }
    default: return 'null';
  }
}

export function stmtToJs(stmt) {
  if (!stmt) return '';
  if (stmt.kind === 'RawJs') return stmt.code;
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
    case 'Postfix': return exprUsesAny(expr.arg, names);
    case 'Spread': return exprUsesAny(expr.arg, names);
    case 'New': return exprUsesAny(expr.target, names);
    case 'Binary': return exprUsesAny(expr.left, names) || exprUsesAny(expr.right, names);
    case 'Assign': return exprUsesAny(expr.left, names) || exprUsesAny(expr.right, names);
    case 'Ternary': return exprUsesAny(expr.test, names) || exprUsesAny(expr.consequent, names) || exprUsesAny(expr.alternate, names);
    case 'Member': return exprUsesAny(expr.object, names);
    case 'Index': return exprUsesAny(expr.object, names) || exprUsesAny(expr.index, names);
    case 'Call': return exprUsesAny(expr.callee, names) || expr.args.some((a) => exprUsesAny(a, names));
    case 'List': return expr.items.some((i) => exprUsesAny(i, names));
    case 'Object': return expr.entries.some((e) => exprUsesAny(e.value, names));
    case 'Arrow': return exprUsesAny(expr.body, names);
    default: return false;
  }
}

/**
 * Rename scoped identifiers inside an expression/statement AST node for collision-free module/component scopes.
 */
export function remapExpr(expr, aliases) {
  if (!expr || !aliases || aliases.size === 0) return expr;
  switch (expr.kind) {
    case 'Ident': return aliases.has(expr.name) ? { ...expr, name: aliases.get(expr.name) } : expr;
    case 'Template': return { ...expr, parts: expr.parts.map((p) => (p.kind === 'expr' ? { ...p, value: remapExpr(p.value, aliases) } : p)) };
    case 'Unary': return { ...expr, arg: remapExpr(expr.arg, aliases) };
    case 'Postfix': return { ...expr, arg: remapExpr(expr.arg, aliases) };
    case 'Spread': return { ...expr, arg: remapExpr(expr.arg, aliases) };
    case 'New': return { ...expr, target: remapExpr(expr.target, aliases) };
    case 'Binary': return { ...expr, left: remapExpr(expr.left, aliases), right: remapExpr(expr.right, aliases) };
    case 'Assign': return { ...expr, left: remapExpr(expr.left, aliases), right: remapExpr(expr.right, aliases) };
    case 'Ternary': return { ...expr, test: remapExpr(expr.test, aliases), consequent: remapExpr(expr.consequent, aliases), alternate: remapExpr(expr.alternate, aliases) };
    case 'Member': return { ...expr, object: remapExpr(expr.object, aliases) };
    case 'Index': return { ...expr, object: remapExpr(expr.object, aliases), index: remapExpr(expr.index, aliases) };
    case 'Call': return { ...expr, callee: remapExpr(expr.callee, aliases), args: expr.args.map((a) => remapExpr(a, aliases)) };
    case 'List': return { ...expr, items: expr.items.map((i) => remapExpr(i, aliases)) };
    case 'Object': return { ...expr, entries: expr.entries.map((e) => ({ ...e, value: remapExpr(e.value, aliases) })) };
    case 'Arrow': {
      const inner = new Map(aliases);
      for (const p of expr.params) inner.delete(p);
      return { ...expr, body: remapExpr(expr.body, inner) };
    }
    default: return expr;
  }
}

export function remapStmt(stmt, aliases) {
  if (!stmt || !aliases || aliases.size === 0) return stmt;
  switch (stmt.kind) {
    case 'State':
    case 'Let': return { ...stmt, init: remapExpr(stmt.init, aliases) };
    case 'ExprStmt': return { ...stmt, expr: remapExpr(stmt.expr, aliases) };
    case 'Return': return { ...stmt, value: remapExpr(stmt.value, aliases) };
    case 'Fn': {
      const inner = new Map(aliases);
      for (const p of stmt.params) inner.delete(p.name);
      return { ...stmt, body: stmt.body.map((s) => remapStmt(s, inner)) };
    }
    case 'If': return { ...stmt, test: remapExpr(stmt.test, aliases), consequent: stmt.consequent.map((s) => remapStmt(s, aliases)), alternate: stmt.alternate ? stmt.alternate.map((s) => remapStmt(s, aliases)) : null };
    case 'For': {
      const inner = new Map(aliases);
      inner.delete(stmt.item);
      return { ...stmt, iterable: remapExpr(stmt.iterable, aliases), body: stmt.body.map((s) => remapStmt(s, inner)) };
    }
    case 'Node': return {
      ...stmt,
      args: stmt.args.map((a) => remapExpr(a, aliases)),
      text: stmt.text ? remapExpr(stmt.text, aliases) : null,
      props: stmt.props.map((p) => ({ ...p, args: p.args.map((a) => remapExpr(a, aliases)) })),
      events: stmt.events.map((ev) => ({ ...ev, body: ev.body.map((s) => remapStmt(s, aliases)) })),
      children: stmt.children.map((c) => remapStmt(c, aliases)),
    };
    default: return stmt;
  }
}

/**
 * Compile a reactive `for item in stateList { ... }` block into CSS rules + JS DOM renderer.
 */
export function compileDynamicFor(forStmt, { HTML_TAGS, EVENT_DOM, nextId, nextForId, cssBuckets }) {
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
    const isSvg = SVG_TAGS.has(node.tag);

    for (const p of node.props) {
      if (p.name === 'use' && p.args[0]?.kind === 'Ident') classes.push(`rk-style-${p.args[0].name}`);
      else if (p.name === 'curtain') classes.push('rk-curtain');
      else if (HTML_ATTRS.has(p.name) || (isSvg && SVG_ATTRS.has(p.name))) {
        const attrName = p.name.replace(/_/g, '-');
        if (p.args[0]) attrs.push(`${attrName}="\${__rkEsc(${exprToJs(p.args[0])})}"`);
        else attrs.push(attrName);
      }
    }

    const hasStyles = node.props.some((p) => isCssProp(p.name, node.tag)) || node.modifiers.length > 0;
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

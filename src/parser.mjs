/**
 * Rook Stage 2 — AST Parser (`src/parser.mjs`)
 * Turns lexer tokens into a structured Rook page/component tree (AST).
 */
import { tokenize, RookSyntaxError } from './lexer.mjs';
import { makeCursor, parseExpression, parseInterpolation } from './expr.mjs';

const STATE_BLOCKS = new Set(['hover', 'focus', 'active', 'mobile', 'tablet', 'enter', 'keyframes']);
const EVENT_NAMES = new Set(['on_click', 'on_input', 'on_submit', 'on_move', 'on_key', 'on_change', 'on_scroll']);

/**
 * Tokenize and parse raw `.rk` source code into a `Program` AST.
 */
export function parseSource(source, file = 'index.rk') {
  return parse(tokenize(source, file), file);
}

/**
 * Parse an array of Rook tokens (ending with `EOF`) into a `Program` AST.
 */
export function parse(tokens, file = 'index.rk') {
  const ctx = makeCursor(tokens, file);
  const body = [];
  while (!ctx.atEnd()) {
    body.push(parseStatement(ctx, 'ui'));
  }
  return { kind: 'Program', file, body };
}

const JS_ONLY_KEYWORDS = new Set(['const', 'var', 'try', 'throw', 'while', 'switch', 'do']);

function captureRawJs(ctx) {
  const first = ctx.peek();
  let last = first;
  let depth = 0;
  const startLine = first.line;
  while (!ctx.atEnd()) {
    const cur = ctx.peek();
    if (depth === 0 && cur.type === 'OP' && cur.value === '}') break;
    // Stop simple single-line statements (const x = 1) when line changes at depth 0 unless continuing catch/finally/else.
    if (depth === 0 && cur !== first && cur.line > last.line && !ctx.isIdent('catch') && !ctx.isIdent('finally') && !ctx.isIdent('else')) {
      break;
    }
    if (cur.type === 'OP' && (cur.value === '{' || cur.value === '(' || cur.value === '[')) depth++;
    else if (cur.type === 'OP' && (cur.value === '}' || cur.value === ')' || cur.value === ']')) depth = Math.max(0, depth - 1);
    last = ctx.next();
    if (depth === 0 && last.type === 'OP' && last.value === '}' && !ctx.isIdent('catch') && !ctx.isIdent('finally') && !ctx.isIdent('else')) {
      break;
    }
  }
  const raw = ctx.source ? ctx.source.slice(first.start, last.end) : '';
  return { kind: 'RawJs', code: raw.trim(), line: startLine, col: first.col };
}

function parseStatement(ctx, mode = 'ui') {
  const t = ctx.peek();

  if (t.type === 'IDENT') {
    if (t.value === 'import') return parseImport(ctx);
    if (t.value === 'async' && ctx.isIdent('fn', 1)) {
      ctx.next();
      return parseFn(ctx, true);
    }
    if (mode === 'code' && (JS_ONLY_KEYWORDS.has(t.value) || (t.value === 'for' && ctx.isOp('(', 1)) || (t.value === 'let' && (ctx.isOp('{', 1) || ctx.isOp('[', 1))))) {
      return captureRawJs(ctx);
    }
    if (t.value === 'state') return parseVarDecl(ctx, 'State');
    if (t.value === 'let') return parseVarDecl(ctx, 'Let');
    if (t.value === 'fn') return parseFn(ctx, false);
    if (t.value === 'style') return parseStyle(ctx);
    if (t.value === 'component') return parseComponent(ctx);
    if (t.value === 'if') return parseIf(ctx, mode);
    if (t.value === 'for') return parseFor(ctx, mode);
    if (t.value === 'return') return parseReturn(ctx);
  }

  // Inside event/fn code blocks, treat everything else as an expression statement.
  if (mode === 'code') {
    const expr = parseExpression(ctx);
    return { kind: 'ExprStmt', expr, line: t.line, col: t.col };
  }

  // Inside UI blocks, handle direct assignments like `count += 1`.
  if (t.type === 'IDENT') {
    const nextTok = ctx.peek(1);
    if (nextTok.type === 'OP' && (nextTok.value === '=' || nextTok.value === '+=' || nextTok.value === '-=')) {
      const expr = parseExpression(ctx);
      return { kind: 'ExprStmt', expr, line: t.line, col: t.col };
    }
    return parseNode(ctx);
  }

  throw new RookSyntaxError(`Unexpected token '${t.value || t.type}' in ${ctx.file}`, t.line, t.col);
}

function parseImport(ctx) {
  const kw = ctx.next();
  const strTok = ctx.peek();
  if (strTok.type !== 'STRING') {
    throw new RookSyntaxError(`Expected file path string after 'import' in ${ctx.file}`, strTok.line, strTok.col, 'Example: import "./sections/hero.rk"');
  }
  ctx.next();
  return { kind: 'Import', path: strTok.value, line: kw.line, col: kw.col };
}

function parseVarDecl(ctx, kind) {
  const kw = ctx.next();
  const nameTok = ctx.expectIdent(`${kind.toLowerCase()} variable name`);
  ctx.expectOp('=', `Use \`${kind.toLowerCase()} ${nameTok.value} = value\``);
  const init = parseExpression(ctx);
  return { kind, name: nameTok.value, init, line: kw.line, col: kw.col };
}

function parseParams(ctx) {
  ctx.expectOp('(', 'Expected `(` for parameters');
  const params = [];
  while (!ctx.isOp(')') && !ctx.atEnd()) {
    const nameTok = ctx.expectIdent('parameter name');
    let defaultValue = null;
    if (ctx.isOp('=')) {
      ctx.next();
      defaultValue = parseExpression(ctx);
    }
    params.push({ name: nameTok.value, defaultValue });
    if (ctx.isOp(',')) ctx.next();
  }
  ctx.expectOp(')', 'Add closing `)` for parameters');
  return params;
}

function parseFn(ctx, isAsync = false) {
  const kw = ctx.next();
  const nameTok = ctx.expectIdent('function name');
  const params = ctx.isOp('(') ? parseParams(ctx) : [];
  const body = parseBlock(ctx, 'code');
  return { kind: 'Fn', name: nameTok.value, async: isAsync, params, body, line: kw.line, col: kw.col };
}

function parseStyle(ctx) {
  const kw = ctx.next();
  const nameTok = ctx.expectIdent('style name');
  const { props, modifiers } = parsePropBlock(ctx);
  return { kind: 'Style', name: nameTok.value, props, modifiers, line: kw.line, col: kw.col };
}

function parseComponent(ctx) {
  const kw = ctx.next();
  const nameTok = ctx.expectIdent('component name');
  const params = ctx.isOp('(') ? parseParams(ctx) : [];
  const body = parseBlock(ctx, 'ui');
  return { kind: 'Component', name: nameTok.value, params, body, line: kw.line, col: kw.col };
}

function parseIf(ctx, mode) {
  const kw = ctx.next();
  const test = parseExpression(ctx);
  const consequent = parseBlock(ctx, mode);
  let alternate = null;
  if (ctx.isIdent('else')) {
    ctx.next();
    alternate = ctx.isIdent('if') ? [parseIf(ctx, mode)] : parseBlock(ctx, mode);
  }
  return { kind: 'If', test, consequent, alternate, line: kw.line, col: kw.col };
}

function parseFor(ctx, mode) {
  const kw = ctx.next();
  const itemTok = ctx.expectIdent('loop variable name');
  if (!ctx.isIdent('in')) {
    const t = ctx.peek();
    throw new RookSyntaxError(`Expected 'in' after '${itemTok.value}' in ${ctx.file}`, t.line, t.col, 'Use: for item in items { ... }');
  }
  ctx.next();
  const iterable = parseExpression(ctx);
  const body = parseBlock(ctx, mode);
  return { kind: 'For', item: itemTok.value, iterable, body, line: kw.line, col: kw.col };
}

function parseReturn(ctx) {
  const kw = ctx.next();
  const nextTok = ctx.peek();
  const value = (!ctx.atEnd() && !ctx.isOp('}') && nextTok.line === kw.line)
    ? parseExpression(ctx)
    : null;
  return { kind: 'Return', value, line: kw.line, col: kw.col };
}

function parseBlock(ctx, mode) {
  ctx.expectOp('{', 'Expected `{` to open block');
  const body = [];
  while (!ctx.isOp('}') && !ctx.atEnd()) {
    body.push(parseStatement(ctx, mode));
  }
  ctx.expectOp('}', 'Add closing `}`');
  return body;
}

function parsePropBlock(ctx) {
  ctx.expectOp('{', 'Expected `{` to open style block');
  const props = [];
  const modifiers = [];
  while (!ctx.isOp('}') && !ctx.atEnd()) {
    const tok = ctx.expectIdent('property name');
    if (STATE_BLOCKS.has(tok.value) && ctx.isOp('{')) {
      modifiers.push({ name: tok.value, ...parsePropBlock(ctx), line: tok.line, col: tok.col });
      continue;
    }
    const args = ctx.isOp('(') ? parseArgList(ctx) : [];
    props.push({ name: tok.value, args, line: tok.line, col: tok.col });
  }
  ctx.expectOp('}', 'Add closing `}`');
  return { props, modifiers };
}

function parseArgList(ctx) {
  ctx.expectOp('(', 'Expected `(` for property values');
  const args = [];
  while (!ctx.isOp(')') && !ctx.atEnd()) {
    args.push(parseExpression(ctx));
    if (ctx.isOp(',')) ctx.next();
  }
  ctx.expectOp(')', 'Add closing `)`');
  return args;
}

function isUppercaseComponent(name) {
  return name.length > 0 && name[0] >= 'A' && name[0] <= 'Z';
}

function parseNode(ctx) {
  const tagTok = ctx.next();
  const node = {
    kind: 'Node',
    tag: tagTok.value,
    isComponent: isUppercaseComponent(tagTok.value),
    text: null,
    args: [],
    props: [],
    modifiers: [],
    events: [],
    children: [],
    line: tagTok.line,
    col: tagTok.col,
  };

  // Optional component call arguments right after tag, e.g. `Hero("Title")`
  if (node.isComponent && ctx.isOp('(')) {
    node.args = parseArgList(ctx);
  }

  // Optional immediate string content, e.g. `heading "Clicks: {count}"`
  // Raw escape doors (`script`, `head`) keep `{...}` literal without Rook interpolation.
  if (ctx.peek().type === 'STRING' && ctx.peek().line === tagTok.line) {
    const strTok = ctx.next();
    const isRaw = node.tag === 'script' || node.tag === 'head';
    const parts = isRaw ? null : parseInterpolation(strTok.value, strTok.line, strTok.col, ctx.file);
    node.text = parts
      ? { kind: 'Template', parts, raw: strTok.value, line: strTok.line, col: strTok.col }
      : { kind: 'String', value: strTok.value, line: strTok.line, col: strTok.col };
  }

  // Parse inline props, modifiers, and event handlers on the same line.
  while (!ctx.atEnd() && !ctx.isOp('{') && !ctx.isOp('}')) {
    const pTok = ctx.peek();
    if (pTok.type !== 'IDENT' || pTok.line !== tagTok.line) break;
    ctx.next();

    if (EVENT_NAMES.has(pTok.value) || ((pTok.value.startsWith('on_') || /^on[A-Z]/.test(pTok.value)) && ctx.isOp('{'))) {
      const body = parseBlock(ctx, 'code');
      node.events.push({ name: pTok.value, body, line: pTok.line, col: pTok.col });
      continue;
    }

    if (STATE_BLOCKS.has(pTok.value) && ctx.isOp('{')) {
      const sub = parsePropBlock(ctx);
      node.modifiers.push({ name: pTok.value, ...sub, line: pTok.line, col: pTok.col });
      continue;
    }

    const args = ctx.isOp('(') ? parseArgList(ctx) : [];
    node.props.push({ name: pTok.value, args, line: pTok.line, col: pTok.col });
  }

  // Optional children block `{ ... }`
  if (ctx.isOp('{')) {
    node.children = parseBlock(ctx, 'ui');
  }

  return node;
}

/**
 * Rook Stage 2 — Expression & String Interpolation Parser (`src/expr.mjs`)
 * Parses expressions with proper precedence and splits `"Clicks: {count}"` strings.
 */
import { tokenize, RookSyntaxError } from './lexer.mjs';

const BOOL_WORDS = new Set(['true', 'false']);

/**
 * Split a string value containing `{expr}` placeholders into text/expr parts.
 * Returns null if there are no interpolation braces.
 */
export function parseInterpolation(raw, line = 1, col = 1, file = 'index.rk') {
  if (!raw.includes('{')) return null;
  const parts = [];
  let i = 0;
  let buf = '';

  while (i < raw.length) {
    if (raw[i] === '{') {
      if (buf) { parts.push({ kind: 'text', value: buf }); buf = ''; }
      let depth = 1;
      let j = i + 1;
      while (j < raw.length && depth > 0) {
        if (raw[j] === '{') depth++;
        else if (raw[j] === '}') depth--;
        j++;
      }
      if (depth !== 0) {
        throw new RookSyntaxError('Unclosed `{` in interpolated string', line, col, 'Add matching `}` inside quotes');
      }
      const exprSrc = raw.slice(i + 1, j - 1).trim();
      if (!exprSrc) {
        throw new RookSyntaxError('Empty `{}` in interpolated string', line, col, 'Put a variable or expression inside `{}`');
      }
      const exprTokens = tokenize(exprSrc, file);
      const exprCtx = makeCursor(exprTokens, file);
      const expr = parseExpression(exprCtx);
      parts.push({ kind: 'expr', value: expr });
      i = j;
      continue;
    }
    buf += raw[i++];
  }

  if (buf) parts.push({ kind: 'text', value: buf });
  return parts;
}

/**
 * Create a lightweight token cursor shared between `parser.mjs` and `expr.mjs`.
 */
export function makeCursor(tokens, file = 'index.rk') {
  let pos = 0;
  const peek = (offset = 0) => tokens[pos + offset] || tokens[tokens.length - 1];
  const atEnd = () => peek().type === 'EOF';
  const next = () => {
    const t = peek();
    if (!atEnd()) pos++;
    return t;
  };
  const isOp = (val, offset = 0) => {
    const t = peek(offset);
    return t.type === 'OP' && t.value === val;
  };
  const isIdent = (val, offset = 0) => {
    const t = peek(offset);
    return t.type === 'IDENT' && (val === undefined || t.value === val);
  };
  const expectOp = (val, hint = '') => {
    const t = peek();
    if (t.type !== 'OP' || t.value !== val) {
      throw new RookSyntaxError(`Expected '${val}' but got '${t.value || t.type}' in ${file}`, t.line, t.col, hint);
    }
    return next();
  };
  const expectIdent = (msg = 'identifier') => {
    const t = peek();
    if (t.type !== 'IDENT') {
      throw new RookSyntaxError(`Expected ${msg} but got '${t.value || t.type}' in ${file}`, t.line, t.col);
    }
    return next();
  };
  return { peek, atEnd, next, isOp, isIdent, expectOp, expectIdent, file, source: tokens.source || '' };
}

/**
 * Parse a full Rook expression (assignment, ternary, binary, unary, postfix, literal).
 */
export function parseExpression(ctx) {
  return parseAssign(ctx);
}

function parseArrowParams(ctx) {
  if (!ctx.isOp('(')) return null;
  let off = 1;
  const params = [];
  while (true) {
    const t = ctx.peek(off);
    if (t.type === 'OP' && t.value === ')') {
      const nextTok = ctx.peek(off + 1);
      if (nextTok.type !== 'OP' || nextTok.value !== '=>') return null;
      for (let k = 0; k <= off + 1; k++) ctx.next();
      return params;
    }
    if (t.type !== 'IDENT') return null;
    params.push(t.value);
    off++;
    const sep = ctx.peek(off);
    if (sep.type === 'OP' && sep.value === ',') off++;
    else if (!(sep.type === 'OP' && sep.value === ')')) return null;
  }
}

function parseAssign(ctx) {
  if (ctx.peek().type === 'IDENT' && ctx.peek(1).type === 'OP' && ctx.peek(1).value === '=>') {
    const param = ctx.next();
    const arrow = ctx.next();
    return { kind: 'Arrow', params: [param.value], body: parseAssign(ctx), line: arrow.line, col: arrow.col };
  }
  const multiParams = parseArrowParams(ctx);
  if (multiParams) {
    return { kind: 'Arrow', params: multiParams, body: parseAssign(ctx), line: ctx.peek().line, col: ctx.peek().col };
  }
  const left = parseTernary(ctx);
  if (ctx.isOp('=') || ctx.isOp('+=') || ctx.isOp('-=')) {
    const op = ctx.next();
    const right = parseAssign(ctx);
    return { kind: 'Assign', op: op.value, left, right, line: op.line, col: op.col };
  }
  return left;
}

function parseTernary(ctx) {
  let expr = parseBinary(ctx, 0);
  if (ctx.isOp('?')) {
    const q = ctx.next();
    const consequent = parseExpression(ctx);
    ctx.expectOp(':', 'Ternary requires `cond ? a : b`');
    const alternate = parseExpression(ctx);
    return { kind: 'Ternary', test: expr, consequent, alternate, line: q.line, col: q.col };
  }
  return expr;
}

const PRECEDENCE = [
  ['??'],
  ['||'],
  ['&&'],
  ['==', '!='],
  ['<', '<=', '>', '>='],
  ['+', '-'],
  ['*', '/', '%'],
  ['**'],
];

function parseBinary(ctx, level) {
  if (level >= PRECEDENCE.length) return parseUnary(ctx);
  let left = parseBinary(ctx, level + 1);
  const ops = PRECEDENCE[level];
  while (ctx.peek().type === 'OP' && ops.includes(ctx.peek().value)) {
    const op = ctx.next();
    const right = parseBinary(ctx, level + 1);
    left = { kind: 'Binary', op: op.value, left, right, line: op.line, col: op.col };
  }
  return left;
}

function parseUnary(ctx) {
  if (ctx.isOp('-') || ctx.isOp('!') || ctx.isOp('++') || ctx.isOp('--')) {
    const op = ctx.next();
    const arg = parseUnary(ctx);
    if (op.value === '-' && arg.kind === 'Number') {
      return { kind: 'Number', value: -arg.value, line: op.line, col: op.col };
    }
    if (op.value === '-' && arg.kind === 'Unit') {
      const n = -arg.number;
      return { kind: 'Unit', value: `${n}${arg.unit}`, number: n, unit: arg.unit, line: op.line, col: op.col };
    }
    return { kind: 'Unary', op: op.value, arg, line: op.line, col: op.col };
  }
  if (ctx.isIdent('await') || ctx.isIdent('typeof')) {
    const kw = ctx.next();
    return { kind: 'Unary', op: `${kw.value} `, arg: parseUnary(ctx), line: kw.line, col: kw.col };
  }
  if (ctx.isIdent('new')) {
    const kw = ctx.next();
    return { kind: 'New', target: parsePostfix(ctx), line: kw.line, col: kw.col };
  }
  return parsePostfix(ctx);
}

function parsePostfix(ctx) {
  let expr = parsePrimary(ctx);
  while (true) {
    if (ctx.isOp('.') || ctx.isOp('?.')) {
      const dot = ctx.next();
      const prop = ctx.expectIdent('property name');
      expr = { kind: 'Member', object: expr, property: prop.value, optional: dot.value === '?.', line: dot.line, col: dot.col };
    } else if (ctx.isOp('[')) {
      const br = ctx.next();
      const index = parseExpression(ctx);
      ctx.expectOp(']', 'Add closing `]`');
      expr = { kind: 'Index', object: expr, index, line: br.line, col: br.col };
    } else if (ctx.isOp('(')) {
      const open = ctx.next();
      const args = [];
      while (!ctx.isOp(')') && !ctx.atEnd()) {
        args.push(parseExpression(ctx));
        if (ctx.isOp(',')) ctx.next();
      }
      ctx.expectOp(')', 'Add closing `)`');
      expr = { kind: 'Call', callee: expr, args, line: open.line, col: open.col };
    } else if (ctx.isOp('++') || ctx.isOp('--')) {
      const op = ctx.next();
      expr = { kind: 'Postfix', op: op.value, arg: expr, line: op.line, col: op.col };
    } else {
      break;
    }
  }
  return expr;
}

function parsePrimary(ctx) {
  const t = ctx.peek();

  if (t.type === 'STRING') {
    ctx.next();
    const parts = parseInterpolation(t.value, t.line, t.col, ctx.file);
    return parts
      ? { kind: 'Template', parts, raw: t.value, line: t.line, col: t.col }
      : { kind: 'String', value: t.value, line: t.line, col: t.col };
  }
  if (t.type === 'NUMBER') {
    ctx.next();
    return { kind: 'Number', value: t.value, line: t.line, col: t.col };
  }
  if (t.type === 'UNIT') {
    ctx.next();
    return { kind: 'Unit', value: t.value, number: t.number, unit: t.unit, line: t.line, col: t.col };
  }
  if (t.type === 'COLOR') {
    ctx.next();
    return { kind: 'Color', value: t.value, line: t.line, col: t.col };
  }
  if (t.type === 'IDENT') {
    ctx.next();
    if (BOOL_WORDS.has(t.value)) return { kind: 'Bool', value: t.value === 'true', line: t.line, col: t.col };
    if (t.value === 'null') return { kind: 'Null', value: null, line: t.line, col: t.col };
    return { kind: 'Ident', name: t.value, line: t.line, col: t.col };
  }
  if (ctx.isOp('[')) {
    const open = ctx.next();
    const items = [];
    while (!ctx.isOp(']') && !ctx.atEnd()) {
      if (ctx.isOp('...')) {
        const sp = ctx.next();
        items.push({ kind: 'Spread', arg: parseExpression(ctx), line: sp.line, col: sp.col });
      } else {
        items.push(parseExpression(ctx));
      }
      if (ctx.isOp(',')) ctx.next();
    }
    ctx.expectOp(']', 'Add closing `]`');
    return { kind: 'List', items, line: open.line, col: open.col };
  }
  if (ctx.isOp('{')) {
    const open = ctx.next();
    const entries = [];
    while (!ctx.isOp('}') && !ctx.atEnd()) {
      if (ctx.isOp('...')) {
        const sp = ctx.next();
        entries.push({ spread: true, value: parseExpression(ctx), line: sp.line, col: sp.col });
        if (ctx.isOp(',')) ctx.next();
        continue;
      }
      const kTok = ctx.peek();
      if (kTok.type !== 'IDENT' && kTok.type !== 'STRING') {
        throw new RookSyntaxError(`Expected object key in ${ctx.file}`, kTok.line, kTok.col);
      }
      ctx.next();
      if (kTok.type === 'IDENT' && (ctx.isOp(',') || ctx.isOp('}'))) {
        entries.push({ key: kTok.value, value: { kind: 'Ident', name: kTok.value, line: kTok.line, col: kTok.col } });
        if (ctx.isOp(',')) ctx.next();
        continue;
      }
      ctx.expectOp(':', 'Object entries use `key: value`');
      const value = parseExpression(ctx);
      entries.push({ key: kTok.value, value });
      if (ctx.isOp(',')) ctx.next();
    }
    ctx.expectOp('}', 'Add closing `}`');
    return { kind: 'Object', entries, line: open.line, col: open.col };
  }
  if (ctx.isOp('(')) {
    ctx.next();
    const expr = parseExpression(ctx);
    ctx.expectOp(')', 'Add closing `)`');
    return expr;
  }

  throw new RookSyntaxError(`Unexpected token '${t.value || t.type}' in ${ctx.file}`, t.line, t.col);
}

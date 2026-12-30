/**
 * Rook Stage 1 — Zero-Dependency Lexer (`src/lexer.mjs`)
 * Cuts raw `.rk` text into labeled tokens with exact `line:col` positions.
 */

export class RookSyntaxError extends Error {
  constructor(message, line = 1, col = 1, hint = '') {
    super(`Line ${line}:${col} — ${message}${hint ? ` (${hint})` : ''}`);
    this.name = 'RookSyntaxError';
    this.line = line;
    this.col = col;
    this.hint = hint;
  }
}

const CSS_UNITS = new Set([
  'px', '%', 'vh', 'vw', 'rem', 'em', 'dvh', 'svh', 'dvw', 'svw', 'lvh', 'lvw',
  'vmin', 'vmax', 'ch', 'fr', 'ms', 's', 'deg', 'rad', 'turn',
  'cqw', 'cqh', 'cqmin', 'cqmax', 'ex', 'cap', 'pt', 'pc',
]);
const TWO_CHAR_OPS = new Set(['+=', '-=', '==', '!=', '<=', '>=', '&&', '||', '=>', '??', '?.', '++', '--', '**']);
const SINGLE_OPS = new Set(['{', '}', '(', ')', '[', ']', ',', '.', ':', '?', '+', '-', '*', '/', '%', '=', '!', '<', '>']);

function hexToRgba(hex, alphaPct) {
  let clean = hex.slice(1);
  if (clean.length === 3) clean = clean.split('').map((c) => c + c).join('');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = Number((alphaPct / 100).toFixed(3));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * Convert `.rk` source text into an array of tokens ending with `{ type: 'EOF' }`.
 */
export function tokenize(source, file = 'index.rk') {
  const src = String(source || '');
  const tokens = [];
  tokens.source = src;
  let i = 0;
  let line = 1;
  let col = 1;

  const pushTok = (tok, startIdx) => {
    tok.start = startIdx;
    tok.end = i;
    tokens.push(tok);
  };

  const advance = (count = 1) => {
    for (let k = 0; k < count; k++) {
      if (src[i] === '\n') { line++; col = 1; }
      else col++;
      i++;
    }
  };

  while (i < src.length) {
    const ch = src[i];

    // 1. Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      advance();
      continue;
    }

    // 2. Single-line `//` and block `/* ... */` comments
    if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') advance();
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const commentLine = line;
      const commentCol = col;
      advance(2);
      let closed = false;
      while (i < src.length) {
        if (src[i] === '*' && src[i + 1] === '/') {
          advance(2);
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) {
        throw new RookSyntaxError(`Unclosed block comment in ${file}`, commentLine, commentCol, 'Add closing */');
      }
      continue;
    }

    const startLine = line;
    const startCol = col;
    const startIdx = i;

    // 3. Double- or single-quoted string literals `"..."` / `'...'`
    if (ch === '"' || ch === "'") {
      const quote = ch;
      advance(); // skip opening quote
      let val = '';
      let closed = false;
      while (i < src.length) {
        if (src[i] === '\\' && i + 1 < src.length) {
          const next = src[i + 1];
          val += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          advance(2);
          continue;
        }
        if (src[i] === quote) {
          advance();
          closed = true;
          break;
        }
        if (src[i] === '\n') {
          throw new RookSyntaxError(`Unclosed string in ${file}`, startLine, startCol, `Add closing ${quote} before the end of the line`);
        }
        val += src[i];
        advance();
      }
      if (!closed) {
        throw new RookSyntaxError(`Unclosed string in ${file}`, startLine, startCol, `Add closing ${quote}`);
      }
      pushTok({ type: 'STRING', value: val, line: startLine, col: startCol }, startIdx);
      continue;
    }

    // 4. Unquoted hex color literals `#fff`, `#09090b`, `#3b82f680`, and `#fff/10`
    if (ch === '#') {
      let raw = '#';
      advance();
      while (i < src.length && /[0-9a-fA-F]/.test(src[i])) {
        raw += src[i];
        advance();
      }
      if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(raw)) {
        throw new RookSyntaxError(`Invalid hex color '${raw}'`, startLine, startCol, 'Use #rgb, #rrggbb, or #rrggbbaa');
      }
      if (src[i] === '/' && /[0-9]/.test(src[i + 1] || '')) {
        advance(); // skip '/'
        let alphaStr = '';
        while (i < src.length && /[0-9]/.test(src[i])) { alphaStr += src[i]; advance(); }
        const alphaPct = Number(alphaStr);
        if (alphaPct > 100 || raw.length === 5 || raw.length === 9) {
          throw new RookSyntaxError(`Invalid color alpha '${raw}/${alphaStr}'`, startLine, startCol, 'Use #rgb/0..100 or #rrggbb/0..100');
        }
        pushTok({ type: 'COLOR', value: hexToRgba(raw, alphaPct), raw: `${raw}/${alphaStr}`, line: startLine, col: startCol }, startIdx);
      } else {
        pushTok({ type: 'COLOR', value: raw, line: startLine, col: startCol }, startIdx);
      }
      continue;
    }

    // 5. Numbers & CSS units (`24`, `0.5`, `.5`, `12px`, `100%`, `100vh`)
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let numStr = '';
      if (ch === '.') {
        numStr = '0.';
        advance();
        while (i < src.length && /[0-9]/.test(src[i])) { numStr += src[i]; advance(); }
      } else {
        while (i < src.length && /[0-9]/.test(src[i])) { numStr += src[i]; advance(); }
        if (src[i] === '.' && /[0-9]/.test(src[i + 1] || '')) {
          numStr += '.';
          advance();
          while (i < src.length && /[0-9]/.test(src[i])) { numStr += src[i]; advance(); }
        }
      }
      let unit = '';
      if (src[i] === '%') {
        unit = '%';
        advance();
      } else {
        const rest = src.slice(i, i + 5);
        const um = rest.match(/^[a-zA-Z]+/);
        if (um && CSS_UNITS.has(um[0].toLowerCase())) {
          unit = um[0].toLowerCase();
          advance(unit.length);
        }
      }
      if (unit) {
        pushTok({ type: 'UNIT', value: `${numStr}${unit}`, number: Number(numStr), unit, line: startLine, col: startCol }, startIdx);
      } else {
        pushTok({ type: 'NUMBER', value: Number(numStr), line: startLine, col: startCol }, startIdx);
      }
      continue;
    }

    // 6. Identifiers & keywords (`page`, `col`, `pad_left`, `on_click`)
    if (/[A-Za-z_]/.test(ch)) {
      let name = '';
      while (i < src.length && /[A-Za-z0-9_-]/.test(src[i])) {
        // Keep `-` only inside CSS/identifier names when followed by a word char (never swallow `a - b` or `x-1` minus op)
        if (src[i] === '-' && !/[A-Za-z]/.test(src[i + 1] || '')) break;
        name += src[i];
        advance();
      }
      pushTok({ type: 'IDENT', value: name, line: startLine, col: startCol }, startIdx);
      continue;
    }

    // 7. Spread (`...`), two-char, and single-char operators/punctuation
    if (src.slice(i, i + 3) === '...') {
      advance(3);
      pushTok({ type: 'OP', value: '...', line: startLine, col: startCol }, startIdx);
      continue;
    }
    const two = src.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      advance(2);
      pushTok({ type: 'OP', value: two, line: startLine, col: startCol }, startIdx);
      continue;
    }
    if (SINGLE_OPS.has(ch)) {
      advance();
      pushTok({ type: 'OP', value: ch, line: startLine, col: startCol }, startIdx);
      continue;
    }

    if (ch === ';') {
      throw new RookSyntaxError(`Unexpected character ';'`, startLine, startCol, "Remove ';' — Rook doesn't need semicolons");
    }

    throw new RookSyntaxError(`Unexpected character '${ch}'`, startLine, startCol);
  }

  pushTok({ type: 'EOF', value: '', line, col }, i);
  return tokens;
}

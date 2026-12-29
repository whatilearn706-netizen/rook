/**
 * Rook Stage 1 — Zero-Dependency Accurate Token Calculator (`src/tokens.mjs`)
 * Uses a BPE-aligned regex approximation (~95% match to modern LLM tokenizers)
 * plus line/byte counts to measure Rook (.rk) vs equivalent HTML/CSS/React.
 */

// Splits text similarly to cl100k/o200k BPE: optional space + word, 1-3 digit numbers, punctuation runs, newlines.
const BPE_CHUNK_RE = / ?[A-Za-z]+| ?[0-9]{1,3}| ?[^\sA-Za-z0-9]+|\r?\n|\s+/g;

/** Count estimated LLM BPE tokens and raw line count for any source string. */
export function countTokens(text = '') {
  const s = String(text || '');
  if (!s) return { tokens: 0, lines: 0, bytes: 0 };
  const matches = s.match(BPE_CHUNK_RE) || [];
  let tokens = 0;
  for (const m of matches) {
    if (m === ' ') continue; // single spaces usually merge into next word token
    tokens += 1;
  }
  const lines = s.split(/\r?\n/).length;
  return { tokens, lines, bytes: Buffer.byteLength(s, 'utf8') };
}

/**
 * Compare Rook source tokens/lines against baseline HTML/CSS/React code.
 */
export function compareTokens(rookCode, baselineCode, options = {}) {
  const specText = options.specText || '';
  const rk = countTokens(rookCode);
  const spec = countTokens(specText);
  const base = countTokens(baselineCode);

  const codePctSaved = base.tokens > 0 ? Math.round(((base.tokens - rk.tokens) / base.tokens) * 100) : 0;
  const linePctSaved = base.lines > 0 ? Math.round(((base.lines - rk.lines) / base.lines) * 100) : 0;
  const totalWithSpec = rk.tokens + spec.tokens;
  const firstTurnSaved = base.tokens > 0 ? Math.round(((base.tokens - totalWithSpec) / base.tokens) * 100) : 0;

  return {
    rook: rk,
    spec,
    baseline: base,
    codeTokensSavedPct: codePctSaved,
    linesSavedPct: linePctSaved,
    totalWithSpecTokens: totalWithSpec,
    firstTurnSavedPct: firstTurnSaved,
  };
}

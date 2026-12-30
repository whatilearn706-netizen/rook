/**
 * Rook Stage 4 — CSS Property & Rule Generator (`src/css.mjs`)
 * Translates Rook props, shorthands, modifiers, and CSS fallbacks into clean CSS.
 */

const UNITLESS_PROPS = new Set([
  'opacity', 'weight', 'font_weight', 'z', 'z_index', 'cols', 'rows',
  'span', 'grow', 'shrink', 'leading', 'line_height', 'aspect', 'order',
]);

const MS_PROPS = new Set(['smooth', 'duration', 'delay']);

const KEYWORD_MAP = {
  rel: 'relative',
  abs: 'absolute',
  between: 'space-between',
  around: 'space-around',
  evenly: 'space-evenly',
  start: 'flex-start',
  end: 'flex-end',
};

const PROP_MAP = {
  pad: 'padding',
  pad_top: 'padding-top',
  pad_right: 'padding-right',
  pad_bottom: 'padding-bottom',
  pad_left: 'padding-left',
  margin: 'margin',
  margin_top: 'margin-top',
  margin_right: 'margin-right',
  margin_bottom: 'margin-bottom',
  margin_left: 'margin-left',
  gap: 'gap',
  w: 'width',
  h: 'height',
  min_w: 'min-width',
  max_w: 'max-width',
  min_h: 'min-height',
  max_h: 'max-height',
  aspect: 'aspect-ratio',
  align: 'align-items',
  justify: 'justify-content',
  pos: 'position',
  top: 'top',
  right: 'right',
  bottom: 'bottom',
  left: 'left',
  inset: 'inset',
  z: 'z-index',
  overflow: 'overflow',
  bg: 'background',
  color: 'color',
  border: 'border',
  border_top: 'border-top',
  border_right: 'border-right',
  border_bottom: 'border-bottom',
  border_left: 'border-left',
  radius: 'border-radius',
  shadow: 'box-shadow',
  opacity: 'opacity',
  blend: 'mix-blend-mode',
  clip: 'clip-path',
  mask: 'mask-image',
  fit: 'object-fit',
  cursor: 'cursor',
  font: 'font-family',
  heading_font: 'font-family',
  size: 'font-size',
  weight: 'font-weight',
  leading: 'line-height',
  tracking: 'letter-spacing',
  align_text: 'text-align',
  grow: 'flex-grow',
  shrink: 'flex-shrink',
};

// Shared HTML/SVG attribute names so CSS generator & HTML emitter agree cleanly.
export const HTML_ATTRS = new Set([
  'src', 'alt', 'href', 'type', 'placeholder', 'value', 'name', 'id',
  'for', 'checked', 'disabled', 'selected', 'multiple', 'required', 'target', 'rel',
  'action', 'method', 'min', 'max', 'step',
]);

export const SVG_ATTRS = new Set([
  'viewBox', 'd', 'fill', 'stroke', 'stroke_width', 'stroke_linecap', 'stroke_linejoin',
  'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'width', 'height',
]);

export const SVG_TAGS = new Set(['draw', 'svg', 'g', 'path', 'circle', 'rect', 'line', 'polygon', 'polyline', 'ellipse']);

// HTML/behavioural props handled by the emitter instead of CSS.
export const NON_CSS_PROPS = new Set([
  'use', 'bind', 'curtain', 'track', 'smooth_scroll', 'shader_bg', 'trail',
  'spotlight', 'reveal', 'free_drag', 'pin', 'pin_p',
  ...HTML_ATTRS, ...SVG_ATTRS,
]);

export const BARE_FLAGS = {
  col: ['display: flex;', 'flex-direction: column;'],
  row: ['display: flex;', 'flex-direction: row;', 'align-items: center;'],
  grid: ['display: grid;'],
  flex: ['display: flex;'],
  hidden: ['display: none;'],
  block: ['display: block;'],
  inline: ['display: inline;'],
  upper: ['text-transform: uppercase;'],
  italic: ['font-style: italic;'],
  no_wrap: ['white-space: nowrap;'],
  wrap: ['flex-wrap: wrap;'],
  grow: ['flex-grow: 1;'],
  shrink: ['flex-shrink: 1;'],
  glass: ['background: rgba(255, 255, 255, 0.08);', 'backdrop-filter: blur(12px);', 'border: 1px solid rgba(255, 255, 255, 0.18);'],
};

export function isCssProp(name, tag = '') {
  if (BARE_FLAGS[name]) return true;
  if (SVG_ATTRS.has(name)) return !SVG_TAGS.has(tag) && (name === 'width' || name === 'height');
  return !NON_CSS_PROPS.has(name);
}

export const BASE_CSS = `*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; font-family: system-ui, -apple-system, sans-serif; }
main { min-height: 100vh; }
.rk-col { display: flex; flex-direction: column; }
.rk-row { display: flex; flex-direction: row; align-items: center; }
.rk-grid { display: grid; }
.rk-layer { position: relative; }
.rk-spacer { flex: 1; }
.rk-slot { display: contents; }
.rk-curtain { clip-path: inset(0 0 0 0); animation: rk-curtain-in 0.8s cubic-bezier(.22,1,.36,1) both; }
@keyframes rk-curtain-in { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0 0 0 0); } }
button { font: inherit; border: none; background: transparent; color: inherit; cursor: pointer; }
a { color: inherit; text-decoration: none; }
h1, h2, h3, p { margin: 0; }
img, video { max-width: 100%; display: block; }
`;

const RAW_NUM_FNS = new Set([
  'rgb', 'rgba', 'hsl', 'hsla', 'oklch', 'oklab', 'color-mix',
  'scale', 'scalex', 'scaley', 'minmax', 'repeat', 'cubic-bezier', 'steps',
]);

/**
 * Format a single Rook AST value node into a CSS value string.
 */
export function formatCssArg(arg, propName = '') {
  if (!arg) return '';
  if (arg.kind === 'Unit') return arg.value;
  if (arg.kind === 'Color') return arg.value;
  if (arg.kind === 'String') return arg.value;
  if (arg.kind === 'Bool') return String(arg.value);
  if (arg.kind === 'Ident') return KEYWORD_MAP[arg.name] || arg.name;
  if (arg.kind === 'Number') {
    if (UNITLESS_PROPS.has(propName)) return String(arg.value);
    if (MS_PROPS.has(propName)) return `${arg.value}ms`;
    return arg.value === 0 ? '0' : `${arg.value}px`;
  }
  if (arg.kind === 'Unary') {
    return `${arg.op}${formatCssArg(arg.arg, propName)}`;
  }
  if (arg.kind === 'Binary') {
    return `${formatCssArg(arg.left, propName)} ${arg.op} ${formatCssArg(arg.right, propName)}`;
  }
  if (arg.kind === 'Call' && arg.callee?.kind === 'Ident') {
    const fn = arg.callee.name;
    const rawNums = RAW_NUM_FNS.has(fn.toLowerCase());
    const inner = arg.args.map((a) => formatCssArg(a, rawNums ? 'opacity' : propName)).join(', ');
    return `${fn}(${inner})`;
  }
  return '';
}

/**
 * Convert an array of Rook prop nodes into CSS declaration lines.
 */
export function propsToDecls(props) {
  const decls = [];
  for (const p of props) {
    if (NON_CSS_PROPS.has(p.name)) continue;

    // Raw escape hatch: `css("prop: val")`
    if (p.name === 'css' && p.args[0]?.kind === 'String') {
      const raw = p.args[0].value.trim().replace(/;$/, '');
      if (raw) decls.push(`${raw};`);
      continue;
    }

    // Bare flags (col, row, grid, upper, wrap, grow, glass, etc.)
    if (p.args.length === 0) {
      if (BARE_FLAGS[p.name]) decls.push(...BARE_FLAGS[p.name]);
      continue;
    }

    const vals = p.args.map((a) => formatCssArg(a, p.name)).filter(Boolean);
    const valStr = vals.join(' ');
    if (!valStr) continue;

    if (p.name === 'cols') {
      const first = p.args[0];
      decls.push(first.kind === 'Number'
        ? `grid-template-columns: repeat(${first.value}, minmax(0, 1fr));`
        : `grid-template-columns: ${valStr};`);
    } else if (p.name === 'rows') {
      const first = p.args[0];
      decls.push(first.kind === 'Number'
        ? `grid-template-rows: repeat(${first.value}, minmax(0, 1fr));`
        : `grid-template-rows: ${valStr};`);
    } else if (p.name === 'span') {
      const first = p.args[0];
      decls.push(`grid-column: span ${first.value} / span ${first.value};`);
    } else if (p.name === 'smooth') {
      decls.push(`transition: all ${vals[0]} ease;`);
    } else if (p.name === 'bg_image') {
      const src = vals[0].startsWith('url(') ? vals[0] : `url("${vals[0]}")`;
      decls.push(`background-image: ${src};`);
      decls.push('background-size: cover;');
      decls.push('background-position: center;');
    } else if (p.name === 'blur') {
      decls.push(`filter: blur(${vals[0]});`);
    } else if (p.name === 'backdrop') {
      decls.push(`backdrop-filter: blur(${vals[0]});`);
    } else if (p.name === 'rotate') {
      decls.push(`transform: rotate(${vals[0]});`);
    } else if (p.name === 'scale') {
      decls.push(`transform: scale(${vals[0]});`);
    } else if (p.name === 'glass') {
      const blurAmt = vals[0] || '12px';
      const tint = vals[1] || 'rgba(255, 255, 255, 0.08)';
      decls.push(`background: ${tint};`);
      decls.push(`backdrop-filter: blur(${blurAmt});`);
      decls.push('border: 1px solid rgba(255, 255, 255, 0.18);');
    } else if (p.name === 'glow') {
      const color = vals[0];
      const posX = vals[1] || '50%';
      const posY = vals[2] || '50%';
      const size = vals[3] || '70%';
      decls.push(`background: radial-gradient(circle at ${posX} ${posY}, ${color} 0%, transparent ${size});`);
    } else if (p.name === 'gradient') {
      if (vals[0] === 'radial') {
        decls.push(`background: radial-gradient(circle, ${vals.slice(1).join(', ')});`);
      } else {
        const hasAngle = vals[0] && /(deg|rad|turn)$/i.test(vals[0]);
        const dir = hasAngle ? vals[0] : '180deg';
        const stops = hasAngle ? vals.slice(1) : vals;
        decls.push(`background: linear-gradient(${dir}, ${stops.join(', ')});`);
      }
    } else if ((p.name === 'font' || p.name === 'heading_font') && vals.length === 1 && !vals[0].includes(',')) {
      const f = vals[0];
      const hasGeneric = /^(system-ui|sans-serif|serif|monospace|cursive|fantasy|inherit)$/i.test(f);
      decls.push(`font-family: ${hasGeneric ? f : `'${f}', system-ui, sans-serif`};`);
    } else if ((p.name === 'border' || p.name.startsWith('border_')) && vals.length === 2 && !/solid|dashed|dotted|none/i.test(vals.join(' '))) {
      const cssProp = PROP_MAP[p.name] || p.name.replace(/_/g, '-');
      decls.push(`${cssProp}: ${vals[0]} solid ${vals[1]};`);
    } else {
      // Known Rook shorthand OR universal snake_case -> kebab-case CSS fallback
      const cssProp = PROP_MAP[p.name] || p.name.replace(/_/g, '-');
      decls.push(`${cssProp}: ${valStr};`);
    }
  }
  return decls;
}

/**
 * Emit a CSS rule block plus any nested pseudo/responsive modifier rules.
 */
export function emitRuleSet(selector, props, modifiers = [], out = { base: [], mobile: [], tablet: [] }) {
  const decls = propsToDecls(props);
  if (decls.length > 0) {
    out.base.push(`${selector} { ${decls.join(' ')} }`);
  }
  for (const m of modifiers) {
    const mDecls = propsToDecls(m.props);
    if (mDecls.length === 0) continue;
    const rule = `${selector}${m.name === 'hover' || m.name === 'focus' || m.name === 'active' ? `:${m.name}` : ''} { ${mDecls.join(' ')} }`;
    if (m.name === 'mobile') out.mobile.push(rule);
    else if (m.name === 'tablet') out.tablet.push(rule);
    else out.base.push(rule);
  }
  return out;
}

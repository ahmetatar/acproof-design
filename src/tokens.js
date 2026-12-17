/**
 * tokens.json: design tokens in the W3C Design Tokens (DTCG) format.
 *
 * A token is an object with `$value` (and `$type`, here or inherited from a parent group's `$type`).
 * Groups nest; a token's path is its keys joined with dots: `color.text.primary`.
 * A value may be an alias to another token of the same type: `"{color.palette.gray.900}"`.
 * A color may differ by mode: `"$value": { "light": "#111111", "dark": "{color.palette.gray.50}" }`.
 */

/** The token types acproof knows (DTCG names). */
export const TOKEN_TYPES = ['color', 'dimension', 'number', 'fontFamily', 'fontWeight', 'duration', 'typography'];
/** The modes a color can differ by. */
export const MODES = ['light', 'dark'];
/** iOS Dynamic Type text styles a typography token can scale with (`textStyle`). */
export const TEXT_STYLES = ['largeTitle', 'title', 'title2', 'title3', 'headline', 'subheadline', 'body', 'callout', 'footnote', 'caption', 'caption2'];
/** Each text style's size in points at the default Dynamic Type size (Large): the system font's size on iOS. */
export const TEXT_STYLE_SIZES = {
  largeTitle: 34, title: 28, title2: 22, title3: 20, headline: 17, subheadline: 15, body: 17, callout: 16, footnote: 13, caption: 12, caption2: 11,
};

const WEIGHT_NAMES = {
  thin: 100, hairline: 100, 'extra-light': 200, 'ultra-light': 200, light: 300, normal: 400, regular: 400, book: 400,
  medium: 500, 'semi-bold': 600, 'demi-bold': 600, bold: 700, 'extra-bold': 800, 'ultra-bold': 800, black: 900, heavy: 900,
};
const NAME = /^[A-Za-z0-9_-]+$/;
const ALIAS = /^\{([^{}]+)\}$/;
const HEX = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/**
 * Parses and resolves tokens.json.
 * Returns { tokens: [{ path, type, description, value: { light, dark } }], errors }.
 * Every value is resolved (no aliases left) and normalised: colors `#rrggbbaa` lowercase,
 * dimensions and font sizes in points, durations in ms, weights 100–900, typography as an object.
 */
export function loadTokens(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return { tokens: [], errors: [`tokens.json is not valid JSON: ${e.message}`] };
  }
  if (!isObject(json)) return { tokens: [], errors: ['tokens.json must be an object of token groups'] };

  const raw = new Map();
  const errors = [];
  collect(json, [], undefined, raw, errors);
  if (raw.size === 0) errors.push('tokens.json defines no tokens');

  const resolved = new Map();
  const tokens = [];
  for (const token of raw.values()) {
    const value = {};
    let ok = true;
    for (const mode of MODES) {
      try {
        value[mode] = resolve(token.path, mode, raw, resolved, []);
      } catch (e) {
        errors.push(`${token.path}: ${e.message}`);
        ok = false;
        break;
      }
    }
    if (ok) tokens.push({ path: token.path, type: token.type, description: token.description, value });
  }
  return { tokens, errors: [...new Set(errors)] };
}

/** Walks a group: every token into `out` (path → { path, type, raw, description }), every bad name or shape into `errors`. */
function collect(node, path, inheritedType, out, errors) {
  const type = node.$type ?? inheritedType;
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith('$')) continue;
    const here = [...path, key];
    const name = here.join('.');
    if (!NAME.test(key)) {
      errors.push(`${name}: a name may only use letters, digits, - and _`);
      continue;
    }
    if (!isObject(child)) {
      errors.push(`${name}: expected a token (with $value) or a group`);
      continue;
    }
    if (!('$value' in child)) {
      collect(child, here, type, out, errors);
      continue;
    }
    const tokenType = child.$type ?? type;
    if (here.length < 2) errors.push(`${name}: put the token in a group (e.g. color.${key})`);
    else if (!TOKEN_TYPES.includes(tokenType)) errors.push(`${name}: $type must be one of ${TOKEN_TYPES.join(', ')} (here or on a parent group)`);
    else out.set(name, { path: name, type: tokenType, raw: child.$value, description: typeof child.$description === 'string' ? child.$description : '' });
  }
}

/** A token's value in `mode`, aliases followed; cached in `resolved`. `stack`: the aliases being followed, to find a cycle. */
function resolve(path, mode, raw, resolved, stack) {
  const key = `${path}@${mode}`;
  if (resolved.has(key)) return resolved.get(key);
  if (stack.includes(path)) throw new Error(`alias cycle: ${[...stack, path].join(' → ')}`);
  const token = raw.get(path);
  const value = resolveValue(token.raw, token.type, mode, raw, resolved, [...stack, path]);
  resolved.set(key, value);
  return value;
}

/** Follows an alias, or normalises a literal of `type`. */
function resolveValue(value, type, mode, raw, resolved, stack) {
  const alias = typeof value === 'string' && ALIAS.exec(value);
  if (alias) {
    const target = raw.get(alias[1]);
    if (!target) throw new Error(`alias {${alias[1]}} names no token`);
    if (target.type !== type) throw new Error(`alias {${alias[1]}} is a ${target.type}, expected a ${type}`);
    return resolve(alias[1], mode, raw, resolved, stack);
  }
  switch (type) {
    case 'color': {
      if (isObject(value)) {
        const keys = Object.keys(value).sort();
        if (keys.join(',') !== 'dark,light') throw new Error('a color by mode needs exactly "light" and "dark"');
        return resolveValue(value[mode], type, mode, raw, resolved, stack);
      }
      if (typeof value !== 'string' || !HEX.test(value)) throw new Error(`color must be #rrggbb or #rrggbbaa, got ${JSON.stringify(value)}`);
      return (value.length === 7 ? `${value}ff` : value).toLowerCase();
    }
    case 'dimension':
      return dimension(value);
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`number expected, got ${JSON.stringify(value)}`);
      return value;
    case 'duration': {
      const m = typeof value === 'number' ? [null, value] : /^(\d+(?:\.\d+)?)ms$/.exec(String(value));
      if (!m) throw new Error(`duration must be a number of ms or "200ms", got ${JSON.stringify(value)}`);
      return Number(m[1]);
    }
    case 'fontFamily': {
      const family = Array.isArray(value) ? value[0] : value;
      if (typeof family !== 'string' || !family.trim()) throw new Error('fontFamily must be a font name, or "system"');
      return family.trim();
    }
    case 'fontWeight':
      return weight(value);
    case 'typography':
      return typography(value, mode, raw, resolved, stack);
    default:
      throw new Error(`unknown type ${type}`);
  }
}

/** A typography value: each part resolved and checked, letterSpacing 0 and textStyle body by default. */
function typography(value, mode, raw, resolved, stack) {
  if (!isObject(value)) throw new Error('typography must be an object with fontFamily, fontSize, fontWeight and lineHeight');
  const part = (name, type) => {
    if (!(name in value)) throw new Error(`typography needs ${name}`);
    try {
      return resolveValue(value[name], type, mode, raw, resolved, stack);
    } catch (e) {
      throw new Error(`${name}: ${e.message}`);
    }
  };
  const out = {
    fontFamily: part('fontFamily', 'fontFamily'),
    fontSize: part('fontSize', 'dimension'),
    fontWeight: part('fontWeight', 'fontWeight'),
    lineHeight: part('lineHeight', 'number'),
    letterSpacing: 'letterSpacing' in value ? part('letterSpacing', 'dimension') : 0,
    textStyle: value.textStyle ?? 'body',
  };
  if (!(out.fontSize > 0)) throw new Error('fontSize must be above 0');
  if (out.lineHeight < 1 || out.lineHeight > 3) throw new Error('lineHeight is a multiple of fontSize, between 1 and 3');
  if (!TEXT_STYLES.includes(out.textStyle)) throw new Error(`textStyle must be one of ${TEXT_STYLES.join(', ')}`);
  const extra = Object.keys(value).filter((k) => !['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'textStyle'].includes(k));
  if (extra.length) throw new Error(`typography does not take ${extra.join(', ')}`);
  return out;
}

/** A dimension in points: 16, "16", "16px", "16pt" or { value: 16, unit: "px" }. */
function dimension(value) {
  let n = null;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && /^-?\d+(?:\.\d+)?(?:px|pt)?$/.test(value)) n = parseFloat(value);
  else if (isObject(value) && typeof value.value === 'number' && ['px', 'pt'].includes(value.unit)) n = value.value;
  if (n == null || !Number.isFinite(n)) throw new Error(`dimension must be a number of points ("16", "16px" or {"value": 16, "unit": "px"}), got ${JSON.stringify(value)}`);
  return n;
}

/** A font weight 100–900, from a number or a name. */
function weight(value) {
  const n = typeof value === 'number' ? value : WEIGHT_NAMES[String(value).toLowerCase()];
  if (!Number.isInteger(n) || n < 100 || n > 900 || n % 100 !== 0) throw new Error(`fontWeight must be 100–900 in steps of 100, or a name (regular, bold…), got ${JSON.stringify(value)}`);
  return n;
}

/**
 * WCAG 2 contrast ratio of a foreground color over a background; translucent colors are composited first (over
 * white in light mode, black in dark mode).
 * @param {string} fg `#rrggbbaa`
 * @param {string} bg `#rrggbbaa`
 * @param {'light' | 'dark'} [mode]
 * @returns {number} from 1 to 21
 */
export function contrastRatio(fg, bg, mode = 'light') {
  const backdrop = mode === 'dark' ? [0, 0, 0] : [255, 255, 255];
  const b = over(rgba(bg), backdrop);
  const f = over(rgba(fg), b);
  const [l1, l2] = [luminance(f), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** `#rrggbbaa` → [r, g, b, a], 0–255. */
function rgba(hex) {
  const v = hex.slice(1);
  return [0, 2, 4, 6].map((i) => parseInt(v.slice(i, i + 2), 16));
}

/** A translucent color composited over an opaque one. */
function over([r, g, b, a], under) {
  const alpha = a / 255;
  return [r, g, b].map((c, i) => c * alpha + under[i] * (1 - alpha));
}

/** WCAG relative luminance of an sRGB color. */
function luminance(rgb) {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** True for a plain object (not null, not an array). */
function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

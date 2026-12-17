import { readFileSync, writeFileSync } from 'node:fs';
import { AcproofError, git, hashFile, lockProblems, recordWrites, tmd } from './acproof.js';
import { CSS_FILE, SPECIMEN_FILE, SWIFTUI_FILE, css, specimen, swiftui } from './generate.js';
import { TEXT_STYLE_SIZES, contrastRatio, loadTokens } from './tokens.js';

/**
 * The design system: one per project, locked by a human like a spec, binding on every feature.
 *
 *   <dir>/DESIGN.md     intent, outputs, contrast pairs, forbidden raw values, allowed exceptions
 *   <dir>/tokens.json   the tokens (W3C DTCG), the only source of colors, type, spacing, radius
 *   <dir>/specimen.html every token on one page (generated)
 *   <dir>/lock.json     sha256 of DESIGN.md, tokens.json and every generated file (acproof design approve)
 *
 * Code for each target in ## Outputs is generated from tokens.json (acproof design build), never written by hand.
 */

/** @typedef {any} Project acproof's project (its src/lib/project.js) */

/** The design system's folder when config.json does not say ("extensions": { "design": { "dir": ... } }). */
export const DEFAULT_DIR = 'docs/design';

/**
 * The design system's folder: the design extension's "dir" in config.json, else DEFAULT_DIR.
 * @param {Project} project
 * @returns {string}
 */
export function designDir(project) {
  const dir = project.extensionConfig('design').dir;
  return dir === undefined ? DEFAULT_DIR : checkDir(dir);
}

/**
 * A design system folder as config.json may hold it: relative, inside the repository. Throws on anything else.
 * @param {unknown} dir
 * @returns {string} without a trailing slash
 */
export function checkDir(dir) {
  const clean = typeof dir === 'string' ? dir.trim().replace(/\/+$/, '') : '';
  if (!clean || clean.startsWith('/') || clean.split('/').includes('..')) {
    throw new AcproofError(`the design system's folder ("dir" of the design extension in .acproof/config.json) is a folder in the repository, such as "${DEFAULT_DIR}"; it is ${JSON.stringify(dir)}.`);
  }
  return clean;
}

/** Targets acproof can generate code for: name → { file in the output folder, generator, default forbidden patterns }. */
export const TARGETS = {
  swiftui: {
    file: SWIFTUI_FILE,
    generate: swiftui,
    forbidden: [
      ['**/*.swift', String.raw`\b(?:SwiftUI\.)?Color\(\s*(?:red|hue|white|\.sRGB|\.displayP3|uiColor|cgColor|"|\.)`, 'a raw or system color: use DS.Color'],
      ['**/*.swift', String.raw`\bUIColor\(|\bUIColor\.(?:system|label|secondaryLabel|black|white|red|green|blue|gray)`, 'UIKit colors: use DS.Color'],
      ['**/*.swift', String.raw`\bColor\.(?:red|orange|yellow|green|mint|teal|cyan|blue|indigo|purple|pink|brown|white|gray|black)\b`, 'a system color: use DS.Color'],
      ['**/*.swift', String.raw`\.(?:foregroundStyle|foregroundColor|background|tint|fill|stroke|border|shadow)\(\s*(?:color:\s*)?\.(?:red|orange|yellow|green|mint|teal|cyan|blue|indigo|purple|pink|brown|white|gray|black)\b`, 'a system color: use DS.Color'],
      ['**/*.swift', String.raw`\bFont\.(?:system|custom)\(|\.font\(\s*\.(?:system|custom|largeTitle|title|title2|title3|headline|subheadline|body|callout|footnote|caption|caption2)\b`, 'a raw font: use .typography(DS.Typography.<style>)'],
      ['**/*.swift', String.raw`\.fontWeight\(\s*\.`, 'a raw font weight: use a DS.Typography style'],
      ['**/*.swift', String.raw`\.padding\(\s*(?:\.[A-Za-z]+\s*,\s*)?[0-9.]*[1-9]|\b(?:spacing|cornerRadius|radius):\s*[0-9.]*[1-9]|\.cornerRadius\(\s*[0-9.]*[1-9]`, 'a raw spacing or radius: use DS.Spacing / DS.Radius'],
    ],
  },
  css: {
    file: CSS_FILE,
    generate: css,
    forbidden: [
      ['**/*.{css,scss,sass,less}', String.raw`:[^;{}]*#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(`, 'a raw color: use var(--color-…)'],
      ['**/*.{css,scss,sass,less}', String.raw`\bfont-(?:size|weight|family)\s*:(?!\s*(?:var\(|inherit))`, 'a raw font: use the typography variables'],
      ['**/*.{css,scss,sass,less}', String.raw`\b(?:margin|padding|gap|row-gap|column-gap|border-radius)[a-z-]*\s*:[^;{}]*\b[0-9.]*[1-9][0-9.]*(?:px|rem|em)\b`, 'a raw spacing or radius: use var(--spacing-…) / var(--radius-…)'],
      ['**/*.{js,jsx,ts,tsx,vue,svelte,html}', String.raw`['"\x60]#[0-9a-fA-F]{3,8}['"\x60]|\b(?:rgba?|hsla?)\(\s*\d`, 'a raw color: use the CSS variables'],
      ['**/*.{js,jsx,ts,tsx,vue,svelte,html}', String.raw`\b[a-z][a-z-]*-\[(?:#|\d)`, 'a Tailwind arbitrary value: use a token'],
    ],
  },
};

let schema = null;

/**
 * DESIGN.md's typed-markdown schema (`acproof card design`), built once.
 * @returns {any}
 */
export function designSchema() {
  if (schema) return schema;
  const { doc, sections, fields, token, path, text, prose, table } = tmd;
  schema = doc({
    title: text({ example: 'Design system' }),
    sections: sections({
      Intent: prose({ example: 'Calm and readable for shop staff; WCAG AA; light and dark mode.' }),
      Outputs: fields(Object.fromEntries(Object.keys(TARGETS).map((t) => [t, path({ example: t === 'css' ? 'web/src/design' : 'App/Design' }).optional()]))),
      Contrast: table({
        Text: token({ example: 'color.text.primary' }),
        Surface: token({ example: 'color.surface.base' }),
        Min: token({ pattern: /^\d+(?:\.\d+)?$/, example: '4.5' }),
      }),
      Forbidden: table({
        Files: token({ example: '**/*.css' }),
        Pattern: token({ example: '#[0-9a-fA-F]{3,8}\\b' }),
        Why: text({ example: 'a raw color: use var(--color-…)' }),
      }),
      Allowed: table({ Files: token({ example: 'vendor/**' }), Why: text({ example: 'third-party code' }) }),
    }),
  });
  return schema;
}

/**
 * The design system's files, relative to the repository root.
 * @param {string} dir the design system's folder
 * @returns {{ dir: string, doc: string, tokens: string, specimen: string, lock: string }}
 */
export function designPaths(dir) {
  return {
    dir,
    doc: `${dir}/DESIGN.md`,
    tokens: `${dir}/tokens.json`,
    specimen: `${dir}/${SPECIMEN_FILE}`,
    lock: `${dir}/lock.json`,
  };
}

/**
 * DESIGN.md, read with typed-markdown against the design schema (`acproof card design`):
 *   ## Intent     what the design is for, in the human's words
 *   ## Outputs    - **<target>:** `<folder>`        (one per target acproof generates for)
 *   ## Contrast   | Text | Surface | Min |          (a text color token on a surface token, the minimum WCAG ratio)
 *   ## Forbidden  | Files | Pattern | Why |         (raw values the code must not use; a | in a pattern is \|)
 *   ## Allowed    | Files | Why |                   (files the Forbidden list skips; no rows for none)
 * @param {string} text
 * @returns {{
 *   intent: string,
 *   outputs: Array<{ target: string, dir: string }>,
 *   contrast: Array<{ fg: string, bg: string, min: number }>,
 *   forbidden: Array<{ glob: string, files: RegExp, pattern: RegExp, source: string, why: string }>,
 *   allowed: Array<{ glob: string, files: RegExp }>,
 *   errors: string[],
 * }} errors: `line:column message (code)` from typed-markdown, then `<Section>: message`
 */
export function parseDesign(text) {
  const { value, errors: read } = tmd.read(text, designSchema());
  const doc = { intent: value.Intent?.md ?? '', outputs: [], contrast: [], forbidden: [], allowed: [], errors: [] };
  doc.errors.push(...read.map((e) => `${e.range.start.line}:${e.range.start.column} ${e.message} (${e.code})`));
  for (const [target, dir] of Object.entries(value.Outputs ?? {})) doc.outputs.push({ target, dir: dir.replace(/\/+$/, '') });
  for (const row of value.Contrast ?? []) doc.contrast.push({ fg: row.Text, bg: row.Surface, min: Number(row.Min) });
  for (const row of value.Forbidden ?? []) {
    try {
      doc.forbidden.push({ glob: row.Files, files: globRegex(row.Files), pattern: new RegExp(row.Pattern), source: row.Pattern, why: row.Why.md });
    } catch (e) {
      doc.errors.push(`Forbidden: \`${row.Files}\` \`${row.Pattern}\`: ${e.message}`);
    }
  }
  for (const row of value.Allowed ?? []) {
    try {
      doc.allowed.push({ glob: row.Files, files: globRegex(row.Files) });
    } catch (e) {
      doc.errors.push(`Allowed: ${e.message}`);
    }
  }
  if (read.length) return doc;
  if (!doc.outputs.length) doc.errors.push(`Outputs: name at least one target (${Object.keys(TARGETS).join(', ')})`);
  if (!doc.contrast.length) doc.errors.push('Contrast: list at least every text color on the surfaces it is used on (4.5 for body text, 3 for large text and icons)');
  if (!doc.forbidden.length && !doc.errors.some((e) => e.startsWith('Forbidden:'))) doc.errors.push('Forbidden: list the raw values the code must not use (acproof design init writes the defaults per target)');
  return doc;
}

/**
 * Default ## Forbidden table rows for the given targets, as DESIGN.md writes them: a `|` in a cell is `\\|`.
 * The defaults hold no backtick, so one backtick fences each value.
 * @param {string[]} targets names in TARGETS
 * @returns {string[]}
 */
export function defaultForbidden(targets) {
  const cell = (s) => s.replaceAll('|', '\\|');
  return targets.flatMap((t) => TARGETS[t].forbidden.map(([glob, re, why]) => `| \`${cell(glob)}\` | \`${cell(re)}\` | ${cell(why)} |`));
}

/**
 * Everything about the design system that can be read without scanning code.
 * @param {Project} project
 * @returns {{
 *   paths: ReturnType<typeof designPaths>,
 *   doc: ReturnType<typeof parseDesign>,
 *   tokens: Array<{ path: string, type: string, description?: string, value: { light: any, dark: any } }>,
 *   generated: Map<string, string>,
 *   problems: string[],
 *   buildable: boolean,
 * }} generated: path → the content acproof design build writes; buildable: whether there is anything to generate
 */
export function loadDesign(project) {
  const paths = designPaths(designDir(project));
  const problems = [];
  const docText = project.read(paths.doc);
  const tokensText = project.read(paths.tokens);
  if (docText == null) problems.push(`${paths.doc} is missing (acproof design init)`);
  if (tokensText == null) problems.push(`${paths.tokens} is missing (acproof design init)`);
  const doc = parseDesign(docText ?? '');
  if (docText != null) problems.push(...doc.errors.map((e) => (/^\d+:\d+ /.test(e) ? `${paths.doc}:${e}` : `${paths.doc}: ${e}`)));
  const { tokens, errors } = tokensText == null ? { tokens: [], errors: [] } : loadTokens(tokensText);
  problems.push(...errors.map((e) => `${paths.tokens}: ${e}`));

  const generated = new Map();
  if (docText != null && tokensText != null && !errors.length) {
    try {
      for (const { target, dir } of doc.outputs) generated.set(`${dir}/${TARGETS[target].file}`, TARGETS[target].generate(tokens, paths.tokens));
      generated.set(paths.specimen, specimen(tokens, doc.contrast, paths.tokens));
    } catch (e) {
      problems.push(`${paths.tokens}: ${e.message}`);
      generated.clear();
    }
  }
  return { paths, doc, tokens, generated, problems, buildable: generated.size > 0 };
}

/**
 * Contrast pairs below their minimum, in either mode.
 * @param {ReturnType<typeof parseDesign>} doc
 * @param {ReturnType<typeof loadDesign>['tokens']} tokens
 * @returns {string[]}
 */
export function contrastProblems(doc, tokens) {
  const byPath = new Map(tokens.map((t) => [t.path, t]));
  const problems = [];
  for (const c of doc.contrast) {
    const fg = byPath.get(c.fg);
    const bg = byPath.get(c.bg);
    const bad = [[c.fg, fg], [c.bg, bg]].filter(([, t]) => t?.type !== 'color').map(([p]) => p);
    if (bad.length) {
      problems.push(`Contrast: ${bad.join(', ')} is not a color token in tokens.json`);
      continue;
    }
    for (const mode of ['light', 'dark']) {
      const ratio = contrastRatio(fg.value[mode], bg.value[mode], mode);
      if (ratio + 1e-9 < c.min) problems.push(`Contrast: ${c.fg} on ${c.bg} is ${ratio.toFixed(2)}:1 in ${mode} mode, needs ${c.min}:1`);
    }
  }
  return problems;
}

/**
 * Typography tokens in the system font whose fontSize SwiftUI would not show: it sizes the system font by the token's
 * textStyle, to scale with Dynamic Type, so the specimen and CSS would show one size and iOS another. Only with a
 * swiftui output; a custom font scales relative to its textStyle at any size.
 * @param {ReturnType<typeof parseDesign>} doc
 * @param {ReturnType<typeof loadDesign>['tokens']} tokens
 * @returns {string[]}
 */
export function systemFontProblems(doc, tokens) {
  if (!doc.outputs.some((o) => o.target === 'swiftui')) return [];
  return tokens.filter((t) => t.type === 'typography' && t.value.light.fontFamily.toLowerCase() === 'system').flatMap((t) => {
    const { fontSize, textStyle } = t.value.light;
    const size = TEXT_STYLE_SIZES[textStyle];
    if (fontSize === size) return [];
    const fits = Object.keys(TEXT_STYLE_SIZES).filter((s) => TEXT_STYLE_SIZES[s] === fontSize);
    return [`${t.path}: SwiftUI sizes the system font by its textStyle, ${textStyle} (${size} pt), not by fontSize ${fontSize}, so iOS would show ${size} pt where the specimen and CSS show ${fontSize}. ${fits.length ? `Set textStyle to ${fits.join(' or ')}` : `No text style is ${fontSize} pt: set fontSize to ${size}, pick another textStyle`}, or use a custom font (it scales from any size).`];
  });
}

/**
 * Generated files that are missing or differ from what tokens.json gives.
 * @param {Project} project
 * @param {ReturnType<typeof loadDesign>} design
 * @returns {string[]}
 */
export function syncProblems(project, design) {
  return [...design.generated].flatMap(([path, content]) => {
    const now = project.read(path);
    if (now == null) return [`${path} is missing: run acproof design build`];
    if (now !== content) return [`${path} does not match ${design.paths.tokens}: run acproof design build (never edit it by hand)`];
    return [];
  });
}

/**
 * Lines in the code that use a raw value the Forbidden list names. The design system's own files and ## Allowed are skipped.
 * @param {Project} project
 * @param {ReturnType<typeof loadDesign>} design
 * @returns {string[]} `path:line: text — why`
 */
export function scanCode(project, design) {
  const own = new Set([design.paths.doc, design.paths.tokens, design.paths.lock, ...design.generated.keys()]);
  const exempt = (p) => own.has(p) || p.startsWith(`${design.paths.dir}/`) || design.doc.allowed.some((a) => a.files.test(p));
  const files = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], project.root).split('\0').filter(Boolean);
  const hits = [];
  for (const file of [...new Set(files)].sort()) {
    if (exempt(file)) continue;
    const rules = design.doc.forbidden.filter((r) => r.files.test(file));
    if (!rules.length || !project.exists(file)) continue;
    const buf = readFileSync(project.abs(file));
    if (buf.length > 2_000_000 || buf.includes(0)) continue;
    buf.toString('utf8').split(/\r?\n/).forEach((line, i) => {
      for (const r of rules) {
        if (r.pattern.test(line)) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)} — ${r.why || `matches \`${r.source}\``}`);
      }
    });
  }
  return hits;
}

/**
 * Every problem lint knows, the code scan included.
 * @param {Project} project
 * @param {{ checkLock?: boolean }} [options] checkLock: also the lock (acproof design approve leaves it out)
 * @returns {{ design: ReturnType<typeof loadDesign>, problems: string[] }}
 */
export function designLint(project, { checkLock = true } = {}) {
  const design = loadDesign(project);
  const problems = [...design.problems, ...contrastProblems(design.doc, design.tokens)];
  problems.push(...systemFontProblems(design.doc, design.tokens));
  if (design.buildable) problems.push(...syncProblems(project, design));
  const lock = checkLock && readDesignLock(project);
  if (lock) problems.push(...lockProblems(project, lock).map((p) => `design system: ${p}`));
  if (!design.doc.errors.length && design.doc.forbidden.length) problems.push(...scanCode(project, design));
  return { design, problems };
}

/**
 * The design system's state, computed from its files:
 *   no-design    no DESIGN.md yet                              → agent: design skill
 *   draft        not approved                                  → human: acproof design approve
 *   lock-broken  a locked file changed or is missing           → restore it, or a human reopens
 *   approved     locked and intact
 * @param {Project} project
 * @returns {{ state: string, reasons: string[] }}
 */
export function designState(project) {
  const paths = designPaths(designDir(project));
  if (!project.exists(paths.doc)) return { state: 'no-design', reasons: [] };
  const lock = readDesignLock(project);
  if (!lock) return { state: 'draft', reasons: [] };
  const broken = lockProblems(project, lock);
  return broken.length ? { state: 'lock-broken', reasons: broken.map((b) => `design system: ${b}`) } : { state: 'approved', reasons: [] };
}

/** What moves each design system state on, and who does it. */
export const DESIGN_NEXT = {
  'no-design': 'agent: the design skill (acproof design init), then the human approves it',
  draft: 'human: read specimen.html, then acproof design approve',
  'lock-broken': 'restore the design files (git checkout), or a human runs acproof design reopen',
  approved: '—',
};

/**
 * The design system's lock.json. Throws when it is not valid JSON.
 * @param {Project} project
 * @returns {any} null when the design system is not approved
 */
export function readDesignLock(project) {
  const rel = designPaths(designDir(project)).lock;
  const text = project.read(rel);
  if (text == null) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new AcproofError(`${rel} is not valid JSON: ${e.message}`);
  }
}

/**
 * Writes the design system's lock.json, as the human's write: DESIGN.md, tokens.json and every generated file.
 * @param {Project} project
 * @param {ReturnType<typeof loadDesign>} design
 * @param {string} approvedBy
 * @returns {string[]} the locked files, repo-relative
 */
export function writeDesignLock(project, design, approvedBy) {
  const files = [design.paths.doc, design.paths.tokens, ...design.generated.keys()].sort();
  const lock = {
    approvedBy,
    approvedAt: new Date().toISOString(),
    files: Object.fromEntries(files.map((f) => [f, hashFile(project, f)])),
  };
  writeFileSync(project.abs(design.paths.lock), `${JSON.stringify(lock, null, 2)}\n`);
  recordWrites(project, [design.paths.lock], 'human');
  return files;
}

/**
 * Every path of the design system an agent must not write: lock.json always, the locked files once approved.
 * @param {Project} project
 * @returns {string[]} repo-relative
 */
export function designProtectedPaths(project) {
  const paths = designPaths(designDir(project));
  try {
    const lock = readDesignLock(project);
    return lock ? [paths.lock, ...Object.keys(lock.files || {})] : [paths.lock];
  } catch {
    return [paths.lock];
  }
}

/**
 * A glob (`**`, `*`, `?`, `{a,b}`) as a regular expression over repo-relative paths. Throws on `{` without `}`.
 * @param {string} glob
 * @returns {RegExp}
 */
export function globRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      re += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end === -1) throw new AcproofError(`glob ${glob}: { without }`);
      re += `(?:${glob.slice(i + 1, end).split(',').map(escape).join('|')})`;
      i = end;
    } else re += escape(c);
  }
  return new RegExp(`^${re}$`);
}

/** The text with every regular expression character escaped. */
function escape(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A dotted name in a spec's inline code, such as `color.feedback.danger`: a token when its first part is a token group. */
const DOTTED = /^[A-Za-z][\w-]*(?:\.[\w-]+)+$/;

/**
 * Every inline code span of a spec that holds a dotted name, outside comments and code blocks, with its position.
 * @param {string} text
 * @returns {Array<{ name: string, line: number, column: number }>}
 */
export function tokenRefs(text) {
  const refs = [];
  const walk = (node) => {
    if (node.type === 'inlineCode' && DOTTED.test(node.value)) {
      refs.push({ name: node.value, line: node.position.start.line, column: node.position.start.column });
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(tmd.parse(text));
  return refs;
}

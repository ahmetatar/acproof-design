import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  CONFIG_FILE, EXIT, AcproofError, UsageError, bullets, commitHuman, loadProject, print, printJson, protectedPaths, recordWrites,
  renderTemplate, requireSigningSetup, table, userName, warn,
} from './acproof.js';
import {
  DEFAULT_DIR, DESIGN_NEXT, TARGETS, checkDir, contrastProblems, systemFontProblems, defaultForbidden, designDir, designLint, designPaths, designState, loadDesign,
  readDesignLock, writeDesignLock,
} from './design.js';
import { loadTokens } from './tokens.js';

/** The extension's templates folder. */
const TEMPLATES = new URL('../templates/', import.meta.url);

/**
 * acproof design and its subcommands, one function each: init, build, lint, status, tokens, and the human's approve and
 * reopen. Each takes (project, values, args) and returns the exit code.
 */

const SUBCOMMANDS = ['init', 'build', 'lint', 'status', 'tokens', 'approve', 'reopen'];

/** acproof design <subcommand>: dispatches to the subcommand's function below. */
export const design = {
  name: 'design',
  summary: 'The design system: tokens locked by a human, code generated from them, raw values refused',
  usage: 'acproof design <init|build|lint|status|tokens|approve|reopen> [<token>] [--targets <target:folder,...>] [--dir <dir>] [--json]',
  description: [
    'One design system per project, in docs/design: DESIGN.md (intent, outputs, contrast pairs,',
    'forbidden raw values) and tokens.json (W3C design tokens). Once a human approves it, both and',
    'the generated code are locked, and every feature builds on them.',
    '',
    '  init      create DESIGN.md and tokens.json (with --dir, set the folder in config.json).',
    `            --targets ${Object.keys(TARGETS).map((t) => `${t}:<folder>`).join(',')} fills ## Outputs and the default ## Forbidden.`,
    '  build     check the tokens, then generate the code for every target and specimen.html.',
    '            Refused once approved.',
    '  lint      tokens and DESIGN.md are valid, contrast pairs pass in light and dark mode,',
    '            generated code matches tokens.json, the lock is intact, and no code outside the',
    '            design system uses a raw value ## Forbidden names. acproof verify runs it as a gate.',
    '  status    no-design, draft, lock-broken or approved (exit 0 only when approved).',
    '  tokens    every token with its value resolved (aliases followed) in light and dark mode;',
    '            with a token or group name (color.feedback), only those. What the app must show.',
    '  approve   human only: lint must pass; writes lock.json and commits the locked files with it.',
    '            Features can be approved after it.',
    '  reopen    human only: removes lock.json (and commits that) so the design system can change.',
  ],
  options: {
    targets: { type: 'string', description: 'init: comma-separated <target>:<folder> (targets: swiftui, css)' },
    dir: { type: 'string', description: `init: the design system's folder (default: ${DEFAULT_DIR})` },
    json: { type: 'boolean', description: 'status, tokens: print machine-readable output' },
  },
  run({ positionals, values, cwd }) {
    const [sub] = positionals;
    if (!SUBCOMMANDS.includes(sub)) throw new UsageError(`a subcommand is needed (${SUBCOMMANDS.join(', ')}). Usage: ${this.usage}`);
    const project = loadProject(cwd);
    if (sub === 'init') return init(project, values);
    return { build, lint, status, tokens, approve, reopen }[sub](project, values, positionals.slice(1));
  },
};

/** acproof design init: creates DESIGN.md and tokens.json (with --dir, sets the folder in config.json); safe to run again. */
function init(project, values) {
  const targets = parseTargets(values.targets);
  const set = project.extensionConfig('design').dir !== undefined;
  const current = designDir(project);
  const wanted = values.dir ? checkDir(values.dir) : current;
  const created = [];
  if (wanted !== current) {
    if (set || project.exists(designPaths(current).doc)) throw new AcproofError(`the design system is already in ${current} (${CONFIG_FILE}).`);
    if (protectedPaths(project).has(CONFIG_FILE)) {
      throw new AcproofError(`${CONFIG_FILE} is locked (a feature is approved): only the human sets the design system's "dir" in it.`, EXIT.NEEDS_HUMAN);
    }
    const configAbs = project.abs(CONFIG_FILE);
    const config = JSON.parse(readFileSync(configAbs, 'utf8'));
    config.extensions = { ...config.extensions, design: { ...config.extensions?.design, dir: wanted } };
    writeFileSync(configAbs, `${JSON.stringify(config, null, 2)}\n`);
    recordWrites(project, [CONFIG_FILE]);
    created.push(`${CONFIG_FILE} (the design extension's "dir": "${wanted}")`);
  }
  const dir = designDir(loadProject(project.root));
  const paths = designPaths(dir);
  const outputs = targets.map((t) => `- **${t.target}:** \`${t.dir}\``).join('\n');
  const files = {
    [paths.doc]: renderTemplate('DESIGN.md', { outputs, forbidden: defaultForbidden(targets.map((t) => t.target)).join('\n') }, TEMPLATES),
    [paths.tokens]: renderTemplate('tokens.json', {}, TEMPLATES),
  };
  for (const [rel, content] of Object.entries(files)) {
    if (project.exists(rel)) continue;
    mkdirSync(dirname(project.abs(rel)), { recursive: true });
    writeFileSync(project.abs(rel), content);
    created.push(rel);
  }
  print(created.length ? ['Created:', ...bullets(created)].join('\n') : 'The design system exists; nothing to create.');
  print(
    '',
    'Next:',
    `  1. With the human: fill ## Intent, then replace the starter tokens in ${paths.tokens} with their choices.`,
    '  2. acproof design build, then acproof design lint until clean.',
    `  3. The human reads ${paths.specimen} and runs acproof design approve.`,
  );
  return EXIT.OK;
}

/** acproof design build: writes the generated code and specimen.html; refused once approved. */
function build(project) {
  const state = designState(project).state;
  if (state === 'approved' || state === 'lock-broken') {
    throw new AcproofError('the design system is approved and locked. Only a human changes it: acproof design reopen, then build again.', EXIT.NEEDS_HUMAN);
  }
  const design = loadDesign(project);
  if (!design.buildable) {
    warn('acproof design build: nothing generated:', ...bullets(design.problems));
    return EXIT.NOT_DONE;
  }
  for (const [rel, content] of design.generated) {
    mkdirSync(dirname(project.abs(rel)), { recursive: true });
    writeFileSync(project.abs(rel), content);
  }
  recordWrites(project, [...design.generated.keys()]);
  print('Generated:', ...bullets([...design.generated.keys()]));
  const left = [...design.problems, ...contrastProblems(design.doc, design.tokens), ...systemFontProblems(design.doc, design.tokens)];
  if (left.length) {
    warn('Still to fix before approval:', ...bullets(left));
    return EXIT.NOT_DONE;
  }
  print(`Next: acproof design lint, then the human reads ${design.paths.specimen} and runs acproof design approve.`);
  return EXIT.OK;
}

/** acproof design lint: every problem designLint finds. */
function lint(project) {
  const { problems } = designLint(project);
  if (problems.length) {
    warn(`acproof design lint: ${problems.length} problem${problems.length === 1 ? '' : 's'}:`, ...bullets(problems));
    warn('Generated code: acproof design build. Raw values: use the tokens. A token that does not exist yet is a question for the human, not a new value.');
    return EXIT.NOT_DONE;
  }
  print('acproof design lint: clean.');
  return EXIT.OK;
}

/** acproof design status: the design system's state; exit 0 only when approved. */
function status(project, values) {
  const { state, reasons } = designState(project);
  const code = state === 'approved' ? EXIT.OK : state === 'lock-broken' ? EXIT.NOT_DONE : EXIT.NEEDS_HUMAN;
  if (values.json) {
    printJson({ state, approved: state === 'approved', reasons, next: DESIGN_NEXT[state] });
    return code;
  }
  print(`design system: ${state.toUpperCase()}`, ...bullets(reasons));
  if (state !== 'approved') print(`Next: ${DESIGN_NEXT[state]}`);
  return code;
}

/** acproof design tokens [<token>]: tokens with their resolved values, all or one token or group. */
function tokens(project, values, [name]) {
  const file = designPaths(designDir(project)).tokens;
  const text = project.read(file);
  if (text == null) throw new AcproofError(`${file} is missing (acproof design init).`);
  const { tokens: all, errors } = loadTokens(text);
  if (errors.length) {
    warn(`acproof design tokens: ${file} does not load:`, ...bullets(errors));
    return EXIT.NOT_DONE;
  }
  const picked = name ? all.filter((t) => t.path === name || t.path.startsWith(`${name}.`)) : all;
  if (!picked.length) {
    warn(`acproof design tokens: no token or group ${name} in ${file}.`);
    return EXIT.NOT_DONE;
  }
  if (values.json) {
    printJson(picked.map((t) => ({ path: t.path, type: t.type, light: t.value.light, dark: t.value.dark, ...(t.description ? { description: t.description } : {}) })));
    return EXIT.OK;
  }
  const show = (v) => (typeof v === 'string' && /^#[0-9a-f]{8}$/.test(v) && v.endsWith('ff') ? v.slice(0, 7) : typeof v === 'object' ? JSON.stringify(v) : String(v));
  print(...table([['TOKEN', 'TYPE', 'LIGHT', 'DARK'], ...picked.map((t) => [t.path, t.type, show(t.value.light), show(t.value.dark)])]));
  return EXIT.OK;
}

/** acproof design approve (human only): lint must pass; writes lock.json and commits the locked files. */
function approve(project) {
  if (!project.exists(designPaths(designDir(project)).doc)) throw new AcproofError('there is no DESIGN.md to approve yet (acproof design init).');
  const lock = readDesignLock(project);
  const result = designLint(project, { checkLock: false });
  if (result.problems.length) {
    warn('Not approved:', ...bullets(result.problems));
    return EXIT.NOT_DONE;
  }
  requireSigningSetup(project);
  const files = writeDesignLock(project, result.design, userName(project.root));
  const commit = commitHuman(project, [...files, result.design.paths.lock], `${lock ? 'Re-approve' : 'Approve'} the design system`);
  print(
    `${lock ? 'Re-approved' : 'Approved'} the design system: ${files.length} files locked in ${result.design.paths.lock}${commit ? `, committed in ${commit.slice(0, 12)}` : ''}.`,
    'Features can now be approved on top of it.',
  );
  return EXIT.OK;
}

/** acproof design reopen (human only): removes lock.json and commits that. */
function reopen(project) {
  const { lock } = designPaths(designDir(project));
  if (!project.exists(lock)) throw new AcproofError('the design system is not approved; nothing to reopen.');
  requireSigningSetup(project);
  rmSync(project.abs(lock));
  recordWrites(project, [lock], 'human');
  commitHuman(project, [lock], 'Reopen the design system');
  print('Reopened the design system: change DESIGN.md or tokens.json, acproof design build, then acproof design approve.');
  return EXIT.OK;
}

/** --targets `swiftui:<folder>,css:<folder>` as [{ target, dir }]; throws on an unknown target. */
function parseTargets(value) {
  if (!value) return [];
  return value.split(',').map((s) => s.trim()).filter(Boolean).map((pair) => {
    const m = /^([a-z]+):(.+)$/.exec(pair);
    if (!m || !TARGETS[m[1]]) throw new UsageError(`--targets: "${pair}" is not <target>:<folder> with target ${Object.keys(TARGETS).join(' or ')}`);
    return { target: m[1], dir: m[2].trim().replace(/\/+$/, '') };
  });
}

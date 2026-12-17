import { design } from './src/command.js';
import {
  DESIGN_NEXT, designDir, designLint, designPaths, designProtectedPaths, designSchema, designState, parseDesign, readDesignLock, tokenRefs,
} from './src/design.js';
import { bind } from './src/acproof.js';
import { loadTokens } from './src/tokens.js';

/**
 * The design extension: one design system per project, settled with the human before any feature and locked by them.
 * Tokens (W3C design tokens) are the only source of colors, type, spacing and radius; acproof generates each target's
 * code from them, and `acproof design lint`, a gate, fails raw values in the code. Its folder holds DESIGN.md,
 * tokens.json, specimen.html and lock.json ("dir" in its settings, default docs/design).
 */

/** The acproof extension API it is written for. */
export const api = 1;

/** The extension, given acproof's sdk. */
export default (sdk) => {
  bind(sdk);
  return extension;
};

const extension = {
  name: 'design',
  summary: 'a design system: tokens a human locks, code generated from them, raw values refused',
  requires: ['ui'],
  commands: [design],
  humanCommands: ['design approve', 'design reopen'],

  status(project) {
    const { state, reasons } = designState(project);
    return { label: 'Design system', state, reasons, ready: state === 'approved', next: DESIGN_NEXT[state] };
  },

  protects(project) {
    const paths = designProtectedPaths(project);
    return { paths, config: paths.length > 1 }; // approved: "dir" and the extension itself live in config.json
  },

  lockedMessage(project, rel) {
    if (!rel.startsWith(`${designDir(project)}/`) && !designProtectedPaths(project).includes(rel)) return null;
    return `${rel} is part of the approved design system: tokens and generated code change only through a human (acproof design reopen). Need a token that does not exist? Stop and ask for it.`;
  },

  locks(project) {
    const paths = designPaths(designDir(project));
    const lock = readDesignLock(project);
    return [{ label: 'design', path: paths.lock, files: lock ? lock.files || {} : null, dir: paths.dir }];
  },

  gates(project) {
    return [{
      command: 'acproof design lint',
      run: () => {
        const { problems } = designLint(project);
        return { code: problems.length ? 1 : 0, output: problems.join('\n') };
      },
    }];
  },

  check(project) {
    if (readDesignLock(project)) return { problems: designLint(project).problems, notes: [] };
    return { problems: [], notes: [`acproof check: the design system in ${designDir(project)} is not approved yet.`] };
  },

  specProblems(project, spec, text) {
    const tokens = tokenPaths(project);
    if (!tokens) return [];
    const groups = new Set([...tokens].map((t) => t.split('.')[0]));
    const known = (ref) => tokens.has(ref) || [...tokens].some((t) => t.startsWith(`${ref}.`));
    return tokenRefs(text)
      .filter((ref) => groups.has(ref.name.split('.')[0]) && !known(ref.name))
      .map((ref) => `${ref.line}:${ref.column} names the token \`${ref.name}\`, which the design system does not have (a new token is a question for the human)`);
  },

  documents: {
    design: {
      get schema() {
        return designSchema();
      },
      match: (project, rel) => rel === designPaths(designDir(project)).doc,
      problems: (project, text) => parseDesign(text).errors,
    },
  },

  notes: {
    setup: `The project has a design system: settle it now, on the base branch, before any feature (the design skill: acproof design init, tokens chosen with the human, acproof design build and lint). Setup is done when the human has typed /acproof-design:design-approve.`,
    spec: `Contracts names the semantic tokens a visible result depends on ("the error text uses \`color.feedback.danger\`"), never a raw value. acproof lint fails a token tokens.json does not have: a token that does not exist is a question for the human (design skill).`,
    'spec-reviewer': `Design: a visible result that depends on a color, font, spacing or radius but names a raw value, or no token (the tokens: acproof design tokens).`,
    implement: `Every color, font, spacing and radius comes from the design system's tokens; acproof design lint (a gate) must stay clean. A token that does not exist is a stop (design skill: "A feature needs a token that does not exist"), never a raw value or an edit to the design system's folder.`,
    evaluator: `A Then or Contract that names a token (\`color.feedback.danger\`) holds only when the app shows that token's value in the mode you checked: \`acproof design tokens <token>\` prints it, resolved, for light and dark.`,
  },

  onAdd() {
    return [
      'Next: the design skill (acproof design init --targets <target>:<folder>, then the tokens with the human).',
      'The human approves it with /acproof-design:design-approve; features are approved only after that.',
    ];
  },
};

/** The design system's token paths, or null when tokens.json is missing or does not load (acproof design lint says why). */
function tokenPaths(project) {
  const text = project.read(designPaths(designDir(project)).tokens);
  if (text == null) return null;
  const { tokens, errors } = loadTokens(text);
  return errors.length ? null : new Set(tokens.map((t) => t.path));
}

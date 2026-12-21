import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { TARGETS, defaultForbidden, designSchema, globRegex, parseDesign, tokenRefs } from '../src/design.js';
import { contrastRatio, loadTokens } from '../src/tokens.js';
import { ACPROOF_ROOT, VERSION, addFeature, approvedFeature, bashThroughHook, formatCard, hookInput, loadProject, makeRepo, tmd } from './acproof.js';

describe('tokens', () => {
  const load = (obj) => loadTokens(JSON.stringify(obj));

  it('resolves aliases, inherited types and light/dark colors', () => {
    const { tokens, errors } = load({
      color: {
        $type: 'color',
        gray: { 900: { $value: '#111111' }, 50: { $value: '#FAFAFA' } },
        text: { $value: { light: '{color.gray.900}', dark: '{color.gray.50}' } },
      },
      typography: { body: { $type: 'typography', $value: { fontFamily: 'system', fontSize: '17px', fontWeight: 'bold', lineHeight: 1.4 } } },
    });
    assert.deepEqual(errors, []);
    const text = tokens.find((t) => t.path === 'color.text');
    assert.deepEqual(text.value, { light: '#111111ff', dark: '#fafafaff' });
    const body = tokens.find((t) => t.path === 'typography.body').value.light;
    assert.equal(body.fontSize, 17);
    assert.equal(body.fontWeight, 700);
    assert.equal(body.textStyle, 'body');
  });

  it('reports cycles, unknown aliases, type mismatches and bad values by token path', () => {
    const { errors } = load({
      color: {
        $type: 'color',
        a: { $value: '{color.b}' },
        b: { $value: '{color.a}' },
        c: { $value: '{color.nope}' },
        d: { $value: '{spacing.md}' },
        e: { $value: 'red' },
        f: { $value: { light: '#000000' } },
      },
      spacing: { $type: 'dimension', md: { $value: '1rem' } },
      typography: { $type: 'typography', body: { $value: { fontFamily: 'system', fontSize: 17, fontWeight: 400, lineHeight: 22 } } },
    });
    const has = (re) => assert.ok(errors.some((e) => re.test(e)), `${re} in ${errors.join(' | ')}`);
    has(/^color\.a: alias cycle: color\.a → color\.b → color\.a/);
    has(/^color\.c: alias \{color\.nope\} names no token/);
    has(/^color\.d: alias \{spacing\.md\} is a dimension, expected a color/);
    has(/^color\.e: color must be #rrggbb/);
    has(/^color\.f: a color by mode needs exactly "light" and "dark"/);
    has(/^spacing\.md: dimension must be a number of points/);
    has(/^typography\.body: lineHeight is a multiple of fontSize/);
  });

  it('computes WCAG contrast, compositing translucent colors', () => {
    assert.equal(contrastRatio('#000000ff', '#ffffffff').toFixed(2), '21.00');
    assert.equal(contrastRatio('#767676ff', '#ffffffff').toFixed(2), '4.54');
    assert.equal(contrastRatio('#00000000', '#ffffffff').toFixed(2), '1.00', 'a transparent text color is invisible');
  });
});

const brief = (e) => `${e.code} ${e.path} ${e.range.start.line}:${e.range.start.column}-${e.range.end.line}:${e.range.end.column}`;

describe('the DESIGN.md schema', () => {
  it('its example reads cleanly; its template has only errors for values still to fill in', () => {
    const toFill = new Set(['empty-value', 'missing-section', 'missing-field', 'item-count']);
    const s = designSchema();
    assert.deepEqual(tmd.check(tmd.example(s), s), []);
    const left = tmd.check(tmd.template(s), s);
    assert.ok(left.length > 0, 'the template is not already complete');
    for (const e of left) assert.ok(toFill.has(e.code), brief(e));
  });

  it('a | in a Forbidden pattern is written \\| and read back as |', () => {
    const value = {
      title: 'Design system',
      Intent: 'Calm.',
      Outputs: { css: 'web/design' },
      Contrast: [{ Text: 'color.text.primary', Surface: 'color.surface.base', Min: '4.5' }],
      Forbidden: [{ Files: '**/*.css', Pattern: 'rgba?\\(|hsla?\\(', Why: 'a raw color' }],
      Allowed: [],
    };
    const text = tmd.print(designSchema(), value);
    assert.match(text, /^\| `\*\*\/\*\.css` \| `rgba\?\\\(\\\|hsla\?\\\(` \| a raw color \|$/m);
    assert.equal(tmd.read(text, designSchema()).value.Forbidden[0].Pattern, 'rgba?\\(|hsla?\\(');
  });

  it('a contrast minimum is a number', () => {
    const value = { title: 'Design system', Intent: 'Calm.', Outputs: { css: 'web' }, Contrast: [{ Text: 'a', Surface: 'b', Min: 'AA' }], Forbidden: [], Allowed: [] };
    assert.throws(() => tmd.print(designSchema(), value), (e) => e instanceof tmd.DocumentError && e.errors.map((x) => x.code).join() === 'pattern-mismatch');
  });

  it('an unknown target is an error with the nearest target as its fix', () => {
    const text = '# Design system\n\n## Intent\n\nCalm.\n\n## Outputs\n\n- **cs:** `web`\n\n## Contrast\n\n| Text | Surface | Min |\n| --- | --- | --- |\n\n## Forbidden\n\n| Files | Pattern | Why |\n| --- | --- | --- |\n\n## Allowed\n\n| Files | Why |\n| --- | --- |\n';
    const errors = tmd.check(text, designSchema());
    assert.deepEqual(errors.map(brief), ['unknown-field Outputs 9:3-9:10']);
    assert.equal(errors[0].fix.replacement, '**css:**');
  });

  it('finds the dotted names in a spec\'s inline code, not in comments or code blocks', () => {
    const spec = [
      '# Find', // 1
      '',
      '## Goal',
      '',
      'Uses `color.text.primary` and `npm test`.', // 5
      '',
      '<!-- `color.hidden` -->',
      '',
      '```',
      'color.fenced', // 10
      '```',
      '',
      '## Scope',
      '',
      '- **In:** `spacing.md`', // 15
      '- **Out:** spacing.lg and `see color.x`',
    ].join('\n');
    assert.deepEqual(tokenRefs(spec), [
      { name: 'color.text.primary', line: 5, column: 6 },
      { name: 'spacing.md', line: 15, column: 11 },
    ]);
  });
});

describe('DESIGN.md', () => {
  /** A DESIGN.md with these sections' content. */
  const design = ({ outputs = '- **swiftui:** `App/DS/`', contrast = '| `color.a` | `color.b` | `3` |', forbidden = '| `**/*.swift` | `UIColor\\(\\|Color\\.red` | use DS |', allowed = '| `Vendor/**` | third party |', intent = 'Calm.' } = {}) =>
    `# Design system\n\n## Intent\n\n${intent}\n\n## Outputs\n\n${outputs}\n\n## Contrast\n\n| Text | Surface | Min |\n| --- | --- | --- |\n${contrast}\n\n## Forbidden\n\n| Files | Pattern | Why |\n| --- | --- | --- |\n${forbidden}\n\n## Allowed\n\n| Files | Why |\n| --- | --- |\n${allowed}\n`;

  it('reads outputs, contrast pairs, forbidden patterns (a \\| is a |) and allowed paths', () => {
    const doc = parseDesign(design());
    assert.deepEqual(doc.errors, []);
    assert.equal(doc.intent, 'Calm.');
    assert.deepEqual(doc.outputs, [{ target: 'swiftui', dir: 'App/DS' }]);
    assert.deepEqual(doc.contrast, [{ fg: 'color.a', bg: 'color.b', min: 3 }]);
    assert.deepEqual(doc.forbidden.map((f) => [f.glob, f.source, f.why]), [['**/*.swift', 'UIColor\\(|Color\\.red', 'use DS']]);
    assert.ok(doc.forbidden[0].pattern.test('let c = UIColor(red: 1)') && doc.forbidden[0].pattern.test('Color.red'));
    assert.ok(doc.forbidden[0].files.test('App/a.swift'));
    assert.ok(doc.allowed[0].files.test('Vendor/x/y.swift'));
    assert.deepEqual(parseDesign(design({ allowed: '' })).allowed, [], 'no rows: nothing allowed');
  });

  it('flags an unfilled Intent, an unknown target, a bad regex or glob, a missing reason, and empty lists', () => {
    const errors = (o) => parseDesign(design(o)).errors;
    assert.deepEqual(errors({ intent: '<!-- fill in -->' }), ['3:1 the section "Intent" is empty (empty-value)']);
    assert.deepEqual(errors({ outputs: '- **android:** `app`' }), ['9:3 unknown field "android" (unknown-field)']);
    assert.deepEqual(errors({ forbidden: '| `*.swift` | `(` | x |' }), ['Forbidden: `*.swift` `(`: Invalid regular expression: /(/: Unterminated group']);
    assert.deepEqual(errors({ allowed: '| `Vendor/{a` | x |' }), ['Allowed: glob Vendor/{a: { without }']);
    assert.deepEqual(errors({ allowed: '| `Vendor/**` |  |' }), ['27:15 the "Why" cell is empty (empty-value)']);
    assert.deepEqual(errors({ outputs: '<!-- none yet -->', contrast: '', forbidden: '' }), [
      'Outputs: name at least one target (swiftui, css)',
      'Contrast: list at least every text color on the surfaces it is used on (4.5 for body text, 3 for large text and icons)',
      'Forbidden: list the raw values the code must not use (acproof design init writes the defaults per target)',
    ]);
  });

  it('writes the default Forbidden rows so that they read back exactly', () => {
    const rows = defaultForbidden(['swiftui', 'css']);
    const doc = parseDesign(design({ forbidden: rows.join('\n') }));
    assert.deepEqual(doc.errors, []);
    assert.deepEqual(doc.forbidden.map((f) => [f.glob, f.source, f.why]), [...TARGETS.swiftui.forbidden, ...TARGETS.css.forbidden]);
  });

  it('matches globs with **, * and {a,b}', () => {
    const re = globRegex('**/*.{css,scss}');
    assert.ok(re.test('a.css') && re.test('web/src/a.scss'));
    assert.ok(!re.test('a.cssx') && !re.test('a.js'));
    assert.ok(globRegex('src/*.js').test('src/a.js') && !globRegex('src/*.js').test('src/x/a.js'));
  });
});

/** A repository with the ui and design extensions on, committed. */
function designRepo() {
  const repo = makeRepo();
  for (const name of ['ui', 'design']) {
    const r = repo.acproof(['ext', 'add', name]);
    assert.equal(r.code, 0, r.out + r.err);
  }
  repo.commit('extensions');
  return repo;
}

describe('the design extension', () => {
  let repo;
  beforeEach(() => {
    repo = makeRepo();
  });
  afterEach(() => repo.cleanup());

  it('acproof design comes with it, and it needs the ui extension', () => {
    const d = repo.acproof(['design', 'init']);
    assert.equal(d.code, 1);
    assert.match(d.err, /^acproof design: acproof design comes with the design extension, which this project does not use: acproof ext add design/);
    assert.doesNotMatch(repo.acproof(['help']).out, /^  design /m);
    const a = repo.acproof(['ext', 'add', 'design']);
    assert.equal(a.code, 1);
    assert.match(a.err, /the design extension needs ui: acproof ext add ui first/);
    assert.equal(repo.acproof(['ext', 'add', 'ui']).code, 0);
    const b = repo.acproof(['ext', 'add', 'design']);
    assert.equal(b.code, 0, b.err);
    assert.match(b.out, new RegExp(`Turned on the design extension ${VERSION.replace(/\./g, '\\.')}[\\s\\S]*Its slash commands and skills come with its plugin, acproof-design\\.`));
    assert.deepEqual(JSON.parse(repo.read('.acproof/config.json')).extensions, { ui: { version: '1.0.0' }, design: { version: VERSION } });
    assert.match(repo.acproof(['help']).out, /^  design +The design system/m);
    assert.match(repo.acproof(['ext', 'list']).out, new RegExp(`^design +${VERSION.replace(/\./g, '\\.')} +on `, 'm'));
    assert.equal(repo.acproof(['ext', 'packages']).out, `@acproof/design@${VERSION}\n@acproof/ui@1.0.0\n`);
    const r = repo.acproof(['ext', 'remove', 'ui']);
    assert.equal(r.code, 1);
    assert.match(r.err, /design needs the ui extension: remove it first/);
  });

  it('acproof card design and the hook\'s check of DESIGN.md come with it', () => {
    assert.equal(repo.acproof(['card', 'design']).code, 64);
    repo.acproof(['ext', 'add', 'ui']);
    repo.acproof(['ext', 'add', 'design']);
    const c = repo.acproof(['card', 'design']);
    assert.equal(c.code, 0, c.err);
    assert.equal(c.out, `${formatCard('design', designSchema()).trimEnd()}\n`);
    repo.acproof(['design', 'init', '--targets', 'swiftui:App/DS']);
    const post = repo.acproof(['hook'], { input: hookInput(repo, 'Write', { file_path: `${repo.dir}/docs/design/DESIGN.md` }, { hook_event_name: 'PostToolUse' }) });
    assert.equal(post.code, 2);
    assert.match(post.err, /^docs\/design\/DESIGN\.md does not read the way acproof reads it \(the format: acproof card design\)\. Fix it:\n  - docs\/design\/DESIGN\.md:\d+:\d+ the section "Intent" is empty \(empty-value\)\n$/);
  });

  it('once a feature is approved, only the human turns it on and sets its folder', () => {
    approvedFeature(repo);
    assert.equal(repo.acproof(['ext', 'add', 'ui']).code, 2);
    const config = JSON.parse(repo.read('.acproof/config.json'));
    repo.write('.acproof/config.json', JSON.stringify({ ...config, extensions: { ui: { version: '1.0.0' }, design: { version: VERSION } } }));
    const d = repo.acproof(['design', 'init', '--dir', 'ui/design']);
    assert.equal(d.code, 2);
    assert.match(d.err, /config\.json is locked \(a feature is approved\): only the human sets the design system's "dir" in it/);
    assert.equal(repo.acproof(['design', 'init']).code, 0, 'in the default folder');
  });

  it('a folder outside the repository is refused everywhere, the hook included', () => {
    repo.acproof(['ext', 'add', 'ui']);
    repo.acproof(['ext', 'add', 'design']);
    const config = JSON.parse(repo.read('.acproof/config.json'));
    config.extensions.design = { ...config.extensions.design, dir: '../elsewhere' };
    repo.write('.acproof/config.json', JSON.stringify(config));
    const s = repo.acproof(['status']);
    assert.equal(s.code, 1);
    assert.match(s.err, /the design system's folder .* is a folder in the repository, such as "docs\/design"; it is "\.\.\/elsewhere"/);
    const pre = repo.acproof(['hook'], { input: hookInput(repo, 'Edit', { file_path: `${repo.dir}/src/a.js` }, { hook_event_name: 'PreToolUse' }) });
    assert.equal(pre.code, 2);
    assert.match(pre.err, /^BLOCKED by acproof: the workflow cannot check this call: .*is a folder in the repository/);
  });

  it('adds its notes for the skills and the evaluator', () => {
    repo.acproof(['ext', 'add', 'ui']);
    repo.acproof(['ext', 'add', 'design']);
    const n = repo.acproof(['notes', 'evaluator']);
    assert.equal(n.code, 0);
    assert.match(n.out, /## The design extension\n\nA Then or Contract that names a token[\s\S]*acproof design tokens <token>/);
  });

  it('once it is approved, it cannot be turned off by acproof, and a feature approved with it is lock-broken without it', () => {
    repo.acproof(['ext', 'add', 'ui']);
    repo.acproof(['ext', 'add', 'design']);
    repo.acproof(['design', 'init', '--targets', 'css:web/styles']);
    repo.write('docs/design/DESIGN.md', repo.read('docs/design/DESIGN.md').replace(/<!-- What the product[\s\S]*?words\. -->/, 'Calm.'));
    repo.acproof(['design', 'build']);
    assert.equal(repo.acproof(['design', 'approve']).code, 0);
    addFeature(repo, 'search');
    assert.equal(repo.acproof(['approve', 'search']).code, 0);
    assert.deepEqual(JSON.parse(repo.read('docs/features/search/lock.json')).extensions, ['design', 'ui']);
    const r = repo.acproof(['ext', 'remove', 'design']);
    assert.equal(r.code, 2);
    assert.match(r.err, /config\.json is locked/);
    const config = JSON.parse(repo.read('.acproof/config.json'));
    delete config.extensions.design;
    repo.write('.acproof/config.json', JSON.stringify(config));
    const s = repo.acproof(['status', 'search']);
    assert.equal(s.code, 1);
    assert.match(s.out, /LOCK-BROKEN[\s\S]*the design extension was on at approval and is off in \.acproof\/config\.json now/);
  });
});

describe('acproof design', () => {
  let repo;
  beforeEach(() => {
    repo = designRepo();
  });
  afterEach(() => repo.cleanup());

  const fillIntent = () => repo.write('docs/design/DESIGN.md', repo.read('docs/design/DESIGN.md').replace(/<!-- What the product[\s\S]*?words\. -->/, 'Calm and dense.'));
  const ready = () => {
    assert.equal(repo.acproof(['design', 'init', '--targets', 'swiftui:App/DS,css:web/styles']).code, 0);
    fillIntent();
    const b = repo.acproof(['design', 'build']);
    assert.equal(b.code, 0, b.out + b.err);
  };
  const approved = () => {
    ready();
    const a = repo.acproof(['design', 'approve']);
    assert.equal(a.code, 0, a.out + a.err);
    assert.equal(repo.git('status', '--porcelain'), '', 'acproof design approve commits the design system');
  };
  const hook = (tool, input) => repo.acproof(['hook'], { input: hookInput(repo, tool, input) });

  it('init writes the defaults for each target, in docs/design or the folder --dir sets in config.json', () => {
    const other = designRepo();
    try {
      assert.equal(other.acproof(['design', 'init', '--dir', 'ui/design/']).code, 0);
      assert.deepEqual(JSON.parse(other.read('.acproof/config.json')).extensions.design, { version: VERSION, dir: 'ui/design' });
      assert.ok(other.read('ui/design/DESIGN.md'));
      assert.match(other.acproof(['design', 'init', '--dir', 'elsewhere']).err, /already in ui\/design/);
      assert.match(other.acproof(['design', 'init', '--dir', '../out']).err, /is a folder in the repository/);
    } finally {
      other.cleanup();
    }
    repo.acproof(['design', 'init', '--targets', 'swiftui:App/DS']);
    assert.deepEqual(JSON.parse(repo.read('.acproof/config.json')).extensions.design, { version: VERSION });
    const doc = repo.read('docs/design/DESIGN.md');
    assert.match(doc, /^- \*\*swiftui:\*\* `App\/DS`$/m);
    assert.match(doc, /^\| `\*\*\/\*\.swift` \| `.*UIColor/m);
    assert.doesNotMatch(doc, /\*\*\/\*\.\{css/, 'only the chosen targets');
    assert.equal(repo.acproof(['design', 'status']).code, 2);
  });

  it('build generates the code for every target and the specimen; lint is clean on the starter tokens', () => {
    ready();
    assert.match(repo.read('App/DS/DesignTokens.swift'), /public static let textPrimary: SwiftUI\.Color = DSColor\.make\(light: 0x111318FF, dark: 0xF5F6F8FF\)/);
    assert.match(repo.read('web/styles/tokens.css'), /--color-text-primary: #111318;[\s\S]*prefers-color-scheme: dark[\s\S]*--color-text-primary: #f5f6f8;/);
    assert.match(repo.read('docs/design/specimen.html'), /color\.text\.primary/);
    assert.equal(repo.acproof(['design', 'lint']).code, 0);
  });

  it('lint fails a contrast pair below its minimum, in the mode where it fails', () => {
    ready();
    const tokens = JSON.parse(repo.read('docs/design/tokens.json'));
    tokens.color.text.secondary.$value.dark = '{color.palette.gray.800}';
    repo.write('docs/design/tokens.json', JSON.stringify(tokens));
    repo.acproof(['design', 'build']);
    const l = repo.acproof(['design', 'lint']);
    assert.equal(l.code, 1);
    assert.match(l.err, /color\.text\.secondary on color\.surface\.base is 1\.\d\d:1 in dark mode, needs 4\.5:1/);
    assert.doesNotMatch(l.err, /in light mode/);
  });

  // The starter tokens use the system font; a title made bigger, and a display style with no textStyle (body).
  const resize = () => {
    const tokens = JSON.parse(repo.read('docs/design/tokens.json'));
    tokens.typography.title.$value.fontSize = 34;
    tokens.typography.display = { $value: { fontFamily: '{font.family.base}', fontSize: 40, fontWeight: 700, lineHeight: 1.1 } };
    repo.write('docs/design/tokens.json', JSON.stringify(tokens));
  };

  it('build, lint and approve refuse a system-font size SwiftUI would not show', () => {
    ready();
    resize();
    const b = repo.acproof(['design', 'build']);
    assert.equal(b.code, 1);
    assert.match(b.err, /typography\.title: SwiftUI sizes the system font by its textStyle, title \(28 pt\), not by fontSize 34, so iOS would show 28 pt where the specimen and CSS show 34\. Set textStyle to largeTitle, or use a custom font/);
    assert.match(b.err, /typography\.display: .*body \(17 pt\), not by fontSize 40.*No text style is 40 pt: set fontSize to 17, pick another textStyle, or use a custom font/);
    assert.equal(repo.acproof(['design', 'lint']).code, 1);
    assert.equal(repo.acproof(['design', 'approve']).code, 1);
  });

  it('takes any system-font size without a SwiftUI output', () => {
    assert.equal(repo.acproof(['design', 'init', '--targets', 'css:web/styles']).code, 0);
    fillIntent();
    resize();
    const b = repo.acproof(['design', 'build']);
    assert.equal(b.code, 0, b.out + b.err);
  });

  it('lint fails it in an approved design system too', async () => {
    ready();
    resize();
    repo.acproof(['design', 'build']);
    // approved by an acproof without the check: the lock written as acproof design approve writes it
    const { loadDesign, writeDesignLock } = await import('../src/design.js');
    const project = loadProject(repo.dir);
    writeDesignLock(project, loadDesign(project), 'Someone');
    repo.commit('design system');
    const l = repo.acproof(['design', 'lint']);
    assert.equal(l.code, 1, l.err);
    assert.match(l.err, /- typography\.title: SwiftUI sizes/);
  });

  it('lint fails generated code edited by hand, and raw values in the code, with file and line', () => {
    ready();
    repo.write('App/DS/DesignTokens.swift', `${repo.read('App/DS/DesignTokens.swift')}// tweak\n`);
    repo.write('App/Home.swift', 'VStack(spacing: DS.Spacing.md) {\n  Text("a").foregroundStyle(.red)\n  Text("b").padding(16)\n  Text("c").padding()\n}\n');
    repo.write('web/a.css', '.a { color: var(--color-text-primary); font-size: var(--typography-body-font-size); }\n.b { margin: 12px; }\n.c { font-weight: 700; }\n');
    const l = repo.acproof(['design', 'lint']);
    assert.equal(l.code, 1);
    assert.match(l.err, /App\/DS\/DesignTokens\.swift does not match docs\/design\/tokens\.json: run acproof design build/);
    assert.match(l.err, /App\/Home\.swift:2: .* a system color/);
    assert.match(l.err, /App\/Home\.swift:3: .* a raw spacing/);
    assert.match(l.err, /web\/a\.css:2: /);
    assert.match(l.err, /web\/a\.css:3: .* a raw font/);
    assert.doesNotMatch(l.err, /App\/Home\.swift:[14]:|web\/a\.css:1:/);
  });

  it('an Allowed path is skipped', () => {
    ready();
    repo.write('Vendor/lib.swift', 'let c = UIColor(red: 1, green: 0, blue: 0, alpha: 1)\n');
    assert.equal(repo.acproof(['design', 'lint']).code, 1);
    repo.write('docs/design/DESIGN.md', repo.read('docs/design/DESIGN.md').replace(/^## Allowed[\s\S]*$/m, '## Allowed\n\n| Files | Why |\n| --- | --- |\n| `Vendor/**` | third-party code |\n'));
    assert.equal(repo.acproof(['design', 'lint']).code, 0);
  });

  it('approve refuses while lint fails; once approved, build is refused and status exits 0', () => {
    repo.acproof(['design', 'init', '--targets', 'swiftui:App/DS']);
    repo.acproof(['design', 'build']);
    const a = repo.acproof(['design', 'approve']);
    assert.equal(a.code, 1);
    assert.match(a.err, /^  - docs\/design\/DESIGN\.md:6:1 the section "Intent" is empty \(empty-value\)$/m);
    fillIntent();
    repo.acproof(['design', 'build']);
    assert.equal(repo.acproof(['design', 'approve']).code, 0);
    assert.deepEqual(Object.keys(JSON.parse(repo.read('docs/design/lock.json')).files), ['App/DS/DesignTokens.swift', 'docs/design/DESIGN.md', 'docs/design/specimen.html', 'docs/design/tokens.json']);
    assert.equal(repo.acproof(['design', 'status']).code, 0);
    assert.equal(repo.acproof(['design', 'build']).code, 2);
  });

  it('features are approved only on top of an approved design system', () => {
    ready();
    addFeature(repo, 'search');
    const a = repo.acproof(['approve', 'search']);
    assert.equal(a.code, 2);
    assert.match(a.err, /Design system is draft: human: read specimen\.html, then acproof design approve\. A feature is approved only on top of it\./);
    assert.match(repo.acproof(['next']).out, /Design system: draft/);
    repo.acproof(['design', 'approve']);
    assert.equal(repo.acproof(['approve', 'search']).code, 0);
  });

  it('a changed token breaks the lock of the feature being built, and reopen lets it change', () => {
    approved();
    addFeature(repo, 'search');
    repo.acproof(['approve', 'search']);
    repo.write('docs/design/tokens.json', repo.read('docs/design/tokens.json').replace('#2457D6', '#2457D7'));
    const s = repo.acproof(['status', 'search']);
    assert.equal(s.code, 1);
    assert.match(s.out, /LOCK-BROKEN[\s\S]*design system: docs\/design\/tokens\.json changed after approval/);
    assert.equal(repo.acproof(['design', 'status']).code, 1);

    assert.equal(repo.acproof(['design', 'reopen']).code, 0);
    assert.equal(repo.acproof(['design', 'build']).code, 0);
    assert.equal(repo.acproof(['design', 'approve']).code, 0);
    assert.doesNotMatch(repo.acproof(['status', 'search']).out, /LOCK-BROKEN/);
  });

  it('tokens prints each token resolved in light and dark mode, for a token or a group', () => {
    ready();
    let r = repo.acproof(['design', 'tokens', 'color.feedback.danger']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /^color\.feedback\.danger +color +#c62828 +#ff8a80$/m);
    assert.deepEqual(JSON.parse(repo.acproof(['design', 'tokens', 'color.text.primary', '--json']).out), [
      { path: 'color.text.primary', type: 'color', light: '#111318ff', dark: '#f5f6f8ff' },
    ]);
    r = repo.acproof(['design', 'tokens', 'color.feedback', '--json']);
    assert.deepEqual(JSON.parse(r.out).map((t) => t.path), ['color.feedback.danger', 'color.feedback.success']);
    assert.equal(repo.acproof(['design', 'tokens', 'color.feed']).code, 1, 'a group is a whole name, not a prefix');
    repo.write('docs/design/tokens.json', '{ "color": { "x": { "y": { "$value": "{color.nope}", "$type": "color" } } } }');
    r = repo.acproof(['design', 'tokens']);
    assert.equal(r.code, 1);
    assert.match(r.err, /does not load:[\s\S]*color\.x\.y: alias \{color\.nope\} names no token/);
  });

  it('lint fails a spec that names a token the design system does not have', () => {
    ready();
    addFeature(repo, 'search', {
      contracts: 'Uses `color.feedback.danger`, the `color.feedback` group, `spacing.md`, `order.status` and `tokens.json`;\nalso `color.feedback.warning` and `spacing.huge`.\n\n<!-- not `color.feedback.gone` -->\n\n```\n`spacing.none`\n```',
    });
    const r = repo.acproof(['lint', 'search']);
    assert.equal(r.code, 1);
    const named = [...r.err.matchAll(/names the token `([^`]+)`/g)].map((m) => m[1]);
    assert.deepEqual(named, ['color.feedback.warning', 'spacing.huge']);
  });

  it('verify runs acproof design lint as a gate', () => {
    approved();
    addFeature(repo, 'search');
    repo.acproof(['approve', 'search']);
    repo.write('feature.txt', 'on\n');
    repo.write('App/Home.swift', 'Text("a").foregroundStyle(.red)\n');
    repo.commit('build');
    const v = repo.acproof(['verify', 'search']);
    assert.equal(v.code, 1);
    assert.match(v.out, /gate {2}FAIL {2}acproof design lint/);
    assert.match(JSON.parse(repo.read('docs/features/search/report.json')).gates.at(-1).output, /App\/Home\.swift:1/);
  });

  it('the hook protects the approved design system, its generated code and config.json, and its human commands', () => {
    ready();
    assert.equal(hook('Edit', { file_path: `${repo.dir}/docs/design/tokens.json` }).code, 0, 'a draft is the agent\'s to edit');
    assert.equal(hook('Write', { file_path: `${repo.dir}/docs/design/lock.json` }).code, 2);
    repo.acproof(['design', 'approve']);
    for (const p of ['docs/design/tokens.json', 'docs/design/DESIGN.md', 'App/DS/DesignTokens.swift', 'web/styles/tokens.css', '.acproof/config.json']) {
      const r = hook('Edit', { file_path: `${repo.dir}/${p}` });
      assert.equal(r.code, 2, p);
    }
    assert.match(hook('Edit', { file_path: `${repo.dir}/docs/design/tokens.json` }).err, /approved design system[\s\S]*Stop and ask/);
    const tokens = repo.read('docs/design/tokens.json');
    assert.equal(bashThroughHook(repo, 'sed -i.bak s/16/12/ docs/design/tokens.json; rm -f docs/design/tokens.json.bak').post.code, 2);
    assert.equal(repo.read('docs/design/tokens.json'), tokens);
    assert.equal(hook('Bash', { command: 'acproof design approve' }).code, 2);
    assert.match(hook('Bash', { command: 'acproof  design   approve' }).err, /acproof design approve is for the human\. Stop and ask them to type \/acproof-design:design-approve/);
    assert.match(hook('Bash', { command: "claude -p '/acproof-design:design-reopen'" }).err, /acproof design reopen is for the human/);
    assert.equal(hook('Bash', { command: 'acproof design reopen' }).code, 2);
    assert.equal(hook('Bash', { command: 'acproof design lint' }).code, 0);
    assert.equal(hook('Edit', { file_path: `${repo.dir}/App/Home.swift` }).code, 0);
  });

  it('the human\'s slash commands exit 0 with the output and acproof\'s exit code, so a refusal reaches the agent', () => {
    const dir = new URL('../commands/', import.meta.url).pathname;
    const files = readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
    assert.deepEqual(files, ['design-approve.md', 'design-reopen.md']);
    for (const f of files) {
      const text = readFileSync(join(dir, f), 'utf8');
      const line = text.match(/^!`(.+)`$/m)?.[1];
      const m = line?.match(/^(acproof design [a-z]+) \$ARGUMENTS 2>&1; echo "exit \$\?"$/);
      assert.ok(m, `${f}: ${line}`);
      assert.equal(text.match(/^allowed-tools: (.+)$/m)?.[1], `Bash(${m[1]}:*), Bash(echo:*)`, f);
      // run as Claude Code runs it: by the shell, acproof on PATH; nothing to approve or reopen yet, so both refuse
      const r = spawnSync('sh', ['-c', line.replace('$ARGUMENTS', '')], {
        cwd: repo.dir,
        encoding: 'utf8',
        env: { ...process.env, ACPROOF_LOOP: '', CLAUDE_CONFIG_DIR: repo.claudeConfig, PATH: `${join(ACPROOF_ROOT, 'bin')}:${process.env.PATH}` },
      });
      assert.equal(r.status, 0, f);
      assert.equal(r.stderr, '', f);
      assert.match(r.stdout, /^acproof design: [\s\S]*(no DESIGN\.md|not approved)[\s\S]*\nexit 1\n$/, `${f}: ${r.stdout}`);
    }
  });

  it('check fails on a raw value or a changed design file, and lists a design re-approval after code', () => {
    approved();
    repo.git('switch', '-q', '-c', 'feature/x');
    repo.write('App/Home.swift', 'Text("a")\n');
    repo.commit('code');
    assert.equal(repo.acproof(['check']).code, 0);

    repo.write('App/Home.swift', 'Text("a").padding(16)\n');
    const c = repo.acproof(['check']);
    assert.equal(c.code, 1);
    assert.match(c.err, /design: App\/Home\.swift:1/);
    repo.write('App/Home.swift', 'Text("a")\n');

    repo.acproof(['design', 'reopen']);
    repo.write('docs/design/tokens.json', repo.read('docs/design/tokens.json').replace('#2457D6', '#2457D7'));
    repo.acproof(['design', 'build']);
    repo.acproof(['design', 'approve']);
    const late = repo.acproof(['check']);
    assert.equal(late.code, 0, late.err);
    assert.match(late.out, /design: docs\/design\/lock\.json changed in [0-9a-f]{12} "Reopen the design system" after code was committed/);
    assert.match(late.out, /design: docs\/design\/lock\.json changed in [0-9a-f]{12} "Approve the design system" after code was committed/);
  });

  it('check lists the design extension turned off against the base', () => {
    approved();
    repo.git('switch', '-q', '-c', 'feature/x');
    const config = JSON.parse(repo.read('.acproof/config.json'));
    delete config.extensions.design;
    repo.write('.acproof/config.json', JSON.stringify(config));
    repo.commit('drop design');
    assert.match(repo.acproof(['check']).out, new RegExp(`"extensions" was \\{"ui":\\{"version":"1\\.0\\.0"\\},"design":\\{"version":"${VERSION.replace(/\./g, '\\.')}"\\}\\} on main, is \\{"ui":\\{"version":"1\\.0\\.0"\\}\\} here`));
  });
});

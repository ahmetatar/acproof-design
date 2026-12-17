import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bind } from '../src/fw.js';

/**
 * The tests run against a checkout of fw: FW_ROOT, or ../feature-workflow next to this repository. Its test helpers
 * make throwaway projects; makeRepo here also installs this extension in them as Claude Code would (its plugin), with
 * a stub of the ui extension it requires.
 */
const HERE = fileURLToPath(new URL('..', import.meta.url));
/** This extension's version (package.json): what fw ext add writes into config.json. */
export const VERSION = JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8')).version;
export const FW_ROOT = resolve(process.env.FW_ROOT || join(HERE, '../feature-workflow'));
if (!existsSync(join(FW_ROOT, 'src/sdk.js'))) throw new Error(`no fw checkout at ${FW_ROOT}: set FW_ROOT`);

const fw = (rel) => import(pathToFileURL(join(FW_ROOT, rel)).href);
const helpers = await fw('test/helpers.js');
export const { addFeature, approvedFeature, bashThroughHook, hookInput } = helpers;
export const { formatCard, tmd } = await fw('src/lib/schemas.js');
export const { loadProject } = await fw('src/lib/project.js');
bind((await fw('src/sdk.js')).sdk); // for the tests that call the extension's modules directly

/** A stub of the ui extension: on, it adds nothing. */
const UI = mkdtempSync(join(tmpdir(), 'fw-ui-stub-'));
writeFileSync(join(UI, 'package.json'), JSON.stringify({ name: 'fw-ui', version: '1.0.0', type: 'module' }));
writeFileSync(join(UI, 'extension.js'), "export const api = 1;\nexport default () => ({ name: 'ui', summary: 'stub' });\n");

/** A project with fw set up, this extension and the ui stub installed (not on). */
export function makeRepo(options) {
  const repo = helpers.makeRepo(options);
  mkdirSync(join(repo.claudeConfig, 'plugins'), { recursive: true });
  const entry = (path) => [{ scope: 'user', installPath: path, version: '1.0.0' }];
  writeFileSync(join(repo.claudeConfig, 'plugins/installed_plugins.json'), JSON.stringify({
    version: 2,
    plugins: { 'fw-design@feature-workflow': entry(HERE), 'fw-ui@feature-workflow': entry(UI) },
  }));
  return repo;
}

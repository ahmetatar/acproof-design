import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bind } from '../src/acproof.js';

/**
 * The tests run against a checkout of acproof: ACPROOF_ROOT, or ../acproof next to this repository. Its test helpers
 * make throwaway projects; makeRepo here also installs this extension in them as Claude Code would (its plugin), with
 * a stub of the ui extension it requires.
 */
const HERE = fileURLToPath(new URL('..', import.meta.url));
/** This extension's version (package.json): what acproof ext add writes into config.json. */
export const VERSION = JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8')).version;
export const ACPROOF_ROOT = resolve(process.env.ACPROOF_ROOT || join(HERE, '../acproof'));
if (!existsSync(join(ACPROOF_ROOT, 'src/sdk.js'))) throw new Error(`no acproof checkout at ${ACPROOF_ROOT}: set ACPROOF_ROOT`);

const acproof = (rel) => import(pathToFileURL(join(ACPROOF_ROOT, rel)).href);
const helpers = await acproof('test/helpers.js');
export const { addFeature, approvedFeature, bashThroughHook, hookInput } = helpers;
export const { formatCard, tmd } = await acproof('src/lib/schemas.js');
export const { loadProject } = await acproof('src/lib/project.js');
bind((await acproof('src/sdk.js')).sdk); // for the tests that call the extension's modules directly

/** A stub of the ui extension: on, it adds nothing. */
const UI = mkdtempSync(join(tmpdir(), 'acproof-ui-stub-'));
writeFileSync(join(UI, 'package.json'), JSON.stringify({ name: '@acproof/ui', version: '1.0.0', type: 'module' }));
writeFileSync(join(UI, 'extension.js'), "export const api = 1;\nexport default () => ({ name: 'ui', summary: 'stub' });\n");

/** A project with acproof set up, this extension and the ui stub installed (not on). */
export function makeRepo(options) {
  const repo = helpers.makeRepo(options);
  mkdirSync(join(repo.claudeConfig, 'plugins'), { recursive: true });
  const entry = (path) => [{ scope: 'user', installPath: path, version: '1.0.0' }];
  writeFileSync(join(repo.claudeConfig, 'plugins/installed_plugins.json'), JSON.stringify({
    version: 2,
    plugins: { 'acproof-design@acproof': entry(HERE), 'acproof-ui@acproof': entry(UI) },
  }));
  return repo;
}

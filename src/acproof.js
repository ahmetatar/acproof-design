/**
 * What the extension uses of acproof, from the sdk acproof gives it (extension.js binds it before any of it runs). The extension
 * is installed apart from acproof, so it never imports acproof's modules: only what is here.
 */
export let CONFIG_FILE, loadProject;
export let EXIT, AcproofError, UsageError, bullets, print, printJson, table, warn;
export let recordWrites, renderTemplate;
export let commitHuman, hashFile, lockProblems, protectedPaths, requireSigningSetup;
export let git, userName;
export let tmd;

/** Takes acproof's sdk (acproof's src/sdk.js). */
export function bind(sdk) {
  ({
    CONFIG_FILE, loadProject, EXIT, AcproofError, UsageError, bullets, print, printJson, table, warn, recordWrites, renderTemplate,
    commitHuman, hashFile, lockProblems, protectedPaths, requireSigningSetup, git, userName, tmd,
  } = sdk);
}

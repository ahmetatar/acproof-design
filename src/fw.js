/**
 * What the extension uses of fw, from the sdk fw gives it (extension.js binds it before any of it runs). The extension
 * is installed apart from fw, so it never imports fw's modules: only what is here.
 */
export let CONFIG_FILE, loadProject;
export let EXIT, FwError, UsageError, bullets, print, printJson, table, warn;
export let recordWrites, renderTemplate;
export let commitHuman, hashFile, lockProblems, protectedPaths, requireSigningSetup;
export let git, userName;
export let tmd;

/** Takes fw's sdk (fw's src/sdk.js). */
export function bind(sdk) {
  ({
    CONFIG_FILE, loadProject, EXIT, FwError, UsageError, bullets, print, printJson, table, warn, recordWrites, renderTemplate,
    commitHuman, hashFile, lockProblems, protectedPaths, requireSigningSetup, git, userName, tmd,
  } = sdk);
}

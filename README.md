# The design extension

An extension of [acproof](https://github.com/ahmetatar/acproof). A product with screens settles its
design system once, with the human, before any feature (design skill), and the agent cannot change it afterwards.

Install it (with the ui extension it needs) from acproof's marketplace, then mount both in the project:

```
/plugin install acproof-ui@acproof
/plugin install acproof-design@acproof
acproof ext add ui
acproof ext add design
```

The plugin brings the code, the design skill and the human's slash commands; `acproof ext add` writes
`"design": { "version": "<installed>" }` into `.acproof/config.json`. CI installs the same version next to acproof
(`acproof ext packages`). Tests: `npm test`, against a checkout of acproof in `../acproof` or `ACPROOF_ROOT`. Changes go
under "Unreleased" in `CHANGELOG.md`. A release is `gh workflow run bump.yml`: it takes the version from that section,
runs the tests, pushes the tag `v<version>`, publishes `@acproof/design` to npm and creates the GitHub release.

```
docs/design/      ("dir" in the extension's settings in config.json: acproof design init --dir <folder>)
  DESIGN.md       intent, ## Outputs, then tables: ## Contrast, ## Forbidden, ## Allowed  (locked)
  tokens.json     W3C design tokens: palette, semantic colors (light/dark), typography,
                  spacing, radius, motion; the only source of these values               (locked)
  specimen.html   every token and contrast check on one page, for the human              (generated, locked)
  lock.json       sha256 of all of the above and the generated code   (written by acproof design approve)
```

- **One source, generated code.** `acproof design build` writes each target's code from `tokens.json`:
  `swiftui` (`DesignTokens.swift`: `DS.Color`, `DS.Typography`, `DS.Spacing` …) and `css` (`tokens.css`, custom
  properties with a dark-mode block). `acproof design lint` fails generated code that no longer matches.
- **Checked, not trusted.** Aliases resolve, types match, no cycles; every `## Contrast` pair meets its WCAG ratio
  in light and dark mode.
- **Locked.** `acproof design approve` (human only, `/acproof-design:design-approve`) locks it; `acproof approve <id>`
  refuses features until then. The hook blocks edits to the locked files and to `config.json` (so the extension cannot
  be turned off); a changed file makes the feature being built `lock-broken`. `acproof design reopen` (human only,
  `/acproof-design:design-reopen`) unlocks it.
- **Used, not bypassed.** `## Forbidden` lists raw values as `glob` + regex rows (a `|` in a cell is `\|`) (defaults per
  target: `Color(red:`, `.foregroundStyle(.red)`, `.font(.system(`, `.padding(16)`, `#ff0000`, `margin: 12px`, Tailwind
  `bg-[#…]`). `acproof design lint` fails each match outside the design system and `## Allowed`, by file and line.
  `acproof verify` runs it as a gate; `acproof check` runs it in CI and lists each design approval in the branch, and a
  changed `"extensions"` setting.
- **A new token is a human's decision.** The agent stops and asks; the human reopens, the design skill changes the
  tokens on the feature's branch, the human approves again, and the PR shows it.

Limits: the regexes see one line at a time, so a value assembled at runtime gets past them; that a feature used the
right semantic token (`danger`, not `success`) is for the spec's Contracts and the evaluator. `acproof lint` fails a
spec that names a token `tokens.json` does not have; `acproof design tokens <token>` gives the evaluator its resolved
values.

| Command | Does |
|---|---|
| `acproof design init [--targets <target>:<folder>,...] [--dir <dir>]` | DESIGN.md and starter tokens; the default `## Forbidden` per target |
| `acproof design build` | the generated code for every target, and specimen.html; refused once approved |
| `acproof design lint` | tokens, contrast, generated code, the lock, raw values in the code |
| `acproof design status` | `no-design`, `draft`, `lock-broken` or `approved` (exit 0 only when approved) |
| `acproof design tokens [<token>]` | every token resolved in light and dark mode |
| `acproof design approve`, `acproof design reopen` | human only |
| `acproof card design` | DESIGN.md's format |

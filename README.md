# The design extension

An extension of [feature-workflow](https://github.com/ahmetatar/feature-workflow). A product with screens settles its
design system once, with the human, before any feature (design skill), and the agent cannot change it afterwards.

Install it (with the ui extension it needs) from fw's marketplace, then mount both in the project:

```
/plugin install fw-ui@feature-workflow
/plugin install fw-design@feature-workflow
fw ext add ui
fw ext add design
```

The plugin brings the code, the design skill and the human's slash commands; `fw ext add` writes
`"design": { "version": "<installed>" }` into `.feature-workflow/config.json`. CI installs the same version next to
fw (`fw ext packages`). Tests: `npm test`, against a checkout of fw in `../feature-workflow` or `FW_ROOT`. A release
is a tag `v<version>` matching `package.json` and `.claude-plugin/plugin.json`.

```
docs/design/      ("dir" in the extension's settings in config.json: fw design init --dir <folder>)
  DESIGN.md       intent, ## Outputs, then tables: ## Contrast, ## Forbidden, ## Allowed  (locked)
  tokens.json     W3C design tokens: palette, semantic colors (light/dark), typography,
                  spacing, radius, motion; the only source of these values               (locked)
  specimen.html   every token and contrast check on one page, for the human              (generated, locked)
  lock.json       sha256 of all of the above and the generated code   (written by fw design approve)
```

- **One source, generated code.** `fw design build` writes each target's code from `tokens.json`:
  `swiftui` (`DesignTokens.swift`: `DS.Color`, `DS.Typography`, `DS.Spacing` …) and `css` (`tokens.css`, custom
  properties with a dark-mode block). `fw design lint` fails generated code that no longer matches.
- **Checked, not trusted.** Aliases resolve, types match, no cycles; every `## Contrast` pair meets its WCAG ratio
  in light and dark mode.
- **Locked.** `fw design approve` (human only, `/fw-design:design-approve`) locks it; `fw approve <id>` refuses
  features until then. The hook blocks edits to the locked files and to `config.json` (so the extension cannot be
  turned off); a changed file makes the feature being built `lock-broken`. `fw design reopen` (human only,
  `/fw-design:design-reopen`) unlocks it.
- **Used, not bypassed.** `## Forbidden` lists raw values as `glob` + regex rows (a `|` in a cell is `\|`) (defaults
  per target: `Color(red:`, `.foregroundStyle(.red)`, `.font(.system(`, `.padding(16)`, `#ff0000`, `margin: 12px`,
  Tailwind `bg-[#…]`). `fw design lint` fails each match outside the design system and `## Allowed`, by file and
  line. `fw verify` runs it as a gate; `fw check` runs it in CI and lists each design approval in the branch, and a
  changed `"extensions"` setting.
- **A new token is a human's decision.** The agent stops and asks; the human reopens, the design skill changes the
  tokens on the feature's branch, the human approves again, and the PR shows it.

Limits: the regexes see one line at a time, so a value assembled at runtime gets past them; that a feature used the
right semantic token (`danger`, not `success`) is for the spec's Contracts and the evaluator. `fw lint` fails a spec
that names a token `tokens.json` does not have; `fw design tokens <token>` gives the evaluator its resolved values.

| Command | Does |
|---|---|
| `fw design init [--targets <target>:<folder>,...] [--dir <dir>]` | DESIGN.md and starter tokens; the default `## Forbidden` per target |
| `fw design build` | the generated code for every target, and specimen.html; refused once approved |
| `fw design lint` | tokens, contrast, generated code, the lock, raw values in the code |
| `fw design status` | `no-design`, `draft`, `lock-broken` or `approved` (exit 0 only when approved) |
| `fw design tokens [<token>]` | every token resolved in light and dark mode |
| `fw design approve`, `fw design reopen` | human only |
| `fw card design` | DESIGN.md's format |

---
name: design
description: 'Set up or change the design system of a UI project: tokens (colors, typography, spacing, radius, motion) chosen with the human, code generated from them, locked by the human before any feature. Use when setup reaches a UI project, when acproof says the design system is not approved, or when a feature needs a token that does not exist. Triggers: "design system", "design tokens", "colors", "typography", "acproof design", "new token".'
---

# Design system

The design extension (`acproof ext add design`, after `acproof ext add ui`) gives a project one design system, settled once, with the human, before any feature: after `acproof design approve`, `DESIGN.md`, `tokens.json` and the generated code are locked, every feature builds on them, and `acproof design lint` (a gate in `acproof verify` and in `acproof check`) fails any raw color, font, spacing or radius in the code.

1. `acproof design init --targets <target>:<folder>` (the stack contract names it: `swiftui:<App>/DesignSystem`, `css:<folder>`). It writes `DESIGN.md` and a starter `tokens.json` in `docs/design` (`--dir` puts them elsewhere and records that in `config.json`).
2. Ask the human, one question at a time, each built on the answers so far: what the product should feel like and for whom, references they like, brand colors, typeface, light and dark mode, accessibility target. Their words go under `## Intent`. Never invent a brand color or typeface; ask.
3. Replace the starter tokens with their choices in `tokens.json` (W3C design tokens): a palette, then semantic tokens that alias it (`color.text.primary`, `color.surface.base`, `color.accent.default`, `color.feedback.danger`), typography styles with a `textStyle` for Dynamic Type, spacing, radius, motion. Features use only semantic tokens; add the roles the intent needs, nothing speculative.
4. `## Contrast`: every text and icon color on every surface it is used on (4.5 body text, 3 large text and icons). `## Forbidden` comes from init per target; tighten it, never loosen it to get past a check. `## Allowed`: only third-party or generated code, each with a reason. All three are tables (`acproof card design`); a `|` in a cell is written `\|`.
5. `acproof design build`, then `acproof design lint` until clean. Never edit generated files; change `tokens.json` and build again.
6. Commit. Tell the human to open `docs/design/specimen.html` and, when it is right, type `/acproof-design:design-approve` (it commits the locked files with `lock.json`). End your turn there.

## A feature needs a token that does not exist

Never add the value in code or in `tokens.json`. Stop: under "Blocked on" in `progress.md` write the role, where it is used and why no existing token fits; commit and end your turn. The human types `/acproof-design:design-reopen`; then steps 3–6 on the feature's branch, so the change shows in its PR.

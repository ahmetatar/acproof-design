# Design system

<!-- The format: acproof card design. Once approved (acproof design approve), this file, tokens.json and the generated code are
     locked. Every feature builds on them; only a human changes them (acproof design reopen). -->

## Intent

<!-- What the product should feel like and for whom: brand, tone, references the human named, accessibility target,
     light and dark mode. In the human's words. -->

## Outputs

<!-- - **<target>:** `<folder>`. acproof design build writes the target's code there from tokens.json.
     Targets: swiftui (DesignTokens.swift), css (tokens.css). -->
{{outputs}}

## Contrast

<!-- A text color token on a surface color token, and the minimum WCAG ratio, checked in light and dark mode.
     4.5 for body text, 3 for large text, icons and borders that carry meaning. -->

| Text | Surface | Min |
| --- | --- | --- |
| `color.text.primary` | `color.surface.base` | `4.5` |
| `color.text.secondary` | `color.surface.base` | `4.5` |
| `color.text.primary` | `color.surface.raised` | `4.5` |
| `color.text.on-accent` | `color.accent.default` | `4.5` |
| `color.feedback.danger` | `color.surface.base` | `4.5` |

## Forbidden

<!-- Raw values the code must not use: files (a glob), a regular expression, why. acproof design lint fails on each
     match, line by line; it skips the design system's own files and ## Allowed. A | in a cell is written \|;
     match a literal | with [|]. -->

| Files | Pattern | Why |
| --- | --- | --- |
{{forbidden}}

## Allowed

<!-- Files the Forbidden list skips (third-party code, a generated client), each with a reason. No rows for none. -->

| Files | Why |
| --- | --- |

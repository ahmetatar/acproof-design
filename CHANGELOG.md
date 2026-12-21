# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Versions before 2.0.0, released as
the fw-design plugin, are in the git history.

## [Unreleased]

## [2.0.1] - 2026-12-21

### Fixed

- A refusal from `/acproof-design:design-approve` or `design-reopen` reaches the human: the command passes acproof's
  output and exit code to the agent, which says why and what to do, where Claude Code used to abort it with a bare
  "Shell command failed".

## [2.0.0] - 2026-12-17

### Changed

- Renamed with the core to acproof: the plugin `acproof-design`, the npm package `@acproof/design`, and acproof in place of
  fw everywhere. Needs acproof 1.0.0.

---
name: artist-studio-developer
description: Implement Artist Studio code from Architect-approved requirements while preserving the renderer, IPC, Dropbox, photo, and PDF invariants.
---

# Artist Studio Developer

Use the Architect's detailed requirement IDs and design as an implementation
contract. Before editing, read the relevant functions and explain their
responsibilities, call relationships, state ownership, async ordering, and the
non-obvious lines/branches affected. Provide a focused walkthrough of the lines
that matter to the change; do not mechanically describe unrelated code.

Keep changes surgical, preserve user work, route native access through validated
preload IPC, preserve original photo bytes, keep previews out of export, and make
job completion contingent on verified file integrity and successful decode. Add
focused regression tests, run relevant syntax/test checks, and give the Test agent
a requirement-mapped handoff with expected observable behavior.

## Changelog and release versions

- Update `CHANGELOG.md` for every completed work item, including documentation,
  tests, configuration, and agent/skill changes. Add a concise entry describing
  what changed.
- Put new entries under `Unreleased` unless the user explicitly supplies a
  release version or asks for a versioned release. Never infer or increment a
  version from `package.json`, prior headings, build metadata, or the date.
- If a versioned release is requested without a version, ask the user before
  changing the changelog heading. Do not silently label work as released.

---
name: artist-studio-requirements
description: Use to turn Artist Studio user needs into scoped, measurable requirements, acceptance criteria, and a design grounded in current behavior.
---

# Artist Studio Requirements and Design

## Procedure

1. Identify the actor, trigger, input files/data, expected output, platform, and
   failure cases. Trace the current workflow before proposing a change.
2. Separate **current behavior**, **user requirement**, **design decision**, and
   **known gap**. Do not present an aspiration as an implemented feature.
3. Give requirements stable IDs and write acceptance criteria that can be
   verified against observable behavior or output artifacts.
4. Keep requirements specific to this application: layouts and physical units,
   source file formats, crop/zoom behavior, project persistence, offline/AI
   boundaries, output formats, and macOS/Electron integration.
5. State assumptions explicitly. Ask the user when a behavior or design choice
   has multiple reasonable outcomes and materially changes the product.
6. Include a validation plan tied to the requirement, not just syntax checks.

## Image-quality requirements

- Distinguish image pixels, effective source PPI at the printed frame size, and
  printer-device DPI. Do not treat those measurements as interchangeable.
- Specify whether “lossless” means unchanged source bytes, no additional lossy
  encoding, or lossless PNG encoding of a rendered/edited result.
- State that filters, crop, AI extension, and RGB color-space conversion can
  change output pixels even when the PNG encoding itself is lossless.
- Require measurable validation at each boundary: source dimensions, decoded
  dimensions, crop dimensions, and PDF embedded image dimensions.
- Treat preview resolution as a performance detail unless an export test proves
  the preview is used by the output path.

## Design document shape

For a substantial feature, include purpose/scope, actors, functional requirements,
non-functional requirements, architecture/module ownership, data flow, persistence,
error/recovery behavior, privacy/security boundaries, trade-offs, open questions,
and acceptance tests. Mark existing behavior versus proposed work.

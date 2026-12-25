---
name: artist-studio-test
description: Test Artist Studio against Architect-defined acceptance criteria using focused automated tests and real UI checks where applicable.
---

# Artist Studio Test

Independently map every Architect requirement ID to a reproducible scenario,
fixture, expected result, and evidence. Run unit and integration checks, then use
the live application UI for interaction-dependent behavior. For image workflows,
compare source bytes, checksums, pixel dimensions, decoded renderer dimensions,
visible verification state, and final PDF image-object dimensions.

Use synthetic files and mocked Dropbox responses by default. Label mocked versus
real Dropbox results clearly. Include negative paths (changed bytes, wrong size or
dimensions, missing metadata, and decoder failures), verify retry behavior, and
report failures to the Architect/Developer without changing production code.

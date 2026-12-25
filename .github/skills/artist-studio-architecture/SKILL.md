---
name: artist-studio-architecture
description: Use when tracing Artist Studio features, data flow, persistence, image handling, or export behavior across modules.
---

# Artist Studio Architecture

## Runtime map

- `main.js` starts Electron, loads settings, starts `ai/server.py`, opens the main
  window, and polls the configured Dropbox folder. Guest uploads open separate
  windows. Current `createWindow()` loads `index.html`.
- `preload.js` is the allow-listed IPC bridge. The renderer calls `window.artistDesk`
  for file access, project save/open, ICC profile access, HEIC conversion, and
  upload controls. Do not expose `ipcRenderer` or Node APIs directly.
- `index.html` is the active renderer and contains the magnet/badge editor, image
  pipeline, project JSON, PDF export, resume builder, and QR encoder. `index1.html`
  is a legacy page; check `main.js` before attributing runtime behavior to it.
- `inbox.js` scans local Dropbox-synced folders and emits path-based guest jobs.
- `uploader/worker.js` is the internet-facing guest form and Dropbox API client;
  it writes per-photo size, SHA-256, image dimensions when parseable, and
  Dropbox content-hash metadata.
- `upload-integrity.js` verifies local source bytes and decoded dimensions against
  the uploaded file metadata.
- `ai/server.py` is a separate loopback HTTP service for subject detection and
  optional AI extension. `setup.command` provisions its Python environment/models.
- `pdf-icc.js` hooks jsPDF image resources to attach an ICCBased RGB profile.

## Trace the image path

For automatic uploads, follow all of these steps:

1. The guest page selects browser `File` objects and posts them as multipart form
   data. The Worker hashes the original bytes, posts those same bytes to Dropbox,
   verifies Dropbox's returned size/content hash, and writes a per-photo sidecar.
2. Dropbox sync materializes files in the chosen local folder. `Inbox` scans
   filenames and mtimes/ctimes, observes a quiet interval, and for version 1
   uploads waits for the expected photo count and one valid sidecar per photo.
   It stores paths and metadata, not transformed pixel data.
3. `main.js` passes all photo paths unchanged. The renderer reads original
   bytes, invokes the macOS `sips` bridge only to decode HEIC/HEIF for display,
   and validates file size/SHA-256 and decoded dimensions before project save or
   job completion.
4. The renderer reads a path through `fs:read` when it needs image bytes. Its
   240-pixel tray thumbnail and up-to-1400-pixel `im.prev` image are for display.
   The slot canvas is also a screen preview.
5. Magnet/badge PDF export uses `im.naturalWidth` and `im.naturalHeight` to create
   an export canvas and lossless PNG image resource. Crop, shape, effects, and
   sRGB conversion are applied during rendering. PDF export is not called by
   `runJob()`; the user starts it separately.

Do not conflate file upload, Dropbox sync, automatic project creation, preview
rendering, and PDF export. They are separate stages with separate evidence.

## Evidence-first resolution diagnosis

Record and compare:

- byte size and decoded pixel dimensions of the local Dropbox file;
- pixel dimensions of the image loaded by the renderer;
- pixel dimensions of the PDF image XObject;
- which renderer file/version was active when the PDF was created;
- whether the project references the same source path and whether any AI/edit
  operation was applied.

Interpret results carefully:

- Smaller local file/image dimensions indicate an input, upload, or sync issue.
- Full local dimensions but smaller renderer dimensions point to decode/load or
  source-selection behavior.
- Full renderer dimensions but smaller PDF XObjects point to export or later PDF
  processing.
- A smaller display preview does not demonstrate a smaller export.

Renderer image objects cache the first bytes they read, so later replacement of
a local Dropbox path does not refresh that image. Versioned metadata detects the
replacement before job completion; legacy uploads lack that proof and must not
show a green check. One observed incident had two landscape files' ctimes after
the exported PDF, while their current versions were full resolution. This strongly
suggested late sync/materialization but did not prove what earlier bytes contained.

## Other feature boundaries

- `index.html` owns the built-in square magnet and round badge layouts, crop/zoom,
  looks and brightness, optional subject lock, AI extension UI, PPI readout,
  project files, undo/redo, and image PDF export.
- Resume import/edit/layout plus selectable-text PDF and ODT export are also in
  `index.html`; they do not pass through the photo pipeline.
- QR encoding and QR PNG/PDF poster generation are local renderer functions.
- The AI helper is bound to `127.0.0.1`. Local U2Net/LaMa and optional cloud
  provider requests are initiated by AI actions, not by normal photo placement.

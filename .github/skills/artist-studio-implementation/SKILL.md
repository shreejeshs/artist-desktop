---
name: artist-studio-implementation
description: Use when implementing or testing Artist Studio changes, especially Electron IPC, Dropbox ingestion, photo handling, and print exports.
---

# Artist Studio Implementation

## Repository conventions

- Make small, scoped changes and follow the existing vanilla JavaScript,
  Electron, Python, and single-page renderer patterns.
- Keep Electron main-process access behind named `preload.js` methods and
  validated IPC handlers. The renderer must remain isolated from Node APIs.
- Keep user photos and resume content local except when a user explicitly starts
  an AI feature configured for a cloud provider.
- Preserve source files. Store desktop project paths where the current project
  format does so; do not silently re-encode JPEGs during import or project setup.
- Check both the active renderer (`main.js` loads `index.html`) and the legacy
  `index1.html` before changing or documenting runtime behavior.
- Update `README.txt`, `uploader/UPLOADER-SETUP.txt`, or `CHANGELOG.md` only when
  the behavior they describe changes or is directly relevant.

## Image and PDF safety

- `im.prev` and tray thumbnails are preview-only. Do not use them for export.
- Confirm export dimensions from the source image and inspect the resulting PDF's
  image objects; do not rely only on UI labels or implementation intent.
- Keep PNG encoding lossless, but describe rendered output honestly: effects and
  conversion to sRGB may change pixels.
- Do not add a resolution cap, resize, JPEG re-encode, or hidden fallback in an
  upload/export path without an explicit requirement and a visible quality impact.
- For automatic Dropbox jobs, distinguish “project saved” from “all files read
  and decoded.” If changing the job lifecycle, make read/decode errors explicit
  and ensure failed jobs can be retried rather than silently marked complete.

## Validation

Run the narrowest relevant checks, then `git diff --check`:

- JavaScript syntax: `node --check main.js`, `node --check preload.js`,
  `node --check inbox.js`, and `node --check uploader/worker.js`.
- PDF ICC behavior: `npm run test:pdf-icc`.
- Python syntax: `python3 -m py_compile ai/server.py`.
- Dropbox changes should test file-byte preservation and inbox readiness/retry
  behavior; image export changes should compare decoded source dimensions with
  embedded PDF image dimensions.

Do not include `.env`, `ai/config.json`, `ai/debug`, model files, virtual
environments, or guest photo data in commits or generated documentation.

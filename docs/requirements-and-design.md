# Artist Studio — Requirements and Design

**Status:** Architecture baseline from the source tree inspected on 2026-12-18.
This document records current behavior and measurable product requirements; it
does not imply that every listed requirement has an automated test.

## 1. Purpose and scope

Artist Studio is an offline-first macOS desktop application for arranging photos
in print layouts, building ATS-oriented resumes, and producing QR codes/posters.
The Electron renderer performs layout and export locally. Guest uploads may enter
through an optional Cloudflare Worker that writes to Dropbox; the desktop app
consumes the Dropbox-synced files. AI subject detection and scene extension are
optional and separate from normal photo placement.

## 2. Actors and workflows

- **Studio operator:** imports photos, chooses a template, adjusts crops/looks,
  reviews image PPI, saves a project, and exports a PDF.
- **Guest:** uses the event upload page to submit a name, optional phone number,
  magnet shape, and image files.
- **Studio operator receiving uploads:** leaves Artist Studio running; it watches
  a selected local Dropbox-synced folder, creates a separate project window for
  each ready guest folder, and saves a project referencing the synced originals.
- **Resume user:** imports copied resume text, edits structured fields, and
  exports selectable-text PDF or ODT.
- **QR creator:** encodes a URL/access key and downloads a QR PNG or printable PDF.

## 3. Functional requirements

| ID | Requirement | Current implementation / status |
|---|---|---|
| FR-01 | Provide built-in US Letter/A4 square magnet layouts and a round badge layout. | Implemented in `index.html`; current templates include 12-slot square layouts and a six-slot round badge layout. |
| FR-02 | Import and order supported photos, assign them to slots, and add pages when needed. | Implemented in `index.html`; automatic Dropbox scanning supports JPG/JPEG, PNG, WEBP, GIF, BMP, HEIC, and HEIF. Other image types accepted by the guest form are not necessarily recognized by the inbox scanner. |
| FR-03 | Preserve the uploaded/source photo file and avoid resizing during normal JPEG ingestion. | The Worker forwards the submitted file body; version 1 uploads record byte identity, and the renderer verifies the synced source bytes before completion. JPEGs are not converted by `main.js`. |
| FR-04 | Decode HEIC/HEIF so the desktop renderer can display them without rewriting the source. | Implemented through macOS `sips` to PNG using the exact original bytes; the project retains the original path and file. |
| FR-05 | Support crop, zoom, looks, brightness, and optional subject-aware framing. | Implemented in the photo editor. Edits affect rendered export pixels; source files remain unchanged. |
| FR-06 | Show estimated effective source-photo PPI for the current crop and physical frame. | Implemented in the selected-photo status bar; the estimate assumes PDF printing at 100% / Actual Size. Printer DPI is a separate driver setting. |
| FR-07 | Export magnet/badge PDFs using source-resolution image data and lossless PNG encoding. | Current `index.html` and legacy `index1.html` exporters use decoded image natural dimensions. Export rendering applies crop/effects and normalizes to sRGB; it is not byte-identical to the source. |
| FR-08 | Tag RGB magnet/badge PDF images with an sRGB profile. | Implemented through `main.js`, `preload.js`, and `pdf-icc.js`; only RGB image objects are ICCBased and alpha masks remain grayscale. |
| FR-09 | Receive guest uploads, wait for a folder to settle, select the chosen magnet template, and create one project per guest. | Implemented across `uploader/worker.js`, `inbox.js`, `main.js`, and `index.html`. The watcher waits 25 seconds of quiet; legacy uploads may wait up to 150 seconds for a declared count, while version 1 uploads wait for every declared photo and valid sidecar without a timeout fallback. |
| FR-10 | Avoid duplicate guest projects after successful handling. | Implemented with a per-folder ledger in Electron user data. The ledger is updated after the project is written. |
| FR-11 | Make resume output one-column and text-selectable, with PDF and ODT exports. | Implemented in the renderer; import uses section-heading heuristics and the user must review the result. |
| FR-12 | Generate QR codes locally and export a PNG or Letter/A4 poster PDF. | Implemented in the renderer with a built-in byte-mode QR encoder. |
| FR-13 | Record a per-photo byte size, SHA-256, source dimensions when parseable, and Dropbox-returned content hash; verify Dropbox's stored size/hash before acknowledging a successful guest upload. | Implemented in the current `uploader/worker.js`; legacy deployed Workers must be redeployed to emit metadata. |
| FR-14 | For versioned uploads, wait for every expected photo and valid metadata sidecar, then decode each file and compare local bytes/hash/dimensions before saving/marking the job complete. | Implemented across `inbox.js` and `index.html`; failures remain retryable and are not written to the completed-job ledger. |
| FR-15 | Display a green check below every verified automatic-upload photo; no green check is shown for legacy/unverified files or mismatches. | Implemented in the photo tray; the check means the local synced bytes match the upload copy recorded and verified by Dropbox, with displayed decoded dimensions. |

## 4. Non-functional requirements

- **Pixel provenance:** At each image boundary, retain enough evidence to compare
  input bytes, decoded dimensions, and embedded PDF dimensions. Never use a UI
  thumbnail as evidence of export quality.
- **Privacy:** Do not upload photos or resume text to an Artist Studio application
  server. Guest uploads go to the operator's configured Dropbox through the
  optional Worker. Cloud AI receives photos only after an explicit AI action and
  only when configured.
- **Reliability:** A project must not be reported as fully ready while its source
  files are still syncing or cannot be read. Failures must be visible and
  retryable; never mark an unreadable job complete silently.
- **Data integrity:** Keep source files unchanged. Persist project state and
  settings without corrupting existing projects.
- **Color:** Keep PDF color-space behavior explicit. sRGB tagging does not
  guarantee printer output; driver/profile configuration remains external.
- **Print accuracy:** Physical layout dimensions and scaling assumptions must be
  stated. Effective image PPI is not printer DPI.
- **Compatibility:** The desktop app targets macOS and uses Electron, macOS `sips`,
  and a locally provisioned Python AI helper.

## 5. Architecture and ownership

```text
Guest browser
  -> uploader/worker.js (Cloudflare form and Dropbox API)
  -> Dropbox account
  -> Dropbox desktop sync / local folder
  -> inbox.js (folder discovery, quiet period, count, ledger)
  -> main.js (Electron job, HEIC conversion, project path, window)
  -> preload.js (allow-listed IPC)
  -> index.html (layout, image decode, preview, project, export)
  -> jsPDF + pdf-icc.js (print PDF)

index.html -- explicit AI actions --> http://127.0.0.1:8765
  -> ai/server.py -> local U2Net/LaMa or configured cloud image API
```

- `main.js`: Electron lifecycle, windows, menus, settings, IPC, Dropbox polling,
  guest-job orchestration, HEIC conversion, and AI helper lifecycle.
- `preload.js`: context-isolated bridge; do not expose arbitrary IPC or filesystem
  access to the page.
- `inbox.js`: pure Node folder scanner and guest-job builder. It reads names and
  timestamps but does not decode image pixels.
- `uploader/worker.js`: guest web form, input validation, Dropbox token refresh,
  raw upload request, and first-file contact manifest.
- `index.html`: active single-page application containing photo editing and PDF
  export, project JSON handling, resume builder, and QR generation.
- `index1.html`: legacy renderer; current `main.js` calls `loadFile('index.html')`.
- `ai/server.py`: local HTTP API for U2Net subject detection, optional vision
  analysis, cloud outpainting, and local LaMa fallback.
- `pdf-icc.js`: jsPDF resource hook for ICCBased RGB images.
- `upload-integrity.js`: renderer-side validation of exact byte count, SHA-256, Dropbox metadata, and decoded dimensions.

## 6. Photo and project data flow

1. The guest page posts the selected browser `File` to the Worker. The Worker
   reads its exact bytes once, computes SHA-256, byte size, and image dimensions
   when it can parse them, and posts those same bytes to Dropbox. It checks the
   Dropbox upload response's size and Dropbox content hash against the submitted
   bytes, then stores a versioned `.artist-studio.json` sidecar. There is no image
   canvas, resize, or re-encode step in the Worker.
2. The first upload writes `_contact.txt` with metadata protocol version 1 and
   expected photo count.    The local inbox waits for the quiet interval, every
   expected image, and one valid sidecar per image. New protocol uploads do not
   fall through to a timeout-based partial job. Older uploads without the
   protocol marker retain legacy processing but remain visibly unverified.
3. `main.js` keeps every original path, including HEIC/HEIF paths. It does not
   create an intermediate JPEG/PNG derivative for automatic guest setup.
4. `index.html`'s `runJob()` loads and decodes each source before completing the
   job. `upload-integrity.js` compares the same source Blob used for decoding
   against size/SHA-256 and checks decoded dimensions against upload dimensions
   (allowing swapped axes for EXIF orientation). For HEIC/HEIF, the exact source
   Blob is passed through the `sips` IPC decoder to create a display-only PNG.
   Each verified photo gets a
   green check in the tray. Mismatches and decode failures leave the job out of
   the completed ledger and provide a retry action.
5. Only after all photos decode and pass verification does the renderer save the
   `.json` project and call the job-complete IPC. Desktop projects store original
   file paths and verification metadata, not resized project images.
6. The renderer also creates a 240-pixel tray
   thumbnail and, for large images, an up-to-1400-pixel display bitmap. Slot
   canvases are also limited for screen rendering.
7. PDF export is separate from automatic project creation. It uses the decoded image,
   uses `naturalWidth`/`naturalHeight` for an export-size canvas, applies crop and
   selected effects, encodes the resulting canvas as PNG, and places it in the
   PDF. It converts rendered RGB output to sRGB before embedding.

“Lossless PNG” describes PNG encoding of the rendered canvas, not byte-for-byte
preservation of the source file. Cropping, color conversion, enhancement, AI, and
image decoding can alter pixels; the intended guarantee is no additional lossy
JPEG encoding or export downsampling.

## 7. Dropbox resolution investigation (2026-12-18)

### Findings

- The guest Worker forwards the selected `File` body to Dropbox without image
  processing.
- The local Dropbox files inspected were still **1080×1920**, **2160×1440**, and
  **4896×3672** pixels.
- The generated Artist PDF previously examined contained image objects of
  **1080×1920**, **1248×831**, and **1152×864** pixels. The two landscape objects
  are smaller than the corresponding full-size source dimensions; their aspect
  ratios are consistent with the landscape inputs.
- The project was saved at 11:55 and the PDF at 13:19. The local files' original
  mtimes were around 10:46, but the two landscape files had filesystem ctimes of
  21:13 and 21:14—hours after the PDF. The portrait file's ctime was 11:04,
  before the project and PDF. The current files are full resolution.
- The automatic project JSON stores paths to the synced Dropbox files. It does
  not store the lower-resolution preview bitmap.
- The available active and legacy export implementations use the loaded image's
  natural dimensions. Current source has no JPEG downsampling stage in the
  Worker, inbox scanner, job setup, or PDF resource creation.

### Conclusion and unresolved evidence

The inspected Dropbox-to-project code does **not** downsample JPEGs. For the
measured files, the local Dropbox copies retain their full dimensions. Therefore,
Dropbox upload itself is not supported as the cause of the reduced PDF objects.
If the PDF used those exact paths, the reduction occurred after the file reached
Dropbox or the PDF came from a different input/build than the source now
available. The exact point is not proven by the PDF because it does not retain
source filenames or upload checksums.

The PDF timestamp (13:19) is earlier than the current `main.js` and `index.html`
edits (22:41 and 22:44). Before those edits, `main.js` loaded `index1.html`; the
legacy renderer in the repository also exports from `naturalWidth` and
`naturalHeight`. Thus neither checked-in exporter provides a known resizing step
that explains this artifact. The exact runtime build and the dimensions observed
by its renderer at export time are not captured.

The strongest explanation is a **Dropbox sync/materialization race during
automatic project setup**, not a resize in the Worker. `Inbox` decides readiness
from quiet timestamps and photo count; it does not confirm final file bytes or
dimensions. `runJob()` starts image loading, saves the project, and marks the job
done without awaiting every decode. The renderer caches the first file bytes it
reads in the image object. If Dropbox later replaces or hydrates that local path,
the open window can continue using the earlier cached image while the path on disk
now points to the full-resolution file. The late ctimes for the two landscape
files and their smaller PDF counterparts strongly fit this sequence.

This is strong circumstantial evidence, not a byte-for-byte historical proof:
ctime can change for metadata as well as file content, and the bytes present at
13:19 were not captured. To prove the exact transient state, compare upload
checksums/dimensions with the local files at readiness, renderer dimensions after
decode, and the final PDF XObjects. The current code records none of those
provenance values.

## 8. Remaining gaps and release checks

1. **Resolution provenance:** Extend automated coverage and release testing to
   compare decoded local dimensions with embedded PDF image dimensions; current
   automated upload tests do not exercise PDF output.
2. **Format agreement:** The Worker form accepts broad `image/*` types and several
   camera formats, while `inbox.js` only discovers JPG/JPEG, PNG, WEBP, GIF, BMP,
   HEIC, and HEIF. Make accepted guest formats match what the automatic app path
   can decode.
3. **Stale setup documentation:** Keep upload setup instructions aligned with
   the current PNG-based HEIC path and automatic watcher instead of the former
   manual-folder/HEIC-to-JPEG instructions.
4. **Live Dropbox round trip:** The automated integration test mocks Dropbox's
   API. Verify the currently deployed Worker against a disposable test folder
   before production use; do not use guest personal photos for this check.
5. **Live UI verification:** Automated tests do not yet exercise the rendered
   green check or visible retry control in an Electron window. Run this with the
   Test agent on a host where the approved Computer Use service is available.

## 9. Acceptance criteria for image-resolution changes

- Given a JPEG with known dimensions, automatic inbox setup retains the original
  local path and does not create a resized derivative.
- After successful decode, the renderer reports dimensions matching the image
  data at that path.
- For an unedited photo, exported PDF image XObjects retain the decoded source
  pixel dimensions; crop geometry changes placement/clipping, not the source
  image object's pixel dimensions.
- A preview thumbnail/bitmap may be smaller, but tests demonstrate that it is not
  the PDF export source.
- If an input is still syncing, unavailable, or invalid, the app does not report
  it as successfully processed and the user has an explicit recovery action.
- For version 1 uploads, no automatic job opens until all declared photos and
  their metadata sidecars have synced. A mismatch or decode failure prevents
  completion; Retry reruns validation against the current local copies.
- A green photo-tray check appears only when the exact local source bytes match
  the verified upload metadata and the decoded dimensions agree (or are swapped
  solely due to EXIF orientation).

## 10. Architect handoff: upload integrity implementation

This is the persistent code walkthrough for the Developer and Test agents. Keep
function-level responsibilities and invariants current when the implementation
changes; line numbers are intentionally avoided because they drift.

### Developer: relevant code nuance

- **`uploader/worker.js` — `upload()`:** `file.arrayBuffer()` is the single source
  for dimensions, SHA-256, Dropbox's content hash, and the request body. Do not
  hash one representation and upload another. Dropbox `content_hash` is its
  4-MiB block-hash algorithm, not a plain file SHA-256. Require the returned
  Dropbox size and content hash to match before creating a sidecar. Sidecar name
  follows Dropbox's returned `path_display`, because `mode: add` may autorename
  a duplicate photo. `_contact.txt` carries protocol version 1 so the inbox can
  distinguish old uploads from incomplete new metadata.
- **`inbox.js` — `parseContact()`, `validUploadMetadata()`,
  `scanFolder()`, `ready()`:** contact protocol version is the compatibility
  switch. New versioned uploads must have valid sidecars for every discovered
  image and must reach the declared photo count; never let a timeout turn a
  partial versioned upload into a ready job. The sidecar is metadata, not
  proof-of-local-copy; final byte validation belongs to the renderer. The job
  carries `photoMetadata` keyed by original absolute path. `fail()` releases an
  in-flight job but suppresses automatic reopen; `retry()` is explicit user
  intent; only `markDone()` writes photo filenames into the durable ledger.
- **`main.js` — `prepareJob()` and job IPC:** do not pre-convert/re-encode job
  photos. Retain the same original paths that the metadata describes, including
  HEIC. Keep `job:done`, `job:failed`, and `job:retry` explicit so a renderer
  mismatch cannot accidentally enter the completed ledger. `checkInbox()` only
  opens a window; it does not claim that its photos have been read.
- **`preload.js`:** expose named job methods only. Renderer code must not gain
  direct access to filesystem APIs or `ipcRenderer`.
- **`index.html` — `sourceFile()`, `decodedFile()`, `ensureImg()`:** the original
  source Blob is retained in `im.file`; HEIC display conversion consumes that
  same original Blob and writes only `im.displayFile`. This ensures the bytes
  later hashed are exactly the bytes from which the displayed image was decoded.
  `im.prev`, tray thumbnails, and slot canvases are reduced display derivatives,
  never upload verification or PDF export sources.
- **`verifyUploadedPhoto()` and `runJob()`:** verify every photo (continue after
  one fails so each gets a result), compare byte size/SHA-256 and decoded pixel
  dimensions, and show green only after success. The project is saved and
  `jobDone()` is called only after every required decode/check succeeds. On any
  failure, do not call `jobDone()`; show a useful error and offer explicit retry.
- **Project JSON:** preserve the original source path and the verification
  metadata (`vfy`) so reopening a guest project can re-check the source and show
  truthful status. The metadata is not the image itself and must never replace
  its bytes.
- **`upload-integrity.js`:** it is a browser/CommonJS shared helper. Validate the
  metadata shape before digesting; allow swapped width/height only because EXIF
  orientation may rotate the decoded view. A null server dimension means local
  decode still occurs and exact hash proves the same uploaded file, but cannot
  claim a direct server-dimension comparison.

### Test agent: acceptance-to-evidence map

| Requirement | Repeatable scenario | Pass condition |
|---|---|---|
| FR-13 | Mock Dropbox token/upload endpoints, submit a synthetic PNG via the Worker, inspect captured requests and sidecar. | Uploaded request bytes equal the browser file; Dropbox size/content hash are checked; sidecar includes byte size, SHA-256, dimensions, and Dropbox proof. |
| FR-14 | Materialize the captured bytes and sidecar into a temporary inbox fixture; vary missing sidecar, invalid checksum, wrong size, wrong dimensions, and corrupted bytes. | Incomplete versioned job is not ready; matching file decodes and passes; each mismatch is visible, withheld from done ledger, and retryable. |
| FR-15 | Open the guest job UI with a verified fixture and with legacy/mismatched fixtures. | Green check appears under each verified photo only, showing decoded dimensions; no green check for legacy, mismatch, or decode failure. |
| Export preservation | Export a known full-size source in the app and inspect the generated PDF image objects. | Embedded source-image dimensions equal decoded source dimensions; slot/canvas preview sizes do not limit export pixels. |

Automated coverage is in `tests/dropbox-upload-integrity.test.js`; it mocks the
Dropbox API and is not proof of a real deployed Worker round trip. Before
production, the Test agent should use a disposable test folder and synthetic
photo to confirm the deployed Worker version, Dropbox-synced bytes, and visible
green-check state. Do not use personal guest images or credentials in fixtures.

## 11. Round badge “cracking” report: evidence, requirements, and handoff

**Status:** Source-grounded review of the two supplied screenshots and the active
renderer on 2026-12-18. Automated source/function and PDF-structure regression
tests were added, but the reported print/UI defect remains unconfirmed and no
production rendering code was changed.

### Evidence and diagnosis

- The screenshot named `Screenshot 2026-12-18 at 6.12.44 PM.png` shows Artist
  Studio with **“Square magnets · US Letter · 12 slots (61 / 54 mm)”** selected.
  The filled slot is the rounded-square magnet, not the circular badge template.
- `Screenshot 2026-12-18 at 6.12.04 PM.png` shows a Canva page with six circular
  photo placements. It is a different editor/template view. The images look
  circular at the screenshot scale, but the screenshot does not establish
  Canva’s physical diameters, cut-guide settings, source dimensions, exported
  PDF geometry, or whether the reported “cracking” appears in print.
- **Root cause is not established.** The images are not an apples-to-apples
  comparison, and neither is an exported Artist Studio round-badge PDF. “Cracking”
  could mean jagged/haloed circle edges, a gap or seam at the ring, a different
  crop/aspect, layout/cut-line geometry, low effective PPI, or a defect visible
  only in a PDF/print. The supplied screenshots cannot distinguish those causes.
  They do not prove a circle-mask, source-resolution, or PDF-export failure.
- The active runtime is `index.html` (`main.js` loads it; `index1.html` is
  legacy). Its round template is A4, six-up, with a 58.5 mm circular photo slot
  inside a centered 70 mm ring/cut-guide diameter: a 5.75 mm radial annulus.
  The square screenshot instead shows the 54 mm rounded-square photo slot with
  a 3.5 mm frame on the 12-up US Letter template.
- In the active renderer, `build()` places a `disc` for each Ø70 mm round frame
  behind the Ø58.5 mm photo slot. The screen `disc` has a 1 CSS-pixel outline;
  its fill is the shared ring color. The slot canvas preview is clipped by the
  `.slot` element's `overflow:hidden` and shape-specific CSS `border-radius`;
  `render()` calls `paint()` without its optional `clip` argument. PDF export
  separately calls `clipPhotoSlot()`, which creates a jsPDF circle path at the
  slot center/radius and applies it as a clipping path. When “Print cut guides”
  is checked (checked by default), export draws the Ø70 mm circle; the guide is
  not the Ø58.5 mm image crop boundary.
- `assign()` initializes every newly assigned slot at zoom 1 and center
  (`cx=cy=.5`); crop state is per slot and can diverge after edits. `cropRect()`
  uses a square source crop. `photoResource()` embeds a PNG made at the decoded
  image’s `naturalWidth` × `naturalHeight`; the reduced `im.prev` is only used
  for screen preview. Thus source code describes full decoded-source dimensions
  for the PDF image resource, but no screenshot or PDF here verifies a real
  input’s decoded dimensions, effective PPI, or final rendered edge quality.
- **Evidence still needed to diagnose the report:** an Artist Studio screenshot
  with the round template selected and the reported defect visible; ideally the
  exact exported PDF plus its source image dimensions and the Artist Studio
  build/version. If “cracking” means a print-only effect, the printer/scaling
  settings and a scan/photo of the print are also needed. Preserve original
  images; do not send them to an external service for diagnosis.

### Scope and design decision

Actor: studio operator. Trigger: select **Round magnets · A4 · 6 slots**, place
one or more images, optionally adjust each slot’s crop and the shared ring color,
then export a PDF. The intended output is a 210 × 297 mm page with six centered
round layouts. Keep these separate: the Ø70 mm physical cut-guide/ring boundary,
the Ø58.5 mm circular visible-photo aperture, the source crop/aspect, raster
antialiasing at the edge, and source-image resolution. Do not treat a screen
preview, circle outline, or PDF image-XObject rectangle as proof of the others.

Preserve current product behavior unless a confirmed reproduction disproves it:
the ring is a shared color-filled annulus; the photo aperture is circular; the
cut guide is the outer Ø70 mm circle and remains controlled by “Print cut
guides”; each slot’s crop remains independently editable. For repeated
placements of the same source with untouched defaults, the initial crop should
be identical. Do not force later-edited slot crops to stay synchronized. No
resize/re-encode of original files is in scope. PNG encoding of a rendered
export remains lossless encoding, not a claim of unchanged source pixels.

### Functional requirements

| ID | Requirement | Acceptance criteria |
|---|---|---|
| FR-16 | Keep the round photo aperture circular in both preview and exported PDF; no source-image content may be visible outside that aperture. | With a known asymmetric test image, all six preview slots and the rendered PDF show image content only within the Ø58.5 mm circle. The PDF has a circular clipping path centered on each slot; rasterized output has no source-colored pixels outside the crop circle, allowing at most a one-output-pixel antialias boundary tolerance. No square corners or rectangular image overflow is visible. |
| FR-17 | Preserve repeatable round-template physical geometry and cut-guide semantics. | Export page measures 210 × 297 mm (±0.2 mm). All six photo apertures measure Ø58.5 mm and their centers match the coordinates in `T.badge.slots` after mapping from mm; all six outer ring/guide circles measure Ø70 mm and share the aperture centers (±0.2 mm). The annulus is 5.75 mm radial width. With guides on, a thin outer Ø70 mm cut-guide is present; with guides off, that guide is absent. Ring fill is consistent across all six placements and changing the shared ring color changes every ring, not the photo aperture. |
| FR-18 | Make initial crops consistent for repeated placements while retaining per-slot edits. | Assign the same known source to at least two badge slots without edits. Their saved `zoom`, `cx`, and `cy` and calculated source crop rectangles are equal; their visible crops align. Move/zoom one slot and verify the other remains unchanged. Reopen the saved project and verify both crops and the selected badge template persist. |
| FR-19 | Keep photo export resolution independent of preview size and report effective source PPI from the visible crop. | For each fixture, record original and decoded dimensions, calculated source crop dimensions, and PDF embedded PNG dimensions. The photo XObject dimensions equal decoded `naturalWidth` × `naturalHeight`; they are not capped to the preview’s ≤1400-pixel bitmap or ≤420-pixel slot canvas. The crop-to-frame PPI is crop-side pixels ÷ (58.5 / 25.4); do not report printer DPI as source PPI. Cropping/clipping changes visible area, not source-file bytes or the XObject’s pixel dimensions. |

### Error behavior, architecture, and validation

- Missing/unreadable test sources must be reported as a failed test, not counted
  as proof that the mask or resolution is correct. Keep original files intact.
- If an output is blank, has the wrong page/template, or cannot be parsed/rendered,
  capture that as a failure with the source fixture and PDF; do not silently
  substitute a square layout or low-resolution preview.
- Ownership remains in `index.html`: template geometry (`T.badge`, `build`,
  `pos`), crop and canvas mask (`cropRect`, `paint`), slot defaults (`assign`,
  `placeInOrder`), source decode (`ensureImg`), full-size PDF resource
  (`losslessPng`, `photoResource`), circle path (`clipPhotoSlot`), and PDF page,
  ring, guide, and image placement (the `exp` handler). `main.js` continues to
  load `index.html`; no IPC or upload change is required by this design.
- Validate a deterministic synthetic PNG with unique colors/markers at each
  corner and a known dimension (for example 1200 × 900). Exercise default
  framing, repeat assignment, one independently edited slot, white and
  contrasting ring colors, guides on/off, save/reopen, and PDF export. Inspect
  both PDF clipping/page geometry and a rasterized PDF; inspect actual embedded
  image dimensions rather than inferring them from the screen.
- Automated checks may establish renderer geometry, project persistence, and
  PDF structure. The Test agent must also interact with the live Electron UI to
  select the badge template, verify the displayed rings/guides/crops, export,
  and compare its output. If the reported cracking cannot be reproduced with
  the synthetic fixture, request the matching round-template screenshot/PDF
  before proposing a visual redesign.

### Developer handoff (bounded)

First add focused regression coverage for FR-16–FR-19. Implement only a
criterion that fails against the active renderer; do not “fix” the defect by
changing the square template, downsampling, JPEG-re-encoding, removing the ring,
or changing cut-guide semantics. Preserve these code invariants:

- `T.badge` is the single source of page, slot, photo-aperture, and outer-ring
  geometry. `build()` creates the screen ring and slot from those values;
  `pos()` maps millimeters to page percentages. Keep the ring centered around
  the photo aperture, not around an independently rounded screen rectangle.
- `cropRect()` defines the source square from per-slot zoom/center and clamps it
  to the source (unless existing supported extension behavior is active). Do
  not derive export framing from `im.prev` or the displayed canvas.
- `paint()` masks the preview canvas after drawing; its `destination-in` mask
  and the slot’s CSS `border-radius` are preview responsibilities. `assign()`
  supplies independent default crop state; do not make separately editable
  slots share mutable crop state.
- `photoResource()` deliberately uses decoded natural dimensions. `losslessPng`
  rasterizes/effects that full-sized image in sRGB; the PNG may therefore contain
  processed pixels but must not be resized to the preview. `clipPhotoSlot()`
  applies vector circular clipping at PDF placement; keep clipping and source
  image pixel dimensions as separate concerns.
- In the `exp` handler, the outer ring fill and optional Ø70 mm guide are drawn
  independently of the photo clipped to Ø58.5 mm. Preserve the “guides” toggle,
  shared ring-color behavior, and document graphics-state save/restore around
  each photo.

Report the failing criterion, changed function, test evidence, and any remaining
ambiguity. If all criteria pass and the user’s defect still cannot be reproduced,
stop without a speculative production-code change and request the missing
matching round-template artifact.

### Test agent handoff (bounded, independent)

Do not change production code. Map the fixtures and observations directly to the
criteria below; include the Artist Studio build, source/decoded dimensions, PDF,
and measurements in the report.

| Requirement | Repeatable scenario / fixture | Observable output and pass/fail rule |
|---|---|---|
| FR-16 | In the live app select the round badge template. Place the 1200 × 900 four-corner-color PNG; also run a fixture with transparent source corners if the renderer accepts it. Check all six preview slots, export PDF, rasterize at a stated output resolution. | Pass only if image pixels remain inside every circle in preview and PDF. No square-corner spill, white/transparent wedge caused by mask disagreement, or source-colored halo outside the circle beyond the stated one-pixel raster antialias tolerance. |
| FR-17 | Export the badge page with guides on, then off; repeat with a non-white shared ring color and white. Parse PDF page size, clip paths, ring fills, and guide strokes; measure all six centers/diameters. | Pass only at 210 × 297 mm ±0.2 mm, six aligned Ø58.5 mm clips and Ø70 mm ring/guide boundaries, 5.75 mm radial annuli, consistent color, and guide visibility matching the toggle. |
| FR-18 | Place the same four-corner source into two slots, save, change crop in one slot, save/reopen the project. | Before edit, crop parameters/visible marker alignment are identical. After edit, only that slot changes. After reopen, template and both slot-specific settings match saved values. |
| FR-19 | Record fixture byte hash, encoded dimensions, browser decoded `naturalWidth`/`naturalHeight`, crop geometry, PDF image XObject dimensions, and effective PPI. Use one image larger than 1400 pixels on its long side. | Pass only if the original hash is unchanged, decoded and XObject dimensions match, preview limits do not cap export dimensions, and PPI uses the visible source crop and 58.5 mm frame. A full-resolution XObject alone does not pass the mask/print-geometry criteria. |
| Report diagnosis | Compare like-for-like: Artist Studio round-template UI and PDF against the supplied Canva view; record crop, ring/cut-line size, and exact meaning/location of “cracking.” | State whether the defect is reproduced. If it is not, do not claim a root cause; request an Artist Studio round-template screenshot and exported PDF showing the issue, plus print/scaling evidence if print-only. |

**Stop condition:** The architectural diagnosis and the Developer/Test handoffs
are documented here. Stop after verifying this source-grounded review; no
production source has been changed.

## 12. Correction: image aspect ratio vs. slot crop (2026-12-19)

**Correction to the previous report:** It over-focused on the square-vs-round
screenshot mismatch and did not investigate the shared placement path. That
mismatch remains true of the first pair of screenshots, but it is not a root
cause for the newly clarified complaint. Per the user's new evidence, Artist
Studio also shows the same family photo in the round template. The shared
square-slot/circle-slot photo pipeline is therefore the relevant trace.

### Verified behavior and root-cause finding

For a new slot and for PDF placement, the active source code does **not**
non-uniformly scale a photo in either built-in slot shape. A fresh placement is
already **fill/crop**, not whole-photo contain. This can make a subject appear
larger or differently framed than a full-frame Canva placement, but it does not
make the source photo geometrically wider or taller. There is one narrow
preview-only caveat: `ensureImg()` rounds the width and height of a reduced
preview bitmap independently. For some non-integral ratios this can produce a
tiny aspect-ratio difference in the screen preview, but it cannot affect the
PDF image resource or PDF placement. The actual user photo dimensions are not
available here, so its preview-rounding error cannot be measured. Neither a
screenshot nor the synthetic fixture proves that the deployed app/PDF used the
same source version.

The common path in active `index.html` is:

1. `addFiles()` creates each photo object; a drop onto a slot reaches `assign()`,
   while automatic fill reaches `placeInOrder()`. Both initialize independent
   slot state to `zoom:1,cx:.5,cy:.5` (plus color settings). They do not reshape
   or re-encode the source. `main.js:110` loads `index.html`; `index1.html` is
   not the current runtime path.
2. `ensureImg()` decodes the source and records its oriented browser
   `naturalWidth` and `naturalHeight`. It may create `im.prev` with its longest
   side reduced to at most 1400 pixels. The two requested bitmap dimensions
   are independently rounded, so for some sources the preview bitmap's ratio
   differs slightly from the original; it is still display-only and is never
   used by export. HEIC/HEIF uses the existing display decode path.
3. `cropRect(st,iw,ih)` returns a **square** source crop with side
   `s=min(iw,ih)/zoom`, centered from `cx,cy` and clamped to image bounds.
   At default zoom 1, a 1200 × 900 landscape source uses a 900 × 900 crop
   (`sx=150`, `sy=0` at center): 150 source pixels are removed from each
   horizontal edge. A 900 × 1200 portrait source removes 150 pixels from each
   vertical edge. A square source is not cropped at this default.
4. Preview `render()` sets a square canvas and calls `paint(cv,st,px)`.
   `paint()` draws the square crop (`s × s`) into a square (`px × px`), with
   equal source-to-destination scale on x and y. When using `im.prev`, it uses
   the preview-width ratio for source coordinates on both axes; because the
   preview bitmap may have a tiny rounding-induced ratio error, the screen
   preview can inherit that small error. The CSS slot clips the square canvas
   to rounded-square or circle geometry; it does not squeeze a rectangular
   photo into the mask. The screen canvas is capped at 420 device pixels, so
   preview softness is possible, but that cap does not turn a full photo into
   a contain-mode placement.
5. PDF export does not use the preview canvas or `im.prev`. `photoResource()`
   makes a full-natural-dimension PNG; `losslessPng()` creates a same-width,
   same-height canvas. For placement, `exp` sets `k=t.s/s`, then calls
   `doc.addImage(..., x-sx*k, y-sy*k, photo.width*k, photo.height*k, ...)`.
   The same `k` multiplies both source dimensions, preserving `width/height`.
   The vector path made by `clipPhotoSlot()` crops visibility to the slot (a
   rounded rectangle for square magnets, a circle for round badges); it does
   not stretch the image. Effects/color conversion can change pixels, not
   geometry.

For comparison, the existing **“Make square” / “Fit in circle”** button uses a
smaller zoom to contain the entire source: `zoom=min(iw,ih)/max(iw,ih)` for a
square, and approximately `min(iw,ih)/(hypot(iw,ih)*1.03)` for a circle. This
preserves the full source rectangle inside the slot, so the photo does not fill
all the square/circular area. The renderer shows hatched empty area (and offers
optional Extend); in PDF, absent an extension background, the uncovered area
shows the page/ring behind it. Thus the product choice is material:

- **Fill / cover:** preserve aspect ratio, enlarge uniformly until the target is
  filled, and crop the excess. This matches the current default `zoom=1` square
  crop; it does not promise every source edge remains visible.
- **Fit / contain:** preserve aspect ratio and show the whole source image,
  accepting visible empty area around it. Define what fills that area in both
  preview and PDF (for example transparent/page or a chosen background).
- **Stretch:** independently scale x and y to fill. This is not the current
  implementation and should not be introduced.

The new screenshot, as described by the user, and the previous Canva screenshot
now show Artist Studio and Canva using circular layouts, respectively. The user
reports the distortion in both square and round layouts, after manual zoom/crop,
and in both preview and exported PDF. The app version and source dimensions for
that exact output are not yet known. No exact crop or source aspect ratio can be
extracted reliably from the screenshots alone.

### Functional requirements

| ID | Requirement | Acceptance criteria |
|---|---|---|
| FR-20 | Preserve the decoded source aspect ratio in PDF placement for both square magnets and round badges; preview resizing must not introduce perceptible aspect distortion. Slot masks may clip visibility. | For a 1200 × 900 fixture at zoom 1, source landmarks remain circular in both previews and PDFs. PDF placement uses one scale factor `k` for both natural dimensions, so `(photo.width*k)/(photo.height*k)=photo.width/photo.height` exactly (within PDF numeric serialization tolerance). For a >1400-pixel fixture with a ratio not exactly representable after integer preview sizing (for example 2401 × 1800), record the preview bitmap's actual dimensions and x/y scale error; keep it below 0.1% for ordinary photo ratios or render the preview crop without anisotropic resizing. No screenshot alone proves this criterion. |
| FR-21 | Use **fill slot; crop overflow** as the default for new slots; never stretch to match the slot. Keep whole-photo fit as an explicit, separate action. | `assign()` and `placeInOrder()` create `zoom=1,cx=cy=.5`. For a 1200 × 900 source, the default crop is 900 × 900 at `(150,0)` and displays only that centered square in both 54 mm square and 58.5 mm round apertures. The source ratio remains 4:3 before clipping; the round mask clips to a circle and does not change scale. The full image's PDF placement uses the same `k` on width and height. Existing “Make square” / “Fit in circle”, slider zoom below 1, subject auto-frame, and saved project crops may use contain-like state; they must remain distinguishable from a fresh default fill crop. |
| FR-22 | Keep preview-only resolution separate from PDF geometry and report crop quality from source pixels. | For each fixture, record encoded dimensions, decoded natural dimensions, preview-bitmap dimensions, crop rectangle, and embedded PDF image dimensions. A source larger than 1400 px long may have a reduced preview but its export XObject remains at natural decoded dimensions. At default zoom, crop-side PPI is `min(iw,ih)/(frameMm/25.4)` for the square crop; printer DPI remains separate. |
| FR-23 | Keep the placement-mode decision and unsupported evidence visible to the operator/developer rather than labeling crop as distortion or claiming a source-resolution defect. | The test report distinguishes non-uniform stretch, uniform scale, crop, circle/rounded-slot clipping, preview softness, and source resolution. It states the actual chosen mode and records source dimensions. If the matching original/PDF is unavailable, the report marks visual diagnosis unconfirmed. |

### Product decision (answered 2026-12-19)

The operator chose **option 1: fill the slot; crop overflow; do not stretch**.
This confirms the current intended behavior for fresh placements; it does not
request changing the default crop geometry. Preserve the existing separate
contain-like action and make sure its label/help text cannot be mistaken for
the default fill behavior. In particular, “Make square” currently fits the
whole image inside a square; “Fit in circle” fits it inside a circle.

The operator reports the issue after manual zoom/crop in both preview and PDF,
which is not explained by the fresh-slot default. The `Help > Build information`
menu now reports `app.getVersion()`, the running application path, and Electron
version. On macOS, `Artist Studio > About Artist Studio` also shows the package
version. Record this information with any reproduction so source code and
running application builds can be distinguished.

### Developer handoff (bounded)

Treat FR-21 as the accepted product decision. The new-slot default already
implements it; do not rewrite the crop pipeline or change source geometry.
Verify both import paths and add/retain focused regression checks for FR-20 and
FR-21. If a fresh slot fails the stated crop equations, fix only the failing
transform. Do not add any x/y-specific scaling or re-encode source files.
Consider clarifying the “Make square” label/help text because its current action
contains the whole photo rather than filling the slot; keep the existing action
available unless the operator requests a separate UI change.

- Preserve the distinct roles: `assign()`/`placeInOrder()` initialize per-slot
  framing; `cropRect()` selects a square source region; `paint()` and CSS mask
  only preview that region; `ensureImg()` owns original decode and a
  ratio-preserving preview derivative.
- Preserve `photoResource()` dimensions from `naturalWidth`/`naturalHeight`,
  `losslessPng()` same-size rendering, and the single `k=t.s/s` placement scale
  in `exp`. `clipPhotoSlot()` controls visible geometry only.
- Do not interpret square cropping as stretching, infer print quality from
  `im.prev`, or claim PNG encoding leaves edited/rendered pixels byte-identical.
  Include original/decoded/XObject dimensions and crop math in the test report.
- If a genuine non-uniform transform is found in a regression test, fix only
  that transform and report which function violated FR-20. If tests confirm
  uniform scaling but the photo still looks “stretched,” do not add a
  speculative code patch; request the exact crop state and matching output.
  Prefer synthetic, non-personal fixtures. If the original personal image is
  required, keep it local and report its dimensions/hash rather than sending it
  to an external service.

### Test agent handoff (bounded, independent)

Do not change production code. Use a synthetic 1200 × 900 PNG with a regular
grid, circles, and distinct markers at all four edges. Record its file hash and
dimensions. Test both 54 mm square magnet slots and 58.5 mm round badge slots:

| Requirement | Repeatable scenario / fixture | Observable output and pass/fail rule |
|---|---|---|
| FR-20 | Place a 1200 × 900 synthetic source with circular/grid landmarks into fresh square and round slots; then repeat with 2401 × 1800 to exercise rounded preview dimensions. Export both PDFs. | Default 1200 × 900 preview has exact source AR; PDF transform has exactly one `k` for both dimensions. Record the larger fixture's actual `im.prev` dimensions and anisotropy, expected around 0.04165% for 1400 × 1050; pass preview only if below 0.1% or if implementation avoids the discrepancy. Measure the PDF independently; preview ratio cannot be inferred from its PDF. |
| FR-21 | In a new project, import the same known 1200 × 900 photo, place it once in a square slot and once in a round slot without pressing controls, and record zoom. Then deliberately activate “Make square” / “Fit in circle”, zoom slider below 100%, Auto-frame/Detect subjects, and reopen a saved project. | Fresh slots show `zoom=1` and crop `(150,0,900)`, not whole-photo contain. The fit button/other state changes are distinguishable (zoom/crop values and visible empty area); none stretch the image. Confirm imported photo dimensions and state from the local source/project, not screenshot pixel estimates. |
| FR-22 | Use source larger than 1400 px on its long side. Record source bytes/dimensions, decoded `naturalWidth`/`naturalHeight`, `im.prev` dimensions, slot canvas size, crop rect, PDF image XObject dimensions, and PPI. | Pass only if `im.prev`/slot-canvas limits do not affect export dimensions, XObject dimensions match decoded natural dimensions, and crop PPI uses the actual selected source crop and physical slot size. |
| FR-23 | Compare the newly described Artist Studio round screenshot with a live square and round export made from the same synthetic source. If available, repeat with the operator’s original and PDF locally. | Label the result “stretch” only if landmark aspect changes beyond tolerance; otherwise classify it as crop/fit, mask clipping, preview softness, or unconfirmed. Do not upload personal photos or PDFs to external services. |

### Reproduction needed for a remaining mismatch

The family-photo original and matching project/PDF were not provided for this
review, so its decoded dimensions, actual slot `zoom/cx/cy`, and output
transforms cannot be measured. The 1200 × 900 and 2401 × 1800 numbers above are
synthetic arithmetic fixtures, not measurements of that family photo.

To isolate the complaint without changing code:

1. Start a **new project** (not Restore/Opened project), select the square
   template, import the exact original photo, and place it in an empty slot.
   Record the selected-slot zoom label and save the project JSON locally.
   Repeat with a fresh round-template project. Do not press “Make square” /
   “Fit in circle”, Auto-frame, Detect subjects, zoom below 100%, or move the
   crop before recording the fresh-slot behavior.
2. Compare the project slot state (`zoom`, `cx`, `cy`) and source `naturalWidth`
   / `naturalHeight` with the equations above. Fresh slots should have zoom 1
   and centered cover crop. A persisted `zoom<1` means contain-like framing;
   project files preserve crop state, and reopening does not reset it.
3. Then deliberately activate the fit button and record the changed zoom. The
   “Make square” label on the square template is potentially misleading: its
   implementation fits the whole rectangular photo inside the square, rather
   than filling/cropping the square. Manual slider zoom below 100%, subject
   auto-frame, and saved project values can also produce a contain-like view.
4. Repeat with a manually zoomed/cropped slot and export the PDF. Compare using
   a grid/circular-landmark test and inspect image placement transforms. A face
   or screenshot comparison is not a reliable geometric ratio test. Record
   version/path from `Help > Build information`. Keep any personal source,
   project, and PDF local; synthetic fixtures are preferred for shared evidence.

`npm run test:badge-template` currently passes six synthetic/source-level tests.
They cover ordinary `render()` preview masking, fresh fill/crop defaults,
zoom-in and zoom-out crop equations for both templates, PDF uniform transforms,
preview scaling, badge geometry, persistence, and PPI. They do not rasterize a
real Electron export or verify printer output. The Test agent could not access
the Computer Use service (`platform unavailable` / `client is not authorized`),
so the reported preview/PDF behavior is not yet live-verified.

**Stop condition:** The shared photo path and scale math have now been traced for
both layouts, and the aspect-ratio requirements and handoffs are documented.
The fill-versus-contain choice is resolved in favor of fill/crop. No
non-uniform scale failure has been reproduced in source-driven tests; investigate
further when a fresh-project reproduction identifies whether a user-visible
mismatch is in preview or export and includes build/version and zoom state.

### Automated baseline and live-test limitation

`npm run test:badge-template` runs `tests/badge-template-regression.test.js`.
Together with `npm run test:pdf-icc`, the current focused run passes six tests.
The badge tests execute extracted active-renderer functions with a recording
canvas and inspect generated jsPDF clipping paths, PDF image dimensions,
template geometry, crop/project persistence, and PPI. These checks do **not**
rasterize the actual Electron-rendered PDF to verify edge pixels and do not
replace a live UI test. The Test agent could not access the Computer Use service
(`platform unavailable` / `client is not authorized`); no Artist Studio UI,
exported PDF, or physical print was observed. Use the manual procedure from the
Test agent to collect those artifacts before claiming that the reported defect
is fixed or has a proven cause.

## 13. Dec-20 screenshot: zoom 1× but partial slot fill

**Status:** New counterevidence reviewed 2026-12-20. This section supersedes
the previous “no mismatch reproduced” conclusion for the reported visual
symptom. No production source was changed.

### Screenshot and source reconciliation

The supplied Artist Studio screenshot visibly has the **Square magnets · US
Letter · 12 slots** template selected. In its first slot, the photo occupies
the upper part of the rounded-square aperture and the lower part shows the
dark slot background. The screenshot crop itself does not include the zoom
readout; the operator separately reports that the selected slot reads **1.0×**
and that no fit/zoom action was used.

That result is **not consistent with the ordinary active-renderer path** for a
valid, opaque photo at zoom 1. This is stronger evidence than the earlier
square-versus-circle comparison and must not be dismissed as the expected
square crop or as the tiny `im.prev` integer-rounding difference.

Verified source behavior:

- `main.js` loads `index.html`. The Help → Build information dialog reports the
  app version, app path, and Electron version. The screenshot does not expose
  this information, so its runtime cannot yet be tied to the inspected
  workspace build.
- A new direct drop calls `assign()`; tray auto-fill and guest `runJob()` call
  `placeInOrder()`. Both create a separate slot object at zoom 1 and center
  (`cx=cy=.5`). Project restoration is distinguishable in data: `loadProject()`
  restores each saved slot's `zoom`, `cx`, and `cy` without resetting them.
  The screenshot alone cannot establish whether the slot came from a fresh
  drop or a restored project. A restored slot at valid zoom 1 still takes a
  square crop; restoration alone does not explain an empty lower band.
- For any decoded opaque source dimensions `W,H > 0`, at zoom 1,
  `s=min(W,H)`. With default center, `cropRect()` yields `sx=(W-H)/2, sy=0`
  when `W>=H`, or `sx=0, sy=(H-W)/2` when `H>W`. Its clamp keeps the crop
  inside the decoded source. Example 1200 × 900: `[sx,sy,s]=[150,0,900]`.
- At that state, `paint()`'s in-bounds branch draws that square source crop
  into the *entire* square canvas destination `(0,0,px,px)`. It cannot leave a
  42%-high blank strip for an opaque source. The out-of-bounds fallback is not
  expected at zoom 1 with a valid centered crop; when reached in ordinary
  `render()`, it draws a light hatch, not the screenshot's dark solid region.
- `render()` uses a square backing canvas, capped at 420 backing pixels, and
  calls `paint(cv,st,px)` without the optional `clip` argument.
  `.slot canvas` is styled to fill the slot. The square slot's rounded CSS
  boundary clips only its corners; `devicePixelRatio` changes backing
  resolution, not the canvas's aspect ratio or the height painted.
- The ordinary preview selects `im.prev` when present and zoom ≤1.8. The
  `im.prev` dimension-rounding nuance can cause a small ratio error, but not a
  large unpainted band for normal photo proportions. It does not account for
  the shown partial fill. PDF export uses the full decoded source and a single
  `k=t.s/s`; it is a separate path and cannot establish why this preview looks
  partial.

**Root cause confirmed and fixed:** The 2026-12-24 Build Information screenshot
reported Build ID `30eef3effef6-c7f535a43063`, matching the workspace source
fingerprint before this fix. This confirms the running app used the code under
review; it was not a separate stale Applications copy. An opaque synthetic JPEG
with EXIF orientation 6 reproduced the blank band in the active renderer:
`naturalWidth × naturalHeight` was 1200 × 1800, while `createImageBitmap()` made
`im.prev` 1400 × 933 (the encoded, unrotated axes). `paint()` used a centered
1200 × 1200 crop and scaled it using `im.prev.width / naturalWidth`; the source
rectangle extended beyond the preview, leaving 102,900 of 176,400 canvas pixels
transparent. The slot background therefore showed through below the photo.

`ensureImg()` now checks the preview bitmap dimensions against the displayed
image dimensions. When the bitmap retained the encoded EXIF axes, it normalizes
the image through an oriented canvas before creating the preview bitmap. The
original photo bytes and full-resolution export path remain unchanged. The
headless Electron raster regression now covers orientation-free PNGs and an
EXIF-oriented JPEG, and verifies the centered crop, normalized preview
dimensions, and opaque source pixels across every canvas row. The JPEG case
failed before the fix and passes after it. The user's original photo bytes were
not provided, so its EXIF metadata was not independently inspected; the
synthetic case reproduces the same visible failure mechanism. PDF/print output
remains a separate validation path.

### Original Developer handoff (diagnosis now confirmed)

The accepted product intent remains **fill the slot; crop overflow; no stretch**.
That is already the new-slot default in the inspected source. First tie the
reported screenshot to a runtime and slot state; do not replace the crop
algorithm or add a fit-to-slot transform.

1. Record Help → Build information and confirm the application path/version
   correspond to the workspace `index.html`.
2. In a fresh square-magnet project and a separate restored-project case,
   record the target slot's source file identity, decoded `naturalWidth` /
   `naturalHeight`, `zoom`, `cx`, `cy`, `subj`, `im.prev` dimensions, `px`,
   `devicePixelRatio`, and `cropRect()` result. Confirm whether `paint()` takes
   its in-bounds or out-of-bounds branch.
3. Use only an opaque 1200 × 900 four-quadrant/grid PNG. At zoom 1, the actual
   renderer's 420 × 420 canvas readback must have alpha 255 throughout and
   pixels from all four expected crop quadrants; the square CSS radius may hide
   corner pixels on screen but must not leave a horizontal unpainted band.
   Repeat with a source >1400 px long side to exercise `im.prev`.
4. If this exact synthetic case leaves a band, repair only the demonstrated
   renderer/decode/scale branch and preserve the uniform PDF `k`. If the
   synthetic case passes but the family image does not, check the local source
   for alpha/blank pixels and compare the selected tray photo with the slot's
   `st.img`; do not transmit the photo externally. If app path/version differs,
   report the build discrepancy before editing this source tree.
5. Test PDF export separately with the same synthetic source: its visible
   square crop must fill the aperture, and its embedded image dimensions must
   equal decoded natural dimensions. Do not infer this from preview pixels.

### Approved Test handoff (independent; no production edits)

| Scenario | Fixture / observable evidence | Pass/fail |
|---|---|---|
| Fresh drop | New project, square template, opaque 1200 × 900 four-color/checker fixture, one direct drop. Record zoom label plus slot state, source dimensions, `sx/sy/s`, `px`, DPR, and 420 × 420 canvas pixel readback. | Pass only if zoom is 1, crop is `[150,0,900]`, the direct in-bounds draw covers the full canvas with opaque pixels, and expected colors occupy the full square. Fail on any unpainted horizontal band. |
| Automatic fill | Same fixture placed by `placeInOrder()` and by guest `runJob()` setup using a local synthetic fixture. | Each fresh slot starts at zoom 1/center and renders the same full square crop. |
| Project restore | Save a fresh slot, reopen it, then repeat with a deliberately saved fit/zoom-out state. | Fresh saved state remains a full crop at zoom 1; fit state reproduces only when its saved zoom/crop requires it. State values explain the output. |
| Reduced preview | Opaque >1400 px fixture; inspect actual `im.prev` dimensions and raster canvas output, not merely `drawImage` arguments. | Preview has no large blank band and matches its calculated crop. Record any small rounding ratio error separately. |
| PDF export | Export the fresh-drop fixture; inspect page render, PDF clip, image XObject dimensions, and placement transform. | The image fills the square aperture under uniform scale; no blank lower band, no nonuniform transform, and XObject dimensions equal decoded source dimensions. |
| Runtime match | Record app build information and compare app path/version with the source build under review. | Report confirms whether screenshot runtime uses this renderer; otherwise stop attributing it to current `index.html`. |

**Current status:** The EXIF-oriented preview mismatch is fixed and covered by
the pixel-level regression test. The screenshot's Build ID established that the
reported app used the affected source. The raster test does not exercise PDF
export; validate PDF output separately before making print-quality claims.

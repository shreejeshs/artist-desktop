ARTIST STUDIO
=============

Artist Studio is an offline-first macOS desktop application for creating:
- lossless, print-ready magnet and badge layouts;
- ATS-friendly, selectable-text resumes; and
- printable QR codes and upload posters.

The Electron interface does the layout, editing, preview, and export work locally.
Optional AI features communicate only with the configured local or cloud image
provider. User photos and resume text do not need to be uploaded to any app server.


APPLICATION PURPOSE
-------------------
- Produce studio-quality pictures in exact US Letter or A4 layouts.
- Preserve full source-photo resolution and embed lossless PNG pixels in PDF exports.
- Keep originals unchanged: trimming, enhancement, AI extension, and colour effects
  are rendering operations used for previews and exports.
- Build resumes with a one-column structure, standard headings, selectable text,
  and no tables or decorative graphics, which are more compatible with applicant
  tracking systems (ATS).
- Generate QR codes locally, including optional upload-access keys, and print them
  as PNG images or Letter/A4 posters.


QUICK START
-----------
1. Install Node.js LTS and Python 3.11 or 3.12 (Python 3.13+ is not supported).
2. Open this folder, right-click setup.command, and choose Open.
3. Wait for "Setup finished".
4. Right-click start.command and choose Open the first time; later it can be double-clicked.

To stop the app, use Cmd+Q. Closing the last window keeps upload watching active
on macOS; a normal quit stops Artist Studio and its local AI helper. After
updating application files, use Cmd+Q before reopening: closing and reopening a
window can reactivate the old process without loading the updated main process.

The Artist Studio item in /Applications is a launcher, not a self-contained
application bundle. Keep the full artist-desktop project folder in
~/Documents/artist-desktop and run setup.command there once. The launcher in
/Applications then starts Electron from that project folder. For a portable
installation, use start.command or npm start from the project folder.


MAIN WORKFLOWS
--------------

Magnets and badges
- Choose a built-in US Letter/A4 square or badge layout.
- Add JPG/JPEG, PNG, WEBP, GIF, BMP, HEIC, or HEIF photos. HEIC/HEIF files are
  decoded by macOS into PNG at the original pixel dimensions without additional
  lossy re-encoding; the original HEIC/HEIF file remains unchanged in projects.
  The automatic Dropbox inbox recognizes these formats; TIFF, AVIF, and camera
  RAW files are not currently handled by that watcher.
- Drag photos into slots or use the photo tray for fast placement.
- Crop and zoom each slot, optionally lock the frame to a detected subject.
- Apply Studio, Vivid, Warm, Cool, Matte, Soft Portrait, or Black & White looks.
- Use the AI Extend or Make Square action when a photo needs more generated area.
- Select a photo to see its estimated effective image PPI (source pixels per
  inch) for the current crop, zoom, and frame size. The estimate assumes the PDF
  prints at 100% / Actual Size; print-dialog scaling changes it. As a general
  guide, 300+ PPI is high, 240–299 good, 180–239 fair, and below 180 low.
- Export PDFs with the available source pixels embedded as lossless PNG and
  tagged with an sRGB ICC profile for consistent RGB interpretation. The profile
  does not alter image pixels or replace the printer's profile/driver settings.
  Photos are rendered into sRGB before embedding, so Display P3 colours outside
  the sRGB gamut may be mapped during conversion. Printer DPI is separate and
  does not increase effective image PPI.

Resume Builder
- Paste text copied from a Word or PDF resume, then click Import.
- Standard headings such as Experience, Education, Skills, Projects, and
  Certifications are detected and placed into the matching sections.
- Edit fields directly. Preview pages update automatically.
- Export PDF for printing/application upload or ODT for LibreOffice/TextEdit editing.
- Output is one column, uses real selectable text, and avoids tables, icons,
  images, and ATS-hostile graphics.

QR Code
- Enter a URL or the address of the guest-upload page.
- Optionally add an access key; it is appended to the URL as ?k=<key>.
- Select an error-correction level, colours, title, and page size.
- Download a PNG or a printable Letter/A4 poster PDF.


AUTOMATIC GUEST UPLOADS
-----------------------
The optional Cloudflare Worker in uploader/worker.js provides a mobile upload page.
Each guest supplies a name, phone number, magnet type, and photos. A matched
Dropbox folder receives the files and a _contact.txt manifest.

Setup:
1. Follow uploader/UPLOADER-SETUP.txt to deploy the current uploader/worker.js and configure Dropbox.
2. Open Artist Studio and choose File > Choose uploads folder...
3. Select the synced Dropbox folder that contains guest folders.
4. Enable Watch for new uploads, or use Check for new uploads now.

When an upload finishes syncing, Artist Studio creates a separate window, chooses
the round or square template from _contact.txt, places photos in order, and saves
an .json project. Projects use Documents/Artist Studio Projects by default.
The current Worker stores per-photo SHA-256, byte size, dimensions when readable,
and Dropbox's returned content hash in a sidecar file. The inbox waits for those
sidecars and the declared photo count. Artist Studio decodes every photo, compares
the exact local bytes and dimensions with the upload metadata, and only then marks
the job complete. A green check below each guest photo means its synced file
matches the uploaded Dropbox copy; older uploads without metadata are visibly
unverified and do not receive a green check.

The macOS menu bar also has an Uploads menu for the same controls. The app
remains available while watching if all windows are closed; use Cmd+Q to quit.
Use Help > Build information to view the app version, Build ID, full Git commit,
Git working-tree status, runtime-source SHA-256, application folder, and Electron
version. The Build ID combines the short commit with a fingerprint of the key
runtime source files, so it also changes when those files have uncommitted edits.
On macOS, Artist Studio > About Artist Studio also shows the application version.


IMAGE AND EXPORT DETAILS
------------------------
- Source project files keep their original photo paths or embedded source bytes.
- HEIC/HEIF files are decoded with macOS sips to PNG at their original pixel
  dimensions. This avoids additional lossy re-encoding; the original file is not
  modified. HEIC may itself use lossy compression, which PNG conversion cannot undo.
- Preview canvases may be resized for speed; exports request source-resolution data.
- EXIF-rotated JPEG previews are normalized to their displayed orientation before
  resizing, so preview crops keep the same proportions as the decoded original.
- Print backgrounds, effects, crop shapes, and AI extensions are composited at export
  resolution. No JPEG encoding is used by the application.
- Project JSON has a version field. Guest projects and session autosaves are
  written atomically; the manual Save project dialog writes directly to its
  selected file. A guest ledger prevents already-saved uploads from reopening.
- Projects can be saved and reopened with File > Save project and Open project.


AI FEATURES
-----------
The local helper runs at http://127.0.0.1:8765 and is never exposed outside the
computer. Subject detection uses U2Net; scene extension uses LaMa when no cloud
provider is configured.

AI setup:
- Offline: no ai/config.json is required.
- Stability/OpenAI: copy ai/config.example.json to ai/config.json and set provider
  and credentials. Put the API key in the application .env file as API_KEY.
- Credential lookup uses process environment variables first, then the .env file,
  then the legacy ai/config.json api_key field. Existing process variables are never
  overwritten by values read from .env.
- Vision-assisted extension: for OpenAI, optionally set "describe_model" to a
  vision-capable model in ai/config.json. The helper describes the scene and edge
  subjects before outpainting, helping avoid duplicated people or limbs.
- Delete ai/config.json or stop providing API_KEY to return to local LaMa mode.

Cloud image services charge according to their account and provider terms. The
app's default is the local LaMa model, which needs no API key.


DEVELOPMENT AND FILE MAP
------------------------
- main.js: Electron main process, menus, IPC, settings, guest upload watching.
- build-info.js: Build ID, Git revision/status, and runtime-source fingerprint.
- preload.js: allow-listed bridge between the browser renderer and Electron.
- index.html: active browser UI, layouts, image pipeline, resume builder, and QR encoder.
- index1.html: legacy renderer; current main.js loads index.html.
- inbox.js: Dropbox guest-folder scanning and finished-upload detection.
- ai/server.py: local HTTP helper for subject detection and image extension.
- uploader/worker.js: Cloudflare Worker upload page and Dropbox API integration.
- upload-integrity.js: browser-side SHA-256, byte-size, and decoded-dimension verification.
- docs/requirements-and-design.md: requirements baseline, architecture map, and
  evidence-based Dropbox resolution investigation.
- .github/agents/ and .github/skills/: Artist Studio Architect and its
  requirements, architecture, and implementation skills.
- setup.command: creates the Python environment and downloads/installs dependencies.
- start.command: launches the Electron app and local helper.
- assets/: application icon files.
- CHANGELOG.md: unreleased changes and release notes.

Useful validation commands:
- node --check main.js
- node --check preload.js
- node --check inbox.js
- node --check uploader/worker.js
- npm run test:upload-integrity
- python3 -m py_compile ai/server.py

Electron start: npm start


TROUBLESHOOTING
---------------
- If setup or startup fails, keep the Terminal window open and read the error.
- On macOS Gatekeeper, right-click setup.command or start.command and choose Open.
- HEIC conversion failures are reported in the guest-project window.
- If a project photo shows a warning, the original source file moved or was deleted.
- If guest uploads do not appear, verify Dropbox sync, the _contact.txt file,
  the selected uploads folder, and the 25-second quiet period.
- If a cloud AI request fails, Artist Studio reports the fallback engine and tries
  local LaMa unless there is no local model or setup is incomplete.

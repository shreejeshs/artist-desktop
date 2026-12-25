# Changelog

Notable application changes are recorded here. Versioned entries document
published releases; unreleased entries describe changes not yet shipped.

## Software Release 1.0.0 — 2026-12-25

### Changed
- Fixed blank lower areas in square-slot previews for EXIF-rotated JPEGs by
  normalizing preview dimensions to the image's displayed orientation.
- Build information now includes a verifiable Build ID, full Git commit,
  working-tree status, and SHA-256 fingerprint of the key runtime source files.
- Added Help > Build information with the Artist Studio version, running
  application path, and Electron version; configured the macOS About panel to
  show the application version.
- Added focused round-badge regression tests for circular preview/PDF masks,
  layout geometry, crop persistence, embedded image dimensions, and PPI. The
  supplied screenshots show different templates, so no production rendering
  change was made without a reproducible round-template defect.
- Guest uploads now include per-photo size, SHA-256, image dimensions when
  available, and Dropbox content-hash metadata. The desktop app waits for the
  complete verified upload, decodes each photo before job completion, shows a
  green per-photo integrity check, and allows explicit retry after a mismatch.
- HEIC/HEIF guest photos are decoded from the same original bytes that are
  checksum-verified; the display PNG is not mistaken for the original source.
- Added mocked Worker-to-inbox integrity tests for Dropbox hash mismatches,
  incomplete manifests, explicit retry, and completion-ledger behavior.
- Magnet and badge PDFs now tag lossless RGB photo images with an sRGB ICC-based
  color space so color-managed viewers and print workflows interpret the pixels
  consistently. Printer-specific color management remains in the driver.
- Added a selected-photo print-quality readout showing estimated effective image
  PPI from the current crop, zoom, and frame size. Clarified that printer DPI is
  controlled by the printer driver and that the estimate assumes 100% printing.
- Replaced the non-operative 300/450/600 DPI selector with accurate print-resolution
  guidance; PDF export continues to embed available source pixels as PNG.
- Centralized cloud API-key lookup for image outpainting and optional vision analysis.
- Credential priority is process environment, then the project `.env` file, then
  the legacy `api_key` in `ai/config.json`. Values from `.env` no longer overwrite
  environment variables supplied by the launching process.
- Vision analysis returns without looking up credentials when it is not configured.
- Added a developer-agent rule to record every completed work item in the
  changelog and ask before assigning a release version that the user has not
  supplied.
- Added a reusable PDF/source-image comparison procedure for distinguishing
  visual enhancements from ICC conversion, cropping, and image compression.

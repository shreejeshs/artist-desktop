---
name: artist-pdf-output-comparison
description: Compare Artist Studio print PDFs across versions, including embedded photo resolution, placement, color spaces, and frame geometry.
---

# Artist Studio PDF Output Comparison

Use this skill when checking whether Artist Studio exports preserve photo
resolution, crop placement, color handling, or physical layout between PDFs.
Analyze the original PDFs locally and read-only; do not modify or upload user
photos or documents.

## Comparison procedure

1. Record each PDF's filename, byte size, creation metadata, page count, and
   MediaBox/CropBox. Keep PDF points, inches, and centimeters distinct.
2. Enumerate image XObjects and record each object's pixel width, height,
   color space, filters, and soft-mask reference. Do not count a grayscale
   `/SMask` as another photo. Distinguish the number of image resources from
   the number of page placements: one XObject may be placed multiple times.
3. Map each page image name (such as `/I0`) through the page resources to its
   XObject. Read the page content's `cm` matrix and clipping path for each
   placement; matching pixel dimensions do not prove that the same crop or
   source pixels are used.
4. Calculate effective placed PPI independently on both axes:
   `pixel dimension / (placed dimension in PDF points / 72)`. State the
   placed physical size and avoid calling source PPI printer-device DPI.
5. Measure the outer frame from the stroked path and the inner photo opening
   from the clipping path. Report both the path bounds and, when relevant, the
   stroke-expanded ink bounds. For a centered stroke, add one stroke width to
   the path width/height to get the ink extent. Record corner radius and
   nominal per-side gap only when the path supports those measurements.
6. Compare color-space/profile declarations and decoded pixel data separately
   from dimensions. Different RGB samples or ICC profiles can affect color
   without changing resolution. Do not attribute a visual difference to one
   cause unless the evidence isolates it.
7. Present a concise table of measurable differences, followed by a clear
   conclusion separating resolution, crop/layout, color, and byte-size
   findings. Note tool limitations and avoid conclusions based only on PDF
   file size or screen previews.

## Evidence and interpretation

- Prefer local PDF inspection tools such as `pdfinfo`, `pdfimages -list`,
  `qpdf`, or a parser that exposes XObject dictionaries and page operators.
  If a tool is unavailable, use an existing local parser or inspect the PDF
  structure without changing the original files.
- Include the PDF object's pixel dimensions and the page placement when
  reporting PPI. A large embedded image can still be cropped by a smaller
  clipping path.
- Compare page boxes, outer stroked paths, inner clipping bounds, and image
  transforms independently. A matching frame does not guarantee a matching
  image offset inside that frame.
- Treat pixel-dimension equality as resolution equality only. For pixel
  identity, compare decoded raster samples; also report ICC/color-space
  differences. A matching soft mask does not prove matching RGB content.
- Keep all measurements reproducible and label approximate conversions and
  rounding. Do not infer printer DPI from embedded-image PPI.

## Checking source-image filters and enhancements

Use this when deciding whether a PDF photo was visually enhanced relative to
its original Dropbox or project image.

1. Locate the exact original source file, preferably from the project JSON's
   photo paths or the corresponding Dropbox guest folder. Record its filename,
   byte size, decoded dimensions, and ICC profile. Do not use a tray thumbnail,
   screen preview, or screenshot as the source reference.
2. Match the source to the PDF image XObject, then compare decoded RGB pixels.
   Before calculating differences, convert the original through its embedded
   profile into the PDF image's declared ICC profile (for example, Display P3
   to sRGB). Report measured differences and means as evidence, not as proof of
   a particular named filter.
3. Account for EXIF orientation, crop, zoom, masking, and downscaling. Compare
   corresponding visible regions at a common scale. If the exact crop cannot
   be aligned, state that the filter comparison is inconclusive for that
   image rather than treating crop-content differences as color edits.
4. Inspect both the PDF and the application's per-photo project settings. PDF
   `/Filter` values such as `DCTDecode` and `FlateDecode` describe compression,
   not aesthetic effects. Clipping paths and soft masks define visible shape;
   they do not by themselves prove color enhancement. Check for explicit PDF
   graphics-state effects, then inspect relevant app settings such as `look`,
   `enh`, and `br` and the export code that applies them.
5. Distinguish an effect explicitly applied while the PDF is displayed from an
   edit baked into its embedded raster. A PDF cannot reveal an upstream filter
   unless the original is available for comparison. PNG encoding is lossless
   relative to its input pixels, but does not prove those pixels were unedited.
6. State conclusions separately for each image: no enhancement detected,
   enhancement supported by source/settings evidence, or inconclusive. Do not
   claim an image will print better based on a filter name or screen appearance
   alone.

## Example measurement

In one Artist Studio comparison, the outer square frame path measured
172.913 pt (6.10 cm) per side, while the rounded photo clipping bounds measured
153.071 pt (5.40 cm) per side, leaving a nominal 0.35 cm gap on each side.
The frame paths matched across exports, but one placed image shifted 4.902 pt
horizontally beneath the same clipping path. This illustrates why frame
dimensions and image crop placement must be reported separately.

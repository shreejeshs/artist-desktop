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

## Example measurement

In one Artist Studio comparison, the outer square frame path measured
172.913 pt (6.10 cm) per side, while the rounded photo clipping bounds measured
153.071 pt (5.40 cm) per side, leaving a nominal 0.35 cm gap on each side.
The frame paths matched across exports, but one placed image shifted 4.902 pt
horizontally beneath the same clipping path. This illustrates why frame
dimensions and image crop placement must be reported separately.

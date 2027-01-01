---
paths:
  - "backend/helpers/pdf.ts"
  - "backend/helpers/pdf.test.ts"
  - "backend/helpers/pdfThumbnailWorker.ts"
  - "backend/helpers/images.ts"
  - "backend/models/assets.ts"
  - "backend/controllers/thumb.ts"
  - "backend/controllers/files.ts"
  - "blocks/shared/files.js"
  - "blocks/block-gallery/component.js"
  - "backend/tasks/simple/regenerate-thumbnails.ts"
---

# Thumbnails

An image and a PDF get one (`makeThumbnail` in `models/assets.ts`) while the file's bytes are being
written, and `regenerateThumbnails` makes them all again. A new type goes in `makeThumbnail`, in the
query in `regenerateThumbnails` and in `isThumbnailAsset` in `FileManager.vue`. A file with none is an
ordinary outcome: `/_thumb` answers 404 and the file manager leaves the picture out.

**A PDF is drawn by PDFium** (`@hyzyla/pdfium`, WebAssembly, so nothing native to install), first page
only, and shrunk by Sharp, whose prebuilt binaries cannot read one. Sharp being optional, there is no
PDF thumbnail without it either.

**The file is hostile until proven otherwise**, and what keeps it from taking the server down is all in
`helpers/pdf.ts` and its worker:

- **A thread per file**, terminated at `RENDER_TIMEOUT_MS`. PDFium never yields, so nothing short of
  that stops it. Not the scheduler's pool, where a slow file would hold up every other job.
- **`MAX_MEMORY` is enforced by replacing `WebAssembly.Memory.prototype.grow`** in the worker. A
  worker's `resourceLimits` do not count WebAssembly memory, and without this a 5 MB file takes 2 GB.
  After upgrading the package, run `helpers/pdf.test.ts`, and check that PDFium still grows its memory
  from JavaScript: one that grew it from inside the module would get past this.
- **`MAX_PIXELS` bounds the drawing**, since a page may claim any size.
- **One at a time per instance** (`rendering`), so uploading many at once does not multiply the above.

A page that comes out all white is no thumbnail. That is what text in a font neither embedded nor built
into PDFium looks like, Chinese, Japanese and Korean above all.

## Renditions

**A page showing an image smaller than it is asks for `/_files/<path>?size=`, not for the thumbnail.**
The thumbnail is the File Manager's: 320×200, cropped, and addressed by ID. A rendition is the whole
image as a WebP, sized by its SHORTER side so that one copy does cropped, shown whole or at the width of
its column. `imageAddressFor` in `blocks/shared/files.js` picks the size from how large the image is
drawn; `block-gallery` is the worked example.

- **The sizes are a fixed list** (`RENDITION_SIZES` in `helpers/images.ts`), written again in
  `blocks/shared/files.js`: change both. Any other `size` is answered with the original.
- **`size` is a hint, never a promise.** An SVG, an animation (APNG included), an image already that small,
  one that would not get lighter, and a wiki without Sharp all answer with the original.
- **Made on the first request and kept in the disk cache only** (`readRendition` in `models/assets.ts`),
  so nothing is stored, migrated or regenerated. With the cache turned off there are none. An empty cache
  entry means "has none", so that it is not worked out on every view.
- **Two at a time per instance**, with a limit on pixels and on time, since any reader can ask for one.
- **A site that redirects readers to its store still serves renditions itself**, the store holding only
  originals.

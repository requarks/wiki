---
paths:
  - "backend/helpers/pdf.ts"
  - "backend/helpers/pdf.test.ts"
  - "backend/helpers/pdfThumbnailWorker.ts"
  - "backend/helpers/images.ts"
  - "backend/models/assets.ts"
  - "backend/controllers/thumb.ts"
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

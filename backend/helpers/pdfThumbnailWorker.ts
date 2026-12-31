import { parentPort, workerData } from 'node:worker_threads'
import { PDFiumLibrary } from '@hyzyla/pdfium'
import type { PdfPageRequest, PdfPageResult } from './pdf.ts'

/**
 * Draws the first page of a PDF, in the thread `renderPdfPage` starts for it.
 *
 * One file and then the thread is gone, so nothing here is closed or freed, and nothing of one file is
 * around for the next.
 */

// -> A global of Node's, which neither its types nor the compiler's `esnext` library declares
declare const WebAssembly: {
  Memory: { prototype: { readonly buffer: ArrayBuffer; grow(delta: number): number } }
}

const WASM_PAGE_SIZE = 65536

const { data, coverWidth, coverHeight, maxPixels, maxMemory } = workerData as PdfPageRequest

/*
  A few megabytes of PDF can unpack into gigabytes, and a worker's `resourceLimits` do not count
  WebAssembly memory. PDFium's module may grow to 2 GB on its own, so it is refused past `maxMemory`,
  which it takes as being out of memory.
*/
const grow = WebAssembly.Memory.prototype.grow
WebAssembly.Memory.prototype.grow = function (delta: number) {
  if (this.buffer.byteLength + delta * WASM_PAGE_SIZE > maxMemory) {
    throw new RangeError('The PDF needs more memory than it is allowed.')
  }
  return grow.call(this, delta)
}

function answer(result: PdfPageResult): void {
  parentPort!.postMessage(result)
}

try {
  const library = await PDFiumLibrary.init()
  const document = await library.loadDocument(data)
  const page = document.getPage(0)
  const { originalWidth, originalHeight } = page.getOriginalSize()

  // -> Large enough to cover the size asked for, whichever way round the page is, and scaled down as a
  //    whole when that would be too many pixels: a page may claim any size it likes
  const wanted = Math.max(coverWidth / originalWidth, coverHeight / originalHeight)
  const allowed = Math.sqrt(maxPixels / (originalWidth * originalHeight))
  const scale = Math.min(wanted, allowed)
  const rendered = await page.render({
    width: Math.max(1, Math.floor(originalWidth * scale)),
    height: Math.max(1, Math.floor(originalHeight * scale)),
    render: 'bitmap'
  })

  answer({
    // -> Nothing on it, or nothing PDFium could draw, such as text in a font that is neither in the
    //    file nor built into PDFium. A white rectangle says less than the file type icon.
    page: rendered.data.every((value) => value === 255)
      ? null
      : { data: rendered.data, width: rendered.width, height: rendered.height }
  })
} catch (err: any) {
  answer({ error: err.message })
}

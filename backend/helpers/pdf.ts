import { Worker } from 'node:worker_threads'
import { isImageEditingAvailable, makeImageThumbnail } from './images.ts'

/**
 * Thumbnails of PDFs: the first page drawn by PDFium, compiled to WebAssembly, and shrunk by Sharp like
 * any image. Sharp cannot read a PDF itself, as its prebuilt binaries leave that out.
 */

/** How long one file may take. Nearly all are done in well under a tenth of a second. */
const RENDER_TIMEOUT_MS = 5000

/** How many pixels a page is drawn at, at most: 64 MB of them, at four bytes each. */
const MAX_PIXELS = 16_000_000

/** How much memory PDFium may use for one file. */
const MAX_MEMORY = 512 * 1024 * 1024

/** The page is drawn at this many times the thumbnail's size, since shrinking keeps small text legible. */
const OVERSAMPLING = 2

/** What the worker is started with. */
export type PdfPageRequest = {
  data: Uint8Array
  /** The size the drawn page has to cover, in pixels. */
  coverWidth: number
  coverHeight: number
  maxPixels: number
  maxMemory: number
}

/** A drawn page, as RGBA pixels. */
type PdfPage = {
  data: Uint8Array
  width: number
  height: number
}

/** What the worker answers. `page` is null for one with nothing on it. */
export type PdfPageResult = { page: PdfPage | null } | { error: string }

/** The render in progress. The next one waits for it, so an instance only ever draws one at a time. */
let rendering: Promise<unknown> = Promise.resolve()

/**
 * Draw the first page of a PDF in a thread of its own.
 *
 * Its own rather than the scheduler's pool, because the file is whatever somebody uploaded: PDFium runs
 * without a pause until it is done, and a thread is the one thing that can be stopped partway.
 *
 * @throws If the file cannot be read, needs a password, or takes too long or too much memory
 */
async function renderPdfPage(request: PdfPageRequest): Promise<PdfPage | null> {
  const worker = new Worker(new URL('./pdfThumbnailWorker.ts', import.meta.url), {
    workerData: request,
    // -> Nothing of the server's is for a thread that reads an uploaded file
    env: {},
    // -> Captured and dropped: PDFium's build prints its own account of a failure, and the one worth
    //    logging is what the worker answers
    stdout: true,
    stderr: true
  })
  let timer: NodeJS.Timeout | undefined
  try {
    const result = await new Promise<PdfPageResult>((resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`It took longer than ${RENDER_TIMEOUT_MS / 1000}s to draw.`)),
        RENDER_TIMEOUT_MS
      )
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', () => reject(new Error('The renderer stopped without an answer.')))
    })
    if ('error' in result) {
      throw new Error(result.error)
    }
    return result.page
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}

/**
 * Make a WebP thumbnail of a PDF's first page, cropped from the top, where its title is.
 *
 * @returns The thumbnail, or null if Sharp is not usable on this system or there is nothing to show of
 *          this file, which leaves it with its file type icon
 */
export async function makePdfThumbnail(
  data: Buffer,
  width: number,
  height: number
): Promise<Buffer | null> {
  // -> Asked first, since there is no use in drawing a page that nothing can encode
  if (!(await isImageEditingAvailable())) {
    return null
  }
  const render = rendering.then(() =>
    renderPdfPage({
      data,
      coverWidth: width * OVERSAMPLING,
      coverHeight: height * OVERSAMPLING,
      maxPixels: MAX_PIXELS,
      maxMemory: MAX_MEMORY
    })
  )
  rendering = render.catch(() => {})
  try {
    const page = await render
    return page
      ? await makeImageThumbnail(Buffer.from(page.data), width, height, {
          raw: { width: page.width, height: page.height, channels: 4 }
        })
      : null
  } catch (err: any) {
    WIKI.logger.debug(`Could not generate a thumbnail for a PDF: ${err.message}`)
    return null
  }
}

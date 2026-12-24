import { sanitizeRender } from './sanitizeRender'

/**
 * Drawing a document of a data room.
 *
 * Rendered and sanitized as a live note is, and then held to the one rule of its own: nothing in it
 * loads from outside the room. A picture is a file of the room, named as it would be if the document sat
 * next to it in a folder; an address anywhere else is written out instead of loaded, since loading it
 * would tell its host who opened the document. The room's Content-Security-Policy would refuse it
 * anyway (`security.dataRoomPolicy` on the server) -- this is what says so, rather than leaving a broken
 * picture.
 *
 * Neither is trusted alone, so this has to hold by itself: every way a render that passed the sanitizer
 * can still fetch something is closed here, and not only `<img>`. A style can (`background: url(…)`),
 * and so can a drawing (`<image href>`, `<use href>`, `fill="url(…)"`). A new element or attribute let
 * through by `backend/helpers/sanitizeRender.ts` that names an address needs a line here.
 */

/** Which blocks load from outside as they are drawn, among those a room marks as disabled. */
const OUTSIDE_BLOCKS = new Set([
  'block-drawio',
  'block-kroki',
  'block-map',
  'block-plantuml',
  'block-youtube'
])

/** Which blocks show the wiki's own pages. */
const WIKI_BLOCKS = new Set(['block-include', 'block-index'])

/** What is said over a block that a document in a data room cannot use. */
export function dataRoomBlockNotice(tag, t) {
  if (OUTSIDE_BLOCKS.has(tag)) {
    return t('dataRoom.document.outsideBlock')
  }
  return WIKI_BLOCKS.has(tag) ? t('dataRoom.document.wikiBlock') : t('editor.blockNotEnabled')
}

/**
 * How a document names a file of its room: encoded as the server writes it when a file is renamed
 * (`referenceEdits` in `models/dataRooms.ts`), the parentheses included, which would end the address.
 */
export function fileReference(name) {
  return encodeURIComponent(name).replaceAll('(', '%28').replaceAll(')', '%29')
}

/** Whether an address says where it leads by itself, rather than naming something next to the document. */
function isAbsolute(url) {
  return /^(?:[a-z][a-z\d+.-]*:|\/)/i.test(url)
}

/** Where the renderer's own emoji are. */
const EMOJI_PATH = '/_assets/svg/twemoji/'

/**
 * Whether an image is one of the renderer's own emoji. By the address the browser would ask for and
 * not by how it is written: `/_assets/svg/twemoji/../../…` starts the same and leads anywhere.
 */
function isEmoji(src) {
  if (!src.startsWith(EMOJI_PATH)) {
    return false
  }
  try {
    const url = new URL(src, window.location.origin)
    return url.origin === window.location.origin && url.pathname.startsWith(EMOJI_PATH)
  } catch {
    return false
  }
}

/** A reference to something in the same drawing, `url(#gradient)`, which loads nothing. */
const CSS_LOCAL_REFERENCE = /url\(\s*(["']?)#[\w-]*\1\s*\)/gi

/** The ways a CSS value names something to fetch: `url()`, `src()`, `image()`, `image-set()`. */
const CSS_FETCH = /(?:url|src|image|image-set)\(/i

/**
 * Whether a style, or an SVG attribute that takes the same values, could fetch something.
 *
 * Any backslash counts as one: an escape is how a function's name is written so that it is not found
 * (`u\72l(…)`), and nothing a document has a use for needs one. Without escapes the name is there to
 * be read, regardless of what is put around it.
 */
function mayFetch(css) {
  return css.includes('\\') || CSS_FETCH.test(css.replaceAll(CSS_LOCAL_REFERENCE, ''))
}

/** Whether an element is part of a drawing, rather than one that happens to share a name with one. */
function isSvg(el) {
  return el.namespaceURI === 'http://www.w3.org/2000/svg'
}

/**
 * The file a relative address names, or undefined. As `referenceEdits` reads one: decoded, regardless of
 * case, and with `./` in front of it or not.
 */
function fileNamed(url, files) {
  let name = url.trim().replace(/[?#].*$/, '')
  try {
    name = decodeURIComponent(name)
  } catch {
    // -> A stray `%`, so the name is what is written
  }
  name = name.replace(/^\.\//, '').toLowerCase()
  return files.find((file) => file.name.toLowerCase() === name)
}

/**
 * @param {import('@/renderers/markdown').MarkdownRenderer} md
 * @param {string} content The markdown.
 * @param {object} opts
 * @param {Array<object>} opts.blocks The blocks of the room, as its API lists them.
 * @param {Array<{ id: string, name: string }>} opts.files The files of the room.
 * @param {(file: object) => string} opts.contentUrl Where a file's bytes are.
 * @param {(file: object) => string} opts.fileUrl Where a file is opened in the room.
 * @param {(key: string, named?: object) => string} opts.t
 * @returns {string} HTML, ready to put on screen.
 */
export function renderDataRoomDocument(md, content, { blocks, files, contentUrl, fileUrl, t }) {
  const template = document.createElement('template')
  template.innerHTML = sanitizeRender(md.render(content, { resolveFiles: false }), { blocks })
  const root = template.content

  for (const img of root.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? ''
    img.removeAttribute('srcset')
    // -> An emoji, which the renderer itself writes
    if (isEmoji(src)) {
      continue
    }
    const file = isAbsolute(src) ? undefined : fileNamed(src, files)
    if (file) {
      img.setAttribute('src', contentUrl(file))
    } else {
      img.replaceWith(
        placeholder(
          isAbsolute(src)
            ? t('dataRoom.document.outsideImage')
            : t('dataRoom.document.missingImage'),
          src
        )
      )
    }
  }

  // -> A block pointed at a file, a PDF to show in the text say
  for (const block of blocks) {
    for (const prop of (block.props ?? []).filter((entry) => entry.type === 'file')) {
      for (const el of root.querySelectorAll(`block-${block.block}[${prop.name.toLowerCase()}]`)) {
        const value = el.getAttribute(prop.name)
        const file = isAbsolute(value) ? undefined : fileNamed(value, files)
        if (file) {
          el.setAttribute(prop.name, contentUrl(file))
        } else {
          el.removeAttribute(prop.name)
        }
      }
    }
  }

  for (const el of root.querySelectorAll('audio, video, source, track')) {
    el.removeAttribute('srcset')
    for (const name of ['src', 'poster']) {
      const value = el.getAttribute(name)
      if (value === null) {
        continue
      }
      const file = isAbsolute(value) ? undefined : fileNamed(value, files)
      if (file) {
        el.setAttribute(name, contentUrl(file))
      } else {
        el.removeAttribute(name)
      }
    }
  }

  /*
    What the sanitizer leaves in that can fetch without being a picture, a player or a link. A style
    goes whole rather than one declaration of it: telling them apart is parsing CSS, and a document
    that styles an element with an address has no claim on the rest of that style.
  */
  for (const el of root.querySelectorAll('*')) {
    // -> Copied, since the list is the element's own and shrinks as attributes go
    for (const { name, value } of Array.from(el.attributes)) {
      if (name === 'href') {
        continue
      }
      if ((name === 'style' || isSvg(el)) && mayFetch(value)) {
        el.removeAttribute(name)
      }
    }
    if (!isSvg(el) || el.localName === 'a' || !el.hasAttribute('href')) {
      continue
    }
    // -> In a drawing, an address is either a part of the same drawing or a picture placed in it
    const href = el.getAttribute('href').trim()
    if (href.startsWith('#')) {
      continue
    }
    const file = el.localName === 'image' && !isAbsolute(href) ? fileNamed(href, files) : undefined
    if (file) {
      el.setAttribute('href', contentUrl(file))
    } else {
      el.removeAttribute('href')
    }
  }

  for (const link of root.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href')
    if (href.startsWith('#')) {
      continue
    }
    const file = isAbsolute(href) ? undefined : fileNamed(href, files)
    if (file) {
      link.setAttribute('href', fileUrl(file))
      link.removeAttribute('target')
      link.classList.remove('is-external-link')
    } else {
      // -> Out of the room, which is a page load and would close whatever is open here
      link.setAttribute('target', '_blank')
      link.setAttribute('rel', 'noopener noreferrer')
    }
  }

  return template.innerHTML
}

function placeholder(message, address) {
  const el = document.createElement('span')
  el.className = 'data-room-blocked'
  el.append(message)
  if (address) {
    const code = document.createElement('code')
    code.textContent = address
    el.append(' ', code)
  }
  return el
}

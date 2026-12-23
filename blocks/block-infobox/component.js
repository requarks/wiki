import { LitElement, html, css, nothing } from 'lit'
import { load as parseYaml } from 'js-yaml'
import MarkdownIt from 'markdown-it'
import mdSub from 'markdown-it-sub'
import mdSup from 'markdown-it-sup'
import { resolveFilePath } from '../shared/files.js'
import { DarkMode } from '../shared/theme.js'
import { webUrl } from '../shared/urls.js'

/**
 * Yes and no, drawn rather than spelled out.
 *
 * A column of "true"/"false" is read word by word; a tick and a cross are read at a glance, which is
 * what an infobox is for. Inline, because they are the same two pictures on every infobox there is,
 * and labelled, since the shape alone means nothing to a screen reader.
 */
const YES_SVG = html`
  <svg viewBox="0 0 24 24" width="18" height="18" role="img" aria-label="Yes" class="yes">
    <path fill="currentColor" d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
  </svg>
`

const NO_SVG = html`
  <svg viewBox="0 0 24 24" width="18" height="18" role="img" aria-label="No" class="no">
    <path
      fill="currentColor"
      d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
  </svg>
`

/**
 * The markdown a value may be written in: the inline marks, links, pictures and lists — what fits in
 * a row of facts. Nothing that would turn the row into an article (a heading, a quote, a table) is
 * switched on, so a line opening with `#` or `>` is shown as typed.
 *
 * Read the way the page reads it, with the site defaults this block cannot ask about: a newline is a
 * line break, `_this_` is underlined while `*this*` is italic (the `underline` option of the
 * markdown renderer), `~this~` and `^this^` are sub- and superscript. HTML is off — a value is text,
 * and the parse below only ever builds Lit templates from it, never a string of markup.
 */
const md = new MarkdownIt('zero', { breaks: true, linkify: true })
  .enable([
    'list',
    'linkify',
    'newline',
    'escape',
    'backticks',
    'strikethrough',
    'emphasis',
    'link',
    'autolink',
    'image'
  ])
  .use(mdSub)
  .use(mdSup)

/*
  A bare address becomes a link only when its scheme is spelled out. A value that merely looks like a
  hostname is left alone, since plenty of ordinary facts read that way — a file name, a version, a
  decimal — and there is no test that tells `notes.txt` from `montreal.ca` without guessing. `tel:`
  is added for a phone number, and the two schemes a link here could not open are taken away.
*/
md.linkify
  .set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false })
  .add('ftp:', null)
  .add('//', null)
  .add('tel:', {
    validate(text, pos) {
      return /^\+?\d[\d().-]*\d/.exec(text.slice(pos))?.[0].length ?? 0
    }
  })

/**
 * The schemes a bare address is written with, taken off its label.
 *
 * An infobox is a column of short facts read at a glance, and `https://` is the same four inches of
 * boilerplate on every row of it — the address is the part that says where the row goes. The label
 * keeps the text as typed rather than the parsed URL, which would put back a trailing slash the
 * author did not write.
 */
const SCHEME = /^(?:https?:\/\/|mailto:|tel:)/i

/**
 * Where a link may go: a page of this wiki or the web, an email address, a telephone number.
 *
 * Checked here and not left to markdown-it, whose own list only refuses the schemes it knows to be
 * dangerous: Lit writes an `href` exactly as it is given, so an address that is not one of these is
 * shown as its words with no link at all.
 *
 * @returns {{ href: string, isExternal: boolean } | null}
 */
function linkTarget(href) {
  let url
  try {
    url = new URL(href, globalThis.location?.href)
  } catch {
    return null
  }
  if (!['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) {
    return null
  }
  return {
    href: url.href,
    /*
      The mark means "this leaves the wiki", so it is for a web address on another host — the question
      the page's renderer asks of a link, and for the same reason it asks it of the host and not of
      the text. See `isExternalHref` in `renderers/markdown.js`, which also leaves an email address
      and a telephone number unmarked: neither goes to a page at all, and both say what they are.
    */
    isExternal:
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.origin !== globalThis.location?.origin
  }
}

/**
 * Where a picture in a value loads from, or null when it may not be loaded at all.
 *
 * A path is a file in the file manager, as it is in the block's own `image` prop and in a gallery:
 * `/photos/summer.jpg` is `/_files/photos/summer.jpg`. Only `http:` and `https:` come back — not the
 * `data:` URI markdown-it lets through for an image, which is a picture this block cannot check.
 */
function imageSrc(src) {
  return webUrl(resolveFilePath(src ?? ''))?.href ?? null
}

/** The words of an image's alt text, which markdown-it parses as inline tokens of its own. */
function plainTextOf(nodes) {
  return nodes.map(({ token, children }) => token.content || plainTextOf(children)).join('')
}

/**
 * markdown-it's flat token stream, as the tree it describes: each opening token holds what comes
 * before its closing one, and an inline token holds its own tokens the same way.
 */
function treeOf(tokens) {
  const root = { children: [] }
  const stack = [root]
  for (const token of tokens) {
    if (token.nesting === -1) {
      stack.pop()
      continue
    }
    const node = { token, children: token.children ? treeOf(token.children) : [] }
    stack.at(-1).children.push(node)
    if (token.nesting === 1) {
      stack.push(node)
    }
  }
  return root.children
}

/**
 * One node of the tree, as Lit templates.
 *
 * Every word reaches the page through `${…}`, which escapes it. A token this does not draw — there
 * should be none, with only the rules above switched on — still shows its words.
 */
function renderNode({ token, children }) {
  const inner = () => children.map(renderNode)
  switch (token.type) {
    case 'text':
      return token.content
    case 'code_inline':
      return html`<code>${token.content}</code>`
    case 'softbreak':
    case 'hardbreak':
      return html`<br />`
    case 'strong_open':
      return html`<strong>${inner()}</strong>`
    case 'em_open':
      return token.markup === '_' ? html`<u>${inner()}</u>` : html`<em>${inner()}</em>`
    case 's_open':
      return html`<s>${inner()}</s>`
    case 'sub_open':
      return html`<sub>${inner()}</sub>`
    case 'sup_open':
      return html`<sup>${inner()}</sup>`
    case 'paragraph_open':
      // -> A list item's paragraph is hidden in a tight list, and drawn as just its words
      return token.hidden ? inner() : html`<p>${inner()}</p>`
    case 'bullet_list_open':
      return html`<ul>
        ${inner()}
      </ul>`
    case 'ordered_list_open':
      return html`<ol start="${token.attrGet('start') ?? 1}">
        ${inner()}
      </ol>`
    case 'list_item_open':
      return html`<li>${inner()}</li>`
    case 'image': {
      const alt = plainTextOf(children)
      const src = imageSrc(token.attrGet('src'))
      // -> A picture that may not be loaded is shown as what it was meant to be a picture of
      if (!src) {
        return alt
      }
      return html`<img src="${src}" alt="${alt}" title="${token.attrGet('title') ?? nothing}" />`
    }
    case 'link_open': {
      const target = linkTarget(token.attrGet('href'))
      if (!target) {
        return inner()
      }
      // -> A bare address, found by linkify or written as `<…>`, is labelled without its scheme
      const isBare = token.markup === 'linkify' || token.markup === 'autolink'
      const label = isBare
        ? children.map(({ token: child }) => child.content.replace(SCHEME, ''))
        : inner()
      // -> No whitespace inside the anchor — hence the tags broken after their closing bracket, which
      //    is how the formatter keeps it out: a space beside the words is taken in by the underline on
      //    hover and pushes the external mark off the end of them
      return html`<a class="${target.isExternal ? 'is-external-link' : ''}" href="${target.href}"
        >${label}</a
      >`
    }
    default:
      return children.length > 0 ? inner() : token.content
  }
}

/**
 * A string value, read as markdown.
 *
 * A value that is one paragraph is shown as its words, so that a plain fact sits in its row exactly as
 * it did before there was any markdown to read; only a value with a list or a blank line in it is
 * drawn as blocks.
 */
function markdownOf(text) {
  const tree = treeOf(md.parse(text, {}))
  if (tree.length === 1 && tree[0].token.type === 'paragraph_open') {
    return tree[0].children.map(renderNode)
  }
  return tree.map(renderNode)
}

/**
 * One value, as it is shown.
 *
 * A YAML list reads as one line, since an infobox row is a line: "French, English" rather than a
 * bullet list squeezed into half a column. A bullet list written in markdown, in a `|` string, is
 * drawn as one: that is the author asking for it.
 */
function valueOf(value) {
  if (typeof value === 'boolean') {
    return value ? YES_SVG : NO_SVG
  }
  if (Array.isArray(value)) {
    // -> Joined by hand rather than with `join`, so that a boolean among them is still drawn
    return value.map((entry, index) => html`${index > 0 ? ', ' : ''}${valueOf(entry)}`)
  }
  // -> Only a string is markdown: a number or a date is shown as it is, never read as a list item
  return typeof value === 'string' ? markdownOf(value) : String(value)
}

/**
 * The rows a value turns into.
 *
 * A nested mapping becomes a group of its own with a heading, which is how an infobox shows a cluster
 * of related facts. Anything else is a single row.
 */
function rowsOf(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.entries(value).map(([label, nested]) => ({ label, value: nested }))
  }
  return [{ value }]
}

/**
 * Block Infobox
 */
export class BlockInfoboxElement extends LitElement {
  /**
   * Metadata for the admin area and the editor's block picker. Collected at build time into
   * `compiled/blocks.manifest.json`, which the server reads to register the block. Values must be
   * plain literals. See `props` in `block-index` for what the picker does with that list.
   */
  static definition = {
    block: 'infobox',
    version: '1.0.0',
    name: 'Infobox',
    description: 'A summary box beside the text, filled in from a list of facts.',
    icon: 'activity-feed',
    template: `\`\`\`yaml
City: Montreal
Country: Canada
Public Transport:
  Metro: true
  Bus: true
  Monorail: false
Website: https://montreal.ca
\`\`\``,
    /*
      The body is a source an author types, so it is edited as one: `BlockContentCode` puts the YAML
      on the left and this block, drawn from what is being typed, on the right. The key is resolved
      to a component by `BlockContentEditorOverlay`.

      It is also the ONLY way to edit this block in the Visual editor: a block whose body is a
      single fence is parsed as an atom there, so there is no caret to put inside it.
    */
    contentEditor: 'code',
    props: [
      {
        name: 'name',
        type: 'string',
        label: 'Name',
        hint: 'Heading at the top of the box.',
        required: true
      },
      {
        name: 'image',
        type: 'file',
        accept: 'image/*',
        label: 'Image URL',
        hint: 'Path or URL of a picture to show under the heading.'
      },
      {
        name: 'imageCaption',
        type: 'string',
        label: 'Image Caption',
        hint: 'Shown under the picture.'
      },
      {
        name: 'width',
        type: 'number',
        label: 'Width',
        hint: 'Width of the box in pixels. On a narrow screen it takes the full width regardless.',
        default: 320
      }
    ]
  }

  static get styles() {
    return css`
      /*
        Floated, so the article runs down its left and closes under it — the whole point of an
        infobox. The margin carries !important because the app resets the margin of everything in a
        page, and a rule in the page beats a :host rule however specific; a declaration marked
        important in a shadow tree is the one thing that outranks it. See block-index for the usual
        way round this, which does not work on a float: a float collapses no margins.
      */
      :host {
        display: block;
        float: right;
        clear: right;
        /* -> Set from the width prop, see willUpdate */
        width: var(--infobox-width, 320px);
        max-width: 100%;
        margin: 4px 0 16px 24px !important;
        /*
          A layer of its own, above the article's own decoration. A positioned element paints over a
          float whichever way round the two are written, and the article has several (a heading with
          its anchor button, an admonition with its icon). The blocks that paint a box are laid out
          beside the float rather than under it (see "Beside a float" in _page-contents.scss), but
          anything that still reaches across belongs under the card: the box is sitting on the page.
        */
        position: relative;
        z-index: 1;
      }

      /* -> Below a certain width the column cannot spare the box its width, and a full-width card reads better */
      @media (max-width: 800px) {
        :host {
          float: none;
          width: auto;
          margin: 0 0 16px !important;
        }
      }

      .infobox {
        border: 1px solid var(--infobox-border);
        border-radius: 6px;
        background-color: var(--infobox-bg);
        font-size: 0.85em;
        line-height: 1.45;
        overflow: hidden;
      }

      .name {
        padding: 10px 12px;
        border-bottom: 1px solid var(--infobox-border);
        background-color: var(--infobox-head);
        font-size: 1.1em;
        font-weight: 600;
        text-align: center;
      }

      /*
        Padded on every side, so the picture reads as something sitting in the box rather than as a
        lid on the rows below it. The bottom edge matters as much as the others: the first row of the
        list draws no line over it — the card's own border is what closes the header above — so
        without it the facts start immediately under the image.
      */
      figure {
        margin: 0;
        padding: 12px;
        text-align: center;
      }

      figure img {
        display: block;
        width: 100%;
        height: auto;
        border-radius: 4px;
      }

      figcaption {
        padding-top: 6px;
        font-size: 0.9em;
        opacity: 0.75;
      }

      dl {
        display: grid;
        grid-template-columns: minmax(6em, auto) 1fr;
        gap: 0;
        margin: 0;
        padding: 0;
      }

      dt,
      dd {
        margin: 0;
        padding: 7px 12px;
        border-top: 1px solid var(--infobox-rule);
      }
      dl > :is(dt, dd):is(:first-child, :nth-child(2)) {
        border-top: 0;
      }

      dt {
        font-weight: 600;
        overflow-wrap: anywhere;
      }

      dd {
        overflow-wrap: anywhere;
      }

      /*
        -> A value written as more than one line of markdown: paragraphs and lists, spaced as closely
           as the rows around them, so that a list reads as part of its row and not as a block of text
           dropped into it
      */
      dd :is(p, ul, ol) {
        margin: 0;
      }
      dd :is(p, ul, ol) + :is(p, ul, ol) {
        margin-top: 0.4em;
      }
      dd :is(ul, ol) {
        padding-left: 1.25em;
      }
      dd :is(ul, ol) :is(ul, ol) {
        margin-top: 0;
      }
      dd li + li {
        margin-top: 0.15em;
      }

      /*
        -> A picture in a value: in the line, so a flag or an icon sits beside the words it goes with,
           and never wider than its column, so a photo shrinks to fit rather than widening the box
      */
      dd img {
        max-width: 100%;
        height: auto;
        vertical-align: middle;
      }

      code {
        padding: 0.1em 0.35em;
        border-radius: 3px;
        background-color: var(--infobox-code);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.9em;
      }

      /* -> Kept from opening up the line they sit in, which in a row this tight shows at once */
      sub,
      sup {
        line-height: 0;
      }

      /*
        -> A nested mapping: its own heading across both columns, then its rows under it

        Shaded top-down rather than flat, so the heading reads as the lid of the group under it: the
        pale edge catches the eye where the group starts and the colour settles into the one the box's
        own name is drawn on. The two stops are declared per theme, since "lighter" in dark mode is a
        lighter dark grey and not a step towards white.
      */
      .group {
        grid-column: 1 / -1;
        padding: 7px 12px;
        border-top: 1px solid var(--infobox-rule);
        background-image: linear-gradient(to bottom, var(--infobox-head-top), var(--infobox-head));
        font-weight: 600;
        text-align: center;
      }

      /*
        The rule that closes a group.
        Thicker than the ones between rows, and in the border colour rather than the rule colour, so
        that a row belonging to the group and a row that follows it are told apart at a glance — the
        heading marks where the group starts, this marks where it stops.
      */
      dl > :is(dt, dd).is-group-end {
        border-bottom: 3px solid var(--infobox-border);
      }

      /* -> At the foot of the box there is nothing to separate from, and the card's own border is there */
      dl > :is(dt, dd):is(:last-child, :nth-last-child(2)) {
        border-bottom: 0;
      }

      /*
        Whatever comes next drops its own line: the thick one above it is the separation, and the two
        together would read as a single rule of an odd weight.

        Two selectors because a row is two children of the grid — the label and the value — so the
        line over it is drawn twice, once per column. Leaving the second one on broke the rule in
        half: nothing above the label, a hairline above the value. A group heading spans both columns
        and is only ever the one element, which is why the second selector asks for a dd.
      */
      dl > dd.is-group-end + *,
      dl > dd.is-group-end + * + dd {
        border-top: 0;
      }

      /*
        A link in a value, drawn the way the page draws its links: the same colour token,
        the same medium weight, the same underline on hover. The rules are repeated here because a
        stylesheet in the page cannot reach into a shadow root — the custom properties it declares do
        reach in, which is what keeps the box in step with a re-themed site.
      */
      a {
        color: var(--content-link, var(--q-primary, #1976d2));
        font-weight: 500;
        text-decoration: none;
      }
      a:hover,
      a:focus-visible {
        text-decoration: underline;
        text-decoration-thickness: 1px;
        text-underline-offset: 2px;
      }

      /*
        A link that leaves the wiki says so — the same mark, from the same masked SVG, as a link in the
        text beside it. Masked rather than drawn, so it takes the link's own colour in either theme,
        and sized in em so it keeps its proportion to the words. See the LINKS section of
        css/_page-contents.scss.
      */
      a.is-external-link::after {
        content: '';
        display: inline-block;
        width: 0.8em;
        height: 0.8em;
        margin-left: 0.25em;
        background-color: currentColor;
        /* -> Subordinate to the words: a marker, not a second link */
        opacity: 0.7;
        mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M14 3v2h3.59l-9.83 9.83l1.41 1.41L19 6.41V10h2V3m-2 16H5V5h7V3H5c-1.11 0-2 .9-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2z'/%3E%3C/svg%3E");
        mask-repeat: no-repeat;
        mask-size: contain;
        vertical-align: baseline;
      }

      .yes {
        color: var(--q-positive, #02c39a);
        vertical-align: -3px;
      }

      .no {
        color: var(--q-negative, #c10015);
        vertical-align: -3px;
      }

      .error {
        padding: 10px 12px;
        color: var(--q-negative, #c10015);
      }

      :host {
        --infobox-border: #d5d5d5;
        --infobox-bg: #f8f9fa;
        --infobox-head: #eaecf0;
        --infobox-head-top: #f7f8fa;
        --infobox-rule: #e3e5e8;
        --infobox-code: rgba(0, 0, 0, 0.06);
      }
      :host([dark]) {
        --infobox-border: rgba(255, 255, 255, 0.15);
        --infobox-bg: #161b22;
        --infobox-head: #1e232a;
        --infobox-head-top: #2b323c;
        --infobox-rule: rgba(255, 255, 255, 0.1);
        --infobox-code: rgba(255, 255, 255, 0.08);
      }
    `
  }

  static get properties() {
    return {
      /**
       * Heading at the top of the box
       * @type {string}
       */
      name: { type: String },

      /**
       * Path or URL of a picture
       * @type {string}
       */
      image: { type: String },

      /**
       * Caption under the picture
       * @type {string}
       */
      imageCaption: { type: String },

      /**
       * Width of the box, in pixels
       * @type {number}
       */
      width: { type: Number },

      // Internal Properties
      _entries: { state: true },
      _error: { state: true }
    }
  }

  constructor() {
    super()
    this.name = ''
    this.image = ''
    this.imageCaption = ''
    this.width = 320
    this._entries = []
    this._error = ''
    // -> Puts `dark` on this element for the styles above to key off
    this._darkMode = new DarkMode(this)
  }

  /**
   * Hand the first line of the column back its place at the top.
   *
   * The content stylesheet drops the top margin of the first element in a page, because the space
   * above it belongs to the container. A floated infobox at the very top takes that reset with it and
   * leaves the heading behind it holding a full margin — so the heading, which is what a reader sees
   * as the start of the page, sits an inch below the box beside it. Passed on to whatever follows,
   * since that is the element the rule was written for.
   *
   * Two pixels rather than none: the box's own top margin and border sit in that space, and the two
   * together put the rule under a page title on the rule under the box's name — the line the eye
   * follows across from one to the other.
   */
  _alignWithTop() {
    if (this.previousElementSibling) {
      return
    }
    this.nextElementSibling?.style.setProperty('margin-top', '2px')
  }

  /**
   * Read the facts out of the block's body.
   *
   * The body has been through the page's markdown by the time it gets here, so what is left of
   * `city: Montreal` is its text — which is all YAML needs. Markdown does leave its mark: a value
   * written with emphasis or a link keeps the words and loses the markup, and anything markdown reads
   * as structure of its own (a line opening with `-`, `#` or `>`) arrives rearranged. A fenced code
   * block is the way out of that, since its contents reach here exactly as they were typed — and it
   * is what lets a value's own markdown through to `markdownOf`.
   */
  connectedCallback() {
    super.connectedCallback()
    this._alignWithTop()
    const source = (this.querySelector('pre') ?? this).textContent ?? ''
    if (!source.trim()) {
      return
    }
    let parsed
    try {
      parsed = parseYaml(source)
    } catch (err) {
      // -> Naming the fence, because it is the answer nine times out of ten: markdown reads an
      //    indented line as structure of its own and hands this the text without the indentation
      this._error = `This infobox could not be read: ${err.reason ?? err.message}. Anything indented — a list, or a nested group — has to go inside a fenced code block.`
      return
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this._error = 'An infobox is a list of "key: value" lines.'
      return
    }
    this._entries = Object.entries(parsed)
  }

  /**
   * Hand the width to the stylesheet, which is where the float and the narrow-screen override that
   * puts it aside both live. Set on the host through the CSSOM rather than as a style attribute in the
   * template, since the box is the host itself — and a value that is not a positive number falls back
   * to the default instead of collapsing the box.
   */
  willUpdate(changed) {
    if (changed.has('width')) {
      const width = Number(this.width)
      if (width > 0) {
        this.style.setProperty('--infobox-width', `${width}px`)
      } else {
        this.style.removeProperty('--infobox-width')
      }
    }
  }

  render() {
    return html`
      <aside class="infobox">
        <div class="name">${this.name}</div>
        ${this.image
          ? html`
              <figure>
                <img src="${this.image}" alt="${this.imageCaption || this.name}" />
                ${this.imageCaption ? html`<figcaption>${this.imageCaption}</figcaption>` : null}
              </figure>
            `
          : null}
        ${this._error ? html`<div class="error">${this._error}</div>` : null}
        ${this._entries.length > 0
          ? html`
              <dl>
                ${this._entries.map(([label, value]) => {
                  const rows = rowsOf(value)
                  const isGroup = rows.length > 1 || rows[0].label !== undefined
                  return html`
                    ${isGroup ? html`<div class="group">${label}</div>` : null}
                    ${rows.map((row, index) => {
                      // -> The pair that closes a group carries the rule that separates it from
                      //    whatever is listed after it
                      const groupEnd = isGroup && index === rows.length - 1 ? 'is-group-end' : ''
                      return html`
                        <dt class="${groupEnd}">${isGroup ? row.label : label}</dt>
                        <dd class="${groupEnd}">${valueOf(row.value)}</dd>
                      `
                    })}
                  `
                })}
              </dl>
            `
          : null}
      </aside>
    `
  }
}

window.customElements.define('block-infobox', BlockInfoboxElement)

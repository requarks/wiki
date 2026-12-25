import { LitElement, html, css } from 'lit'
import { unsafeSVG } from 'lit/directives/unsafe-svg.js'
import JSON5 from 'json5'
import WaveDrom from 'wavedrom'
import defaultSkin from 'wavedrom/skins/default.js'
import narrowSkin from 'wavedrom/skins/narrow.js'
import narrowerSkin from 'wavedrom/skins/narrower.js'
import lowkeySkin from 'wavedrom/skins/lowkey.js'
import darkSkin from 'wavedrom/skins/dark.js'
import { DarkMode } from '../shared/theme.js'

/**
 * Every skin a timing diagram may ask for in its `config.skin`, by name.
 *
 * Each skin module exports an object holding just itself (`{ dark: [...] }`) -- they were written to
 * add themselves to one global `WaveSkin` in a `<script>` tag -- so the map is put together here.
 */
const SKINS = { ...defaultSkin, ...narrowSkin, ...narrowerSkin, ...lowkeySkin, ...darkSkin }

/**
 * A number for the next drawing. WaveDrom starts the ids inside a drawing with it; each block has a
 * shadow root of its own, so they could not collide anyway, but a run of them is easier to follow in
 * the inspector.
 */
let drawingCount = 0

/** The elements a drawing is made of: what WaveDrom and its skins draw with, and plain shapes. */
const DRAWN_ELEMENTS = new Set([
  'circle',
  'defs',
  'desc',
  'ellipse',
  'g',
  'line',
  'marker',
  'path',
  'polygon',
  'polyline',
  'rect',
  'style',
  'svg',
  'text',
  'title',
  'tspan',
  'use'
])

/**
 * A drawing with only what a drawing is made of left in it.
 *
 * WaveDrom lets a label be a tree of elements, so whatever the author wrote is in here. The library
 * filters it by naming what may NOT stay, which leaves two ways through: `stringify` writes the text
 * of a `style` element as it is, and inside an `svg` a browser reads that text as markup; and an
 * address is checked as written, so one spelled with an entity is not seen for the script it is.
 *
 * So this names what may stay. A `style` is kept only as a child of the drawing itself, where the
 * skin puts its own and no label reaches, and an address only when it points into the drawing. A
 * link is kept as the text it was around, since a diagram has no business linking anywhere.
 *
 * @param {any} node An element as `[name, attributes?, ...children]`, or a text
 * @param {number} depth How far under the drawing's own `svg` it sits
 * @returns {any} The same, cleaned, or null for an element that may not stay
 */
function cleanDrawing(node, depth = 0) {
  if (!Array.isArray(node)) {
    return node
  }
  const name = node[0] === 'a' ? 'tspan' : node[0]
  if (!DRAWN_ELEMENTS.has(name) || (name === 'style' && depth !== 1)) {
    return null
  }
  const parts = node.slice(1).map((part) => {
    if (Array.isArray(part)) {
      return cleanDrawing(part, depth + 1)
    }
    return part && typeof part === 'object' ? cleanAttributes(part) : part
  })
  return [name, ...parts.filter((part) => part !== null)]
}

/**
 * An element's attributes without its event handlers, or any address leading out of the drawing.
 */
function cleanAttributes(attributes) {
  return Object.fromEntries(
    Object.entries(attributes).filter(([name, value]) => {
      if (/^on/i.test(name)) {
        return false
      }
      return !/href$/i.test(name) || String(value).startsWith('#')
    })
  )
}

/**
 * The source read as WaveJSON, or a message saying why it is not.
 *
 * WaveDrom's own loaders (`eva`, `evaSource`) EVALUATE the source as JavaScript, which is how its
 * editor lets a diagram be computed by a function. That is never done here: a page is written by
 * whoever may edit it, and running what they typed in every reader's browser is a script tag by
 * another name -- the page's Content-Security-Policy forbids it besides. JSON5 reads every diagram
 * written as data, which is all of WaveDrom's documentation and nearly everything anybody writes:
 * unquoted keys, single quotes and trailing commas included.
 *
 * @returns {{ source?: object, error?: string }}
 */
function parseSource(text) {
  let source
  try {
    source = JSON5.parse(text)
  } catch (err) {
    return {
      error: `This diagram could not be read: ${err.message ?? err}\n\nThe source is read as data (JSON5) and never run, so a diagram built by a function has to be written out.`
    }
  }
  if (Object.prototype.toString.call(source) !== '[object Object]') {
    return {
      error:
        'This diagram could not be read: its source has to be one object, such as { signal: [ … ] }.'
    }
  }
  for (const key of ['signal', 'assign', 'reg']) {
    if (key in source) {
      return Array.isArray(source[key])
        ? { source }
        : { error: `This diagram could not be read: "${key}" has to be a list, written [ … ].` }
    }
  }
  return {
    error:
      'This diagram could not be read: it needs a "signal" list (a timing diagram), a "reg" list (a register map) or an "assign" list (a logic schematic).'
  }
}

/**
 * Block WaveDrom
 */
export class BlockWavedromElement extends LitElement {
  /**
   * Metadata for the admin area and the editor's block picker. Collected at build time into
   * `compiled/blocks.manifest.json`, which the server reads to register the block. Values must be
   * plain literals. See `props` in `block-index` for what the picker does with that list.
   */
  static definition = {
    block: 'wavedrom',
    version: '1.0.0',
    name: 'WaveDrom',
    description:
      'Draws digital timing diagrams, register and bitfield maps, and logic schematics from WaveJSON.',
    icon: 'circuit',
    /*
      A fenced block, for the same reason as `block-diagram`: markdown would otherwise have its way
      with the source first. A wave of `x.=.` and a `|` gap survive, but `'` quotes are curled by the
      typographer, `[` `]` read as link text, and an indented line becomes a code block of its own.
      Inside a fence the text arrives exactly as it was typed.
    */
    template: `\`\`\`wavedrom
{ signal: [
  { name: 'clk',  wave: 'p.....|...' },
  { name: 'data', wave: 'x.345x|=.x', data: ['head', 'body', 'tail', 'data'] },
  { name: 'req',  wave: '0.1..0|1.0' },
  {},
  { name: 'ack',  wave: '1.....|01.' }
]}
\`\`\``,
    // -> See `block-diagram`: a typed source, edited beside the block drawn from it
    contentEditor: 'code',
    props: [
      {
        name: 'caption',
        type: 'string',
        label: 'Caption',
        hint: 'Shown under the diagram.'
      },
      {
        name: 'align',
        type: 'select',
        label: 'Alignment',
        options: ['left', 'center'],
        default: 'left'
      }
    ]
  }

  static get styles() {
    return css`
      :host {
        display: block;
      }

      /* -> The gap below the block. On this element rather than :host: see block-index. */
      .diagram,
      .error {
        margin-bottom: 16px;
      }

      .diagram {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 8px;
      }
      .diagram.is-center {
        align-items: center;
      }

      /*
        WaveDrom writes the size it drew at, and a viewBox, on the SVG: a small diagram keeps its own
        size and a wide one -- a 32-bit register is 800px -- shrinks to the column in proportion.
      */
      svg {
        display: block;
        max-width: 100%;
        height: auto;
      }

      /*
        Only a timing diagram has a dark skin. A register map and a schematic are drawn in black on
        nothing, which would vanish on a dark page, so they are turned over instead: inverted, then
        turned half way round the colour wheel so that a coloured field comes back the hue it was.
        The same for a timing diagram whose source pinned a light skin.
      */
      .is-inverted svg {
        filter: invert(1) hue-rotate(180deg);
      }

      .caption {
        color: #424242;
        font-size: 0.8em;
      }
      :host([dark]) .caption {
        color: rgba(255, 255, 255, 0.7);
      }

      /* -> Named apart from the skins' own .error, which colours SVG text and is in this shadow root too */
      .problem {
        color: var(--q-negative, #c10015);
        border: 1px dashed color-mix(in srgb, currentColor 50%, transparent);
        border-radius: 5px;
        padding: 1rem;
        margin-bottom: 16px;
        white-space: pre-wrap;
      }
    `
  }

  static get properties() {
    return {
      /**
       * Text shown under the diagram
       * @type {string}
       */
      caption: { type: String },

      /**
       * Where the drawing sits in the column, `left` or `center`
       * @type {string}
       */
      align: { type: String },

      // Internal Properties
      _svg: { state: true },
      _inverted: { state: true },
      _error: { state: true }
    }
  }

  constructor() {
    super()
    this.caption = ''
    this.align = 'left'
    this._svg = ''
    this._inverted = false
    this._error = ''
    /*
      The callback redraws, because a timing diagram's colours are its skin's and are written into the
      SVG as it is drawn. Only once there is a source, which `firstUpdated` reads.
    */
    this._darkMode = new DarkMode(this, {
      onChange: () => {
        if (this._source) {
          this._draw()
        }
      }
    })
    /** The source, and whether it came out of a fence. Both read from the body once, on first render. */
    this._source = ''
    this._fenced = false
  }

  /**
   * Draw the source, or say why it could not be drawn.
   */
  _draw() {
    const { source, error } = parseSource(this._source)
    if (error) {
      this._svg = ''
      this._error = error
      if (!this._fenced) {
        this._error +=
          '\n\nThe source has to go inside a fenced code block, or markdown rewrites it before this block sees it.'
      }
      return
    }

    const dark = this._darkMode.isDark
    let drawn = source
    let inverted = dark
    if (source.signal) {
      /*
        A skin the source names is the author's choice and is kept; otherwise the reader's theme
        picks between WaveDrom's own light and dark ones. A light skin on a dark page is turned
        over like a register map is.
      */
      const asked = source.config?.skin
      const skin = asked && Object.hasOwn(SKINS, asked) ? asked : dark ? 'dark' : 'default'
      drawn = { ...source, config: { ...source.config, skin } }
      inverted = dark && skin !== 'dark'
    }

    try {
      /*
        `cleanDrawing` leaves nothing in the tree that could run, which `renderAny`'s own filter does
        not manage, and `stringify` escapes the attribute values and every text but a style's. Nothing
        from the props goes in.
        Every block is drawn as the first on the page (no `notFirst…` flags), as its skin's styles
        and markers have to be inside its own shadow root to reach it.
      */
      const tree = cleanDrawing(WaveDrom.renderAny(++drawingCount, drawn, SKINS))
      this._svg = WaveDrom.onml.stringify(tree)
      this._inverted = inverted
      this._error = ''
    } catch (err) {
      this._svg = ''
      this._error = `This diagram could not be drawn: ${err.message ?? err}`
    }
  }

  firstUpdated() {
    /*
      The source is the block's body, taken from the fence markdown left behind. `textContent` is what
      undoes the escaping that put `&lt;` in the markup, and gives back what the author typed.
    */
    const fence = this.querySelector('pre')
    this._fenced = Boolean(fence)
    this._source = ((fence ?? this).textContent ?? '').trim()
    if (!this._source) {
      this._error =
        'This diagram is empty. Its WaveJSON source goes in the body of the block, inside a fenced code block.'
      return
    }
    this._draw()
  }

  render() {
    if (this._error) {
      return html`<div class="problem">${this._error}</div>`
    }
    const classes = [
      'diagram',
      this.align === 'center' ? 'is-center' : '',
      this._inverted ? 'is-inverted' : ''
    ]
    return html`
      <div class=${classes.join(' ')}>
        ${unsafeSVG(this._svg)}
        ${this.caption ? html`<div class="caption">${this.caption}</div>` : null}
      </div>
    `
  }
}

window.customElements.define('block-wavedrom', BlockWavedromElement)

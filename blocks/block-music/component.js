import { LitElement, html, css } from 'lit'
import abcjs from 'abcjs'
import { DarkMode } from '../shared/theme.js'

/**
 * The instruments a tablature can be drawn for, by the name the `tablature` prop offers, as abcjs
 * names them. `banjo` is abcjs's `fiveString`, which is not a word anybody looks for in a list.
 */
const TABLATURES = {
  guitar: 'guitar',
  mandolin: 'mandolin',
  violin: 'violin',
  banjo: 'fiveString'
}

/**
 * What abcjs said it could not read, as plain text.
 *
 * abcjs hands its warnings over as HTML: the message, then the offending line of the source with the
 * character it stopped at wrapped in a `<span>`. The source is the author's, and abcjs escapes it, but
 * nothing here hands markup to the page on the strength of somebody else's escaping. An inert document
 * from `DOMParser` runs no script and fetches nothing, and its `textContent` is the warning as words.
 */
function warningText(warning) {
  return new DOMParser().parseFromString(String(warning), 'text/html').body.textContent ?? ''
}

/**
 * Block Music
 */
export class BlockMusicElement extends LitElement {
  /**
   * Metadata for the admin area and the editor's block picker. Collected at build time into
   * `compiled/blocks.manifest.json`, which the server reads to register the block. Values must be
   * plain literals. See `props` in `block-index` for what the picker does with that list.
   */
  static definition = {
    block: 'music',
    version: '1.0.0',
    name: 'Music Notation',
    description:
      'Engraves sheet music written in ABC notation — melodies, chords, lyrics and tablature.',
    icon: 'musical-note',
    /*
      A fenced block, for the same reason as `block-diagram`: ABC is full of what markdown claims as
      its own. `|:` and `:|` are fine, but `_` and `^` (flat and sharp), `"Am"` chord names, `[` `]`
      chords and a `%` comment are each something markdown or the typographer would get to first.
      Inside a fence the text arrives exactly as it was typed. `abc` is the language HedgeDoc and
      most other tools fence it in.
    */
    template: `\`\`\`abc
X:1
T:Twinkle, Twinkle
M:4/4
L:1/4
K:C
C C G G | A A G2 | F F E E | D D C2 |]
w:Twin-kle twin-kle lit-tle star, how I won-der what you are
\`\`\``,
    // -> See `block-diagram`: a typed source, edited beside the block drawn from it
    contentEditor: 'code',
    props: [
      {
        name: 'caption',
        type: 'string',
        label: 'Caption',
        hint: 'Shown under the music.'
      },
      {
        name: 'transpose',
        type: 'number',
        label: 'Transpose',
        hint: 'Semitones up, or down when negative. The source is left in its own key.',
        default: 0
      },
      {
        name: 'tablature',
        type: 'select',
        label: 'Tablature',
        options: ['none', 'guitar', 'mandolin', 'violin', 'banjo'],
        hint: 'Draws a tablature for this instrument under the first staff.',
        default: 'none'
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
      .music,
      .error {
        margin-bottom: 16px;
      }

      .music {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 8px;
      }
      .music.is-center {
        align-items: center;
      }
      .music[hidden] {
        display: none;
      }

      .tunes {
        display: flex;
        flex-direction: column;
        align-items: inherit;
        gap: 16px;
        width: 100%;
      }

      /*
        abcjs draws each tune to fill the element it is given (\`responsive: 'resize'\`), keeping its
        proportions with a padding-bottom worked out as a share of that element's width. This box is
        what stops it filling more: \`_draw\` caps it at the width the tune was engraved at, so a short
        one is left at its own size and a long one shrinks to the column, as a diagram does. The cap is
        on a wrapper rather than on abcjs's own element because a percentage padding is a share of the
        PARENT's width, which would otherwise be the whole column.
      */
      .tune {
        width: 100%;
      }

      /*
        abcjs draws in \`currentColor\`, so the music takes the colour of the text around it and needs
        nothing to follow the reader into dark mode.
      */

      .caption {
        color: #424242;
        font-size: 0.8em;
      }
      :host([dark]) .caption {
        color: rgba(255, 255, 255, 0.7);
      }

      .error,
      .warnings {
        color: var(--q-negative, #c10015);
        border: 1px dashed color-mix(in srgb, currentColor 50%, transparent);
        border-radius: 5px;
        padding: 1rem;
      }
      /* -> On the message, not the list, which would keep the whitespace between its items too */
      .error,
      .warnings li {
        white-space: pre-wrap;
      }
      .warnings {
        margin: 0;
        padding-left: 2rem;
        font-size: 0.8em;
        align-self: stretch;
      }
    `
  }

  static get properties() {
    return {
      /**
       * Text shown under the music
       * @type {string}
       */
      caption: { type: String },

      /**
       * Semitones to transpose the music by when drawing it
       * @type {number}
       */
      transpose: { type: Number },

      /**
       * Instrument to draw a tablature for, or `none`
       * @type {string}
       */
      tablature: { type: String },

      /**
       * Where the music sits in the column, `left` or `center`
       * @type {string}
       */
      align: { type: String },

      // Internal Properties
      _error: { state: true },
      _warnings: { state: true }
    }
  }

  constructor() {
    super()
    this.caption = ''
    this.transpose = 0
    this.tablature = 'none'
    this.align = 'left'
    this._error = ''
    this._warnings = []
    // -> Only the caption needs it: the music itself is drawn in currentColor
    this._darkMode = new DarkMode(this)
    /** The source, and whether it came out of a fence. Both read from the body once, on first render. */
    this._source = ''
    this._fenced = false
  }

  /**
   * Engrave the source, one tune at a time, or say why it could not be.
   *
   * A source may hold several tunes, each opened by its own `X:` line. abcjs draws one tune per element
   * it is handed, and leaves any tune beyond the elements it got undrawn — so there is one for each.
   */
  _draw() {
    const container = this.renderRoot.querySelector('.tunes')
    const count = Math.max(1, new abcjs.TuneBook(this._source).tunes.length)
    const wrappers = []
    const targets = []
    for (let i = 0; i < count; i++) {
      const wrapper = document.createElement('div')
      wrapper.className = 'tune'
      const target = document.createElement('div')
      wrapper.append(target)
      wrappers.push(wrapper)
      targets.push(target)
    }
    container.replaceChildren(...wrappers)

    const instrument = TABLATURES[this.tablature]
    let tunes
    try {
      tunes = abcjs.renderAbc(targets, this._source, {
        // -> Scaled to the element, which `.tune` caps at the engraved width below
        responsive: 'resize',
        // -> A score to read, not to edit: no note takes the focus or turns red when clicked
        selectTypes: false,
        visualTranspose: Number.isFinite(this.transpose) ? Math.trunc(this.transpose) : 0,
        tablature: instrument ? [{ instrument }] : undefined
      })
    } catch (err) {
      container.replaceChildren()
      this._error = `This music could not be drawn: ${err.message ?? err}`
      return
    }

    for (const wrapper of wrappers) {
      const width = wrapper.querySelector('svg')?.viewBox?.baseVal?.width
      if (width > 0) {
        wrapper.style.maxWidth = `${Math.ceil(width)}px`
      }
    }

    /*
      abcjs draws what it can read and skips what it cannot, so a tune with a typo still comes out --
      with a bar missing. Listing what it skipped is the only way to know the picture is incomplete.
    */
    const warnings = (tunes ?? []).flatMap((tune) => tune.warnings ?? []).map(warningText)
    // -> The usual reason a tune that reads fine everywhere else does not here -- see `template`
    if (warnings.length > 0 && !this._fenced) {
      warnings.push(
        'The source has to go inside a fenced code block, or markdown rewrites it before this block sees it.'
      )
    }
    this._warnings = warnings
    this._error = ''
  }

  firstUpdated() {
    /*
      The source is the block's body, taken from the fence markdown left behind. \`textContent\` is what
      undoes the escaping that put \`&lt;\` in the markup, and gives back what the author typed.
    */
    const fence = this.querySelector('pre')
    this._fenced = Boolean(fence)
    this._source = ((fence ?? this).textContent ?? '').trim()
    if (!this._source) {
      this._error =
        'This music is empty. Its ABC source goes in the body of the block, inside a fenced code block.'
      return
    }
    this._draw()
  }

  updated(changed) {
    // -> Redrawn when a prop that shapes the engraving changes after the first draw -- the editor's
    //    preview sets them on a live element
    if (
      this._source &&
      ['transpose', 'tablature'].some((key) => changed.has(key) && changed.get(key) !== undefined)
    ) {
      this._draw()
    }
  }

  render() {
    return html`
      ${this._error ? html`<div class="error">${this._error}</div>` : null}
      <div
        class="music ${this.align === 'center' ? 'is-center' : ''}"
        ?hidden=${Boolean(this._error)}>
        <div class="tunes"></div>
        ${
          this._warnings.length > 0
            ? html`<ul class="warnings">
                ${this._warnings.map((warning) => html`<li>${warning}</li>`)}
              </ul>`
            : null
        }
        ${this.caption ? html`<div class="caption">${this.caption}</div>` : null}
      </div>
    `
  }
}

window.customElements.define('block-music', BlockMusicElement)

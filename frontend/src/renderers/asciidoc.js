/**
 * The AsciiDoc pipeline, beside the markdown one in `markdown.js`.
 *
 * Asciidoctor.js does the parsing; what is here is what makes its output a page of THIS wiki rather
 * than a standalone AsciiDoc document:
 *
 * - **A converter** (`WikiConverter`), which overrides the handful of `convert_*` methods whose
 *   default output something else in the app has to read -- a stylesheet, a helper that hangs a
 *   button on it, the server's sanitizer, the editor's scroll sync. Each one says why it is there.
 * - **An include processor**, which takes `include::` away completely. See `buildRegistry`.
 * - **One substitution over the source**, which neuters `ifeval::`. See `disableIfeval`.
 *
 * Everything NOT in that list is left exactly as Asciidoctor draws it -- the wrappers (`.paragraph`,
 * `.ulist`, `.listingblock`), the tables, the callouts, the block titles -- and is styled by
 * `css/_page-contents-asciidoc.scss` under `.page-contents.is-asciidoc`. Reshaping it into what
 * markdown-it happens to emit would mean overriding nearly every method to gain nothing, and would
 * throw away the constructs AsciiDoc has and markdown has not.
 *
 * Asciidoctor 4 is a native ESM package with no default export, and its `convert` is ASYNC -- so
 * `render` here is too, unlike `MarkdownRenderer`'s. Every caller awaits it.
 */
import { Extensions, Html5Converter, convert as asciidoctorConvert } from '@asciidoctor/core'

import { COLUMN_ALIGNMENTS, columnAlignClass } from './modules/markdown-it-columns'
import { MATH_ENGINES, codeBlock, fileHref, fileSrc, isExternalHref } from './shared'

import { escape } from 'es-toolkit/string'

/**
 * The five admonition kinds, onto the classes the content stylesheet already draws.
 *
 * AsciiDoc's five and GitHub's five are the same five, so an admonition is the same object on the
 * page whichever syntax it was written in -- one set of hues, one icon set, one set of print and
 * dark-mode rules. The mapping is a copy of the one in `renderers/modules/github-alerts.js` and has
 * to stay one; see `convert_admonition`.
 */
const ADMONITION_CLASSES = {
  note: 'is-info',
  tip: 'is-success',
  important: 'is-important',
  warning: 'is-warning',
  caution: 'is-danger'
}

/**
 * The style that names one of the wiki's blocks: `[block-tabs]` over a delimited block.
 *
 * Matched on shape rather than against a list, because this renderer has no list to check against --
 * the server strips an element that is not an enabled block (`models/rendering.ts`) and the editor's
 * preview marks one the site has switched off. A block added later needs nothing here.
 */
const WIKI_BLOCK_STYLE = /^block-[a-z\d-]+$/

/**
 * Attributes Asciidoctor puts on a block whether or not the author wrote them, and which are
 * therefore not among the block's own props.
 *
 * `style` is where the `[block-tabs]` went; `title`, `id`, `role` and `reftext` are AsciiDoc's own.
 * The numbered keys are the positional attribute list the style was read out of, and are dropped in
 * `blockProps` rather than named here.
 */
const RESERVED_BLOCK_ATTRIBUTES = new Set(['style', 'title', 'id', 'role', 'reftext'])

/**
 * Document attributes this renderer sets and a page may not change.
 *
 * The `@` suffix is Asciidoctor's own notation for "a default the document may override"; its
 * ABSENCE is what locks a value, which is the point of every entry here. An attribute entry is one
 * line of ordinary-looking source (`:source-highlighter: pygments`), so without this a page could
 * quietly re-point the whole conversion -- at another backend, at a highlighter that is not
 * installed, at a stylesheet of its own -- and the result would look like a broken renderer rather
 * than like something the page did.
 *
 * `showtitle` is deliberately absent, which is what SWALLOWS a document title. A page's title is held
 * in a column of its own and drawn by the app as the page's `<h1>`, so content begins at `==` and
 * comes out as `<h2>` -- the same level `##` produces in markdown.
 */
const LOCKED_ATTRIBUTES = {
  backend: 'html5',
  /*
    Highlighting is `codeBlock`'s, which runs hljs against the theme an administrator picked in the
    admin area. Asciidoctor's own highlighters emit a different set of classes, so a block drawn by
    one of them would come out unstyled on every page of this wiki.
  */
  'source-highlighter': null,
  // -> The wiki builds its own contents from the stored HTML (`anchorHeadings`) and draws it in the
  //    sidebar, not in the article
  toc: null,
  /*
    Unset, and it has to be unset rather than empty. `icon:mdi:home[]` parses into an inline image of
    type `icon` whatever this says -- `convert_inline_image` is what draws it, and none of
    Asciidoctor's three icon modes is wanted, since each reaches for something this wiki does not have
    (a Font Awesome stylesheet, or an image file under an `iconsdir`).

    What the attribute still decides is the CALLOUT LIST, which `convert_colist` draws as a table of
    `<img>` elements whenever `icons` is merely DEFINED -- empty counts. Every callout on every page
    came out as a pair of broken images pointing at `./images/icons/callouts/1.png`.
  */
  icons: null,
  // -> `kbd:[]`, `btn:[]` and `menu:[]`, which markdown can only spell as raw HTML
  experimental: '',
  // -> An unresolved attribute reference is left as the author wrote it rather than taking the line
  //    it sits on with it: a vanished line is a page that silently lost a sentence
  'attribute-missing': 'skip',
  // -> It would otherwise be joined onto the front of every image target, and where a picture loads
  //    from is `fileSrc`'s answer
  imagesdir: '',
  /*
    What `stem:[…]` and a `[stem]` block are written in: LaTeX, the same as `latexmath`. Left to
    Asciidoctor, an unset `stem` means AsciiMath, a different notation that neither math block reads,
    so `stem:[x^2]` would come out as source on every page that did not think to set it. Locked
    rather than defaulted for the same reason: a page switching it to AsciiMath gets nothing drawn.
  */
  stem: 'latexmath'
}

/**
 * Attributes a page MAY set, with what it gets when it does not.
 *
 * Trailing `@`, so a document that sets one wins. These only change how a page reads.
 *
 * To default one to UNSET without locking it, the value is `false` and never `null`: Asciidoctor
 * reads `null` as a hard unset that no attribute entry in the document can undo, which is
 * `LOCKED_ATTRIBUTES`' notation and not this table's.
 */
const DEFAULT_ATTRIBUTES = {
  /*
    Off, as markdown has no section numbering either -- but a page that writes `:sectnums:` gets it.
    The number is part of the heading's text, so the sidebar's contents (`anchorHeadings`) carries it
    too, while the heading's id is derived from the title alone and stays the same either way.
  */
  sectnums: false,
  idprefix: '@',
  idseparator: '-@',
  tabsize: '2@'
}

/** The whole of an `ifeval::[…]` line, which is a directive only at the very start of one. */
const IFEVAL_DIRECTIVE = /^ifeval::\[.*\][ \t]*$/gm

/**
 * A conditional that is never taken, standing in for one this wiki does not run.
 *
 * `ifndef` on an attribute nothing defines is always TRUE, so what the author wrote between the
 * directive and its `endif::[]` is kept. That is the failure worth having: an `ifeval` was a choice
 * between alternatives, and showing all of them is a page somebody can fix, where hiding them is a
 * page that silently lost a paragraph.
 */
const IFEVAL_REPLACEMENT = 'ifndef::__wikijs_ifeval__[]'

/**
 * Take `ifeval::` out of the source, leaving its `endif::[]` something to close.
 *
 * Done over the text rather than in a preprocessor extension because that is where Asciidoctor
 * itself handles the directive: a preprocessor conditional is resolved before anything is parsed,
 * inside a listing block as much as in a paragraph, so a substitution over the lines sees exactly
 * what the reader would have seen. Deleting the line instead would orphan the `endif::[]` and put an
 * error in the preview.
 *
 * Note this is not a security boundary and is not claimed as one: Asciidoctor.js 4 resolves an
 * `ifeval` expression by parsing two literals and applying one of six comparison operators (see
 * `#evalOp` in its reader), so there is no evaluation of anything to get out of. It is off because a
 * page's own text deciding which of its parts exist is not something a wiki wants to reason about,
 * and because with `LOCKED_ATTRIBUTES` in place there is almost nothing left for one to compare.
 */
function disableIfeval(src) {
  return src.replace(IFEVAL_DIRECTIVE, IFEVAL_REPLACEMENT)
}

/**
 * The extension registry.
 *
 * Built per renderer rather than once for the module: a registry holds the document it was last
 * activated against, and the editor's preview renders on every keystroke while a page view may be
 * rendering something else at the same moment.
 */
function buildRegistry() {
  return Extensions.create('wikijs', function () {
    /*
      `include::` -- off, completely.

      `safe: 'secure'` already refuses to READ the file, but what it renders instead is a link to the
      path, which is meaningless on a page and puts an arbitrary local path in front of a reader.
      Handling every include and pushing back a comment is what makes the directive disappear
      instead.

      There is nothing for one to include in any case. A wiki page is a row in a database with no
      directory beside it, and the render happens in the AUTHOR'S BROWSER -- so the only thing a
      target could ever reach is whatever this wiki serves at that URL, fetched with that author's
      own session.
    */
    this.includeProcessor(function () {
      this.handles(() => true)
      this.process(function (_doc, reader, target) {
        reader.pushInclude(
          `// include::${target}[] is not available in this wiki`,
          target,
          target,
          1,
          {}
        )
      })
    })

    /*
      Inline blocks, `block-color:[#ff6600]` or `block-timestamp:[2026-11-03T14:00Z, format=relative]`
      -- the AsciiDoc spelling of markdown's `:block-color[#ff6600]{…}`, shaped like `stem:[…]`.

      One processor for every block, by giving it the pattern rather than a name: a processor that is
      NAMED matches that one macro, and this renderer has no list of blocks to name (the same reason
      `wikiBlock` is done in the converter). The name is the target, the first positional attribute
      is the value, and the named ones are the props. Not glued to a word, so `xblock-a:[…]` is text.

      Handed to the converter as a `quoted` inline of its own type, the road `latexmath:[…]` already
      takes, so that the markup is written in one place -- `convert_inline_quoted`.
    */
    this.inlineMacro(function () {
      this.named('wikiblock')
      this.match(
        /\\?(?<![A-Za-z0-9])(?<target>block-[a-z0-9][a-z0-9-]*):\[(?<content>|.*?(?<!\\))\]/
      )
      this.positionalAttributes('value')
      this.process(function (parent, target, attributes) {
        const { value, ...props } = attributes
        return this.createInline(parent, 'quoted', value ?? '', {
          type: 'wikiblock',
          target,
          attributes: props
        })
      })
    })
  })
}

/**
 * A block title as an attribute value. It arrives converted -- entities in it, and any inline markup
 * the title used -- so the markup goes, the entities stay as they are, and only the quote that would
 * close the attribute is escaped (`specialcharacters` leaves quotes alone).
 */
function titleAttribute(title) {
  return title.replace(/<[^>]*>/g, '').replaceAll('"', '&quot;')
}

/**
 * A converted title as the text a reader sees: its markup dropped and its entities decoded, the way
 * the markdown renderer reads a heading's inline children. Parsed rather than stripped with a pattern,
 * because what is left is shown as text, not written into markup -- `&amp;` has to come out as `&`.
 */
function titleText(title) {
  return new DOMParser().parseFromString(title, 'text/html').body.textContent.trim()
}

/**
 * The delimiters an author may have put round a `latexmath` block's content themselves. Asciidoctor
 * accepts the content with or without them; the math blocks want the bare formula.
 */
const DISPLAY_MATH_DELIMITERS = /^\\\[([\s\S]*)\\\]$/

/**
 * A wiki block's own attributes, as the props to write onto its element.
 *
 * Asciidoctor hands back positional attributes under numeric keys and named ones under their names,
 * plus a few of its own. A wiki block takes everything by name -- the one positional attribute is
 * the style that named the block -- so the numbered keys are dropped along with the reserved ones.
 */
function blockProps(node) {
  return Object.entries(node.getAttributes()).filter(
    ([name]) => !RESERVED_BLOCK_ATTRIBUTES.has(name) && !/^\d+$/.test(name)
  )
}

/**
 * How this wiki draws an AsciiDoc document.
 *
 * Every method here exists because something outside the renderer reads what it produces. A default
 * that is merely shaped differently from markdown-it's is left alone.
 */
class WikiConverter extends Html5Converter {
  /**
   * @param {string} backend The backend Asciidoctor instantiated this for.
   * @param {object} opts Asciidoctor's own converter options.
   * @param {object} context What the source cannot say about itself -- `pagePath`, which a relative
   *                         image resolves against, `pageExtensions`, which tell a link to a page
   *                         from one to a file, `mathTag`, the block a formula is drawn by
   *                         (null where the site has math switched off), and `headings`, an array
   *                         the document's headings are added to as they are converted.
   */
  constructor(backend, opts = {}, context = {}) {
    super(backend, opts)
    this.wikiContext = context
  }

  /**
   * The source line a node came from, as the attribute the editor's preview scrolls by.
   *
   * `sourcemap: true` is what puts a line number on a block; without it every node answers null and
   * this contributes nothing, which is right for a render with no editor behind it.
   *
   * `data-line` only, without the `line` class the markdown renderer joins alongside it: the class is
   * stripped again before a page is stored (`postProcess`), and the markup here always already
   * carries a class of Asciidoctor's own -- two `class` attributes on one tag is not markup.
   */
  lineAttr(node) {
    const line = node.getLineNumber?.()
    return line ? ` data-line="${line}"` : ''
  }

  /**
   * A heading, noted for the editor's Contents pane -- see `renderWithHeadings`.
   *
   * At the level it is drawn at rather than AsciiDoc's own, so that `==` is a 2 here as `##` is in
   * markdown and the pane treats both editors' headings alike. Only with a line to go to, which is to
   * say only for a render with `sourcemap` on.
   */
  collectHeading(node) {
    const line = node.getLineNumber?.()
    if (!this.wikiContext.headings || !line) {
      return
    }
    this.wikiContext.headings.push({
      level: node.level + 1,
      text: titleText(node.title ?? '') || (node.rawTitle ?? '').trim(),
      line
    })
  }

  /**
   * One of the wiki's blocks, as the custom element that draws it.
   *
   * The counterpart of what MDC does for markdown: `[block-tabs]` in, `<block-tabs>` out, with the
   * body parsed as ordinary AsciiDoc so a tab holds headings, lists, code and further blocks.
   *
   * Done in the converter rather than through a BlockProcessor extension, and that is the whole
   * reason it works for every block: a processor is registered against ONE style name, so serving
   * every block there is would mean knowing the list -- which the editor does and a headless render
   * does not. A delimited block already parses correctly without one; all that is missing is what it
   * converts to.
   *
   * Props go on as attributes with their values escaped. Note the markdown editor's own writer
   * cannot do this and turns a double quote into a single one instead, because MDC has no escape for
   * one; AsciiDoc does, so a value survives here that would not survive there.
   */
  async wikiBlock(node) {
    const tag = node.getStyle()
    const attrs = blockProps(node)
      .map(([name, value]) => ` ${name}="${escape(String(value))}"`)
      .join('')
    return `<${tag}${attrs}${this.lineAttr(node)}>\n${await node.content()}\n</${tag}>`
  }

  /**
   * A page laid out in columns, as the markup `::columns` renders to in markdown -- see
   * `modules/markdown-it-columns.js` -- so one stylesheet lays out both:
   *
   *     [.columns]
   *     ====
   *     [.column.text-center]
   *     --
   *     Any AsciiDoc.
   *     --
   *
   *     [.column]
   *     --
   *     The next column.
   *     --
   *     ====
   *
   * Roles rather than a style, and Asciidoctor's own `text-left` / `text-center` / `text-right` /
   * `text-justify` for the alignment, so a page synced elsewhere -- GitHub draws AsciiDoc too -- reads
   * as an ordinary example block holding its columns in order. The roles are recognised on any of the
   * four blocks below, since nesting may call for a different delimiter (an open block cannot hold
   * another, so a tabset inside a column needs its tabs on a delimiter the column is not using).
   *
   * The alignment role becomes the column's alignment class and is not kept beside it, so the two
   * pipelines emit the same markup. A block title goes above the grid, uncaptioned, rather than into
   * it, where it would be laid out as a column of its own.
   */
  async layoutBlock(node, fallback) {
    const isSet = node.hasRole('columns')
    if (!isSet && !node.hasRole('column')) {
      return fallback()
    }
    const roles = node.getRoles().filter((role) => role !== 'columns' && role !== 'column')
    const alignRole = isSet
      ? null
      : roles.find((role) => COLUMN_ALIGNMENTS.some((align) => role === `text-${align}`))
    const classes = [
      isSet ? 'columns' : 'column',
      alignRole ? columnAlignClass(alignRole.slice('text-'.length)) : null,
      ...roles.filter((role) => role !== alignRole)
    ]
      .filter(Boolean)
      .join(' ')
    const idAttr = node.id ? ` id="${node.id}"` : ''
    const title = isSet && node.hasTitle() ? `<div class="title">${node.title}</div>\n` : ''
    return `${title}<div${idAttr} class="${classes}"${this.lineAttr(node)}>\n${await node.content()}\n</div>`
  }

  /**
   * The four delimited blocks that can hold other blocks, each checked for a wiki block's style and
   * then for the roles that lay a page out in columns.
   *
   * All four, because this is how AsciiDoc nests: not by growing the fence the way MDC does, but by
   * ALTERNATING the delimiter. A tabset is `====` (example) with each of its tabs a `--` (open)
   * inside it, and a third level would reach for `****` (sidebar).
   */
  async convert_example(node) {
    return this.isWikiBlock(node)
      ? this.wikiBlock(node)
      : this.layoutBlock(node, () => super.convert_example(node))
  }

  async convert_open(node) {
    return this.isWikiBlock(node)
      ? this.wikiBlock(node)
      : this.layoutBlock(node, () => super.convert_open(node))
  }

  async convert_sidebar(node) {
    return this.isWikiBlock(node)
      ? this.wikiBlock(node)
      : this.layoutBlock(node, () => super.convert_sidebar(node))
  }

  async convert_quote(node) {
    return this.isWikiBlock(node)
      ? this.wikiBlock(node)
      : this.layoutBlock(node, () => super.convert_quote(node))
  }

  isWikiBlock(node) {
    return WIKI_BLOCK_STYLE.test(node.getStyle() ?? '')
  }

  /**
   * An admonition, as the blockquote the content stylesheet draws.
   *
   * Asciidoctor's own markup is a two-cell `<table>` whose first cell holds the label -- a layout
   * from before CSS could do it, and nothing like what this wiki draws. The five kinds map exactly
   * onto the five classes a `> [!NOTE]` produces in markdown, so the two syntaxes reach the same
   * object on the page.
   *
   * A block title becomes the `.alert-title` line, exactly as the words after a `[!NOTE]` marker do;
   * with none, the kind's own label stands in. Both are English, because what is written here is
   * stored as the page's HTML and no reader's locale can reach it afterwards.
   */
  async convert_admonition(node) {
    const name = node.getAttribute('name')
    const className = ADMONITION_CLASSES[name]
    if (!className) {
      return super.convert_admonition(node)
    }
    const idAttr = node.id ? ` id="${node.id}"` : ''
    const label = node.hasTitle() ? node.title : node.getAttribute('textlabel')
    return `<blockquote${idAttr} class="${className}"${this.lineAttr(node)}>
<p class="alert-title">${label}</p>
${await node.content()}
</blockquote>`
  }

  /**
   * A checklist, as the checkboxes the content stylesheet draws.
   *
   * Asciidoctor writes the two states as the characters `&#10003;` and `&#10063;`, which come out as
   * whatever glyph the reader's font happens to have and are indistinguishable to a screen reader
   * from any other tick. `markdown-it-task-lists` writes a disabled `<input type="checkbox">` inside
   * an `li.task-list-item`, which is what `_page-contents.scss` styles and what the sanitizer allows.
   *
   * The label follows the input as a bare text node and is NOT wrapped in anything. That plugin
   * leaves the raw `[x]` marker behind the box in a `<span>`, and the content stylesheet hides
   * `.task-list-item-checkbox + span` to be rid of it -- so a label put in a span here is a label
   * nobody can read, which is exactly what the first draft of this did.
   *
   * Reached from `convert_ulist`, which is where a list decides which of the two it is.
   */
  async convert_checklist(node) {
    const idAttr = node.id ? ` id="${node.id}"` : ''
    const classes = ['contains-task-list', node.role].filter(Boolean).join(' ')
    const title = node.hasTitle() ? `<div class="title">${node.title}</div>\n` : ''
    const items = []
    for (const item of node.getItems()) {
      const checked = item.hasAttribute('checked') ? ' checked' : ''
      const blocks = item.hasBlocks() ? `\n${await item.content()}` : ''
      items.push(
        `<li class="task-list-item"${this.lineAttr(item)}><input class="task-list-item-checkbox" type="checkbox" disabled${checked}>${item.getText()}${blocks}</li>`
      )
    }
    return `${title}<ul${idAttr} class="${classes}"${this.lineAttr(node)}>\n${items.join('\n')}\n</ul>`
  }

  /**
   * A bulleted list, as the bare `<ul>` markdown produces.
   *
   * The one place Asciidoctor's wrapper div has to go, and it is not about looks: several rules in
   * `_page-contents.scss` reach a list as a DIRECT CHILD, and a wrapper standing between them matches
   * none of them.
   *
   * - `block-steps > ol` is how a steps block numbers its steps, so a steps block written in AsciiDoc
   *   drew as an ordinary numbered list.
   * - `li > ul` and `dd > ul` are how a nested list is tightened against the item above it.
   * - `ul.links-list` is the row-per-link treatment, which AsciiDoc asks for with `[.links-list]` --
   *   and a role lands on the wrapper, so it never reached the list at all.
   *
   * `display: contents` on the wrapper cannot fix any of that: it takes the box out of the layout but
   * leaves the element in the tree, where a child combinator still trips over it.
   *
   * A list's own title becomes a sibling above it, which is where the wrapper put it anyway.
   */
  async convert_ulist(node) {
    if (node.hasOption('checklist')) {
      return this.convert_checklist(node)
    }
    const classes = [node.style, node.role].filter(Boolean).join(' ')
    return this.listMarkup(node, 'ul', classes ? ` class="${classes}"` : '')
  }

  /**
   * An ordered list, likewise unwrapped.
   *
   * The numbering style rides on the `<ol>` as a class, but ONLY when the author actually asked for
   * one. Asciidoctor gives every ordered list a style whether or not it was written -- `arabic` at the
   * top level, then `loweralpha` and `lowerroman` as they nest -- and those defaults are already what
   * `_page-contents.scss` draws, so writing them out says nothing and costs something:
   * `ol.arabic { list-style-type: decimal }` outranks `block-steps > ol { list-style: none }`, which
   * put a grey marker beside every step of every steps block, next to the numbered disc the block had
   * already drawn for it.
   *
   * The positional attribute is what tells the two apart: it holds the style only when the style was
   * typed (`[loweralpha]`), and is null for one Asciidoctor worked out from the nesting. So an
   * explicit `[arabic]` inside another list still overrides the depth default, which is the whole
   * reason somebody would write it.
   *
   * `type`, `start` and `reversed` are carried over as the attributes they were -- all three are on
   * the sanitizer's list for `ol`. `start` is always an integer by the time it gets here, whether it
   * was written as `[start=4]` or read off a first marker like `4.` or `c.` (the parser runs both
   * through `parseInt`), so it goes in as it is: es-toolkit's `escape` calls `replace` on its
   * argument and throws on a number, which took the whole page's render down with it.
   */
  async convert_olist(node) {
    const keyword = node.listMarkerKeyword()
    // -> `1` is AsciiDoc's name for the first positional attribute, which is where a written style lands
    const written = node.getAttribute('1') ? node.style : null
    const classes = [written, node.role].filter(Boolean).join(' ')
    const attrs = [
      classes ? ` class="${classes}"` : '',
      keyword ? ` type="${keyword}"` : '',
      node.hasAttribute('start') ? ` start="${node.getAttribute('start')}"` : '',
      node.hasOption('reversed') ? ' reversed' : ''
    ].join('')
    return this.listMarkup(node, 'ol', attrs)
  }

  /** The body both of them share: an optional title, then the list and its items. */
  async listMarkup(node, tag, attrs) {
    const idAttr = node.id ? ` id="${node.id}"` : ''
    const title = node.hasTitle() ? `<div class="title">${node.title}</div>\n` : ''
    const items = []
    for (const item of node.getItems()) {
      const itemAttrs = item.id
        ? ` id="${item.id}"${item.role ? ` class="${item.role}"` : ''}`
        : item.role
          ? ` class="${item.role}"`
          : ''
      const blocks = item.hasBlocks() ? `\n${await item.content()}` : ''
      items.push(`<li${itemAttrs}${this.lineAttr(item)}><p>${item.getText()}</p>${blocks}</li>`)
    }
    return `${title}<${tag}${idAttr}${attrs}${this.lineAttr(node)}>\n${items.join('\n')}\n</${tag}>`
  }

  /**
   * A code block, drawn by the very function a markdown fence is drawn by.
   *
   * Three things the default cannot give. Asciidoctor does no highlighting at all without a
   * `source-highlighter`, and the ones it ships emit a different set of classes from the `hljs` ones
   * the administrator's chosen theme is injected against. The gutter and the washed rows are this
   * wiki's own markup. And `helpers/renderedContent.js` hangs the copy button on `pre.codeblock`,
   * which nothing else produces.
   *
   * The three extras a markdown fence spells in its info string are block attributes here, and mean
   * the same things:
   *
   *     .Some title here
   *     [source,yaml,start=3,highlight=1..2]
   *
   * `highlight` accepts AsciiDoc's `1..2` and markdown's `1-2` alike -- the dots are rewritten to a
   * hyphen on the way in, since nobody arriving from a markdown page will write two of them.
   */
  async convert_listing(node) {
    /*
      The trailing newline is put back, and it matters. `codeBlock` counts the lines of a block by
      counting its newlines, the way markdown-it hands one over -- a fence's content always ends with
      one. `getSource()` does not, so without this every AsciiDoc block came out a line short: a
      two-line block counted as one, which is the threshold for drawing a gutter at all, so short
      blocks silently lost their line numbers and the last row of a long one was never washed by a
      `highlight` that named it.
    */
    const html = codeBlock(`${node.getSource()}\n`, node.getAttribute('language') ?? '', {
      linesstart: node.getAttribute('start'),
      lineshighlight: (node.getAttribute('highlight') ?? '').replaceAll('..', '-')
    })
    const line = this.lineAttr(node)
    const title = node.hasTitle() ? node.captionedTitle() : ''
    /*
      The bar sits OUTSIDE the scrolling panel, so a titled block is a box holding both -- the same
      shape `markdown.js` builds and for the same reason: a header inside the `<pre>` would slide
      sideways with the code and be indented by the gutter's padding.
    */
    if (title) {
      return `<div class="codeblock-titled hljs"${line}><div class="codeblock-title">${title}</div>${html}</div>`
    }
    // -> Every branch of `codeBlock` opens with `<pre`
    return html.replace(/^<pre/, `<pre${line}`)
  }

  /**
   * Inline math, `latexmath:[x^2]` -- and `stem:[x^2]`, which `LOCKED_ATTRIBUTES` makes the same
   * thing and Asciidoctor has resolved before this is reached.
   *
   * The element the markdown renderer writes for `` $`x^2`$ ``, so the two syntaxes reach the same
   * block, are allowed through by the same sanitiser rule and are fetched the same lazy way.
   * Asciidoctor's own answer is the formula between `\(` and `\)` for MathJax to find by scanning the
   * page, which nothing here does, so it would be shown as typed.
   *
   * `node.text` is already escaped -- a formula's passthrough keeps `specialcharacters` -- and goes in
   * as it is. AsciiMath, and any formula on a site with math switched off, is shown as its source in
   * a `<code>`, which is a formula nobody drew rather than one that went missing.
   */
  async convert_inline_quoted(node) {
    if (node.type === 'wikiblock') {
      return this.inlineWikiBlock(node)
    }
    if (node.type !== 'latexmath' && node.type !== 'asciimath') {
      return super.convert_inline_quoted(node)
    }
    const tag = node.type === 'latexmath' ? this.wikiContext.mathTag : null
    return tag ? `<${tag} inline="true">${node.text}</${tag}>` : `<code>${node.text}</code>`
  }

  /**
   * An inline block, `block-color:[#ff6600]`, from the `wikiblock` macro in `buildRegistry`.
   *
   * The element markdown's `:block-color[#ff6600]` renders to, value as its text. Both the value and
   * the props were cut out of text that `specialcharacters` had already been through, so they arrive
   * escaped -- only the quote that would close an attribute is left to do (as `titleAttribute`).
   */
  inlineWikiBlock(node) {
    const tag = node.target
    const attrs = blockProps(node)
      .map(([name, value]) => ` ${name}="${String(value).replaceAll('"', '&quot;')}"`)
      .join('')
    return `<${tag}${attrs}>${node.text}</${tag}>`
  }

  /**
   * A display formula, `[latexmath]` or `[stem]` over a `++++` block.
   *
   * The math block holding the formula as a fenced code block, which is exactly what `::block-katex`
   * around a ```` ```latex ```` fence renders to in markdown. That is not only for symmetry: a site
   * that switches the block off has the element stripped on save and keeps the code block inside it,
   * so the formula is still there as source. The block's title becomes the caption under it.
   *
   * With math switched off, or for AsciiMath, it is that code block alone, titled the way a listing
   * is.
   */
  async convert_stem(node) {
    const source = node.getSource().trim()
    const tag = node.style === 'latexmath' ? this.wikiContext.mathTag : null
    if (!tag) {
      const html = codeBlock(`${source}\n`, node.style === 'latexmath' ? 'latex' : '', {})
      const line = this.lineAttr(node)
      if (node.hasTitle()) {
        return `<div class="codeblock-titled hljs"${line}><div class="codeblock-title">${node.title}</div>${html}</div>`
      }
      return html.replace(/^<pre/, `<pre${line}`)
    }
    const formula = source.match(DISPLAY_MATH_DELIMITERS)?.[1].trim() ?? source
    const caption = node.hasTitle() ? ` caption="${titleAttribute(node.title)}"` : ''
    const html = codeBlock(`${formula}\n`, 'latex', {})
    return `<${tag}${caption}${this.lineAttr(node)}>\n${html}\n</${tag}>`
  }

  /**
   * A block image, pointed at where the picture actually is.
   *
   * `fileSrc` is the whole reason this is here: an author addresses a picture the way a file sitting
   * beside the page would be addressed, and uploads are served from `/_files/`. Resolving it at
   * render time is what keeps the source readable outside this wiki.
   *
   * Done by rewriting what the superclass produced rather than by rebuilding it, because everything
   * else about an image block -- the link wrapper, the SVG modes, the caption, the float and
   * alignment classes -- is Asciidoctor's and worth keeping.
   */
  async convert_image(node) {
    const html = await super.convert_image(node)
    return this.rewriteImageSources(html).replace(/^<div/, `<div${this.lineAttr(node)}`)
  }

  /**
   * An inline image -- and an icon, which AsciiDoc spells as one.
   *
   * `icon:mdi:home[]` is the AsciiDoc spelling of the markdown renderer's `:mdi:home:` shortcode. The
   * colon inside the target survives the macro's own parsing, so an Iconify reference goes in as
   * itself, and it comes out as the element the rest of the app draws icons with: `models/icons.ts`
   * resolves it, `renderIcons` draws it into the stored page, and the sanitizer allows it
   * unconditionally.
   */
  async convert_inline_image(node) {
    if (node.type !== 'icon') {
      return this.rewriteImageSources(await super.convert_inline_image(node))
    }
    const size = node.hasAttribute('size') ? ` height="${escape(node.getAttribute('size'))}"` : ''
    const title = node.hasAttribute('title') ? ` title="${escape(node.getAttribute('title'))}"` : ''
    return `<iconify-icon icon="${escape(node.target)}"${size}${title}></iconify-icon>`
  }

  /**
   * A link, marked when it leaves the wiki, and pointed at where a file is served from when it names
   * one (`fileHref`) -- `link:/docs/report.pdf[]`, which is what the editor writes for a picked file.
   *
   * `is-external-link` is what the content stylesheet draws the outbound arrow from, and it cannot be
   * decided in CSS: a selector can match the shape of an href but not compare its host with this
   * page's own. The class survives being stored -- `postProcess` keeps `class` on every element.
   *
   * Only a `link`. A cross-reference is internal by construction, and a bibliography anchor has no
   * href at all.
   */
  async convert_inline_anchor(node) {
    const html = await super.convert_inline_anchor(node)
    if (node.type !== 'link' || !html) {
      return html
    }
    if (!isExternalHref(node.target)) {
      return html.replace(
        /^(<a href=")([^"]*)(")/,
        (_match, before, value, after) =>
          `${before}${fileHref(value, this.wikiContext.pagePath, this.wikiContext.pageExtensions)}${after}`
      )
    }
    return html.includes(' class="')
      ? html.replace(' class="', ' class="is-external-link ')
      : html.replace(/^<a /, '<a class="is-external-link" ')
  }

  /** `data-line`, so the preview can be scrolled to the paragraph the caret is in. */
  async convert_paragraph(node) {
    return (await super.convert_paragraph(node)).replace(/^<div/, `<div${this.lineAttr(node)}`)
  }

  /** The same, for a section -- which is the heading and everything under it. */
  async convert_section(node) {
    this.collectHeading(node)
    return (await super.convert_section(node)).replace(/^<div/, `<div${this.lineAttr(node)}`)
  }

  /** A `[discrete]` heading, which is a heading on the page and so in the contents as well. */
  async convert_floating_title(node) {
    this.collectHeading(node)
    return super.convert_floating_title(node)
  }

  /**
   * Every `src` in a fragment, resolved the way `fileSrc` resolves one.
   *
   * A pass over rendered text rather than over an attribute, because what the superclass handed back
   * is a string -- the same shape `rewriteHtmlImages` works in on the markdown side, and safe for the
   * same reason: every value written back has been through `URL`.
   */
  rewriteImageSources(html) {
    return html.replace(
      /(\ssrc=")([^"]*)(")/g,
      (_match, before, value, after) =>
        `${before}${fileSrc(value, this.wikiContext.pagePath)}${after}`
    )
  }
}

export class AsciidocRenderer {
  /**
   * @param {object} [config] The site's AsciiDoc editor config. One setting: `math`, the block that
   *                          draws a `latexmath` / `stem` formula (`katex` or `mathjax`), or `off`.
   *                          Most of what the markdown renderer offers as switches is hardwired in
   *                          AsciiDoc (its text replacements, its autolinking) or spelled per block.
   */
  constructor(config = {}) {
    this.config = config
    this.mathTag = MATH_ENGINES.includes(config.math) ? `block-${config.math}` : null
    this.registry = buildRegistry()
  }

  /**
   * @param {string} src AsciiDoc source.
   * @param {object} [options]
   * @param {string} [options.pagePath] Path of the page this source belongs to, without a leading
   *                 slash. What a relative image or link resolves against -- see `fileSrc`.
   * @param {string[]} [options.pageExtensions] The site's page extensions, which tell a link to a page
   *                 from one to a file -- see `fileHref`.
   * @param {boolean} [options.sourcemap] Whether to stamp `data-line` onto every block, which the
   *                 editor's preview scrolls by and a stored page has no use for. Off by default:
   *                 the attribute is stripped again before a page is stored, so a render with no
   *                 editor behind it would only be paying to produce it.
   * @returns {Promise<string>} The HTML.
   */
  async render(src, options = {}) {
    return (await this.renderWithHeadings(src, options)).html
  }

  /**
   * `render`, plus the document's headings in order with the source line each starts on -- for the
   * Contents pane beside the editor (`EditorContentsPane.vue`). The markdown renderer's `headings`
   * counterpart, handed back rather than kept on the instance: a render here is a promise, and two
   * in flight at once would otherwise each overwrite the other's.
   *
   * The lines come from `sourcemap`, so a render without it has no headings to report. Sorted, since
   * the order sections are converted in is Asciidoctor's business rather than the document's.
   *
   * @param {string} src AsciiDoc source.
   * @param {object} [options] As for `render`.
   * @returns {Promise<{ html: string, headings: Array<{ level: number, text: string, line: number }> }>}
   */
  async renderWithHeadings(src, { pagePath = '', pageExtensions = [], sourcemap = false } = {}) {
    const headings = []
    const html = await asciidoctorConvert(disableIfeval(src ?? ''), {
      standalone: false,
      doctype: 'article',
      /*
        The strictest mode Asciidoctor has, and the one a wiki wants: no reading of files, no
        docinfo, no data-uri of anything local. The include processor above closes the hole it leaves
        -- in secure mode a refused include is rendered as a link to the path rather than dropped.
      */
      safe: 'secure',
      sourcemap,
      extension_registry: this.registry,
      converter_factory: {
        createSync: (backend, opts) =>
          new WikiConverter(backend, opts, {
            pagePath,
            pageExtensions,
            mathTag: this.mathTag,
            headings
          })
      },
      attributes: { ...DEFAULT_ATTRIBUTES, ...LOCKED_ATTRIBUTES, ...this.config.attributes }
    })
    return { html, headings: headings.sort((a, b) => a.line - b.line) }
  }
}

<template>
  <!--
    The markup a titled, numbered fence renders to (`codeBlock` in `renderers/shared.js`), inside a
    `.page-contents` of its own so the article's code block styles apply as they would on a page.
  -->
  <div class="page-contents" role="figure" :id="previewId" :data-code-preview="mode">
    <pre
      v-if="compact"
      class="codeblock hljs !m-0"><code class="language-javascript" v-html="COMPACT_HTML" /></pre>
    <div v-else class="codeblock-titled hljs !m-0">
      <div class="codeblock-title">{{ TITLE }}</div>
      <pre
        class="codeblock hljs line-numbers !m-0"><code class="language-javascript" v-html="FULL_HTML" /></pre>
    </div>
  </div>
</template>

<script setup>
/**
 * A code block painted in a highlight.js theme, regardless of the site's own: what a choice made under
 * Admin -> Theme will look like. Several can be on screen at once, each in its own theme.
 */
import { onBeforeUnmount, onMounted, useId, watch } from 'vue'

import { loadCodeBlocksTheme } from '@/helpers/codeBlocksTheme'

// -> `lib/core` and one language, as `UtilCodeEditor` does, NOT the `highlight.js` root the page
//    renderer imports: a preview of one snippet is no reason to fetch all ~190 languages
import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'

// PROPS

const props = defineProps({
  /** The theme as `codeBlocksTheme` stores it: `github-dark`, `base16/ashes`. */
  theme: {
    type: String,
    default: ''
  },
  /** `light` or `dark`: whose fallback colors stand in for the tokens the theme leaves out. */
  mode: {
    type: String,
    required: true
  },
  /** Draw a few lines alone, without the title and the line numbers. */
  compact: {
    type: Boolean,
    default: false
  }
})

// DATA

hljs.registerLanguage('javascript', javascript)

const TITLE = 'example.js'

// -> Written to touch most of the token kinds a theme colours: comment, keyword, string, number,
//    class and function titles, a built-in, a template literal
const SOURCE = `// Greet everyone on the list, once each
class Greeter extends Base {
  constructor(names = []) {
    super()
    this.names = new Set(names)
  }

  greet(limit = 3) {
    return [...this.names].slice(0, limit).map((name) => \`Hello, \${name}!\`)
  }
}`

/** The source line washed as `linesHighlight` would, so the theme's take on that shows too. */
const HIGHLIGHTED_LINE = 9

/*
  Highlighted once: the code never changes, only the stylesheet painting it does. The row layer after
  the code is the one `lineRows` in `renderers/shared.js` emits, which draws the gutter's numbers and
  the highlighted line's wash.
*/
const FULL_HTML = (() => {
  const code = hljs.highlight(SOURCE, { language: 'javascript' }).value
  const rows = SOURCE.split('\n').map((line, index) =>
    index + 1 === HIGHLIGHTED_LINE ? '<span class="is-highlighted"></span>' : '<span></span>'
  )
  return `${code}<span aria-hidden="true" class="line-numbers-rows">${rows.join('')}</span>`
})()

/** A few lines of it, with no title and no gutter, for a drawing of a whole page. */
const COMPACT_HTML = hljs.highlight(
  `// Greet the reader
const name = 'Wiki.js'
console.log(\`Hello, \${name}!\`)`,
  { language: 'javascript' }
).value

const previewId = useId()

/** The `<style>` holding the theme, while this is on screen. */
let styleEl = null

/** Bumped per request, so a slow theme cannot land on top of one picked after it. */
let lastRequest = 0

// METHODS

/**
 * Paint the block in the theme.
 *
 * Scoped to this one element, by an ID that outranks the fallback palette in `_page-contents.scss`.
 * The site's own theme leaves previews alone (`applyCodeBlocksTheme` in `App.vue`), or it would show
 * through wherever this one says nothing. An unknown name empties it, leaving the fallback palette
 * showing, which is also what a page would show.
 */
async function applyPreview() {
  const request = ++lastRequest
  const css = props.theme ? await loadCodeBlocksTheme(props.theme) : null
  if (request !== lastRequest || !styleEl) {
    return
  }
  styleEl.textContent = css ? `#${CSS.escape(previewId)} {\n${css}\n}` : ''
}

// WATCHERS

watch(() => props.theme, applyPreview)

// LIFECYCLE

onMounted(() => {
  styleEl = document.createElement('style')
  document.head.appendChild(styleEl)
  applyPreview()
})

onBeforeUnmount(() => {
  styleEl?.remove()
  styleEl = null
})
</script>

<template>
  <span class="record-cell" :class="`is-${field.type}`">
    <template v-if="isEmpty" />
    <!-- -> A tick, and nothing for unticked: an empty cell IS unticked -->
    <w-icon v-else-if="field.type === `checkbox`" name="la:check" class="record-cell-check" />
    <template v-else-if="field.type === `singleSelect` || field.type === `multipleSelect`">
      <span
        v-for="choice of choices"
        :key="choice.id"
        class="record-chip"
        :class="`record-chip--${choice.color}`"
        >{{ choice.name }}</span
      >
    </template>
    <template v-else-if="field.type === `labels`">
      <span v-for="label of list" :key="label" class="record-chip record-chip--outline">{{
        label
      }}</span>
    </template>
    <template v-else-if="isUserType">
      <span
        v-for="id of list"
        :key="id"
        class="record-user"
        :class="{ 'is-inactive': !userActive(id) }">
        <w-avatar
          size="18px"
          class="record-user-avatar"
          :style="{ backgroundColor: avatarColor(id) }">
          <img v-if="source.users[id]?.hasAvatar" :src="`/_user/${id}/avatar`" alt="" />
          <template v-else>{{ initials(id) }}</template>
        </w-avatar>
        <span class="record-user-name">{{ source.nameOf('user', id) }}</span>
      </span>
    </template>
    <template v-else-if="field.type === `page`">
      <template v-for="id of list" :key="id">
        <router-link
          v-if="source.pages[id]?.status === `ok` && links"
          class="record-page"
          :to="pageHref(id)"
          @click.stop>
          <w-icon name="la:file-alt" size="14px" />
          <span>{{ source.pages[id].title }}</span>
        </router-link>
        <span
          v-else
          class="record-page"
          :class="{ 'is-restricted': source.pages[id]?.status !== `ok` }">
          <w-icon
            :name="source.pages[id]?.status === `restricted` ? `la:lock` : `la:file-alt`"
            size="14px" />
          <span>{{ source.nameOf('page', id) }}</span>
        </span>
      </template>
    </template>
    <a
      v-else-if="field.type === `url` && links"
      class="record-link"
      :href="value"
      target="_blank"
      rel="noopener noreferrer nofollow"
      @click.stop
      >{{ value }}</a
    >
    <a
      v-else-if="field.type === `email` && links"
      class="record-link"
      :href="`mailto:${value}`"
      @click.stop
      >{{ value }}</a
    >
    <span v-else-if="field.type === `longText` && !multiline" class="record-text">{{
      firstLine
    }}</span>
    <!--
      -> Safe to hand to v-html: `renderers/records.js` renders with raw HTML disabled, and nothing
         stored is HTML. See `renderers/comment.js`, where that is the whole boundary.
    -->
    <div
      v-else-if="field.type === `markdown` && multiline"
      class="record-markdown"
      v-html="markdownHtml" />
    <span v-else-if="field.type === `markdown`" class="record-text">{{ markdownFirstLine }}</span>
    <span v-else class="record-text" :class="{ 'is-multiline': multiline }">{{ text }}</span>
  </span>
</template>

<script setup>
import { computed } from 'vue'

import { formatValue, isEmptyValue, isSafeUrl } from '@backend/records'

import { collabUserColor } from '@/composables/collab'
import { useFieldContext } from '@/composables/baseRecords'

import { useRecordSource } from '@/composables/recordSource'

import { recordMarkdownText, renderRecordMarkdown } from '@/renderers/records'

/**
 * One value of a base record, drawn as its field type draws it: text as text, a select as coloured
 * chips, a user with their avatar, a page as a link — or, for a page the reader may not open, as
 * "restricted" with nothing that would name it (`stores/base.js` resolves that, the server decides it).
 *
 * Display only; editing is `RecordCellEditor.vue`, or the grid's own handling of a checkbox.
 */

const props = defineProps({
  field: {
    type: Object,
    required: true
  },
  value: {
    type: [String, Number, Boolean, Array],
    default: undefined
  },
  /** Draw links as links. Off where the cell itself is the click target and a link would steal it. */
  links: {
    type: Boolean,
    default: true
  },
  /** Long text in full, with its line breaks, and markdown rendered, rather than a first line. */
  multiline: {
    type: Boolean,
    default: false
  }
})

const source = useRecordSource()
const { ctx } = useFieldContext()

const isEmpty = computed(() => isEmptyValue(props.value))

const isUserType = computed(() => ['user', 'createdBy', 'updatedBy'].includes(props.field.type))

const list = computed(() => (Array.isArray(props.value) ? props.value : [props.value]))

const choices = computed(() => {
  const all = props.field.options?.choices ?? []
  return list.value.map((id) => all.find((c) => c.id === id)).filter(Boolean)
})

const text = computed(() => {
  if (props.field.type === 'url' && !isSafeUrl(String(props.value))) {
    return ''
  }
  return formatValue(props.field, props.value, ctx.value)
})

const firstLine = computed(() => String(props.value ?? '').split('\n', 1)[0])

const markdownHtml = computed(() =>
  props.field.type === 'markdown' && props.multiline ? renderRecordMarkdown(props.value) : ''
)

const markdownFirstLine = computed(() =>
  props.field.type === 'markdown' && !props.multiline
    ? recordMarkdownText(props.value).split('\n', 1)[0]
    : ''
)

function pageHref(id) {
  const page = source.pages[id]
  return `/${page.locale}/${page.path}`
}

function userActive(id) {
  return source.users[id]?.isActive !== false
}

function avatarColor(id) {
  return collabUserColor(id)
}

function initials(id) {
  const name = source.users[id]?.name ?? ''
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?'
  )
}
</script>

<style lang="scss">
.record-cell {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;

  &.is-number {
    font-variant-numeric: tabular-nums;
  }
  /*
    Right-aligned and centred in a grid's column, where they line up with the values above and below
    them; at the start of the line anywhere else -- a card, the record panel -- where there is no
    column to line up with.
  */
  .record-grid-cell &.is-number {
    justify-content: flex-end;
  }
  .record-grid-cell &.is-checkbox {
    justify-content: center;
  }
}

.record-cell-check {
  color: $positive;
}

.record-text {
  overflow: hidden;
  text-overflow: ellipsis;

  &.is-multiline {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
}

/*
  A Markdown field in full: the record panel. Basic markdown's typography, as a comment and a
  feedback board's introduction draw it (`.feedback-prose` in `FeedbackMarkdownField.vue`) -- here
  rather than borrowed, since neither stylesheet comes with a base.
*/
.record-markdown {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: normal;
  line-height: 1.6;
  /* -> Body weight, whatever the field it is drawn in uses for a value, so that bold reads as bold */
  font-weight: 400;

  > *:first-child {
    margin-top: 0;
  }
  > *:last-child {
    margin-bottom: 0;
  }
  p,
  ul,
  ol,
  blockquote,
  pre {
    margin: 0 0 8px;
  }
  ul,
  ol {
    padding-left: 24px;
    list-style: revert;
  }
  blockquote {
    padding: 2px 0 2px 12px;
    border-left: 3px solid rgba(0, 0, 0, 0.12);
  }
  strong {
    font-weight: 600;
  }
  code {
    font-family: var(--font-mono, monospace);
    font-size: 0.9em;
  }
  :not(pre) > code {
    padding: 1px 4px;
    border-radius: 3px;
    background-color: rgba(0, 0, 0, 0.06);
  }
  pre {
    padding: 8px 10px;
    border-radius: 4px;
    overflow-x: auto;
    background-color: rgba(0, 0, 0, 0.06);
    white-space: pre;
  }
  a {
    color: $primary;
    text-decoration: underline;
    text-decoration-color: rgba(0, 0, 0, 0.2);
  }

  @at-root body.body--dark &, .w-dark-surface & {
    blockquote {
      border-left-color: rgba(255, 255, 255, 0.18);
    }
    :not(pre) > code {
      background-color: rgba(255, 255, 255, 0.1);
    }
    pre {
      background-color: rgba(255, 255, 255, 0.08);
    }
    a {
      text-decoration-color: rgba(255, 255, 255, 0.25);
    }
  }
}

.record-link {
  overflow: hidden;
  text-overflow: ellipsis;
  color: $primary;
  text-decoration: underline;
  text-decoration-color: rgba(0, 0, 0, 0.2);
}

/*
  A choice. The palette is the field editor's (`CHOICE_COLORS` in `helpers/records/fieldTypes.ts`):
  a pale fill and a deep text of one ramp in the light theme, the reverse in the dark one.
*/
.record-chip {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  /*
    Along the text rather than across the screen: a collapsed board lane sets its name on its side
    (`writing-mode: vertical-rl`), and physical left and right padding left the two ends of the word
    against the pill's ends there.
  */
  padding-block: 0;
  padding-inline: 8px;
  border-radius: 10px;
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 20px;
  white-space: nowrap;

  &--outline {
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.2);
  }

  // -> The names quoted: bare, Sass reads `pink` and the like as colours, not as the class names here.
  // -> $dark is the text in light mode and the fill in dark mode. A fourth value, where given, is the
  //    text in light mode instead: yellow's fill in dark mode wants the bright amber, but that amber on
  //    a pale yellow is unreadable, so its light-mode text is a dark ochre.
  @each $name, $light, $dark, $ink in ('grey', #eeeeee, #424242), ('red', #ffebee, #b71c1c),
    ('orange', #fff3e0, #e65100), ('yellow', #faf2d2, #f57f17, #7a5900),
    ('green', #e8f5e9, #1b5e20), ('teal', #e0f2f1, #004d40), ('blue', #e3f2fd, #0d47a1),
    ('indigo', #e8eaf6, #1a237e), ('purple', #f3e5f5, #4a148c), ('pink', #fce4ec, #880e4f)
  {
    &--#{$name} {
      background-color: $light;
      color: $ink or $dark;
    }
    @at-root body.body--dark &--#{$name}, .w-dark-surface &--#{$name} {
      background-color: rgba($dark, 0.6);
      color: $light;
    }
  }

  @at-root body.body--dark &--outline, .w-dark-surface &--outline {
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.25);
  }
}

.record-user {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  max-width: 100%;
  font-size: 0.8rem;

  &.is-inactive {
    opacity: 0.5;
  }
  &-avatar {
    color: #fff;
    font-size: 0.55rem;
  }
  &-name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
}

.record-page {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  max-width: 100%;
  padding: 0 6px;
  border-radius: 4px;
  background-color: rgba($primary, 0.08);
  color: $primary;
  font-size: 0.8rem;
  line-height: 20px;

  span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  &.is-restricted {
    background-color: rgba(0, 0, 0, 0.05);
    color: $grey-7;
    font-style: italic;
  }
}
</style>

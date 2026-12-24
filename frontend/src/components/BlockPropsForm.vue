<template>
  <div v-if="fields.length < 1" class="text-caption text-black/60 dark:text-white/70">
    {{ t('editor.blockPicker.noProps') }}
  </div>
  <w-form v-else class="gap-4">
    <div v-for="field of fields" :key="field.name" class="flex flex-nowrap items-start gap-2">
      <div class="min-w-0 flex-1">
        <!--
          A block's choices are plain strings where the value is the wording, and `{ label, value }`
          objects where they differ -- a tab's header level reads "Heading 3" and is written as `3`. Only
          the second kind needs the value taken out of the option and resolved back to it for display,
          and asking for that on a list of strings would read `undefined` off each one.
        -->
        <w-select
          v-if="field.type === `select`"
          v-model="values[field.name]"
          :options="field.options ?? []"
          :emit-value="hasValueOptions(field)"
          :map-options="hasValueOptions(field)"
          dense
          options-dense
          :disable="isLocked(field)"
          :label="field.label ?? field.name"
          :aria-label="field.label ?? field.name"
          :required="field.required"
          :hint="field.hint" />
        <w-toggle
          v-else-if="field.type === `boolean`"
          v-model="values[field.name]"
          dense
          :disable="isLocked(field)"
          :label="field.label ?? field.name" />
        <!--
          An Iconify reference, with the picker on the end of the field and a preview of what is in it —
          the same control the page properties panel offers for a page's own icon, because it is the same
          question. The reference can still be typed, which is the quicker way when it is already known.
        -->
        <w-input
          v-else-if="field.type === `icon`"
          v-model="values[field.name]"
          dense
          :disable="isLocked(field)"
          :label="field.label ?? field.name"
          :aria-label="field.label ?? field.name"
          :required="field.required"
          :hint="field.hint">
          <template #prepend>
            <w-icon
              v-if="values[field.name]"
              :name="values[field.name]"
              size="20px"
              color="primary" />
          </template>
          <template v-if="!isLocked(field)" #append>
            <!--
              A button rather than a bare `w-icon`: for a bundled icon WIcon renders an `<svg>` whose
              body is set through `v-html`, which renders no slot — so a menu inside one never exists.
              The same note as in `PagePropertiesDialog`, where that was found the hard way.
            -->
            <w-field-cap icon="la:icons" :aria-label="t(`iconPicker.open`)">
              <w-tooltip>{{ t('iconPicker.open') }}</w-tooltip>
              <w-menu content-class="shadow-7" anchor="bottom right" self="top right">
                <icon-picker-dialog v-model="values[field.name]" />
              </w-menu>
            </w-field-cap>
          </template>
        </w-input>
        <!--
          The address of a file, or the path of a page or a folder. The button on the end picks one with
          the file manager -- a file is written as its `/_files/` URL, which is the step an author
          otherwise took through Copy URL, and a page or folder as its path. Any of them can still be
          typed or pasted, and is checked as it is typed, since a path with a space in it is a block
          that silently loads nothing.
        -->
        <w-input
          v-else-if="field.type === `file` || field.type === `page` || field.type === `folder`"
          v-model="values[field.name]"
          dense
          spellcheck="false"
          :disable="isLocked(field)"
          :label="field.label ?? field.name"
          :aria-label="field.label ?? field.name"
          :required="field.required"
          :hint="field.hint"
          :rules="rules[field.name]">
          <template v-if="browse && !isLocked(field)" #append>
            <w-field-cap
              icon="la:folder-open"
              :aria-label="browseLabel(field)"
              @click="browseFor(field)">
              <w-tooltip>{{ browseLabel(field) }}</w-tooltip>
            </w-field-cap>
          </template>
        </w-input>
        <w-input
          v-else
          v-model="values[field.name]"
          dense
          :disable="isLocked(field)"
          :type="field.type === `number` ? `number` : `text`"
          :label="field.label ?? field.name"
          :aria-label="field.label ?? field.name"
          :required="field.required"
          :hint="field.hint" />
      </div>
      <!--
        -> Centred on the field's box rather than on the row, which also holds the label above it and
           the hint under it. A field's box is 36px tall (`dense`) and 20px down, under its label's 16px
           line and 4px gap (`.w-field-label`), so this takes the same 20px and 36px. A toggle has
           neither label line nor hint, so beside one it is centred on the row.
      -->
      <div
        v-if="locks || isLocked(field)"
        class="flex shrink-0 items-center"
        :class="field.type === `boolean` ? `self-center` : `mt-5 h-9`">
        <!-- -> The administrator's switch, beside the value it fixes -->
        <w-btn
          v-if="locks"
          flat
          dense
          round
          :icon="locks[field.name] ? `la:lock` : `la:lock-open`"
          :color="locks[field.name] ? `negative` : `grey`"
          :aria-label="t('admin.blocks.lockProp', { name: field.label ?? field.name })"
          :aria-pressed="Boolean(locks[field.name])"
          @click="locks[field.name] = !locks[field.name]">
          <w-tooltip>{{
            t(locks[field.name] ? 'admin.blocks.propLocked' : 'admin.blocks.propUnlocked')
          }}</w-tooltip>
        </w-btn>
        <!--
          -> And what an author sees of it: the field is greyed out, and this says why. A span around
             the icon carries the tooltip, since a bundled icon renders no slot to put one in.
        -->
        <span
          v-else
          class="inline-flex"
          role="img"
          :aria-label="t('editor.blockPicker.propLocked')">
          <w-icon name="la:lock" size="20px" color="grey" />
          <w-tooltip>{{ t('editor.blockPicker.propLocked') }}</w-tooltip>
        </span>
      </div>
    </div>
  </w-form>
</template>

<script setup>
import { computed, defineAsyncComponent } from 'vue'
import { useI18n } from 'vue-i18n'

import { dialog } from '@/composables/dialog'
import { FILES_PREFIX, assetUrl } from '@/helpers/assets'
import { propValueProblem } from '@/helpers/blocks'
import { normalizePagePath } from '@/helpers/pagePaths'
import { usePageStore } from '@/stores/page'

import IconPickerDialog from '@/components/IconPickerDialog.vue'

const FilePickerDialog = defineAsyncComponent(() => import('@/components/FilePickerDialog.vue'))

/**
 * The form a block's props make: one field per prop, in the order the block declares them.
 *
 * Shared by the block picker, which fills it in for a block about to be inserted, the parameters
 * dialog the editor's lens opens over one already in the page, and the administrator's block
 * settings. All three ask about the same props and must offer the same controls, so the fields are
 * described once here.
 *
 * A block with nothing to fill in is not a broken form: it is inserted, or left, as it stands. A
 * custom block reports no props at all, since only the compiled manifest carries them.
 *
 * It writes into the `values` object it is given rather than emitting: what a caller wants back is
 * "what is in the form now", and both of them already keep that object as their own state — a
 * `v-model` per field would be the same object, one indirection further away. `locks` is written into
 * the same way.
 *
 * Padding is the caller's: this sits in a panel in one and a card in the other.
 */

// PROPS

const props = defineProps({
  /** The props the block declares, as the API describes them. */
  fields: {
    type: Array,
    required: true
  },
  /** Values by prop name, written into as the author types. */
  values: {
    type: Object,
    required: true
  },
  /**
   * The props the site's administrator locked, by name -- shown greyed out, since whatever is put in
   * them is replaced by the locked value anyway. The caller puts that value into `values`.
   */
  locked: {
    type: Array,
    default: () => []
  },
  /**
   * The administrator's form instead: a lock switch beside every field, flipped in this object by
   * prop name, and no field ever disabled -- the value of a locked prop is exactly what is being set.
   */
  locks: {
    type: Object,
    default: null
  },
  /**
   * Whether a `file` field offers the file manager. Off in the administrator's form, which is about a
   * site that need not be the one being browsed -- the manager lists the site in front of the reader,
   * and a default picked from another site's files points at nothing. Off in a data room as well, whose
   * documents name files of the room and never the wiki's.
   */
  browse: {
    type: Boolean,
    default: true
  }
})

// STORES

const pageStore = usePageStore()

// I18N

const { t } = useI18n()

/** Whether this field's choices are `{ label, value }` objects rather than plain strings. */
function hasValueOptions(field) {
  return (field.options ?? []).some((option) => option !== null && typeof option === 'object')
}

/** A `file` field's check: `fileAddressProblem`, said in words. */
const rules = computed(() =>
  Object.fromEntries(
    props.fields.map((field) => [
      field.name,
      [
        (value) => {
          const problem = propValueProblem(field, value)
          return problem ? t(problem) : true
        }
      ]
    ])
  )
)

/** The browse button's name, which says what it picks. */
function browseLabel(field) {
  switch (field.type) {
    case 'page':
      return t('editor.blockPicker.browsePages')
    case 'folder':
      return t('editor.blockPicker.browseFolders')
    default:
      return t('editor.blockPicker.browseFiles')
  }
}

/**
 * The folder a `file` field's value points into, for the file manager to open on -- beside the file
 * being replaced. Null for anything that is not one of this wiki's files, which leaves the manager on
 * its own default (the folder last inserted from, or the page's).
 */
function folderOf(value) {
  const text = String(value ?? '').trim()
  if (!text.startsWith(FILES_PREFIX)) {
    return null
  }
  try {
    return decodeURIComponent(text.slice(FILES_PREFIX.length).split(/[?#]/)[0])
      .split('/')
      .slice(0, -1)
      .join('/')
  } catch {
    // -> A stray `%` that is not an escape: not a path this can say anything about
    return null
  }
}

/**
 * The file manager, stacked over this form, and its answer written into the field.
 *
 * A stacked dialog (`FilePickerDialog`) rather than the overlay the editors open: the block picker is
 * that overlay, and replacing it would lose the block and everything filled in on it. What comes back
 * is always a file the prop's `accept` takes: the picker refuses a page, or a file of another kind,
 * before it closes.
 */
function browseFor(field) {
  if (field.type === 'page' || field.type === 'folder') {
    browseTree(field)
    return
  }
  dialog({
    component: FilePickerDialog,
    componentProps: { folderPath: folderOf(props.values[field.name]), accept: field.accept ?? null }
  }).onOk((item) => {
    props.values[field.name] = assetUrl(item.folderPath, item.fileName)
  })
}

/**
 * The same for a `page` or `folder` prop: the path written without a leading slash -- empty for the
 * site root, which only a folder can be -- and, when the prop names a `localeProp`, the locale it was
 * picked in written there too, or emptied for one in the locale of the page being edited, so the
 * block goes on following its own page's locale. A locked locale is left as the administrator set it.
 *
 * The manager opens where the value already points -- beside the page, or in the folder -- in the
 * locale already named, so changing it starts from there. A value that is not a path says nothing
 * about where to start.
 */
function browseTree(field) {
  const value = String(props.values[field.name] ?? '')
  const current = propValueProblem(field, value) === null ? normalizePagePath(value) : ''
  const localeField = field.localeProp
    ? props.fields.find((other) => other.name === field.localeProp)
    : null
  let folderPath = null
  if (field.type === 'folder') {
    folderPath = value === '' || current ? current : null
  } else if (current) {
    folderPath = current.split('/').slice(0, -1).join('/')
  }
  dialog({
    component: FilePickerDialog,
    componentProps: {
      kind: field.type,
      folderPath,
      startLocale: localeField ? String(props.values[localeField.name] ?? '') || null : null
    }
  }).onOk((item) => {
    props.values[field.name] = item.folderPath
      ? `${item.folderPath}/${item.fileName}`
      : item.fileName
    if (localeField && !isLocked(localeField)) {
      props.values[localeField.name] = item.locale === pageStore.locale ? '' : item.locale
    }
  })
}

/** Whether an author may not change this field, which is never the case in the administrator's form. */
function isLocked(field) {
  return !props.locks && props.locked.includes(field.name)
}
</script>

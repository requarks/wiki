<template>
  <w-dialog v-model="dialogVisible" max-width="550px" persistent @hide="onDialogHide">
    <w-card style="min-width: min(450px, 90vw)">
      <w-card-section class="card-header">
        <w-icon :name="`img:/_assets/icons/` + ACTIONS[props.action].icon" size="sm" class="mr-2" />
        <span>{{ t(`admin.tags.${props.action}`) }}</span>
      </w-card-section>
      <w-card-section class="flex flex-col gap-4">
        <div class="text-body2">
          <i18n-t :keypath="messageKey" :plural="props.tag.usageCount" scope="global">
            <template #tag>
              <strong class="break-words">{{ props.tag.tag }}</strong>
            </template>
            <template #to>
              <strong class="break-words">{{ newName }}</strong>
            </template>
            <template #count>{{ props.tag.usageCount }}</template>
          </i18n-t>
        </div>
        <w-form v-if="props.action === `rename`" ref="renameForm" @submit="start">
          <w-input
            ref="iptName"
            v-model="state.name"
            dense
            :label="t(`admin.tags.newName`)"
            :hint="t(`admin.tags.newNameHint`)"
            :rules="nameValidation"
            :readonly="state.isRunning"
            lazy-rules="ondemand"
            @keyup:enter="start" />
        </w-form>
        <w-banner v-if="mergesInto" :class="WARNING_CLASS" dense>
          <i18n-t keypath="admin.tags.mergeWarn" scope="global">
            <template #tag>
              <strong class="break-words">{{ newName }}</strong>
            </template>
          </i18n-t>
        </w-banner>
        <w-banner v-for="block of references" :key="block.key" :class="WARNING_CLASS" dense>
          <div class="font-semibold">{{ block.title }}</div>
          <ul class="my-1 list-disc pl-5">
            <li v-for="(label, idx) of block.labels" :key="idx" class="break-words">{{ label }}</li>
          </ul>
          <div class="text-xs opacity-90">{{ block.hint }}</div>
        </w-banner>
        <div v-if="state.isRunning">
          <w-linear-progress
            size="10px"
            striped
            color="positive"
            :value="state.total > 0 ? state.done / state.total : 0"
            :aria-label="t(`admin.tags.${props.action}`)" />
          <div class="mt-1 text-caption text-grey-7 dark:text-grey-5" aria-live="polite">
            {{ t('admin.tags.progress', { done: state.done, total: state.total }) }}
          </div>
        </div>
        <div v-else class="text-caption text-grey-7 dark:text-grey-5">
          {{ t('admin.tags.historyHint') }}
        </div>
      </w-card-section>
      <w-card-actions class="card-actions">
        <w-space />
        <w-btn
          class="acrylic-btn"
          flat
          :label="state.isRunning ? t(`admin.tags.stop`) : t(`common.actions.cancel`)"
          color="cancel"
          padding="xs md"
          :disabled="state.isStopping"
          @click="cancel" />
        <w-btn
          unelevated
          :label="t(`admin.tags.${props.action}`)"
          :color="ACTIONS[props.action].color"
          padding="xs md"
          :loading="state.isRunning"
          @click="start" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { notify } from '@/composables/notify'
import { answered, apiErrorMessage } from '@/helpers/apiError'
import { isValidTag } from '@/helpers/tags'

/**
 * Rename, normalize or delete a tag on every page of a site, from the admin area's Tags screen.
 *
 * The server changes a batch of pages per request (`POST /sites/:siteId/tags/manage`), so this asks
 * again until none is left. Stopping takes effect between two batches, and leaves the tag on the pages
 * not reached; the same change asked for again finishes it.
 *
 * Answers `ok` once anything may have changed, a run that failed halfway included, for the list behind
 * it to be loaded again.
 */

// PROPS

const props = defineProps({
  siteId: {
    type: String,
    required: true
  },
  /** `rename`, `normalize` or `delete` */
  action: {
    type: String,
    required: true
  },
  /** The tag, as `GET /sites/:siteId/tags/manage` lists it */
  tag: {
    type: Object,
    required: true
  },
  /** The names of all the tags in use, to say when a rename is a merge */
  existingTags: {
    type: Array,
    default: () => []
  },
  /** What names tags without following a change to them, from the same listing */
  references: {
    type: Array,
    default: () => []
  }
})

// EMITS

defineEmits([...dialogComponentEmits])

// DIALOG

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent({
  autofocus: () => iptName.value
})

// I18N

const { t } = useI18n()

// CONSTANTS

const ACTIONS = {
  rename: { icon: 'fluent-rename.svg', color: 'primary' },
  normalize: { icon: 'fluent-tag.svg', color: 'primary' },
  delete: { icon: 'fluent-delete-bin.svg', color: 'negative' }
}

const WARNING_CLASS = 'bg-orange-1 text-orange-10 dark:bg-orange-9/30 dark:text-orange-2'

/** The string naming each kind of reference. */
const REFERENCE_KEYS = {
  pageRule: 'admin.tags.pageRuleReference',
  approvalRule: 'admin.tags.approvalRuleReference',
  banner: 'admin.tags.bannerReference',
  feedbackBoard: 'admin.tags.boardReference'
}

// DATA

const state = reactive({
  name: props.tag.tag,
  isRunning: false,
  isStopping: false,
  done: 0,
  total: 0
})

// REFS

const renameForm = ref(null)
const iptName = ref(null)

// VALIDATION RULES

const nameValidation = [
  (val) => isValidTag((val ?? '').trim()) || t('admin.tags.newNameInvalid'),
  (val) => val.trim() !== props.tag.tag || t('admin.tags.newNameSame')
]

// COMPUTED

/** What the tag will be called, or null when it is to be taken off. */
const newName = computed(() => {
  switch (props.action) {
    case 'rename':
      return (state.name ?? '').trim()
    case 'normalize':
      return props.tag.normalized
    default:
      return null
  }
})

const messageKey = computed(() =>
  props.action === 'normalize' && newName.value === null
    ? 'admin.tags.normalizeRemoveConfirm'
    : `admin.tags.${props.action}Confirm`
)

const mergesInto = computed(
  () =>
    Boolean(newName.value) &&
    newName.value !== props.tag.tag &&
    props.existingTags.includes(newName.value)
)

/**
 * The rules, banners and boards the change affects: the ones that stop matching the pages, and the ones that
 * start to. Neither when only the case changes, which they ignore.
 */
const references = computed(() => {
  const from = props.tag.tag.toLowerCase()
  const to = newName.value?.toLowerCase() ?? null
  if (from === to) {
    return []
  }
  return [
    {
      key: 'from',
      title: t('admin.tags.referencesTitle'),
      hint: t('admin.tags.referencesHint'),
      labels: labelsNaming(from)
    },
    {
      key: 'to',
      title: t('admin.tags.referencesNewTitle'),
      hint: t('admin.tags.referencesNewHint'),
      labels: to ? labelsNaming(to) : []
    }
  ].filter((block) => block.labels.length > 0)
})

// METHODS

function labelsNaming(tag) {
  return props.references
    .filter((reference) => reference.tags.some((name) => name.toLowerCase() === tag))
    .map((reference) =>
      t(REFERENCE_KEYS[reference.kind], { name: reference.name, group: reference.group ?? '' })
    )
}

function cancel() {
  if (state.isRunning) {
    state.isStopping = true
  } else {
    onDialogCancel()
  }
}

async function start() {
  if (state.isRunning) {
    return
  }
  if (props.action === 'rename' && !(await renameForm.value.validate(true))) {
    return
  }
  state.isRunning = true
  state.done = 0
  state.total = props.tag.usageCount

  const counts = { changed: 0, locked: 0, failed: 0 }
  const change = {
    action: props.action,
    tag: props.tag.tag,
    ...(props.action === 'rename' ? { to: newName.value } : {})
  }
  let runId
  let after
  try {
    do {
      const resp = await answered(
        API_CLIENT.post(`sites/${props.siteId}/tags/manage`, {
          json: { ...change, ...(runId ? { runId } : {}), ...(after ? { after } : {}) },
          // -> A batch stops itself after a few seconds, but not in the middle of a page
          timeout: 60000
        })
      )
      runId = resp.runId
      after = resp.next
      state.total = resp.total ?? state.total
      for (const key of Object.keys(counts)) {
        counts[key] += resp[key]
        state.done += resp[key]
      }
    } while (after && !state.isStopping)
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.tags.failed'),
      caption: apiErrorMessage(err)
    })
    state.isRunning = false
    state.isStopping = false
    // -> Refused outright, nothing has changed and the name may only need correcting
    if (runId) {
      onDialogOK()
    }
    return
  }

  const caption = [
    counts.locked > 0 ? t('admin.tags.pagesLocked', { count: counts.locked }, counts.locked) : '',
    counts.failed > 0 ? t('admin.tags.pagesFailed', { count: counts.failed }, counts.failed) : ''
  ]
    .filter(Boolean)
    .join(' ')
  const isPartial = Boolean(after) || caption.length > 0
  let message = t(`admin.tags.${props.action}Success`, { count: counts.changed }, counts.changed)
  if (after) {
    message = t('admin.tags.stopped', { count: counts.changed }, counts.changed)
  } else if (caption) {
    message = t('admin.tags.failed')
  }
  notify({ type: isPartial ? 'warning' : 'positive', message, ...(caption ? { caption } : {}) })
  onDialogOK()
}
</script>

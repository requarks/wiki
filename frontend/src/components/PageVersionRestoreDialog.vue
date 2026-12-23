<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card style="min-width: 420px; max-width: 520px">
      <w-card-section class="card-header">
        <w-icon name="la:history" size="sm" class="mr-2" />
        <span>{{ t('history.restore') }}</span>
      </w-card-section>
      <w-card-section>
        <div class="text-body2">
          <i18n-t keypath="history.restoreConfirm">
            <template #date>
              <strong>{{ date }}</strong>
            </template>
          </i18n-t>
        </div>
        <div class="text-caption text-grey mt-2">
          {{ t('history.versionId', { id: version.id }) }}
        </div>

        <div class="text-caption mt-4 mb-1 font-medium">{{ t('history.restoreParts') }}</div>
        <div v-if="state.live === null" class="py-2">
          <w-spinner size="20px" color="primary" />
        </div>
        <template v-else>
          <!--
            Every part is listed, the ones that cannot be restored included, each saying why not: a
            reader who came here to undo a script change should see that the scripts are covered,
            rather than wonder why there is no box for them.
          -->
          <div
            v-for="part of parts"
            :key="part.key"
            class="flex flex-wrap items-center gap-x-3 gap-y-0 py-1">
            <w-checkbox
              v-model="state.selected[part.key]"
              :label="part.label"
              :disable="!!part.unavailable"
              dense />
            <span v-if="part.unavailable" class="text-caption text-grey">{{
              part.unavailable
            }}</span>
          </div>
        </template>

        <div class="text-caption text-grey mt-4">{{ t('history.restoreConfirmHint') }}</div>
      </w-card-section>
      <w-card-actions class="card-actions">
        <w-space />
        <w-btn
          class="acrylic-btn"
          flat
          :label="t('common.actions.cancel')"
          color="cancel"
          padding="xs md"
          @click="onDialogCancel" />
        <w-btn
          unelevated
          :label="t('history.restore')"
          color="negative"
          padding="xs md"
          :disable="chosen === null"
          @click="restore" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { computed, onMounted, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { notify } from '@/composables/notify'
import { apiErrorMessage } from '@/helpers/apiError'
import { versionParts } from '@/helpers/pageVersions'

import { useSiteStore } from '@/stores/site'

/**
 * Asks which parts of a version to put back on its page: the content, the scripts, the CSS.
 *
 * Only asks; the caller does the restore, with `versionRestorePatch` and the parts this answers
 * `onOk` with -- `{ content, scripts, styles }`, true for each one to restore. The history overlay and
 * the version view both open it, and each renders the content its own way.
 *
 * It reads the live page and the reader's permissions at it itself, since neither caller has both to
 * hand: the version view is not the page, and the page's permissions there are the version screen's.
 * A part is offered only when the version would change it and the reader may write it.
 */

// PROPS

const props = defineProps({
  /** The version, WITH its `content` and `meta`. */
  version: {
    type: Object,
    required: true
  },
  /** The live page, which may have moved since the version was written. */
  pageId: {
    type: String,
    required: true
  },
  pagePath: {
    type: String,
    required: true
  },
  pageLocale: {
    type: String,
    required: true
  },
  /** When the version was written, formatted for the reader. */
  date: {
    type: String,
    required: true
  }
})

// EMITS

defineEmits([...dialogComponentEmits])

// DIALOG

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent()

// STORES

const siteStore = useSiteStore()

// I18N

const { t } = useI18n()

// DATA

const state = reactive({
  /** The live page's value for each part, as `versionParts` shapes a version's. Null while loading. */
  live: null,
  /** The page permissions the reader holds at the page. */
  permissions: [],
  selected: {
    content: false,
    scripts: false,
    styles: false
  }
})

// COMPUTED

/** The parts, each with why it cannot be restored when it cannot. */
const parts = computed(() => {
  const now = state.live
  if (now === null) {
    return []
  }
  const was = versionParts(props.version)
  /** Why a part is not offered, or null when it is. */
  const unavailable = (same, permission, recorded = true) => {
    if (!recorded) {
      return t('history.restoreNotRecorded')
    }
    if (same) {
      return t('history.restoreUnchanged')
    }
    if (permission && !state.permissions.includes(permission)) {
      return t('history.restoreNotAllowed')
    }
    return null
  }
  return [
    {
      key: 'content',
      label: t('history.restoreContent'),
      unavailable: unavailable(was.content === now.content)
    },
    {
      key: 'scripts',
      label: t('history.restoreScripts'),
      unavailable: unavailable(
        was.scriptJsLoad === now.scriptJsLoad && was.scriptJsUnload === now.scriptJsUnload,
        'write:scripts',
        was.scriptJsLoad !== null
      )
    },
    {
      key: 'styles',
      label: t('history.restoreStyles'),
      unavailable: unavailable(
        was.scriptCss === now.scriptCss,
        'write:styles',
        was.scriptCss !== null
      )
    }
  ]
})

/** What Restore will restore, or null when that is nothing. */
const chosen = computed(() => {
  const result = {}
  for (const part of parts.value) {
    result[part.key] = !part.unavailable && state.selected[part.key]
  }
  return Object.values(result).some(Boolean) ? result : null
})

// METHODS

function restore() {
  if (chosen.value) {
    onDialogOK(chosen.value)
  }
}

// MOUNTED

onMounted(async () => {
  try {
    const [page, permissions] = await Promise.all([
      API_CLIENT.get(`sites/${siteStore.id}/pages/${props.pageId}`, {
        searchParams: { withContent: true }
      }).json(),
      API_CLIENT.post(`sites/${siteStore.id}/pages/userPermissions`, {
        json: { path: props.pagePath, locale: props.pageLocale }
      }).json()
    ])
    state.permissions = permissions
    state.live = {
      content: page.content ?? '',
      scriptJsLoad: page.scriptJsLoad,
      scriptJsUnload: page.scriptJsUnload,
      scriptCss: page.scriptCss
    }
    /*
      The content starts ticked, as a restore was the content alone before the other two were
      offered. The scripts and the CSS start clear, so that restoring a version for its text does not
      also undo a script fix made since without the reader having chosen it.
    */
    state.selected.content = !parts.value[0].unavailable
  } catch (err) {
    notify({ type: 'negative', message: t('history.loadFailed'), caption: apiErrorMessage(err) })
    onDialogCancel()
  }
})
</script>

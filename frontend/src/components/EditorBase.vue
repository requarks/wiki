<template>
  <div class="editor-base">
    <w-scroll-area style="height: 100%">
      <div class="editor-base-form">
        <w-card class="pb-2">
          <w-card-header>{{ t('editor.base.title') }}</w-card-header>
          <!-- Title -->
          <w-item>
            <blueprint-icon icon="new-document" />
            <w-item-section>
              <w-item-label>{{ t('editor.base.pageTitle') }}</w-item-label>
              <w-item-label caption>{{ t('editor.base.pageTitleHint') }}</w-item-label>
            </w-item-section>
            <w-item-section>
              <w-input
                dense
                hide-bottom-space
                :model-value="pageStore.title"
                :aria-label="t(`editor.base.pageTitle`)"
                @update:model-value="setTitle" />
            </w-item-section>
          </w-item>
          <!-- Copying another base's records, for a duplicate or a template -->
          <template v-if="pageStore.baseCopyFrom">
            <w-separator class="my-2" inset />
            <w-item>
              <blueprint-icon icon="copy" />
              <w-item-section>
                <w-item-label>{{ t('editor.base.copyRecords') }}</w-item-label>
                <w-item-label caption>{{ t('editor.base.copyRecordsHint') }}</w-item-label>
              </w-item-section>
              <w-item-section side>
                <w-toggle
                  :model-value="pageStore.baseCopyFrom.withRecords"
                  :aria-label="t(`editor.base.copyRecords`)"
                  @update:model-value="setCopyRecords" />
              </w-item-section>
            </w-item>
          </template>
        </w-card>
        <div class="editor-base-summary">
          <w-icon name="la:info-circle" />
          <div class="pl-3">
            {{
              pageStore.baseCopyFrom ? t('editor.base.summaryCopy') : t('editor.base.summaryNew')
            }}
          </div>
        </div>
      </div>
    </w-scroll-area>
  </div>
</template>

<script setup>
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useEditorStore } from '@/stores/editor'
import { usePageStore } from '@/stores/page'

/**
 * The `base` editor, which only ever creates one: a base's page, not its tables.
 *
 * A base is edited where it is read — tables, fields, records and views on the page itself, live,
 * with no save (`PageBase.vue`) — and its page settings in the properties panel over it
 * (`BasePageHeader.vue`). `pageEdit` refuses to open an editor on an existing base. So this is what a
 * NEW base needs before it exists: its title, and for one created as a copy of another (a duplicate,
 * a template), whether the records come too. The page's other properties are the properties
 * panel's, as on every page.
 *
 * Its content is always `{}`; the server keeps it that way (`normalizeBaseContent`).
 */

const editorStore = useEditorStore()
const pageStore = usePageStore()

const { t } = useI18n()

// -> The content is the same for every base, and seeding it is not an edit
watch(
  () => pageStore.content,
  (content) => {
    if (content !== '{}') {
      pageStore.content = '{}'
    }
  },
  { immediate: true }
)

function touch() {
  editorStore.lastChangeTimestamp = Temporal.Now.instant()
}

function setTitle(title) {
  pageStore.title = title
  touch()
}

function setCopyRecords(withRecords) {
  pageStore.baseCopyFrom = { ...pageStore.baseCopyFrom, withRecords }
}
</script>

<style lang="scss">
.editor-base {
  height: 100%;

  @at-root .body--light & {
    background-color: $grey-3;
  }
  @at-root .body--dark & {
    background-color: $dark-6;
  }

  &-form {
    max-width: calc(#{$content-centered-max-width} + 32px);
    margin: 0 auto;
    padding: 24px 16px 48px;
  }

  &-summary {
    display: flex;
    align-items: flex-start;
    margin-top: 16px;
    padding: 12px 16px;
    border-radius: 4px;
    background-color: rgba(25, 118, 210, 0.1);
    color: $blue-9;
    font-size: 0.8rem;
    line-height: 1.4;

    @at-root .body--dark & {
      color: $blue-3;
    }
  }
}
</style>

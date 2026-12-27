<template>
  <dl class="data-room-details">
    <template v-for="row of rows" :key="row.label">
      <dt>{{ row.label }}</dt>
      <dd :class="{ 'font-robotomono': row.mono }">
        {{ row.value }}
        <w-badge v-if="row.isAi && siteStore.showAiBadge" class="ml-1" color="purple" rounded>
          {{ t('common.page.aiBadge') }}
          <w-tooltip>{{ t('dataRoom.assistants.badgeHint') }}</w-tooltip>
        </w-badge>
      </dd>
    </template>
  </dl>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { filesize } from 'filesize'

import { personName } from '@/helpers/dataRoomFiles'

import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

/** What there is to know about a file of a data room without opening it. */

const props = defineProps({
  file: {
    type: Object,
    required: true
  }
})

const siteStore = useSiteStore()
const userStore = useUserStore()

const { t } = useI18n()

const rows = computed(() => {
  const { file } = props
  return [
    { label: t('dataRoom.file.name'), value: file.name },
    { label: t('dataRoom.file.type'), value: file.mimeType },
    { label: t('dataRoom.file.size'), value: filesize(file.size, { standard: 'jedec' }) },
    {
      label: t('dataRoom.file.added'),
      value: t('dataRoom.file.byAt', {
        name: personName(file.addedBy),
        date: userStore.formatDateTime(t, file.createdAt)
      }),
      isAi: file.addedBy.via === 'mcp'
    },
    ...(file.updatedAt === file.createdAt
      ? []
      : [
          {
            label: t('dataRoom.file.changed'),
            value: t('dataRoom.file.byAt', {
              name: personName(file.changedBy),
              date: userStore.formatDateTime(t, file.updatedAt)
            }),
            isAi: file.changedBy.via === 'mcp'
          }
        ]),
    // -> For telling whoever sent it, by some other way, that this is the file they meant
    ...(file.sha256 ? [{ label: 'SHA-256', value: file.sha256, mono: true }] : [])
  ]
})
</script>

<style scoped lang="scss">
.data-room-details {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 0.5rem 1.25rem;
  margin: 0;
  font-size: 0.875rem;
  text-align: start;

  dt {
    opacity: 0.6;
  }

  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
}
</style>

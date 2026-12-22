<template>
  <w-avatar
    :size="size"
    class="record-user-avatar"
    :style="{ backgroundColor: collabUserColor(id) }">
    <img v-if="source.users[id]?.hasAvatar" :src="`/_user/${id}/avatar`" alt="" />
    <template v-else>{{ initials }}</template>
  </w-avatar>
</template>

<script setup>
import { computed } from 'vue'

import { collabUserColor } from '@/composables/collab'
import { useRecordSource } from '@/composables/recordSource'

/**
 * A user named in a base record, as their avatar: the picture they uploaded, or their initials on
 * the colour they are given in a live session. Shared by a user cell (`RecordCell.vue`) and the
 * record panel's author lines, so a person looks the same in both.
 */

const props = defineProps({
  id: {
    type: String,
    required: true
  },
  size: {
    type: String,
    default: '18px'
  }
})

const source = useRecordSource()

const initials = computed(
  () =>
    (source.users[props.id]?.name ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?'
)
</script>

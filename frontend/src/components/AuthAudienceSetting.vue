<template>
  <w-item>
    <blueprint-icon class="self-start" :icon="props.icon" />
    <w-item-section class="self-start">
      <w-item-label>{{ props.label }}</w-item-label>
      <w-item-label caption>{{ props.hint }}</w-item-label>
    </w-item-section>
    <w-item-section>
      <w-select
        :model-value="props.modelValue.mode"
        :options="modes"
        emit-value
        map-options
        dense
        options-dense
        hide-bottom-space
        :aria-label="props.label"
        @update:model-value="setMode" />
      <template v-if="isAboutGroups">
        <w-select
          class="mt-2"
          :model-value="props.modelValue.groups"
          :options="props.groups"
          multiple
          map-options
          emit-value
          option-value="id"
          option-label="name"
          dense
          options-dense
          hide-bottom-space
          :aria-label="groupsLabel"
          :loading="props.loadingGroups"
          @update:model-value="setGroups" />
        <div v-if="props.modelValue.groups.length < 1" class="mt-1 text-caption text-deep-orange">
          {{
            props.modelValue.mode === `ONLY`
              ? t('admin.auth.audienceOnlyEmpty')
              : t('admin.auth.audienceExceptEmpty')
          }}
        </div>
      </template>
    </w-item-section>
  </w-item>
</template>

<script setup>
/**
 * One of the instance-wide authentication settings that are each for everybody, for some groups or
 * for nobody — see `backend/helpers/authAudience.ts`.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps({
  /** `{ mode, groups }` */
  modelValue: {
    type: Object,
    required: true
  },
  icon: {
    type: String,
    required: true
  },
  label: {
    type: String,
    required: true
  },
  hint: {
    type: String,
    required: true
  },
  /** The groups to choose from, as `{ id, name }`. */
  groups: {
    type: Array,
    required: true
  },
  loadingGroups: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['update:modelValue'])

const { t } = useI18n()

const modes = computed(() => [
  { value: 'ALL', label: t('admin.auth.audienceAll') },
  { value: 'ONLY', label: t('admin.auth.audienceOnly') },
  { value: 'EXCEPT', label: t('admin.auth.audienceExcept') },
  { value: 'NONE', label: t('admin.auth.audienceNone') }
])

const isAboutGroups = computed(() => ['ONLY', 'EXCEPT'].includes(props.modelValue.mode))

// -> For screen readers alone: a visible label would have the row's icon line up with this field
const groupsLabel = computed(
  () => `${props.label}: ${modes.value.find((m) => m.value === props.modelValue.mode)?.label}`
)

/*
  The list is emptied when the choice turns from one of these two into the other: the groups picked as
  the only ones allowed are the last ones anybody means to leave out.
*/
function setMode(mode) {
  const { modelValue } = props
  emit('update:modelValue', { mode, groups: mode === modelValue.mode ? modelValue.groups : [] })
}

function setGroups(groups) {
  emit('update:modelValue', { ...props.modelValue, groups: groups ?? [] })
}
</script>

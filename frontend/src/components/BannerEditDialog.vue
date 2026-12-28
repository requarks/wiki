<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card style="width: 650px; max-width: 90vw">
      <w-card-section class="card-header">
        <w-icon name="img:/_assets/icons/fluent-banner.svg" size="sm" class="mr-2" />
        <span>{{ isEdit ? t('admin.banners.editBanner') : t('admin.banners.newBanner') }}</span>
      </w-card-section>
      <w-form ref="bannerForm" class="py-2" @submit="save">
        <w-item>
          <blueprint-icon icon="rename" />
          <w-item-section>
            <w-input
              ref="iptTitle"
              v-model="state.title"
              dense
              :rules="titleValidation"
              hide-bottom-space
              :label="t(`admin.banners.bannerTitle`)"
              lazy-rules="ondemand" />
          </w-item-section>
        </w-item>
        <w-item>
          <blueprint-icon icon="markdown" top />
          <w-item-section>
            <w-input
              v-model="state.description"
              type="textarea"
              rows="3"
              autogrow
              dense
              :label="t(`admin.banners.description`)"
              :hint="t(`admin.banners.descriptionHint`)" />
          </w-item-section>
        </w-item>
        <w-item>
          <blueprint-icon icon="small-icons" />
          <w-item-section>
            <w-input v-model="state.icon" dense :label="t(`admin.banners.icon`)">
              <template #append>
                <w-field-cap icon="la:icons" :aria-label="t(`iconPicker.open`)">
                  <w-tooltip>{{ t('iconPicker.open') }}</w-tooltip>
                  <w-menu content-class="shadow-7" anchor="bottom right" self="top right">
                    <icon-picker-dialog
                      v-model="state.icon"
                      :browse="props.siteId === siteStore.id" />
                  </w-menu>
                </w-field-cap>
              </template>
            </w-input>
          </w-item-section>
        </w-item>
        <w-item>
          <blueprint-icon icon="fill-color" />
          <w-item-section>
            <w-select
              v-model="state.color"
              :options="colorOptions"
              :label="t(`admin.banners.color`)"
              emit-value
              map-options
              options-dense
              dense>
              <template #prepend>
                <span
                  class="size-4 shrink-0 rounded-full"
                  :class="PAGE_ICON_COLORS[state.color]?.swatch" />
              </template>
              <template #option="{ opt }">
                <span class="flex flex-nowrap items-center gap-2">
                  <span class="size-3 shrink-0 rounded-full" :class="opt.swatch" />
                  <span class="truncate">{{ opt.label }}</span>
                </span>
              </template>
            </w-select>
          </w-item-section>
        </w-item>
        <w-item>
          <blueprint-icon icon="tags" />
          <w-item-section>
            <w-select
              v-model="state.tags"
              :options="tagOptions"
              :label="t(`admin.banners.tags`)"
              :placeholder="t(`admin.banners.tagsPlaceholder`)"
              :hint="t(`admin.banners.tagsHint`)"
              :rules="tagsValidation"
              lazy-rules="ondemand"
              dense
              options-dense
              use-input
              use-chips
              create
              multiple
              hide-dropdown-icon
              @create="createTag" />
          </w-item-section>
        </w-item>
        <w-separator class="my-2" inset />
        <div class="px-4 pb-2">
          <div class="mb-2 text-caption text-grey">{{ t('admin.banners.preview') }}</div>
          <page-banner :banner="preview" />
        </div>
      </w-form>
      <w-card-actions class="card-actions">
        <w-space />
        <w-btn
          class="acrylic-btn"
          flat
          :label="t(`common.actions.cancel`)"
          color="cancel"
          padding="xs md"
          @click="onDialogCancel" />
        <w-btn
          unelevated
          :label="isEdit ? t(`common.actions.save`) : t(`common.actions.create`)"
          color="primary"
          padding="xs md"
          :loading="state.isLoading"
          @click="save" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { computed, onMounted, reactive, ref } from 'vue'

import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { notify } from '@/composables/notify'
import { apiErrorMessage } from '@/helpers/apiError'
import { PAGE_ICON_COLORS } from '@/helpers/pageIconColors'
import { parseTypedTags } from '@/helpers/tags'
import { useSiteStore } from '@/stores/site'

import IconPickerDialog from '@/components/IconPickerDialog.vue'
import PageBanner from '@/components/PageBanner.vue'

// PROPS

const props = defineProps({
  siteId: {
    type: String,
    required: true
  },
  /** The banner being edited, or null to create one. */
  banner: {
    type: Object,
    default: null
  }
})

// EMITS

defineEmits([...dialogComponentEmits])

// DIALOG

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent({
  autofocus: () => iptTitle.value
})

// STORES

const siteStore = useSiteStore()

// I18N

const { t } = useI18n()

// DATA

const state = reactive({
  title: props.banner?.title ?? '',
  description: props.banner?.description ?? '',
  icon: props.banner ? props.banner.icon : 'la:info-circle',
  color: props.banner?.color ?? 'blue',
  tags: [...(props.banner?.tags ?? [])],
  /** The tags in use on the site, offered as suggestions. */
  siteTags: [],
  isLoading: false
})

// REFS

const bannerForm = ref(null)
const iptTitle = ref(null)

// COMPUTED

const isEdit = computed(() => Boolean(props.banner))

const colorOptions = computed(() =>
  Object.entries(PAGE_ICON_COLORS).map(([key, color]) => ({
    label: t(`editor.props.iconColors.${key}`),
    value: key,
    swatch: color.swatch
  }))
)

/** With the ones already picked, which may be on no page yet. */
const tagOptions = computed(() =>
  [...new Set([...state.siteTags, ...state.tags])].sort((a, b) => a.localeCompare(b))
)

const preview = computed(() => ({
  title: state.title.trim() || t('admin.banners.bannerTitle'),
  description: state.description,
  icon: state.icon,
  color: state.color
}))

// VALIDATION RULES

const titleValidation = [(val) => (val ?? '').trim().length > 0 || t('admin.banners.titleRequired')]

const tagsValidation = [(val) => (val ?? []).length > 0 || t('admin.banners.tagsRequired')]

// METHODS

/** Tags typed in, one or several at once, separated as the page's own tag field separates them. */
function createTag(val) {
  const { valid, invalid } = parseTypedTags(val)
  if (invalid.length > 0) {
    notify({
      type: 'negative',
      message: t('editor.props.tagInvalid', { tags: invalid.join(', ') })
    })
  }
  state.tags = [...new Set([...state.tags, ...valid])]
}

async function save() {
  if (state.isLoading) {
    return
  }
  state.isLoading = true
  try {
    const isFormValid = await bannerForm.value.validate(true)
    if (!isFormValid) {
      throw new Error(t('admin.banners.formInvalid'))
    }

    const json = {
      title: state.title.trim(),
      description: state.description.trim(),
      icon: (state.icon ?? '').trim(),
      color: state.color,
      tags: state.tags
    }
    const resp = isEdit.value
      ? await API_CLIENT.put(`sites/${props.siteId}/banners/${props.banner.id}`, { json }).json()
      : await API_CLIENT.post(`sites/${props.siteId}/banners`, { json }).json()
    if (!resp?.ok) {
      throw new Error(resp?.message || 'An unexpected error occured.')
    }

    notify({
      type: 'positive',
      message: isEdit.value ? t('admin.banners.updateSuccess') : t('admin.banners.createSuccess')
    })
    onDialogOK(resp.banner)
  } catch (err) {
    notify({
      type: 'negative',
      message: apiErrorMessage(err)
    })
  }
  state.isLoading = false
}

// MOUNTED

onMounted(async () => {
  // -> Suggestions only: without them the field still takes whatever is typed. The admin list, since
  //    the site being administered need not be the one being browsed, and a tag may only be on pages
  //    this administrator cannot read
  try {
    const resp = await API_CLIENT.get(`sites/${props.siteId}/tags/manage`).json()
    state.siteTags = (resp?.tags ?? []).map((entry) => entry.tag)
  } catch (err) {
    console.warn(err)
  }
})
</script>

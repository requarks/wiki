<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card class="flex min-h-0 flex-col" style="width: 680px; max-width: calc(100vw - 32px)">
      <w-card-section class="card-header flex-none">
        <w-icon name="img:/_assets/icons/fluent-people.svg" size="sm" class="mr-2" />
        <span class="truncate">{{ t('dataRoom.share.title', { name: dataRoomStore.name }) }}</span>
      </w-card-section>
      <div v-if="!state.isLoaded" class="p-12 text-center">
        <w-spinner color="primary" size="32px" />
      </div>
      <template v-else>
        <w-tabs v-model="state.tab" class="m-2 flex-none" no-caps inline-label>
          <w-tab name="internal" icon="la:user-circle" :label="t(`dataRoom.share.internal`)" />
          <w-tab name="external" icon="la:link" :label="t(`dataRoom.share.external`)">
            <!-- -> Removing a manager is done on the other tab, where this would go unnoticed -->
            <w-icon
              v-if="state.passes.some(isLeftBehind)"
              name="la:exclamation-triangle"
              size="xs"
              class="text-orange-9" />
          </w-tab>
        </w-tabs>
        <w-separator class="flex-none" />
        <!-- -> A least height, so that the dialog does not jump from one tab to the other -->
        <div class="min-h-0 flex-1 overflow-y-auto">
          <div style="min-height: 340px">
            <template v-if="state.tab === `internal`">
              <w-card-section class="pb-0">
                <div class="text-caption opacity-60">{{ t('dataRoom.share.membersHint') }}</div>
                <div v-if="mayLookUp" class="mt-3 flex flex-wrap items-end gap-2 sm:flex-nowrap">
                  <w-select
                    class="min-w-0 flex-1"
                    :model-value="null"
                    :options="state.found"
                    :label="searchLabel"
                    :no-options-label="t(`dataRoom.share.noneFound`)"
                    :loading="state.searching > 0"
                    option-value="id"
                    option-label="name"
                    use-input
                    remote-filter
                    dense
                    hide-bottom-space
                    @filter="search"
                    @update:model-value="addMember">
                    <template #option="{ opt }">
                      <span class="flex flex-nowrap items-center gap-2">
                        <w-avatar v-if="opt.hasAvatar" size="sm">
                          <img :src="`/_user/${opt.id}/avatar`" alt="" />
                        </w-avatar>
                        <w-icon
                          v-else
                          :name="KIND_ICONS[opt.kind]"
                          size="20px"
                          class="opacity-60" />
                        <span class="truncate">{{ opt.name }}</span>
                        <span v-if="opt.handle" class="text-caption opacity-60"
                          >@{{ opt.handle }}</span
                        >
                      </span>
                    </template>
                  </w-select>
                  <w-select
                    v-model="state.newRole"
                    style="width: 130px"
                    :options="roleOptions(`user`)"
                    :aria-label="t(`dataRoom.share.role`)"
                    emit-value
                    map-options
                    options-dense
                    dense
                    hide-bottom-space />
                </div>
                <div v-else class="text-caption mt-3 text-orange-9">
                  {{ t('dataRoom.share.noLookup') }}
                </div>
              </w-card-section>
              <w-list dense class="px-1 pt-5 pb-2">
                <w-item v-for="member of state.members" :key="member.id">
                  <w-item-section avatar class="!min-w-0 !pr-3">
                    <w-avatar v-if="member.hasAvatar" size="28px">
                      <img :src="`/_user/${member.id}/avatar`" alt="" />
                    </w-avatar>
                    <w-icon v-else :name="KIND_ICONS[member.kind]" size="24px" class="opacity-60" />
                  </w-item-section>
                  <w-item-section>
                    <w-item-label>
                      {{ member.name }}
                      <span v-if="member.id === userStore.id" class="opacity-60">{{
                        t('dataRoom.share.you')
                      }}</span>
                    </w-item-label>
                    <w-item-label v-if="warningFor(member)" caption class="text-orange-9">{{
                      warningFor(member)
                    }}</w-item-label>
                  </w-item-section>
                  <w-item-section side>
                    <div class="flex flex-nowrap items-center gap-1">
                      <w-select
                        style="width: 130px"
                        :model-value="member.role"
                        :options="roleOptions(member.kind)"
                        :aria-label="t(`dataRoom.share.roleOf`, { name: member.name })"
                        :disabled="isLastManager(member)"
                        emit-value
                        map-options
                        options-dense
                        dense
                        hide-bottom-space
                        @update:model-value="setRole(member, $event)" />
                      <w-btn
                        flat
                        round
                        dense
                        size="sm"
                        icon="la:times"
                        :disabled="isLastManager(member)"
                        :aria-label="t(`dataRoom.share.removeMember`, { name: member.name })"
                        @click="removeMember(member)" />
                    </div>
                  </w-item-section>
                </w-item>
              </w-list>
              <w-card-section v-if="managers.length < 2" class="pt-2">
                <w-banner dense class="data-room-warning">
                  <template #avatar>
                    <w-icon
                      name="la:exclamation-triangle"
                      size="sm"
                      class="data-room-warning-icon" />
                  </template>
                  {{ t('dataRoom.share.addManager') }}
                </w-banner>
              </w-card-section>
            </template>
            <template v-else>
              <w-card-section class="pb-2">
                <div class="text-caption opacity-60">{{ t('dataRoom.share.passesHint') }}</div>
              </w-card-section>
              <!-- -> Shown once: only a hash of it is stored -->
              <w-card-section v-if="state.made" class="pt-0">
                <div class="data-room-made">
                  <div class="text-subtitle2">
                    {{ t('dataRoom.share.linkMade', { label: state.made.label }) }}
                  </div>
                  <div class="text-caption">
                    {{
                      state.made.password
                        ? t('dataRoom.share.shownOncePassword')
                        : t('dataRoom.share.shownOnce')
                    }}
                  </div>
                  <div
                    v-for="line of madeLines"
                    :key="line.label"
                    class="mt-3 flex items-end gap-2">
                    <w-input
                      class="min-w-0 flex-1"
                      :model-value="line.value"
                      :label="line.label"
                      readonly
                      dense
                      hide-bottom-space />
                    <w-btn
                      class="acrylic-btn"
                      flat
                      icon="la:copy"
                      :color="acrylicPrimary"
                      :label="t(`common.actions.copy`)"
                      @click="copy(line.value)" />
                  </div>
                </div>
              </w-card-section>
              <w-list v-if="state.passes.length > 0" dense class="px-1 pb-2">
                <w-item v-for="pass of state.passes" :key="pass.id">
                  <w-item-section avatar class="!min-w-0 !pr-3">
                    <w-icon
                      :name="pass.hasPassword ? `la:key` : `la:link`"
                      size="24px"
                      class="opacity-60" />
                  </w-item-section>
                  <w-item-section>
                    <w-item-label>{{ pass.label }}</w-item-label>
                    <w-item-label caption>{{ passSummary(pass) }}</w-item-label>
                    <w-item-label v-if="isLeftBehind(pass)" caption class="text-orange-9">{{
                      t('dataRoom.share.passLeftBehind')
                    }}</w-item-label>
                  </w-item-section>
                  <w-item-section side>
                    <w-btn
                      class="acrylic-btn"
                      flat
                      no-caps
                      size="sm"
                      color="negative"
                      :label="t(`dataRoom.share.revoke`)"
                      @click="revoke(pass)" />
                  </w-item-section>
                </w-item>
              </w-list>
              <w-card-section v-if="!state.newPass" class="pt-2">
                <w-btn
                  class="acrylic-btn"
                  flat
                  no-caps
                  icon="la:link"
                  :color="acrylicPrimary"
                  :label="t(`dataRoom.share.newLink`)"
                  @click="startPass" />
              </w-card-section>
              <w-card-section v-else class="pt-2">
                <w-form ref="passForm" class="data-room-new-pass" @submit="createPass">
                  <w-input
                    ref="passLabel"
                    v-model="state.newPass.label"
                    dense
                    no-autofill
                    :label="t(`dataRoom.share.passLabel`)"
                    :hint="t(`dataRoom.share.passLabelHint`)"
                    :rules="[
                      (val) => val.trim().length > 0 || t(`dataRoom.share.passLabelMissing`)
                    ]"
                    lazy-rules="ondemand" />
                  <div class="mt-3 flex flex-wrap gap-3 sm:flex-nowrap">
                    <w-select
                      v-model="state.newPass.role"
                      class="flex-1"
                      :options="roleOptions(`pass`)"
                      :label="t(`dataRoom.share.role`)"
                      emit-value
                      map-options
                      options-dense
                      dense
                      hide-bottom-space />
                    <w-select
                      v-model="state.newPass.days"
                      class="flex-1"
                      :options="passLifetimes"
                      :label="t(`dataRoom.share.passExpiry`)"
                      emit-value
                      map-options
                      options-dense
                      dense
                      hide-bottom-space />
                  </div>
                  <w-checkbox
                    v-model="state.newPass.withPassword"
                    class="mt-3"
                    color="primary"
                    :label="t(`dataRoom.share.withPassword`)" />
                  <div class="text-caption ps-7 opacity-60">
                    {{ t('dataRoom.share.withPasswordHint') }}
                  </div>
                  <w-input
                    v-if="state.newPass.withPassword"
                    v-model="state.newPass.password"
                    class="mt-3"
                    dense
                    no-autofill
                    :label="t(`dataRoom.share.password`)"
                    :hint="t(`dataRoom.share.passwordHint`)"
                    :rules="[
                      (val) =>
                        !val ||
                        val.length >= MIN_PASSWORD_LENGTH ||
                        t(`dataRoom.share.passwordTooShort`)
                    ]"
                    lazy-rules="ondemand" />
                  <div class="mt-3 flex justify-end gap-2">
                    <w-btn
                      class="acrylic-btn"
                      flat
                      color="cancel"
                      padding="xs md"
                      :label="t(`common.actions.cancel`)"
                      @click="state.newPass = null" />
                    <w-btn
                      unelevated
                      color="primary"
                      padding="xs md"
                      :label="t(`common.actions.create`)"
                      type="submit" />
                  </div>
                </w-form>
              </w-card-section>
            </template>
          </div>
        </div>
      </template>
      <w-card-actions class="card-actions flex-none">
        <w-btn
          class="acrylic-btn"
          flat
          no-caps
          icon="la:copy"
          :color="acrylicPrimary"
          :label="t(`dataRoom.share.copyUrl`)"
          @click="copy(roomAddress)">
          <w-tooltip>{{ t('dataRoom.share.copyUrlHint') }}</w-tooltip>
        </w-btn>
        <w-space />
        <w-btn
          unelevated
          :label="t(`common.actions.close`)"
          color="primary"
          padding="xs md"
          @click="onDialogCancel" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { debounce } from 'es-toolkit/function'

import { useAttempt } from '@/composables/dataRoom'
import { useDark } from '@/composables/dark'
import { confirm, dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { notify } from '@/composables/notify'
import { answered, apiErrorMessage } from '@/helpers/apiError'
import { copyToClipboard } from '@/helpers/clipboard'

import { useDataRoomStore } from '@/stores/dataRoom'
import { useDataRoomAccessStore } from '@/stores/dataRoomAccess'
import { useUserStore } from '@/stores/user'

/**
 * Who may enter the open data room: its members, and the links made for people outside.
 * For its managers.
 *
 * Every change is made as it is chosen, there being nothing to save at the end: revoking somebody
 * should not wait for a button at the bottom.
 */

defineEmits(dialogComponentEmits)

const { dialogVisible, onDialogHide, onDialogCancel } = useDialogComponent()

/** Mirrors `MIN_PASS_PASSWORD_LENGTH` in the backend's `models/dataRooms.ts`. */
const MIN_PASSWORD_LENGTH = 12

const KIND_ICONS = { user: 'la:user-circle', group: 'la:users' }

// STORES

const accessStore = useDataRoomAccessStore()
const dataRoomStore = useDataRoomStore()
const userStore = useUserStore()

// I18N

const { t } = useI18n()

// COMPOSABLES

const dark = useDark()

// DATA

const attempt = useAttempt()

const state = reactive({
  isLoaded: false,
  tab: 'internal',
  members: [],
  passes: [],
  found: [],
  searching: 0,
  newRole: 'editor',
  /** The link being made: `{ label, role, days, withPassword, password }`. */
  newPass: null,
  /** The one just made, with the secret and the password nothing will show again. */
  made: null
})

const passForm = ref(null)
const passLabel = ref(null)

// COMPUTED

const roomAddress = `${window.location.origin}/p/${dataRoomStore.key}`

/** The brand blue is too dim on a dark surface: see `--color-primary-light`. */
const acrylicPrimary = computed(() => (dark.isActive ? 'primary-light' : 'primary'))

const mayLookUp = computed(() => accessStore.canListUsers || accessStore.canListGroups)

const searchLabel = computed(() => {
  if (!accessStore.canListGroups) {
    return t('dataRoom.share.addUsers')
  }
  return accessStore.canListUsers ? t('dataRoom.share.add') : t('dataRoom.share.addGroups')
})

const managers = computed(() => state.members.filter((member) => member.role === 'manager'))

const madeLines = computed(() => [
  { label: t('dataRoom.share.link'), value: `${roomAddress}#${state.made.secret}` },
  ...(state.made.password
    ? [{ label: t('dataRoom.share.password'), value: state.made.password }]
    : [])
])

const passLifetimes = computed(() => [
  { value: null, label: t('dataRoom.share.passNoExpiry') },
  ...[1, 7, 30].map((days) => ({ value: days, label: t('dataRoom.share.passDays', days) }))
])

// METHODS

/** A group cannot manage a room, and neither can whoever comes in with a pass. */
function roleOptions(kind) {
  return ['viewer', 'editor', ...(kind === 'user' ? ['manager'] : [])].map((role) => ({
    value: role,
    label: t(`dataRoom.role.${role}`)
  }))
}

function isLastManager(member) {
  return member.role === 'manager' && managers.value.length < 2
}

/** What to know about letting a group in, said on the group itself for as long as it is there. */
function warningFor(member) {
  if (member.kind !== 'group') {
    return null
  }
  return member.isEverybody ? t('dataRoom.share.warnEverybody') : t('dataRoom.share.warnGroup')
}

/** Made by somebody who does not manage the room any more, and who still knows how to come in. */
function isLeftBehind(pass) {
  return !managers.value.some((member) => member.id === pass.creatorId)
}

function passSummary(pass) {
  const parts = [t(`dataRoom.role.${pass.role}`)]
  if (pass.hasPassword) {
    parts.push(t('dataRoom.share.hasPassword'))
  }
  if (pass.expiresAt) {
    parts.push(t('dataRoom.share.passExpires', { when: userStore.formatDate(pass.expiresAt) }))
  }
  parts.push(
    pass.guests.length > 0
      ? t('dataRoom.share.usedBy', {
          names: [...new Set(pass.guests.map((guest) => guest.name))].join(', ')
        })
      : t('dataRoom.share.neverUsed')
  )
  return parts.join(' · ')
}

async function load() {
  const access = await API_CLIENT.get(dataRoomStore.apiPath('/members')).json()
  state.members = access.members
  state.passes = access.passes
}

// -> What answers a search that has been superseded is dropped
let searchToken = 0
const search = debounce(async (query) => {
  const token = ++searchToken
  const params = { searchParams: { query: query?.trim() ?? '', limit: 20 } }
  state.searching++
  try {
    const [users, groups] = await Promise.all([
      accessStore.canListUsers ? API_CLIENT.get('users/lookup', params).json() : [],
      accessStore.canListGroups ? API_CLIENT.get('groups/lookup', params).json() : []
    ])
    if (token === searchToken) {
      const known = new Set(state.members.map((member) => member.id))
      state.found = [
        ...users.map((user) => ({ ...user, kind: 'user' })),
        ...groups.map((group) => ({ ...group, kind: 'group' }))
      ].filter((entry) => !known.has(entry.id))
    }
  } catch (err) {
    notify({ type: 'negative', message: t('dataRoom.failed'), caption: apiErrorMessage(err) })
  } finally {
    state.searching--
  }
}, 250)

/** The list as it is to be, sent whole; and read again, since the server has the last word on it. */
function saveMembers(members) {
  return attempt(async () => {
    try {
      await answered(
        API_CLIENT.put(dataRoomStore.apiPath('/members'), {
          json: { members: members.map(({ kind, id, role }) => ({ kind, id, role })) }
        })
      )
    } finally {
      await dataRoomStore.refresh()
      if (dataRoomStore.canManage) {
        await load()
      } else {
        // -> Somebody who has just stopped managing the room, themselves perhaps, has nothing to see here
        onDialogCancel()
      }
    }
  })
}

function addMember(entry) {
  if (!entry) {
    return
  }
  state.found = []
  const role = entry.kind === 'group' && state.newRole === 'manager' ? 'editor' : state.newRole
  return saveMembers([...state.members, { kind: entry.kind, id: entry.id, role }])
}

function setRole(member, role) {
  change(member, role !== 'manager', () =>
    saveMembers(state.members.map((entry) => (entry.id === member.id ? { ...entry, role } : entry)))
  )
}

function removeMember(member) {
  change(member, true, () => saveMembers(state.members.filter((entry) => entry.id !== member.id)))
}

/** Asks first where somebody is about to give up managing the room themselves, or leave it. */
function change(member, isLess, work) {
  if (member.id !== userStore.id || !isLess) {
    work()
    return
  }
  confirm({
    title: t('dataRoom.share.selfTitle'),
    message: t('dataRoom.share.selfHint'),
    cancel: true,
    color: 'negative',
    okLabel: t('dataRoom.share.selfOk')
  }).onOk(work)
}

async function startPass() {
  state.made = null
  state.newPass = { label: '', role: 'viewer', days: null, withPassword: false, password: '' }
  await nextTick()
  passLabel.value?.focus()
}

async function createPass() {
  if (!(await passForm.value.validate(true))) {
    return
  }
  const { label, role, days, withPassword, password } = state.newPass
  await attempt(async () => {
    const made = await answered(
      API_CLIENT.post(dataRoomStore.apiPath('/passes'), {
        json: {
          label: label.trim(),
          role,
          expiresAt: days
            ? Temporal.Now.instant()
                .add({ hours: days * 24 })
                .toString()
            : null,
          // -> Null for the server to make one up
          ...(withPassword ? { password: password || null } : {})
        }
      })
    )
    state.made = { label: label.trim(), secret: made.secret, password: made.password }
    state.newPass = null
    await load()
  })
}

function revoke(pass) {
  confirm({
    title: t('dataRoom.share.revokeTitle', { label: pass.label }),
    message: t('dataRoom.share.revokeHint'),
    cancel: true,
    color: 'negative',
    okLabel: t('dataRoom.share.revoke')
  }).onOk(() =>
    attempt(async () => {
      await API_CLIENT.delete(dataRoomStore.apiPath(`/passes/${pass.id}`)).json()
      state.made = null
      await load()
    })
  )
}

async function copy(value) {
  try {
    await copyToClipboard(value)
    notify({ type: 'positive', message: t('dataRoom.copied') })
  } catch (err) {
    notify({ type: 'negative', message: t('dataRoom.copyFailed'), caption: err.message })
  }
}

// MOUNTED

onMounted(async () => {
  if (await attempt(() => Promise.all([accessStore.ensure(), load()]))) {
    state.isLoaded = true
  } else {
    onDialogCancel()
  }
})
</script>

<style scoped lang="scss">
.data-room-made,
.data-room-new-pass {
  padding: 0.875rem 1rem;
  border-radius: 6px;
  background-color: color-mix(in srgb, var(--color-primary) 8%, transparent);

  @at-root .body--dark & {
    background-color: rgb(255 255 255 / 0.06);
  }
}
.data-room-warning {
  border-radius: 6px;
  background-color: color-mix(in srgb, var(--color-amber) 18%, transparent);

  &-icon {
    color: var(--color-orange-10);

    @at-root .body--dark & {
      color: var(--color-amber);
    }
  }
}
.data-room-made {
  background-color: color-mix(in srgb, var(--color-positive) 14%, transparent);
}
</style>

<template>
  <w-layout view="hHh lpR fFf" container>
    <!-- -> The bar and the progress strip as two rows of one header, as `ImportWikijs2Overlay` says why -->
    <w-header class="card-header import-header">
      <div class="flex items-center px-4 py-2">
        <w-icon name="img:/_assets/icons/ultraviolet-user-groups.svg" left size="md" />
        <div>
          <span>{{ t('admin.utilities.importUsers') }}</span>
          <div class="text-caption">{{ t('admin.utilities.usersImport.subtitle') }}</div>
        </div>
        <w-space />
        <w-btn-group push>
          <w-btn
            push
            color="white"
            text-color="grey-7"
            :label="t(`common.actions.close`)"
            :aria-label="t(`common.actions.close`)"
            icon="la:times"
            @click="close" />
        </w-btn-group>
      </div>
      <w-linear-progress
        v-if="showProgress"
        size="10px"
        :striped="isBusy"
        :color="state.phase === 'failed' ? 'negative' : 'positive'"
        :value="state.progress"
        :aria-label="t('admin.utilities.usersImport.progress')" />
    </w-header>
    <w-page-container ref="pageContainer">
      <w-page class="p-4">
        <div class="grid grid-cols-12 gap-4 items-start">
          <div class="col-span-12 lg:col-span-5 flex flex-col gap-4">
            <!-- ----------------------- -->
            <!-- Who to import -->
            <!-- ----------------------- -->
            <w-card class="pb-2">
              <w-card-header>{{ t('admin.utilities.usersImport.source') }}</w-card-header>
              <div class="px-4" @dragover.prevent @drop.prevent="onDrop">
                <div class="text-caption mb-2 text-grey-7 dark:text-grey-5">
                  {{ t('admin.utilities.usersImport.sourceHint') }}
                </div>
                <w-input
                  v-model="state.text"
                  type="textarea"
                  :rows="9"
                  monospaced
                  autocomplete="off"
                  spellcheck="false"
                  :placeholder="EXAMPLE"
                  :disabled="isBusy"
                  :aria-label="t('admin.utilities.usersImport.source')" />
                <div class="flex flex-wrap items-center gap-2 pt-3 pb-2">
                  <w-btn
                    class="acrylic-btn"
                    flat
                    color="primary"
                    icon="la:file-upload"
                    :label="t('admin.utilities.usersImport.selectFile')"
                    :disabled="isBusy"
                    @click="fileIpt.click()" />
                  <input
                    ref="fileIpt"
                    type="file"
                    accept=".csv,.tsv,.txt,.json,text/csv,text/tab-separated-values,application/json"
                    class="hidden"
                    @change="onFilePicked" />
                  <w-space />
                  <span
                    class="text-caption"
                    :class="sourceProblem ? 'text-negative' : 'text-grey-7 dark:text-grey-5'">
                    {{ sourceProblem || sourceSummary }}
                  </span>
                </div>
              </div>
            </w-card>

            <!-- ----------------------- -->
            <!-- Which column is what -->
            <!-- ----------------------- -->
            <w-card v-if="source.columns.length > 0" class="pb-3">
              <w-card-header>{{ t('admin.utilities.usersImport.columns') }}</w-card-header>
              <div class="flex flex-col gap-2 px-4">
                <w-toggle
                  v-if="!source.isJson"
                  class="mb-1"
                  :model-value="source.hasHeader"
                  dense
                  :disabled="isBusy"
                  :label="t('admin.utilities.usersImport.hasHeader')"
                  @update:model-value="state.hasHeader = $event" />
                <div
                  v-for="(column, idx) of source.columns"
                  :key="idx"
                  class="flex items-center gap-3">
                  <div class="min-w-0 flex-1">
                    <div class="truncate font-medium">{{ columnName(column, idx) }}</div>
                    <div class="text-caption truncate text-grey-7 dark:text-grey-5">
                      {{ samples(idx) }}
                    </div>
                  </div>
                  <w-icon name="la:long-arrow-alt-right" class="shrink-0 opacity-40" />
                  <w-select
                    class="w-48 shrink-0"
                    dense
                    options-dense
                    emit-value
                    map-options
                    :model-value="state.mapping[idx]"
                    :options="fieldOptions"
                    :disabled="isBusy"
                    :aria-label="
                      t('admin.utilities.usersImport.columnTarget', {
                        column: columnName(column, idx)
                      })
                    "
                    @update:model-value="setMapping(idx, $event)" />
                </div>
              </div>
            </w-card>

            <!-- ----------------------- -->
            <!-- What goes for all of them -->
            <!-- ----------------------- -->
            <w-card class="pb-2">
              <w-card-header>{{ t('admin.utilities.usersImport.options') }}</w-card-header>
              <w-item>
                <blueprint-icon icon="team" top />
                <w-item-section>
                  <w-item-label>{{ t('admin.users.groups') }}</w-item-label>
                  <w-item-label caption>{{
                    t('admin.utilities.usersImport.groupsHint')
                  }}</w-item-label>
                  <w-select
                    class="mt-2"
                    v-model="state.groups"
                    :options="state.groupOptions"
                    multiple
                    use-chips
                    map-options
                    emit-value
                    option-value="id"
                    option-label="name"
                    options-dense
                    dense
                    :loading="state.loadingGroups"
                    :disabled="isBusy"
                    :aria-label="t('admin.users.groups')" />
                </w-item-section>
              </w-item>
              <w-separator class="my-2" inset />
              <w-item>
                <blueprint-icon icon="password" top />
                <w-item-section>
                  <w-item-label>{{
                    t('admin.utilities.usersImport.withoutPassword')
                  }}</w-item-label>
                  <w-item-label caption>{{
                    t(`admin.utilities.usersImport.withoutPassword_${state.withoutPassword}Hint`)
                  }}</w-item-label>
                  <w-select
                    class="mt-2"
                    v-model="state.withoutPassword"
                    :options="withoutPasswordOptions"
                    map-options
                    emit-value
                    dense
                    :disabled="isBusy"
                    :aria-label="t('admin.utilities.usersImport.withoutPassword')" />
                </w-item-section>
              </w-item>
              <w-separator class="my-2" inset />
              <w-item tag="label">
                <blueprint-icon icon="password-reset" />
                <w-item-section>
                  <w-item-label>{{ t('admin.users.mustChangePwd') }}</w-item-label>
                  <w-item-label caption>{{
                    t('admin.utilities.usersImport.mustChangePwdHint')
                  }}</w-item-label>
                </w-item-section>
                <w-item-section avatar>
                  <w-toggle
                    v-model="state.mustChangePassword"
                    :disabled="isBusy"
                    :aria-label="t('admin.users.mustChangePwd')" />
                </w-item-section>
              </w-item>
              <w-separator class="my-2" inset />
              <w-item tag="label">
                <blueprint-icon icon="key" />
                <w-item-section>
                  <w-item-label>{{ t('admin.users.tfaRequired') }}</w-item-label>
                  <w-item-label caption>{{
                    t('admin.utilities.usersImport.tfaRequiredHint')
                  }}</w-item-label>
                </w-item-section>
                <w-item-section avatar>
                  <w-toggle
                    v-model="state.tfaRequired"
                    :disabled="isBusy"
                    :aria-label="t('admin.users.tfaRequired')" />
                </w-item-section>
              </w-item>
              <w-separator class="my-2" inset />
              <w-item tag="label">
                <blueprint-icon icon="email-open" />
                <w-item-section>
                  <w-item-label>{{ t('admin.users.sendWelcomeEmail') }}</w-item-label>
                  <w-item-label caption>{{
                    t('admin.utilities.usersImport.sendWelcomeEmailHint')
                  }}</w-item-label>
                </w-item-section>
                <w-item-section avatar>
                  <w-toggle
                    v-model="state.sendWelcomeEmail"
                    :disabled="isBusy"
                    :aria-label="t('admin.users.sendWelcomeEmail')" />
                </w-item-section>
              </w-item>
              <template v-if="sendsMail">
                <w-separator class="my-2" inset />
                <w-item>
                  <blueprint-icon icon="website" />
                  <w-item-section>
                    <w-item-label>{{ t('admin.utilities.usersImport.mailSite') }}</w-item-label>
                    <w-item-label caption>{{
                      t('admin.utilities.usersImport.mailSiteHint')
                    }}</w-item-label>
                  </w-item-section>
                  <w-item-section side>
                    <w-select
                      dense
                      emit-value
                      map-options
                      style="min-width: 200px"
                      v-model="state.siteId"
                      :options="siteOptions"
                      :disabled="isBusy"
                      :aria-label="t('admin.utilities.usersImport.mailSite')" />
                  </w-item-section>
                </w-item>
              </template>
              <w-separator class="my-2" inset />
              <w-item>
                <blueprint-icon icon="duplicate" />
                <w-item-section>
                  <w-item-label>{{ t('admin.utilities.usersImport.existing') }}</w-item-label>
                  <w-item-label caption>{{
                    t('admin.utilities.usersImport.existingHint')
                  }}</w-item-label>
                </w-item-section>
                <w-item-section side>
                  <w-select
                    dense
                    emit-value
                    map-options
                    style="min-width: 200px"
                    v-model="state.existing"
                    :options="existingOptions"
                    :disabled="isBusy"
                    :aria-label="t('admin.utilities.usersImport.existing')" />
                </w-item-section>
              </w-item>
            </w-card>

            <!--
              Two buttons, the second dead until the first has been through what is on screen now: an
              import writes accounts and may email hundreds of people, so what it would do is said
              before it can be started.
            -->
            <div class="flex gap-3">
              <w-btn
                unelevated
                size="lg"
                class="flex-1"
                color="primary"
                text-color="white"
                :disabled="!canCheck || isBusy"
                @click="keepingPasswords(check)">
                <w-spinner v-if="state.phase === 'checking'" size="1.2em" />
                <w-icon v-else name="la:clipboard-check" class="shrink-0" />
                <span>{{ t('admin.utilities.usersImport.check') }}</span>
              </w-btn>
              <w-btn
                v-if="state.phase === 'running'"
                unelevated
                size="lg"
                class="flex-1"
                color="negative"
                text-color="white"
                :disabled="state.isStopping"
                @click="state.isStopping = true">
                <w-spinner size="1.2em" />
                <span>{{
                  state.isStopping
                    ? t('admin.utilities.usersImport.stopping')
                    : t('admin.utilities.usersImport.stop')
                }}</span>
              </w-btn>
              <w-btn
                v-else
                unelevated
                size="lg"
                class="flex-1"
                color="positive"
                text-color="white"
                :disabled="pending.length < 1 || isBusy"
                @click="runImport">
                <w-icon name="la:play-circle" class="shrink-0" />
                <span>{{
                  pending.length > 0
                    ? t(
                        'admin.utilities.usersImport.startCount',
                        { count: pending.length },
                        pending.length
                      )
                    : t('admin.utilities.usersImport.start')
                }}</span>
              </w-btn>
            </div>
          </div>

          <!-- ----------------------- -->
          <!-- Progress log -->
          <!-- ----------------------- -->
          <div class="col-span-12 lg:col-span-7">
            <w-card>
              <w-card-header>{{ t('admin.utilities.usersImport.progress') }}</w-card-header>
              <div class="p-4 pt-0">
                <progress-log
                  :entries="state.log"
                  :empty-text="t('admin.utilities.usersImport.progressEmpty')" />
                <div v-if="state.hasRun && !isBusy" class="mt-4 flex flex-wrap items-center gap-3">
                  <w-btn
                    unelevated
                    color="primary"
                    icon="la:file-download"
                    :label="t('admin.utilities.usersImport.download')"
                    @click="downloadReport" />
                  <span
                    v-if="hasPasswords"
                    class="min-w-0 flex-1 text-deep-orange-9 dark:text-deep-orange-4">
                    {{ t('admin.utilities.usersImport.downloadWarning') }}
                  </span>
                </div>
              </div>
            </w-card>
          </div>
        </div>
      </w-page>
    </w-page-container>
  </w-layout>
</template>

<script setup>
import { chunk } from 'es-toolkit/array'
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import ProgressLog from '@/components/ProgressLog.vue'
import { confirm } from '@/composables/dialog'
import { notify } from '@/composables/notify'
import { answered, apiErrorMessage } from '@/helpers/apiError'
import { downloadText, toDelimited } from '@/helpers/baseClipboard'
import { scrollBehavior } from '@/helpers/motion'
import {
  USER_IMPORT_FIELDS,
  generatePassword,
  guessUserMapping,
  parseUserSource,
  readUserFile,
  usersFromRecords
} from '@/helpers/userImport'

import { useAdminStore } from '@/stores/admin'

/**
 * Create many accounts at once from a CSV, a spreadsheet selection or JSON.
 *
 * The browser reads the source and sends it a batch at a time to `POST /users/import`, which decides
 * what each row comes to. **Check** is that same call with `dryRun`, and only the rows it accepted are
 * imported, so the button can say how many that is.
 *
 * A generated password is made HERE and sent like any other, never made by the server: it is shown
 * once, in the report, and a password only the answer carried would be lost with a connection that
 * dropped, on an account that exists.
 */

const GUESTS_GROUP_ID = '10000000-0000-4000-8000-000000000001'
const USERS_GROUP_ID = '20000000-0000-4000-8000-000000000002'

/** How many rows a check sends at once, which is as many as the endpoint takes. */
const CHECK_BATCH = 100

/**
 * How many an import does. Each password takes a moment to hash and each email a moment to send, and
 * the progress bar and Stop both work between batches.
 */
const IMPORT_BATCH = 10

/** What the empty field shows. Not translated: these are column names and a file format. */
const EXAMPLE = `email,name,password,groups
jane@example.com,Jane Doe,,Editors
john@example.com,John Smith,,Editors; Reviewers`

// STORES

const adminStore = useAdminStore()

// I18N

const { t } = useI18n()

// DATA

const state = reactive({
  text: '',
  /** What the reader said about the first row. Undefined leaves it to be told from the contents. */
  hasHeader: undefined,
  /** What each column is: one of `USER_IMPORT_FIELDS`, or `skip`. */
  mapping: [],
  groups: [],
  groupOptions: [],
  loadingGroups: false,
  /** `invite`, `generate` or `none`. */
  withoutPassword: adminStore.info.isMailConfigured ? 'invite' : 'generate',
  mustChangePassword: true,
  tfaRequired: false,
  sendWelcomeEmail: false,
  siteId: adminStore.currentSiteId,
  existing: 'skip',
  /** `{ ts, level, message, location }`, as `ProgressLog` draws them. */
  log: [],
  /** `idle`, `checking`, `checked`, `running`, then `done`, `stopped` or `failed`. */
  phase: 'idle',
  /** 0..1 */
  progress: 0,
  isStopping: false,
  /** Whether the report is about an import, a check alone having nothing in it that is not in the log. */
  hasRun: false,
  isDownloaded: false
})

/** The rows the last check accepted, still to be imported: `{ row, user, status }`. */
const pending = shallowRef([])

/**
 * What the report says of each row, by its number: `{ row, email, name, password, status, message }`.
 * `password` only ever holds one that was generated here.
 */
const report = ref(new Map())

const fileIpt = ref(null)

/** The overlay's scrolling box -- `WPageContainer`, not the page inside it. */
const pageContainer = ref(null)

let isUnmounted = false

// COMPUTED

const isBusy = computed(() => state.phase === 'checking' || state.phase === 'running')

/** The strip under the header while there is something to watch, and after a failure. */
const showProgress = computed(() => isBusy.value || state.phase === 'failed')

const EMPTY_SOURCE = { isJson: false, hasHeader: true, columns: [], records: [] }

const source = computed(() => {
  if (!state.text.trim()) {
    return { ...EMPTY_SOURCE, problem: '' }
  }
  try {
    return { ...parseUserSource(state.text, state.hasHeader), problem: '' }
  } catch {
    return { ...EMPTY_SOURCE, problem: t('admin.utilities.usersImport.invalidJson') }
  }
})

const sourceProblem = computed(() => {
  if (source.value.problem) {
    return source.value.problem
  }
  return source.value.records.length > 0 && !state.mapping.includes('email')
    ? t('admin.utilities.usersImport.noEmailColumn')
    : ''
})

const sourceSummary = computed(() =>
  t(
    'admin.utilities.usersImport.sourceCount',
    { count: source.value.records.length },
    source.value.records.length
  )
)

const canCheck = computed(() => source.value.records.length > 0 && !sourceProblem.value)

const sendsMail = computed(() => state.withoutPassword === 'invite' || state.sendWelcomeEmail)

const siteOptions = computed(() =>
  adminStore.sites.map((site) => ({ value: site.id, label: site.title }))
)

const fieldOptions = computed(() => [
  { value: 'skip', label: t('admin.utilities.usersImport.field.skip') },
  ...USER_IMPORT_FIELDS.map((key) => ({
    value: key,
    label: t(`admin.utilities.usersImport.field.${key}`)
  }))
])

const withoutPasswordOptions = computed(() =>
  ['invite', 'generate', 'none'].map((value) => ({
    value,
    label: t(`admin.utilities.usersImport.withoutPassword_${value}`)
  }))
)

const existingOptions = computed(() => [
  { value: 'skip', label: t('admin.utilities.usersImport.existingSkip') },
  { value: 'addGroups', label: t('admin.utilities.usersImport.existingAddGroups') }
])

const hasPasswords = computed(() => [...report.value.values()].some((entry) => entry.password))

/** Whether leaving now would lose passwords nobody else has. */
const isLosingPasswords = computed(() => hasPasswords.value && !state.isDownloaded)

// WATCHERS

// -> By their names rather than on every keystroke, so that editing a row keeps a corrected mapping
watch(
  () => JSON.stringify([source.value.hasHeader, source.value.columns]),
  () => {
    state.mapping = guessUserMapping(source.value)
  }
)

/** Anything that changes what a check was about puts the import out of reach until the next one. */
watch(
  () => [
    state.text,
    state.hasHeader,
    [...state.mapping],
    [...state.groups],
    state.withoutPassword,
    state.mustChangePassword,
    state.tfaRequired,
    state.sendWelcomeEmail,
    state.siteId,
    state.existing
  ],
  () => {
    pending.value = []
  }
)

// METHODS

function columnName(column, idx) {
  return column || t('admin.utilities.usersImport.columnNumber', { number: idx + 1 })
}

/** The first few values of a column. A password is a password here too. */
function samples(idx) {
  const values = source.value.records
    .slice(0, 20)
    .map(({ cells }) => String(cells[idx] ?? '').trim())
    .filter(Boolean)
    .slice(0, 3)
  return (state.mapping[idx] === 'password' ? values.map(() => '••••••••') : values).join(' · ')
}

/** Each field is one column at most, so giving it to another takes it off the first. */
function setMapping(idx, field) {
  state.mapping = state.mapping.map((current, i) => {
    if (i === idx) {
      return field
    }
    return current === field ? 'skip' : current
  })
}

async function takeFile(file) {
  if (!file || isBusy.value) {
    return
  }
  try {
    state.hasHeader = undefined
    state.text = await readUserFile(file)
  } catch (err) {
    notify({ type: 'negative', message: err.message })
  }
}

function onFilePicked() {
  takeFile(fileIpt.value.files?.[0])
  // -> So that picking the same file twice in a row still fires `change`
  fileIpt.value.value = null
}

function onDrop(event) {
  takeFile(event.dataTransfer.files?.[0])
}

async function loadGroups() {
  state.loadingGroups = true
  try {
    const groups = await API_CLIENT.get('groups').json()
    state.groupOptions = (groups ?? []).filter((g) => g.id !== GUESTS_GROUP_ID)
    // -> Where an ordinary account's access comes from: one in no group is refused everything
    if (state.groupOptions.some((g) => g.id === USERS_GROUP_ID)) {
      state.groups = [USERS_GROUP_ID]
    }
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.users.groupsLoadFailed'),
      caption: apiErrorMessage(err)
    })
  }
  state.loadingGroups = false
}

/** Send some rows to the endpoint, for a check or for real. */
function send(users, dryRun) {
  return answered(
    API_CLIENT.post('users/import', {
      json: {
        users,
        dryRun,
        groups: state.groups,
        withoutPassword: state.withoutPassword === 'invite' ? 'invite' : 'none',
        mustChangePassword: state.mustChangePassword,
        tfaRequired: state.tfaRequired,
        sendWelcomeEmail: state.sendWelcomeEmail,
        existing: state.existing,
        ...(sendsMail.value && state.siteId ? { siteId: state.siteId } : {})
      },
      timeout: false
    })
  )
}

/** Why a row was skipped or refused, in words. */
function reasonOf({ reason, detail }) {
  return reason ? t(`admin.utilities.usersImport.reason.${reason}`, { detail }) : ''
}

function record(row, entry) {
  report.value.set(row, { row, password: '', message: '', ...report.value.get(row), ...entry })
}

/**
 * Have the server say what each row would come to, and keep the ones it would act on.
 *
 * An address given twice is caught here, since the server only sees a batch at a time.
 */
async function check() {
  begin('checking')
  report.value = new Map()
  state.hasRun = false
  state.isDownloaded = false
  addLog(
    'info',
    t('admin.utilities.usersImport.logChecking', { count: source.value.records.length })
  )

  const firstRows = new Map()
  const rows = []
  const counts = { created: 0, updated: 0, skipped: 0, error: 0 }
  for (const entry of usersFromRecords(source.value.records, state.mapping)) {
    const email = entry.user.email.toLowerCase()
    if (email && firstRows.has(email)) {
      const message = t('admin.utilities.usersImport.reason.duplicateOf', {
        row: firstRows.get(email)
      })
      counts.error++
      record(entry.row, { email, name: entry.user.name ?? '', status: 'error', message })
      logRow('error', entry.row, email, message)
      continue
    }
    firstRows.set(email, entry.row)
    rows.push(entry)
  }

  const accepted = []
  let groupless = 0
  let sent = 0
  try {
    for (const batch of chunk(rows, CHECK_BATCH)) {
      const { results } = await send(
        batch.map(({ user }) => user),
        true
      )
      if (isUnmounted) {
        return
      }
      results.forEach((result, idx) => {
        const { row, user } = batch[idx]
        const message = reasonOf(result)
        counts[result.status]++
        record(row, { email: result.email, name: result.name, status: result.status, message })
        if (result.status === 'created' || result.status === 'updated') {
          accepted.push({ row, user, status: result.status })
          if (result.status === 'created' && state.groups.length < 1 && !user.groups?.length) {
            groupless++
          }
        } else {
          logRow(result.status === 'error' ? 'error' : 'warn', row, result.email, message)
        }
      })
      sent += batch.length
      state.progress = sent / rows.length
    }
  } catch (err) {
    addLog('error', apiErrorMessage(err))
    state.phase = 'failed'
    return
  }

  if (groupless > 0) {
    addLog('warn', t('admin.utilities.usersImport.logNoGroup', { count: groupless }, groupless))
  }
  addLog(
    accepted.length > 0 ? 'success' : 'warn',
    t('admin.utilities.usersImport.logChecked', counts)
  )
  pending.value = accepted
  state.phase = 'checked'
}

/** Import what the last check accepted, a batch at a time. */
async function runImport() {
  const rows = pending.value
  pending.value = []
  begin('running')
  state.hasRun = true
  addLog('info', t('admin.utilities.usersImport.logStarted', { count: rows.length }, rows.length))
  // -> Not reached yet, which is what the report says of them if the import stops first
  for (const { row } of rows) {
    record(row, { status: 'notImported' })
  }

  const counts = { created: 0, updated: 0, skipped: 0, error: 0 }
  let mailFailures = 0
  let done = 0
  let outcome = 'done'
  for (const batch of chunk(rows, IMPORT_BATCH)) {
    if (state.isStopping) {
      outcome = 'stopped'
      break
    }
    const users = batch.map(({ user, status }) =>
      state.withoutPassword === 'generate' && status === 'created' && !user.password
        ? { user: { ...user, password: generatePassword() }, isGenerated: true }
        : { user, isGenerated: false }
    )
    let answer
    try {
      answer = await send(
        users.map(({ user }) => user),
        false
      )
    } catch (err) {
      /*
        The accounts may exist all the same: what failed may be the answer rather than the work. So the
        passwords sent stay in the report, and it says that this is not known.
      */
      batch.forEach(({ row }, idx) => {
        record(row, {
          status: 'unknown',
          message: apiErrorMessage(err),
          ...(users[idx].isGenerated && { password: users[idx].user.password })
        })
      })
      addLog('error', apiErrorMessage(err))
      addLog(
        'warn',
        t('admin.utilities.usersImport.logUnknown', {
          from: batch[0].row,
          to: batch.at(-1).row
        })
      )
      outcome = 'failed'
      break
    }

    answer.results.forEach((result, idx) => {
      const { row } = batch[idx]
      const isCreated = result.status === 'created'
      const message = result.mailError
        ? t('admin.utilities.usersImport.logMailFailed', { error: result.mailError })
        : reasonOf(result)
      counts[result.status]++
      record(row, {
        email: result.email,
        name: result.name,
        status: result.status,
        message,
        password: isCreated && users[idx].isGenerated ? users[idx].user.password : ''
      })
      if (result.mailError) {
        mailFailures++
        logRow('warn', row, result.email, message)
      } else if (isCreated || result.status === 'updated') {
        logRow('success', row, result.email, t(`admin.utilities.usersImport.log_${result.status}`))
      } else {
        logRow(result.status === 'error' ? 'error' : 'warn', row, result.email, message)
      }
    })
    done += answer.results.length
    state.progress = done / rows.length
    if (answer.isHalted) {
      addLog('error', t('admin.utilities.usersImport.logHalted'))
      outcome = 'failed'
      break
    }
  }

  if (mailFailures > 0) {
    addLog(
      'warn',
      t(
        state.withoutPassword === 'invite'
          ? 'admin.utilities.usersImport.logInvitesFailed'
          : 'admin.utilities.usersImport.logMailsFailed',
        { count: mailFailures },
        mailFailures
      )
    )
  }
  if (outcome === 'stopped') {
    addLog('warn', t('admin.utilities.usersImport.logStopped'))
  }
  addLog(outcome === 'done' ? 'success' : 'warn', t('admin.utilities.usersImport.logDone', counts))
  state.phase = outcome
  // -> The count beside Users in the sidebar. The import is over either way
  adminStore.fetchInfo().catch(() => {})
}

/** Lock the form, and bring the progress bar and the start of the log into view. */
function begin(phase) {
  state.phase = phase
  state.isStopping = false
  state.progress = 0
  state.log = []
  pageContainer.value?.$el?.scrollTo({ top: 0, behavior: scrollBehavior() })
}

/** Everything known about every row, in the order of the source. */
function downloadReport() {
  const rows = [...report.value.values()]
    .sort((a, b) => a.row - b.row)
    .map((entry) => [
      String(entry.row),
      entry.email,
      entry.name,
      entry.password,
      t(`admin.utilities.usersImport.status.${entry.status}`),
      entry.message
    ])
  const header = ['row', 'email', 'name', 'password', 'status', 'message'].map((key) =>
    t(`admin.utilities.usersImport.report.${key}`)
  )
  downloadText(toDelimited([header, ...rows], ','), 'imported-users.csv')
  state.isDownloaded = true
}

/** Do something that throws the report away, asking first when passwords would go with it. */
function keepingPasswords(action) {
  if (!isLosingPasswords.value) {
    action()
    return
  }
  confirm({
    title: t('admin.utilities.usersImport.discardTitle'),
    message: t('admin.utilities.usersImport.discardText'),
    okLabel: t('admin.utilities.usersImport.discardOk'),
    color: 'negative',
    cancel: true
  }).onOk(action)
}

function close() {
  if (state.phase === 'running') {
    confirm({
      title: t('admin.utilities.usersImport.closeTitle'),
      message: t('admin.utilities.usersImport.closeText'),
      okLabel: t('admin.utilities.usersImport.stop'),
      color: 'negative',
      cancel: true
    }).onOk(() => {
      state.isStopping = true
    })
    return
  }
  keepingPasswords(() => {
    adminStore.$patch({ overlay: '' })
  })
}

function onBeforeUnload(event) {
  if (state.phase === 'running' || isLosingPasswords.value) {
    event.preventDefault()
  }
}

/** Add a line to the log. `ProgressLog` keeps the panel at the bottom as it grows. */
function addLog(level, message, location) {
  state.log.push({
    ts: Temporal.Now.plainTimeISO().toString({ smallestUnit: 'second' }),
    level,
    message,
    ...(location && { location })
  })
}

function logRow(level, row, email, message) {
  addLog(
    level,
    [email, message].filter(Boolean).join(' — '),
    t('admin.utilities.usersImport.row', { row })
  )
}

// LIFECYCLE

onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  loadGroups()
})

onBeforeUnmount(() => {
  isUnmounted = true
  state.isStopping = true
  window.removeEventListener('beforeunload', onBeforeUnload)
})
</script>

<style scoped lang="scss">
/* The header as a column of the bar and the strip, with one hairline under both -- the same rules as
   `ImportWikijs2Overlay`, which explains each. */
.import-header {
  flex-direction: column;
  align-items: stretch;
  position: relative;
}

body.body--light .import-header,
body.body--dark .import-header {
  border-bottom: 0;
  box-shadow: none;
}

.import-header::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 1px;
  background-color: $dark-6;
  transform: scaleY(calc(1 / var(--w-dpr, 1)));
  transform-origin: bottom;
}

body.body--dark .import-header::after {
  background-color: #000;
}
</style>

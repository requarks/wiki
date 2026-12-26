<template>
  <div class="grid grid-cols-12 gap-4 p-4">
    <div class="col-span-12 lg:col-span-7">
      <!-- ----------------------- -->
      <!-- Forwarding -->
      <!-- ----------------------- -->
      <w-card class="pb-2">
        <w-card-header>
          {{ t('admin.audit.siem.forwarding') }}
          <template #hint>{{ t('admin.audit.siem.forwardingHint') }}</template>
        </w-card-header>
        <w-item tag="label">
          <blueprint-icon icon="shutdown" top />
          <w-item-section>
            <w-item-label>{{ t('admin.audit.siem.enabled') }}</w-item-label>
            <w-item-label caption>{{ t('admin.audit.siem.enabledHint') }}</w-item-label>
          </w-item-section>
          <w-item-section side>
            <w-toggle v-model="state.isEnabled" :aria-label="t('admin.audit.siem.enabled')" />
          </w-item-section>
        </w-item>
        <w-separator class="my-2" inset />
        <w-item>
          <blueprint-icon icon="dns" top />
          <w-item-section>
            <w-item-label>{{ t('admin.audit.siem.host') }}</w-item-label>
            <w-item-label caption>{{ t('admin.audit.siem.hostHint') }}</w-item-label>
          </w-item-section>
          <w-item-section>
            <w-input
              v-model="state.host"
              dense
              no-autofill
              :aria-label="t('admin.audit.siem.host')" />
          </w-item-section>
        </w-item>
        <w-separator class="my-2" inset />
        <w-item tag="label">
          <blueprint-icon icon="security-ssl" top />
          <w-item-section>
            <w-item-label>{{ t('admin.audit.siem.acceptUntrusted') }}</w-item-label>
            <w-item-label caption>{{ t('admin.audit.siem.acceptUntrustedHint') }}</w-item-label>
          </w-item-section>
          <w-item-section side>
            <w-toggle
              v-model="state.acceptUntrusted"
              color="negative"
              :aria-label="t('admin.audit.siem.acceptUntrusted')" />
          </w-item-section>
        </w-item>
      </w-card>

      <!-- ----------------------- -->
      <!-- Platform -->
      <!-- ----------------------- -->
      <w-card class="mt-4 pb-2">
        <w-card-header>
          {{ t('admin.audit.siem.platform') }}
          <template #hint>{{ t('admin.audit.siem.platformHint') }}</template>
        </w-card-header>
        <w-card-section>
          <!--
            Native radios under the tiles, so that the group is one tab stop with the arrow keys moving
            within it, as a set of alternatives is expected to be.
          -->
          <div
            class="grid grid-cols-2 gap-2 md:grid-cols-3"
            role="radiogroup"
            :aria-label="t('admin.audit.siem.platform')">
            <label
              v-for="prv of state.providers"
              :key="prv.key"
              class="flex cursor-pointer items-center gap-3 rounded border px-3 py-2 transition-colors focus-within:outline-2 focus-within:outline-offset-2"
              :class="
                state.provider === prv.key
                  ? `border-primary bg-primary/10`
                  : `border-black/12 hover:bg-black/4 dark:border-white/15 dark:hover:bg-white/6`
              ">
              <input
                v-model="state.provider"
                class="sr-only"
                type="radio"
                name="siem-platform"
                :value="prv.key" />
              <w-icon class="flex-none" :name="`img:` + prv.icon" size="28px" />
              <span class="text-body2 min-w-0">{{ prv.title }}</span>
            </label>
          </div>
        </w-card-section>
      </w-card>

      <!-- ----------------------- -->
      <!-- Platform Configuration -->
      <!-- ----------------------- -->
      <w-card v-if="provider" class="mt-4 pb-2">
        <w-card-header>
          {{ t('admin.audit.siem.config', { platform: provider.title }) }}
          <template #hint>{{ provider.description }}</template>
        </w-card-header>
        <template v-for="(cfg, idx) of visibleProps" :key="provider.key + `.` + cfg.key">
          <w-separator v-if="idx > 0" class="my-2" inset />
          <w-item>
            <blueprint-icon :icon="cfg.icon" top />
            <w-item-section>
              <w-item-label>{{ cfg.title }}</w-item-label>
              <w-item-label caption>{{ cfg.hint }}</w-item-label>
            </w-item-section>
            <w-item-section :style="cfg.type === `number` ? `flex: 0 0 150px;` : ``">
              <w-select
                v-if="cfg.enum"
                v-model="cfg.value"
                :options="cfg.enum"
                emit-value
                map-options
                dense
                options-dense
                :aria-label="cfg.title" />
              <!-- -> `no-autofill` as on the other module forms: what is typed here is the wiki's
                   credential for another service, never the operator's own -->
              <w-input
                v-else
                v-model="cfg.value"
                dense
                no-autofill
                :type="inputTypeFor(cfg)"
                :min="cfg.min"
                :aria-label="cfg.title"
                @focus="(ev) => selectStoredSecret(ev, cfg)" />
            </w-item-section>
          </w-item>
        </template>
        <w-card-section v-if="missingLabels.length > 0">
          <w-banner :class="dark.isActive ? `bg-orange-9 text-white` : `bg-orange-1 text-orange-9`">
            {{ t('admin.audit.siem.missingFields', { fields: missingLabels.join(', ') }) }}
          </w-banner>
        </w-card-section>
      </w-card>
      <w-banner
        v-else-if="state.loading < 1"
        class="mt-4"
        rounded
        :class="dark.isActive ? `bg-dark-3 text-grey-4` : `bg-grey-2 text-grey-8`">
        {{ t('admin.audit.siem.pickPlatform') }}
      </w-banner>
    </div>

    <div class="col-span-12 lg:col-span-5">
      <!-- ----------------------- -->
      <!-- Status -->
      <!-- ----------------------- -->
      <w-card class="pb-2">
        <w-card-header>{{ t('admin.audit.siem.status') }}</w-card-header>
        <w-card-section>
          <div class="flex items-center gap-3">
            <status-light :color="health.light" :pulse="health.pulse" />
            <div class="text-body2">
              <strong>{{ health.label }}</strong>
            </div>
          </div>
          <dl class="text-body2 mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
            <dt class="text-grey">{{ t('admin.audit.siem.statusLastSuccess') }}</dt>
            <dd>
              {{
                state.status.lastSuccessAt
                  ? userStore.formatDateTime(t, state.status.lastSuccessAt)
                  : t('admin.audit.siem.statusLastSuccessNever')
              }}
            </dd>
            <dt class="text-grey">{{ t('admin.audit.siem.statusPending') }}</dt>
            <dd>
              {{
                state.status.pending > 0
                  ? t('admin.audit.siem.statusPendingSince', {
                      count: state.status.pending,
                      date: userStore.formatDateTime(t, state.status.oldestPendingAt)
                    })
                  : 0
              }}
            </dd>
          </dl>
          <w-banner
            v-if="state.status.lastError"
            class="mt-4"
            rounded
            :class="dark.isActive ? `bg-red-9 text-white` : `bg-red-1 text-red-9`">
            <div>
              {{
                t('admin.audit.siem.statusLastError', {
                  date: userStore.formatDateTime(t, state.status.lastErrorAt)
                })
              }}
            </div>
            <div class="mt-1 font-mono text-caption break-words">{{ state.status.lastError }}</div>
            <div v-if="state.savedEnabled && state.status.retryAt" class="mt-2">
              {{ t('admin.audit.siem.statusRetry', { date: relativeDate(state.status.retryAt) }) }}
            </div>
          </w-banner>
        </w-card-section>
      </w-card>

      <!-- ----------------------- -->
      <!-- Setup -->
      <!-- ----------------------- -->
      <w-card v-if="provider?.instructions" class="mt-4 pb-2">
        <w-card-header>
          {{ t('admin.audit.siem.instructions') }}
          <template #hint>{{ t('admin.audit.siem.instructionsHint') }}</template>
          <template v-if="provider.website" #action>
            <w-btn
              class="acrylic-btn"
              flat
              dense
              padding="xs md"
              icon="la:external-link-alt"
              color="primary"
              :label="t('admin.audit.siem.website')"
              :href="provider.website"
              target="_blank"
              rel="noopener" />
          </template>
        </w-card-header>
        <w-card-section>
          <ol class="text-body2 list-decimal space-y-2 pl-5">
            <li v-for="step of provider.instructions.split(`\n`)" :key="step">{{ step }}</li>
          </ol>
        </w-card-section>
      </w-card>

      <!-- ----------------------- -->
      <!-- Events -->
      <!-- ----------------------- -->
      <w-card class="mt-4 pb-2">
        <w-card-header>
          {{ t('admin.audit.siem.events') }}
          <template #hint>{{ t('admin.audit.siem.eventsHint') }}</template>
        </w-card-header>
        <w-card-section class="grid grid-cols-2 gap-3">
          <w-checkbox
            v-for="kind of props.kinds"
            :key="kind"
            :model-value="!state.excludedKinds.includes(kind)"
            :label="t(`admin.audit.kinds.${kind}`, kind)"
            @update:model-value="(isOn) => setKind(kind, isOn)" />
        </w-card-section>
      </w-card>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDark } from '@/composables/dark'
import { loading } from '@/composables/loading'
import { notify } from '@/composables/notify'

import { useUserStore } from '@/stores/user'

import { answered, apiErrorMessage } from '@/helpers/apiError'
import { relativeDate } from '@/helpers/datetime'

/**
 * Admin > Audit Log > SIEM: where the audit log is forwarded to, and how that is going.
 *
 * The platforms are modules, each declaring its own settings, so this draws a form for whichever is
 * picked. Every platform's settings are saved together: trying a second one does not lose the first.
 *
 * The buttons that act on it are in the page's header, which reaches them through what is exposed at
 * the end.
 */

const props = defineProps({
  /** The areas of the audit log, as the server lists them. */
  kinds: {
    type: Array,
    default: () => []
  }
})

/** How often the status is read again while the tab is open, in milliseconds. */
const STATUS_INTERVAL = 10_000

/**
 * How long a request that waits on the platform may take. The server gives up on one after 15 seconds,
 * and signing in to it first can take as long again, where ky gives up after 10.
 */
const TEST_TIMEOUT = 45_000

// COMPOSABLES

const dark = useDark()

// STORES

const userStore = useUserStore()

// I18N

const { t } = useI18n()

// DATA

const state = reactive({
  loading: 0,
  isTesting: false,
  isEnabled: false,
  /** Whether forwarding is on as saved, which is what the status describes. */
  savedEnabled: false,
  provider: '',
  host: '',
  acceptUntrusted: false,
  excludedKinds: [],
  providers: [],
  status: {
    pending: 0,
    oldestPendingAt: null,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastError: null,
    retryAt: null
  }
})

let statusTimer = null

// COMPUTED

const provider = computed(() => state.providers.find((prv) => prv.key === state.provider) ?? null)

const visibleProps = computed(() =>
  Object.values(provider.value?.config ?? {}).filter((cfg) => propApplies(cfg))
)

/** The titles of the required fields that are still empty, read off the form as it is typed. */
const missingLabels = computed(() =>
  visibleProps.value
    .filter((cfg) => provider.value.requires.includes(cfg.key) && !`${cfg.value}`.trim())
    .map((cfg) => cfg.title)
)

const health = computed(() => {
  if (!state.savedEnabled) {
    return { label: t('admin.audit.siem.statusOff'), light: 'negative', pulse: false }
  }
  if (state.status.lastError) {
    return { label: t('admin.audit.siem.statusError'), light: 'warning', pulse: true }
  }
  return { label: t('admin.audit.siem.statusActive'), light: 'positive', pulse: true }
})

// METHODS

/** Whether a setting of the selected platform is in use, going by the ones it depends on. */
function propApplies(cfg) {
  return (cfg.if ?? []).every((s) => provider.value.config[s.key]?.value === s.eq)
}

function inputTypeFor(cfg) {
  if (cfg.multiline) {
    return 'textarea'
  }
  if (cfg.sensitive) {
    return 'password'
  }
  return cfg.type === 'number' ? 'number' : 'text'
}

/**
 * Select the whole of a stored secret as its field is focused. It arrives as a mask, and pasting a new
 * key into the field would otherwise save the mask and the key as one.
 */
function selectStoredSecret(ev, cfg) {
  if (cfg.sensitive && cfg.value === cfg.stored) {
    ev.target.select()
  }
}

function setKind(kind, isOn) {
  state.excludedKinds = isOn
    ? state.excludedKinds.filter((k) => k !== kind)
    : [...state.excludedKinds, kind]
}

/** A platform's props and stored values as the form edits them, `value|label` enums as options. */
function buildConfigEditor(declared, values) {
  const config = {}
  for (const [key, prop] of Object.entries(declared)) {
    config[key] = {
      ...prop,
      key,
      value: values[key],
      stored: values[key],
      ...(prop.enum && {
        enum: prop.enum.map((entry) => {
          const [value, label] = entry.split('|')
          return { value, label: label ?? value }
        })
      })
    }
  }
  return config
}

/** The form as the API takes it. A secret nobody touched goes back as its mask, which keeps it. */
function payload() {
  return {
    isEnabled: state.isEnabled,
    provider: state.provider,
    host: state.host.trim(),
    acceptUntrusted: state.acceptUntrusted,
    excludedKinds: state.excludedKinds,
    providers: Object.fromEntries(
      state.providers.map((prv) => [
        prv.key,
        Object.fromEntries(
          Object.entries(prv.config).map(([key, cfg]) => [
            key,
            cfg.type === 'number' ? Number(cfg.value) : cfg.value
          ])
        )
      ])
    )
  }
}

async function load() {
  state.loading++
  loading.show()
  try {
    const resp = await answered(API_CLIENT.get('audit/siem'))
    state.isEnabled = resp.isEnabled
    state.savedEnabled = resp.isEnabled
    state.provider = resp.provider
    state.host = resp.host
    state.acceptUntrusted = resp.acceptUntrusted
    state.excludedKinds = resp.excludedKinds
    state.status = resp.status
    state.providers = resp.providers.map((prv) => ({
      ...prv,
      config: buildConfigEditor(prv.props, prv.config)
    }))
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.audit.siem.loadFailed'),
      caption: apiErrorMessage(err)
    })
  }
  loading.hide()
  state.loading--
}

/** Bring the status up to date, leaving the form alone. Quiet: the next one will do. */
async function refreshStatus() {
  if (document.hidden || state.loading > 0) {
    return
  }
  try {
    state.status = await answered(API_CLIENT.get('audit/siem/status'))
  } catch {
    // -> Whatever is wrong is said by the next thing somebody asks for
  }
}

async function save() {
  state.loading++
  loading.show()
  try {
    await answered(API_CLIENT.put('audit/siem', { json: payload() }))
    notify({
      type: 'positive',
      message: t('admin.audit.siem.saveSuccess')
    })
    await load()
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.audit.siem.saveFailed'),
      caption: apiErrorMessage(err)
    })
  }
  loading.hide()
  state.loading--
}

/** Send a test event with what is on the form, saved or not. */
async function sendTest() {
  state.isTesting = true
  try {
    await answered(
      API_CLIENT.post('audit/siem/test', {
        // -> Trying the settings out does not depend on having decided to turn them on
        json: { ...payload(), isEnabled: false },
        timeout: TEST_TIMEOUT
      })
    )
    notify({
      type: 'positive',
      message: t('admin.audit.siem.testSuccess')
    })
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.audit.siem.testFailed'),
      caption: apiErrorMessage(err),
      timeout: 20000
    })
  }
  state.isTesting = false
}

// MOUNTED

onMounted(() => {
  load()
  statusTimer = setInterval(refreshStatus, STATUS_INTERVAL)
})

onUnmounted(() => {
  clearInterval(statusTimer)
})

defineExpose({
  load,
  save,
  sendTest,
  isLoading: computed(() => state.loading > 0),
  isTesting: computed(() => state.isTesting),
  canTest: computed(() => provider.value !== null && missingLabels.value.length < 1)
})
</script>

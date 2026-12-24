<template>
  <div class="data-room-entry">
    <w-card class="data-room-entry-card">
      <img
        :src="
          props.status === `ended`
            ? `/_assets/icons/ultraviolet-expired.svg`
            : `/_assets/icons/fluent-security-lock.svg`
        "
        alt=""
        width="72"
        height="72" />
      <h1 class="text-h6 mt-4">{{ heading.title }}</h1>
      <p class="text-body2 mt-2 opacity-70">{{ heading.hint }}</p>

      <!--
        A link that proved right: what is missing is its password, who is coming in, or both. Asked
        together, so that nobody types one and is then stopped at a second question.
      -->
      <w-form v-if="props.secret" ref="form" class="mt-6 w-full text-start" @submit="enter">
        <w-input
          v-if="props.needsPassword"
          v-model="state.password"
          type="password"
          revealable
          autofocus
          autocomplete="off"
          hide-bottom-space
          :label="t(`dataRoom.share.password`)"
          :rules="[(val) => val.length > 0 || t(`dataRoom.entry.passwordMissing`)]"
          lazy-rules="ondemand" />
        <w-input
          v-if="!userStore.authenticated"
          v-model="state.name"
          :class="{ 'mt-3': props.needsPassword }"
          :autofocus="!props.needsPassword"
          autocomplete="name"
          :label="t(`dataRoom.entry.yourName`)"
          :hint="t(`dataRoom.entry.yourNameHint`)"
          :rules="nameRules"
          lazy-rules="ondemand" />
        <div v-if="state.error" class="text-negative text-caption mt-2">{{ state.error }}</div>
        <w-btn
          class="mt-4 w-full"
          unelevated
          color="primary"
          padding="sm lg"
          :loading="state.isEntering"
          :label="t(`dataRoom.entry.enter`)"
          type="submit" />
        <w-btn
          v-if="!userStore.authenticated"
          class="mt-2 w-full"
          flat
          no-caps
          color="primary"
          padding="sm lg"
          :label="t(`dataRoom.entry.haveAccount`)"
          @click="signIn" />
      </w-form>

      <w-btn
        v-else-if="props.status === `refused` && !userStore.authenticated"
        class="mt-6"
        unelevated
        color="primary"
        icon="la:sign-in-alt"
        padding="sm lg"
        :label="t(`common.actions.login`)"
        @click="signIn" />

      <w-btn
        v-else
        class="mt-6"
        outline
        color="primary"
        padding="sm lg"
        :label="t(`dataRoom.entry.toWiki`)"
        to="/" />
    </w-card>
  </div>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { apiErrorMessage } from '@/helpers/apiError'
import { keepSecretForSignIn } from '@/helpers/dataRoomSecret'
import { loginLocation } from '@/helpers/loginRedirect'

import { useDataRoomStore } from '@/stores/dataRoom'
import { useUserStore } from '@/stores/user'

/**
 * What stands in front of a data room: for somebody who opened a link and has no account, and for
 * everybody who may not come in -- who are all told the same, whether there is such a room or not.
 */

// PROPS

const props = defineProps({
  /** The data room store's: `refused`, `ended` or `error`. */
  status: {
    type: String,
    required: true
  },
  /** The secret of a link that is right, and waits for a name or a password. */
  secret: {
    type: String,
    default: null
  },
  /** Whether that link asks for a password as well. */
  needsPassword: {
    type: Boolean,
    default: false
  },
  /** Whether a link was opened and is not good, or no longer. */
  isDeadLink: {
    type: Boolean,
    default: false
  }
})

/** Let in: the room can be opened. */
const emit = defineEmits(['entered'])

// STORES

const dataRoomStore = useDataRoomStore()
const userStore = useUserStore()

// ROUTER

const route = useRoute()
const router = useRouter()

// I18N

const { t } = useI18n()

// DATA

const state = reactive({
  name: '',
  password: '',
  isEntering: false,
  error: ''
})

const form = ref(null)

const nameRules = [(val) => val.trim().length > 0 || t('dataRoom.entry.nameMissing')]

// COMPUTED

const heading = computed(() => {
  if (props.secret) {
    return {
      title: t('dataRoom.entry.invited'),
      hint: props.needsPassword ? t('dataRoom.entry.passwordHint') : t('dataRoom.entry.invitedHint')
    }
  }
  switch (props.status) {
    case 'ended':
      return { title: t('dataRoom.entry.ended'), hint: t('dataRoom.entry.endedHint') }
    case 'error':
      return { title: t('dataRoom.entry.failed'), hint: dataRoomStore.errorMessage }
    default:
      return {
        title: t('dataRoom.entry.refused'),
        hint: props.isDeadLink ? t('dataRoom.entry.deadLink') : t('dataRoom.entry.refusedHint')
      }
  }
})

// METHODS

async function enter() {
  if (state.isEntering || !(await form.value.validate(true))) {
    return
  }
  state.isEntering = true
  state.error = ''
  try {
    await dataRoomStore.enter(route.params.roomKey, {
      secret: props.secret,
      password: state.password,
      name: state.name.trim()
    })
    emit('entered')
  } catch (err) {
    if (err.data?.error === 'dataRoomPasswordWrong') {
      state.error = t('dataRoom.entry.wrongPassword')
    } else {
      // -> 404 is the link revoked since it was opened
      state.error =
        err.response?.status === 404 ? t('dataRoom.entry.deadLink') : apiErrorMessage(err)
    }
  } finally {
    state.isEntering = false
  }
}

/** The link's secret is not in the address any more, so it is kept in this tab for the way back. */
function signIn() {
  if (props.secret) {
    keepSecretForSignIn({ key: route.params.roomKey, secret: props.secret })
  }
  router.push(loginLocation(route.path))
}
</script>

<style scoped lang="scss">
.data-room-entry {
  display: flex;
  min-height: 100%;
  align-items: center;
  justify-content: center;
  padding: 24px 16px 10vh;
}

.data-room-entry-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 440px;
  max-width: 100%;
  padding: 2.5rem 2rem;
  text-align: center;

  h1,
  p {
    margin-bottom: 0;
  }
}
</style>

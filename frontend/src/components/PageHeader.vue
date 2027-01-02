<template>
  <!--
    In the interface's language and direction: the row is chrome -- an icon, then what it is called,
    then what can be done with it -- and on a right-to-left interface it runs from the right. The title
    and description keep the PAGE's direction on their own text, below, which in the editor need not be
    the same one: an editor is not a page path, so the interface there stays in the reader's language.
  -->
  <!-- -> `--page-header-tint`: the hint of the page's color the bar's gradient carries, see `_page-chrome.scss`.
          `--page-header-icon-size`: what the title column gives up beside the icon where the header is
          held to the body's width (`.page-header.is-aligned`, same file) -- nothing for a page with no
          icon, which draws none (the editor draws a button in its place) -->
  <div
    class="page-header flex flex-wrap"
    :style="{
      '--page-header-tint': pageIconColorValue(pageStore.iconColor),
      '--page-header-icon-size': pageStore.icon || isEditing ? iconSize : '0px'
    }"
    :lang="commonStore.locale"
    :dir="siteStore.localeDir(commonStore.locale)">
    <!-- PAGE ICON -->
    <div class="page-header-icon flex-none ps-4 flex items-center">
      <w-btn
        class="rounded"
        v-if="isEditing"
        padding="none"
        :size="iconSize"
        color="primary"
        flat
        :aria-label="t(`editor.props.icon`)"
        :style="{ minHeight: iconSize }">
        <!-- -> The same size the icon has when the page is merely being read; see the branch below -->
        <w-icon :class="iconColorClass" :name="pageStore.icon" :size="iconSize" />
        <!-- -> Not `v-model`: writing the store is only half of what picking an icon means here, and
                the other half is telling the editor the page changed. See `setIcon`. -->
        <w-menu content-class="shadow-7">
          <icon-picker-dialog :model-value="pageStore.icon" @update:model-value="setIcon" />
        </w-menu>
      </w-btn>
      <!-- -> Through `--page-header-icon-compact`, which the collapsed header sets to shrink the icon's
              box and not only its drawing; see `_page-chrome.scss` -->
      <w-icon
        class="rounded"
        :class="iconColorClass"
        v-else
        :name="pageStore.icon"
        :size="`var(--page-header-icon-compact, ${iconSize})`" />
    </div>
    <!-- PAGE HEADER -->
    <!--
      In the editor the title and the description are the fields, edited where they sit rather than
      through a button and a popup. They keep the heading type they have when the page is being read:
      what tells an author they can type here is the hover tint and the caret, not a box drawn around
      the text.

      The text is NOT interpolated into the editable elements. Vue would rewrite the text node on every
      keystroke as the store echoes it back, and a rewritten text node puts the caret at the start of
      it. `syncEditable` writes it instead, and only when the two have actually diverged.
    -->
    <!--
      Centred rather than top-aligned: with no description the title is the only line in this column,
      and left at the top it sat above the middle of the icon beside it. A page that has one is taller
      than everything else in the row, so there is nothing to centre and this changes nothing.
    -->
    <!--
      The title and description are the page's own words, so they take its language and direction --
      on the text alone rather than on the column, which would push them to the far side of the icon
      they belong to.
    -->
    <div
      class="page-header-text min-w-0 flex-1 flex flex-col justify-center p-2 sm:p-4"
      :lang="pageStore.locale">
      <div class="text-h4 page-header-title">
        <span
          v-if="isEditing"
          ref="titleEl"
          class="page-header-editable"
          :dir="contentDir"
          :class="{ 'is-empty': !pageStore.title }"
          contenteditable="plaintext-only"
          role="textbox"
          aria-multiline="false"
          :aria-label="t(`editor.props.title`)"
          :data-placeholder="t(`editor.props.title`)"
          @input="onEditableInput(`title`, $event)"
          @blur="onEditableBlur(`title`, $event)"
          @keydown.enter.prevent="$event.target.blur()" />
        <span v-else :dir="contentDir">{{ pageStore.title }}</span>
      </div>
      <div class="text-subtitle2 page-header-subtitle">
        <span
          v-if="isEditing"
          ref="descriptionEl"
          class="page-header-editable"
          :dir="contentDir"
          :class="{ 'is-empty': !pageStore.description }"
          contenteditable="plaintext-only"
          role="textbox"
          aria-multiline="false"
          :aria-label="t(`editor.props.shortDescription`)"
          :data-placeholder="t(`editor.props.shortDescription`)"
          @input="onEditableInput(`description`, $event)"
          @blur="onEditableBlur(`description`, $event)"
          @keydown.enter.prevent="$event.target.blur()" />
        <span v-else :dir="contentDir">{{ pageStore.description }}</span>
      </div>
    </div>
    <!-- PAGE ACTIONS -->
    <!--
      `has-editor-actions` is what keeps this row on a phone, where it is otherwise hidden: what it
      holds while a page is being read is a handful of icons for a wide screen, but while a page is
      being WRITTEN it holds the only way to save or to get back out. See the stylesheet.
    -->
    <div
      class="page-header-actions flex-none p-4 flex items-center justify-end"
      :class="{ 'has-editor-actions': hasEditorActions }">
      <template v-if="!editorStore.isActive">
        <!--
          Watching a page is a state of it, so the button IS the state: filled and orange while the
          page is watched, an outline in grey while it is not. Same orange as Edit, because both are
          this reader's own hold on the page rather than decoration.

          `mdi` rather than the `la` this row otherwise uses, because Line Awesome has no filled bell
          to switch TO: its bell and its bell-solid carry an identical body in Iconify, so that pair
          drew one drawing in two colours. (Names left unquoted on purpose — the icon bundler scans
          this file for quoted references and would keep bundling an icon nothing draws.)

          Not offered on a redirection: a watch is an offer to be told when a page's content changes,
          and nobody is reading this one — they are passing through it.
        -->
        <w-btn
          class="ms-4"
          :class="{ 'is-ringing': state.bellRinging }"
          v-if="userStore.authenticated && !isRedirect"
          flat
          dense
          :icon="pageStore.isWatching ? `mdi:bell` : `la:bell`"
          :color="pageStore.isWatching ? `deep-orange-9` : `grey`"
          :aria-label="pageStore.isWatching ? t(`common.page.unwatch`) : t(`common.page.watch`)"
          :aria-pressed="pageStore.isWatching"
          @click="toggleWatch">
          <w-tooltip>
            {{ pageStore.isWatching ? t('common.page.unwatch') : t('common.page.watch') }}
          </w-tooltip>
        </w-btn>
        <w-btn
          class="ms-4"
          v-if="siteStore.theme.showPrintBtn"
          flat
          dense
          icon="la:print"
          color="grey"
          :aria-label="t(`common.actions.print`)"
          @click="printPage">
          <w-tooltip>{{ t('common.actions.print') }}</w-tooltip>
        </w-btn>
        <!--
          Only for whoever reviews this page: the server answers `canReview` from the approval rules
          and the reviewer's own permissions — with the page itself — so nothing here has to know how
          that is decided, or ask about it.

          An empty queue is grey and an empty tray, sitting with Print as one more thing available
          rather than one more thing to do; something waiting fills the tray and turns it orange, the
          colour this row uses for what belongs to the reader. The count is on the badge either way.

          A redirection takes no suggestions -- see the button below -- so there is never a queue on
          one to review.
        -->
        <w-btn
          class="ms-4"
          v-if="pageStore.canReview && !isRedirect"
          flat
          dense
          :color="pendingCount > 0 ? `deep-orange-9` : `grey`"
          :aria-label="t(`inbox.pendingReview`)">
          <!--
            The badge is a sibling of the icon, not a child of it: WIcon renders a bare `<svg>` and no
            slot, so anything written inside it is dropped — and an HTML badge could not live inside an
            SVG in any case. It floats against the button, which is the positioned box here.
          -->
          <w-icon :name="pendingCount > 0 ? `mdi:inbox-full` : `la:inbox`" />
          <w-badge
            v-if="pendingCount > 0"
            color="deep-orange-9"
            text-color="white"
            rounded
            floating>
            <strong>{{ pendingCount }}</strong>
          </w-badge>
          <w-tooltip>{{ t('inbox.pendingReview') }}</w-tooltip>
          <!--
            Down from the button's far edge, like every other menu hanging off this row: the panel is
            wider than the button and the button is near the end of the row, so aligning the edges on
            that side is what keeps it on screen -- the right ones, or the left ones on a right-to-left
            interface, where the actions are at the left of the window.
          -->
          <w-menu
            class="translucent-menu"
            :anchor="`bottom ${endSide}`"
            :self="`top ${endSide}`"
            auto-close>
            <w-list padding style="min-width: 320px">
              <w-item v-if="pendingCount < 1">
                <w-item-section>
                  <w-item-label caption>{{ t('inbox.reviewNone') }}</w-item-label>
                </w-item-section>
              </w-item>
              <w-item
                v-for="submission of pageStore.pendingSubmissions"
                :key="submission.id"
                clickable
                @click="reviewSubmission(submission)">
                <w-item-section class="items-center" avatar>
                  <w-icon class="text-deep-orange-9" name="la:file-alt" size="sm" />
                </w-item-section>
                <w-item-section>
                  <w-item-label>
                    {{ submission.author.name || t('inbox.reviewUnknownAuthor') }}
                  </w-item-label>
                  <w-item-label caption>{{ humanizeDate(submission.createdAt) }}</w-item-label>
                </w-item-section>
                <w-item-section side v-if="submission.isStale">
                  <w-badge color="warning" rounded>{{ t('inbox.reviewStale') }}</w-badge>
                </w-item-section>
              </w-item>
            </w-list>
          </w-menu>
        </w-btn>
      </template>
      <template v-if="editorStore.isActive">
        <!--
          Whoever else has this page open in an editor. Renders nothing when that is nobody, which is
          also what it renders whenever there is no collaboration session at all.
        -->
        <collab-presence class="me-2" />
        <w-btn
          class="ms-4 acrylic-btn"
          icon="la:question-circle"
          flat
          color="grey"
          :href="siteStore.docsBase + `/guide/editors/${editorStore.editor}`"
          target="_blank"
          type="a">
          <w-tooltip>{{ t(`common.actions.viewDocs`) }}</w-tooltip>
        </w-btn>
      </template>
      <!--
        Not `v-else-if` on the block below: changes made from the page properties panel put the header
        into the pending state without an editor behind it, and hiding Edit there left no way back into
        the content at all. Ahead of the commit actions so those stay rightmost.
      -->
      <!--
        Disabled rather than hidden on a page locked against edits, with the reason in its tooltip: a
        button that vanishes says nothing, and the reader may well hold the permission it used to need.
        The span is what the tooltip hangs on, since a disabled button takes no hover of its own.
      -->
      <template v-if="!editorStore.isActive && userStore.can(`write:pages`)">
        <span v-if="pageStore.isEditLocked" class="ms-4 inline-flex" data-tooltip-anchor>
          <w-btn
            class="acrylic-btn"
            flat
            icon="la:edit"
            color="deep-orange-9"
            :label="t(`common.actions.edit`)"
            :aria-label="t(`common.actions.edit`)"
            no-caps
            disabled />
          <w-tooltip>{{ t('editor.editLockedTooltip') }}</w-tooltip>
        </span>
        <w-btn
          v-else
          class="acrylic-btn ms-4"
          flat
          icon="la:edit"
          color="deep-orange-9"
          :label="t(`common.actions.edit`)"
          :aria-label="t(`common.actions.edit`)"
          no-caps
          @click="editPage" />
      </template>
      <!--
        For a reader who may read the page but not change it, and whose groups an approval rule lets
        suggest edits to it. Same place and same shape as Edit, because it is the same intent -- what
        differs is where the result goes.

        Never on a redirection. A suggestion is a rewrite of a page's text put in front of a reviewer,
        and a redirection has no text -- what it has is a target, which is a decision about where a
        path leads rather than a contribution to read. The server still answers `canSuggestEdits` from
        the approval rules, which are written against paths and know nothing about editors; this is
        the one place that asks for it.
      -->
      <template v-else-if="!editorStore.isActive && pageStore.canSuggestEdits && !isRedirect">
        <span v-if="pageStore.isEditLocked" class="ms-4 inline-flex" data-tooltip-anchor>
          <w-btn
            class="acrylic-btn"
            flat
            icon="la:edit"
            color="deep-orange-9"
            :label="t(`common.actions.suggestEdits`)"
            :aria-label="t(`common.actions.suggestEdits`)"
            no-caps
            disabled />
          <w-tooltip>{{ t('editor.editLockedTooltip') }}</w-tooltip>
        </span>
        <w-btn
          v-else
          class="acrylic-btn ms-4"
          flat
          icon="la:edit"
          color="deep-orange-9"
          :label="
            pageStore.hasOpenSuggestion
              ? t(`common.actions.continueSuggestion`)
              : t(`common.actions.suggestEdits`)
          "
          :aria-label="
            pageStore.hasOpenSuggestion
              ? t(`common.actions.continueSuggestion`)
              : t(`common.actions.suggestEdits`)
          "
          no-caps
          @click="suggestEdits" />
      </template>
      <template v-if="editorStore.isActive || editorStore.hasPendingChanges">
        <w-btn
          class="acrylic-btn ms-2"
          flat
          icon="la:times"
          color="negative"
          :label="
            editorStore.hasPendingChanges ? t(`common.actions.discard`) : t(`common.actions.close`)
          "
          :aria-label="
            editorStore.hasPendingChanges ? t(`common.actions.discard`) : t(`common.actions.close`)
          "
          no-caps
          @click="discardChanges" />
        <w-btn
          class="acrylic-btn ms-2"
          v-if="isSuggesting"
          flat
          icon="la:paper-plane"
          color="positive"
          :label="t(`common.actions.submitEdits`)"
          :aria-label="t(`common.actions.submitEdits`)"
          :disabled="!editorStore.hasPendingChanges"
          no-caps
          @click="submitSuggestion" />
        <w-btn
          class="acrylic-btn ms-2"
          v-else-if="editorStore.mode === `create`"
          flat
          icon="la:check"
          color="positive"
          :label="t(`editor.createPage`)"
          :aria-label="t(`editor.createPage`)"
          no-caps
          @click="createPage" />
        <w-btn-group class="ms-2" v-else flat>
          <w-btn
            class="acrylic-btn"
            flat
            icon="la:check"
            color="positive"
            :label="t(`common.actions.saveChanges`)"
            :aria-label="t(`common.actions.saveChanges`)"
            :disabled="!editorStore.hasPendingChanges"
            no-caps
            @click.exact="saveChanges(false)"
            @click.ctrl.exact="saveChanges(true)" />
          <template v-if="editorStore.isActive">
            <w-separator vertical dark />
            <w-btn
              class="acrylic-btn"
              flat
              icon="la:check-double"
              color="positive"
              :aria-label="t(`common.actions.saveAndClose`)"
              :disabled="!editorStore.hasPendingChanges"
              @click="saveChanges(true)">
              <w-tooltip>{{ t(`common.actions.saveAndClose`) }}</w-tooltip>
            </w-btn>
          </template>
        </w-btn-group>
      </template>
    </div>
  </div>
</template>

<script setup>
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch
} from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'

import { dialog } from '@/composables/dialog'
import { loading } from '@/composables/loading'
import { notify } from '@/composables/notify'
import { savePage } from '@/composables/pageSave'
import { useMinWidth } from '@/composables/screen'

import { useCommonStore } from '@/stores/common'
import { useEditorStore } from '@/stores/editor'
import { useFlagsStore } from '@/stores/flags'
import { usePageStore } from '@/stores/page'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

import CollabPresence from '@/components/CollabPresence.vue'
import IconPickerDialog from '@/components/IconPickerDialog.vue'
import { apiErrorMessage } from '@/helpers/apiError'
import { pageIconColorClass, pageIconColorValue } from '@/helpers/pageIconColors'

/**
 * How long the bell swings for, in milliseconds. Matches the `w-bell-ring` animation below — the class
 * has to come off once it has played, or the next watch would not play it again.
 */
const BELL_RING_MS = 700

// STORES

const commonStore = useCommonStore()
const editorStore = useEditorStore()
const flagsStore = useFlagsStore()
const pageStore = usePageStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// ROUTER

const router = useRouter()
const route = useRoute()

// I18N

const { t } = useI18n()

// COMPUTED

/**
 * At or above the `sm` breakpoint (`css/tailwind.css`), which is this app's phone boundary — below it
 * the header is compacted, since a 64px icon and a 34px title over a row of icons is most of a phone
 * screen before the page has said anything.
 */
const isAtLeastSm = useMinWidth(600)
const isPhoneViewport = computed(() => !isAtLeastSm.value)

/**
 * The page icon, halved on a phone.
 *
 * Bound rather than left to a media query: `WIcon` renders `size` as an inline `font-size`, which no
 * stylesheet can outrank without `!important`.
 */
const iconSize = computed(() => (isPhoneViewport.value ? '32px' : '64px'))

/** The page's own icon color, or the site's primary color when it has none. */
const iconColorClass = computed(() => pageIconColorClass(pageStore.iconColor))

/** The direction the page's own locale is written in, for its title and description. */
const contentDir = computed(() => siteStore.localeDir(pageStore.locale))

/**
 * The physical side the row ends on, which is the side the action buttons are near and so the side a
 * menu hanging off one of them aligns to. `WMenu` places in physical terms, being positioned against
 * the window rather than laid out in the row.
 */
const endSide = computed(() =>
  siteStore.localeDir(commonStore.locale) === 'rtl' ? 'left' : 'right'
)

/**
 * Whether this row holds an editor's own controls — Save, Discard, Submit — rather than only the
 * actions offered to a reader. Those must survive the phone layout: the properties panel puts the
 * header into the pending state with no editor open, so `isActive` alone is not the question.
 */
const hasEditorActions = computed(() => editorStore.isActive || editorStore.hasPendingChanges)

/**
 * Suggesting an edit rather than making one: the editor is open on a submission, and everything about
 * the page other than its content is out of scope.
 */
const isSuggesting = computed(() => editorStore.isActive && editorStore.mode === 'suggest')

/**
 * Editing the page itself, which is what makes the icon, title and description editable in place.
 * Excludes suggest mode, where those are page properties the submitter has no say over.
 */
const isEditing = computed(() => editorStore.isActive && !isSuggesting.value)

/** How many suggestions are waiting on this page, which is what the review badge counts. */
const pendingCount = computed(() => pageStore.pendingSubmissions.length)

/**
 * Whether this is a redirection — one being read, edited or created alike, since `pageCreate` puts the
 * editor on the page store as well.
 *
 * What it takes out of this row is everything addressed to a READER of the page: watching it,
 * suggesting a change to it, and reviewing the suggestions. Nobody stays on a redirection long enough
 * for any of those to mean anything. The title, the icon and Edit stay, because those belong to
 * whoever maintains it.
 */
const isRedirect = computed(() => pageStore.editor === 'redirect')

// DATA

const state = reactive({
  /**
   * Whether the bell is mid-swing. Set for as long as the animation runs and cleared afterwards, so
   * that watching a page again a minute later rings it again — a class left on plays once and never
   * plays a second time.
   */
  bellRinging: false,
  /**
   * Whether a save is on the wire. Read only by `savePageFromShortcut`, where the keystroke can repeat
   * faster than the request comes back; see the note there.
   */
  isSaving: false
})

// REFS

/** The two in-place fields, which only exist while the page itself is being edited. */
const titleEl = ref(null)
const descriptionEl = ref(null)

// WATCHERS

/*
  Opening the editor is what mounts the two fields, so it is also what fills them. `immediate` covers
  arriving with the editor already open, where the elements appear in the same tick as this runs.
*/
watch(
  () => isEditing.value,
  (editing) => editing && seedEditables(),
  { immediate: true }
)

/*
  Changed from somewhere else -- the properties panel edits both of these, and a save replaces the whole
  page -- so the field follows. A change that came FROM the field is already in the element and
  `syncEditable` leaves it alone.
*/
watch(
  () => pageStore.title,
  (title) => syncEditable(titleEl.value, title)
)
watch(
  () => pageStore.description,
  (description) => syncEditable(descriptionEl.value, description)
)

// LIFECYCLE

/*
  Ctrl+S in an editor, emitted by whichever editor is open (`EditorMarkdown.vue`). The listener lives
  here because the buttons do.
*/
onMounted(() => {
  EVENT_BUS.on('savePage', savePageFromShortcut)
})

onBeforeUnmount(() => {
  EVENT_BUS.off('savePage', savePageFromShortcut)
})

// METHODS

/**
 * The keyboard asking for the Save button.
 *
 * Which button that is depends on the mode -- a suggestion is submitted, a page that has no row yet is
 * created through the save-as dialog, everything else is saved in place -- so this dispatches the same
 * three ways the template does, and stays disabled where they are. A shortcut that saved a page the
 * button in front of the author could not would be a different action wearing its name.
 */
function savePageFromShortcut() {
  if (isSuggesting.value) {
    if (editorStore.hasPendingChanges) {
      submitSuggestion()
    }
    return
  }
  if (editorStore.mode === 'create') {
    // -> No pending-changes guard, matching its button: a page being created has nothing to compare to
    createPage()
    return
  }
  /*
    `state.isSaving` is only ever consulted here. A button cannot be pressed thirty times a second, but
    Ctrl+S held down auto-repeats, and every repeat that landed before the answer came back would write
    another version into the page's history. The two branches above need no such guard: both open a
    dialog, which takes the focus off the editor and ends the repeat.
  */
  if (editorStore.hasPendingChanges && !state.isSaving) {
    saveChanges(false)
  }
}

/**
 * Put a value into a contenteditable without disturbing a caret that is already in it.
 *
 * Writing `textContent` replaces the node's text and collapses the selection to its start, so it is
 * only done when the element and the store have actually diverged — which is never mid-keystroke,
 * since the keystroke is where the store's value came from.
 */
function syncEditable(el, value) {
  if (el && el.textContent !== (value ?? '')) {
    el.textContent = value ?? ''
  }
}

/** Both fields, from the store. Call after they mount; they do not exist outside the editor. */
async function seedEditables() {
  await nextTick()
  syncEditable(titleEl.value, pageStore.title)
  syncEditable(descriptionEl.value, pageStore.description)
}

/**
 * The icon picked from the header.
 *
 * The same two steps the title and the description take below, and for the same reason: an icon is part
 * of the page, so changing it has to leave the editor holding an unsaved change. Bound through the event
 * rather than `v-model` because that wrote the store and nothing else -- Save Changes stayed disabled
 * until something else was edited, and closing the editor threw the new icon away without a word.
 */
function setIcon(icon) {
  pageStore.icon = icon
  editorStore.lastChangeTimestamp = Temporal.Now.instant()
}

function onEditableInput(field, event) {
  // -> Clearing the field leaves a browser-inserted `<br>` behind, which contributes nothing to the
  //    text but does hold a second line open under the placeholder
  if (event.target.textContent === '' && event.target.innerHTML !== '') {
    event.target.innerHTML = ''
  }
  pageStore[field] = event.target.textContent
  // -> What the tag editor and the properties panel do for their own edits: the header is a place a
  //    page gets changed, so it owes the same "unsaved changes" signal
  editorStore.lastChangeTimestamp = Temporal.Now.instant()
}

/*
  Tidied on the way out rather than as it is typed: a pasted line break or a run of spaces has no
  business in a title, but collapsing them under the caret would move it while someone is still going.
*/
function onEditableBlur(field, event) {
  const tidied = event.target.textContent.replace(/\s+/g, ' ').trim()
  if (tidied !== pageStore[field]) {
    pageStore[field] = tidied
    editorStore.lastChangeTimestamp = Temporal.Now.instant()
  }
  syncEditable(event.target, tidied)
}

async function discardChanges() {
  const hadPendingChanges = editorStore.hasPendingChanges
  const wasSuggesting = isSuggesting.value

  /*
    Thrown away, which is said before anything navigates: the router asks before leaving an editor
    with unsaved edits, and the browser buffer keeps whatever is unsaved when the editor closes --
    neither of which is what the author just asked for.
  */
  editorStore.settleChanges()

  /*
    Abandoning a page that is being written, which is a different thing from reverting an edit: there
    is nothing stored to go back to, so the editor closes and the reader is put back on the site.

    `isActive` is part of the test, not just the mode. This button also appears with no editor open at
    all -- the properties panel writes straight to the page store, and this is how those changes are
    dropped -- and that is an edit to a page that exists, however the editor was last used.
  */
  if (editorStore.isActive && editorStore.mode === 'create') {
    editorStore.closeEditor()

    /*
      Is it the home page in create mode? In whichever locale it was being written -- the test used to
      name `en`, which meant abandoning the FRENCH home page dropped the reader onto the English site
      root with no welcome screen and no explanation.
    */
    const localeRoot = siteStore.localeUrlPrefix(pageStore.locale) || '/'
    if (pageStore.path === '' || pageStore.path === 'home') {
      siteStore.overlay = 'Welcome'
    }

    router.replace(localeRoot)
    return
  }

  loading.show()
  try {
    /*
      The page is put back, and only then does the editor close. The other order draws the page view
      for a moment at the route the editor was on, which a redirection reads as "nobody is holding
      me" and acts on -- taking the author to its target instead of back to the page they discarded.
    */
    // -> Every field of it, not just `isActive`, and the editor's own path with them: see
    //    `leaveEditor`. `cancelPageEdit` has already navigated, so this only settles the state.
    await pageStore.cancelPageEdit()
    await pageStore.leaveEditor()
    if (hadPendingChanges) {
      notify({
        type: 'positive',
        // -> Nothing was reverted in the suggest case: the page never changed, the draft did
        message: wasSuggesting
          ? t('common.page.suggestDiscarded')
          : 'Page has been reverted to the last saved state.'
      })
    }
  } catch (err) {
    // -> The editor closes either way: the reader asked to leave it, and a page that would not
    //    reload is not a reason to keep them in it
    await pageStore.leaveEditor()
    notify({
      type: 'negative',
      message: 'Failed to reload page state.'
    })
  }
  loading.hide()
}

async function saveChanges(closeAfter = false) {
  // -> A reason is recorded on the version a save produces, and changing only the owners produces none
  if (siteStore.features.reasonForChange !== 'off' && editorStore.hasPendingPageChanges) {
    dialog({
      component: defineAsyncComponent(() => import('../components/PageReasonForChangeDialog.vue')),
      componentProps: {
        required: siteStore.features.reasonForChange === 'required'
      }
    }).onOk(async ({ reason }) => {
      editorStore.$patch({
        reasonForChange: reason
      })
      saveChangesCommit(closeAfter)
    })
  } else {
    saveChangesCommit(closeAfter)
  }
}

async function saveChangesCommit(closeAfter = false) {
  await processPendingAssets()
  loading.show()
  state.isSaving = true
  try {
    if (!(await savePage(t))) {
      return
    }
    notify({
      type: 'positive',
      message: 'Page saved successfully.'
    })
    if (closeAfter) {
      /*
        The editor closes onto the page it was opened on — `editorExitPath`, which for a redirection
        carries the query that stops the page taking the author straight to the target they have just
        chosen. `leaveEditor` navigates before it closes anything, which is what keeps that query in
        front of the page view rather than behind it.
      */
      await pageStore.leaveEditor()
    }
  } catch (err) {
    notify({
      type: 'negative',
      message: 'Failed to save page changes.',
      caption: err.message
    })
  } finally {
    state.isSaving = false
    loading.hide()
  }
}

async function createPage() {
  // Handle home page creation flow
  if (pageStore.path === 'home') {
    await processPendingAssets()
    loading.show()
    try {
      await pageStore.pageSave()
      notify({
        type: 'positive',
        message: 'Homepage created successfully.'
      })
      editorStore.closeEditor()
      // -> The home page that was just written, not the site root: unprefixed, the router sends it to
      //    the PRIMARY locale, so creating the French home page landed on the English one
      router.replace(pageStore.editorExitPath)
    } catch (err) {
      notify({
        type: 'negative',
        message: 'Failed to create homepage.',
        caption: err.message
      })
    }
    loading.hide()
    return
  }

  // All other pages
  dialog({
    component: defineAsyncComponent(() => import('../components/TreeBrowserDialog.vue')),
    componentProps: {
      mode: 'savePage',
      folderPath: '',
      itemTitle: pageStore.title,
      itemFileName: pageStore.path,
      // -> A path somebody already asked for -- the missing page they followed a link to -- is
      //    offered as it is, rather than replaced with one made from the title
      keepPath: editorStore.pathChosen,
      locale: pageStore.locale
    }
  }).onOk(async ({ path, title, locale }) => {
    pageStore.$patch({
      title,
      path,
      // -> The dialog is where the locale is settled for a page that has none yet, so what it
      //    hands back is what the page is written in
      locale
    })
    /*
      After the patch above, and before the save: pending assets are uploaded into the folder the page
      is in, and until this dialog answered, the page was not anywhere yet. Uploading first would have
      filed everything pasted into a new page against wherever the editor was opened from.
    */
    await processPendingAssets()

    loading.show()
    try {
      await pageStore.pageSave()
      notify({
        type: 'positive',
        message: 'Page created successfully.'
      })
      editorStore.closeEditor()
    } catch (err) {
      notify({
        type: 'negative',
        message: 'Failed to create page.',
        caption: err.message
      })
    }
    loading.hide()
  })
}

async function processPendingAssets() {
  if (editorStore.pendingAssets?.length > 0) {
    return new Promise((resolve, reject) => {
      dialog({
        component: defineAsyncComponent(
          () => import('../components/UploadPendingAssetsDialog.vue')
        ),
        persistent: true
      })
        .onOk(resolve)
        .onCancel(reject)
    })
  }
}

/**
 * Into the editor, which is a navigation and nothing else.
 *
 * The page view's route watcher is what opens it — `/_edit/...` is its branch, and it calls
 * `pageEdit` with the path and locale out of the URL. Opening it from here as well would load the
 * page twice and, worse, would leave the editor open at an address that says nothing about it.
 */
function editPage() {
  router.push(pageStore.editPath)
}

/**
 * Open the editor on an edit suggestion. Picks up the reader's own pending suggestion if they have
 * one, which the server decides -- see `pageSuggest`.
 */
async function suggestEdits() {
  loading.show()
  try {
    await pageStore.pageSuggest()
  } catch (err) {
    notify(
      err.message === 'ERR_PAGE_EDIT_LOCKED'
        ? { type: 'negative', message: t('editor.editLocked'), caption: t('editor.editLockedHint') }
        : { type: 'negative', message: t('common.page.suggestFailed'), caption: err.message }
    )
  }
  loading.hide()
}

/**
 * Send the suggestion, asking a guest who they are first: nothing else records that, and a reviewer
 * has to be able to answer them.
 */
async function submitSuggestion() {
  if (!userStore.authenticated) {
    dialog({
      component: defineAsyncComponent(() => import('../components/SuggestionGuestDialog.vue'))
    }).onOk((guest) => submitSuggestionCommit(guest))
    return
  }
  submitSuggestionCommit()
}

async function submitSuggestionCommit(guest = {}) {
  loading.show()
  try {
    await pageStore.pageSubmitSuggestion(guest)
    // -> Back to the page as everyone else sees it: what was typed is now a suggestion waiting for a
    //    reviewer, not a version of the page, so leaving the editor open on it would be a lie
    editorStore.closeEditor()
    await pageStore.pageLoad({ id: pageStore.id })
    notify({
      type: 'positive',
      message: t('common.page.suggestSubmitted'),
      // -> Only an account can be matched to a suggestion afterwards, so only a logged in author is
      //    told they can come back to it; for a guest that would be a promise nothing here can keep
      caption: userStore.authenticated
        ? t('common.page.suggestSubmittedHint')
        : t('common.page.suggestSubmittedHintGuest')
    })
  } catch (err) {
    notify({
      type: 'negative',
      message: t('common.page.suggestSubmitFailed'),
      caption: apiErrorMessage(err)
    })
  }
  loading.hide()
}

function printPage() {
  window.print()
}

function humanizeDate(val) {
  return userStore.formatDateTime(t, val)
}

/**
 * Open one suggestion for review, remembering where it was opened from.
 *
 * `from=page` is what sends the reviewer back here when they are done, rather than to the inbox queue
 * they never came through.
 */
function reviewSubmission(submission) {
  router.push({ path: `/_inbox/review/${submission.id}`, query: { from: 'page' } })
}

/**
 * Watch the page, or stop watching it.
 *
 * The bell rings on the way IN only: a swing is the page announcing that it will now tell you about
 * itself, and playing the same flourish for switching that off would say the opposite thing with the
 * same gesture. The store moves before the request answers, so the icon flips under the pointer.
 */
async function toggleWatch() {
  const watching = !pageStore.isWatching
  if (watching) {
    state.bellRinging = true
    setTimeout(() => {
      state.bellRinging = false
    }, BELL_RING_MS)
  }
  try {
    await pageStore.pageWatch(watching)
  } catch (err) {
    notify({
      type: 'negative',
      message: t(watching ? 'common.page.watchFailed' : 'common.page.unwatchFailed'),
      caption: err.message
    })
  }
}

function notImplemented() {
  notify({
    type: 'negative',
    message: 'Not implemented'
  })
}
</script>

<style scoped lang="scss">
/*
  The phone layout of this row.

  The actions go, all of them -- Watch, Print, the review queue, Edit -- because they are icons squeezed
  against the right edge of a row that has no room for the title as it is. Nothing is lost that is not
  reachable elsewhere: Print is the browser's own menu, and a page is edited on a machine with a
  keyboard. An editor already open keeps its controls, or there would be no way to save or leave it.

  The title's own size comes down on the same breakpoint, and the text column's padding with it -- which
  together are most of what brings the bar's height down, `_page-chrome.scss` taking the fixed 95px off
  there. Both live in that stylesheet rather than here: they are worn by every header, and a scoped rule
  reaches only this one's markup.
*/
@media (max-width: $breakpoint-xs-max) {
  .page-header-actions:not(.has-editor-actions) {
    display: none;
  }
}

/*
  The bell swinging as a page starts being watched.

  On the icon inside the button rather than on the button itself, so the ripple, the hover tint and the
  hit area all stay where they are while only the drawing moves. `transform-origin` at the top centre
  is what makes it swing from its mounting instead of spinning about its middle.

  `:deep`, because the icon is rendered by `WBtn` and a scoped rule would not reach into it.
*/
.is-ringing :deep(svg) {
  animation: w-bell-ring 0.7s ease-in-out;
  transform-origin: top center;
}

@keyframes w-bell-ring {
  0% {
    transform: rotate(0);
  }
  15% {
    transform: rotate(18deg);
  }
  30% {
    transform: rotate(-14deg);
  }
  45% {
    transform: rotate(10deg);
  }
  60% {
    transform: rotate(-7deg);
  }
  75% {
    transform: rotate(4deg);
  }
  100% {
    transform: rotate(0);
  }
}

/* -> A swinging bell says nothing the colour change does not; for a reader who asked for less motion
   it is noise with a vestibular cost, so it simply does not swing. */
@media (prefers-reduced-motion: reduce) {
  .is-ringing :deep(svg) {
    animation: none;
  }
}
/* -> Twinned under the Reduce Motion profile setting; see `css/_animation.scss` */
.body--reduce-motion .is-ringing :deep(svg) {
  animation: none;
}

/*
  The two headings, while they are also the fields.

  No border and no focus ring: at rest each one has to read exactly as it does when the page is being
  read, which is the whole point of editing them where they sit. What says "type here" is the hover
  tint, the caret, and -- while a field is empty -- the placeholder below.

  The padding is cancelled by an equal negative margin, so the text keeps the position it has outside
  the editor and only the tint is inset from it.
*/
.page-header-editable {
  display: inline-block;
  padding: 0 4px;
  margin: 0 -4px;
  border-radius: 4px;
  outline: none;
  cursor: text;
  transition: background-color 0.15s var(--ease-standard);

  /* -> Of the text's own colour, so that the tint shows on the bar regardless of what colour that is */
  &:hover {
    background-color: color-mix(in srgb, currentcolor 8%, transparent);
  }
  &:focus {
    background-color: color-mix(in srgb, currentcolor 12%, transparent);
  }
}

/*
  Keyed off the store rather than `:empty`, which a cleared field can fail: the browser leaves a `<br>`
  behind and the element stops counting as empty even though it looks it.
*/
.page-header-editable.is-empty::before {
  content: attr(data-placeholder);
  opacity: 0.4;
  /* -> Decoration: it must not be selectable, and it must never end up in the value */
  pointer-events: none;
  user-select: none;
}
</style>

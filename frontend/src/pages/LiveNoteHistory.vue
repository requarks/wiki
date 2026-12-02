<template>
  <!--
    Its own layout, as the Tags screen is and in its shape: a card floating centred over a dark ground,
    rather than a column under `LiveNoteLayout`. A list of notes is browsed to, not opened from a link,
    and there is no editor here for that layout to frame.
  -->
  <w-layout>
    <w-header><header-nav /></w-header>
    <w-page-container class="layout-notes">
      <div class="layout-notes-card">
        <div v-if="!notesEnabled" class="layout-notes-disabled">
          <w-icon class="page-placeholder-icon" name="la:sticky-note" />
          <div class="text-h6">{{ t('liveNote.disabled') }}</div>
          <div class="text-body2 mt-1 opacity-60">{{ t('liveNote.disabledHint') }}</div>
        </div>
        <template v-else>
          <!--
            The one thing this screen is for besides getting back to a note, on the card's own
            surface above everything else. A guest may read notes but never create one, and is offered
            to sign in instead, which comes back here; anybody else who may not create notes gets no
            band at all.
          -->
          <div v-if="hasHead" class="layout-notes-head">
            <!-- -> Decoration alone: a few notes scattered either side of the button -->
            <div class="layout-notes-deco" aria-hidden="true">
              <span v-for="sheet of [`a`, `b`, `c`, `d`]" :key="sheet" :class="`is-${sheet}`">
                <span /><span /><span />
              </span>
            </div>
            <w-btn
              v-if="liveNoteStore.canCreate"
              unelevated
              size="md"
              icon="la:plus"
              color="primary"
              padding="sm xl"
              :label="t(`common.createPage.liveNote`)"
              @click="createLiveNote" />
            <w-btn
              v-else
              unelevated
              size="md"
              icon="la:sign-in-alt"
              color="primary"
              padding="sm xl"
              :label="t(`common.actions.login`)"
              :to="loginLocation(`/_notes`)" />
          </div>

          <w-page class="layout-notes-pane" :class="{ 'is-top': !hasHead }">
            <!--
              Two lists, for a signed-in reader: the notes this browser opened, and the ones this
              account created (`GET /sites/:siteId/notes`). A guest has no notes of
              its own, and gets the first list under a plain heading instead of a tab strip of one.
            -->
            <div class="section-header">
              <w-tabs
                v-if="userStore.authenticated"
                :model-value="tab"
                dense
                no-caps
                inline-label
                :aria-label="t(`liveNote.history.title`)"
                @update:model-value="setTab">
                <w-tab name="recent" icon="la:history" :label="t(`liveNote.history.recent`)" />
                <w-tab name="mine" icon="la:user-edit" :label="t(`liveNote.history.mine`)" />
              </w-tabs>
              <div v-else>{{ t('liveNote.history.recent') }}</div>
              <div v-if="tab === `recent`" class="layout-notes-hint">
                {{ t('liveNote.history.hint') }}
              </div>
              <!-- -> Dense, with its size and weight set back from the bar's, as the profile's is -->
              <w-input
                v-else
                v-model="mine.search"
                class="layout-notes-search text-sm font-normal"
                dense
                clearable
                :placeholder="t(`liveNote.history.search`)"
                :aria-label="t(`liveNote.history.search`)">
                <template #prepend
                  ><w-icon class="opacity-50" name="la:search" size="20px"
                /></template>
              </w-input>
            </div>

            <template v-if="tab === `mine`">
              <!-- -> Two empty states, as on the profile: none at all says what a note is for -->
              <div v-if="mine.notes.length < 1 && mine.loading < 1" class="layout-notes-empty">
                <img src="/_assets/icons/ultraviolet-note.svg" alt="" width="80" height="80" />
                <div v-if="mine.appliedSearch" class="text-h6 mt-4">
                  {{ t('liveNote.history.mineNoMatch') }}
                </div>
                <template v-else>
                  <div class="text-h6 mt-4">{{ t('liveNote.history.mineNone') }}</div>
                  <div class="text-body2 mt-1 max-w-lg opacity-60">
                    {{ t('liveNote.history.mineNoneHint') }}
                  </div>
                </template>
              </div>
              <ul v-else class="note-history-grid">
                <li v-for="note of mine.notes" :key="note.id" class="note-card">
                  <router-link class="note-card-link" :to="`/n/${note.key}`">
                    <w-icon class="note-card-icon" name="la:sticky-note" size="28px" />
                    <span class="note-card-text">
                      <span v-if="note.title" class="note-card-title is-full">{{
                        note.title
                      }}</span>
                      <em v-else class="note-card-title is-full is-untitled">{{
                        t('liveNote.untitled')
                      }}</em>
                      <span class="note-card-ago">{{
                        isNoteEdited(note)
                          ? t('liveNote.history.edited', { when: relativeDate(note.updatedAt) })
                          : t('liveNote.history.neverEdited')
                      }}</span>
                      <span class="note-card-visited">
                        <w-icon name="la:calendar-plus" size="1.1em" />
                        <time :datetime="note.createdAt">{{
                          t('liveNote.history.created', { date: formattedDate(note.createdAt) })
                        }}</time>
                        <span class="note-card-access">
                          <w-icon :name="NOTE_ACCESS_ICONS[note.access]" size="1.1em" />
                          {{ t(`liveNote.access.${note.access}`) }}
                        </span>
                      </span>
                    </span>
                  </router-link>
                </li>
              </ul>
              <div v-if="mine.totalPages > 1" class="flex items-center justify-center pb-4">
                <w-pagination
                  v-model="mine.currentPage"
                  :max="mine.totalPages"
                  :max-pages="9"
                  boundary-numbers
                  direction-links />
              </div>
              <w-inner-loading :showing="mine.loading > 0" />
            </template>

            <div v-else-if="state.entries.length < 1" class="layout-notes-empty">
              <img src="/_assets/icons/ultraviolet-note.svg" alt="" width="80" height="80" />
              <div class="text-h6 mt-4">{{ t('liveNote.history.none') }}</div>
              <div class="text-body2 mt-1 max-w-lg opacity-60">
                {{ t('liveNote.history.noneHint') }}
              </div>
            </div>
            <ul v-else class="note-history-grid">
              <li
                v-for="entry of state.entries"
                :key="entry.key"
                class="note-card"
                :class="{ 'is-pinned': entry.pinned }">
                <router-link class="note-card-link" :to="`/n/${entry.key}`">
                  <w-icon class="note-card-icon" name="la:sticky-note" size="28px" />
                  <span class="note-card-text">
                    <span v-if="entry.title" class="note-card-title">{{ entry.title }}</span>
                    <em v-else class="note-card-title is-untitled">{{ t('liveNote.untitled') }}</em>
                    <span class="note-card-ago">{{
                      t('liveNote.history.visited', { when: relativeDate(entry.visitedAt) })
                    }}</span>
                    <span class="note-card-visited">
                      <w-icon name="la:clock" size="1.1em" />
                      <time :datetime="entry.visitedAt">{{ formattedDate(entry.visitedAt) }}</time>
                    </span>
                  </span>
                </router-link>
                <!-- -> Beside the link rather than in it: a button inside an anchor is not one a reader can reach -->
                <div class="note-card-actions">
                  <w-btn
                    class="note-card-pin"
                    flat
                    round
                    dense
                    size="sm"
                    :icon="entry.pinned ? `mdi:pin` : `mdi:pin-outline`"
                    :color="entry.pinned ? `primary` : null"
                    :aria-label="
                      entry.pinned ? t(`liveNote.history.unpin`) : t(`liveNote.history.pin`)
                    "
                    :aria-pressed="entry.pinned ? `true` : `false`"
                    @click="togglePin(entry)">
                    <w-tooltip>{{
                      entry.pinned ? t('liveNote.history.unpin') : t('liveNote.history.pin')
                    }}</w-tooltip>
                  </w-btn>
                  <w-btn
                    flat
                    round
                    dense
                    size="sm"
                    icon="la:times"
                    :aria-label="t(`liveNote.history.remove`)"
                    @click="remove(entry)">
                    <w-tooltip>{{ t('liveNote.history.remove') }}</w-tooltip>
                  </w-btn>
                </div>
              </li>
            </ul>
          </w-page>
        </template>
      </div>
    </w-page-container>
  </w-layout>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { useMeta } from '@/composables/meta'
import { isNoteEdited, NOTE_ACCESS_ICONS, useMyLiveNotes } from '@/composables/myLiveNotes'
import { useNewLiveNote } from '@/composables/newLiveNote'
import { relativeDate } from '@/helpers/datetime'
import {
  forgetNote,
  historyStorageKey,
  readHistory,
  setPinned,
  sortHistory
} from '@/helpers/liveNoteHistory'
import { loginLocation } from '@/helpers/loginRedirect'

import HeaderNav from '@/components/HeaderNav.vue'

import { useLiveNoteStore } from '@/stores/liveNote'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

/**
 * `/_notes`: the live notes this browser opened recently, pinned ones first and then most recent
 * first, and the button that makes a new one -- HedgeDoc's history, for getting back to a note
 * without keeping its link somewhere. Linked as Notes from the header's Library menu.
 *
 * Read from `localStorage` alone (`helpers/liveNoteHistory.js`), which `LiveNote.vue` writes as notes
 * are opened: nothing on the server lists notes by who visited them, since a note's key is its
 * credential. So a listed note is not one the reader may still open -- it may have been deleted or made
 * private since -- and opening it says so, as following its link anywhere else would; one found gone
 * drops out of the list.
 *
 * A signed-in reader also has a My Notes tab: the notes this account created, from the server, the same
 * list `GET /sites/:siteId/notes` answers (`composables/myLiveNotes.js`). `?tab=mine` is which tab is open, so
 * that a reload or Back keeps it.
 */

// STORES

const liveNoteStore = useLiveNoteStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// ROUTER

const route = useRoute()
const router = useRouter()

// I18N

const { t } = useI18n()

// LIVE NOTES

const { createLiveNote } = useNewLiveNote()
const { state: mine, load: loadMine } = useMyLiveNotes()

// META

// -> With the title template a layout would otherwise supply, as the Tags screen does
useMeta(() => {
  const siteTitle = siteStore.title
  return {
    title: t('liveNote.history.title'),
    titleTemplate: (title) => `${title} - ${siteTitle}`
  }
})

// DATA

const state = reactive({
  entries: []
})

// COMPUTED

/** Asked here as `LiveNote.vue` asks it. */
const notesEnabled = computed(
  () => siteStore.features.liveNotes && siteStore.features.collaborativeEditing
)

/** `recent` or `mine`, off the URL -- and always `recent` for a guest, who has no notes of its own. */
const tab = computed(() =>
  userStore.authenticated && route.query.tab === 'mine' ? 'mine' : 'recent'
)

/** Whether the button band is drawn: New Live Note for a creator, or Login for a guest. */
const hasHead = computed(() => liveNoteStore.canCreate || !userStore.authenticated)

// WATCHERS

watch(() => siteStore.id, refresh, { immediate: true })

// -> Fetched as the tab opens, every time: it is a short request, and a note made since should be in it
watch(
  tab,
  (value) => {
    if (value === 'mine') {
      loadMine()
    }
  },
  { immediate: true }
)

// METHODS

function refresh() {
  state.entries = sortHistory(readHistory(siteStore.id))
}

/** Replaced rather than pushed: switching tabs is not somewhere Back should step through. */
function setTab(value) {
  const query = { ...route.query }
  if (value === 'mine') {
    query.tab = 'mine'
  } else {
    delete query.tab
  }
  router.replace({ path: route.path, query })
}

function togglePin(entry) {
  setPinned(siteStore.id, entry.key, !entry.pinned)
  refresh()
}

function remove(entry) {
  forgetNote(siteStore.id, entry.key)
  refresh()
}

function formattedDate(val) {
  return userStore.formatDateTime(t, val)
}

/** Another tab opening a note, or pinning one, while this list is on screen. `null` is storage cleared. */
function onStorage(event) {
  if (event.key === null || event.key === historyStorageKey(siteStore.id)) {
    refresh()
  }
}

onMounted(() => {
  window.addEventListener('storage', onStorage)
  // -> The header asks too, at boot; asked here as well for a reader who opened `/_notes` straight
  liveNoteStore.ensureAccess()
})

onBeforeUnmount(() => {
  window.removeEventListener('storage', onStorage)
})
</script>

<style scoped lang="scss">
/*
  The Tags screen's arrangement (`.layout-tags` in `Tags.vue`), with its values: a dark ground in both
  themes, a darker band under the header for the card to float over, and the card centred on it.
  Narrower than that card, since there is no sidebar here
  and a grid of note cards across 1400px is a row of thin strips.
*/
.layout-notes {
  @at-root .body--light & {
    background-color: $dark-5;
  }
  @at-root .body--dark & {
    background-color: $dark-6;
  }

  &:before {
    content: '';
    height: 200px;
    position: fixed;
    top: 0;
    width: 100%;
    background: radial-gradient(ellipse at bottom, $dark-3, $dark-6);
    border-bottom: 1px solid $dark-3;
  }

  /*
    A foreground as well as a background, as the Tags card states for the same reason: a plain div
    declares neither, and everything inside would inherit the document's black.
  */
  &-card {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 90%;
    max-width: 1200px;
    margin: 50px auto;
    border-radius: 7px;
    box-shadow: $shadow-2;

    @at-root .body--light & {
      background-color: #fff;
      color: var(--color-black);
    }
    @at-root .body--dark & {
      background-color: $dark-3;
      color: var(--color-white);
    }
  }

  /*
    The band the New Live Note button stands in: two soft glows of the brand colour in opposite
    corners -- the second turned round the hue wheel, so a re-themed site gets a pair of its own --
    over a dot grid that fades out towards the middle, leaving the button on clear ground, and a few
    notes scattered either side of it, cut off where the band ends.

    Everything is drawn off `--color-primary`, so it follows the site's theme. `isolation` keeps the
    grid's negative z-index inside the band rather than behind the card.
  */
  &-head {
    --notes-glow-a: color-mix(in srgb, var(--color-primary) 16%, transparent);
    --notes-glow-b: color-mix(
      in srgb,
      oklch(from var(--color-primary) l c calc(h + 70)) 14%,
      transparent
    );
    --notes-dot: color-mix(in srgb, var(--color-primary) 22%, transparent);

    position: relative;
    isolation: isolate;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 3rem 1rem;
    border-radius: 7px 7px 0 0;
    background:
      radial-gradient(ellipse 45% 110% at 10% 0%, var(--notes-glow-a), transparent 70%),
      radial-gradient(ellipse 45% 110% at 90% 100%, var(--notes-glow-b), transparent 70%);

    @at-root .body--dark & {
      --notes-glow-a: color-mix(in srgb, var(--color-primary) 26%, transparent);
      --notes-glow-b: color-mix(
        in srgb,
        oklch(from var(--color-primary) l c calc(h + 70)) 22%,
        transparent
      );
      --notes-dot: color-mix(in srgb, var(--color-primary-light) 22%, transparent);
    }

    &::before {
      content: '';
      position: absolute;
      inset: 0;
      z-index: -1;
      background-image: radial-gradient(var(--notes-dot) 1px, transparent 1.5px);
      background-size: 16px 16px;
      mask-image: radial-gradient(ellipse 60% 120% at 50% 50%, transparent 25%, #000 80%);
    }

    // -> Above the scattered notes, and lifted off the band by a glow of its own colour
    > .w-btn {
      z-index: 1;
      box-shadow: 0 8px 24px -6px color-mix(in srgb, var(--color-primary) 60%, transparent);
    }
  }

  /*
    The scattered notes: small cards in the note cards' own shape -- an accent edge on the left, a
    title line in the brand colour over two grey ones -- tilted, two near the top of the band and two
    smaller and fainter ones running off its bottom edge.
  */
  &-deco {
    position: absolute;
    inset: 0;
    z-index: -1;
    pointer-events: none;

    > span {
      position: absolute;
      display: flex;
      flex-direction: column;
      gap: 7px;
      width: 112px;
      height: 76px;
      padding: 14px 14px 0 16px;
      border-left: 4px solid var(--color-primary);
      border-radius: 8px;
      background-color: #fff;
      box-shadow:
        0 6px 18px rgb(15 23 42 / 0.1),
        0 1px 3px rgb(15 23 42 / 0.08);

      @at-root .body--dark & {
        border-left-color: var(--color-primary-light);
        background-color: $dark-4;
        box-shadow:
          0 6px 18px rgb(0 0 0 / 0.35),
          0 1px 3px rgb(0 0 0 / 0.3);
      }

      > span {
        display: block;
        height: 5px;
        border-radius: 3px;
        background-color: rgb(0 0 0 / 0.08);

        @at-root .body--dark & {
          background-color: rgb(255 255 255 / 0.1);
        }
      }
      > span:nth-child(1) {
        width: 70%;
        background-color: color-mix(in srgb, var(--color-primary) 55%, transparent);
      }
      > span:nth-child(2) {
        width: 90%;
      }
      > span:nth-child(3) {
        width: 55%;
      }
    }

    .is-a {
      top: 18px;
      left: 7%;
      rotate: -9deg;
    }
    .is-b {
      bottom: -26px;
      left: 19%;
      rotate: 6deg;
      scale: 0.85;
      opacity: 0.75;
    }
    .is-c {
      top: 14px;
      right: 7%;
      rotate: 8deg;
    }
    .is-d {
      bottom: -30px;
      right: 19%;
      rotate: -5deg;
      scale: 0.8;
      opacity: 0.75;
    }
  }

  /*
    The grey well the note cards sit in, as the Tags results do: the rest of the card's height, and
    its bottom corners, since the card does not clip.
  */
  &-pane {
    flex: 1 1 auto;
    border-radius: 0 0 7px 7px;
    // -> The positioning context for the My Notes loading veil, which would otherwise cover the card
    position: relative;

    /*
      Not `WPage`'s own `min-height: 100%`, which here is the whole card's height: with the button band
      above it the card would be that much taller than the window. The leftover height is the flex
      basis's to give. Stated through the card so as to outrank WPage's rule, which is scoped too and
      no more specific than this one.
    */
    .layout-notes-card > & {
      min-height: 0;
    }

    @at-root .body--light & {
      background-color: $grey-2;
    }
    @at-root .body--dark & {
      background-color: $dark-5;
    }

    // -> The top of the card when there is no button band above it
    &.is-top,
    &.is-top .section-header {
      border-top-left-radius: 7px;
      border-top-right-radius: 7px;
    }
  }

  // -> The Tags screen's section header, with the hint beside the title rather than under it
  /*
    -> Held at the height the tab strip and the search field give it, so that a guest's plain heading,
       and switching between the hint and the field, leave it where it was
  */
  .section-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    min-height: 3.25rem;
    padding: 0.5rem 1rem;
    font-weight: 500;
    color: $primary;

    @at-root .body--light & {
      background-color: $grey-1;
      border-top: 1px solid $grey-3;
      border-bottom: 1px solid $grey-3;
    }
    @at-root .body--dark & {
      color: var(--color-primary-light);
      background-color: $dark-4;
      border-top: 1px solid $dark-2;
      border-bottom: 1px solid $dark-2;
    }
  }

  &-hint {
    font-size: 0.8125rem;
    font-weight: 400;
    color: var(--color-black);
    opacity: 0.6;

    @at-root .body--dark & {
      color: var(--color-white);
    }
  }

  &-search {
    width: 240px;
    max-width: 100%;
  }

  &-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    margin: 1rem;
    padding: 3rem 1.5rem;
    border: 1px dashed rgb(0 0 0 / 0.12);
    border-radius: 6px;
    text-align: center;

    @at-root .body--dark & {
      border-color: rgb(255 255 255 / 0.15);
    }
  }

  &-disabled {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 4rem 1.5rem;
    text-align: center;
  }

  /* -> The Tags screen's narrower steps: half the gutters below 1200px, and the screen below 600px */
  @media (max-width: 1199.98px) {
    &-card {
      width: 95%;
      margin: 25px auto;
    }

    // -> The inner pair would close in on the button: the outer pair is enough on a narrower band
    &-deco .is-b,
    &-deco .is-d {
      display: none;
    }
  }

  @media (max-width: $breakpoint-xs-max) {
    // -> No room either side of the button on a phone: the glows and the grid carry the band alone
    &-deco {
      display: none;
    }

    &-head {
      padding-block: 2rem;
    }

    &-card {
      width: 100%;
      margin: 0;
      border-radius: 0;
      box-shadow: none;
    }

    &-head,
    &-pane,
    &-pane.is-top,
    &-pane.is-top .section-header {
      border-radius: 0;
    }
  }
}

/*
  One column on a phone, then as many 280px-and-up columns as the width holds, up to three. The
  column's floor is a third of the row (less the two gaps) where that is wider than 280px, which is
  what keeps a fourth from fitting; `min()` keeps a column from forcing the grid wider than a screen
  narrower than 280px.
*/
.note-history-grid {
  display: grid;
  grid-template-columns: repeat(
    auto-fill,
    minmax(max(min(100%, 280px), calc((100% - 1.5rem) / 3)), 1fr)
  );
  gap: 0.75rem;
  margin: 0;
  padding: 1rem;
  list-style: none;
}

/*
  A card drawn as the index block draws a row (`blocks/block-index/component.js`): a pale gradient, a
  thick left edge that turns the accent on hover, and a soft shadow. Pinned cards keep the accent
  edge, which is what marks them out at a glance besides the filled pin.
*/
.note-card {
  position: relative;
  display: flex;
  border-right: 1px solid rgb(0 0 0 / 0.05);
  border-bottom: 1px solid rgb(0 0 0 / 0.05);
  border-left: 5px solid rgb(0 0 0 / 0.1);
  border-radius: 5px;
  background-color: #fafafa;
  background-image: linear-gradient(to bottom, #fff, #fafafa);
  box-shadow: 0 3px 8px 0 rgb(116 129 141 / 0.1);
  transition: border-color 0.15s var(--ease-standard);

  &:hover {
    background-color: var(--color-primary);
    background-image: linear-gradient(to bottom, #fff, rgb(255 255 255 / 0.95));
  }
  &:hover,
  &.is-pinned {
    border-left-color: var(--color-primary);
  }

  @at-root .body--dark & {
    border-right-color: rgb(0 0 0 / 0.5);
    border-bottom-color: rgb(0 0 0 / 0.5);
    border-left-color: rgb(255 255 255 / 0.2);
    background-color: #222;
    background-image: linear-gradient(to bottom, #161b22, #0d1117);
    box-shadow: 0 3px 8px 0 rgb(0 0 0 / 0.25);

    &:hover {
      background-image: linear-gradient(to bottom, #1e232a, #161b22);
    }
    &:hover,
    &.is-pinned {
      border-left-color: var(--color-primary-light);
    }
  }
}

/*
  The whole card is the link. The two buttons are laid over its top right corner, outside it; the
  title is what keeps clear of them (see `.note-card-title`).
*/
.note-card-link {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 14px;
  min-width: 0;
  padding: 0.75rem 1rem;
  color: inherit;
  text-decoration: none;
  border-radius: 0 5px 5px 0;

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
}

/*
  The note's icon, in the brand colour as the index block draws a page's in its accent, centred on
  the writing beside it.
*/
.note-card-icon {
  flex: none;
  color: var(--color-primary);

  @at-root .body--dark & {
    color: var(--color-primary-light);
  }
}

.note-card-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

/*
  Two lines at most, as a Tags result's title is, and only this line kept clear of the two buttons --
  their width at the `sm` size and the gap between them. The lines under it run under the buttons'
  column, which is empty below the first line.
*/
.note-card-title {
  display: -webkit-box;
  overflow: hidden;
  padding-inline-end: 3.75rem;
  color: var(--color-primary);
  font-weight: 500;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;

  // -> A My Notes card has no buttons to keep clear of
  &.is-full {
    padding-inline-end: 0;
  }

  &.is-untitled {
    font-weight: 400;
    opacity: 0.6;
  }

  // -> The lightened shade the interface gives writing in the brand colour on a dark surface
  @at-root .body--dark & {
    color: var(--color-primary-light);
  }
}

.note-card-ago {
  overflow: hidden;
  margin-top: 2px;
  color: #666;
  font-size: 0.8em;
  text-overflow: ellipsis;
  white-space: nowrap;

  @at-root .body--dark & {
    color: rgb(255 255 255 / 0.6);
  }
}

// -> Smaller and fainter than the line above, as the index block's "updated" line is: this is metadata
.note-card-visited {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
  color: #888;
  font-size: 0.75em;

  @at-root .body--dark & {
    color: rgb(255 255 255 / 0.45);
  }

  /*
    Raised a pixel off the box centre: Roboto's ascent outweighs its descent, so the line's ink sits
    above the middle of its box, and an icon centred on the box read as low beside it -- the clock,
    the calendar and the access icon alike.
  */
  .w-icon {
    translate: 0 -1px;
  }
}

// -> Who besides its creator may use a note, at the far end of its last line
.note-card-access {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-inline-start: auto;
  white-space: nowrap;
}

.note-card-actions {
  position: absolute;
  top: 6px;
  right: 6px;
  display: flex;
  gap: 2px;
  color: rgb(0 0 0 / 0.45);

  @at-root .body--dark & {
    color: rgb(255 255 255 / 0.5);
  }
}

/*
  Where there is a pointer to hover with, the buttons wait for the card to be hovered or focused,
  except a pin that is on -- it is what says the card is pinned. On a touch screen they stay, since
  there is no hover to bring them out.
*/
@media (hover: hover) {
  .note-card-actions > :deep(.w-btn) {
    opacity: 0;
    transition: opacity 0.15s var(--ease-standard);
  }
  .note-card:hover .note-card-actions > :deep(.w-btn),
  .note-card:focus-within .note-card-actions > :deep(.w-btn),
  .note-card.is-pinned .note-card-actions > :deep(.note-card-pin) {
    opacity: 1;
  }
}
</style>

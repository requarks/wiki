<template>
  <!--
    `bg-[var(--color-white)]` rather than `bg-white`, and likewise for the text colour: Quasar defines
    `.bg-white { background: #fff !important }` unlayered, which outranks every layered Tailwind rule
    including the `dark:` variant -- so the plain utility would pin this surface to white in dark mode.
    An arbitrary-value utility has a class name Quasar does not define, so the variant works.
    Phase 5 can put the plain utilities back.
  -->
  <span ref="placeholderEl" class="hidden" aria-hidden="true" />
  <teleport to="body">
    <!--
      Click-away catcher; transparent, and below the menu itself. None for a `hover` menu: it would
      land under the pointer as the menu opened, and the trigger would see the mouse leave at once.
    -->
    <div
      v-if="shown && !hover && !suspended"
      class="fixed inset-0"
      :style="{ zIndex: catcherZ }"
      @click="hide"
      @contextmenu.prevent="hide" />
    <transition name="w-menu">
      <div
        v-if="shown"
        ref="floatEl"
        role="menu"
        v-bind="$attrs"
        class="w-menu fixed overflow-auto rounded shadow-menu"
        :class="[surfaceClass, contentClass]"
        :style="[floatStyle, { zIndex: catcherZ + 1 }, suspended ? { display: 'none' } : null]"
        @click="onContentClick"
        @mouseenter="onHoverEnter"
        @mouseleave="onHoverLeave">
        <slot />
      </div>
    </transition>
  </teleport>
</template>

<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { POPUP_CLOSE, POPUP_SUSPEND } from '@/composables/popup'
import { anchoredPosition } from '@/composables/anchoredPosition'

/*
  The root is a fragment -- an inline placeholder that marks the trigger, plus a teleported popup --
  so Vue cannot decide for itself which half an attribute belongs to, and drops it with a warning.

  Everything belongs to the popup. This matters most for `class`: the menu this replaces put its own
  root IN the popup, so `<q-menu class="translucent-menu">` styled the popup, and that spelling is
  all over the app alongside the explicit `content-class`. Forwarding attrs here keeps both working
  rather than leaving the plain-`class` sites silently unstyled.
*/
defineOptions({ inheritAttrs: false })

/*
  Nesting depth, so a menu opened from inside another menu stacks ABOVE it.

  Each menu lays a full-screen catcher just under its own popup to dismiss it on an outside click.
  With one fixed pair of z-indexes for every menu, an inner menu's catcher sits at the same level as
  the outer one's -- and therefore UNDERNEATH the outer menu's content. Clicking the outer panel
  then never reaches the inner catcher, so a select's dropdown inside a menu could only be dismissed
  by clicking somewhere outside the menu entirely.

  Injected from the enclosing menu, if there is one, and re-provided for anything nested deeper.
  Slot content is mounted inside this component's subtree, so a control written between the menu's
  tags still inherits the value.
*/
const POPUP_DEPTH = Symbol.for('w-popup-depth')
const depth = inject(POPUP_DEPTH, 0) + 1
provide(POPUP_DEPTH, depth)

/*
  A way for content rendered inside the menu to dismiss it -- what `v-close-popup` used to do, minus
  the directive. Content mounted through the default slot lives in this component's subtree, so it
  inherits the provide even though it is written at the call site.
*/
provide(POPUP_CLOSE, () => hide())

/*
  And to put it out of sight while a dialog it opened is up -- see `useSuspendPopup`. Hidden by style
  rather than unmounted, so the content keeps its state and is there to receive the dialog's answer.
*/
provide(POPUP_SUSPEND, (suspend) => {
  suspended.value = suspend
  if (shown.value && !suspend) {
    // -> The window may have been resized meanwhile, which moves the trigger
    reposition()
  }
})

/**
 * Base 6500, a step per level. Capped so deep nesting cannot climb over the tooltip (7000) and
 * notification (9000) layers, which must stay on top of any menu.
 */
const catcherZ = 6500 + Math.min(depth - 1, 40) * 10

/**
 * Dropdown menu anchored to its parent element, written as the last child of its trigger:
 *
 *   <w-btn label="Language">
 *     <w-menu auto-close anchor="bottom right" self="top right"> ... </w-menu>
 *   </w-btn>
 *
 * Opens on click by default, on right-click with `context-menu`, or on hover as well with `hover`.
 */
const props = defineProps({
  /** Two-way open state. Omit to let the menu manage itself from its trigger. */
  modelValue: {
    type: Boolean,
    default: null
  },
  anchor: {
    type: String,
    default: 'bottom left'
  },
  self: {
    type: String,
    default: 'top left'
  },
  /** Extra `[x, y]` displacement in px. */
  offset: {
    type: Array,
    default: () => [0, 0]
  },
  /** Closes as soon as anything inside is clicked. */
  autoClose: {
    type: Boolean,
    default: false
  },
  /** Opens on right-click at the pointer instead of on left-click at the anchor. */
  contextMenu: {
    type: Boolean,
    default: false
  },
  /**
   * Also opens while the pointer rests on the trigger, and closes shortly after it has left both
   * the trigger and the panel: for a submenu, written inside a row of another menu. A click still
   * opens it (a touch screen has no hover) but never closes it, since the pointer is already over
   * it by then. It lays no click-away catcher of its own, so it is only for use inside another
   * menu, whose catcher -- and closing, which unmounts this one -- covers a click outside.
   */
  hover: {
    type: Boolean,
    default: false
  },
  /** Matches the menu's width to the trigger's. */
  fit: {
    type: Boolean,
    default: false
  },
  /**
   * Places the panel as a field's dropdown: below the trigger, or above it where there is more room
   * there, capped in height and never taller than the room on that side -- so it never covers the
   * trigger, which a field being typed into cannot afford. The side is kept for as long as the panel
   * stays open, so a list that grows or shrinks under it does not jump across the trigger.
   * `anchor` / `self` are ignored; `offset[1]` is the gap between the two.
   */
  dropdown: {
    type: Boolean,
    default: false
  },
  /** Caps the panel width, so a long option does not stretch the menu across the screen. */
  maxWidth: {
    type: String,
    default: null
  },
  /**
   * Renders the panel dark regardless of the app theme, for a menu opened from a dark surface. The
   * panel is then a dark surface itself (`.w-dark-surface`), so what is IN it renders dark as well.
   */
  dark: {
    type: Boolean,
    default: false
  },
  /** Extra classes for the floating panel. */
  contentClass: {
    type: String,
    default: null
  }
})

/*
  `bg-[var(--color-white)]` rather than `bg-white`: see the comment at the top of the template.
*/
const surfaceClass = computed(() =>
  props.dark
    ? 'w-dark-surface bg-[var(--color-dark-3)] text-[var(--color-white)]'
    : 'bg-[var(--color-white)] text-[var(--color-black)] dark:bg-dark-3 dark:text-white'
)

const emit = defineEmits(['update:modelValue', 'show', 'hide'])

const shown = ref(false)
/** Open, but hidden behind a dialog its content opened. */
const suspended = ref(false)
const floatEl = ref(null)
const placeholderEl = ref(null)
const floatStyle = ref({ left: '0px', top: '0px' })

let triggerEl = null
/**
 * Set for a context menu, where the anchor is the pointer rather than the trigger element, and by
 * `showFrom`, where it is some other element.
 */
let pointerRect = null
/** `anchor` / `self` for this opening only, from `showFrom`; the props otherwise. */
let placement = null
/** With `dropdown`, the side the panel opened on: `below` or `above`, kept until it closes. */
let dropdownSide = null

/** The most a `dropdown` panel grows to: room for about eight options, so it reads as a list. */
const DROPDOWN_MAX_HEIGHT = 320
/** Kept clear between a panel and the viewport's edge. */
const VIEWPORT_MARGIN = 8

// -> `modelValue` is opt-in: null means uncontrolled, so only mirror it when actually provided
const isControlled = () => props.modelValue !== null

async function reposition() {
  await nextTick()
  if (!floatEl.value || !triggerEl) {
    return
  }

  const rect = pointerRect ?? triggerEl.getBoundingClientRect()
  if (props.fit) {
    floatEl.value.style.minWidth = `${triggerEl.offsetWidth}px`
  }
  if (props.maxWidth) {
    floatEl.value.style.maxWidth = props.maxWidth
  }
  if (props.dropdown) {
    placeAsDropdown(rect)
    return
  }
  // -> Never let a long menu run off the bottom; it scrolls internally instead
  floatEl.value.style.maxHeight = `${window.innerHeight - 32}px`

  const { left, top } = anchoredPosition(
    rect,
    { width: floatEl.value.offsetWidth, height: floatEl.value.offsetHeight },
    {
      anchor: placement?.anchor ?? props.anchor,
      self: placement?.self ?? props.self,
      offset: props.offset
    }
  )
  floatStyle.value = { left: `${left}px`, top: `${top}px` }
}

/** `reposition` for a `dropdown` panel: beside the trigger, never over it. */
function placeAsDropdown(rect) {
  const el = floatEl.value
  const gap = props.offset[1] ?? 0
  const roomBelow = window.innerHeight - rect.bottom - gap - VIEWPORT_MARGIN
  const roomAbove = rect.top - gap - VIEWPORT_MARGIN

  // -> Measured at the cap first: the height it WANTS decides which side it opens on
  el.style.maxHeight = `${DROPDOWN_MAX_HEIGHT}px`
  if (!dropdownSide) {
    dropdownSide = el.offsetHeight <= roomBelow || roomBelow >= roomAbove ? 'below' : 'above'
  }
  const room = dropdownSide === 'below' ? roomBelow : roomAbove
  el.style.maxHeight = `${Math.max(0, Math.min(DROPDOWN_MAX_HEIGHT, room))}px`

  const height = el.offsetHeight
  const width = el.offsetWidth
  const maxLeft = window.innerWidth - width - VIEWPORT_MARGIN
  const left = Math.min(
    Math.max(VIEWPORT_MARGIN, rect.left + (props.offset[0] ?? 0)),
    Math.max(VIEWPORT_MARGIN, maxLeft)
  )
  const top = dropdownSide === 'below' ? rect.bottom + gap : rect.top - gap - height
  floatStyle.value = { left: `${left}px`, top: `${top}px` }
}

async function show() {
  shown.value = true
  if (isControlled()) {
    emit('update:modelValue', true)
  }
  emit('show')
  await reposition()
}

function hide() {
  if (!shown.value) {
    return
  }
  shown.value = false
  suspended.value = false
  pointerRect = null
  placement = null
  dropdownSide = null
  if (isControlled()) {
    emit('update:modelValue', false)
  }
  emit('hide')
}

/**
 * Opens anchored to `el` rather than to the trigger, placed against it by `anchor` / `self` for this
 * opening only. For a second way into a context menu: a row's "more" button opens the very menu a
 * right-click on the row does, below the button rather than at the pointer.
 *
 * Measured once, as the pointer is for a right-click: while the menu is open its catcher takes
 * every wheel and click, so nothing can scroll the element out from under it.
 */
async function showFrom(el, { anchor = props.anchor, self = props.self } = {}) {
  pointerRect = el.getBoundingClientRect()
  placement = { anchor, self }
  await show()
}

function toggle() {
  if (shown.value) {
    hide()
  } else {
    show()
  }
}

function onTriggerClick(ev) {
  if (props.contextMenu) {
    return
  }
  ev.stopPropagation()
  if (props.hover) {
    cancelHoverHide()
    if (!shown.value) {
      show()
    }
    return
  }
  toggle()
}

/**
 * How long a `hover` menu stays open once the pointer has left it and its trigger: long enough to
 * cross from the row to the panel on a slight diagonal without the panel vanishing under it.
 */
const HOVER_HIDE_DELAY = 200
let hoverHideTimer = null

function cancelHoverHide() {
  clearTimeout(hoverHideTimer)
  hoverHideTimer = null
}

function onHoverEnter() {
  if (!props.hover) {
    return
  }
  cancelHoverHide()
  if (!shown.value) {
    show()
  }
}

function onHoverLeave() {
  if (!props.hover) {
    return
  }
  cancelHoverHide()
  hoverHideTimer = setTimeout(hide, HOVER_HIDE_DELAY)
}

function onTriggerContextMenu(ev) {
  if (!props.contextMenu) {
    return
  }
  ev.preventDefault()
  ev.stopPropagation()
  // -> A zero-size rect at the cursor makes the pointer the anchor point
  pointerRect = { left: ev.clientX, top: ev.clientY, width: 0, height: 0 }
  show()
}

function onContentClick() {
  if (props.autoClose) {
    hide()
  }
}

function onKeydown(ev) {
  // -> Suspended, the key belongs to the dialog in front
  if (ev.key === 'Escape' && shown.value && !suspended.value) {
    ev.stopPropagation()
    hide()
  }
}

function onResize() {
  if (!suspended.value) {
    hide()
  }
}

watch(
  () => props.modelValue,
  (v) => {
    if (v === null || v === shown.value) {
      return
    }
    if (v) {
      show()
    } else {
      hide()
    }
  }
)

onMounted(() => {
  /*
    Climb to the real control rather than stopping at the immediate parent. WBtn wraps its slot in
    an inner <span> (so the label can be hidden while loading), so the naive parent would be that
    span -- and clicking the button's padding, which is outside it, would do nothing.
  */
  const host = placeholderEl.value?.parentElement ?? null
  // -> `.w-menu-anchor` for a control that is none of these: a filtering select is a plain <div>, and
  //    climbing past it reached the whole row it sits in
  triggerEl = host?.closest('button, a, .w-btn, .w-item, .w-menu-anchor') ?? host
  if (!triggerEl) {
    return
  }
  /*
    Only bind the trigger when uncontrolled. With `v-model` the parent already toggles the state on
    the same click, and binding here too would toggle twice -- opening and immediately closing.
  */
  if (!isControlled()) {
    triggerEl.addEventListener('click', onTriggerClick)
    triggerEl.addEventListener('contextmenu', onTriggerContextMenu)
    if (props.hover) {
      triggerEl.addEventListener('mouseenter', onHoverEnter)
      triggerEl.addEventListener('mouseleave', onHoverLeave)
    }
  }
  document.addEventListener('keydown', onKeydown, true)
  window.addEventListener('resize', onResize)

  if (props.modelValue === true) {
    show()
  }
})

onBeforeUnmount(() => {
  if (triggerEl) {
    triggerEl.removeEventListener('click', onTriggerClick)
    triggerEl.removeEventListener('contextmenu', onTriggerContextMenu)
    triggerEl.removeEventListener('mouseenter', onHoverEnter)
    triggerEl.removeEventListener('mouseleave', onHoverLeave)
  }
  cancelHoverHide()
  document.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', onResize)
})

/*
  `updatePosition` is part of the contract callers rely on: a menu whose content changes height
  (NavEditMenu adds and removes rows) has to be re-anchored, or it drifts off its trigger.
*/
defineExpose({ show, showFrom, hide, toggle, updatePosition: reposition })
</script>

<style scoped>
.w-menu-enter-active,
.w-menu-leave-active {
  transition:
    opacity 0.12s var(--ease-standard),
    transform 0.12s var(--ease-standard);
}
.w-menu-enter-from,
.w-menu-leave-to {
  opacity: 0;
  transform: scale(0.96);
}

@media (prefers-reduced-motion: reduce) {
  .w-menu-enter-active,
  .w-menu-leave-active {
    transition-duration: 0.01ms;
  }
}

/*
  On a dark surface a dark menu all but dissolves into what is behind it -- the drop shadow is dark on
  dark -- so it gets a thin translucent white ring. Light mode has none: a white menu is set off by its
  shadow, and a dark ring around it looked heavy. An outline rather than a box-shadow ring, which would
  replace `shadow-menu`; it follows the rounded corners and is not clipped by the menu's own overflow.
  A `dark` menu carries `.w-dark-surface` on itself, hence the second selector. A select's dropdown
  (`WSelect`, `.w-select-menu`) is left out by design: the ring is for menus, not a field's options.
*/
:global(body.body--dark .w-menu:not(.w-select-menu)),
:global(.w-menu.w-dark-surface:not(.w-select-menu)) {
  outline: 1px solid rgb(255 255 255 / 0.15);
}
</style>

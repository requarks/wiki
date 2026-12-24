<template>
  <div ref="pane" class="data-room-pdf"></div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { useCommonStore } from '@/stores/common'

/**
 * A PDF, in the viewer the PDF block draws on a page: a browser's own does not run where a data room's
 * policy puts it. The block takes a height for its pages, so it is given what the pane has left.
 */

const props = defineProps({
  url: {
    type: String,
    required: true
  }
})

const commonStore = useCommonStore()

const pane = ref(null)

let block = null
let observer = null

function fit() {
  const chrome = Math.max(0, block.offsetHeight - block.height)
  const height = pane.value.clientHeight - chrome
  if (height > 0 && Math.abs(height - block.height) > 1) {
    block.height = height
  }
}

onMounted(async () => {
  await commonStore.loadBlocks(['block-pdf'])
  await customElements.whenDefined('block-pdf')
  if (!pane.value) {
    return
  }
  block = document.createElement('block-pdf')
  block.src = props.url
  block.height = pane.value.clientHeight
  pane.value.append(block)
  observer = new ResizeObserver(fit)
  observer.observe(pane.value)
  // -> And the block, whose toolbar is there only once it has drawn
  observer.observe(block)
})

watch(
  () => props.url,
  (url) => {
    if (block) {
      block.src = url
    }
  }
)

onBeforeUnmount(() => {
  observer?.disconnect()
})
</script>

<style scoped>
.data-room-pdf {
  flex: 1 1 0;
  min-height: 0;
  overflow: hidden;
}
.data-room-pdf :deep(block-pdf) {
  display: block;
  margin: 0;
}
</style>

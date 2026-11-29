<script setup lang="ts">
// Sends a visit to an old fragment on to the page its section moved to. See moved-anchors.mjs for why
// the fragment cannot travel with the redirect, and for the decision itself. Renders nothing.
import { nextTick, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vitepress'
import { movedTarget } from './moved-anchors.mjs'

const route = useRoute()
const router = useRouter()

function elementsWithId(id: string): (string | null)[] {
  return [...document.querySelectorAll(`[id="${CSS.escape(id)}"]`)].map((el) => el.getAttribute('data-moved-to'))
}

function forward() {
  const to = movedTarget(location.hash, elementsWithId)
  if (!to) return
  const url = new URL(to, location.href)
  const href = url.pathname + url.hash
  // Replace, so Back does not return to the old address and forward again.
  history.replaceState(history.state, '', href)
  router.go(href)
}

onMounted(() => {
  nextTick(forward)
  window.addEventListener('hashchange', forward)
})
onUnmounted(() => window.removeEventListener('hashchange', forward))
watch(() => route.path, () => nextTick(forward), { flush: 'post' })
</script>

<template><span hidden></span></template>

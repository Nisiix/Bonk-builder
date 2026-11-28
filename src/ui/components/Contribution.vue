<script setup lang="ts">
import { computed } from 'vue'
import { formatIt } from '../format'

const props = defineProps<{ label: string; delta: number }>()
const kind = computed(() => (props.delta > 0 ? 'pos' : props.delta < 0 ? 'neg' : 'zero'))
</script>

<template>
  <div class="contribution" :class="`contribution--${kind}`">
    <span class="contribution__label">{{ label }}</span>
    <span class="contribution__delta">{{ formatIt(delta, 1, true) }}</span>
  </div>
</template>

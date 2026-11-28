<script setup lang="ts">
import type { Names } from '../names'

/** Scelta compatta del livello di difficoltà del gioco (Normale, Difficile, Incubo). */
defineProps<{ names: Names; label?: string }>()
const tier = defineModel<number>({ required: true })
</script>

<template>
  <div class="segmented" role="group" :aria-label="label ?? 'Difficoltà'">
    <button
      v-for="t in names.difficulties" :key="t.tier" type="button" class="segmented__btn"
      :class="{ 'segmented__btn--on': tier === t.tier }" :aria-pressed="tier === t.tier" @click="tier = t.tier"
    >{{ tier === t.tier ? '✓ ' : '' }}{{ t.label }}</button>
  </div>
</template>

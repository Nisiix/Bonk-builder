<script setup lang="ts">
import { computed } from 'vue'
import type { Names } from '../names'

/**
 * Scelta compatta del livello di difficoltà del gioco (Normale, Difficile, Incubo). Con `fixed` la modalità ha un
 * livello solo: si mostra quello, i pulsanti sono disattivati e il valore scelto non cambia.
 */
const props = defineProps<{ names: Names; label?: string; fixed?: number }>()
const tier = defineModel<number>({ required: true })
const shown = computed(() => props.fixed ?? tier.value)
</script>

<template>
  <div class="segmented" role="group" :aria-label="label ?? 'Difficoltà'">
    <button
      v-for="t in names.difficulties" :key="t.tier" type="button" class="segmented__btn"
      :class="{ 'segmented__btn--on': shown === t.tier }" :aria-pressed="shown === t.tier" :disabled="fixed !== undefined"
      @click="tier = t.tier"
    >{{ shown === t.tier ? '✓ ' : '' }}{{ t.label }}</button>
  </div>
</template>

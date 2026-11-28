<script setup lang="ts">
import { computed } from 'vue'
import type { PillColor } from '../palette'

/**
 * Pulsante dell'app. `primary` è l'azione principale della schermata (una sola), `secondary` un'azione
 * forte ma non principale, `quiet` le azioni di contorno. I vecchi nomi (green, purple, yellow, red)
 * restano accettati e si traducono in questi tre ruoli.
 */
type Legacy = 'red' | 'green' | 'purple' | 'yellow'
const props = defineProps<{ color: PillColor | Legacy; icon?: string; sub?: string; disabled?: boolean }>()
defineEmits<{ click: [e: MouseEvent] }>()

const LEGACY: Record<Legacy, PillColor> = { green: 'primary', red: 'primary', purple: 'secondary', yellow: 'quiet' }
const role = computed<PillColor>(() => (props.color in LEGACY ? LEGACY[props.color as Legacy] : props.color as PillColor))
</script>

<template>
  <button
    type="button" class="pill-btn" :class="`pill-btn--${role}`" :disabled="disabled"
    @click="$emit('click', $event)"
  >
    <span v-if="icon" class="pill-btn__icon" aria-hidden="true">{{ icon }}</span>
    <span class="pill-btn__label">
      <span><slot /></span>
      <span v-if="sub" class="pill-btn__sub">{{ sub }}</span>
    </span>
  </button>
</template>

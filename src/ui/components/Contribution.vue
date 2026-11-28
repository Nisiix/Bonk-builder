<script setup lang="ts">
import { computed } from 'vue'
import { formatIt } from '../format'

export type ContributionTone = 'pos' | 'neg' | 'zero' | 'na'

/**
 * `text` sostituisce il numero formattato (es. "+18% punteggio Danno massimo"); `tone` il colore
 * ('na' = non valutato). Senza `tone` il colore segue il valore arrotondato mostrato.
 */
const props = defineProps<{ label: string; delta: number; text?: string; tone?: ContributionTone }>()
const shown = computed(() => props.text ?? formatIt(props.delta, 1, true))
const kind = computed<ContributionTone>(() => {
  if (props.tone) return props.tone
  if (/^[+−-]?0(,0*)?%?$/.test(formatIt(props.delta, 1, true))) return 'zero'
  return props.delta > 0 ? 'pos' : 'neg'
})
</script>

<template>
  <div class="contribution" :class="`contribution--${kind}`">
    <span class="contribution__label">{{ label }}</span>
    <span class="contribution__delta">{{ shown }}</span>
  </div>
</template>

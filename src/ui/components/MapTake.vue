<script setup lang="ts">
import { computed } from 'vue'
import { BLESSING_ELEMENT_NAME } from '../../engine/blessings'
import type { BlessingAdvice } from '../../engine/blessings'
import { MAP_ELEMENT_NAME, mapAdviceOf } from '../../engine/mapchoices'
import type { MapAdvice } from '../../engine/mapchoices'
import type { Build } from '../../engine/types'
import type { Names } from '../names'

/**
 * Cosa prendere in mappa: riquadro verde (da prendere) e rosso (da evitare), solo nomi. Elementi della mappa (Ditto,
 * altari, fossile…) e quelli delle benedizioni (altari Unown, Snorlax, Dojo, Porygon, Dominanti, cometa). Senza il
 * consiglio del piano (build salvate) solo gli elementi presi dalla build.
 */
const props = defineProps<{ build: Build; names: Names; blessings?: BlessingAdvice | null; mapAdvice?: MapAdvice | null }>()

const ALL = [1, 1, 1]
const mapLines = computed(() => {
  const a = props.mapAdvice
  const choices = a ? a.choices : mapAdviceOf(props.build.mapPicks ?? [], false, { gengar: ALL, altar: ALL, balls: ALL, fossil: ALL, cage: ALL, rhydon: ALL, challenge: ALL, power: ALL }).choices.filter(c => c.verdict === 'si')
  return choices.map(c => {
    // Ditto senza niente da copiare e nessun fossile: da evitare
    const take = c.verdict === 'si' && !(c.key === 'ditto' && !c.items?.length) && !(c.key === 'fossile' && !c.option)
    const verdict = c.verdict === 'non-valutato' ? 'non-valutato' : take ? 'si' : 'no'
    const full = props.names.mapChoice(c, !!a?.endless)
    // nelle sezioni colorate basta il nome (e dove/quanto): «sì», «no» e «nessun fossile» li dice la sezione
    const text = verdict === 'si' ? full.replace(/: sì(?= |$)/, '') : MAP_ELEMENT_NAME[c.key]
    return { key: c.key as string, text, verdict }
  })
})
/** Altari Unown, Snorlax, Dojo, Porygon e gli eventi delle benedizioni: da prendere o da evitare. */
const blessingLines = computed(() => (props.blessings?.elements ?? []).map(e => ({ key: `benedizione-${e.source}`, text: BLESSING_ELEMENT_NAME[e.source], verdict: e.take ? 'si' : 'no' })))
const lines = computed(() => [...mapLines.value, ...blessingLines.value])
const take = computed(() => lines.value.filter(m => m.verdict === 'si'))
const skip = computed(() => lines.value.filter(m => m.verdict === 'no'))
const unknown = computed(() => lines.value.filter(m => m.verdict === 'non-valutato'))
</script>

<template>
  <div v-if="lines.length" class="map-advice">
    <div v-if="take.length" class="map-advice__box map-advice__box--take">
      <h4 class="map-advice__title">Da prendere</h4>
      <ul class="map-advice__list">
        <li v-for="m in take" :key="m.key">{{ m.text }}</li>
      </ul>
    </div>
    <div v-if="skip.length" class="map-advice__box map-advice__box--skip">
      <h4 class="map-advice__title">Da evitare</h4>
      <ul class="map-advice__list">
        <li v-for="m in skip" :key="m.key">{{ m.text }}</li>
      </ul>
    </div>
  </div>
  <p v-if="unknown.length" class="hint">Non valutati: {{ unknown.map(m => m.text).join(', ') }}.</p>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { OBJECTIVE_WEIGHTS } from '../../engine/objectives'
import type { ScoreBreakdown } from '../../engine/objectives'
import type { Objective } from '../../engine/types'

const props = defineProps<{ axes: ScoreBreakdown['axes']; objective: Objective }>()

// Solo i valori generali della build finale (DPS e resistenza), non quelli della simulazione delle ondate.
type Axis = 'dps' | 'ehp'
const AXES: { key: Axis; label: string }[] = [
  { key: 'dps', label: 'DPS sui boss' },
  { key: 'ehp', label: 'Resistenza' },
]
// Gli assi hanno scale diverse: ogni barra è ln(1+x)/ln(1+riferimento), limitata a 0–100%.
// I riferimenti sono ordini di grandezza indicativi (barra piena), non limiti del gioco.
const REF: Record<Axis, number> = { dps: 100_000, ehp: 300_000 }

const main = computed<Axis>(() => {
  const w = OBJECTIVE_WEIGHTS[props.objective]
  return AXES.reduce((best, a) => (w[a.key] > w[best] ? a.key : best), AXES[0].key)
})
const pct = (k: Axis) => {
  const v = Math.max(0, props.axes[k])
  return Math.min(100, (Math.log1p(v) / Math.log1p(REF[k])) * 100)
}
</script>

<template>
  <ul class="score-bars">
    <li
      v-for="a in AXES" :key="a.key" class="score-bar"
      :class="{ 'score-bar--main': a.key === main }"
      :aria-current="a.key === main ? 'true' : undefined"
    >
      <span class="score-bar__name">{{ a.label }}</span>
      <span class="score-bar__track"><span class="score-bar__fill" :style="{ width: pct(a.key).toFixed(1) + '%' }" /></span>
    </li>
  </ul>
</template>

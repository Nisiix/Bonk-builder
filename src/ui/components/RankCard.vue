<script setup lang="ts">
import type { Mon } from '../../engine/types'
import { formatIt } from '../format'
import type { Names } from '../names'
import MonCard from './MonCard.vue'
import PillButton from './PillButton.vue'

/** Una voce della classifica: posto, Pokémon, distacco dal primo e «Vedi la build». */
defineProps<{
  pos: number; mon: Mon; names: Names; gap: number
  axes: { dps: number; ehp: number }; unmodeled: number; quick?: boolean; disabled: boolean
}>()
defineEmits<{ go: [] }>()

const MEDAL = ['oro', 'argento', 'bronzo'] as const
const medalOf = (pos: number) => MEDAL[pos - 1] ?? null
const n0 = (x: number) => Math.round(x).toLocaleString('it-IT')
</script>

<template>
  <li class="rank-card" :class="medalOf(pos) ? `rank-card--${medalOf(pos)}` : ''">
    <span class="rank-card__pos" :aria-label="`${pos}º posto`">
      <svg v-if="medalOf(pos)" class="rank-card__crown" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
        <path d="M3 18h18l1.2-11-5.7 4.3L12 4 7.5 11.3 1.8 7z" />
        <rect x="3" y="19.5" width="18" height="2.5" rx="1" />
      </svg>
      <span class="rank-card__num">{{ pos }}</span>
    </span>
    <MonCard :mon="mon" :names="names" compact />
    <div class="rank-card__meta">
      <span v-if="pos === 1"><strong>Il migliore</strong></span>
      <span v-else><strong>{{ formatIt(gap * 100, 0) }}%</strong> rispetto al primo</span>
      <span>DPS sui boss {{ n0(axes.dps) }}</span>
      <span>Resistenza {{ n0(axes.ehp) }}</span>
      <span v-if="unmodeled">{{ unmodeled }} effetti non valutati</span>
      <span v-if="quick" class="rank-card__quick" title="Posto dal vaglio rapido: la build si cerca per intero al clic">stima rapida</span>
    </div>
    <PillButton color="quiet" class="rank-card__go" :disabled="disabled" @click="$emit('go')">Vedi la build</PillButton>
  </li>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { Mon } from '../../engine/types'
import type { Names } from '../names'
import TypeChip from './TypeChip.vue'

/** `noPassive`: senza il sottotitolo con l'abilità (anteprima nella classifica). */
const props = defineProps<{ mon: Mon; names: Names; compact?: boolean; noPassive?: boolean }>()

const STATS: { key: keyof Mon['base']; label: string }[] = [
  { key: 'hp', label: 'PS' }, { key: 'atk', label: 'Att.' }, { key: 'def', label: 'Dif.' },
  { key: 'spa', label: 'Att. Sp.' }, { key: 'spd', label: 'Dif. Sp.' }, { key: 'spe', label: 'Vel.' },
]
/** Barra piena a 150: quasi tutte le statistiche base stanno sotto. */
const pct = (v: number) => `${Math.min(100, (v / 150) * 100).toFixed(0)}%`
const total = computed(() => STATS.reduce((n, s) => n + props.mon.base[s.key], 0))
</script>

<template>
  <article class="mon-card" :class="{ 'mon-card--compact': compact }">
    <header class="mon-card__head">
      <h2 class="mon-card__name">{{ names.mon(mon.key) }}</h2>
      <span class="mon-card__types"><TypeChip v-for="t in mon.types" :key="t" :type="t" /></span>
    </header>
    <p v-if="mon.passive && !noPassive" class="mon-card__passive">
      <strong>{{ names.passive(mon.passive) }}</strong>
      <span v-if="!compact && names.passiveDesc(mon.passive)"> · {{ names.passiveDesc(mon.passive) }}</span>
    </p>
    <dl v-if="!compact" class="mon-card__stats">
      <div v-for="s in STATS" :key="s.key" class="stat-row">
        <dt>{{ s.label }}</dt>
        <dd><span class="stat-row__track"><span class="stat-row__fill" :style="{ width: pct(mon.base[s.key]) }" /></span><span class="stat-row__n">{{ mon.base[s.key] }}</span></dd>
      </div>
      <div class="stat-row stat-row--total"><dt>Totale</dt><dd><span class="stat-row__n">{{ total }}</span></dd></div>
    </dl>
  </article>
</template>

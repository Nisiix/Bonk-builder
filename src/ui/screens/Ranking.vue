<script setup lang="ts">
import { computed, ref } from 'vue'
import { OBJECTIVE_LABEL } from '../../engine/optimizer'
import type { Objective } from '../../engine/types'
import type { Rankings } from '../../rankings'
import type { Store } from '../../store'
import { formatDayMonth } from '../dates'
import { formatIt } from '../format'
import type { Names } from '../names'
import MonCard from '../components/MonCard.vue'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'

const props = defineProps<{ store: Store; names: Names; rankings: Rankings | null }>()

const OBJECTIVES: Objective[] = ['survival', 'speed', 'damage']
const s = props.store.state
const maps = computed(() => (props.store.data.maps ?? []).filter(m => props.rankings?.maps[m.key]))
const objective = ref<Objective>(s.objective)
const map = ref<string | null>(s.map && props.rankings?.maps[s.map] ? s.map : maps.value[0]?.key ?? null)
const monByKey = computed(() => new Map(props.store.data.mons.map(m => [m.key, m])))

const list = computed(() => {
  const l = map.value ? props.rankings?.maps[map.value]?.[objective.value] ?? [] : []
  const best = l[0]?.score ?? 0
  // Il punteggio è logaritmico: e^(Δ) − 1 è la differenza percentuale rispetto al primo.
  return l.map((e, i) => ({ ...e, pos: i + 1, mon: monByKey.value.get(e.mon)!, gap: Math.expm1(e.score - best) }))
    .filter(e => e.mon)
})
const n0 = (x: number) => Math.round(x).toLocaleString('it-IT')
</script>

<template>
  <div class="screen-stack ranking">
    <Panel v-if="!rankings" title="Classifica non disponibile">
      <p>La classifica va ricalcolata per questa versione dei dati di gioco con <code>scripts/analysis/rankings.ts</code>.</p>
    </Panel>
    <template v-else>
      <Panel title="I Pokémon migliori">
        <p class="hint">
          Forme finali e leggendari ({{ rankings.candidates }} Pokémon), ognuno con la sua build migliore di fine partita e il Laboratorio al massimo.
          Calcolata il {{ formatDayMonth(rankings.generatedAt) }}.
        </p>
        <div class="choice-grid choice-grid--3" role="group" aria-label="Modalità">
          <button
            v-for="o in OBJECTIVES" :key="o" type="button" class="choice-card" :class="{ 'choice-card--on': objective === o }"
            :aria-pressed="objective === o" @click="objective = o"
          ><span class="choice-card__title">{{ objective === o ? '✓ ' : '' }}{{ OBJECTIVE_LABEL[o] }}</span></button>
        </div>
        <h3 class="build-section__title rank-maps-title">Mappa</h3>
        <div class="map-chips" role="group" aria-label="Mappa">
          <button
            v-for="m in maps" :key="m.key" type="button" class="map-chip" :aria-pressed="map === m.key" @click="map = m.key"
          >{{ names.map(m.key) }}</button>
        </div>
      </Panel>

      <ol class="rank-list" :aria-label="`Classifica ${OBJECTIVE_LABEL[objective]}`">
        <li v-for="e in list" :key="e.mon.key" class="rank-card">
          <span class="rank-card__pos">{{ e.pos }}</span>
          <MonCard :mon="e.mon" :names="names" compact />
          <div class="rank-card__meta">
            <span v-if="e.pos === 1"><strong>Il migliore</strong></span>
            <span v-else><strong>{{ formatIt(e.gap * 100, 0) }}%</strong> rispetto al primo</span>
            <span>DPS {{ n0(e.axes.dps) }}</span>
            <span>Resistenza {{ n0(e.axes.ehp) }}</span>
            <span>Pulizia {{ n0(e.axes.clear) }}</span>
            <span v-if="e.unmodeled">{{ e.unmodeled }} effetti non valutati</span>
          </div>
          <PillButton
            color="purple" class="rank-card__go" :disabled="store.state.computing"
            @click="store.showBuild(e.mon.key, objective, map)"
          >Vedi la build</PillButton>
        </li>
      </ol>
      <p v-if="!list.length" class="empty">Nessun Pokémon in classifica per questa scelta.</p>
    </template>
  </div>
</template>

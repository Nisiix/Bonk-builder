<script setup lang="ts">
import { computed, ref } from 'vue'
import { OBJECTIVE_LABEL } from '../../engine/optimizer'
import type { Objective } from '../../engine/types'
import type { Rankings } from '../../rankings'
import type { Store } from '../../store'
import { formatDayMonth } from '../dates'
import { formatIt } from '../format'
import type { Names } from '../names'
import DifficultySelect from '../components/DifficultySelect.vue'
import { DEFAULT_TIER } from '../../engine/pressure'
import { ENDLESS_TIER_NOTE } from '../names'
import MapSelect from '../components/MapSelect.vue'
import MonCard from '../components/MonCard.vue'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'

const props = defineProps<{ store: Store; names: Names; rankings: Rankings | null }>()

const OBJECTIVES: Objective[] = ['survival', 'speed', 'damage']
const s = props.store.state
const maps = computed(() => (props.store.data.maps ?? []).filter(m => props.rankings?.maps[m.key]))
const objective = ref<Objective>(s.objective)
const map = ref<string | null>(s.map && props.rankings?.maps[s.map] ? s.map : maps.value[0]?.key ?? null)
const difficulty = ref<number>(s.difficulty)
const monByKey = computed(() => new Map(props.store.data.mons.map(m => [m.key, m])))
/** La modalità senza fine del gioco è sempre a difficoltà Normale: la Sopravvivenza ha una classifica sola. */
const tier = computed(() => (objective.value === 'survival' ? DEFAULT_TIER : difficulty.value))

const list = computed(() => {
  const l = map.value ? props.rankings?.maps[map.value]?.[String(tier.value)]?.[objective.value] ?? [] : []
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
      <p>Ricalcola la classifica per questi dati con <code>scripts/analysis/rankings.ts</code>.</p>
    </Panel>
    <template v-else>
      <Panel title="I Pokémon migliori">
        <p class="hint">
          {{ rankings.candidates }} Pokémon (forme finali e leggendari), ognuno con la sua build migliore.
          Aggiornata al {{ formatDayMonth(rankings.generatedAt) }}.
        </p>
        <div class="filter-row">
          <span class="filter-row__label">Modalità</span>
          <div class="segmented" role="group" aria-label="Modalità">
            <button
              v-for="o in OBJECTIVES" :key="o" type="button" class="segmented__btn" :class="{ 'segmented__btn--on': objective === o }"
              :aria-pressed="objective === o" @click="objective = o"
            >{{ objective === o ? '✓ ' : '' }}{{ OBJECTIVE_LABEL[o] }}</button>
          </div>
        </div>
        <div class="filter-row">
          <span class="filter-row__label">Mappa</span>
          <MapSelect v-model="map" :maps="maps" :names="names" label="Mappa della classifica" />
        </div>
        <div class="filter-row">
          <span class="filter-row__label">Difficoltà</span>
          <DifficultySelect
            v-model="difficulty" :names="names" label="Difficoltà della classifica"
            :fixed="objective === 'survival' ? DEFAULT_TIER : undefined"
          />
        </div>
        <p v-if="objective === 'survival'" class="hint">{{ ENDLESS_TIER_NOTE }}</p>
      </Panel>

      <ol class="rank-list" :aria-label="`Classifica ${OBJECTIVE_LABEL[objective]}`">
        <li v-for="e in list" :key="e.mon.key" class="rank-card">
          <span class="rank-card__pos">{{ e.pos }}</span>
          <MonCard :mon="e.mon" :names="names" compact />
          <div class="rank-card__meta">
            <span v-if="e.pos === 1"><strong>Il migliore</strong></span>
            <span v-else><strong>{{ formatIt(e.gap * 100, 0) }}%</strong> rispetto al primo</span>
            <span v-if="e.level !== undefined">Nv. {{ e.level }}</span>
            <span>DPS sui boss {{ n0(e.axes.dps) }}</span>
            <span>Resistenza {{ n0(e.axes.ehp) }}</span>
            <span>Danno alle ondate {{ n0(e.axes.clear) }}</span>
            <span v-if="objective === 'damage' && e.kos !== undefined">KO {{ n0(e.kos) }}</span>
            <span v-else-if="objective === 'survival' && e.survivedSec !== undefined">{{ e.completed ? 'Oltre' : 'Sopravvive' }} {{ formatIt(e.survivedSec / 60, 1) }} min</span>
            <span v-else-if="objective === 'speed' && e.completed && e.runSec !== undefined">Vittoria in {{ formatIt(e.runSec / 60, 1) }} min</span>
            <span v-else-if="e.survivedSec !== undefined">{{ e.completed ? 'Completata' : `Muore a ${formatIt(e.survivedSec / 60, 1)} min` }}</span>
            <span v-if="e.unmodeled">{{ e.unmodeled }} effetti non valutati</span>
          </div>
          <PillButton
            color="quiet" class="rank-card__go" :disabled="store.state.computing"
            @click="store.showBuild(e.mon.key, objective, map, tier)"
          >Vedi la build</PillButton>
        </li>
      </ol>
      <p v-if="!list.length" class="empty">Nessun Pokémon in classifica per questa scelta.</p>
    </template>
  </div>
</template>

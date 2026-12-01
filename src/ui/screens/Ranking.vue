<script setup lang="ts">
import { computed, ref } from 'vue'
import { searchIndex } from '../../engine/i18n'
import { OBJECTIVE_LABEL } from '../../engine/optimizer'
import type { Build, Mon, Objective } from '../../engine/types'
import type { Rankings } from '../../rankings'
import type { Store } from '../../store'
import { formatDayMonth } from '../dates'
import type { Names } from '../names'
import DifficultySelect from '../components/DifficultySelect.vue'
import { DEFAULT_TIER } from '../../engine/pressure'
import { ENDLESS_TIER_NOTE } from '../names'
import MapSelect from '../components/MapSelect.vue'
import Panel from '../components/Panel.vue'
import RankCard from '../components/RankCard.vue'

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

type Row = {
  pos: number; mon: Mon; gap: number; axes: { dps: number; ehp: number }; unmodeled: number; quick?: boolean
  build?: Build; start?: number; noRun: boolean
}
/** La lista della scelta: le voci con la build salvata, poi gli altri Pokémon (la build si calcola al clic). */
const list = computed<Row[]>(() => {
  if (!map.value) return []
  const key = String(tier.value)
  const l = props.rankings?.maps[map.value]?.[key]?.[objective.value] ?? []
  const listed = new Set(l.map(e => e.mon))
  const others = (props.rankings?.others?.[map.value]?.[key]?.[objective.value] ?? []).filter(e => !listed.has(e.mon))
  const best = l[0]?.score ?? others[0]?.score ?? 0
  const rows: (Omit<Row, 'pos' | 'mon' | 'gap'> & { key: string; score: number })[] = []
  for (const e of l) rows.push({ key: e.mon, score: e.score, axes: e.axes, unmodeled: e.unmodeled, build: e.build, start: e.start, noRun: e.runSec === undefined })
  for (const e of others) rows.push({ key: e.mon, score: e.score, axes: e.axes, unmodeled: e.unmodeled, quick: e.quick, noRun: true })
  // Il punteggio è logaritmico: e^(Δ) − 1 è la differenza percentuale rispetto al primo.
  return rows.filter(r => monByKey.value.has(r.key))
    .map((r, i) => ({ ...r, pos: i + 1, mon: monByKey.value.get(r.key)!, gap: Math.expm1(r.score - best) }))
})
/** La difficoltà manca dalla classifica (il ricalcolo la scrive livello per livello): è ancora in calcolo. */
const pending = computed(() => !!map.value && !!props.rankings && !props.rankings.maps[map.value]?.[String(tier.value)])
const go = (e: Row) => props.store.showBuild(e.mon.key, objective.value, map.value, tier.value, e.build, { start: e.start, noRun: e.noRun })

/** Filtro per nome: i Pokémon della classifica che corrispondono (stessa ricerca della scelta del Pokémon). */
const query = ref('')
const search = computed(() => searchIndex(props.store.data))
const shown = computed(() => {
  if (!query.value.trim()) return null
  const keys = new Set(search.value(query.value).filter(r => r.kind === 'mon').map(r => r.key))
  return list.value.filter(e => keys.has(e.mon.key))
})
const PODIUM = 3
const podium = computed(() => list.value.slice(0, PODIUM))
const rest = computed(() => list.value.slice(PODIUM))
</script>

<template>
  <div class="screen-stack ranking">
    <Panel v-if="!rankings" title="Classifica non disponibile">
      <p>Lo stato della classifica è in Info: il ricalcolo completo si chiede a Claude nel progetto.</p>
    </Panel>
    <template v-else>
      <Panel title="Ricerca la build">
        <p class="hint">
          {{ rankings.candidates }} Pokémon (forme finali e leggendari) con la build di fine partita migliore,
          Laboratorio al massimo. Aggiornata al {{ formatDayMonth(rankings.generatedAt) }}.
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
        <label class="field">
          <span class="field__label">Cerca</span>
          <input v-model="query" type="search" class="field__input" placeholder="Nome del Pokémon" autocomplete="off" />
        </label>
      </Panel>

      <ol v-if="shown" class="rank-list" :aria-label="`Ricerca nella classifica ${OBJECTIVE_LABEL[objective]}`">
        <RankCard
          v-for="e in shown" :key="e.mon.key" :pos="e.pos" :mon="e.mon" :names="names" :gap="e.gap" :axes="e.axes"
          :unmodeled="e.unmodeled" :quick="e.quick" :disabled="store.state.computing" @go="go(e)"
        />
      </ol>
      <p v-if="shown && !shown.length" class="empty">Nessun Pokémon con questo nome in questa classifica.</p>
      <template v-if="!shown">
        <ol class="rank-list rank-list--podium" :aria-label="`Podio ${OBJECTIVE_LABEL[objective]}`">
        <RankCard
          v-for="e in podium" :key="e.mon.key" :pos="e.pos" :mon="e.mon" :names="names" :gap="e.gap" :axes="e.axes"
          :unmodeled="e.unmodeled" :quick="e.quick" :disabled="store.state.computing" @go="go(e)"
        />
        </ol>
        <details v-if="rest.length" class="rank-more">
          <summary>Vedi altri Pokémon in classifica</summary>
          <ol class="rank-list" :start="PODIUM + 1" :aria-label="`Classifica ${OBJECTIVE_LABEL[objective]}, dal ${PODIUM + 1}º posto`">
        <RankCard
          v-for="e in rest" :key="e.mon.key" :pos="e.pos" :mon="e.mon" :names="names" :gap="e.gap" :axes="e.axes"
          :unmodeled="e.unmodeled" :quick="e.quick" :disabled="store.state.computing" @go="go(e)"
        />
          </ol>
        </details>
      </template>
      <p v-if="pending" class="empty">La classifica di questa difficoltà è in calcolo: arriva con il prossimo aggiornamento.</p>
      <p v-else-if="!list.length" class="empty">Nessun Pokémon in classifica per questa scelta.</p>
    </template>
  </div>
</template>

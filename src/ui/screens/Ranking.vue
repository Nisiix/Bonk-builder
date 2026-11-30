<script setup lang="ts">
import { computed, ref } from 'vue'
import { searchIndex } from '../../engine/i18n'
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
const MEDAL = ['oro', 'argento', 'bronzo'] as const
const medalOf = (pos: number) => MEDAL[pos - 1] ?? null
</script>

<template>
  <div class="screen-stack ranking">
    <Panel v-if="!rankings" title="Classifica non disponibile">
      <p>Lo stato della classifica è nelle Impostazioni: il ricalcolo completo si chiede a Claude nel progetto.</p>
    </Panel>
    <template v-else>
      <Panel title="I Pokémon migliori">
        <p class="hint">
          {{ rankings.candidates }} Pokémon (forme finali e leggendari), ognuno con la sua build di fine partita migliore,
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
      <PillButton v-if="store.state.lastResult" color="quiet" class="ranking__back" @click="store.go('plan')">Torna all'ultimo piano</PillButton>

      <ol v-if="shown" class="rank-list" :aria-label="`Ricerca nella classifica ${OBJECTIVE_LABEL[objective]}`">
        <li v-for="e in shown" :key="e.mon.key" class="rank-card" :class="medalOf(e.pos) ? `rank-card--${medalOf(e.pos)}` : ''">
          <span class="rank-card__pos" :aria-label="`${e.pos}º posto`">
            <svg v-if="medalOf(e.pos)" class="rank-card__crown" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
              <path d="M3 18h18l1.2-11-5.7 4.3L12 4 7.5 11.3 1.8 7z" />
              <rect x="3" y="19.5" width="18" height="2.5" rx="1" />
            </svg>
            <span class="rank-card__num">{{ e.pos }}</span>
          </span>
          <MonCard :mon="e.mon" :names="names" compact />
          <div class="rank-card__meta">
            <span v-if="e.pos === 1"><strong>Il migliore</strong></span>
            <span v-else><strong>{{ formatIt(e.gap * 100, 0) }}%</strong> rispetto al primo</span>
            <span>DPS sui boss {{ n0(e.axes.dps) }}</span>
            <span>Resistenza {{ n0(e.axes.ehp) }}</span>
            <span v-if="e.unmodeled">{{ e.unmodeled }} effetti non valutati</span>
          </div>
          <PillButton
            color="quiet" class="rank-card__go" :disabled="store.state.computing"
            @click="store.showBuild(e.mon.key, objective, map, tier, e.build, { start: e.start, noRun: e.runSec === undefined })"
          >Vedi la build</PillButton>
        </li>
      </ol>
      <p v-if="shown && !shown.length" class="empty">Nessun Pokémon con questo nome in questa classifica.</p>
      <template v-if="!shown">
        <ol class="rank-list rank-list--podium" :aria-label="`Podio ${OBJECTIVE_LABEL[objective]}`">
        <li v-for="e in podium" :key="e.mon.key" class="rank-card" :class="medalOf(e.pos) ? `rank-card--${medalOf(e.pos)}` : ''">
          <span class="rank-card__pos" :aria-label="`${e.pos}º posto`">
            <svg v-if="medalOf(e.pos)" class="rank-card__crown" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
              <path d="M3 18h18l1.2-11-5.7 4.3L12 4 7.5 11.3 1.8 7z" />
              <rect x="3" y="19.5" width="18" height="2.5" rx="1" />
            </svg>
            <span class="rank-card__num">{{ e.pos }}</span>
          </span>
          <MonCard :mon="e.mon" :names="names" compact />
          <div class="rank-card__meta">
            <span v-if="e.pos === 1"><strong>Il migliore</strong></span>
            <span v-else><strong>{{ formatIt(e.gap * 100, 0) }}%</strong> rispetto al primo</span>
            <span>DPS sui boss {{ n0(e.axes.dps) }}</span>
            <span>Resistenza {{ n0(e.axes.ehp) }}</span>
            <span v-if="e.unmodeled">{{ e.unmodeled }} effetti non valutati</span>
          </div>
          <PillButton
            color="quiet" class="rank-card__go" :disabled="store.state.computing"
            @click="store.showBuild(e.mon.key, objective, map, tier, e.build, { start: e.start, noRun: e.runSec === undefined })"
          >Vedi la build</PillButton>
        </li>
        </ol>
        <details v-if="rest.length" class="rank-more">
          <summary>Altri {{ rest.length }} Pokémon in classifica</summary>
          <ol class="rank-list" :start="PODIUM + 1" :aria-label="`Classifica ${OBJECTIVE_LABEL[objective]}, dal {PODIUM + 1}º posto`">
        <li v-for="e in rest" :key="e.mon.key" class="rank-card" :class="medalOf(e.pos) ? `rank-card--${medalOf(e.pos)}` : ''">
          <span class="rank-card__pos" :aria-label="`${e.pos}º posto`">
            <svg v-if="medalOf(e.pos)" class="rank-card__crown" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
              <path d="M3 18h18l1.2-11-5.7 4.3L12 4 7.5 11.3 1.8 7z" />
              <rect x="3" y="19.5" width="18" height="2.5" rx="1" />
            </svg>
            <span class="rank-card__num">{{ e.pos }}</span>
          </span>
          <MonCard :mon="e.mon" :names="names" compact />
          <div class="rank-card__meta">
            <span v-if="e.pos === 1"><strong>Il migliore</strong></span>
            <span v-else><strong>{{ formatIt(e.gap * 100, 0) }}%</strong> rispetto al primo</span>
            <span>DPS sui boss {{ n0(e.axes.dps) }}</span>
            <span>Resistenza {{ n0(e.axes.ehp) }}</span>
            <span v-if="e.unmodeled">{{ e.unmodeled }} effetti non valutati</span>
          </div>
          <PillButton
            color="quiet" class="rank-card__go" :disabled="store.state.computing"
            @click="store.showBuild(e.mon.key, objective, map, tier, e.build, { start: e.start, noRun: e.runSec === undefined })"
          >Vedi la build</PillButton>
        </li>
          </ol>
        </details>
      </template>
      <p v-if="!list.length" class="empty">Nessun Pokémon in classifica per questa scelta.</p>
    </template>
  </div>
</template>

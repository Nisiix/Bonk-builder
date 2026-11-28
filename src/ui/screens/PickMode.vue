<script setup lang="ts">
import { computed } from 'vue'
import { OBJECTIVE_LABEL } from '../../engine/optimizer'
import type { Objective } from '../../engine/types'
import type { Store } from '../../store'
import type { Names } from '../names'
import MonCard from '../components/MonCard.vue'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'
import TypeChip from '../components/TypeChip.vue'

const props = defineProps<{ store: Store; names: Names }>()

const MODES: { key: Objective; color: 'green' | 'yellow' | 'red'; desc: string }[] = [
  { key: 'survival', color: 'green', desc: 'Resistere il più a lungo: vita, armatura, cure e rigenerazione.' },
  { key: 'speed', color: 'yellow', desc: 'Finire la partita in fretta: danno ad area, velocità e pulizia delle ondate.' },
  { key: 'damage', color: 'red', desc: 'Più KO possibili: danno su tante ondate di nemici, cioè danno al secondo per area.' },
]
const s = props.store.state
const mon = computed(() => props.store.data.mons.find(m => m.key === s.monKey))
const maps = computed(() => props.store.data.maps ?? [])
</script>

<template>
  <div class="screen-stack pick-mode">
    <Panel v-if="!mon" title="Nessun Pokémon scelto">
      <PillButton color="purple" @click="store.go('pickMon')">Scegli il Pokémon</PillButton>
    </Panel>
    <template v-else>
      <div class="panel chosen-card">
        <MonCard :mon="mon" :names="names" />
        <button type="button" class="link-btn" @click="store.go('pickMon')">Cambia Pokémon</button>
      </div>

      <Panel title="Modalità">
        <div class="choice-grid choice-grid--3" role="group" aria-label="Modalità">
          <button
            v-for="m in MODES" :key="m.key" type="button" class="choice-card" :class="[`choice-card--${m.color}`, { 'choice-card--on': s.objective === m.key }]"
            :aria-pressed="s.objective === m.key" @click="s.objective = m.key"
          >
            <span class="choice-card__title">{{ s.objective === m.key ? '✓ ' : '' }}{{ OBJECTIVE_LABEL[m.key] }}</span>
            <span class="choice-card__desc">{{ m.desc }}</span>
          </button>
        </div>
      </Panel>

      <Panel v-if="maps.length" title="Mappa">
        <div class="choice-grid" role="group" aria-label="Mappa">
          <button
            v-for="mp in maps" :key="mp.key" type="button" class="choice-card" :class="{ 'choice-card--on': s.map === mp.key }"
            :aria-pressed="s.map === mp.key" @click="s.map = mp.key"
          >
            <span class="choice-card__title">{{ s.map === mp.key ? '✓ ' : '' }}{{ names.map(mp.key) }}</span>
            <span class="choice-card__types"><TypeChip v-for="t in mp.types" :key="t" :type="t" /></span>
            <span v-if="mp.legendaries.length" class="choice-card__desc">Leggendari: {{ mp.legendaries.map(names.mon).join(', ') }}</span>
          </button>
          <button
            type="button" class="choice-card" :class="{ 'choice-card--on': s.map === null }"
            :aria-pressed="s.map === null" @click="s.map = null"
          >
            <span class="choice-card__title">{{ s.map === null ? '✓ ' : '' }}Nessuna mappa</span>
            <span class="choice-card__desc">Nemico neutro: non conta l'efficacia dei tipi.</span>
          </button>
        </div>
      </Panel>

      <PillButton color="green" class="cta" :disabled="s.computing" @click="store.calculate()">
        {{ s.computing ? 'Calcolo…' : 'Calcola la build migliore' }}
      </PillButton>
      <p v-if="s.error" class="error" role="alert">{{ s.error }}</p>
    </template>
  </div>
</template>

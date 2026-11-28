<script setup lang="ts">
import { computed } from 'vue'
import { OBJECTIVE_LABEL } from '../../engine/optimizer'
import type { Objective } from '../../engine/types'
import type { Store } from '../../store'
import type { Names } from '../names'
import DifficultySelect from '../components/DifficultySelect.vue'
import { DEFAULT_TIER } from '../../engine/pressure'
import { ENDLESS_TIER_NOTE } from '../names'
import MapSelect from '../components/MapSelect.vue'
import MonCard from '../components/MonCard.vue'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'

const props = defineProps<{ store: Store; names: Names }>()

const MODES: { key: Objective; color: 'green' | 'yellow' | 'red'; desc: string }[] = [
  { key: 'survival', color: 'green', desc: 'Resisti il più a lungo nella partita senza fine: contano PS, armatura e cure.' },
  { key: 'speed', color: 'yellow', desc: 'Finisci la partita prima possibile: conta il danno sui boss.' },
  { key: 'damage', color: 'red', desc: 'Fai più KO possibili senza cadere: conta il danno ad area sulle ondate.' },
]
const s = props.store.state
const mon = computed(() => props.store.data.mons.find(m => m.key === s.monKey))
const maps = computed(() => props.store.data.maps ?? [])
const chosenMap = computed(() => maps.value.find(m => m.key === s.map))
</script>

<template>
  <div class="screen-stack pick-mode">
    <Panel v-if="!mon" title="Nessun Pokémon scelto">
      <PillButton color="primary" @click="store.go('pickMon')">Scegli il Pokémon</PillButton>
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
        <MapSelect v-model="s.map" :maps="maps" :names="names" allow-none />
        <p v-if="chosenMap?.legendaries.length" class="hint map-select-note">Leggendari della mappa: {{ chosenMap.legendaries.map(names.mon).join(', ') }}</p>
      </Panel>

      <Panel title="Difficoltà">
        <DifficultySelect v-model="s.difficulty" :names="names" :fixed="s.objective === 'survival' ? DEFAULT_TIER : undefined" />
        <p v-if="s.objective === 'survival'" class="hint">{{ ENDLESS_TIER_NOTE }}</p>
      </Panel>

      <PillButton color="primary" class="cta" :disabled="s.computing" @click="store.calculate()">
        {{ s.computing ? 'Calcolo…' : 'Calcola la build migliore' }}
      </PillButton>
      <p v-if="s.error" class="error" role="alert">{{ s.error }}</p>
    </template>
  </div>
</template>

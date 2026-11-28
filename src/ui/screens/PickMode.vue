<script setup lang="ts">
import { computed } from 'vue'
import { OBJECTIVE_LABEL } from '../../engine/optimizer'
import type { Objective } from '../../engine/types'
import type { Store } from '../../store'
import type { Names } from '../names'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'
import TypeChip from '../components/TypeChip.vue'

const props = defineProps<{ store: Store; names: Names }>()

const MODES: { key: Objective; color: 'green' | 'yellow' | 'red' }[] = [
  { key: 'survival', color: 'green' },
  { key: 'speed', color: 'yellow' },
  { key: 'damage', color: 'red' },
]
const s = props.store.state
const mon = computed(() => props.store.data.mons.find(m => m.key === s.monKey))
</script>

<template>
  <div class="screen-stack pick-mode">
    <Panel v-if="!mon" title="Nessun Pokémon scelto">
      <PillButton color="purple" @click="store.go('pickMon')">Scegli il Pokémon</PillButton>
    </Panel>
    <template v-else>
      <Panel>
        <div class="chosen">
          <h2 class="chosen__name">{{ names.mon(mon.key) }}</h2>
          <span class="chosen__types"><TypeChip v-for="t in mon.types" :key="t" :type="t" /></span>
          <button type="button" class="link-btn" @click="store.go('pickMon')">Cambia</button>
        </div>
      </Panel>
      <Panel title="Obiettivo">
        <div class="mode-pills" role="group" aria-label="Obiettivo">
          <PillButton
            v-for="m in MODES" :key="m.key" :color="m.color"
            :class="{ 'pill-btn--off': s.objective !== m.key }" :aria-pressed="s.objective === m.key"
            :icon="s.objective === m.key ? '✓' : undefined"
            @click="s.objective = m.key"
          >{{ OBJECTIVE_LABEL[m.key] }}</PillButton>
        </div>
      </Panel>
      <Panel title="Partita">
        <label class="field field--inline">
          <span class="field__label">Livello</span>
          <input v-model.number="s.level" type="number" inputmode="numeric" min="1" max="100" step="1" class="field__input field__input--short" />
        </label>
        <label class="check">
          <input v-model="s.fourthSlot" type="checkbox" />
          <span>4° slot (Laboratorio)</span>
        </label>
      </Panel>
      <PillButton color="green" class="cta" :disabled="s.computing" @click="store.calculate()">
        {{ s.computing ? 'Calcolo…' : 'Calcola' }}
      </PillButton>
      <p v-if="s.error" class="error" role="alert">{{ s.error }}</p>
    </template>
  </div>
</template>

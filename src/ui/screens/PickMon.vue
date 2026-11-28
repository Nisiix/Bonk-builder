<script setup lang="ts">
import { computed, ref } from 'vue'
import { searchIndex } from '../../engine/i18n'
import type { Mon } from '../../engine/types'
import type { Store } from '../../store'
import type { Names } from '../names'
import MonCard from '../components/MonCard.vue'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'

const props = defineProps<{ store: Store; names: Names }>()

const query = ref('')
const search = computed(() => searchIndex(props.store.data))
const byKey = computed(() => new Map(props.store.data.mons.map(m => [m.key, m])))

const list = computed<Mon[]>(() => {
  if (!query.value.trim()) return props.store.data.mons
  return search.value(query.value)
    .filter(r => r.kind === 'mon')
    .map(r => byKey.value.get(r.key))
    .filter((m): m is Mon => m !== undefined)
})
</script>

<template>
  <div class="screen-stack pick-mon">
    <Panel title="Scegli il Pokémon">
      <p class="hint">Il piano è la build finale da completare entro fine partita, con il Laboratorio al massimo.</p>
      <label class="field">
        <span class="field__label">Cerca</span>
        <input v-model="query" type="search" class="field__input" placeholder="Nome del Pokémon" autocomplete="off" />
      </label>
    </Panel>
    <PillButton v-if="store.state.lastResult" color="purple" @click="store.go('plan')">Vedi l'ultimo piano</PillButton>
    <ul class="mon-grid" aria-label="Pokémon">
      <li v-for="m in list" :key="m.key">
        <button
          type="button" class="mon-pick" :class="{ 'mon-pick--on': store.state.monKey === m.key }"
          :aria-label="names.mon(m.key)" @click="store.pickMon(m.key)"
        >
          <MonCard :mon="m" :names="names" compact />
        </button>
      </li>
    </ul>
    <p v-if="list.length === 0" class="empty">Nessun Pokémon trovato.</p>
  </div>
</template>

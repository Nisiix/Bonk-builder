<script setup lang="ts">
import { computed, ref } from 'vue'
import { searchIndex } from '../../engine/i18n'
import { PK_TYPES } from '../../engine/schema'
import type { Mon, PkType } from '../../engine/types'
import type { Store } from '../../store'
import type { Names } from '../names'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'
import TypeChip from '../components/TypeChip.vue'

const props = defineProps<{ store: Store; names: Names }>()

const query = ref('')
const typeFilter = ref<PkType | null>(null)
const search = computed(() => searchIndex(props.store.data))
const byKey = computed(() => new Map(props.store.data.mons.map(m => [m.key, m])))

const list = computed<Mon[]>(() => {
  let mons = props.store.data.mons
  if (query.value.trim()) {
    mons = search.value(query.value)
      .filter(r => r.kind === 'mon')
      .map(r => byKey.value.get(r.key))
      .filter((m): m is Mon => m !== undefined)
  }
  const t = typeFilter.value
  return t ? mons.filter(m => (m.types as PkType[]).includes(t)) : mons
})

const toggleType = (t: PkType) => { typeFilter.value = typeFilter.value === t ? null : t }
</script>

<template>
  <div class="screen-stack pick-mon">
    <Panel title="Scegli il Pokémon">
      <label class="field">
        <span class="field__label">Cerca</span>
        <input v-model="query" type="search" class="field__input" placeholder="Nome del Pokémon" autocomplete="off" />
      </label>
      <div class="type-filter" role="group" aria-label="Filtra per tipo">
        <button
          v-for="t in PK_TYPES" :key="t" type="button" class="type-filter__btn"
          :class="{ 'type-filter__btn--on': typeFilter === t }" :aria-pressed="typeFilter === t"
          @click="toggleType(t)"
        >
          <TypeChip :type="t" />
        </button>
      </div>
    </Panel>
    <PillButton v-if="store.state.lastResult" color="purple" @click="store.go('plan')">Vedi l'ultimo piano</PillButton>
    <ul class="mon-list" aria-label="Pokémon">
      <li v-for="m in list" :key="m.key">
        <button type="button" class="mon-row" :class="{ 'mon-row--on': store.state.monKey === m.key }" @click="store.pickMon(m.key)">
          <span class="mon-row__name">{{ names.mon(m.key) }}</span>
          <span class="mon-row__types"><TypeChip v-for="t in m.types" :key="t" :type="t" /></span>
          <span class="mon-row__go" aria-hidden="true">›</span>
        </button>
      </li>
    </ul>
    <p v-if="list.length === 0" class="empty">Nessun Pokémon trovato.</p>
  </div>
</template>

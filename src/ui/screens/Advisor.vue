<script setup lang="ts">
import { computed } from 'vue'
import { moveLevelOf } from '../../engine/objectives'
import { MOVE_LEVEL } from '../../engine/stats'
import { OBJECTIVE_LABEL } from '../../engine/optimizer'
import type { Store } from '../../store'
import type { Names } from '../names'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'

const props = defineProps<{ store: Store; names: Names }>()

const s = props.store.state
const build = computed(() => s.currentBuild)

const items = computed(() => Object.entries(build.value?.items ?? {}).filter(([, n]) => n > 0))
const vitamins = computed(() => Object.entries(build.value?.vitamins ?? {}).filter(([, n]) => n > 0)
  .map(([key, n]) => ({ key, name: props.names.vitamin(key), levels: n })))
</script>

<template>
  <div class="screen-stack advisor">
    <Panel v-if="!build" title="Nessuna build attuale">
      <p>Calcola un piano e premi «Consigliere», oppure parti da una build vuota.</p>
      <div class="actions">
        <PillButton v-if="s.monKey" color="primary" @click="store.startEmptyBuild()">
          Build vuota con {{ names.mon(s.monKey) }}
        </PillButton>
        <PillButton color="quiet" @click="store.go('pickMon')">Scegli il Pokémon</PillButton>
      </div>
    </Panel>
    <template v-else>
      <PillButton v-if="s.lastResult" color="quiet" class="advisor__back" @click="store.go('plan')">Indietro alla build di {{ names.mon(s.lastResult.build.monKey) }}</PillButton>
      <Panel title="Build attuale">
        <ul class="build-head tag-list">
          <li class="tag">{{ names.mon(build.monKey) }}</li>
          <li class="tag">{{ OBJECTIVE_LABEL[s.objective] }}</li>
          <li class="tag">{{ build.map ? names.map(build.map) : 'Nessuna mappa' }}</li>
        </ul>
        <p class="hint">Tocca un elemento per toglierlo.</p>
        <div class="build-group">
          <h3>Mosse</h3>
          <p v-if="!build.moves.length" class="empty">Nessuna</p>
          <button
            v-for="m in build.moves" :key="m" type="button" class="build-chip"
            :aria-label="`Rimuovi ${names.move(m)}`" @click="store.removeMove(m)"
          >{{ names.move(m) }}<template v-if="moveLevelOf(build, m) < MOVE_LEVEL"> Nv. {{ moveLevelOf(build, m) }}</template> <span aria-hidden="true">✕</span></button>
        </div>
        <div v-if="build.unions.length" class="build-group">
          <h3>Unioni</h3>
          <button
            v-for="(u, i) in build.unions" :key="u.join('+')" type="button" class="build-chip"
            :aria-label="`Rimuovi Unione ${names.unionPair(u.join('+'))}`" @click="store.removeUnion(i)"
          >{{ names.union(u.join('+')) }}<template v-if="(build.fusionStars?.[u.join('+')] ?? 1) > 1"> ★{{ build.fusionStars![u.join('+')] }}</template> <span aria-hidden="true">✕</span></button>
        </div>
        <div class="build-group">
          <h3>Strumenti</h3>
          <p v-if="!items.length" class="empty">Nessuno</p>
          <button
            v-for="[k, n] in items" :key="k" type="button" class="build-chip"
            :aria-label="`Rimuovi ${names.item(k)}`" @click="store.removeItem(k)"
          >{{ names.item(k) }} ×{{ n }} <span aria-hidden="true">✕</span></button>
        </div>
        <div class="build-group">
          <h3>Reliquie</h3>
          <p v-if="!build.relics.length" class="empty">Nessuna</p>
          <button
            v-for="r in build.relics" :key="r" type="button" class="build-chip"
            :aria-label="`Rimuovi ${names.relic(r)}`" @click="store.removeRelic(r)"
          >{{ names.relic(r) }} <span aria-hidden="true">✕</span></button>
        </div>
        <div v-if="vitamins.length" class="build-group">
          <h3>Vitamine</h3>
          <button
            v-for="v in vitamins" :key="v.key" type="button" class="build-chip"
            :aria-label="`Rimuovi ${v.name}`" @click="store.removeVitamin(v.key)"
          >{{ v.name }} Nv. {{ v.levels }} <span aria-hidden="true">✕</span></button>
        </div>
      </Panel>

    </template>
  </div>
</template>

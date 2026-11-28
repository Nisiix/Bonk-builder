<script setup lang="ts">
import { computed } from 'vue'
import { OBJECTIVE_LABEL } from '../../engine/optimizer'
import type { ScoreBreakdown } from '../../engine/objectives'
import type { Build } from '../../engine/types'
import type { Store } from '../../store'
import { formatIt } from '../format'
import type { Names } from '../names'
import Contribution from '../components/Contribution.vue'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'
import ScoreBars from '../components/ScoreBars.vue'

const props = defineProps<{ store: Store; names: Names }>()

const TOP = 3
const s = props.store.state
const result = computed(() => s.lastResult)
const objective = computed(() => s.planObjective ?? s.objective)

/** Le etichette delle vitamine del motore usano la chiave della statistica: qui il nome italiano. */
const contribLabel = (c: ScoreBreakdown['contributions'][number]) =>
  c.source.startsWith('vitamin:') ? `Vitamina: ${props.names.vitamin(c.source)}` : c.label
const contributions = computed(() => (result.value?.score.contributions ?? []).map(c => ({ ...c, label: contribLabel(c) })))
const top = computed(() => contributions.value.slice(0, TOP))
const rest = computed(() => contributions.value.slice(TOP))

const unmodeled = computed(() => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const u of result.value?.score.unmodeled ?? []) {
    const line = `Non valutato: ${props.names.source(u.source)} (${u.reason})`
    if (!seen.has(line)) { seen.add(line); out.push(line) }
  }
  return out
})

const summary = (b: Build) => {
  const parts = [b.moves.map(props.names.move).join(', ')]
  if (b.unions.length) parts.push(b.unions.map(u => props.names.union(`${u[0]}+${u[1]}`)).join(', '))
  const items = Object.entries(b.items).filter(([, n]) => n > 0).map(([k, n]) => `${props.names.item(k)} ×${n}`)
  if (items.length) parts.push(items.join(', '))
  if (b.relics.length) parts.push(b.relics.map(props.names.relic).join(', '))
  return parts.join(' · ')
}
</script>

<template>
  <div class="screen-stack plan">
    <Panel v-if="!result" title="Nessun piano">
      <p>Scegli un Pokémon e un obiettivo, poi premi «Calcola».</p>
      <PillButton color="purple" @click="store.go('pickMon')">Scegli il Pokémon</PillButton>
    </Panel>
    <template v-else>
      <Panel :title="`${names.mon(result.build.monKey)} · ${OBJECTIVE_LABEL[objective]}`">
        <ScoreBars :axes="result.score.axes" :objective="objective" />
        <p class="score-total">Punteggio totale: <strong>{{ formatIt(result.score.total, 2) }}</strong></p>
        <p v-if="result.score.estimated" class="note">
          Resistenza stimata: la formula dell'armatura e delle fusioni non è ancora verificata con il gioco.
        </p>
      </Panel>

      <Panel title="Piano">
        <ol class="plan-steps">
          <li v-for="st in result.steps" :key="`${st.kind}:${st.key}`" class="plan-step">
            <span class="plan-step__label">{{ st.order }}. {{ names.step(st) }}</span>
            <span class="plan-step__why"><span aria-hidden="true">— </span>{{ st.why }}</span>
          </li>
        </ol>
      </Panel>

      <Panel title="Contributi principali">
        <div class="top-contributions">
          <Contribution v-for="c in top" :key="c.source" :label="c.label" :delta="c.delta" />
        </div>
        <p class="hint">Variazione del punteggio togliendo l'elemento dalla build.</p>
        <details v-if="rest.length" class="more">
          <summary>Tutti i contributi ({{ contributions.length }})</summary>
          <div class="contrib-list">
            <Contribution v-for="c in rest" :key="c.source" :label="c.label" :delta="c.delta" />
          </div>
        </details>
      </Panel>

      <Panel v-if="unmodeled.length" class="unmodeled">
        <h2 class="panel__title"><span aria-hidden="true">⚠ </span>Effetti non valutati</h2>
        <ul class="warn-list">
          <li v-for="line in unmodeled" :key="line"><span aria-hidden="true">⚠ </span>{{ line }}</li>
        </ul>
        <p class="hint">Questi effetti non sono nel punteggio: non contano come zero, semplicemente il calcolo non li conosce.</p>
      </Panel>

      <details v-if="result.alternatives.length" class="alternatives panel">
        <summary>Alternative ({{ result.alternatives.length }})</summary>
        <ul class="alt-list">
          <li v-for="(a, i) in result.alternatives" :key="i">
            <span>{{ summary(a.build) }}</span>
            <span class="alt-list__score">Punteggio {{ formatIt(a.score.total, 2) }}</span>
          </li>
        </ul>
      </details>

      <div class="actions">
        <PillButton color="purple" @click="store.useAsCurrent()">Usa come build attuale</PillButton>
        <PillButton color="yellow" @click="store.go('pickMode')">Cambia obiettivo</PillButton>
      </div>
    </template>
  </div>
</template>

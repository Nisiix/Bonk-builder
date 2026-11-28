<script setup lang="ts">
import { computed } from 'vue'
import { ARMOR_IS_ESTIMATED, FUSION_IS_ESTIMATED } from '../../engine/combat'
import { OBJECTIVE_LABEL, fmtPct } from '../../engine/optimizer'
import type { ScoreBreakdown } from '../../engine/objectives'
import type { Build } from '../../engine/types'
import type { Store } from '../../store'
import { formatIt } from '../format'
import type { Names } from '../names'
import BuildCards from '../components/BuildCards.vue'
import MapGuide from '../components/MapGuide.vue'
import StatSheet from '../components/StatSheet.vue'
import Contribution from '../components/Contribution.vue'
import type { ContributionTone } from '../components/Contribution.vue'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'
import ScoreBars from '../components/ScoreBars.vue'

const props = defineProps<{ store: Store; names: Names }>()

const TOP = 3
const s = props.store.state
// Un piano si mostra solo con l'obiettivo con cui è stato calcolato.
const plan = computed(() => (s.lastResult && s.planObjective ? { result: s.lastResult, objective: s.planObjective } : null))
const result = computed(() => plan.value?.result ?? null)
const objective = computed(() => plan.value?.objective ?? s.objective)

/** Le etichette delle vitamine del motore usano la chiave della statistica: qui il nome italiano. */
const contribLabel = (c: ScoreBreakdown['contributions'][number]) =>
  c.source.startsWith('vitamin:') ? `Vitamina: ${props.names.vitamin(c.source)}` : c.label

/** Tono dal testo mostrato (arrotondato): "+0%"/"+0,0%" è neutro. */
const toneOf = (pct: string): ContributionTone =>
  /^[+−]0(,0)?%$/.test(pct) ? 'zero' : pct.startsWith('−') ? 'neg' : 'pos'

/**
 * Contributi in parole semplici, come i passi del piano: e^Δ − 1 in percentuale del punteggio
 * dell'obiettivo. Se l'effetto non è modellato e il Δ è nullo → "non valutato: …", mai "+0%".
 */
const contributions = computed(() => {
  const r = result.value
  if (!r) return []
  const reasons = new Map<string, string[]>()
  for (const u of r.score.unmodeled) {
    const list = reasons.get(u.source) ?? []
    if (!list.includes(u.reason)) list.push(u.reason)
    reasons.set(u.source, list)
  }
  const label = OBJECTIVE_LABEL[objective.value]
  const estimated = new Set(r.score.estimatedSources)
  return r.score.contributions.map(c => {
    const why = reasons.get(c.source)
    if (why && Math.abs(c.delta) < 1e-9) return { ...c, label: contribLabel(c), text: `non valutato: ${why.join('; ')}`, tone: 'na' as const }
    const pct = fmtPct(c.delta)
    const text = `${pct} punteggio ${label}${estimated.has(c.source) ? ' (stima)' : ''}${why ? ' · parte non valutata' : ''}`
    return { ...c, label: contribLabel(c), text, tone: toneOf(pct) }
  })
})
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

/** Candidati scartati dal piano perché non valutabili: un elemento per sorgente, motivi uniti. */
const excluded = computed(() => {
  const bySource = new Map<string, string[]>()
  for (const u of result.value?.excluded ?? []) {
    const list = bySource.get(u.source) ?? []
    if (!list.includes(u.reason)) list.push(u.reason)
    bySource.set(u.source, list)
  }
  return [...bySource].map(([src, why]) => `${props.names.source(src)} (${why.join('; ')})`)
})

/** Note di stima con la causa reale: l'armatura solo se la sua formula è stimata, le fusioni solo con Unioni. */
const estimateNotes = computed(() => {
  const r = result.value
  if (!r?.score.estimated) return []
  const notes: string[] = []
  if (ARMOR_IS_ESTIMATED) notes.push('Resistenza stimata: la formula dell\'armatura non è ancora verificata con il gioco.')
  if (FUSION_IS_ESTIMATED && r.build.unions.length > 0) notes.push('Danno delle Unioni stimato: la formula delle fusioni non è ancora verificata con il gioco.')
  if (!notes.length) notes.push('Punteggio stimato: alcune formule non sono ancora verificate con il gioco.')
  return notes
})

const altNote = (score: ScoreBreakdown) => {
  const parts = [`${fmtPct(score.total - (result.value?.score.total ?? score.total))} rispetto al piano`]
  const n = new Set(score.unmodeled.map(u => `${u.source}\u0000${u.reason}`)).size
  if (n) parts.push(`${n} ${n === 1 ? 'effetto non valutato' : 'effetti non valutati'}`)
  if (score.estimated || score.estimatedSources.length) parts.push('stima')
  return parts.join(' · ')
}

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
        <p class="plan-context">
          {{ result.build.map ? `Mappa: ${names.map(result.build.map)}` : 'Nessuna mappa (nemico neutro)' }}
          · Difficoltà: {{ names.difficulty(result.build.difficulty ?? 0) }}
          · Build di fine partita, Laboratorio al massimo
        </p>
        <ScoreBars :axes="result.score.axes" :objective="objective" />
        <p class="score-total">
          Indice complessivo <strong>{{ formatIt(result.score.total, 2) }}</strong>
          <span class="hint">(scala logaritmica: +0,1 ≈ +10%; serve solo a confrontare build con lo stesso obiettivo)</span>
        </p>
        <p v-for="n in estimateNotes" :key="n" class="note">{{ n }}</p>
      </Panel>

      <Panel title="Scheda">
        <StatSheet :build="result.build" :data="store.data" :objective="objective" :axes="result.score.axes" :run="result.score" />
      </Panel>

      <Panel title="Build">
        <BuildCards :build="result.build" :data="store.data" :names="names" />
      </Panel>

      <Panel :title="`Cosa fare in mappa · ${OBJECTIVE_LABEL[objective]}`" class="guide-panel">
        <MapGuide :build="result.build" :data="store.data" :objective="objective" :names="names" />
      </Panel>

      <details class="panel plan-order">
        <summary>Ordine consigliato per completarla ({{ result.steps.length }} passi)</summary>
        <ol class="plan-steps">
          <li v-for="st in result.steps" :key="`${st.kind}:${st.key}`" class="plan-step">
            <span class="plan-step__label">{{ st.order }}. {{ names.step(st) }}</span>
            <span class="plan-step__why"><span aria-hidden="true">— </span>{{ st.why }}</span>
          </li>
        </ol>
      </details>

      <Panel title="Contributi principali">
        <div class="top-contributions">
          <Contribution v-for="c in top" :key="c.source" :label="c.label" :delta="c.delta" :text="c.text" :tone="c.tone" />
        </div>
        <details v-if="rest.length" class="more">
          <summary>Tutti i contributi ({{ contributions.length }})</summary>
          <div class="contrib-list">
            <Contribution v-for="c in rest" :key="c.source" :label="c.label" :delta="c.delta" :text="c.text" :tone="c.tone" />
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

      <details v-if="excluded.length" class="panel excluded">
        <summary><span aria-hidden="true">⚠&nbsp;</span>Non considerati nel piano perché non valutabili ({{ excluded.length }})</summary>
        <ul class="warn-list">
          <li v-for="line in excluded" :key="line"><span aria-hidden="true">⚠ </span>{{ line }}</li>
        </ul>
        <p class="hint">Il calcolo non sa quanto valgono, quindi non li ha messi nel piano: potrebbero comunque essere utili, valutali tu.</p>
      </details>

      <details v-if="result.alternatives.length" class="alternatives panel">
        <summary>Alternative ({{ result.alternatives.length }})</summary>
        <ul class="alt-list">
          <li v-for="(a, i) in result.alternatives" :key="i">
            <span>{{ summary(a.build) }}</span>
            <span class="alt-list__score">{{ altNote(a.score) }}</span>
          </li>
        </ul>
      </details>

      <div class="actions">
        <PillButton color="purple" @click="store.useAsCurrent()">Usa come build attuale</PillButton>
        <PillButton color="yellow" @click="store.go('pickMode')">Cambia modalità o mappa</PillButton>
      </div>
    </template>
  </div>
</template>

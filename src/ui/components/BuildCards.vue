<script setup lang="ts">
import { computed } from 'vue'
import { BLESSING_ELEMENT_NAME } from '../../engine/blessings'
import type { BlessingAdvice } from '../../engine/blessings'
import { MAP_ELEMENT_NAME, mapAdviceOf } from '../../engine/mapchoices'
import type { MapAdvice } from '../../engine/mapchoices'
import type { Build, GameData } from '../../engine/types'
import type { Names } from '../names'
import TypeChip from './TypeChip.vue'

const props = defineProps<{ build: Build; data: GameData; names: Names; blessings?: BlessingAdvice | null; mapAdvice?: MapAdvice | null }>()

const CLASS_LABEL = { physical: 'Fisica', special: 'Speciale', status: 'Stato' } as Record<string, string>
// Solo i nomi (Nisiix): niente livelli né effetti, che si vedono già nel gioco.
const moves = computed(() => props.build.moves.map(k => ({ key: k, def: props.data.moves.find(m => m.key === k) })))
const items = computed(() => Object.entries(props.build.items).filter(([, n]) => n > 0).map(([k, n]) => ({ key: k, n })))
const relics = computed(() => props.build.relics.map(k => ({ key: k })))
/** Vitamine prese (nome dalla tabella del gioco). */
const vitamins = computed(() => Object.entries(props.build.vitamins).filter(([, n]) => n > 0)
  .map(([key]) => ({ key, name: props.names.vitamin(key) })))
/**
 * Benedizioni da prendere nella partita (altari Unown, Snorlax, Dojo): solo i nomi, in ordine di priorità, e quante.
 * Senza il consiglio del piano (build salvate) i nomi vengono dalle benedizioni attese della build.
 */
const blessingKeys = computed(() => {
  if (props.blessings) return props.blessings.order
  const tot: Record<string, number> = {}
  for (const z of props.build.blessings ?? []) for (const [k, v] of Object.entries(z.keys)) tot[k] = (tot[k] ?? 0) + v
  return Object.entries(tot).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k]) => k)
})
const blessingCount = computed(() => props.blessings?.count ?? null)
/** Porygon: «Danno (accetta: Esperienza o Durata)». */
const porygon = computed(() => {
  const p = props.blessings?.porygon
  if (!p) return null
  const losses = p.losses.map(props.names.blessing)
  return `${props.names.blessing(p.gain)}${losses.length ? ` (accetta: ${losses.join(' o ')})` : ''}`
})
const showBlessings = computed(() => !!props.blessings || blessingKeys.value.length > 0)
/**
 * Benedizioni per elemento (altari Unown, Snorlax, Dojo, Dominanti, cometa; Porygon a parte): solo gli elementi da
 * prendere, ognuno con le benedizioni da scegliere in ordine. Senza elementi (piani vecchi) la lista unica.
 */
const elements = computed(() => props.blessings?.elements ?? null)
const blessingByElement = computed(() => (elements.value ?? []).filter(e => e.take && e.source !== 'porygon').map(e => ({
  source: e.source,
  text: `${BLESSING_ELEMENT_NAME[e.source]}: ${e.source === 'dojo' ? 'scegli ' : ''}${e.keys.map(props.names.blessing).join(', ')}`,
})))
/**
 * Cosa prendere in mappa (Ditto, altari, fossile): una riga per elemento, solo nomi. Senza il consiglio del piano
 * (build salvate) solo gli elementi presi dalla build.
 */
const ALL = [1, 1, 1]
const mapLines = computed(() => {
  const a = props.mapAdvice
  const choices = a ? a.choices : mapAdviceOf(props.build.mapPicks ?? [], false, { gengar: ALL, altar: ALL, balls: ALL, fossil: ALL, cage: ALL, rhydon: ALL, challenge: ALL, power: ALL }).choices.filter(c => c.verdict === 'si')
  return choices.map(c => {
    // Ditto senza niente da copiare e nessun fossile: da evitare
    const take = c.verdict === 'si' && !(c.key === 'ditto' && !c.items?.length) && !(c.key === 'fossile' && !c.option)
    const verdict = c.verdict === 'non-valutato' ? 'non-valutato' : take ? 'si' : 'no'
    const full = props.names.mapChoice(c, !!a?.endless)
    // nelle sezioni colorate basta il nome (e dove/quanto): «sì», «no» e «nessun fossile» li dice la sezione
    const text = verdict === 'si' ? full.replace(/: sì(?= |$)/, '') : MAP_ELEMENT_NAME[c.key]
    return { key: c.key, text, verdict }
  })
})
/** Altari Unown, Snorlax, Dojo, Porygon e gli eventi delle benedizioni: da prendere o da evitare. */
const blessingLines = computed(() => (elements.value ?? []).map(e => ({ key: `benedizione-${e.source}`, text: BLESSING_ELEMENT_NAME[e.source], verdict: e.take ? 'si' : 'no' })))
const allMapLines = computed(() => [...mapLines.value, ...blessingLines.value])
const mapTake = computed(() => allMapLines.value.filter(m => m.verdict === 'si'))
const mapSkip = computed(() => allMapLines.value.filter(m => m.verdict === 'no'))
const mapUnknown = computed(() => mapLines.value.filter(m => m.verdict === 'non-valutato'))
</script>

<template>
  <div class="build-cards">
    <section class="build-section">
      <h3 class="build-section__title">Mosse</h3>
      <ul class="card-grid">
        <li v-for="m in moves" :key="m.key" class="info-card">
          <span class="info-card__name">{{ names.move(m.key) }}</span>
          <span v-if="m.def" class="info-card__meta"><TypeChip :type="m.def.type" /> {{ CLASS_LABEL[m.def.cls] ?? '' }}</span>
        </li>
      </ul>
    </section>
    <section v-if="build.unions.length" class="build-section">
      <h3 class="build-section__title">Unioni</h3>
      <ul class="card-grid">
        <li v-for="u in build.unions" :key="u.join('+')" class="info-card">
          <span class="info-card__name">{{ names.union(u.join('+')) }} <span class="info-card__count">★{{ build.fusionStars?.[u.join('+')] ?? 1 }}</span></span>
        </li>
      </ul>
    </section>
    <section v-if="items.length" class="build-section">
      <h3 class="build-section__title">Strumenti</h3>
      <ul class="card-grid">
        <li v-for="i in items" :key="i.key" class="info-card">
          <span class="info-card__name">{{ names.item(i.key) }} <span class="info-card__count">×{{ i.n }}</span></span>
        </li>
      </ul>
    </section>
    <section v-if="relics.length" class="build-section">
      <h3 class="build-section__title">Reliquie</h3>
      <ul class="card-grid">
        <li v-for="r in relics" :key="r.key" class="info-card">
          <span class="info-card__name">{{ names.relic(r.key) }}</span>
        </li>
      </ul>
    </section>
    <section v-if="showBlessings" class="build-section">
      <h3 class="build-section__title">Benedizioni</h3>
      <template v-if="elements">
        <p v-if="!blessingByElement.length && !porygon" class="hint">Nessuna: in questa modalità non valgono il tempo.</p>
        <ul v-else class="card-grid">
          <li v-for="e in blessingByElement" :key="e.source" class="info-card">
            <span class="info-card__name">{{ e.text }}</span>
          </li>
          <li v-if="porygon" class="info-card">
            <span class="info-card__name">Porygon: {{ porygon }}</span>
          </li>
        </ul>
      </template>
      <template v-else>
        <p v-if="blessingCount !== null" class="hint">
          {{ blessingCount > 0 ? `Da prendere nella partita: ${blessingCount} (altari Unown, Snorlax, Dojo).` : 'Nessuna: in questa modalità non valgono il tempo.' }}
        </p>
        <ul v-if="blessingKeys.length || porygon" class="card-grid">
          <li v-for="k in blessingKeys" :key="k" class="info-card">
            <span class="info-card__name">{{ names.blessing(k) }}</span>
          </li>
          <li v-if="porygon" class="info-card">
            <span class="info-card__name">Porygon: {{ porygon }}</span>
          </li>
        </ul>
      </template>
    </section>
    <section v-if="allMapLines.length" class="build-section">
      <h3 class="build-section__title">Cosa prendere in mappa</h3>
      <div class="map-advice">
        <div v-if="mapTake.length" class="map-advice__box map-advice__box--take">
          <h4 class="map-advice__title">Da prendere</h4>
          <ul class="map-advice__list">
            <li v-for="m in mapTake" :key="m.key">{{ m.text }}</li>
          </ul>
        </div>
        <div v-if="mapSkip.length" class="map-advice__box map-advice__box--skip">
          <h4 class="map-advice__title">Da evitare</h4>
          <ul class="map-advice__list">
            <li v-for="m in mapSkip" :key="m.key">{{ m.text }}</li>
          </ul>
        </div>
      </div>
      <p v-if="mapUnknown.length" class="hint">Non valutati: {{ mapUnknown.map(m => m.text).join(', ') }}.</p>
    </section>
    <section v-if="vitamins.length" class="build-section">
      <h3 class="build-section__title">Vitamine</h3>
      <ul class="card-grid">
        <li v-for="v in vitamins" :key="v.key" class="info-card">
          <span class="info-card__name">{{ v.name }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { BlessingAdvice } from '../../engine/blessings'
import { mapAdviceOf } from '../../engine/mapchoices'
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
 * Cosa prendere in mappa (Ditto, altari, fossile): una riga per elemento, solo nomi. Senza il consiglio del piano
 * (build salvate) solo gli elementi presi dalla build.
 */
const ALL = [1, 1, 1]
const mapLines = computed(() => {
  const a = props.mapAdvice
  const choices = a ? a.choices : mapAdviceOf(props.build.mapPicks ?? [], false, { gengar: ALL, altar: ALL, balls: ALL, fossil: ALL, cage: ALL, rhydon: ALL, challenge: ALL, power: ALL }).choices.filter(c => c.verdict === 'si')
  return choices.map(c => ({ key: c.key, text: props.names.mapChoice(c, !!a?.endless), taken: c.verdict === 'si' }))
})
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
    </section>
    <section v-if="mapLines.length" class="build-section">
      <h3 class="build-section__title">Cosa prendere in mappa</h3>
      <ul class="card-grid">
        <li v-for="m in mapLines" :key="m.key" class="info-card">
          <span class="info-card__name">{{ m.text }}</span>
        </li>
      </ul>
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

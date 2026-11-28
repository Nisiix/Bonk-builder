<script setup lang="ts">
import { computed } from 'vue'
import { moveLevelOf } from '../../engine/objectives'
import type { Build, GameData } from '../../engine/types'
import type { Names } from '../names'
import TypeChip from './TypeChip.vue'

const props = defineProps<{ build: Build; data: GameData; names: Names }>()

const CLASS_LABEL = { physical: 'Fisica', special: 'Speciale', status: 'Stato' } as Record<string, string>
const moves = computed(() => props.build.moves.map(k => ({ key: k, def: props.data.moves.find(m => m.key === k), level: moveLevelOf(props.build, k) })))
const items = computed(() => Object.entries(props.build.items).filter(([, n]) => n > 0)
  .map(([k, n]) => ({ key: k, n, desc: props.names.tr(props.data.items.find(i => i.key === k)?.desc ?? '') })))
const relics = computed(() => props.build.relics.map(k => {
  const r = props.data.relics.find(x => x.key === k)
  return { key: k, passive: r?.passiveName ? props.names.tr(r.passiveName) : '' }
}))
/** Vitamine con i livelli presi (nome dalla tabella del gioco). */
const vitamins = computed(() => Object.entries(props.build.vitamins).filter(([, n]) => n > 0)
  .map(([key, n]) => ({ key, name: props.names.vitamin(key), levels: n })))
</script>

<template>
  <div class="build-cards">
    <section class="build-section">
      <h3 class="build-section__title">Mosse</h3>
      <ul class="card-grid">
        <li v-for="m in moves" :key="m.key" class="info-card">
          <span class="info-card__name">{{ names.move(m.key) }} <span class="info-card__count">Nv. {{ m.level }}</span></span>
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
          <span v-if="i.desc" class="info-card__desc">{{ i.desc }}</span>
        </li>
      </ul>
    </section>
    <section v-if="relics.length" class="build-section">
      <h3 class="build-section__title">Reliquie</h3>
      <ul class="card-grid">
        <li v-for="r in relics" :key="r.key" class="info-card">
          <span class="info-card__name">{{ names.relic(r.key) }}</span>
          <span v-if="r.passive" class="info-card__desc">{{ r.passive }}</span>
        </li>
      </ul>
    </section>
    <section v-if="vitamins.length" class="build-section">
      <h3 class="build-section__title">Vitamine</h3>
      <ul class="card-grid">
        <li v-for="v in vitamins" :key="v.key" class="info-card">
          <span class="info-card__name">{{ v.name }} <span class="info-card__count">Nv. {{ v.levels }}</span></span>
        </li>
      </ul>
    </section>
  </div>
</template>

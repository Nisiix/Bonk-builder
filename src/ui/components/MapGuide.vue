<script setup lang="ts">
import { computed } from 'vue'
import { ACTIVITIES, ADVICE, MAP_NOTES, WEATHER } from '../../../data/map-guide'
import type { Verdict } from '../../../data/map-guide'
import type { Build, GameData, Objective, PkType } from '../../engine/types'
import type { Names } from '../names'
import { TYPE_NAMES_IT } from '../typeNames'

const props = defineProps<{ build: Build; data: GameData; objective: Objective; names: Names }>()

const byKey = new Map(ACTIVITIES.map(a => [a.key, a]))
const GROUPS: { verdict: Verdict; title: string }[] = [
  { verdict: 'fai', title: 'Da fare' },
  { verdict: 'valuta', title: 'Dipende' },
  { verdict: 'evita', title: 'Da evitare' },
]

const map = computed(() => props.build.map ?? null)
const notes = computed(() => (map.value ? MAP_NOTES[map.value] ?? null : null))

/** Consigli validi per questa modalità, mappa e build. */
const advice = computed(() => ADVICE[props.objective].flatMap(a => {
  const act = byKey.get(a.activity)
  if (!act) return []
  if (a.needsUnions && !props.build.unions.length) return []
  if (act.only === 'survival' && props.objective !== 'survival') return []
  if (act.only === 'classic' && props.objective === 'survival') return []
  if (act.maps && (!map.value || !act.maps.includes(map.value))) return []
  return [{ ...a, act }]
}))
const groups = computed(() => GROUPS.map(g => ({ ...g, items: advice.value.filter(a => a.verdict === g.verdict) })).filter(g => g.items.length))

/** Tipi delle mosse della build, per dire quale clima della mappa li aiuta o li frena. */
const moveTypes = computed(() => new Set(props.build.moves.map(k => props.data.moves.find(m => m.key === k)?.type).filter((t): t is PkType => !!t)))
const weather = computed(() => {
  const pool = notes.value?.weather ?? []
  const count = new Map<string, number>()
  for (const w of pool) count.set(w, (count.get(w) ?? 0) + 1)
  return [...count].map(([key, n]) => {
    const w = WEATHER[key]
    const boost = (w?.boost ?? []).filter(t => moveTypes.value.has(t as PkType))
    const nerf = (w?.nerf ?? []).filter(t => moveTypes.value.has(t as PkType))
    const typeList = (ts: string[]) => ts.map(t => TYPE_NAMES_IT[t as PkType] ?? t).join(', ')
    const effect = boost.length ? `mosse ${typeList(boost)} ×1,3` : nerf.length ? `mosse ${typeList(nerf)} ×0,75` : 'nessun effetto sulle tue mosse'
    return { key, name: w?.name ?? key, share: Math.round((n / pool.length) * 100), effect, tone: boost.length ? 'pos' : nerf.length ? 'neg' : 'zero' }
  })
})
const mapEvents = computed(() => (notes.value?.events ?? []).map(k => byKey.get(k)).filter(a => !!a))
const zoneList = (zones: string[][]) => zones.map((z, i) => `Zona ${i + 1}: ${z.map(props.names.mon).join(', ')}`)
</script>

<template>
  <div class="map-guide">
    <p class="hint">
      Dai testi e dai valori del gioco. «Dal gioco» è un effetto che il gioco descrive; «Consiglio» è una nostra deduzione.
      <template v-if="objective === 'damage'"> La classifica classica conta i KO, quindi qui «Danno massimo» vuol dire più KO possibili.</template>
    </p>

    <section v-if="notes && objective !== 'survival'" class="build-section">
      <h3 class="build-section__title">{{ names.map(map!) }}</h3>
      <dl class="kv">
        <div class="kv__row"><dt>Santuario</dt><dd>{{ notes.sanctuary }}</dd></div>
        <div class="kv__row"><dt>Leggendario</dt><dd>{{ notes.legendaryHow }}</dd></div>
      </dl>
      <ul class="card-grid guide-weather">
        <li v-for="w in weather" :key="w.key" class="info-card" :class="`info-card--${w.tone}`">
          <span class="info-card__name">{{ w.name }} <span class="info-card__count">{{ w.share }}% delle zone</span></span>
          <span class="info-card__desc">{{ w.effect }}</span>
        </li>
      </ul>
      <details class="more">
        <summary>Boss possibili per zona</summary>
        <p class="guide-zones"><strong>Guardiani</strong><br><span v-for="l in zoneList(notes.guardians)" :key="l">{{ l }}<br></span></p>
        <p class="guide-zones"><strong>Dominanti</strong><br><span v-for="l in zoneList(notes.totems)" :key="l">{{ l }}<br></span></p>
        <p class="guide-zones"><strong>Evocatori</strong><br><span v-for="l in zoneList(notes.summoners)" :key="l">{{ l }}<br></span></p>
      </details>
      <div v-if="mapEvents.length" class="guide-events">
        <h4 class="guide-sub">Eventi di questa mappa</h4>
        <ul class="card-grid">
          <li v-for="e in mapEvents" :key="e.key" class="info-card">
            <span class="info-card__name">{{ e.name }}</span>
            <span class="info-card__desc">{{ e.reward }}<template v-if="e.cost"> · {{ e.cost }}</template></span>
          </li>
        </ul>
      </div>
    </section>

    <section v-for="g in groups" :key="g.verdict" class="build-section">
      <h3 class="build-section__title">{{ g.title }}</h3>
      <ol class="guide-list" :class="`guide-list--${g.verdict}`">
        <li v-for="a in g.items" :key="a.activity" class="guide-item">
          <div class="guide-item__head">
            <span class="info-card__name">{{ a.act.name }}</span>
            <span class="guide-basis" :class="`guide-basis--${a.basis}`">{{ a.basis === 'gioco' ? 'Dal gioco' : 'Consiglio' }}</span>
          </div>
          <span class="guide-item__why">{{ a.why }}</span>
          <details class="guide-item__more">
            <summary>Dettagli</summary>
            <p><strong>Come:</strong> {{ a.act.trigger }}</p>
            <p><strong>Premio:</strong> {{ a.act.reward }}</p>
            <p v-if="a.act.cost"><strong>Costo:</strong> {{ a.act.cost }}</p>
          </details>
        </li>
      </ol>
    </section>
  </div>
</template>

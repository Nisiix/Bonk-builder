<script setup lang="ts">
import { computed, ref } from 'vue'
import { adviseOffer } from '../../engine/advisor'
import type { Offer } from '../../engine/advisor'
import { normalize, searchIndex } from '../../engine/i18n'
import { moveLevelOf } from '../../engine/objectives'
import { MOVE_LEVEL } from '../../engine/stats'
import { OBJECTIVE_LABEL, vitaminChoices } from '../../engine/optimizer'
import type { Store } from '../../store'
import type { Names } from '../names'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'

const props = defineProps<{ store: Store; names: Names }>()

const SLOTS = 3
const LIST_LIMIT = 40
type Kind = Offer['kind']
const KINDS: { key: Kind; label: string }[] = [
  { key: 'move', label: 'Mossa' },
  { key: 'item', label: 'Strumento' },
  { key: 'relic', label: 'Reliquia' },
  { key: 'vitamin', label: 'Vitamina' },
  { key: 'union', label: 'Unione' },
]

const s = props.store.state
const data = props.store.data
const build = computed(() => s.currentBuild)

const offers = ref<(Offer | null)[]>(Array.from({ length: SLOTS }, () => null))
const pickerSlot = ref<number | null>(null)
const pickerKind = ref<Kind>('item')
const pickerQuery = ref('')

const offerName = (o: Offer): string => {
  switch (o.kind) {
    case 'move': return props.names.move(o.key)
    case 'item': return props.names.item(o.key)
    case 'relic': return props.names.relic(o.key)
    case 'vitamin': return props.names.vitamin(o.key)
    case 'union': return props.names.union(o.key)
  }
}

const search = computed(() => searchIndex(data))
/** Mosse apprendibili dal Pokémon della build attuale (solo quelle note nei dati). */
const learnableMoves = computed(() => {
  const mon = data.mons.find(m => m.key === build.value?.monKey)
  const known = new Set(data.moves.map(m => m.key))
  return [...new Set(mon?.learnable ?? [])].filter(k => known.has(k))
})
const matches = (label: string, q: string) => !q || normalize(label).includes(q)

const pickerResults = computed<{ key: string; label: string }[]>(() => {
  const kind = pickerKind.value
  const q = normalize(pickerQuery.value)
  if (kind === 'move') {
    const allowed = new Set(learnableMoves.value)
    if (q) return search.value(pickerQuery.value).filter(r => r.kind === 'move' && allowed.has(r.key))
    return learnableMoves.value.map(key => ({ key, label: offerName({ kind, key }) }))
  }
  if (kind === 'item' || kind === 'relic') {
    if (q) return search.value(pickerQuery.value).filter(r => r.kind === kind).slice(0, LIST_LIMIT)
    const list = kind === 'item' ? data.items : data.relics
    return list.slice(0, LIST_LIMIT).map(x => ({ key: x.key, label: offerName({ kind, key: x.key }) }))
  }
  if (kind === 'vitamin') return vitaminChoices(data).map(v => ({ key: v.key, label: props.names.vitamin(v.key) })).filter(v => matches(v.label, q))
  const moves = build.value?.moves ?? []
  const pairs: { key: string; label: string }[] = []
  for (let i = 0; i < moves.length; i++) for (let j = i + 1; j < moves.length; j++) {
    const key = `${moves[i]}+${moves[j]}`
    pairs.push({ key, label: props.names.union(key) })
  }
  return pairs.filter(p => matches(p.label, q))
})

const openPicker = (slot: number) => {
  pickerSlot.value = slot
  pickerQuery.value = ''
}
const choose = (key: string) => {
  if (pickerSlot.value === null) return
  offers.value[pickerSlot.value] = { kind: pickerKind.value, key }
  pickerSlot.value = null
  pickerQuery.value = ''
}
const clearSlot = (i: number) => { offers.value[i] = null }

/** Sotto questa soglia il guadagno è nullo (stessa soglia dei "non valutato" del motore). */
const GAIN_EPS = 1e-9

const filled = computed(() => offers.value.filter((o): o is Offer => o !== null))
const ranked = computed(() => {
  const b = build.value
  if (!b || filled.value.length === 0) return []
  return adviseOffer(data, JSON.parse(JSON.stringify(b)), filled.value, s.objective, true)
})
/** ★ solo se la prima carta disponibile migliora davvero la build (guadagno > 0, non "non valutato"). */
const hasBest = computed(() => {
  const r = ranked.value[0]
  return !!r && r.available && r.gain > GAIN_EPS
})
/** Senza una carta migliore l'elenco non è una classifica: ordine delle offerte, disponibili prima. */
const advice = computed(() => {
  if (hasBest.value) return ranked.value
  const index = (o: Offer) => filled.value.indexOf(o)
  return [...ranked.value].sort((x, y) => Number(y.available) - Number(x.available) || index(x.offer) - index(y.offer))
})

const take = (o: Offer) => {
  if (props.store.takeOffer(o)) offers.value = Array.from({ length: SLOTS }, () => null)
}

const items = computed(() => Object.entries(build.value?.items ?? {}).filter(([, n]) => n > 0))
const vitamins = computed(() => Object.entries(build.value?.vitamins ?? {}).filter(([, n]) => n > 0)
  .map(([key, n]) => ({ key, name: props.names.vitamin(key), levels: n })))
</script>

<template>
  <div class="screen-stack advisor">
    <Panel v-if="!build" title="Nessuna build attuale">
      <p>Calcola un piano e premi «Usa nel Consigliere», oppure parti da una build vuota.</p>
      <div class="actions">
        <PillButton v-if="s.monKey" color="primary" @click="store.startEmptyBuild()">
          Build vuota con {{ names.mon(s.monKey) }}
        </PillButton>
        <PillButton color="quiet" @click="store.go('pickMon')">Scegli il Pokémon</PillButton>
      </div>
    </Panel>
    <template v-else>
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

      <Panel title="Carte offerte">
        <p class="hint">Inserisci le carte che il gioco ti propone per sapere quale prendere.</p>
        <div class="offer-slots">
          <div v-for="(o, i) in offers" :key="i" class="offer-slot" :class="{ 'offer-slot--filled': o }">
            <template v-if="o">
              <span class="offer-slot__name">{{ offerName(o) }}</span>
              <button type="button" class="offer-slot__clear" :aria-label="`Togli ${offerName(o)}`" @click="clearSlot(i)">✕</button>
            </template>
            <button
              v-else type="button" class="offer-slot__add" :aria-label="`Aggiungi la carta ${i + 1}`"
              :aria-expanded="pickerSlot === i" @click="openPicker(i)"
            >+</button>
          </div>
        </div>

        <div v-if="pickerSlot !== null" class="offer-picker">
          <div class="offer-picker__kinds" role="group" aria-label="Tipo di carta">
            <button
              v-for="k in KINDS" :key="k.key" type="button" class="offer-picker__kind"
              :class="{ 'offer-picker__kind--on': pickerKind === k.key }" :aria-pressed="pickerKind === k.key"
              @click="pickerKind = k.key"
            >{{ k.label }}</button>
          </div>
          <label class="field">
            <span class="field__label">Cerca</span>
            <input v-model="pickerQuery" type="search" class="field__input" autocomplete="off" />
          </label>
          <ul class="offer-picker__list">
            <li v-for="r in pickerResults" :key="r.key">
              <button type="button" class="offer-picker__result" @click="choose(r.key)">{{ r.label }}</button>
            </li>
          </ul>
          <p v-if="!pickerResults.length" class="empty">
            {{ pickerKind === 'union' ? 'Servono almeno due mosse nella build.' : 'Nessun risultato.' }}
          </p>
          <button type="button" class="link-btn" @click="pickerSlot = null">Chiudi</button>
        </div>

        <p v-if="advice.length && !hasBest" class="advice-none">Nessuna carta migliora la build</p>
        <ol v-if="advice.length" class="advice-list">
          <li
            v-for="(r, i) in advice" :key="`${r.offer.kind}:${r.offer.key}:${i}`" class="advice"
            :class="{ 'advice--best': hasBest && i === 0, 'advice--off': !r.available }"
          >
            <template v-if="r.available">
              <span class="advice__text">{{ hasBest && i === 0 ? '★ Prendi: ' : '' }}{{ offerName(r.offer) }} ({{ r.why }})</span>
              <PillButton :color="hasBest && i === 0 ? 'primary' : 'quiet'" class="advice__take" @click="take(r.offer)">Prendi</PillButton>
            </template>
            <template v-else>
              <span class="advice__text">{{ offerName(r.offer) }}</span>
              <span class="advice__reason">Non disponibile: {{ r.reason }}</span>
            </template>
          </li>
        </ol>
      </Panel>
    </template>
  </div>
</template>

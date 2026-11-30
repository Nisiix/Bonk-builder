<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { KIND_ORDER, KIND_TITLE, OPACITY_MIN, UNION_MOVE_LEVEL, progressText, remaining, unionReadiness } from '../overlay'
import type { OverlayEntry, OverlayPhase } from '../overlay'

/**
 * Contenuto dell'overlay: fasi in alto, voci da ottenere della fase scelta con il livello, le ★ o le copie
 * consigliate. Un tocco segna un livello, una ★ o una copia; «−» ne toglie uno. La voce lampeggia in verde e,
 * quando arriva al consigliato, sparisce. Le Unioni dicono se le due mosse bastano per la Macchina di Bill.
 * Lo stato vive nel genitore (`got`, `phase`).
 */
const props = withDefaults(defineProps<{
  title: string; phases: OverlayPhase[]; got: Record<string, number>; phase: number; note?: string
  /** Avviso breve, per esempio la fase cambiata da sola. */
  notice?: string
  /** Dove sta l'overlay: nella pagina (trasparente, «Fuori dalla pagina») o in una finestra a parte («Nella pagina»). */
  where?: 'page' | 'window'
  /** Opacità nella pagina, da OPACITY_MIN a 1. */
  opacity?: number
}>(), { where: 'page', opacity: 1 })
const emit = defineEmits<{
  mark: [id: string]; unmark: [id: string]; undo: []; reset: []; phase: [i: number]; close: []
  detach: []; attach: []; opacity: [v: number]
}>()
const onAlpha = (ev: Event) => emit('opacity', Number((ev.target as HTMLInputElement).value) / 100)

const FADE_MS = 700
const current = computed(() => props.phases[Math.min(props.phase, props.phases.length - 1)])
/** Voci appena completate: restano un attimo in verde prima di sparire. */
const fading = ref(new Set<string>())
/** Voci toccate da poco (anche strumenti con altre copie da prendere): lampeggiano in verde. */
const flash = ref(new Set<string>())
const timers: number[] = []
onBeforeUnmount(() => timers.forEach(t => clearTimeout(t)))

const later = (fn: () => void) => { timers.push(window.setTimeout(fn, FADE_MS)) }
const without = (s: Set<string>, id: string) => { const n = new Set(s); n.delete(id); return n }

const groups = computed(() => {
  const list = current.value?.entries ?? []
  const visible = list.filter(e => remaining(e, props.got) > 0 || fading.value.has(e.id))
  return KIND_ORDER.map(kind => ({ kind, title: KIND_TITLE[kind], entries: visible.filter(e => e.kind === kind) }))
    .filter(g => g.entries.length)
})
const left = computed(() => (current.value?.entries ?? []).filter(e => remaining(e, props.got) > 0).length)

function tap(e: OverlayEntry) {
  if (remaining(e, props.got) <= 0) return
  const last = remaining(e, props.got) === 1
  emit('mark', e.id)
  flash.value = new Set(flash.value).add(e.id)
  later(() => { flash.value = without(flash.value, e.id) })
  if (last) {
    fading.value = new Set(fading.value).add(e.id)
    later(() => { fading.value = without(fading.value, e.id) })
  }
}

const nameOf = (id: string) => current.value?.entries.find(x => x.id === id)?.label ?? ''
/** Riga sotto la voce: a cosa serve il livello, o se l'Unione si può fare. */
function hint(e: OverlayEntry): string {
  if (e.kind === 'move' && e.forUnion) return `Per l'Unione: Liv. ${UNION_MOVE_LEVEL}`
  if (e.kind === 'move' && e.unionLater) return `Unione in una fase dopo: servirà Liv. ${UNION_MOVE_LEVEL}`
  if (e.kind === 'union' && (props.got[e.id] ?? 0) === 0) {
    const r = unionReadiness(e, props.got)
    if (r.ready) return 'Mosse pronte: fai l\'Unione alla Macchina di Bill'
    return `Mosse a Liv. ${UNION_MOVE_LEVEL}: ` + (e.parts ?? []).map((id, i) => `${nameOf(id) || id.slice(5)} ${r.levels[i]}/${UNION_MOVE_LEVEL}`).join(' · ')
  }
  return ''
}
const ready = (e: OverlayEntry) => e.kind === 'union' && unionReadiness(e, props.got).ready
const pressLabel = (e: OverlayEntry) => {
  const r = remaining(e, props.got)
  if (r <= 0) return `${e.label}: ottenuto`
  if (e.kind === 'move' || e.kind === 'vitamin') return `${e.label}: ${progressText(e, props.got)}, segna un livello`
  if (e.kind === 'item') return `${e.label}: ${progressText(e, props.got)}, segna una copia`
  if (e.kind === 'union' && e.need > 1) return `${e.label}: ${progressText(e, props.got)}, segna una stella`
  return `${e.label}: segna come ottenuto`
}
</script>

<template>
  <div class="bo">
    <header class="bo__head">
      <b class="bo__title">{{ title }}</b>
      <button v-if="where === 'page'" type="button" class="bo__where" title="Apri in una finestra a parte, da spostare fuori dalla pagina" @click="emit('detach')">Fuori dalla pagina</button>
      <button v-else type="button" class="bo__where" title="Riporta l'overlay dentro la pagina, trasparente" @click="emit('attach')">Nella pagina</button>
      <button type="button" class="bo__x" aria-label="Chiudi l'overlay" title="Chiudi" @click="emit('close')">×</button>
    </header>
    <div v-if="phases.length > 1" class="segmented bo__phases" role="tablist" aria-label="Fase della partita">
      <button
        v-for="(p, i) in phases" :key="p.key" type="button" role="tab" class="segmented__btn"
        :aria-selected="i === phase" :class="{ 'segmented__btn--on': i === phase }" @click="emit('phase', i)"
      >{{ p.label }}</button>
    </div>
    <button
      v-if="phase < phases.length - 1" type="button" class="bo__next"
      title="Nel gioco hai battuto il guardiano e sei nella zona dopo, anche senza avere tutto" @click="emit('phase', phase + 1)"
    >Zona finita: passa a {{ phases[phase + 1]?.label }}</button>
    <label v-if="where === 'page'" class="bo__alpha">
      <span>Trasparenza</span>
      <input
        type="range" :min="Math.round(OPACITY_MIN * 100)" max="100" step="5" :value="Math.round(opacity * 100)"
        aria-label="Opacità dell'overlay" @input="onAlpha"
      >
    </label>
    <p v-if="notice" class="bo__notice" role="status">{{ notice }}</p>
    <p v-if="note" class="bo__note">{{ note }}</p>
    <p class="bo__left">{{ left ? `Da ottenere: ${left}` : 'Hai tutto per questa fase.' }}</p>
    <section v-for="g in groups" :key="g.kind" class="bo__group">
      <h3 class="bo__kind">{{ g.title }}</h3>
      <ul class="bo__list">
        <li v-for="e in g.entries" :key="e.id" class="bo__row">
          <button
            type="button" class="bo__entry"
            :class="{ 'is-done': remaining(e, got) === 0, 'is-flash': flash.has(e.id), 'is-ready': ready(e) }"
            :aria-label="pressLabel(e)" @click="tap(e)"
          >
            <span class="bo__name">{{ e.label }}</span>
            <span v-if="progressText(e, got) && remaining(e, got) > 0" class="bo__count">{{ progressText(e, got) }}</span>
            <span v-if="remaining(e, got) === 0" class="bo__check" aria-hidden="true">✓</span>
            <small v-if="hint(e)" class="bo__hint">{{ hint(e) }}</small>
          </button>
          <button
            v-if="(got[e.id] ?? 0) > 0 && remaining(e, got) > 0" type="button" class="bo__minus"
            :aria-label="`${e.label}: togli uno`" title="Togli uno" @click="emit('unmark', e.id)"
          >−</button>
        </li>
      </ul>
    </section>
    <footer class="bo__foot">
      <button type="button" class="link-btn" @click="emit('undo')">Annulla l'ultimo</button>
      <button type="button" class="link-btn" @click="emit('reset')">Ricomincia</button>
    </footer>
  </div>
</template>

<style scoped>
.bo {
  display: grid; gap: 8px; padding: 10px 12px 12px; color: var(--ink); font-family: var(--font-body);
  /* --bo-alpha arriva dal contenitore nella pagina: lo sfondo si fa trasparente, il testo resta pieno */
  background: color-mix(in srgb, var(--surface) calc(var(--bo-alpha, 1) * 100%), transparent);
}
.bo__where { min-height: 36px; padding: 4px 10px; border: 2px solid var(--line); border-radius: var(--r-sm); background: var(--surface); color: var(--ink); font: inherit; font-size: var(--fs-xs); font-weight: 700; cursor: pointer; }
.bo__next { min-height: 36px; padding: 4px 10px; border: 2px dashed var(--line); border-radius: var(--r-sm); background: transparent; color: var(--ink); font: inherit; font-size: var(--fs-xs); font-weight: 700; cursor: pointer; }
.bo__next:hover { border-style: solid; }
.bo__alpha { display: flex; align-items: center; gap: 8px; font-size: var(--fs-xs); color: var(--ink-soft); font-weight: 700; }
.bo__alpha input { flex: 1; accent-color: var(--cobalt); }
.bo__notice { margin: 0; padding: 6px 8px; border-radius: var(--r-sm); background: var(--good); color: #fff; font-size: var(--fs-xs); font-weight: 700; }
.bo__head { display: flex; align-items: center; gap: 8px; }
.bo__title { font-family: var(--font-display); font-size: var(--fs-sm); flex: 1; }
.bo__x { width: 36px; height: 36px; border: 2px solid var(--line); border-radius: var(--r-sm); background: var(--surface); color: var(--ink); font-size: 20px; line-height: 1; cursor: pointer; }
.bo__phases { margin: 0; background: color-mix(in srgb, var(--surface-2) calc(var(--bo-alpha, 1) * 100%), transparent); }
.bo__phases .segmented__btn { min-height: 36px; font-size: var(--fs-xs); }
.bo__note { margin: 0; font-size: var(--fs-xs); color: var(--ink-soft); }
.bo__left { margin: 0; font-size: var(--fs-xs); color: var(--ink-soft); font-weight: 700; }
.bo__group { display: grid; gap: 4px; }
.bo__kind { margin: 4px 0 0; font-size: var(--fs-xs); color: var(--ink-soft); }
.bo__list { margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; }
.bo__row { display: flex; gap: 4px; }
.bo__entry {
  flex: 1; min-width: 0; min-height: 40px; display: flex; flex-wrap: wrap; align-items: center; column-gap: 8px; row-gap: 2px; padding: 6px 10px;
  border: 1px solid var(--line-soft); border-radius: var(--r-sm); color: var(--ink);
  background: color-mix(in srgb, var(--surface-2) calc(var(--bo-alpha, 1) * 100%), transparent);
  font: inherit; font-size: var(--fs-sm); font-weight: 700; text-align: left; cursor: pointer;
  transition: background-color .2s, color .2s, opacity .5s;
}
.bo__entry:hover { border-color: var(--line); }
.bo__entry.is-flash, .bo__entry.is-done { background: var(--good); border-color: var(--good); color: #fff; }
.bo__entry.is-done { opacity: .85; }
.bo__name { flex: 1; min-width: 0; }
.bo__hint { flex-basis: 100%; font-size: var(--fs-xs); font-weight: 400; color: var(--ink-soft); }
.bo__entry.is-flash .bo__hint, .bo__entry.is-done .bo__hint { color: inherit; }
.bo__entry.is-ready:not(.is-flash) { border-color: var(--good); box-shadow: inset 4px 0 0 var(--good); }
.bo__minus { width: 40px; flex: none; border: 1px solid var(--line-soft); border-radius: var(--r-sm); background: var(--surface); color: var(--ink); font-size: 18px; font-weight: 700; cursor: pointer; }
.bo__minus:hover { border-color: var(--line); }
.bo__count { margin-left: auto; white-space: nowrap; padding: 1px 6px; border-radius: var(--r-xs); background: var(--ink); color: var(--on-strong); font-size: var(--fs-xs); }
.bo__check { margin-left: auto; }
.bo__foot { display: flex; justify-content: space-between; gap: 8px; }
.bo__foot .link-btn { min-height: 36px; padding: 4px 0; font-size: var(--fs-xs); }
</style>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { KIND_ORDER, KIND_TITLE, remaining } from '../overlay'
import type { OverlayEntry, OverlayPhase } from '../overlay'

/**
 * Contenuto dell'overlay: fasi in alto, voci da ottenere della fase scelta. Un tocco segna una voce (o una copia
 * di uno strumento): diventa verde e, quando è completa, sparisce. Lo stato vive nel genitore (`got`, `phase`).
 */
const props = defineProps<{ title: string; phases: OverlayPhase[]; got: Record<string, number>; phase: number; note?: string }>()
const emit = defineEmits<{ mark: [id: string]; undo: []; reset: []; phase: [i: number]; close: [] }>()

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
</script>

<template>
  <div class="bo">
    <header class="bo__head">
      <b class="bo__title">{{ title }}</b>
      <button type="button" class="bo__x" aria-label="Chiudi l'overlay" title="Chiudi" @click="emit('close')">×</button>
    </header>
    <div v-if="phases.length > 1" class="segmented bo__phases" role="tablist" aria-label="Fase della partita">
      <button
        v-for="(p, i) in phases" :key="p.key" type="button" role="tab" class="segmented__btn"
        :aria-selected="i === phase" :class="{ 'segmented__btn--on': i === phase }" @click="emit('phase', i)"
      >{{ p.label }}</button>
    </div>
    <p v-if="note" class="bo__note">{{ note }}</p>
    <p class="bo__left">{{ left ? `Da ottenere: ${left}` : 'Hai tutto per questa fase.' }}</p>
    <section v-for="g in groups" :key="g.kind" class="bo__group">
      <h3 class="bo__kind">{{ g.title }}</h3>
      <ul class="bo__list">
        <li v-for="e in g.entries" :key="e.id">
          <button
            type="button" class="bo__entry"
            :class="{ 'is-done': remaining(e, got) === 0, 'is-flash': flash.has(e.id) }"
            :aria-label="remaining(e, got) > 1 ? `${e.label}: preso uno, ne restano ${remaining(e, got) - 1}` : `${e.label}: ottenuto`"
            @click="tap(e)"
          >
            <span>{{ e.label }}</span>
            <span v-if="e.need > 1 && remaining(e, got) > 0" class="bo__count">×{{ remaining(e, got) }}</span>
            <span v-if="remaining(e, got) === 0" class="bo__check" aria-hidden="true">✓</span>
          </button>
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
.bo { display: grid; gap: 8px; padding: 10px 12px 12px; background: var(--surface); color: var(--ink); font-family: var(--font-body); }
.bo__head { display: flex; align-items: center; gap: 8px; }
.bo__title { font-family: var(--font-display); font-size: var(--fs-sm); flex: 1; }
.bo__x { width: 36px; height: 36px; border: 2px solid var(--line); border-radius: var(--r-sm); background: var(--surface); color: var(--ink); font-size: 20px; line-height: 1; cursor: pointer; }
.bo__phases { margin: 0; }
.bo__phases .segmented__btn { min-height: 36px; font-size: var(--fs-xs); }
.bo__note { margin: 0; font-size: var(--fs-xs); color: var(--ink-soft); }
.bo__left { margin: 0; font-size: var(--fs-xs); color: var(--ink-soft); font-weight: 700; }
.bo__group { display: grid; gap: 4px; }
.bo__kind { margin: 4px 0 0; font-size: var(--fs-xs); color: var(--ink-soft); }
.bo__list { margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; }
.bo__entry {
  width: 100%; min-height: 40px; display: flex; align-items: center; gap: 8px; padding: 6px 10px;
  border: 1px solid var(--line-soft); border-radius: var(--r-sm); background: var(--surface-2); color: var(--ink);
  font: inherit; font-size: var(--fs-sm); font-weight: 700; text-align: left; cursor: pointer;
  transition: background-color .2s, color .2s, opacity .5s;
}
.bo__entry:hover { border-color: var(--line); }
.bo__entry.is-flash, .bo__entry.is-done { background: var(--good); border-color: var(--good); color: #fff; }
.bo__entry.is-done { opacity: .85; }
.bo__count { margin-left: auto; padding: 1px 6px; border-radius: var(--r-xs); background: var(--ink); color: var(--on-strong); font-size: var(--fs-xs); }
.bo__check { margin-left: auto; }
.bo__foot { display: flex; justify-content: space-between; gap: 8px; }
.bo__foot .link-btn { min-height: 36px; padding: 4px 0; font-size: var(--fs-xs); }
</style>

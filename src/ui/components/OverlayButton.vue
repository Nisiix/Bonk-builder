<script setup lang="ts">
import { computed, createApp, h, onBeforeUnmount, reactive, ref, watch } from 'vue'
import type { App } from 'vue'
import { loadOverlayState, overlayPhases, overlayStorageKey, saveOverlayState } from '../overlay'
import type { OverlayPhase } from '../overlay'
import type { BuildPhase } from '../../engine/phases'
import type { Build } from '../../engine/types'
import type { Names } from '../names'
import BuildOverlay from './BuildOverlay.vue'
import PillButton from './PillButton.vue'

/**
 * Pulsante «Overlay della build». Dove il browser lo permette (Chrome ed Edge sul computer, pagina aperta da sola)
 * apre una piccola finestra sempre in primo piano (Document Picture-in-Picture) da trascinare sopra al gioco;
 * altrimenti l'overlay galleggia dentro questa pagina e si sposta trascinandone il bordo in alto.
 */
const props = defineProps<{ build: Build; phases: (BuildPhase & { label: string })[]; names: Names; mode: string }>()

const PIP_SIZE = { width: 340, height: 560 }
const FLOAT_NOTE = 'Questa finestra resta dentro la pagina. Per tenerla sopra al gioco apri il Bonk builder da solo in Chrome o Edge sul computer.'

const title = computed(() => `${props.names.mon(props.build.monKey)} · ${props.mode}`)
const list = computed<OverlayPhase[]>(() => overlayPhases(props.phases, props.build, props.names))
const key = computed(() => overlayStorageKey(props.build, props.mode))

const state = reactive(loadOverlayState(key.value))
/** Tocchi in ordine, per «Annulla l'ultimo». */
const history: string[] = []
watch(key, k => { Object.assign(state, loadOverlayState(k)); history.length = 0 })
watch(state, s => saveOverlayState(key.value, s), { deep: true })

const mark = (id: string) => { state.got[id] = (state.got[id] ?? 0) + 1; history.push(id) }
const undo = () => {
  const id = history.pop()
  if (!id) return
  const n = (state.got[id] ?? 0) - 1
  if (n > 0) state.got[id] = n
  else delete state.got[id]
}
const unmark = (id: string) => {
  const n = (state.got[id] ?? 0) - 1
  if (n > 0) state.got[id] = n
  else delete state.got[id]
  const i = history.lastIndexOf(id)
  if (i >= 0) history.splice(i, 1)
}
const reset = () => { state.got = {}; history.length = 0 }
const setPhase = (i: number) => { state.phase = i }

const overlayProps = (note?: string) => ({
  title: title.value, phases: list.value, got: state.got, phase: Math.min(state.phase, list.value.length - 1), note,
  onMark: mark, onUnmark: unmark, onUndo: undo, onReset: reset, onPhase: setPhase, onClose: close,
})

// —— finestra sempre in primo piano (Document Picture-in-Picture)
interface PipApi { requestWindow(o: { width: number; height: number }): Promise<Window>; window: Window | null }
let pipWin: Window | null = null
let pipApp: App | null = null

async function openPip(): Promise<boolean> {
  const api = (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture
  if (!api) return false
  try {
    const w = await api.requestWindow(PIP_SIZE)
    // gli stili della pagina (inline nel file unico) servono anche nella finestra
    for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) w.document.head.append(node.cloneNode(true))
    w.document.title = `Overlay · ${title.value}`
    w.document.body.style.margin = '0'
    w.document.body.style.background = 'var(--surface)'
    const root = w.document.createElement('div')
    w.document.body.append(root)
    pipApp = createApp({ render: () => h(BuildOverlay, overlayProps()) })
    pipApp.mount(root)
    pipWin = w
    w.addEventListener('pagehide', () => { pipApp?.unmount(); pipApp = null; pipWin = null })
    return true
  } catch {
    return false
  }
}

// —— overlay galleggiante nella pagina (ripiego)
const floating = ref(false)
const pos = reactive({ x: 16, y: 80 })
let drag: { dx: number; dy: number } | null = null
const onDown = (e: PointerEvent) => {
  if ((e.target as HTMLElement).closest('button')) return
  drag = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
const onMove = (e: PointerEvent) => {
  if (!drag) return
  pos.x = Math.max(0, Math.min(window.innerWidth - 120, e.clientX - drag.dx))
  pos.y = Math.max(0, Math.min(window.innerHeight - 60, e.clientY - drag.dy))
}
const onUp = () => { drag = null }

async function open() {
  if (pipWin) { pipWin.focus(); return }
  if (await openPip()) return
  pos.x = Math.max(8, window.innerWidth - PIP_SIZE.width - 16)
  pos.y = 80
  floating.value = true
}
function close() {
  if (pipWin) pipWin.close()
  floating.value = false
}
onBeforeUnmount(() => { pipWin?.close() })
</script>

<template>
  <PillButton color="secondary" @click="open">Overlay della build</PillButton>
  <Teleport to="body">
    <div
      v-if="floating" class="overlay-float" role="dialog" aria-label="Overlay della build"
      :style="{ left: `${pos.x}px`, top: `${pos.y}px` }"
      @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp"
    >
      <BuildOverlay v-bind="overlayProps(FLOAT_NOTE)" />
    </div>
  </Teleport>
</template>

<style scoped>
.overlay-float {
  position: fixed; z-index: 50; width: min(340px, calc(100vw - 16px)); max-height: calc(100dvh - 96px); overflow: auto;
  border: 2px solid var(--line); border-radius: var(--r-panel); box-shadow: var(--shadow-lift); background: var(--surface);
  cursor: grab; touch-action: none;
}
.overlay-float:active { cursor: grabbing; }
</style>

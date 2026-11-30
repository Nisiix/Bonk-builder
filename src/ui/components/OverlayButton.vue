<script setup lang="ts">
import { computed, createApp, h, onBeforeUnmount, reactive, ref, watch } from 'vue'
import type { App } from 'vue'
import { loadOpacity, loadOverlayState, nextOpenPhase, overlayPhases, overlayStorageKey, phaseLeft, saveOpacity, saveOverlayState } from '../overlay'
import type { OverlayPhase } from '../overlay'
import type { BuildPhase } from '../../engine/phases'
import type { Build } from '../../engine/types'
import type { Names } from '../names'
import BuildOverlay from './BuildOverlay.vue'
import PillButton from './PillButton.vue'

/**
 * Pulsante «Overlay della build». Dove il browser lo permette (Chrome ed Edge sul computer, pagina aperta da sola)
 * apre una finestra a parte sempre in primo piano (Document Picture-in-Picture) da trascinare sopra al gioco;
 * altrimenti l'overlay galleggia, trasparente, dentro questa pagina e «Fuori dalla pagina» lo apre in una finestra
 * a parte (popup) da spostare dove si vuole. La fase segue la partita: quando tutto quello della fase è segnato,
 * passa da sola alla fase dopo.
 */
const props = defineProps<{ build: Build; phases: (BuildPhase & { label: string })[]; names: Names; mode: string }>()

const WIN_SIZE = { width: 340, height: 560 }
const ADVANCE_MS = 900
const NOTICE_MS = 4000
const FLOAT_NOTE = 'Si sposta trascinandola dall\'alto. «Fuori dalla pagina» la apre in una finestra a parte; resta sopra al gioco solo in Chrome o Edge sul computer, con il Bonk builder aperto da solo.'
const PIP_NOTE = 'Finestra sempre in primo piano: trascinala sopra al gioco. Fuori dalla pagina non può essere trasparente: «Nella pagina» la riporta qui, trasparente.'
const POPUP_NOTE = 'Finestra a parte: spostala dove vuoi. Non resta sopra alle altre finestre e non può essere trasparente: «Nella pagina» la riporta qui.'

const title = computed(() => `${props.names.mon(props.build.monKey)} · ${props.mode}`)
const list = computed<OverlayPhase[]>(() => overlayPhases(props.phases, props.build, props.names))
const key = computed(() => overlayStorageKey(props.build, props.mode))

const state = reactive(loadOverlayState(key.value))
/** Tocchi in ordine, per «Annulla l'ultimo». */
const history: string[] = []
watch(key, k => { Object.assign(state, loadOverlayState(k)); history.length = 0 })
watch(state, s => saveOverlayState(key.value, s), { deep: true })

const opacity = ref(loadOpacity())
watch(opacity, saveOpacity)

/** Avviso breve quando la fase cambia da sola. */
const notice = ref('')
const timers: number[] = []
const later = (ms: number, fn: () => void) => { timers.push(window.setTimeout(fn, ms)) }
const say = (text: string) => { notice.value = text; later(NOTICE_MS, () => { if (notice.value === text) notice.value = '' }) }

const current = () => Math.min(state.phase, list.value.length - 1)
/** Se il tocco ha completato la fase mostrata, dopo il lampo verde passa alla prima fase con qualcosa da prendere. */
function follow() {
  const cur = current()
  if (cur >= list.value.length - 1 || phaseLeft(list.value[cur], state.got) > 0) return
  later(ADVANCE_MS, () => {
    if (current() !== cur || phaseLeft(list.value[cur], state.got) > 0) return
    const next = nextOpenPhase(list.value, state.got, cur + 1)
    state.phase = next
    say(`${list.value[cur]!.label}: tutto preso. Ora ${list.value[next]!.label}.`)
  })
}

const mark = (id: string) => { state.got[id] = (state.got[id] ?? 0) + 1; history.push(id); follow() }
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
const reset = () => { state.got = {}; state.phase = 0; history.length = 0 }
const setPhase = (i: number) => { state.phase = i }

type Where = 'page' | 'pip' | 'popup'
const overlayProps = (where: Where) => ({
  title: title.value, phases: list.value, got: state.got, phase: current(), notice: notice.value,
  note: where === 'page' ? FLOAT_NOTE : where === 'pip' ? PIP_NOTE : POPUP_NOTE,
  where: (where === 'page' ? 'page' : 'window') as 'page' | 'window', opacity: opacity.value,
  onMark: mark, onUnmark: unmark, onUndo: undo, onReset: reset, onPhase: setPhase, onClose: close,
  onDetach: detach, onAttach: attach, onOpacity: (v: number) => { opacity.value = v },
})

// —— finestra a parte: sempre in primo piano (Document Picture-in-Picture) o popup
interface PipApi { requestWindow(o: { width: number; height: number }): Promise<Window>; window: Window | null }
let extWin: Window | null = null
let extApp: App | null = null
let extPoll = 0

function teardown() {
  extApp?.unmount(); extApp = null; extWin = null
  window.clearInterval(extPoll)
}

/** Monta l'overlay nella finestra `w` (stessa origine), con gli stili della pagina. */
function mountInto(w: Window, where: Where) {
  const d = w.document
  d.head.replaceChildren()
  d.body.replaceChildren()
  const meta = d.createElement('meta'); meta.setAttribute('charset', 'utf-8'); d.head.append(meta)
  // gli stili della pagina (inline nel file unico) servono anche nella finestra
  for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) d.head.append(node.cloneNode(true))
  for (const a of ['data-theme', 'lang']) { const v = document.documentElement.getAttribute(a); if (v) d.documentElement.setAttribute(a, v) }
  d.title = `Overlay · ${title.value}`
  d.body.style.margin = '0'
  d.body.style.background = 'var(--surface)'
  const root = d.createElement('div')
  d.body.append(root)
  extApp = createApp({ render: () => h(BuildOverlay, overlayProps(where)) })
  extApp.mount(root)
  extWin = w
  w.addEventListener('pagehide', () => { if (extWin === w) teardown() })
  // un popup chiuso dall'utente non sempre avvisa: si controlla ogni tanto
  extPoll = window.setInterval(() => { if (w.closed && extWin === w) teardown() }, 1000)
}

async function openPip(): Promise<boolean> {
  const api = (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture
  if (!api) return false
  try {
    mountInto(await api.requestWindow(WIN_SIZE), 'pip')
    return true
  } catch {
    return false
  }
}

function openPopup(): boolean {
  let w: Window | null = null
  try {
    w = window.open('', 'bonk-builder-overlay', `popup=yes,width=${WIN_SIZE.width},height=${WIN_SIZE.height}`)
    if (!w) return false
    mountInto(w, 'popup')
    return true
  } catch {
    // finestra non raggiungibile da qui (pagina chiusa in una cornice): si resta nella pagina
    try { w?.close() } catch { /* già chiusa */ }
    teardown()
    return false
  }
}

// —— overlay galleggiante nella pagina
const floating = ref(false)
const pos = reactive({ x: 16, y: 80 })
let drag: { dx: number; dy: number } | null = null
const onDown = (e: PointerEvent) => {
  if ((e.target as HTMLElement).closest('button, input, label')) return
  drag = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
const onMove = (e: PointerEvent) => {
  if (!drag) return
  pos.x = Math.max(0, Math.min(window.innerWidth - 120, e.clientX - drag.dx))
  pos.y = Math.max(0, Math.min(window.innerHeight - 60, e.clientY - drag.dy))
}
const onUp = () => { drag = null }

function showFloating() {
  pos.x = Math.max(8, window.innerWidth - WIN_SIZE.width - 16)
  pos.y = 80
  floating.value = true
}
function closeExt() {
  const w = extWin
  teardown()
  try { w?.close() } catch { /* già chiusa */ }
}

async function open() {
  if (extWin) { extWin.focus(); return }
  state.phase = nextOpenPhase(list.value, state.got, current())
  if (await openPip()) return
  showFloating()
}
/** «Fuori dalla pagina»: finestra sempre in primo piano se si può, altrimenti un popup. */
async function detach() {
  if (await openPip() || openPopup()) { floating.value = false; return }
  say('Questo browser non apre finestre a parte da qui: apri il Bonk builder da solo, fuori da questa cornice.')
}
/** «Nella pagina»: chiude la finestra a parte e riporta l'overlay qui, trasparente. */
function attach() {
  closeExt()
  showFloating()
}
function close() {
  closeExt()
  floating.value = false
}
const onLeave = () => closeExt()
window.addEventListener('pagehide', onLeave)
onBeforeUnmount(() => { closeExt(); timers.forEach(t => clearTimeout(t)); window.removeEventListener('pagehide', onLeave) })
</script>

<template>
  <PillButton color="secondary" @click="open">Overlay della build</PillButton>
  <Teleport to="body">
    <div
      v-if="floating" class="overlay-float" role="dialog" aria-label="Overlay della build"
      :style="{ left: `${pos.x}px`, top: `${pos.y}px`, '--bo-alpha': opacity }"
      @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp"
    >
      <BuildOverlay v-bind="overlayProps('page')" />
    </div>
  </Teleport>
</template>

<style scoped>
.overlay-float {
  position: fixed; z-index: 50; width: min(340px, calc(100vw - 16px)); max-height: calc(100dvh - 96px); overflow: auto;
  border: 2px solid color-mix(in srgb, var(--line) calc(var(--bo-alpha, 1) * 100%), transparent); border-radius: var(--r-panel);
  box-shadow: var(--shadow-lift); background: transparent; backdrop-filter: blur(2px);
  cursor: grab; touch-action: none; transition: border-color .2s;
}
.overlay-float:active { cursor: grabbing; }
</style>

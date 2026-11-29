<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { GAME_PLAN_LIMITS, buildGameCode } from '../../gameCode'
import type { GameIds } from '../../gameCode'
import type { Build, GameData } from '../../engine/types'
import type { Names } from '../names'
import PillButton from './PillButton.vue'

/**
 * Pulsante «Copia codice per il gioco» del riepilogo: apre una finestra con il codice per il gioco (Build → Importa codice),
 * le regole del piano del gioco, i passaggi per importarlo e il pulsante di copia. Senza codice (mancano gli id
 * del gioco) il pulsante non compare. La finestra va nel body: fuori dal riquadro scuro del riepilogo e dai suoi stili.
 */
const props = defineProps<{ build: Build; data: GameData; ids: GameIds | null; names: Names; mode: string }>()

const note = computed(() => [
  `Bonk builder · ${props.mode}`,
  props.build.map ? props.names.map(props.build.map) : null,
  props.names.difficulty(props.build.difficulty ?? 0),
].filter(Boolean).join(' · '))
const result = computed(() => buildGameCode(props.build, props.data, props.ids, note.value))
const dropped = computed(() => (result.value.ok ? result.value.dropped.map(props.names.source) : []))

const dialog = ref<HTMLDialogElement | null>(null)
const box = ref<HTMLTextAreaElement | null>(null)
const status = ref('')

async function open() {
  status.value = ''
  const d = dialog.value
  if (!d) return
  if (typeof d.showModal === 'function') d.showModal()
  else d.setAttribute('open', '')
  await nextTick()
  box.value?.select()
}
function close() {
  const d = dialog.value
  if (!d) return
  if (typeof d.close === 'function') d.close()
  else d.removeAttribute('open')
}
/** Clic sullo sfondo della finestra (fuori dal riquadro): chiude. */
function onBackdrop(e: MouseEvent) {
  if (e.target === dialog.value) close()
}
async function copy() {
  if (!result.value.ok) return
  try {
    await navigator.clipboard.writeText(result.value.code)
    status.value = 'Codice copiato.'
  } catch {
    box.value?.focus()
    box.value?.select()
    status.value = 'Copia non riuscita: il codice è selezionato, copialo a mano.'
  }
}
</script>

<template>
  <template v-if="result.ok">
    <PillButton color="secondary" @click="open">Copia codice per il gioco</PillButton>
    <Teleport to="body">
    <dialog ref="dialog" class="game-code" aria-labelledby="game-code-title" @click="onBackdrop">
      <div class="game-code__body">
        <h2 id="game-code-title" class="panel__title">Codice per il gioco</h2>
        <label class="field">
          <span class="field__label">Codice build</span>
          <textarea
            ref="box" class="field__input game-code__box" readonly rows="3" spellcheck="false"
            :value="result.code" @focus="($event.target as HTMLTextAreaElement).select()"
          />
        </label>

        <section class="build-section">
          <h3 class="build-section__title">Come importarlo nel gioco</h3>
          <ol class="game-code__list">
            <li>Nel menu principale apri «Build».</li>
            <li>Nella scheda «Le mie build» premi «Importa codice», accanto a «Cerca Pokémon o creatore…».</li>
            <li>Incolla il codice e premi «Vedi la build».</li>
            <li>Premi «Copia build». Se hai già un piano per questo Pokémon, scegli «Sostituisci il piano attivo» oppure «Salva come nuovo piano».</li>
          </ol>
        </section>

        <section class="build-section">
          <h3 class="build-section__title">Regole</h3>
          <ul class="game-code__list">
            <li>Per copiare la build devi aver fatto l'accesso al tuo account nel gioco.</li>
            <li>Il gioco la salva come «Piano di build»: durante la partita segna mosse, Unioni, strumenti, Reliquie e vitamine da prendere.</li>
            <li>Il piano tiene al massimo {{ GAME_PLAN_LIMITS.moves }} mosse, {{ GAME_PLAN_LIMITS.vits }} vitamine, {{ GAME_PLAN_LIMITS.fus }} Unioni e {{ GAME_PLAN_LIMITS.relics }} Reliquie, e fino a 5 piani per Pokémon.</li>
            <li>Gli strumenti sono in ordine di importanza: il piano del gioco non tiene il numero di copie.</li>
          </ul>
          <p v-if="dropped.length" class="note">Fuori dal codice per i limiti del piano: {{ dropped.join(', ') }}.</p>
        </section>

        <div class="actions game-code__actions">
          <PillButton color="primary" @click="copy">Copia codice</PillButton>
          <PillButton color="quiet" @click="close">Chiudi</PillButton>
          <span class="hint game-code__status" role="status">{{ status }}</span>
        </div>
      </div>
    </dialog>
    </Teleport>
  </template>
</template>

<style scoped>
.game-code {
  width: min(560px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); padding: 0;
  border: 2px solid var(--line); border-radius: var(--r-panel); background: var(--surface); color: var(--ink);
  box-shadow: var(--shadow-lift);
}
.game-code::backdrop { background: rgba(20, 40, 36, .55); }
.game-code__body { display: grid; gap: 14px; padding: 18px 18px 20px; }
.game-code__box { min-height: 0; font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace; font-size: var(--fs-xs); word-break: break-all; resize: vertical; }
.game-code__list { margin: 0; padding-left: 1.4em; display: grid; gap: 6px; font-size: var(--fs-sm); }
.game-code__actions { align-items: center; }
.game-code__status:empty { display: none; }
</style>

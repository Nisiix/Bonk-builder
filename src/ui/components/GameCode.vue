<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { GAME_PLAN_LIMITS, buildGameCode } from '../../gameCode'
import type { GameIds } from '../../gameCode'
import type { Build, GameData } from '../../engine/types'
import type { Names } from '../names'
import Modal from './Modal.vue'
import PillButton from './PillButton.vue'

/**
 * Pulsante «Copia codice per il gioco» del riepilogo: apre una finestra con il codice per il gioco
 * (Build → Importa codice), i passaggi per importarlo, le regole del piano del gioco e il pulsante di copia.
 * Senza codice (mancano gli id del gioco) il pulsante non compare.
 */
const props = defineProps<{ build: Build; data: GameData; ids: GameIds | null; names: Names; mode: string }>()

const note = computed(() => [
  `Bonk builder · ${props.mode}`,
  props.build.map ? props.names.map(props.build.map) : null,
  props.names.difficulty(props.build.difficulty ?? 0),
].filter(Boolean).join(' · '))
const result = computed(() => buildGameCode(props.build, props.data, props.ids, note.value))
const dropped = computed(() => (result.value.ok ? result.value.dropped.map(props.names.source) : []))

const modal = ref<InstanceType<typeof Modal> | null>(null)
const box = ref<HTMLTextAreaElement | null>(null)
const status = ref('')

async function onOpen() {
  status.value = ''
  await nextTick()
  box.value?.select()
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
    <PillButton color="secondary" @click="modal?.open()">Copia codice per il gioco</PillButton>
    <Modal ref="modal" title="Codice per il gioco" @open="onOpen">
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

      <template #actions>
        <PillButton color="primary" @click="copy">Copia codice</PillButton>
      </template>
      <template #status>
        <span class="hint game-code__status" role="status">{{ status }}</span>
      </template>
    </Modal>
  </template>
</template>

<style scoped>
.game-code__box { min-height: 0; font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace; font-size: var(--fs-xs); word-break: break-all; resize: vertical; }
.game-code__list { margin: 0; padding-left: 1.4em; display: grid; gap: 6px; font-size: var(--fs-sm); }
.game-code__status:empty { display: none; }
</style>

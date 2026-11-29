<script setup lang="ts">
import { computed, ref } from 'vue'
import { buildGameCode } from '../../gameCode'
import type { GameIds } from '../../gameCode'
import type { Build, GameData } from '../../engine/types'
import type { Names } from '../names'
import PillButton from './PillButton.vue'

/** Codice da incollare nel gioco (Build → Importa codice) con i passaggi per importarlo. */
const props = defineProps<{ build: Build; data: GameData; ids: GameIds | null; names: Names; mode: string }>()

const note = computed(() => [
  `Bonk builder · ${props.mode}`,
  props.build.map ? props.names.map(props.build.map) : null,
  props.names.difficulty(props.build.difficulty ?? 0),
].filter(Boolean).join(' · '))
const result = computed(() => buildGameCode(props.build, props.data, props.ids, note.value))

const box = ref<HTMLTextAreaElement | null>(null)
const status = ref('')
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
  <div class="game-code">
    <template v-if="result.ok">
      <label class="field">
        <span class="field__label">Codice build</span>
        <textarea
          ref="box" class="field__input game-code__box" readonly rows="3" spellcheck="false"
          :value="result.code" @focus="($event.target as HTMLTextAreaElement).select()"
        />
      </label>
      <div class="actions">
        <PillButton color="secondary" @click="copy">Copia codice</PillButton>
        <span class="hint game-code__status" role="status">{{ status }}</span>
      </div>
      <section class="build-section">
        <h3 class="build-section__title">Come importarlo nel gioco</h3>
        <ol class="game-code__steps">
          <li>Nel menu principale apri «Build».</li>
          <li>Nella scheda «Le mie build» premi «Importa codice», accanto a «Cerca Pokémon o creatore…».</li>
          <li>Incolla il codice e premi «Vedi la build».</li>
          <li>Premi «Copia build». Se hai già un piano per questo Pokémon, scegli «Sostituisci il piano attivo» oppure «Salva come nuovo piano».</li>
        </ol>
        <p class="hint">Per copiare la build devi aver fatto l'accesso al tuo account nel gioco. Durante la partita il gioco segna mosse, Unioni, strumenti, Reliquie e vitamine da prendere; livelli, ★, dosi e numero di copie restano solo qui.</p>
        <p v-if="result.dropped.length" class="note">Fuori dal codice per i limiti del piano del gioco: {{ result.dropped.map(names.source).join(', ') }}.</p>
      </section>
    </template>
    <p v-else class="hint">Codice per il gioco non disponibile: {{ result.reason }}.</p>
  </div>
</template>

<style scoped>
.game-code { display: grid; gap: 12px; }
.game-code__box { min-height: 0; font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace; font-size: var(--fs-xs); word-break: break-all; resize: vertical; }
.game-code__status:empty { display: none; }
.game-code__steps { margin: 0; padding-left: 1.4em; display: grid; gap: 6px; }
</style>

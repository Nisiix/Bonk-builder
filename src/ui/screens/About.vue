<script setup lang="ts">
import { computed } from 'vue'
import type { GameData } from '../../engine/types'
import { formatDayMonth, isStale, STALE_DAYS } from '../dates'
import { FOOTER_TEXT } from '../footer'
import Panel from '../components/Panel.vue'

const props = defineProps<{ data: GameData; now: Date; isFixture: boolean }>()
const stale = computed(() => isStale(props.data.extractedAt, props.now))
</script>

<template>
  <div class="screen-stack about">
    <Panel title="Dati">
      <p class="about__version">Dati del gioco {{ data.version }} del {{ formatDayMonth(data.extractedAt) }}</p>
      <p v-if="isFixture" class="about__warn">Questi sono dati di test scritti a mano, non dati del gioco.</p>
      <p v-if="stale" class="about__warn">
        Dati forse superati: rilancia <code>npm run extract</code>
        (sono passati più di {{ STALE_DAYS }} giorni dall'estrazione e il gioco potrebbe essere cambiato).
      </p>
      <p class="hint">Tutti i dati sono dentro questa pagina: l'app non fa richieste di rete.</p>
    </Panel>
    <Panel title="Crediti">
      <p>PokéBonk è un gioco di Charcher: statistiche, mosse, strumenti e testi sono suoi (Dati di gioco © Charcher). Anche le anteprime delle mappe sono immagini del gioco: stanno solo in questa versione personale, non nel codice pubblicato.</p>
      <p>Pokémon © Nintendo / The Pokémon Company / Game Freak.</p>
      <p>Carattere Fredoka (SIL Open Font License).</p>
    </Panel>
    <Panel title="Avvertenza">
      <p>{{ FOOTER_TEXT }}</p>
      <p>
        I punteggi sono stime del motore di Bonk builder, non valori del gioco. Gli effetti che il motore
        non sa calcolare sono indicati come «non valutato» e non vengono contati.
      </p>
      <p>
        Bonk builder è per uso personale: pubblicarlo o condividerlo con altre persone richiede il consenso
        dello sviluppatore di PokéBonk (Charcher).
      </p>
    </Panel>
  </div>
</template>

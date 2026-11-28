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
        Dati forse superati: sono passati più di {{ STALE_DAYS }} giorni dall'estrazione.
        Rilancia <code>npm run extract</code>.
      </p>
      <p class="hint">Funziona offline: tutti i dati sono dentro questa pagina.</p>
    </Panel>
    <Panel title="Crediti">
      <p>PokéBonk è un gioco di Charcher: statistiche, mosse, strumenti e testi sono suoi (Dati di gioco © Charcher). Anche le anteprime delle mappe vengono dal gioco e restano solo in questa versione personale.</p>
      <p>Pokémon © Nintendo / The Pokémon Company / Game Freak.</p>
      <p>Caratteri Unbounded e Atkinson Hyperlegible Next (SIL Open Font License).</p>
    </Panel>
    <Panel title="Avvertenza">
      <p>{{ FOOTER_TEXT }}</p>
      <p>
        I punteggi sono stime del Bonk builder, non valori del gioco. Gli effetti che il calcolo
        non conosce sono segnati come «non valutato» e restano fuori dal punteggio.
      </p>
      <p>
        Il Bonk builder è per uso personale: per pubblicarlo o condividerlo serve il consenso
        dello sviluppatore di PokéBonk (Charcher).
      </p>
    </Panel>
  </div>
</template>

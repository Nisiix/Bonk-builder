<script setup lang="ts">
import { computed } from 'vue'
import type { GameData } from '../../engine/types'
import type { RankingStatus } from '../../rankings'
import { formatDayMonth, isStale, STALE_DAYS } from '../dates'
import { FOOTER_TEXT } from '../footer'
import Panel from '../components/Panel.vue'

const props = defineProps<{ data: GameData; now: Date; isFixture: boolean; status: RankingStatus | null }>()
const stale = computed(() => isStale(props.data.extractedAt, props.now))
const upToDate = computed(() => !!props.status?.valid && !props.status.stale.length)
const allSaved = computed(() => !!props.status && props.status.entries > 0 && props.status.withBuild === props.status.entries)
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
    <Panel title="Classifica">
      <template v-if="status && status.dataVersion">
        <p class="about__rank-state" :class="upToDate ? 'about__rank-state--ok' : 'about__rank-state--warn'">
          {{ upToDate ? 'Aggiornata con i dati del gioco' : status.valid ? 'Aggiornata in parte' : 'Da ricalcolare' }}
        </p>
        <ul class="about__rank-facts">
          <li>Calcolata il {{ status.generatedAt ? formatDayMonth(status.generatedAt) : '—' }} sui dati {{ status.dataVersion }}</li>
          <li>Dati del gioco nella pagina: {{ data.version }}</li>
          <li v-if="status.valid">{{ status.maps }} mappe, {{ status.entries }} voci</li>
          <li v-if="status.valid">
            Build salvate: {{ status.withBuild }} su {{ status.entries }}
            <span v-if="!allSaved" class="hint">(le altre si calcolano al clic su «Vedi la build»)</span>
          </li>
        </ul>
        <p v-if="!status.valid" class="hint">La classifica viene da dati del gioco diversi da quelli della pagina: non si mostra finché non si ricalcola.</p>
        <p v-if="status.stale.length" class="hint">Non ricalcolato nell'ultimo aggiornamento: {{ status.stale.join(', ') }}.</p>
      </template>
      <p v-else>Nessuna classifica in questa pagina.</p>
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

<style scoped>
.about__rank-state { font-weight: 700; margin: 0 0 8px; }
.about__rank-state--ok { color: var(--good); }
.about__rank-state--warn { color: var(--warn-ink); }
.about__rank-facts { margin: 0; padding-left: 1.2em; display: grid; gap: 4px; }
</style>

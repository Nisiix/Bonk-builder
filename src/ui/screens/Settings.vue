<script setup lang="ts">
import { computed } from 'vue'
import type { GameData } from '../../engine/types'
import type { RankingStatus } from '../../rankings'
import { formatDayMonth } from '../dates'
import Panel from '../components/Panel.vue'

const props = defineProps<{ data: GameData; status: RankingStatus | null }>()
const upToDate = computed(() => !!props.status?.valid && !props.status.stale.length)
const allSaved = computed(() => !!props.status && props.status.entries > 0 && props.status.withBuild === props.status.entries)
</script>

<template>
  <div class="screen-stack settings">
    <Panel title="Classifica">
      <template v-if="status && status.dataVersion">
        <p class="settings__state" :class="upToDate ? 'settings__state--ok' : 'settings__state--warn'">
          {{ upToDate ? 'Aggiornata con i dati del gioco' : status.valid ? 'Aggiornata in parte' : 'Da ricalcolare' }}
        </p>
        <ul class="settings__facts">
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
    <Panel title="Ricalcolo di tutti i Pokémon">
      <p>Il ricalcolo completo rifà la build migliore di ogni Pokémon su ogni mappa, difficoltà e modalità. Dura circa 12 ore e non gira nella pagina.</p>
      <p>Per avviarlo chiedilo a Claude nel progetto Bonk builder: lo avvia sul computer del calcolo e poi aggiorna questa pagina con la nuova classifica.</p>
    </Panel>
  </div>
</template>

<style scoped>
.settings__state { font-weight: 700; margin: 0 0 8px; }
.settings__state--ok { color: var(--good); }
.settings__state--warn { color: var(--warn-ink); }
.settings__facts { margin: 0; padding-left: 1.2em; display: grid; gap: 4px; }
</style>

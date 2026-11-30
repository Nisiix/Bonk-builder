<script setup lang="ts">
import { computed } from 'vue'
import type { Boot } from './boot'
import type { Screen } from './store'
import { isStale } from './ui/dates'
import { FOOTER_TEXT } from './ui/footer'
import { makeNames } from './ui/names'
import Panel from './ui/components/Panel.vue'
import About from './ui/screens/About.vue'
import Advisor from './ui/screens/Advisor.vue'
import PickMode from './ui/screens/PickMode.vue'
import PickMon from './ui/screens/PickMon.vue'
import PlanResult from './ui/screens/PlanResult.vue'
import Ranking from './ui/screens/Ranking.vue'
import Settings from './ui/screens/Settings.vue'

const props = defineProps<{ boot: Boot }>()

const ok = computed(() => (props.boot.ok ? props.boot : null))
const names = computed(() => (ok.value ? makeNames(ok.value.data) : null))
const stale = computed(() => (ok.value ? isStale(ok.value.data.extractedAt, ok.value.now) : false))

const NAV: { label: string; screen: Screen; active: Screen[] }[] = [
  // il Consigliere si apre solo dal pulsante «Consigliere» del piano: resta nella sezione Piano
  // la classifica apre il Piano: si sceglie il Pokémon dalla classifica (senza classifica, dall'elenco dei Pokémon)
  { label: 'Build', screen: 'pickMon', active: ['pickMon', 'pickMode', 'plan', 'advisor', 'ranking'] },
  { label: 'Impostazioni', screen: 'settings', active: ['settings'] },
  { label: 'Info', screen: 'about', active: ['about'] },
]
</script>

<template>
  <div class="app">
    <div v-if="ok?.isFixture" class="banner fixture-banner" role="status">Dati di test: non sono dati del gioco</div>
    <div v-if="stale" class="banner stale-banner" role="alert">Dati forse superati: rilancia <code>npm run extract</code></div>

    <header class="shell">
      <div class="shell__inner">
        <div class="brand">
          <span class="brand__mark" aria-hidden="true" />
          <div>
            <h1 class="brand__name">Bonk builder</h1>
            <p class="brand__sub">strumento non ufficiale per PokéBonk</p>
          </div>
        </div>
        <nav v-if="ok" class="top-nav" aria-label="Sezioni">
          <button
            v-for="n in NAV" :key="n.screen" type="button" class="top-nav__btn"
            :aria-current="n.active.includes(ok.store.state.screen) ? 'page' : undefined"
            @click="ok.store.go(n.screen)"
          >{{ n.label }}</button>
        </nav>
      </div>
      <div class="type-ribbon" aria-hidden="true" />
    </header>

    <main class="screen">
      <Panel v-if="!ok" title="Dati di gioco non validi" class="data-error">
        <p>I dati in questa pagina hanno un formato inatteso: i calcoli non sarebbero affidabili.</p>
        <p>Rilancia <code>npm run extract</code>, poi <code>npm run build</code>.</p>
        <p class="hint">Dettagli: {{ boot.ok ? '' : boot.error }}</p>
      </Panel>
      <template v-else-if="names">
        <Ranking
          v-if="(ok.store.state.screen === 'pickMon' || ok.store.state.screen === 'ranking') && ok.rankings"
          :store="ok.store" :names="names" :rankings="ok.rankings"
        />
        <PickMon v-else-if="ok.store.state.screen === 'pickMon' || ok.store.state.screen === 'ranking'" :store="ok.store" :names="names" />
        <PickMode v-else-if="ok.store.state.screen === 'pickMode'" :store="ok.store" :names="names" />
        <PlanResult v-else-if="ok.store.state.screen === 'plan'" :store="ok.store" :names="names" />
        <Advisor v-else-if="ok.store.state.screen === 'advisor'" :store="ok.store" :names="names" />
        <Settings v-else-if="ok.store.state.screen === 'settings'" :data="ok.data" :status="ok.rankingStatus ?? null" />
        <About v-else :data="ok.data" :now="ok.now" :is-fixture="ok.isFixture" />
      </template>
    </main>

    <footer class="app-footer">{{ FOOTER_TEXT }}</footer>
  </div>
</template>

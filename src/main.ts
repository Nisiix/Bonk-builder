import { createApp } from 'vue'
import '@fontsource/unbounded/latin-600.css'
import '@fontsource/unbounded/latin-700.css'
import '@fontsource/atkinson-hyperlegible-next/latin-400.css'
import '@fontsource/atkinson-hyperlegible-next/latin-700.css'
import './ui/theme.css'
import './ui/layout.css'
import App from './App.vue'
import type { Boot } from './boot'
import rawRankings from '../data/rankings.json'
import { dataError, gameData, isFixtureData } from './data'
import { parseRankings, rankingStatus } from './rankings'
import { browserStorage, createStore, directRunner } from './store'
import { createWorkerRunner } from './workerRunner'

const boot: Boot = gameData
  ? {
      ok: true,
      data: gameData,
      store: createStore({ data: gameData, runner: createWorkerRunner(gameData, undefined, directRunner(gameData)), storage: browserStorage() }),
      isFixture: isFixtureData,
      now: new Date(),
      rankings: parseRankings(rawRankings, gameData),
      rankingStatus: rankingStatus(rawRankings, gameData),
    }
  : { ok: false, error: dataError ?? 'errore sconosciuto' }

createApp(App, { boot }).mount('#app')

import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import { viteSingleFile } from 'vite-plugin-singlefile'

const VIRTUAL_ID = 'virtual:game-data'
const RESOLVED_ID = '\0' + VIRTUAL_ID
const GAME_DATA = fileURLToPath(new URL('./data/game-data.json', import.meta.url))
const FIXTURE = fileURLToPath(new URL('./tests/fixtures/game-data.fixture.ts', import.meta.url))
export const MISSING_DATA_MESSAGE =
  'Manca data/game-data.json: esegui npm run extract (oppure BONK_FIXTURE=1 per una build di prova)'

/**
 * Modulo virtuale `virtual:game-data` → { rawData, isFixtureData }.
 * - Vitest: sempre la fixture di test (i test citano le sue chiavi).
 * - con BONK_FIXTURE=1 la fixture (l'app mostra il banner "DATI DI TEST"), anche se
 *   data/game-data.json esiste: test:e2e non deve mai usare in silenzio i dati veri;
 * - altrimenti data/game-data.json se esiste;
 * - altrimenti la build si ferma con un messaggio chiaro.
 * I dati finiscono dentro il bundle: nessuna richiesta di rete a runtime.
 */
export function gameDataSource(env: { VITEST?: string; BONK_FIXTURE?: string }, hasRealData: boolean): 'real' | 'fixture' | 'missing' {
  if (env.VITEST) return 'fixture'
  if (env.BONK_FIXTURE === '1') return 'fixture'
  return hasRealData ? 'real' : 'missing'
}

function gameDataPlugin(): Plugin {
  const source = () => gameDataSource(process.env, existsSync(GAME_DATA))
  return {
    name: 'bonk-game-data',
    buildStart() {
      if (source() === 'missing') this.error(MISSING_DATA_MESSAGE)
    },
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : undefined
    },
    load(id) {
      if (id !== RESOLVED_ID) return undefined
      const s = source()
      if (s === 'missing') this.error(MISSING_DATA_MESSAGE)
      if (s === 'real') {
        this.addWatchFile(GAME_DATA)
        return `import data from ${JSON.stringify(GAME_DATA)}\nexport const rawData = data\nexport const isFixtureData = false\n`
      }
      return `export { fixtureData as rawData } from ${JSON.stringify(FIXTURE)}\nexport const isFixtureData = true\n`
    },
  }
}

export default defineConfig({
  plugins: [vue(), gameDataPlugin(), viteSingleFile()],
  build: { assetsInlineLimit: 100_000_000 },
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/**/*.spec.ts', 'node_modules/**'],
  },
})

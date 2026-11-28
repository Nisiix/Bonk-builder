import { describe, test, expect, afterAll, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { openGame, CHROMIUM_PATH, type GameSession } from '../../scripts/extract/serve-and-load'
import { extractGameData, checkThresholds, main } from '../../scripts/extract/extract'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateGolden } from '../../scripts/extract/golden'
import { gameDataSchema } from '../../src/engine/schema'
import { computeBaseStats, classBias } from '../../src/engine/stats'

// Percorso completo sulle fixture INVENTATE di tests/extract/fixtures/site (nessuna rete esterna).
const hasChromium = existsSync(CHROMIUM_PATH) || !!process.env.BONK_TEST_BROWSER
describe.skipIf(!hasChromium)('pipeline di estrazione sulle fixture', () => {
  let session: GameSession | undefined
  afterAll(async () => { await session?.close() })

  test('estrae, valida, segnala le soglie e genera i golden con le funzioni nel browser', async () => {
    session = await openGame(resolve(__dirname, 'fixtures/site'))
    const ex = extractGameData(session.modules, { version: 'v0.10.41', extractedAt: '2026-11-28T00:00:00.000Z' })
    const d = ex.data
    expect(gameDataSchema.safeParse(d).success).toBe(true)
    expect({ mons: d.mons.length, moves: d.moves.length, fusions: d.fusions.length, items: d.items.length, relics: d.relics.length, passives: d.passives.length })
      .toEqual({ mons: 3, moves: 5, fusions: 5, items: 4, relics: 2, passives: 3 })
    expect(d.relics[0]).toMatchObject({ key: 'ancient-amber', passiveName: 'Caparazón', params: { chance: 0.1 } })
    expect(d.passives.find(p => p.key === 'torrent-shell')!.hasTick).toBe(true)
    expect(d.dict?.['Fotosíntesis']).toBe('Fotosintesi')
    expect(Object.keys(d.typeChart)).toHaveLength(18)
    expect(ex.warnings.some(w => w.includes('typeBoost'))).toBe(true)
    expect(() => checkThresholds(d)).toThrow(/mons: 3 < 151.*moves: 5 < 100.*fusions: 5 < 100.*items: 4 < 40.*relics: 2 < 30.*passives: 3 < 10/)

    const g = await generateGolden((fn, args) => session!.call(fn, args), ex, { minStats: 12, minFusion: 10 })
    expect(g.stats).toHaveLength(3 * 4)
    for (const c of g.stats) {
      const mine = computeBaseStats(c.mon, c.level)
      expect(c.out.maxHp).toBe(mine.maxHp)
      expect(c.out.armor).toBeCloseTo(mine.armor, 9)
      expect(c.cls).toBe(classBias(c.mon))
    }
    expect(g.fusion[0]).toEqual({ a: 'razor-leaf', b: 'solar-beam', fusionKey: 'fu-1' })
    expect(g.fusion.find(f => [f.a, f.b].sort().join() === 'bite,water-gun')!.fusionKey).toBe('fu-2')
    expect(g.fusion.length).toBe(10) // 5 mosse → 10 coppie possibili
  }, 90_000)

  test('main non scrive nulla se il golden fallisce dopo soglie superate', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bonk-main-'))
    try {
      // fixture: 3 Pokémon → 12 casi < 30, quindi il golden fallisce dopo che data/game-data.json sarebbe pronto
      await expect(main(root, { download: async () => ({ version: 'v0.10.41', dir: resolve(__dirname, 'fixtures/site') }), thresholds: () => {} }))
        .rejects.toThrow(/12 casi statistiche.*almeno 30/)
      expect(readdirSync(root)).toEqual([])
    } finally { rmSync(root, { recursive: true, force: true }) }
  }, 90_000)

  test('main: se le soglie falliscono con import falliti lo dice, invece di incolpare i detector', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bonk-main-'))
    try {
      await expect(main(root, { download: async () => ({ version: 'v0.10.41', dir: resolve(__dirname, 'fixtures/main-dynamic') }) }))
        .rejects.toThrow(/Soglie non raggiunte.*1 bundle non importati \(moves-D1\.js\).*non dai detector/)
      expect(readdirSync(root)).toEqual([])
    } finally { rmSync(root, { recursive: true, force: true }) }
  }, 90_000)

  test('main: le mosse costruite riportano errori e scarti tra gli avvisi, e la diagnosi delle soglie arriva comunque', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bonk-main-'))
    const out: string[] = []
    const warn = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { out.push(a.join(' ')) })
    const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { out.push(a.join(' ')) })
    try {
      await expect(main(root, { download: async () => ({ version: 'v0.10.41', dir: resolve(__dirname, 'fixtures/moves-builder') }) }))
        .rejects.toThrow(/Soglie non raggiunte.*1 bundle non importati \(registry-B4\.js\)/)
      const text = out.join('\n')
      expect(text).toMatch(/Mosse costruite dal gioco: 7/)
      expect(text).toMatch(/Avvisi[\s\S]*1 chiamat[ae] al costruttore in errore/)
      expect(text).toMatch(/2 risultati senza key/)
      expect(text).toMatch(/essenzial.*pokemon\.json/)
      expect(readdirSync(root)).toEqual([])
    } finally { warn.mockRestore(); log.mockRestore(); rmSync(root, { recursive: true, force: true }) }
  }, 90_000)
})

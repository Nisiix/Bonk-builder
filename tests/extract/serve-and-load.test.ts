import { describe, test, expect, afterAll } from 'vitest'
import { runInNewContext } from 'node:vm'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  BROWSER_RUNTIME, revive, encodeArg, FnHandle, selectBundles, findLangStorageKeys, startStaticServer,
  openGame, loadModules, CHROMIUM_PATH,
} from '../../scripts/extract/serve-and-load'

/** Esegue il runtime del browser in una sandbox Node per provarlo offline. */
function sandbox() {
  const ctx: Record<string, unknown> = {}
  runInNewContext(BROWSER_RUNTIME, ctx)
  return ctx.__bonk as {
    fns: unknown[]
    serialize(v: unknown): unknown
    call(id: number, args: unknown): Promise<string>
  }
}

describe('runtime del browser: serializzazione e revive', () => {
  test('array, oggetti, Map, Set, funzioni, numeri speciali', () => {
    const rt = sandbox()
    const f = function stats(_m: unknown, _l: unknown) { return 1 }
    const shared = ['razor-leaf', 'tackle']
    const tree = rt.serialize({ a: [1, 'x', null, undefined], m: new Map([['k', { v: 2 }]]), s: new Set([3]), f, g: f, inf: Infinity, nan: NaN, l1: shared, l2: shared })
    const v = revive(JSON.parse(JSON.stringify(tree))) as Record<string, unknown>
    expect(v.a).toEqual([1, 'x', null, undefined])
    expect(v.m).toBeInstanceOf(Map); expect((v.m as Map<string, unknown>).get('k')).toEqual({ v: 2 })
    expect(v.s).toEqual(new Set([3]))
    expect(v.f).toBeInstanceOf(FnHandle)
    expect((v.f as FnHandle).name).toBe('stats'); expect((v.f as FnHandle).length).toBe(2)
    expect((v.g as FnHandle).id).toBe((v.f as FnHandle).id) // stessa funzione, stesso id
    expect(v.inf).toBe(Infinity); expect(Number.isNaN(v.nan)).toBe(true)
    expect(v.l2).toEqual(shared) // i riferimenti condivisi non ciclici non vanno persi
  })
  test('i cicli diventano null senza bloccare', () => {
    const rt = sandbox()
    const o: Record<string, unknown> = { key: 'x' }; o.self = o
    expect(revive(rt.serialize(o))).toEqual({ key: 'x', self: null })
  })
  test('i getter che lanciano non fermano la serializzazione', () => {
    const rt = sandbox()
    const o = { ok: 1, get bad() { throw new Error('no') } }
    expect(revive(rt.serialize(o))).toEqual({ ok: 1, bad: null })
  })
  test('call esegue la funzione registrata ricostruendo Map e funzioni negli argomenti', async () => {
    const rt = sandbox()
    const inner = (x: number) => x * 2
    const add = (m: Map<string, number>, fn: (x: number) => number) => ({ total: fn(m.get('a')!) })
    const tree = revive(rt.serialize({ add, inner })) as { add: FnHandle; inner: FnHandle }
    const args = encodeArg([new Map([['a', 21]]), tree.inner])
    expect(revive(JSON.parse(await rt.call(tree.add.id, args)))).toEqual({ total: 42 })
  })
  test('call propaga gli errori della funzione', async () => {
    const rt = sandbox()
    const boom = () => { throw new Error('kaboom') }
    const h = revive(rt.serialize(boom)) as FnHandle
    await expect(rt.call(h.id, encodeArg([]))).rejects.toThrow('kaboom')
  })
})

describe('scelta dei bundle', () => {
  test('solo i prefissi ammessi, mai main-*.js, nell\'ordine del brief', () => {
    expect(selectBundles([
      'main-a1.js', 'it-d4.js', 'stats-b2_x-Y.js', 'items-c3.js', 'three-e5.js', 'stats-b2_x-Y.js.map',
      'i18n-f6.js', 'registry-g7.js', 'machine-h8.js', 'assets-i9.js', 'buildplan-j0.js', 'moves-k1.js', 'main-Zz00.css',
    ])).toEqual(['stats-b2_x-Y.js', 'registry-g7.js', 'machine-h8.js', 'assets-i9.js', 'buildplan-j0.js', 'moves-k1.js', 'i18n-f6.js', 'it-d4.js'])
  })
})

describe('chiave della lingua in localStorage', () => {
  test('trova la chiave letta con getItem', () => {
    expect(findLangStorageKeys('function g(){return localStorage.getItem("pkb-lang")||"es"}')).toEqual(['pkb-lang'])
  })
  test('preferisce le chiavi che parlano di lingua', () => {
    expect(findLangStorageKeys(`localStorage.getItem('pb:volume');const L="pb:locale";localStorage.getItem(L)`)).toEqual(['pb:locale'])
  })
  test('in mancanza di indizi restituisce le chiavi lette', () => {
    expect(findLangStorageKeys('localStorage.getItem("cfg")')).toEqual(['cfg'])
    expect(findLangStorageKeys('const x=1')).toEqual([])
  })
})

describe('server statico', () => {
  test('serve i file, la pagina vuota e rifiuta i percorsi fuori cartella', async () => {
    const srv = await startStaticServer(resolve(__dirname, 'fixtures/site'))
    try {
      expect(srv.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
      const js = await fetch(`${srv.origin}/assets/stats-Xy12_a-B.js`)
      expect(js.status).toBe(200); expect(js.headers.get('content-type')).toMatch(/javascript/)
      expect((await fetch(`${srv.origin}/__blank`)).status).toBe(200)
      expect((await fetch(`${srv.origin}/assets/nope.js`)).status).toBe(404)
      expect((await fetch(`${srv.origin}/%2e%2e/%2e%2e/package.json`)).status).toBe(404)
    } finally { await srv.close() }
  })
})

// Smoke test con Chromium vero sulle fixture inventate (nessuna rete esterna).
const hasChromium = existsSync(CHROMIUM_PATH) || !!process.env.BONK_TEST_BROWSER
describe.skipIf(!hasChromium)('caricamento nel browser (fixture)', () => {
  const dir = resolve(__dirname, 'fixtures/site')
  let session: Awaited<ReturnType<typeof openGame>> | undefined
  afterAll(async () => { await session?.close() })

  test('importa i bundle, non importa main-*.js, blocca la rete esterna', async () => {
    session = await openGame(dir)
    expect(Object.keys(session.modules).sort()).toEqual([
      'assets-Gh56.js', 'buildplan-Ij78.js', 'i18n-Ab12.js', 'it-Cd34.js', 'machine-Er56.js', 'moves-Kl90.js', 'registry-Qw34.js', 'stats-Xy12_a-B.js',
    ])
    expect(session.errors).toEqual({})
    expect(await session.evaluate('globalThis.__MAIN_LOADED__ === true')).toBe(false)
    expect(session.requested.some(u => u.includes('main-'))).toBe(false)
    // la lingua è stata impostata prima dell'import
    expect(session.modules['i18n-Ab12.js']!.lang).toBe('it')
    expect(session.langKeys).toEqual(['pkb-lang'])
    // la rete esterna è bloccata
    expect(await session.evaluate('fetch("https://api.pokebonk.com/x").then(() => "ok", () => "bloccato")')).toBe('bloccato')
    expect(session.blocked.some(u => u.startsWith('https://api.pokebonk.com/'))).toBe(true)
  }, 90_000)

  test('le funzioni si chiamano nel browser tramite handle', async () => {
    const stats = session!.modules['stats-Xy12_a-B.js']!
    const fn = stats.a as FnHandle
    expect(fn).toBeInstanceOf(FnHandle)
    const mon = { key: 'flat', base: { hp: 50, atk: 50, def: 50, spa: 50, spd: 50, spe: 50 } }
    const out = await session!.call(fn, [mon, 10]) as Record<string, number>
    expect(out.maxHp).toBe(253)
    expect(out.damage).toBeCloseTo(2.2)
    await expect(session!.call(stats.i as FnHandle, [null])).rejects.toThrow()
  }, 30_000)

  test('loadModules restituisce le esportazioni e chiude il browser', async () => {
    const mods = await loadModules(dir)
    expect((mods['registry-Qw34.js']!.f as unknown[]).length).toBe(5)
  }, 90_000)
})

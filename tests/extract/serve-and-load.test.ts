import { describe, test, expect, afterAll } from 'vitest'
import { runInNewContext } from 'node:vm'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  BROWSER_RUNTIME, revive, encodeArg, FnHandle, selectBundles, findLangStorageKeys, startStaticServer,
  openGame, loadModules, CHROMIUM_PATH, findMainDependency, staticImports, buildMovesFiles, BUILD_MOVES_RUNTIME,
} from '../../scripts/extract/serve-and-load'

/** Esegue il runtime del browser in una sandbox Node per provarlo offline. */
function sandbox() {
  const ctx: Record<string, unknown> = { setTimeout, clearTimeout }
  runInNewContext(BROWSER_RUNTIME, ctx)
  return ctx.__bonk as {
    fns: unknown[]
    serialize(v: unknown, maxDepth?: number): unknown
    call(id: number, args: unknown, timeoutMs?: number): Promise<string>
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

describe('runtime del browser: avvisi, timeout, chiavi pericolose', () => {
  test('revive conta i marcatori depth/trunc/err', () => {
    const rt = sandbox()
    const o = { a: { b: { c: { d: 1 } } }, get bad() { throw new Error('no') } }
    const counts: Record<string, number> = {}
    expect(revive(rt.serialize(o, 2), counts)).toEqual({ a: { b: null }, bad: null })
    expect(counts).toEqual({ depth: 1, err: 1 })
    const c2: Record<string, number> = {}
    revive({ x: { $$bonk: 'trunc' }, y: { $$bonk: 'cycle' } }, c2)
    expect(c2).toEqual({ trunc: 1 }) // i cicli sono normali e non vengono contati
  })
  test('call rifiuta dopo il timeout se la funzione non risponde', async () => {
    const rt = sandbox()
    const hang = () => new Promise(() => {})
    const h = revive(rt.serialize(hang)) as FnHandle
    const t0 = Date.now()
    await expect(rt.call(h.id, encodeArg([]), 50)).rejects.toThrow(/timeout/i)
    expect(Date.now() - t0).toBeLessThan(2000)
  })
  test('le chiavi __proto__ e constructor restano dati, in andata e ritorno', async () => {
    const rt = sandbox()
    const tree = JSON.parse(JSON.stringify(rt.serialize(JSON.parse('{"__proto__":"x","constructor":"y","k":1}'))))
    const v = revive(tree) as Record<string, unknown>
    expect(Object.getPrototypeOf(v)).toBe(Object.prototype)
    expect(Object.keys(v).sort()).toEqual(['__proto__', 'constructor', 'k'])
    expect(v['__proto__']).toBe('x')
    const echo = (o: Record<string, unknown>) => Object.keys(o).sort()
    const h = revive(rt.serialize(echo)) as FnHandle
    expect(revive(JSON.parse(await rt.call(h.id, encodeArg([v]))))).toEqual(['__proto__', 'constructor', 'k'])
  })
})

describe('dipendenza da main-*.js', () => {
  test('staticImports: solo import ed export statici, non quelli dinamici', () => {
    expect(staticImports('import{a as s}from"./x-1.js";import"./y-2.js";export{b}from"./z-3.js";const l=()=>import("./main-1.js");')).toEqual(['./x-1.js', './y-2.js', './z-3.js'])
  })
  test('trova la catena statica verso main e ignora gli import dinamici', () => {
    const dir = resolve(__dirname, 'fixtures/main-static')
    expect(findMainDependency(dir, ['stats-S1.js', 'registry-S4.js'])).toEqual(['stats-S1.js', 'shared-S2.js', 'main-S3.js'])
    expect(findMainDependency(dir, ['registry-S4.js'])).toBeNull()
  })
  test('openGame fallisce subito, nominando il bundle, senza avviare il browser', async () => {
    await expect(openGame(resolve(__dirname, 'fixtures/main-static'))).rejects.toThrow(/stats-S1\.js → shared-S2\.js → main-S3\.js/)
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

describe('scelta dei bundle con i nomi reali (build mx0co102)', () => {
  const real = [
    'main-CUOIDW9v-mx0co102.js', 'modulepreload-polyfill-P2Xu9kJm-mx0co102.js', 'compat-lKMgL89Z-mx0co102.js', 'i18n-BhRUkmXW-mx0co102.js',
    'gfx-CjZm_HHV-mx0co102.js', 'preload-helper-CRzLMJPS-mx0co102.js', 'main-VF71m3Gc-mx0co102.js', 'moves-Wyadj86b-mx0co102.js',
    'assets-Cv81Nm0H-mx0co102.js', 'three-97uyoFhg.js', 'cosmetics-CwlF0lcE-mx0co102.js', 'registry-BU5_2ZVG-mx0co102.js',
    'machine-DyV54ihO-mx0co102.js', 'boss-ByNVyEXC-mx0co102.js', 'stats-C0y9V65K-mx0co102.js', 'training-C8RKjuO1-mx0co102.js',
    'dom-CPVjPs3Q-mx0co102.js', 'buildshare-B9EOVEWK-mx0co102.js', 'buildplan-DqYrfFL--mx0co102.js', 'expedition-BrrdzBJX-mx0co102.js',
    'menus-R5qbNpD--mx0co102.js', 'news-Dcl7iaHE-mx0co102.js', 'relay-DjdwtYok-mx0co102.js', 'expteam-BrwEleQJ-mx0co102.js',
    'services-CnNxrI1u-mx0co102.js', 'relay-B7UWr6Jq-mx0co102.js',
    // chunk delle lingue raggiunti dalle mappe glob, più nomi che non devono passare per "it-"
    'de-FP8cCCM_-mx0co102.js', 'de-9jOd5ifS-mx0co102.js', 'it-Xk_3-aB9-mx0co102.js', 'it-9jOd5ifS-mx0co102.js',
    'items-AbCdEf12-mx0co102.js', 'italic-Q1-mx0co102.js', 'edit-Zz-mx0co102.js', 'unit-Aa-mx0co102.js', 'it.json', 'it-x.js.map',
  ]
  test('sceglie i bundle di dati, mai i due main-*.js, e "it-" non cattura altri nomi', () => {
    expect(selectBundles(real)).toEqual([
      'stats-C0y9V65K-mx0co102.js', 'registry-BU5_2ZVG-mx0co102.js', 'machine-DyV54ihO-mx0co102.js', 'assets-Cv81Nm0H-mx0co102.js',
      'buildplan-DqYrfFL--mx0co102.js', 'moves-Wyadj86b-mx0co102.js', 'i18n-BhRUkmXW-mx0co102.js',
      'it-9jOd5ifS-mx0co102.js', 'it-Xk_3-aB9-mx0co102.js',
    ])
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
    expect(session.warnings).toEqual([])
    expect(await session.evaluate('globalThis.__MAIN_LOADED__ === true')).toBe(false)
    expect(session.requested.some(u => u.includes('main-'))).toBe(false)
    // la lingua è stata impostata prima dell'import
    expect(session.modules['i18n-Ab12.js']!.lang).toBe('it')
    expect(session.langKeys).toEqual(['pkb-lang'])
    // la rete esterna è bloccata
    expect(await session.evaluate('fetch("https://api.pokebonk.com/x").then(() => "ok", () => "bloccato")')).toBe('bloccato')
    expect(session.blocked.some(u => u.startsWith('https://api.pokebonk.com/'))).toBe(true)
  }, 90_000)

  test('i WebSocket verso l\'esterno non si aprono', async () => {
    const r = await session!.evaluate(`new Promise(r => { try { const ws = new WebSocket('wss://api.pokebonk.com/socket'); ws.onopen = () => r('aperto'); ws.onerror = ws.onclose = () => r('fallito') } catch (e) { r('fallito') } })`)
    expect(r).toBe('fallito')
    expect(session!.blocked.some(u => u.startsWith('wss://api.pokebonk.com/'))).toBe(true)
  }, 30_000)

  test('una funzione che non risponde va in timeout invece di bloccare', async () => {
    const h = await session!.evaluate(`(() => { const f = function hang() { return new Promise(() => {}) }; return globalThis.__bonk.serialize(f) })()`)
    const fn = revive(h) as FnHandle
    await expect(session!.call(fn, [], { timeoutMs: 200 })).rejects.toThrow(/timeout/i)
  }, 30_000)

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

  test('un import dinamico di main al caricamento: main non gira, errore e avviso chiari', async () => {
    const s2 = await openGame(resolve(__dirname, 'fixtures/main-dynamic'))
    try {
      expect(Object.keys(s2.errors)).toEqual(['moves-D1.js'])
      expect(s2.modules['stats-D3.js']).toEqual({ ok: 1 })
      expect(await s2.evaluate('globalThis.__MAIN_LOADED__ === true')).toBe(false)
      expect(s2.warnings.join('\n')).toMatch(/main-D2\.js.*bloccat.*dipende da main/s)
    } finally { await s2.close() }
  }, 90_000)

  test('loadModules restituisce le esportazioni e chiude il browser', async () => {
    const mods = await loadModules(dir)
    expect((mods['registry-Qw34.js']!.f as unknown[]).length).toBe(5)
  }, 90_000)
})

describe('file passati al costruttore delle mosse', () => {
  test('prima moves-*, poi gli altri, mai quelli che non si sono importati', () => {
    expect(buildMovesFiles(['stats-1.js', 'moves-2.js', 'registry-3.js', 'it-4.js'], { 'registry-3.js': 'x' }))
      .toEqual(['moves-2.js', 'stats-1.js', 'it-4.js'])
  })
})

describe.skipIf(!hasChromium)('mosse costruite dal gioco nel browser (fixture)', () => {
  test('costruisce le mosse, conta scarti, errori e valori persi; avvisa sui file di dati essenziali serviti vuoti', async () => {
    const s = await openGame(resolve(__dirname, 'fixtures/moves-builder'))
    try {
      expect(Object.keys(s.errors)).toEqual(['registry-B4.js'])
      const { built, warnings } = await s.buildGameMoves()
      expect(built).toMatchObject({ file: 'moves-B1.js', fn: 'b', failed: 1, skipped: 2 })
      expect(built!.moves.map(m => (m as { key: string }).key)).toEqual(['m-1', 'm-2', 'm-3', 'm-4', 'm-5', 'm-6', 'm-deep'])
      const all = warnings.join('\n')
      expect(all).toMatch(/1 chiamat[ae] al costruttore in errore/)
      expect(all).toMatch(/2 risultati senza key/)
      expect(all).toMatch(/1 oltre la profondità massima/)
      expect(all).toMatch(/essenzial.*pokemon\.json/)
      expect(all).not.toMatch(/essenzial.*sprites\.json/)
      expect(s.stubbed.sort()).toEqual(['pokemon.json', 'sprites.json'])
      expect(await s.evaluate('globalThis.__MAIN_LOADED__ === true')).toBe(false)
    } finally { await s.close() }
  }, 90_000)

  test('il runtime salta i bundle che non si importano invece di fermarsi', async () => {
    const s = await openGame(resolve(__dirname, 'fixtures/moves-builder'))
    try {
      const raw = await s.evaluate(`(${BUILD_MOVES_RUNTIME})(['registry-B4.js', 'moves-B1.js'], 5000)`) as string
      const out = JSON.parse(raw) as { file: string; warnings: string[] }
      expect(out.file).toBe('moves-B1.js')
      expect(out.warnings.join('\n')).toMatch(/registry-B4\.js/)
    } finally { await s.close() }
  }, 90_000)

  test('un load() del registro che non risponde va in timeout con un messaggio chiaro', async () => {
    const s = await openGame(resolve(__dirname, 'fixtures/moves-hang'))
    try {
      const t0 = Date.now()
      const { built, warnings } = await s.buildGameMoves({ timeoutMs: 300 })
      expect(built).toBeNull()
      expect(warnings.join('\n')).toMatch(/moves-H1\.js.*load\(\).*300 ms/)
      expect(Date.now() - t0).toBeLessThan(10_000)
    } finally { await s.close() }
  }, 90_000)
})

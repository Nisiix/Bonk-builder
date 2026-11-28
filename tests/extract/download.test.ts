import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  isAllowedUrl, assertAllowedUrl, parseVersion, versionFromAssets, parseIndexAssets, parseBundleRefs,
  downloadAssets, USER_AGENT, type FetchLike, buildIdFromAssets, versionFromBundles, parseDataRefs,
} from '../../scripts/extract/download'

const SITE = resolve(__dirname, 'fixtures/site')
const indexHtml = readFileSync(join(SITE, 'index.html'), 'utf8')

/** fetch finto che serve la cartella fixtures/site come se fosse https://pokebonk.com/. */
function fixtureFetch(calls: { url: string; ua?: string }[]): FetchLike {
  return async (url, init) => {
    calls.push({ url, ua: init?.headers?.['user-agent'] })
    const u = new URL(url)
    const file = u.pathname === '/' ? 'index.html' : u.pathname.slice(1)
    const p = join(SITE, file)
    if (!existsSync(p)) return { ok: false, status: 404, statusText: 'Not Found', text: async () => '' }
    return { ok: true, status: 200, statusText: 'OK', text: async () => readFileSync(p, 'utf8') }
  }
}

describe('lista degli URL consentiti', () => {
  test('consente la home e assets/', () => {
    expect(isAllowedUrl('https://pokebonk.com/')).toBe(true)
    expect(isAllowedUrl('https://pokebonk.com/assets/stats-abc.js')).toBe(true)
    expect(isAllowedUrl('https://pokebonk.com/assets/atlas.json')).toBe(true)
  })
  test('rifiuta tutto il resto', () => {
    for (const u of [
      'https://api.pokebonk.com/', 'https://api.pokebonk.com/assets/x.js', 'http://pokebonk.com/',
      'https://pokebonk.com/api/x', 'https://pokebonk.com/assets/../secret', 'https://evil.com/assets/x.js',
      'https://pokebonk.com.evil.com/assets/x.js', 'https://user:pw@pokebonk.com/', 'https://pokebonk.com:8443/',
      'https://www.pokebonk.com/', 'https://pokebonk.com/favicon.ico', 'not a url',
    ]) expect(isAllowedUrl(u), u).toBe(false)
  })
  test('assertAllowedUrl lancia, soprattutto per api.pokebonk.com', () => {
    expect(() => assertAllowedUrl('https://api.pokebonk.com/v1/session')).toThrow(/api\.pokebonk\.com/)
    expect(() => assertAllowedUrl('https://evil.com/')).toThrow(/non consentit/)
    expect(assertAllowedUrl('https://pokebonk.com/assets/a.js').pathname).toBe('/assets/a.js')
  })
})

describe('lettura di index.html', () => {
  test('ricava la versione', () => {
    expect(parseVersion(indexHtml)).toBe('v0.10.41')
    expect(parseVersion('<html>niente</html>')).toBeNull()
  })
  test('in mancanza di versione usa un hash stabile dei bundle', () => {
    const a = versionFromAssets(['https://pokebonk.com/assets/b.js', 'https://pokebonk.com/assets/a.js'])
    const b = versionFromAssets(['https://pokebonk.com/assets/a.js', 'https://pokebonk.com/assets/b.js'])
    expect(a).toBe(b); expect(a).toMatch(/^h-[0-9a-f]{12}$/)
    expect(versionFromAssets(['https://pokebonk.com/assets/c.js'])).not.toBe(a)
  })
  test('ricava gli script e i modulepreload, risolti in assoluto', () => {
    expect(parseIndexAssets(indexHtml).sort()).toEqual([
      'https://pokebonk.com/assets/main-AbCd1234.js',
      'https://pokebonk.com/assets/registry-Qw34.js',
      'https://pokebonk.com/assets/stats-Xy12_a-B.js',
      'https://www.googletagmanager.com/gtag/js?id=G-FAKE',
    ])
  })
  test('gestisce attributi in ordine diverso e apici singoli', () => {
    const html = `<link href='./assets/moves-1.js' rel='modulepreload'><script src=assets/x-2.js type=module></script>`
    expect(parseIndexAssets(html).sort()).toEqual(['https://pokebonk.com/assets/moves-1.js', 'https://pokebonk.com/assets/x-2.js'])
  })
})

describe('riferimenti dentro i bundle', () => {
  const base = 'https://pokebonk.com/assets/main-AbCd1234.js'
  test('import statici, dinamici, mapDeps di Vite', () => {
    const code = readFileSync(join(SITE, 'assets/main-AbCd1234.js'), 'utf8')
    expect(parseBundleRefs(code, base).sort()).toEqual([
      'https://pokebonk.com/assets/assets-Gh56.js',
      'https://pokebonk.com/assets/buildplan-Ij78.js',
      'https://pokebonk.com/assets/i18n-Ab12.js',
      'https://pokebonk.com/assets/it-Cd34.js',
      'https://pokebonk.com/assets/machine-Er56.js',
      'https://pokebonk.com/assets/moves-Kl90.js',
      'https://pokebonk.com/assets/registry-Qw34.js',
      'https://pokebonk.com/assets/stats-Xy12_a-B.js',
    ])
  })
  test('atlas.json relativo al file', () => {
    expect(parseBundleRefs('new URL("atlas.json",import.meta.url)', 'https://pokebonk.com/assets/shared-1.js'))
      .toEqual(['https://pokebonk.com/assets/atlas.json'])
    expect(parseBundleRefs('fetch("/assets/sprites/atlas.json")', base)).toEqual(['https://pokebonk.com/assets/sprites/atlas.json'])
  })
  test('export … from, import senza binding, ../', () => {
    expect(parseBundleRefs('export{a}from"./a-1.js";import"../assets/b-2.js";import  {c} from  \'./c-3.js\'', base).sort())
      .toEqual(['https://pokebonk.com/assets/a-1.js', 'https://pokebonk.com/assets/b-2.js', 'https://pokebonk.com/assets/c-3.js'])
  })
  test('ignora specificatori nudi, URL esterni, template e immagini', () => {
    expect(parseBundleRefs('import"vue";fetch("https://api.pokebonk.com/x.json");const t=`./${n}.js`;const i="./sprite.png"', base)).toEqual([])
  })
})

// Forma reale (ricognizione del 28/11/2026, main-CUOIDW9v-mx0co102.js): mappe di import.meta.glob di Vite
// le cui CHIAVI sono nomi di file sorgente (non esistono sul sito) e i cui valori importano i chunk veri.
const GLOB_MAPS = 'const a={"./de.json":()=>c(()=>import(`./de-FP8cCCM_-mx0co102.js`),[]),"./en.json":()=>c(()=>import(`./en-Q1w2E3r4-mx0co102.js`),[]),'
  + '"./zht.json":()=>c(()=>import(`./zht-Zz_9-yY8-mx0co102.js`),[])};'
  + 'const b={ "./de.json" :()=>c(()=>import(`./de-9jOd5ifS-mx0co102.js`),[]),"./it.json":()=>c(()=>import(`./it-Ab_C-d12-mx0co102.js`),[])};'

describe('mappe glob di Vite', () => {
  const base = 'https://pokebonk.com/assets/main-CUOIDW9v-mx0co102.js'
  test('le chiavi non sono riferimenti, i chunk importati con backtick sì', () => {
    const refs = parseBundleRefs(GLOB_MAPS, base)
    expect(refs.sort()).toEqual([
      'https://pokebonk.com/assets/de-9jOd5ifS-mx0co102.js',
      'https://pokebonk.com/assets/de-FP8cCCM_-mx0co102.js',
      'https://pokebonk.com/assets/en-Q1w2E3r4-mx0co102.js',
      'https://pokebonk.com/assets/it-Ab_C-d12-mx0co102.js',
      'https://pokebonk.com/assets/zht-Zz_9-yY8-mx0co102.js',
    ])
    expect(refs).not.toContain('https://pokebonk.com/assets/de.json')
  })
  test('import dinamico con template literal', () => {
    expect(parseBundleRefs('const m=()=>import(`./stats-C0y9V65K-mx0co102.js`)', base)).toEqual(['https://pokebonk.com/assets/stats-C0y9V65K-mx0co102.js'])
  })
  test('un percorso seguito da ":" in un ternario resta un riferimento', () => {
    expect(parseBundleRefs('const u=x?"./a-1.js":"./b-2.js";const v=y? `./c-3.json` : "./d-4.json"', base).sort()).toEqual([
      'https://pokebonk.com/assets/a-1.js', 'https://pokebonk.com/assets/b-2.js', 'https://pokebonk.com/assets/c-3.json', 'https://pokebonk.com/assets/d-4.json',
    ])
  })
  test('chiavi atlas e assets/ in un oggetto non sono riferimenti', () => {
    expect(parseBundleRefs('const m={"atlas.json":1, "assets/x-1.js" : 2, "/assets/y-2.json":3}', base)).toEqual([])
  })
})

/** fetch finto da una mappa URL → contenuto; il resto è 404 (o lo stato indicato). */
function mapFetch(files: Record<string, string>, calls: string[], status: Record<string, number> = {}): FetchLike {
  return async url => {
    calls.push(url)
    if (status[url]) return { ok: false, status: status[url]!, statusText: 'Errore', text: async () => '' }
    if (!(url in files)) return { ok: false, status: 404, statusText: 'Not Found', text: async () => '' }
    return { ok: true, status: 200, statusText: 'OK', text: async () => files[url]! }
  }
}

describe('downloadAssets sulla forma reale', () => {
  let root: string
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'bonk-dl-')) })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const A = 'https://pokebonk.com/assets/'
  const site = (): Record<string, string> => ({
    'https://pokebonk.com/': '<span>v0.10.41</span><script type="module" src="/assets/main-CUOIDW9v-mx0co102.js"></script>',
    [`${A}main-CUOIDW9v-mx0co102.js`]: GLOB_MAPS,
    [`${A}de-FP8cCCM_-mx0co102.js`]: 'export default {}',
    [`${A}de-9jOd5ifS-mx0co102.js`]: 'import"./gone-X1-mx0co102.js";export default {}',
    [`${A}en-Q1w2E3r4-mx0co102.js`]: 'export default {}',
    [`${A}zht-Zz_9-yY8-mx0co102.js`]: 'export default {}',
    [`${A}it-Ab_C-d12-mx0co102.js`]: 'export default {}',
  })

  test('non chiede /assets/de.json, scarica i chunk; un 404 interno è un avviso col bundle che lo cita', async () => {
    const calls: string[] = []
    const res = await downloadAssets({ fetch: mapFetch(site(), calls), cacheRoot: root, log: () => {} })
    expect(calls).not.toContain(`${A}de.json`)
    expect(calls).toContain(`${A}de-FP8cCCM_-mx0co102.js`)
    expect(readdirSync(join(res.dir, 'assets'))).toContain('it-Ab_C-d12-mx0co102.js')
    expect(res.warnings).toEqual([`404 su ${A}gone-X1-mx0co102.js (citato in ${A}de-9jOd5ifS-mx0co102.js): saltato`])
    // gli avvisi restano disponibili anche quando si riusa la cache
    const again = await downloadAssets({ fetch: mapFetch(site(), []), cacheRoot: root, log: () => {} })
    expect(again.warnings).toEqual(res.warnings)
  })

  test('un 404 su uno script di index.html resta fatale', async () => {
    const files = site(); delete files[`${A}main-CUOIDW9v-mx0co102.js`]
    await expect(downloadAssets({ fetch: mapFetch(files, []), cacheRoot: root, log: () => {} })).rejects.toThrow(/HTTP 404.*main-CUOIDW9v-mx0co102\.js/)
    expect(readdirSync(root)).toEqual([])
  })

  test('altri errori HTTP su un riferimento interno restano fatali', async () => {
    const calls: string[] = []
    await expect(downloadAssets({ fetch: mapFetch(site(), calls, { [`${A}gone-X1-mx0co102.js`]: 500 }), cacheRoot: root, log: () => {} }))
      .rejects.toThrow(/HTTP 500.*gone-X1-mx0co102\.js/)
  })
})

describe('downloadAssets', () => {
  let root: string
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'bonk-dl-')) })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test('scarica index e bundle seguendo gli import, con user-agent dichiarato', async () => {
    const calls: { url: string; ua?: string }[] = []
    const res = await downloadAssets({ fetch: fixtureFetch(calls), cacheRoot: root, log: () => {} })
    expect(res.version).toBe('v0.10.41')
    expect(res.dir).toBe(join(root, 'v0.10.41'))
    expect(readdirSync(join(res.dir, 'assets')).sort()).toEqual([
      'assets-Gh56.js', 'atlas.json', 'buildplan-Ij78.js', 'i18n-Ab12.js', 'it-Cd34.js', 'machine-Er56.js',
      'main-AbCd1234.js', 'moves-Kl90.js', 'registry-Qw34.js', 'shared-Zz99.js', 'stats-Xy12_a-B.js',
    ])
    expect(existsSync(join(res.dir, 'index.html'))).toBe(true)
    expect(calls.every(c => c.ua === USER_AGENT)).toBe(true)
    expect(USER_AGENT).toBe('BonkBuilder-extractor/1.0')
    expect(calls.every(c => isAllowedUrl(c.url))).toBe(true)
    expect(new Set(calls.map(c => c.url)).size).toBe(calls.length) // nessun file due volte
    expect(readdirSync(root)).toEqual(['v0.10.41']) // nessuna cartella temporanea rimasta
  })

  test('se .cache/<versione>/ esiste già non scarica nulla oltre a index.html', async () => {
    mkdirSync(join(root, 'v0.10.41', 'assets'), { recursive: true })
    const calls: { url: string }[] = []
    const res = await downloadAssets({ fetch: fixtureFetch(calls), cacheRoot: root, log: () => {} })
    expect(res).toEqual({ version: 'v0.10.41', dir: join(root, 'v0.10.41'), warnings: [] })
    expect(calls.map(c => c.url)).toEqual(['https://pokebonk.com/'])
  })

  test('un errore HTTP produce un messaggio chiaro e non lascia la cache a metà', async () => {
    const failing: FetchLike = async (url, init) => url.endsWith('machine-Er56.js')
      ? { ok: false, status: 403, statusText: 'Forbidden', text: async () => '' }
      : fixtureFetch([])(url, init)
    await expect(downloadAssets({ fetch: failing, cacheRoot: root, log: () => {} })).rejects.toThrow(/HTTP 403.*machine-Er56\.js/)
    expect(existsSync(join(root, 'v0.10.41'))).toBe(false)
  })

  test('non segue i redirect: richiede redirect manual e rifiuta ogni 3xx nominando Location', async () => {
    const inits: unknown[] = []
    const redirecting: FetchLike = async (url, init) => {
      inits.push(init)
      if (url === 'https://pokebonk.com/') {
        return { ok: false, status: 301, statusText: 'Moved Permanently', headers: { get: (h: string) => (h.toLowerCase() === 'location' ? 'https://www.pokebonk.com/' : null) }, text: async () => '' }
      }
      return fixtureFetch([])(url, init)
    }
    await expect(downloadAssets({ fetch: redirecting, cacheRoot: root, log: () => {} }))
      .rejects.toThrow(/redirect.*301.*https:\/\/pokebonk\.com\/.*https:\/\/www\.pokebonk\.com\//i)
    expect(inits[0]).toMatchObject({ redirect: 'manual' })
    expect(existsSync(join(root, 'v0.10.41'))).toBe(false)
  })

  test('un 3xx su un bundle (anche con ok vero) è un errore', async () => {
    const opaque: FetchLike = async (url, init) => url.endsWith('moves-Kl90.js')
      ? { ok: true, status: 302, statusText: 'Found', headers: { get: () => null }, text: async () => '' }
      : fixtureFetch([])(url, init)
    await expect(downloadAssets({ fetch: opaque, cacheRoot: root, log: () => {} })).rejects.toThrow(/redirect.*302.*moves-Kl90\.js.*\(nessuna Location\)/i)
  })

  test('un errore di rete produce un messaggio chiaro', async () => {
    const offline: FetchLike = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: new Error('getaddrinfo ENOTFOUND pokebonk.com') }) }
    await expect(downloadAssets({ fetch: offline, cacheRoot: root, log: () => {} })).rejects.toThrow(/pokebonk\.com.*ENOTFOUND/)
  })
})

describe('file JSON di /data/', () => {
  test('consentiti: JSON in /data/ e sottocartelle, anche con ?v=', () => {
    for (const u of [
      'https://pokebonk.com/data/pokemon.json', 'https://pokebonk.com/data/types.json?v=AbC_1-2',
      'https://pokebonk.com/data/i18n/it.json?v=x',
    ]) expect(isAllowedUrl(u), u).toBe(true)
  })
  test('rifiutati: altri host, risalite, altri tipi di file', () => {
    for (const u of [
      'https://api.pokebonk.com/data/pokemon.json', 'https://www.pokebonk.com/data/pokemon.json', 'http://pokebonk.com/data/pokemon.json',
      'https://pokebonk.com/data/../secret.json', 'https://pokebonk.com/data/%2e%2e/secret.json', 'https://pokebonk.com/data/a%2Fb.json',
      'https://pokebonk.com/data/x.js', 'https://pokebonk.com/data/', 'https://pokebonk.com/data/x.json/', 'https://pokebonk.com/database/x.json',
      'https://pokebonk.com/api/data/x.json',
      // "%" non è ammesso nei percorsi di /assets/ e /data/ (nessuna codifica che il server possa interpretare)
      'https://pokebonk.com/assets/a%20b.js', 'https://pokebonk.com/assets/x%2Fy.js', 'https://pokebonk.com/assets/%41.js',
      'https://pokebonk.com/data/%70okemon.json',
    ]) expect(isAllowedUrl(u), u).toBe(false)
  })
  test('parseDataRefs legge gli hash di versione dei file che servono', () => {
    const code = 'Qs={cries:`k1`,"data/abilities.json":`h-ab`,"data/i18n/it.json":`h_it`,"data/sprites.json":`h-sp`,"data/pokemon.json":`h1`}'
    expect([...parseDataRefs(code)]).toEqual([['pokemon.json', 'h1'], ['abilities.json', 'h-ab'], ['i18n/it.json', 'h_it']])
    expect([...parseDataRefs('const f="data/types.json"')]).toEqual([['types.json', null]])
    expect(parseDataRefs('nessuno').size).toBe(0)
  })
})

describe('versione del gioco', () => {
  test('parseVersion ignora commenti HTML e script', () => {
    expect(parseVersion('<!-- la v0.8.85 aveva un bug --><p>ciao</p>')).toBeNull()
    expect(parseVersion('<script>const old="v0.1.2"</script><span>v0.10.42</span>')).toBe('v0.10.42')
  })
  test('buildIdFromAssets: il suffisso comune dei bundle', () => {
    expect(buildIdFromAssets([
      'https://pokebonk.com/assets/main-AbC1-zz9yy8x7.js', 'https://pokebonk.com/assets/stats-Q_w-zz9yy8x7.js', 'https://pokebonk.com/assets/three-Abcdef12.js',
    ])).toBe('zz9yy8x7')
    expect(buildIdFromAssets(['https://pokebonk.com/assets/main-AbCd1234.js', 'https://pokebonk.com/assets/x-Qw34.js', 'https://pokebonk.com/assets/y-Zz99.js'])).toBeNull()
  })
  test('versionFromBundles: la voce del registro delle novità con la build corrente', () => {
    const news = '[{version:`1.2.4`,build:`zz9yy8x7`,date:`x`},{version:`1.2.3`,build:`aa1bb2cc`}]'
    expect(versionFromBundles(news, 'zz9yy8x7')).toBe('v1.2.4')
    expect(versionFromBundles(news, 'aa1bb2cc')).toBe('v1.2.3')
    expect(versionFromBundles(news, 'nope1234')).toBeNull()
  })
})

describe('downloadAssets con /data/ e versione dalla build', () => {
  let root: string
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'bonk-dl-')) })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const A = 'https://pokebonk.com/assets/', D = 'https://pokebonk.com/data/'
  const site = (): Record<string, string> => ({
    'https://pokebonk.com/': '<!-- nota sulla v0.1.0 --><script type="module" src="/assets/main-Ab1-zz9yy8x7.js"></script>',
    [`${A}main-Ab1-zz9yy8x7.js`]: 'import"./assets-Cd2-zz9yy8x7.js";import"./news-Ef3-zz9yy8x7.js"',
    [`${A}assets-Cd2-zz9yy8x7.js`]: 'const Q={"data/pokemon.json":`hp1`,"data/types.json":`ht2`,"data/sprites.json":`hs3`}',
    [`${A}news-Ef3-zz9yy8x7.js`]: 'export const n=[{version:`1.2.4`,build:`zz9yy8x7`}]',
    [`${D}pokemon.json?v=hp1`]: '[{"id":1}]',
  })

  test('cartella build-<id>, versione dal registro, file di /data/ con il loro hash; un 404 è un avviso', async () => {
    const calls: string[] = []
    const res = await downloadAssets({ fetch: mapFetch(site(), calls), cacheRoot: root, log: () => {} })
    expect(res.dir).toBe(join(root, 'build-zz9yy8x7'))
    expect(res.version).toBe('v1.2.4')
    expect(calls).toContain(`${D}pokemon.json?v=hp1`)
    expect(calls).toContain(`${D}types.json?v=ht2`)
    expect(calls.some(c => c.includes('sprites.json'))).toBe(false) // solo i file che servono
    expect(calls.every(c => isAllowedUrl(c))).toBe(true)
    expect(readFileSync(join(res.dir, 'data', 'pokemon.json'), 'utf8')).toBe('[{"id":1}]')
    expect(res.warnings).toEqual([`404 su ${D}types.json?v=ht2 (citato in ${A}assets-Cd2-zz9yy8x7.js): saltato`])
  })

  test('cache esistente: scarica solo i file di /data/ mancanti', async () => {
    const files = site(); files[`${D}types.json?v=ht2`] = '{"types":[]}'
    await downloadAssets({ fetch: mapFetch(files, []), cacheRoot: root, log: () => {} })
    rmSync(join(root, 'build-zz9yy8x7', 'data', 'types.json'))
    const calls: string[] = []
    const again = await downloadAssets({ fetch: mapFetch(files, calls), cacheRoot: root, log: () => {} })
    expect(calls).toEqual(['https://pokebonk.com/', `${D}types.json?v=ht2`])
    expect(again.version).toBe('v1.2.4')
    expect(existsSync(join(again.dir, 'data', 'types.json'))).toBe(true)
  })

  test('cache esistente: un file di /data/ già andato in 404 non si richiede più e l\'avviso non si duplica', async () => {
    const first = await downloadAssets({ fetch: mapFetch(site(), []), cacheRoot: root, log: () => {} })
    expect(first.warnings).toHaveLength(1)
    for (let i = 0; i < 2; i++) {
      const calls: string[] = []
      const again = await downloadAssets({ fetch: mapFetch(site(), calls), cacheRoot: root, log: () => {} })
      expect(calls).toEqual(['https://pokebonk.com/'])
      expect(again.warnings).toEqual(first.warnings)
    }
    expect(JSON.parse(readFileSync(join(first.dir, 'download-warnings.json'), 'utf8'))).toEqual(first.warnings)
  })

  test('la coda di download prende da /data/ solo i file di DATA_FILES', async () => {
    const files = site()
    files[`${A}main-Ab1-zz9yy8x7.js`] += ';const a="../data/pokemon.json",b="../data/sprites.json",c="../data/secret/x.json"'
    const calls: string[] = []
    await downloadAssets({ fetch: mapFetch(files, calls), cacheRoot: root, log: () => {} })
    expect(calls.some(c => c.includes('sprites.json') || c.includes('secret'))).toBe(false)
    expect(calls.filter(c => c.startsWith(`${D}pokemon.json`))).toHaveLength(1)
  })

  test('un JSON non valido in /data/ è fatale', async () => {
    const files = site(); files[`${D}pokemon.json?v=hp1`] = '<html>'
    await expect(downloadAssets({ fetch: mapFetch(files, []), cacheRoot: root, log: () => {} })).rejects.toThrow(/JSON non valido.*pokemon\.json/)
    expect(readdirSync(root)).toEqual([])
  })
})

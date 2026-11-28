import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  isAllowedUrl, assertAllowedUrl, parseVersion, versionFromAssets, parseIndexAssets, parseBundleRefs,
  downloadAssets, USER_AGENT, type FetchLike,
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
    expect(res).toEqual({ version: 'v0.10.41', dir: join(root, 'v0.10.41') })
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

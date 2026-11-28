/**
 * Scarica i file statici del gioco una sola volta per versione in .cache/<versione>/.
 * Solo https://pokebonk.com/, https://pokebonk.com/assets/ e i JSON statici di https://pokebonk.com/data/
 * (e di questi solo quelli di DATA_FILES, che il registro del gioco carica): qualsiasi altro URL
 * (in particolare api.pokebonk.com) fa lanciare un errore prima di qualunque richiesta.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const ORIGIN = 'https://pokebonk.com'
export const USER_AGENT = 'BonkBuilder-extractor/1.0'
const MAX_FILES = 500

export interface FetchResponseLike {
  ok: boolean; status: number; statusText?: string; type?: string
  headers?: { get(name: string): string | null }
  text(): Promise<string>
}
/** I redirect non vengono mai seguiti: si chiede `redirect: 'manual'` e ogni 3xx è un errore. */
export type FetchLike = (url: string, init?: { headers?: Record<string, string>; redirect?: 'manual' }) => Promise<FetchResponseLike>

/** File JSON statici in /data/: solo nomi semplici, eventualmente in sottocartelle (`i18n/it.json`). */
const DATA_PATH = /^\/data\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.json$/

export function isAllowedUrl(raw: string): boolean {
  let u: URL
  try { u = new URL(raw) } catch { return false }
  if (u.protocol !== 'https:' || u.hostname !== 'pokebonk.com' || u.port !== '') return false
  if (u.username || u.password) return false
  if (u.pathname === '/') return true
  // nessuna codifica percentuale nei percorsi: il server potrebbe decodificarla diversamente da noi
  if (u.pathname.includes('%')) return false
  return u.pathname.startsWith('/assets/') || DATA_PATH.test(u.pathname)
}

export function assertAllowedUrl(raw: string): URL {
  if (!isAllowedUrl(raw)) {
    throw new Error(`URL non consentito: ${raw}. L'estrattore scarica solo da ${ORIGIN}/, ${ORIGIN}/assets/ e i JSON di ${ORIGIN}/data/ (mai api.pokebonk.com).`)
  }
  return new URL(raw)
}

/** Versione mostrata nella pagina, per esempio `v0.10.41`. Commenti HTML e script non contano. */
export function parseVersion(html: string): string | null {
  const visible = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
  const m = /\bv(\d+\.\d+\.\d+)\b/.exec(visible)
  return m ? `v${m[1]}` : null
}

/**
 * Build di Vite comune ai nomi dei bundle (`main-CUOIDW9v-mx0co102.js` → `mx0co102`):
 * il suffisso che compare in almeno metà dei file.
 */
export function buildIdFromAssets(urls: string[]): string | null {
  const counts = new Map<string, number>()
  for (const u of urls) {
    const m = /-([a-z0-9]{6,12})\.js(?:\?|$)/.exec(u)
    if (m && /\d/.test(m[1]!)) counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1)
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0]
  return best && best[1] * 2 >= urls.length ? best[0] : null
}

/** Versione del gioco dal registro delle novità: la voce `{version:"0.10.42",build:"<build>"}` della build corrente. */
export function versionFromBundles(code: string, build: string): string | null {
  const q = '["\'`]'
  const esc = build.replace(/[^A-Za-z0-9]/g, '\\$&')
  const m = new RegExp(String.raw`\bversion\s*:\s*${q}(\d+\.\d+\.\d+)${q}\s*,\s*build\s*:\s*${q}${esc}${q}`).exec(code)
  return m ? `v${m[1]}` : null
}

/** File di /data/ che il registro del gioco carica e che servono all'estrazione. */
export const DATA_FILES = ['pokemon.json', 'types.json', 'learnsets.json', 'abilities.json', 'moves.json', 'items.json', 'i18n/it.json'] as const

/**
 * Hash di versione dei file di /data/ citati nei bundle (`{"data/pokemon.json":"<hash>"}`), solo per i
 * file di `DATA_FILES`. Un file citato senza hash ha valore null.
 */
export function parseDataRefs(code: string): Map<string, string | null> {
  const out = new Map<string, string | null>()
  for (const f of DATA_FILES) {
    const esc = f.replace(/[^A-Za-z0-9]/g, '\\$&')
    const m = new RegExp(String.raw`["'\`]data\/${esc}["'\`]\s*(?::\s*["'\`]([A-Za-z0-9_-]+)["'\`])?`).exec(code)
    if (m) out.set(f, m[1] ?? null)
  }
  return out
}

/** Ripiego quando la pagina non riporta la versione: hash stabile dei nomi dei bundle (che contengono l'hash di Vite). */
export function versionFromAssets(urls: string[]): string {
  const h = createHash('sha256').update([...urls].sort().join('\n')).digest('hex')
  return `h-${h.slice(0, 12)}`
}

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null
}

/** URL assoluti di `<script src>` e `<link rel="modulepreload" href>` in index.html. */
export function parseIndexAssets(html: string, base = `${ORIGIN}/`): string[] {
  const out = new Set<string>()
  for (const m of html.matchAll(/<script\b[^>]*>/gi)) {
    const src = attr(m[0], 'src')
    if (src) out.add(new URL(src, base).href)
  }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = attr(m[0], 'rel')
    const href = attr(m[0], 'href')
    if (href && rel && rel.toLowerCase().split(/\s+/).includes('modulepreload')) out.add(new URL(href, base).href)
  }
  return [...out]
}

/**
 * Riferimenti a file locali dentro un bundle: import/export relativi, import dinamici, l'elenco
 * `__vite__mapDeps` (percorsi `assets/...` relativi alla radice del sito) e i file `atlas.json`.
 */
export function parseBundleRefs(code: string, fileUrl: string): string[] {
  const out = new Set<string>()
  /**
   * Una stringa preceduta da `{` o `,` e seguita da `:` è la chiave di un oggetto (per esempio le mappe
   * di import.meta.glob di Vite, `{"./de.json": () => import(`./de-<hash>.js`)}`): è il nome del file
   * sorgente, che sul sito non esiste. Un `:` dopo `?` (ternario) invece lascia il riferimento.
   */
  const isObjectKey = (m: RegExpMatchArray) => {
    const before = code.slice(0, m.index!).trimEnd().slice(-1)
    const after = code.slice(m.index! + m[0].length).trimStart().charAt(0)
    return after === ':' && (before === '{' || before === ',')
  }
  const add = (m: RegExpMatchArray, base: string) => {
    if (isObjectKey(m)) return
    try { out.add(new URL(m[1]!, base).href) } catch { /* ignora */ }
  }
  const PATH = String.raw`[A-Za-z0-9._\/-]+`
  // './x.js', '../x.json', '/assets/x.js' (anche dentro template literal: import(`./x.js`))
  for (const m of code.matchAll(new RegExp(String.raw`["'\`]((?:\.{1,2}\/|\/assets\/)${PATH}\.(?:js|json))["'\`]`, 'g'))) add(m, fileUrl)
  // 'assets/x.js' (mapDeps di Vite, relativo alla radice)
  for (const m of code.matchAll(new RegExp(String.raw`["'\`](assets\/${PATH}\.(?:js|json))["'\`]`, 'g'))) add(m, `${ORIGIN}/`)
  // 'atlas.json' nudo, risolto rispetto al file
  for (const m of code.matchAll(/["'`]([A-Za-z0-9._-]*atlas[A-Za-z0-9._-]*\.json)["'`]/g)) add(m, fileUrl)
  return [...out]
}

/** Errore HTTP con lo stato, per distinguere i 404 sui riferimenti interni. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

const WARNINGS_FILE = 'download-warnings.json'

/** Percorso locale (relativo a .cache/<versione>/) di un URL consentito. */
function localPath(u: URL): string {
  if (u.pathname === '/') return 'index.html'
  const rel = decodeURIComponent(u.pathname.slice(1))
  if (!/^(assets|data)(\/[A-Za-z0-9._-]+)+$/.test(rel) || rel.split('/').some(s => s === '..' || s === '.')) {
    throw new Error(`Nome di file inatteso, non salvato: ${u.href}`)
  }
  return rel
}

export interface DownloadOptions {
  fetch?: FetchLike
  /** Cartella radice della cache (predefinita: ./.cache). */
  cacheRoot?: string
  log?: (msg: string) => void
}

export interface DownloadResult {
  version: string
  dir: string
  /** riferimenti interni ai bundle che hanno dato 404 e sono stati saltati (salvati anche nella cache) */
  warnings: string[]
}

export async function downloadAssets(opts: DownloadOptions = {}): Promise<DownloadResult> {
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init))
  const cacheRoot = resolve(opts.cacheRoot ?? '.cache')
  const log = opts.log ?? ((m: string) => console.log(m))

  const get = async (raw: string): Promise<string> => {
    const u = assertAllowedUrl(raw)
    let res: FetchResponseLike
    try {
      res = await doFetch(u.href, { headers: { 'user-agent': USER_AGENT }, redirect: 'manual' })
    } catch (e) {
      const cause = (e as { cause?: unknown }).cause
      const why = cause instanceof Error ? cause.message : String(cause ?? (e as Error).message ?? e)
      throw new Error(`Rete non raggiungibile scaricando ${u.href}: ${why}`)
    }
    if ((res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect') {
      const loc = res.headers?.get('location')
      throw new Error(`Redirect HTTP ${res.status} rifiutato: ${u.href} → ${loc ? new URL(loc, u.href).href : '(nessuna Location)'}. L'estrattore non segue i redirect.`)
    }
    if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''} scaricando ${u.href}`)
    return res.text()
  }

  const indexUrl = `${ORIGIN}/`
  const html = await get(indexUrl)
  const entry = parseIndexAssets(html).filter(u => {
    if (isAllowedUrl(u)) return true
    log(`  salto (fuori dalla lista consentita): ${u}`)
    return false
  })
  // La cartella della cache prende il nome dalla versione nella pagina, altrimenti dalla build di Vite.
  const pageVersion = parseVersion(html)
  const build = buildIdFromAssets(entry)
  const cacheKey = pageVersion ?? (build ? `build-${build}` : versionFromAssets(entry))
  const dir = join(cacheRoot, cacheKey)

  /** Avviso per un 404 su un file citato in un bundle (che può essere un falso positivo). Mai due volte lo stesso. */
  const skip404 = (e: unknown, url: string, from: string | null, warnings: string[]) => {
    if (!(e instanceof HttpError && e.status === 404 && from !== null)) throw e
    const w = `404 su ${url} (citato in ${from}): saltato`
    if (!warnings.includes(w)) warnings.push(w)
    log(`  avviso: ${w}`)
  }
  /** Un file di /data/ già registrato come 404 in questa cache non si richiede di nuovo. */
  const known404 = (warnings: string[], name: string) =>
    warnings.some(w => w.startsWith(`404 su ${ORIGIN}/data/${name}?`) || w.startsWith(`404 su ${ORIGIN}/data/${name} `))

  /**
   * Scarica in `root/data/` i file di DATA_FILES citati dai bundle in `root/assets/` e non ancora presenti,
   * con l'hash di versione che usa il gioco (`?v=<hash>`, altrimenti la build).
   */
  const fetchData = async (root: string, warnings: string[]): Promise<number> => {
    const assetsDir = join(root, 'assets')
    if (!existsSync(assetsDir)) return 0
    const refs = new Map<string, { hash: string | null; from: string }>()
    for (const f of readdirSync(assetsDir).filter(f => f.endsWith('.js')).sort()) {
      for (const [name, hash] of parseDataRefs(readFileSync(join(assetsDir, f), 'utf8'))) {
        const prev = refs.get(name)
        if (!prev || (prev.hash === null && hash !== null)) refs.set(name, { hash, from: `${ORIGIN}/assets/${f}` })
      }
    }
    let n = 0
    for (const [name, { hash, from }] of refs) {
      const target = join(root, 'data', name)
      if (existsSync(target) || known404(warnings, name)) continue
      const v = hash ?? build
      const url = `${ORIGIN}/data/${name}${v ? `?v=${encodeURIComponent(v)}` : ''}`
      let body: string
      try { body = await get(url) } catch (e) { skip404(e, url, from, warnings); continue }
      try { JSON.parse(body) } catch { throw new Error(`JSON non valido scaricando ${url}`) }
      const part = `${target}.partial-${process.pid}`
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(part, body)
      renameSync(part, target)
      log(`  /data/${name}`)
      n++
    }
    return n
  }

  /** Versione del gioco: quella della pagina, altrimenti quella del registro delle novità per la build corrente. */
  const resolveVersion = (root: string): string => {
    if (pageVersion) return pageVersion
    const assetsDir = join(root, 'assets')
    if (build && existsSync(assetsDir)) {
      for (const f of readdirSync(assetsDir).filter(f => f.endsWith('.js')).sort()) {
        const v = versionFromBundles(readFileSync(join(assetsDir, f), 'utf8'), build)
        if (v) return v
      }
    }
    return cacheKey
  }

  const readWarnings = (root: string): string[] => {
    try { return JSON.parse(readFileSync(join(root, WARNINGS_FILE), 'utf8')) as string[] } catch { return [] }
  }

  if (existsSync(dir)) {
    // cache di una versione precedente dell'estrattore: si scaricano solo i file di /data/ mancanti
    const warnings = readWarnings(dir)
    const before = warnings.length
    const n = await fetchData(dir, warnings)
    if (warnings.length !== before) writeFileSync(join(dir, WARNINGS_FILE), JSON.stringify(warnings, null, 2) + '\n')
    const version = resolveVersion(dir)
    log(n ? `Cache presente per ${version}: scaricati solo ${n} file di /data/ mancanti (${dir})` : `Cache presente per ${version}: nessun download (${dir})`)
    return { version, dir, warnings }
  }
  const warnings: string[] = []

  const tmp = `${dir}.partial-${process.pid}`
  rmSync(tmp, { recursive: true, force: true })
  let version: string
  try {
    const save = (u: URL, body: string) => {
      const p = join(tmp, localPath(u))
      mkdirSync(dirname(p), { recursive: true })
      writeFileSync(p, body)
    }
    save(new URL(indexUrl), html)

    // `from` è il bundle che cita il file; null per index.html e i suoi script/modulepreload
    const queue: { url: string; from: string | null }[] = entry.map(url => ({ url, from: null }))
    const seen = new Set(entry)
    while (queue.length) {
      if (seen.size > MAX_FILES) throw new Error(`Troppi file (> ${MAX_FILES}): interrotto per sicurezza`)
      const { url, from } = queue.shift()!
      const u = new URL(url)
      if (!/\.(js|json)$/.test(u.pathname)) continue
      let body: string
      try {
        body = await get(url)
      } catch (e) {
        // un riferimento trovato dentro un bundle può essere un falso positivo: 404 → avviso, il resto resta fatale
        skip404(e, url, from, warnings)
        continue
      }
      save(u, body)
      log(`  ${u.pathname}`)
      if (!u.pathname.endsWith('.js')) continue
      for (const ref of parseBundleRefs(body, url)) {
        if (seen.has(ref)) continue
        seen.add(ref)
        const dataName = new URL(ref).pathname.startsWith('/data/') ? new URL(ref).pathname.slice('/data/'.length) : null
        if (dataName !== null && !(DATA_FILES as readonly string[]).includes(dataName)) log(`  salto (file di /data/ non necessario): ${ref}`)
        else if (isAllowedUrl(ref)) queue.push({ url: ref, from: url })
        else log(`  salto (fuori dalla lista consentita): ${ref}`)
      }
    }
    await fetchData(tmp, warnings)
    version = resolveVersion(tmp)
    writeFileSync(join(tmp, WARNINGS_FILE), JSON.stringify(warnings, null, 2) + '\n')
    renameSync(tmp, dir)
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true })
    throw e
  }
  log(`Scaricata la versione ${version} in ${dir}${warnings.length ? ` (${warnings.length} riferimenti interni non trovati, saltati)` : ''}`)
  return { version, dir, warnings }
}

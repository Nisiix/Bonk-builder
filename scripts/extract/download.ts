/**
 * Scarica i file statici del gioco una sola volta per versione in .cache/<versione>/.
 * Solo https://pokebonk.com/ e https://pokebonk.com/assets/: qualsiasi altro URL (in particolare
 * api.pokebonk.com) fa lanciare un errore prima di qualunque richiesta.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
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

export function isAllowedUrl(raw: string): boolean {
  let u: URL
  try { u = new URL(raw) } catch { return false }
  if (u.protocol !== 'https:' || u.hostname !== 'pokebonk.com' || u.port !== '') return false
  if (u.username || u.password) return false
  return u.pathname === '/' || u.pathname.startsWith('/assets/')
}

export function assertAllowedUrl(raw: string): URL {
  if (!isAllowedUrl(raw)) {
    throw new Error(`URL non consentito: ${raw}. L'estrattore scarica solo da ${ORIGIN}/ e ${ORIGIN}/assets/ (mai api.pokebonk.com).`)
  }
  return new URL(raw)
}

/** Versione mostrata nella pagina, per esempio `v0.10.41`. */
export function parseVersion(html: string): string | null {
  const m = /\bv(\d+\.\d+\.\d+)\b/.exec(html)
  return m ? `v${m[1]}` : null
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
  if (!/^assets(\/[A-Za-z0-9._-]+)+$/.test(rel) || rel.split('/').some(s => s === '..' || s === '.')) {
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
  const version = parseVersion(html) ?? versionFromAssets(entry)
  const dir = join(cacheRoot, version)
  if (existsSync(dir)) {
    log(`Cache presente per ${version}: nessun download (${dir})`)
    let warnings: string[] = []
    try { warnings = JSON.parse(readFileSync(join(dir, WARNINGS_FILE), 'utf8')) as string[] } catch { /* nessun avviso salvato */ }
    return { version, dir, warnings }
  }
  const warnings: string[] = []

  const tmp = `${dir}.partial-${process.pid}`
  rmSync(tmp, { recursive: true, force: true })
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
        if (!(e instanceof HttpError && e.status === 404 && from !== null)) throw e
        const w = `404 su ${url} (citato in ${from}): saltato`
        warnings.push(w)
        log(`  avviso: ${w}`)
        continue
      }
      save(u, body)
      log(`  ${u.pathname}`)
      if (!u.pathname.endsWith('.js')) continue
      for (const ref of parseBundleRefs(body, url)) {
        if (seen.has(ref)) continue
        seen.add(ref)
        if (isAllowedUrl(ref)) queue.push({ url: ref, from: url })
        else log(`  salto (fuori dalla lista consentita): ${ref}`)
      }
    }
    writeFileSync(join(tmp, WARNINGS_FILE), JSON.stringify(warnings, null, 2) + '\n')
    renameSync(tmp, dir)
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true })
    throw e
  }
  log(`Scaricata la versione ${version} in ${dir}${warnings.length ? ` (${warnings.length} riferimenti interni non trovati, saltati)` : ''}`)
  return { version, dir, warnings }
}

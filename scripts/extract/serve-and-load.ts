/**
 * Carica i bundle del gioco in un Chromium headless, servendo .cache/<versione>/ da 127.0.0.1.
 * Importa solo i bundle di dati (mai main-*.js, che avvierebbe il gioco) e blocca ogni richiesta
 * che non vada al server locale. Le esportazioni tornano in Node serializzate; le funzioni
 * diventano FnHandle, che si possono chiamare nel browser finché la sessione è aperta.
 */
import { createServer } from 'node:http'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import type { AddressInfo } from 'node:net'
import { DATA_FILES } from './download'

export const CHROMIUM_PATH = '/opt/pw-browsers/chromium'

/** Prefissi dei bundle da importare, nell'ordine del brief. `main-` non c'è e non ci deve essere. */
export const BUNDLE_PREFIXES = ['stats', 'registry', 'machine', 'assets', 'buildplan', 'moves', 'i18n', 'it'] as const
const TAG = '$$bonk'

/** Riferimento a una funzione rimasta nel browser. */
export class FnHandle {
  constructor(readonly id: number, readonly name: string, readonly length: number) {}
}

/**
 * Codice eseguito nella pagina (JS puro, niente helper del transpiler). Definisce `globalThis.__bonk`:
 * - serialize(v): albero JSON con Map/Set/funzioni/numeri speciali etichettati, cicli → null;
 * - load(urls): importa i moduli e restituisce le esportazioni serializzate (stringa JSON);
 * - call(id, args): chiama una funzione registrata con argomenti ricostruiti.
 */
export const BROWSER_RUNTIME = String.raw`
(() => {
  if (globalThis.__bonk) return;
  const T = '$$bonk';
  const fns = [];
  const fnIds = new Map();
  const MAX_NODES = 2000000;
  // assegnazione come proprietà propria: "__proto__" resta un dato e non cambia il prototipo
  const put = (o, k, x) => { Object.defineProperty(o, k, { value: x, enumerable: true, writable: true, configurable: true }); };
  function ser(v, depth, stack, budget, maxDepth) {
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
    if (typeof v === 'number') return Number.isFinite(v) ? v : { [T]: 'num', v: String(v) };
    if (typeof v === 'undefined') return { [T]: 'undef' };
    if (typeof v === 'bigint') return { [T]: 'num', v: String(v) };
    if (typeof v === 'symbol') return { [T]: 'sym', v: String(v) };
    if (typeof v === 'function') {
      let id = fnIds.get(v);
      if (id === undefined) { id = fns.length; fns.push(v); fnIds.set(v, id); }
      let name = '', length = 0;
      try { name = String(v.name || ''); length = Number(v.length) || 0; } catch (e) {}
      return { [T]: 'fn', id, name, length };
    }
    if (stack.has(v)) return { [T]: 'cycle' };
    if (depth >= maxDepth) return { [T]: 'depth' };
    if (++budget.n > MAX_NODES) return { [T]: 'trunc' };
    if (typeof Node !== 'undefined' && v instanceof Node) return { [T]: 'dom' };
    const tag = Object.prototype.toString.call(v);
    if (tag === '[object Promise]') return { [T]: 'promise' };
    if (ArrayBuffer.isView(v) || tag === '[object ArrayBuffer]') return { [T]: 'bin' };
    if (tag === '[object Date]') return { [T]: 'date', v: String(v.getTime()) };
    stack.add(v);
    try {
      const d = depth + 1;
      if (Array.isArray(v)) return v.map(x => ser(x, d, stack, budget, maxDepth));
      if (tag === '[object Map]') return { [T]: 'map', v: [...v.entries()].map(([k, x]) => [ser(k, d, stack, budget, maxDepth), ser(x, d, stack, budget, maxDepth)]) };
      if (tag === '[object Set]') return { [T]: 'set', v: [...v].map(x => ser(x, d, stack, budget, maxDepth)) };
      const out = {};
      let keys = [];
      try { keys = Object.keys(v); } catch (e) {}
      for (const k of keys) {
        let x;
        try { x = v[k]; } catch (e) { put(out, k, { [T]: 'err' }); continue; }
        put(out, k, ser(x, d, stack, budget, maxDepth));
      }
      return out;
    } finally { stack.delete(v); }
  }
  function unser(v) {
    if (Array.isArray(v)) return v.map(unser);
    if (v === null || typeof v !== 'object') return v;
    const t = v[T];
    if (t === 'fn') return fns[v.id];
    if (t === 'map') return new Map(v.v.map(([k, x]) => [unser(k), unser(x)]));
    if (t === 'set') return new Set(v.v.map(unser));
    if (t === 'num') return Number(v.v);
    if (t === 'undef') return undefined;
    if (t !== undefined) return null;
    const out = {};
    for (const k of Object.keys(v)) put(out, k, unser(v[k]));
    return out;
  }
  const serialize = (v, maxDepth) => ser(v, 0, new Set(), { n: 0 }, maxDepth || 16);
  globalThis.__bonk = {
    fns,
    serialize,
    async load(urls) {
      const out = {}, errors = {};
      for (const u of urls) {
        try { out[u] = serialize(await import(u)); }
        catch (e) { errors[u] = String((e && e.stack) || e); }
      }
      return JSON.stringify({ out, errors });
    },
    // Le promesse che non si risolvono vanno in timeout. Un ciclo infinito sincrono non si può fermare da qui.
    async call(id, args, timeoutMs) {
      const f = fns[id];
      if (typeof f !== 'function') throw new Error('funzione ' + id + ' non registrata');
      const ms = timeoutMs || 5000;
      let timer;
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout dopo ' + ms + ' ms')), ms); });
      try {
        let r = f(...unser(args));
        if (r && typeof r.then === 'function') r = await Promise.race([r, timeout]);
        return JSON.stringify(serialize(r, 10));
      } finally { clearTimeout(timer); }
    },
  };
})();
`

/** Proprietà propria anche per "__proto__" (che con `o[k] = x` cambierebbe il prototipo). */
export const putOwn = (o: Record<string, unknown>, k: string, x: unknown) => {
  Object.defineProperty(o, k, { value: x, enumerable: true, writable: true, configurable: true })
}

/** Marcatori che indicano dati persi e vanno segnalati (i cicli sono normali e non contano). */
export const LOSSY_MARKERS = ['depth', 'trunc', 'err'] as const

/**
 * Ricostruisce in Node l'albero prodotto da `serialize` nel browser.
 * Se si passa `counts`, vi conta i marcatori di dati persi (depth, trunc, err).
 */
export function revive(v: unknown, counts?: Record<string, number>): unknown {
  const go = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(go)
    if (x === null || typeof x !== 'object') return x
    const o = x as Record<string, unknown>
    const tag = o[TAG]
    switch (tag) {
      case undefined: {
        const out: Record<string, unknown> = {}
        for (const k of Object.keys(o)) putOwn(out, k, go(o[k]))
        return out
      }
      case 'fn': return new FnHandle(o.id as number, o.name as string, o.length as number)
      case 'map': return new Map((o.v as [unknown, unknown][]).map(([k, y]) => [go(k), go(y)]))
      case 'set': return new Set((o.v as unknown[]).map(go))
      case 'num': return Number(o.v)
      case 'undef': return undefined
      default:
        if (counts && (LOSSY_MARKERS as readonly unknown[]).includes(tag)) counts[tag as string] = (counts[tag as string] ?? 0) + 1
        return null // cycle, depth, trunc, dom, promise, bin, date, sym, err
    }
  }
  return go(v)
}

/** Codifica in Node un valore da passare a `call`: l'inverso di `revive`. */
export function encodeArg(v: unknown): unknown {
  if (v instanceof FnHandle) return { [TAG]: 'fn', id: v.id }
  if (Array.isArray(v)) return v.map(encodeArg)
  if (v instanceof Map) return { [TAG]: 'map', v: [...v.entries()].map(([k, x]) => [encodeArg(k), encodeArg(x)]) }
  if (v instanceof Set) return { [TAG]: 'set', v: [...v].map(encodeArg) }
  if (v === undefined) return { [TAG]: 'undef' }
  if (typeof v === 'number' && !Number.isFinite(v)) return { [TAG]: 'num', v: String(v) }
  if (v === null || typeof v !== 'object') return v
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) putOwn(out, k, encodeArg(x))
  return out
}

/** Specificatori degli import/export statici (non quelli dinamici `import(...)`, che non girano al caricamento). */
export function staticImports(code: string): string[] {
  const out: string[] = []
  for (const m of code.matchAll(/\b(?:import|export)\b\s*(?:[^;"'`()]*?\bfrom\s*)?["'`]([^"'`]+)["'`]/g)) out.push(m[1]!)
  return out
}

const isMainBundle = (f: string) => /^main-[A-Za-z0-9_-]*\.js$/.test(f)

/**
 * Se uno dei bundle scelti dipende staticamente (anche indirettamente) da main-*.js,
 * restituisce la catena di file, per esempio ['stats-X.js', 'shared-Y.js', 'main-Z.js'].
 */
export function findMainDependency(dir: string, bundles: string[]): string[] | null {
  const assetsDir = join(dir, 'assets')
  const depsCache = new Map<string, string[]>()
  const deps = (f: string): string[] => {
    if (!depsCache.has(f)) {
      const p = join(assetsDir, f)
      const code = existsSync(p) ? readFileSync(p, 'utf8') : ''
      const names = staticImports(code)
        .filter(sp => /^(\.{1,2}\/|\/assets\/)/.test(sp))
        .map(sp => sp.split('?')[0]!.split('/').pop()!)
      depsCache.set(f, [...new Set(names)])
    }
    return depsCache.get(f)!
  }
  for (const start of bundles) {
    const prev = new Map<string, string | null>([[start, null]])
    const queue = [start]
    while (queue.length) {
      const f = queue.shift()!
      for (const d of deps(f)) {
        if (prev.has(d)) continue
        prev.set(d, f)
        if (isMainBundle(d)) {
          const chain = [d]
          for (let c = prev.get(d) ?? null; c !== null; c = prev.get(c) ?? null) chain.unshift(c)
          return chain
        }
        queue.push(d)
      }
    }
  }
  return null
}

/** Bundle da importare, scelti per prefisso del nome file. Non restituisce mai main-*.js. */
export function selectBundles(files: string[]): string[] {
  const out: string[] = []
  for (const p of BUNDLE_PREFIXES) {
    for (const f of [...new Set(files)].sort()) {
      if (new RegExp(`^${p}-[A-Za-z0-9_-]+\\.js$`).test(f) && !f.startsWith('main-')) out.push(f)
    }
  }
  return out
}

/** Chiavi di localStorage lette dal bundle i18n; preferisce quelle che parlano di lingua. */
export function findLangStorageKeys(code: string): string[] {
  const read = new Set<string>()
  for (const m of code.matchAll(/localStorage\s*\.\s*getItem\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) read.add(m[1]!)
  const langy = (s: string) => /lang|locale|idioma|lingua|i18n/i.test(s)
  const literals = new Set<string>()
  for (const m of code.matchAll(/["'`]([A-Za-z0-9_.:-]{2,40})["'`]/g)) if (langy(m[1]!)) literals.add(m[1]!)
  const preferred = [...read].filter(langy)
  if (preferred.length) return preferred
  // getItem con una costante: prendiamo i letterali "di lingua" del file
  if (/localStorage\s*\.\s*getItem\s*\(\s*[A-Za-z_$]/.test(code) && literals.size) return [...literals]
  return [...read]
}

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png',
}

export async function startStaticServer(root: string): Promise<{ origin: string; close(): Promise<void> }> {
  const base = resolve(root)
  const server = createServer((req, res) => {
    let pathname: string
    try { pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname) } catch { res.writeHead(400).end(); return }
    if (pathname === '/__blank') {
      res.writeHead(200, { 'content-type': MIME['.html']! }).end('<!doctype html><meta charset="utf-8"><title>blank</title>')
      return
    }
    const file = resolve(base, '.' + pathname)
    if (!file.startsWith(base + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' })
    res.end(readFileSync(file))
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>(ok => { server.closeAllConnections(); server.close(() => ok()) }),
  }
}

export interface GameSession {
  /** nome file → esportazioni (funzioni come FnHandle) */
  modules: Record<string, Record<string, unknown>>
  /** nome file → errore di import */
  errors: Record<string, string>
  /** richieste bloccate (fuori dal server locale, oppure main-*.js) */
  blocked: string[]
  /** richieste servite dal server locale */
  requested: string[]
  /** chiavi di localStorage impostate a 'it' */
  langKeys: string[]
  /** dati persi nella serializzazione, dipendenze da main bloccate e simili */
  warnings: string[]
  /** Chiama nel browser; rifiuta dopo `timeoutMs` (predefinito 5000) se la promessa non si risolve. */
  call(fn: FnHandle, args: unknown[], opts?: { timeoutMs?: number }): Promise<unknown>
  evaluate(expression: string): Promise<unknown>
  /**
   * Mosse costruite dal gioco (vedi BUILD_MOVES_RUNTIME): carica nel browser il registro dai JSON locali di
   * /data/ e chiama la funzione che costruisce una mossa per ogni mossa della Pokédex. `built` è null se
   * registro o costruttore non si trovano; `warnings` riporta import saltati, timeout, scarti e valori persi.
   */
  buildGameMoves(opts?: { timeoutMs?: number }): Promise<{ built: BuiltMoves | null; warnings: string[] }>
  /** file di /data/ chiesti dal registro e serviti vuoti perché non scaricati (sprite) */
  stubbed: string[]
  close(): Promise<void>
}

export interface BuiltMoves {
  file: string; fn: string; moves: unknown[]
  /** chiamate al costruttore che hanno lanciato un errore */
  failed: number
  /** risultati non oggetto o senza `key`, scartati */
  skipped: number
}

/** Bundle passati al costruttore delle mosse: prima moves-*, poi gli altri; mai quelli il cui import è fallito. */
export function buildMovesFiles(bundles: string[], errors: Record<string, string>): string[] {
  const ok = bundles.filter(f => !Object.hasOwn(errors, f))
  return [...ok.filter(f => f.startsWith('moves-')), ...ok.filter(f => !f.startsWith('moves-'))]
}

/**
 * Codice eseguito nella pagina. Nei bundle di dati cerca per forma il registro del gioco (oggetto con
 * `load()`, `byId` e `moves` come Map) e lo carica: il registro chiede i JSON di ./data/ al server locale.
 * Poi cerca una funzione esportata a un argomento che, dato l'id di una mossa della Pokédex, restituisce
 * una mossa con la stessa `key` e un `arch`, e la chiama per tutte le mosse. Import falliti e load() in
 * errore o in timeout vengono saltati e riportati in `warnings`.
 */
export const BUILD_MOVES_RUNTIME = String.raw`async (files, timeoutMs) => {
  const warnings = [];
  const ms = timeoutMs || 60000;
  const withTimeout = (p, what) => {
    let t;
    const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(what + ' non ha risposto entro ' + ms + ' ms')), ms); });
    return Promise.race([p, timeout]).finally(() => clearTimeout(t));
  };
  const msg = e => String((e && e.message) || e).split(String.fromCharCode(10))[0];
  for (const f of files) {
    let mod;
    try { mod = await import('/assets/' + f); }
    catch (e) { warnings.push('import di ' + f + ' fallito, saltato: ' + msg(e)); continue; }
    const regs = Object.values(mod).filter(v => v && typeof v === 'object' && typeof v.load === 'function'
      && v.byId instanceof Map && v.moves instanceof Map);
    for (const reg of regs) {
      if (!reg.moves.size) {
        try { await withTimeout(Promise.resolve().then(() => reg.load()), 'registro in ' + f + ': load()'); }
        catch (e) { warnings.push(msg(e)); continue; }
      }
      const sample = [...reg.moves.values()].slice(0, 40);
      for (const [name, fn] of Object.entries(mod)) {
        if (typeof fn !== 'function' || fn.length !== 1) continue;
        let hits = 0;
        for (const m of sample) {
          try { const r = fn(m.id); if (r && typeof r === 'object' && r.key === m.key && typeof r.arch === 'string') hits++; } catch (e) {}
        }
        if (hits < 5) continue;
        const moves = []; let failed = 0, skipped = 0;
        for (const m of reg.moves.values()) {
          try {
            const r = fn(m.id);
            if (r && typeof r === 'object' && typeof r.key === 'string') moves.push(r); else skipped++;
          } catch (e) { failed++; }
        }
        return JSON.stringify({ file: f, fn: name, failed, skipped, warnings, moves: globalThis.__bonk.serialize(moves, 6) });
      }
    }
  }
  return JSON.stringify({ file: null, warnings });
}`

export interface OpenOptions { executablePath?: string; log?: (m: string) => void }

/** Apre il browser sulla cartella `dir` (che contiene `assets/`) e importa i bundle di dati. */
export async function openGame(dir: string, opts: OpenOptions = {}): Promise<GameSession> {
  const log = opts.log ?? (() => {})
  const assetsDir = join(dir, 'assets')
  if (!existsSync(assetsDir)) throw new Error(`Cartella dei bundle mancante: ${assetsDir}`)
  const files = readdirSync(assetsDir)
  const bundles = selectBundles(files)
  if (!bundles.length) throw new Error(`Nessun bundle di dati (${BUNDLE_PREFIXES.join(', ')}) in ${assetsDir}`)
  const i18n = bundles.find(f => f.startsWith('i18n-'))
  const langKeys = i18n ? findLangStorageKeys(readFileSync(join(assetsDir, i18n), 'utf8')) : []
  if (!langKeys.length) log('Attenzione: chiave della lingua non trovata nel bundle i18n; i testi potrebbero restare in spagnolo')
  const mainChain = findMainDependency(dir, bundles)
  if (mainChain) {
    throw new Error(`Il bundle di dati ${mainChain[0]} dipende da main-*.js (${mainChain.join(' → ')}). `
      + 'main-*.js non viene mai eseguito perché avvierebbe il gioco, quindi questi dati non si possono caricare così: '
      + 'serve una strategia diversa (non un problema dei detector).')
  }

  const { chromium } = await import('playwright')
  const server = await startStaticServer(dir)
  const executablePath = opts.executablePath ?? (existsSync(CHROMIUM_PATH) ? CHROMIUM_PATH : undefined)
  // Secondo livello di difesa: nessun nome host si risolve, tranne il server locale.
  const browser = await chromium.launch({
    headless: true, executablePath,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  const close = async () => { await browser.close().catch(() => {}); await server.close() }
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(60_000)
    const blocked: string[] = [], requested: string[] = [], stubbed: string[] = []
    await context.route('**/*', async route => {
      const url = route.request().url()
      const local = url.startsWith(server.origin + '/')
      if (!local || /\/assets\/main-[^/]*\.js(\?|$)/.test(url)) { blocked.push(url); await route.abort('blockedbyclient'); return }
      // JSON di /data/ che il registro chiede ma che non servono e non sono stati scaricati (sprite): oggetto
      // vuoto servito in locale, senza rete, così il caricamento del registro non si blocca sui tentativi.
      const dataRel = /^\/data\/([A-Za-z0-9_\/-]+\.json)$/.exec(new URL(url).pathname)?.[1]
      if (dataRel && !existsSync(join(dir, 'data', dataRel))) {
        if (!stubbed.includes(dataRel)) stubbed.push(dataRel)
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
        return
      }
      requested.push(url)
      await route.continue()
    })
    // context.route non intercetta i WebSocket: si chiudono tutti, senza mai collegarsi al server.
    await context.routeWebSocket(/.*/, ws => { blocked.push(ws.url()); ws.close() })
    await page.addInitScript({ content: BROWSER_RUNTIME })
    await page.goto(`${server.origin}/__blank`)
    await page.evaluate(keys => { for (const k of keys) localStorage.setItem(k, 'it') }, langKeys)

    const urls = bundles.map(f => `/assets/${f}`)
    const raw = await page.evaluate(u => (globalThis as unknown as { __bonk: { load(u: string[]): Promise<string> } }).__bonk.load(u), urls)
    const parsed = JSON.parse(raw) as { out: Record<string, unknown>; errors: Record<string, string> }
    const name = (u: string) => u.replace(/^\/assets\//, '')
    const modules: GameSession['modules'] = {}
    const warnings: string[] = []
    const LABEL: Record<string, string> = { depth: 'oltre la profondità massima', trunc: 'oltre il limite di nodi', err: 'getter in errore' }
    for (const [u, tree] of Object.entries(parsed.out)) {
      const counts: Record<string, number> = {}
      modules[name(u)] = revive(tree, counts) as Record<string, unknown>
      const lost = Object.entries(counts).map(([k, n]) => `${n} ${LABEL[k] ?? k}`)
      if (lost.length) warnings.push(`${name(u)}: valori persi nella serializzazione (diventati null): ${lost.join(', ')}`)
    }
    const errors: GameSession['errors'] = {}
    for (const [u, e] of Object.entries(parsed.errors)) errors[name(u)] = e
    const blockedMain = blocked.filter(u => /\/assets\/main-[^/]*\.js(\?|$)/.test(u))
    if (Object.keys(errors).length && blockedMain.length) {
      warnings.push(`Import falliti (${Object.keys(errors).join(', ')}) mentre ${blockedMain.join(', ')} veniva bloccato: `
        + 'un bundle di dati dipende da main, che non viene mai eseguito. I dati mancanti non sono un problema dei detector.')
    }

    return {
      modules, errors, blocked, requested, langKeys, warnings, close,
      async call(fn, args, callOpts) {
        const ms = callOpts?.timeoutMs ?? 5000
        const out = await page.evaluate(
          ([id, a, t]) => (globalThis as unknown as { __bonk: { call(i: number, a: unknown, t: number): Promise<string> } }).__bonk.call(id, a, t),
          [fn.id, encodeArg(args), ms] as const,
        )
        return revive(JSON.parse(out))
      },
      evaluate: expression => page.evaluate(expression),
      stubbed,
      async buildGameMoves(buildOpts) {
        const ms = buildOpts?.timeoutMs ?? 60_000
        const files = buildMovesFiles(bundles, errors)
        const stubbedBefore = stubbed.length
        // Il load() ha già il suo timeout nella pagina; questo copre il resto (per esempio un costruttore che non risponde).
        const total = ms * 2 + 30_000
        let timer: NodeJS.Timeout | undefined
        const raw = await Promise.race([
          page.evaluate(([code, f, t]) => (0, eval)(code)(f, t) as Promise<string>, [BUILD_MOVES_RUNTIME, files, ms] as const),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`costruzione delle mosse: nessuna risposta dal browser entro ${total} ms`)), total) }),
        ]).finally(() => clearTimeout(timer))
        const parsed = JSON.parse(raw) as { file: string | null; fn?: string; failed?: number; skipped?: number; warnings: string[]; moves?: unknown }
        const out = [...parsed.warnings]
        const essential = stubbed.slice(stubbedBefore).filter(f => (DATA_FILES as readonly string[]).includes(f))
        if (essential.length) {
          out.push(`ATTENZIONE: file di dati essenziali assenti dalla cache e serviti vuoti al registro: ${essential.join(', ')}; le mosse costruite possono essere incomplete`)
        }
        if (!parsed.file) return { built: null, warnings: out }
        const counts: Record<string, number> = {}
        const moves = revive(parsed.moves, counts) as unknown[]
        const lost = Object.entries(counts).map(([k, n]) => `${n} ${LABEL[k] ?? k}`)
        if (lost.length) out.push(`mosse costruite: valori persi nella serializzazione (diventati null): ${lost.join(', ')}`)
        if (parsed.failed) out.push(`mosse costruite: ${parsed.failed} chiamate al costruttore in errore (mosse mancanti)`)
        if (parsed.skipped) out.push(`mosse costruite: ${parsed.skipped} risultati senza key o non oggetto, scartati`)
        return { built: { file: parsed.file, fn: parsed.fn!, failed: parsed.failed ?? 0, skipped: parsed.skipped ?? 0, moves }, warnings: out }
      },
    }
  } catch (e) {
    await close()
    throw e
  }
}

/** Nome file → esportazioni. Chiude subito il browser: le FnHandle restituite non sono più chiamabili. */
export async function loadModules(dir: string): Promise<Record<string, Record<string, unknown>>> {
  const s = await openGame(dir)
  try { return s.modules } finally { await s.close() }
}

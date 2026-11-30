/**
 * Ricalcolo completo della classifica, a passi e riprendibile, su Windows, macOS e Linux.
 *
 *   npm run rankings:full -- [analysis-extra.json] [--procs N] [--work dir] [--chunks 5] [--top2 N | --all] [--detach]
 *
 * Per ogni livello di difficoltà: `rankings.ts` a blocchi di mappe (una parte per blocco), poi --merge in
 * data/rankings.json (il livello 0 apre il file, gli altri si uniscono a quello) e --fill. Ogni passo finito
 * lascia il suo file nella cartella di lavoro (predefinita .cache/rankings-run), quindi rilanciare lo stesso
 * comando riprende dal primo passo mancante. Il registro è <work>/run.log, e finisce con «ALL DONE» o «ABORT».
 * --detach avvia il calcolo staccato dal terminale e torna subito. --top2 passa a rankings.ts quanti Pokémon per lista
 * vanno alla ricerca completa; --all la fa per tutti (ordine preciso di tutta la classifica, molto più lento).
 * Predefiniti: .cache/analysis-extra.json, processi = CPU − 1.
 */
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const RANKINGS = join(ROOT, 'scripts/analysis/rankings.ts')
const OUT = join(ROOT, 'data/rankings.json')
const OUT_META = join(ROOT, 'data/rankings-meta.json')

interface Opts { extra: string; procs: number; work: string; chunks: number; detach: boolean; top2?: number }

/** --all: ricerca completa per ogni Pokémon (più di quanti ce ne sono in una lista). */
export const ALL_TOP2 = 10000

export function parseOpts(argv: string[]): Opts {
  const o: Opts = { extra: '.cache/analysis-extra.json', procs: Math.max(1, availableParallelism() - 1), work: '.cache/rankings-run', chunks: 5, detach: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    const num = (v: string | undefined) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new Error(`${a}: numero non valido «${v ?? ''}»`); return n }
    if (a === '--procs') o.procs = num(argv[++i])
    else if (a === '--chunks') o.chunks = num(argv[++i])
    else if (a === '--work') { o.work = argv[++i] ?? ''; if (!o.work) throw new Error('--work: manca la cartella') }
    else if (a === '--detach') o.detach = true
    else if (a === '--top2') o.top2 = num(argv[++i])
    else if (a === '--all') o.top2 = ALL_TOP2
    else if (a.startsWith('--')) throw new Error(`opzione sconosciuta ${a}`)
    else o.extra = a
  }
  return o
}

/** Divide le mappe in `n` blocchi contigui il più possibile uguali. */
export function chunk<T>(xs: T[], n: number): T[][] {
  const k = Math.min(n, xs.length)
  return Array.from({ length: k }, (_, i) => xs.slice(Math.floor(i * xs.length / k), Math.floor((i + 1) * xs.length / k)))
}

function main() {
  const o = parseOpts(process.argv.slice(2))
  const work = resolve(ROOT, o.work)
  mkdirSync(work, { recursive: true })
  const logFile = join(work, 'run.log')
  if (o.detach) {
    const args = process.argv.slice(2).filter(a => a !== '--detach')
    const fd = openSync(join(work, 'driver.out'), 'a')
    const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), ...args], { cwd: ROOT, detached: true, stdio: ['ignore', fd, fd], windowsHide: true })
    child.unref()
    console.log(`avviato staccato (pid ${child.pid}), ${o.procs} processi; registro: ${logFile}`)
    return
  }
  const log = (s: string) => { const line = `${new Date().toISOString()} ${s}\n`; appendFileSync(logFile, line); process.stdout.write(line) }
  const extra = resolve(ROOT, o.extra)
  if (!existsSync(extra)) { log(`ABORT manca ${extra}`); process.exit(1) }
  const data = JSON.parse(readFileSync(join(ROOT, 'data/game-data.json'), 'utf8')) as { version?: string; maps?: { key: string }[]; difficulties?: { tier: number }[] }
  const maps = (data.maps ?? []).map(m => m.key)
  const tiers = data.difficulties?.length ? data.difficulties.map(d => d.tier) : [0]
  const blocks = chunk(maps, o.chunks)
  log(`=== rankings:full dati ${data.version ?? '?'}, ${o.procs} processi, livelli ${tiers.join(',')}, ${blocks.length} blocchi di mappe${o.top2 ? `, ricerca completa per ${o.top2 >= ALL_TOP2 ? 'tutti' : `i primi ${o.top2}`}` : ''} ===`)

  const step = (name: string, args: string[]) => {
    log(`start ${name}`)
    const t = Date.now()
    const fd = openSync(join(work, `step-${name}.log`), 'w')
    const r = spawnSyncNode([...process.execArgv, RANKINGS, ...args], fd)
    log(`end ${name} rc=${r} ${Math.round((Date.now() - t) / 1000)}s`)
    if (r !== 0) { log('ABORT'); process.exit(1) }
  }

  for (const T of tiers) {
    const parts = blocks.map((ms, i) => {
      const part = join(work, `rank-t${T}-${i}.json`)
      if (!existsSync(part)) step(`t${T}-${i}`, [extra, String(o.procs), '--tier', String(T), '--map', ms.join(','), ...(o.top2 ? ['--top2', String(o.top2)] : []), '--out', part])
      return part
    })
    const done = join(work, `done-fill${T}`)
    if (existsSync(done)) continue
    step(`merge${T}`, ['--merge', ...(T === tiers[0] ? [] : [OUT]), ...parts, '--out', OUT])
    // con la ricerca completa per tutti non manca nessuno: il --fill rifarebbe ricerche già fatte
    if (!(o.top2 && o.top2 >= ALL_TOP2)) step(`fill${T}`, ['--fill', OUT, String(o.procs), '--tier', String(T), '--k', '10', '--out', OUT])
    copyFileSync(OUT, join(work, `rank-after-t${T}.json`))
    if (existsSync(OUT_META)) copyFileSync(OUT_META, join(work, `rank-after-t${T}-meta.json`))
    writeFileSync(done, '')
  }
  log('ALL DONE')
}

/** Lancia node con gli stessi loader (tsx) e aspetta la fine, senza shell: identico su Windows. */
function spawnSyncNode(args: string[], fd: number): number {
  const r = spawnSync(process.execPath, args, { cwd: ROOT, stdio: ['ignore', fd, fd], windowsHide: true })
  closeSync(fd)
  return r.status ?? 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()

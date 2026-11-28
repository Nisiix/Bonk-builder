/**
 * Casi golden: esegue nel browser la funzione statistiche e il risolutore di fusioni originali
 * del gioco e ne registra i risultati, per confrontarli con il motore nei test.
 */
import type { GameData, Mon, MoveClass } from '../../src/engine/types'
import {
  statsCallArgs, looksLikeStatBlock, classCases, classCallArgs, fusionCallArgs, fusionResultKey, FAKE_MON, isObj,
} from './detectors'
import type { FnHandle } from './serve-and-load'
import type { Extraction, FnRef } from './extract'

export type Caller = (fn: FnHandle, args: unknown[]) => Promise<unknown>
export interface StatsGoldenCase { mon: Mon; level: number; out: Record<string, number>; cls?: MoveClass | null }
export interface FusionGoldenCase { a: string; b: string; fusionKey: string }

export const GOLDEN_LEVELS = [0, 10, 25, 40] as const
const byKey = <T extends { key: string }>(xs: T[]) => [...xs].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))

/** n Pokémon distribuiti uniformemente nell'elenco ordinato per chiave. */
export function pickGoldenMons(mons: Mon[], n = 30): Mon[] {
  const s = byKey(mons)
  if (s.length <= n) return s
  return Array.from({ length: n }, (_, i) => s[Math.round((i * (s.length - 1)) / (n - 1))]!)
}

/** Generatore pseudo-casuale fisso (LCG), per scelte riproducibili. */
function lcg(seed: number) {
  let x = seed >>> 0
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 2 ** 32 }
}

/**
 * n coppie di mosse: metà dalle fusioni firma, il resto coppie qualsiasi in ordine riproducibile.
 * Lancia un errore se non se ne ottengono almeno `min` (il brief chiede ≥ 40 casi).
 */
export function pickFusionPairs(data: GameData, n = 40, min = n): [string, string][] {
  const out: [string, string][] = []
  const used = new Set<string>()
  const push = (a: string, b: string) => {
    const id = [a, b].sort().join('+')
    if (a === b || used.has(id) || out.length >= n) return
    used.add(id); out.push([a, b])
  }
  const sigs = byKey(data.fusions).filter(f => f.kind === 'signature' && f.moves)
  const half = Math.floor(n / 2)
  const take = Math.min(half, sigs.length)
  for (let i = 0; i < take; i++) {
    const f = sigs[take === sigs.length ? i : Math.round((i * (sigs.length - 1)) / Math.max(1, take - 1))]!
    push(f.moves![0], f.moves![1])
  }
  const keys = byKey(data.moves).map(m => m.key)
  const all: [string, string][] = []
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) all.push([keys[i]!, keys[j]!])
  const rnd = lcg(0x2545f491)
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [all[i], all[j]] = [all[j]!, all[i]!] }
  for (const [a, b] of all) push(a, b)
  if (out.length < min) throw new Error(`Golden: solo ${out.length} coppie di mosse disponibili, ne servono almeno ${min}`)
  return out
}

type Log = (m: string) => void

/** Una probe che fallisce viene saltata; se è andata in timeout lo si dice, con file e percorso. */
async function tryCall(call: Caller, ref: FnRef, args: unknown[], log: Log): Promise<{ ok: true; v: unknown } | { ok: false }> {
  try { return { ok: true, v: await call(ref.fn, args) } } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (/timeout/i.test(msg)) log(`Probe saltata: ${ref.file}:${ref.path} (${ref.fn.name || 'anonima'}) non ha risposto (${msg})`)
    return { ok: false }
  }
}

/** Prima le funzioni dei bundle indicati, poi le altre. */
const ordered = (refs: FnRef[], prefix: string) => [...refs.filter(r => r.file.startsWith(prefix)), ...refs.filter(r => !r.file.startsWith(prefix))]

export async function findStatsFn(call: Caller, refs: FnRef[], mon: unknown, log: Log = console.warn): Promise<{ ref: FnRef; form: number } | null> {
  for (const ref of ordered(refs, 'stats-')) {
    const forms = statsCallArgs(mon, 10)
    for (let form = 0; form < forms.length; form++) {
      const r = await tryCall(call, ref, forms[form]!, log)
      if (r.ok && looksLikeStatBlock(r.v)) return { ref, form }
    }
  }
  return null
}

export async function findClassFn(call: Caller, refs: FnRef[], mon: unknown, log: Log = console.warn): Promise<{ ref: FnRef; form: number } | null> {
  for (const ref of ordered(refs, 'stats-')) {
    forms: for (let form = 0; form < classCallArgs(mon).length; form++) {
      for (const c of classCases(mon)) {
        const r = await tryCall(call, ref, classCallArgs(c.mon)[form]!, log)
        if (!r.ok || r.v !== c.expect) continue forms
      }
      return { ref, form }
    }
  }
  return null
}

export async function findFusionResolver(
  call: Caller, refs: FnRef[], sample: { a: string; b: string; moveA?: unknown; moveB?: unknown; expectKey: string }, log: Log = console.warn,
): Promise<{ ref: FnRef; form: number } | null> {
  for (const ref of ordered(refs, 'machine-')) {
    const forms = fusionCallArgs(sample)
    for (let form = 0; form < forms.length; form++) {
      const r = await tryCall(call, ref, forms[form]!, log)
      if (r.ok && fusionResultKey(r.v) === sample.expectKey) return { ref, form }
    }
  }
  return null
}

const numericOnly = (out: unknown): Record<string, number> => {
  const r: Record<string, number> = {}
  if (isObj(out)) for (const [k, v] of Object.entries(out)) if (typeof v === 'number' && Number.isFinite(v)) r[k] = v
  return r
}

export interface GoldenOptions {
  /** casi statistiche minimi (brief: ≥ 30) */
  minStats?: number
  /** coppie di fusione da generare e minimo richiesto (brief: ≥ 40) */
  minFusion?: number
  log?: Log
}

export async function generateGolden(call: Caller, ex: Extraction, opts: GoldenOptions = {}): Promise<{ stats: StatsGoldenCase[]; fusion: FusionGoldenCase[] }> {
  const minStats = opts.minStats ?? 30
  const minFusion = opts.minFusion ?? 40
  const log = opts.log ?? console.warn
  const mons = pickGoldenMons(ex.data.mons)
  const rawOf = (m: Mon) => ex.raw.mons.get(m.key) ?? m
  const sampleMon = mons[0] ? rawOf(mons[0]) : FAKE_MON

  const statsFn = await findStatsFn(call, ex.functions, sampleMon, log)
  if (!statsFn) throw new Error('Golden: funzione delle statistiche non trovata nei bundle (attesa in stats-*.js)')
  const classFn = await findClassFn(call, ex.functions, sampleMon, log)
  if (!classFn) log('Golden: funzione della classe (physical/special/null) non trovata: i casi non avranno "cls"')

  const stats: StatsGoldenCase[] = []
  for (const mon of mons) {
    const raw = rawOf(mon)
    const cls = classFn ? ((await call(classFn.ref.fn, classCallArgs(raw)[classFn.form]!)) as MoveClass | null) : undefined
    for (const level of GOLDEN_LEVELS) {
      const out = numericOnly(await call(statsFn.ref.fn, statsCallArgs(raw, level)[statsFn.form]!))
      stats.push(cls === undefined ? { mon, level, out } : { mon, level, out, cls })
    }
  }
  if (stats.length < minStats) throw new Error(`Golden: solo ${stats.length} casi statistiche, ne servono almeno ${minStats}`)

  const sig = byKey(ex.data.fusions).find(f => f.kind === 'signature' && f.moves && ex.raw.moves.has(f.moves[0]) && ex.raw.moves.has(f.moves[1]))
    ?? byKey(ex.data.fusions).find(f => f.kind === 'signature' && f.moves)
  if (!sig) throw new Error('Golden: nessuna fusione firma da usare come prova per il risolutore')
  const moveArgs = (a: string, b: string) => ({ a, b, moveA: ex.raw.moves.get(a), moveB: ex.raw.moves.get(b) })
  const resolver = await findFusionResolver(call, ex.functions, { ...moveArgs(sig.moves![0], sig.moves![1]), expectKey: sig.key }, log)
  if (!resolver) throw new Error(`Golden: risolutore di fusioni non trovato (prova: ${sig.moves!.join(' + ')} → ${sig.key}, atteso in machine-*.js)`)

  const fusion: FusionGoldenCase[] = []
  for (const [a, b] of pickFusionPairs(ex.data, minFusion)) {
    const out = await call(resolver.ref.fn, fusionCallArgs(moveArgs(a, b))[resolver.form]!)
    const key = fusionResultKey(out)
    if (!key) throw new Error(`Golden: il risolutore non ha restituito una fusione riconoscibile per ${a} + ${b}`)
    fusion.push({ a, b, fusionKey: key })
  }
  return { stats, fusion }
}

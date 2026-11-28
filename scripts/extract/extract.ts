/**
 * npm run extract: scarica i bundle (una volta per versione), li carica nel browser, riconosce
 * i dati per forma, li normalizza nei tipi del motore, li valida e scrive:
 *   data/game-data.json, tests/golden/stats.json, tests/golden/fusion.json, docs/reference/armor.txt
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PK_TYPES, STAT_KEYS, MOVE_CLASSES, gameDataSchema } from '../../src/engine/schema'
import type { FusionDef, GameData, ItemDef, Mod, Mon, MoveDef, PassiveDef, PkType, RelicDef, StatKey } from '../../src/engine/types'
import {
  isObj, isPkType, entriesOf, isMoveDef, isFusionDef, isItemDef, isRelicDef, isMon, isPassiveMap, isDict, isTypeChart,
  findBaseStats, monTypes, monKey,
} from './detectors'
import { FnHandle, openGame } from './serve-and-load'
import { downloadAssets } from './download'
import { generateGolden } from './golden'

type Obj = Record<string, unknown>

// ---------------------------------------------------------------- walker

const isContainer = (v: unknown): v is object => typeof v === 'object' && v !== null && !(v instanceof FnHandle)

/**
 * Visita in profondità array, oggetti, Map (valori; le chiavi oggetto come `<key>`) e Set.
 * Ogni oggetto è visitato una volta sola. Se `visit` restituisce false non scende nel nodo.
 */
export function walk(root: unknown, visit: (v: unknown, path: string[]) => boolean | void, maxDepth = 16): void {
  const seen = new Set<object>()
  const go = (v: unknown, path: string[]) => {
    if (isContainer(v)) { if (seen.has(v)) return; seen.add(v) }
    if (visit(v, path) === false || !isContainer(v) || path.length >= maxDepth) return
    if (Array.isArray(v)) v.forEach((x, i) => go(x, [...path, String(i)]))
    else if (v instanceof Map) {
      for (const [k, x] of v) {
        if (isContainer(k)) go(k, [...path, '<key>'])
        go(x, [...path, typeof k === 'string' || typeof k === 'number' ? String(k) : '<key>'])
      }
    } else if (v instanceof Set) [...v].forEach((x, i) => go(x, [...path, String(i)]))
    else for (const [k, x] of Object.entries(v)) go(x, [...path, k])
  }
  go(root, [])
}

// ---------------------------------------------------------------- raccolta

export interface FnRef { file: string; path: string; fn: FnHandle }
export interface Extraction {
  data: GameData
  warnings: string[]
  raw: { mons: Map<string, Obj>; moves: Map<string, Obj> }
  functions: FnRef[]
}

interface Candidates {
  mons: Map<string, Obj>; moves: Map<string, Obj>; fusions: Map<string, Obj>; items: Map<string, Obj>; relics: Map<string, Obj>
  passives: Map<string, Obj>; typeChart: Obj | null; dict: Record<string, string>; functions: FnRef[]
}

const toObj = (x: unknown): Obj => (x instanceof Map ? Object.fromEntries(x) : (x as Obj))
const putFirst = (m: Map<string, Obj>, k: string, v: Obj) => { if (!m.has(k)) m.set(k, v) }

function collect(modules: Record<string, Record<string, unknown>>): Candidates {
  const c: Candidates = {
    mons: new Map(), moves: new Map(), fusions: new Map(), items: new Map(), relics: new Map(), passives: new Map(),
    typeChart: null, dict: {}, functions: [],
  }
  for (const [file, ns] of Object.entries(modules)) {
    const isIt = file.startsWith('it-')
    walk(ns, (v, path) => {
      if (v instanceof FnHandle) { c.functions.push({ file, path: path.join('.'), fn: v }); return }
      if (isFusionDef(v)) { putFirst(c.fusions, (v as Obj).key as string, v as Obj); return false }
      if (isMoveDef(v)) { putFirst(c.moves, (v as Obj).key as string, v as Obj); return false }
      if (isRelicDef(v)) { putFirst(c.relics, (v as Obj).key as string, v as Obj); return false }
      if (isItemDef(v)) { putFirst(c.items, (v as Obj).key as string, v as Obj); return false }
      if (isMon(v)) { putFirst(c.mons, monKey(v as Obj)!, v as Obj); return }
      if (isTypeChart(v)) { if (!c.typeChart) c.typeChart = toObj(v); return false }
      if (isPassiveMap(v)) {
        for (const [k, p] of entriesOf(v)!) putFirst(c.passives, k as string, p as Obj)
        return
      }
      if (isIt && isDict(v)) {
        for (const [k, s] of entriesOf(v)!) if (typeof k === 'string' && typeof s === 'string' && !(k in c.dict)) c.dict[k] = s
        return false
      }
    })
  }
  return c
}

// ---------------------------------------------------------------- normalizzazione

class Warnings {
  private counts = new Map<string, number>()
  add(msg: string) { this.counts.set(msg, (this.counts.get(msg) ?? 0) + 1) }
  list() { return [...this.counts].map(([m, n]) => (n > 1 ? `${m} (×${n})` : m)) }
}

const str = (x: unknown, fallback: string) => (typeof x === 'string' && x.length ? x : fallback)
const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)
const isStatKey = (x: unknown): x is StatKey => typeof x === 'string' && (STAT_KEYS as readonly string[]).includes(x)

function normMods(raw: unknown, where: string, w: Warnings): Mod[] {
  if (!Array.isArray(raw)) return []
  const out: Mod[] = []
  for (const m of raw) {
    if (!isObj(m)) continue
    if (!isStatKey(m.stat)) { w.add(`${where}: mod con stat sconosciuto "${String(m.stat)}" scartato`); continue }
    const mod: Mod = { stat: m.stat }
    if (num(m.add) !== undefined) mod.add = m.add as number
    if (num(m.mul) !== undefined) mod.mul = m.mul as number
    if (mod.add === undefined && mod.mul === undefined) { w.add(`${where}: mod senza add/mul scartato`); continue }
    out.push(mod)
  }
  return out
}

function normMon(raw: Obj, w: Warnings): Mon {
  const key = monKey(raw)!
  const types = monTypes(raw)! as Mon['types']
  const learnSrc = [raw.learnable, raw.moves, raw.learnset, raw.pool, raw.moveset].find(Array.isArray) as unknown[] | undefined
  if (!learnSrc) w.add('mons: nessun elenco di mosse apprendibili')
  const learnable = (learnSrc ?? []).map(x => (typeof x === 'string' ? x : isObj(x) && typeof x.key === 'string' ? x.key : null)).filter((x): x is string => !!x)
  const passive = [raw.passive, raw.passiveKey, raw.ability].find(x => typeof x === 'string' && x.length) as string | undefined
  return { key, name: str(raw.name, key), types, base: findBaseStats(raw)!, ...(passive ? { passive } : {}), learnable }
}

const MOVE_NUM_DEFAULTS: [keyof MoveDef, number][] = [
  ['dmg', 0], ['cd', 0], ['count', 1], ['area', 0], ['speed', 0], ['dur', 0], ['pierce', 0], ['statusChance', 0],
  ['drain', 0], ['critBonus', 0], ['flinch', 0], ['power', 1],
]

function normClass(raw: Obj, where: string, w: Warnings): MoveDef['cls'] {
  const c = [raw.cls, raw.class, raw.category].find(x => typeof x === 'string' && (MOVE_CLASSES as readonly string[]).includes(x))
  if (c) return c as MoveDef['cls']
  w.add(`${where}: classe mancante, uso "physical"`)
  return 'physical'
}

function normMove(raw: Obj, w: Warnings): MoveDef {
  const key = raw.key as string
  const m = {
    key, name: str(raw.name, key), type: raw.type as PkType, cls: normClass(raw, 'mosse', w), arch: raw.arch as MoveDef['arch'],
  } as MoveDef
  if (isPkType(raw.type2)) m.type2 = raw.type2
  for (const [k, d] of MOVE_NUM_DEFAULTS) {
    const v = num(raw[k])
    if (v === undefined) w.add(`mosse: campo ${k} mancante, uso ${d}`)
    ;(m as unknown as Record<string, number>)[k] = v ?? d
  }
  m.status = typeof raw.status === 'string' && raw.status.length ? raw.status : null
  // ordine dei campi come in types.ts, per un JSON leggibile
  return {
    key: m.key, name: m.name, type: m.type, ...(m.type2 ? { type2: m.type2 } : {}), cls: m.cls, arch: m.arch,
    dmg: m.dmg, cd: m.cd, count: m.count, area: m.area, speed: m.speed, dur: m.dur, pierce: m.pierce, status: m.status,
    statusChance: m.statusChance, drain: m.drain, critBonus: m.critBonus, flinch: m.flinch, power: m.power,
  }
}

const typeList = (x: unknown): PkType[] | null =>
  Array.isArray(x) ? (x.every(isPkType) ? (x as PkType[]) : null) : isPkType(x) ? [x] : null

function normFusion(raw: Obj, w: Warnings): FusionDef {
  const key = raw.key as string
  // campi nell'ordine di types.ts, per un JSON leggibile
  const out = { key, kind: raw.kind } as FusionDef
  if (Array.isArray(raw.moves) && raw.moves.length === 2 && raw.moves.every(x => typeof x === 'string')) out.moves = [raw.moves[0], raw.moves[1]]
  if (Array.isArray(raw.pair) && raw.pair.length === 2) {
    const a = typeList(raw.pair[0]), b = typeList(raw.pair[1])
    if (a && b) out.pair = [a, b]
    else w.add(`fusioni: pair non riconosciuto in ${key}`)
  }
  out.type = raw.type as PkType
  if (isPkType(raw.type2)) out.type2 = raw.type2
  out.cls = raw.cls as FusionDef['cls']
  out.cd = raw.cd as number
  out.power = raw.power as number
  out.hits = raw.hits as number
  if (num(raw.member) !== undefined) out.member = raw.member as number
  out.name = str(raw.name, key)
  out.desc = str(raw.desc, '')
  return out
}

function normItem(raw: Obj, w: Warnings): ItemDef {
  const key = raw.key as string
  if (num(raw.max) === undefined) w.add('strumenti: campo max mancante, uso 1')
  return {
    key, name: str(raw.name, key), desc: str(raw.desc, ''), rarity: raw.rarity as ItemDef['rarity'],
    mods: normMods(raw.mods, `strumenti/${key}`, w), max: num(raw.max) ?? 1,
  }
}

function normRelic(raw: Obj, w: Warnings): RelicDef {
  const key = raw.key as string
  const p = isObj(raw.passive) ? raw.passive : {}
  const paramsSrc = isObj(raw.params) ? raw.params : isObj(p.params) ? p.params : {}
  const params: Record<string, number> = {}
  for (const [k, v] of Object.entries(paramsSrc)) if (num(v) !== undefined) params[k] = v as number
  const passiveName = str(raw.passiveName ?? p.name, '')
  if (!passiveName) w.add('reliquie: nome della passiva mancante')
  return {
    key, name: str(raw.name, key), rarity: raw.rarity as number, mods: normMods(raw.mods, `reliquie/${key}`, w),
    passiveName, passiveDesc: str(raw.passiveDesc ?? p.desc, ''), params,
  }
}

function normPassive(key: string, raw: Obj, w: Warnings): PassiveDef {
  return {
    key, name: str(raw.name, key), desc: str(raw.desc, ''), mods: normMods(raw.mods, `passive/${key}`, w),
    hasTick: raw.tick !== undefined && raw.tick !== null && raw.tick !== false,
  }
}

function normTypeChart(raw: Obj | null): GameData['typeChart'] {
  const out: Partial<GameData['typeChart']> = {}
  if (!raw) return out as GameData['typeChart']
  for (const t of PK_TYPES) {
    if (raw[t] === undefined) continue
    const row: Partial<Record<PkType, number>> = {}
    for (const [k, v] of entriesOf(raw[t]) ?? []) if (isPkType(k) && num(v) !== undefined) row[k] = v as number
    out[t] = row
  }
  return out as GameData['typeChart']
}

export function extractGameData(
  modules: Record<string, Record<string, unknown>>,
  meta: { version: string; extractedAt: string },
): Extraction {
  const c = collect(modules)
  const w = new Warnings()
  const data: GameData = {
    version: meta.version,
    extractedAt: meta.extractedAt,
    mons: [...c.mons.values()].map(m => normMon(m, w)),
    moves: [...c.moves.values()].map(m => normMove(m, w)),
    fusions: [...c.fusions.values()].map(f => normFusion(f, w)),
    items: [...c.items.values()].map(i => normItem(i, w)),
    relics: [...c.relics.values()].map(r => normRelic(r, w)),
    passives: [...c.passives].map(([k, p]) => normPassive(k, p, w)),
    typeChart: normTypeChart(c.typeChart),
  }
  if (Object.keys(c.dict).length) data.dict = c.dict
  else w.add('dizionario ES→IT non trovato nel bundle it-*')
  return { data, warnings: w.list(), raw: { mons: c.mons, moves: c.moves }, functions: c.functions }
}

// ---------------------------------------------------------------- controlli

export const THRESHOLDS = { mons: 151, moves: 100, fusions: 100, items: 40, relics: 30, passives: 10 } as const

export function checkThresholds(data: GameData): void {
  const short: string[] = []
  for (const [k, min] of Object.entries(THRESHOLDS) as [keyof typeof THRESHOLDS, number][]) {
    const n = data[k].length
    if (n < min) short.push(`${k}: ${n} < ${min}`)
  }
  const types = Object.keys(data.typeChart ?? {}).length
  if (types < PK_TYPES.length) short.push(`typeChart: ${types} < ${PK_TYPES.length} tipi`)
  if (short.length) throw new Error(`Soglie non raggiunte, i bundle sono cambiati o il riconoscimento non funziona più: ${short.join('; ')}`)
}

/** Frammenti di main-*.js che sembrano la riduzione dei danni dovuta all'armatura, dal più probabile. */
export function findArmorSnippets(code: string, max = 3): string[] {
  const found: { score: number; at: number; text: string }[] = []
  for (const m of code.matchAll(/\barmor\b/g)) {
    const at = m.index!
    const text = code.slice(Math.max(0, at - 250), Math.min(code.length, at + 250))
    const near = code.slice(Math.max(0, at - 80), Math.min(code.length, at + 120))
    let score = 0
    if (/\/\s*\(/.test(near)) score += 3
    if (/Math\.(max|min)/.test(near)) score += 2
    if (/\d+\s*\+/.test(near)) score += 1
    if (/dmg|damage|hit|hurt/i.test(text)) score += 1
    if (/return/.test(near)) score += 1
    if (score >= 3) found.push({ score, at, text })
  }
  found.sort((a, b) => b.score - a.score || a.at - b.at)
  const out: string[] = []
  for (const f of found) {
    if (out.length >= max) break
    if (found.some(g => g !== f && out.includes(g.text) && Math.abs(g.at - f.at) < 250)) continue
    out.push(f.text)
  }
  return out
}

export function formatSummary(data: GameData, warnings: string[]): string {
  const lines = [
    `Versione ${data.version} (${data.extractedAt})`,
    `  mons ${data.mons.length}, moves ${data.moves.length}, fusions ${data.fusions.length}, items ${data.items.length}, relics ${data.relics.length}, passives ${data.passives.length}, typeChart ${Object.keys(data.typeChart).length} tipi, dict ${Object.keys(data.dict ?? {}).length} voci`,
  ]
  if (warnings.length) lines.push(`Avvisi (${warnings.length}):`, ...warnings.map(w => `  - ${w}`))
  return lines.join('\n')
}

// ---------------------------------------------------------------- main

const writeJson = (p: string, v: unknown) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(v, null, 2) + '\n') }

export async function main(root = process.cwd()): Promise<void> {
  const { version, dir } = await downloadAssets({ cacheRoot: join(root, '.cache') })
  const session = await openGame(dir, { log: m => console.log(m) })
  try {
    for (const [f, e] of Object.entries(session.errors)) console.warn(`Import fallito per ${f}: ${e.split('\n')[0]}`)
    const ex = extractGameData(session.modules, { version, extractedAt: new Date().toISOString() })
    console.log(formatSummary(ex.data, ex.warnings))
    checkThresholds(ex.data)
    const data = gameDataSchema.parse(ex.data)
    writeJson(join(root, 'data/game-data.json'), data)

    const mainBundle = readdirSync(join(dir, 'assets')).find(f => /^main-.*\.js$/.test(f))
    const snippets = mainBundle ? findArmorSnippets(readFileSync(join(dir, 'assets', mainBundle), 'utf8')) : []
    const armorTxt = [
      `# Riduzione danni dell'armatura: frammenti candidati da ${mainBundle ?? '(main-*.js non trovato)'} (${version}), letti solo come testo.`,
      '# Il primo è il più probabile. Da verificare a mano nel Task 5.',
      '',
      ...(snippets.length ? snippets.flatMap((s, i) => [`## candidato ${i + 1}`, s, '']) : ['(nessun candidato trovato)']),
    ].join('\n')
    mkdirSync(join(root, 'docs/reference'), { recursive: true })
    writeFileSync(join(root, 'docs/reference/armor.txt'), armorTxt + '\n')

    const golden = await generateGolden((fn, args) => session.call(fn, args), { ...ex, data })
    writeJson(join(root, 'tests/golden/stats.json'), golden.stats)
    writeJson(join(root, 'tests/golden/fusion.json'), golden.fusion)
    console.log(`Scritti data/game-data.json, tests/golden/stats.json (${golden.stats.length} casi), tests/golden/fusion.json (${golden.fusion.length} casi), docs/reference/armor.txt (${snippets.length} candidati)`)
  } finally {
    await session.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => {
    console.error(`\nEstrazione fallita: ${(e as Error).message}`)
    process.exit(1)
  })
}

/**
 * npm run extract: scarica i bundle (una volta per versione), li carica nel browser, riconosce
 * i dati per forma, li normalizza nei tipi del motore, li valida e scrive:
 *   data/game-data.json, data/game-ids.json, tests/golden/stats.json, tests/golden/fusion.json, docs/reference/armor.txt
 * docs/reference/armor.txt riceve solo una descrizione in prosa della formula, mai codice del gioco: se la
 * formula non si riconosce, i frammenti candidati restano nella cache (.cache/<versione>/armor-candidates.txt).
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PK_TYPES, STAT_KEYS, MOVE_CLASSES, gameDataSchema } from '../../src/engine/schema'
import type { BaseStats, FusionDef, GameData, ItemDef, LabUpgrade, MapDef, Mod, Mon, MoveDef, PassiveDef, PkType, RelicDef, SpeciesExtra, StatKey, UpgradeStat, VitaminDef } from '../../src/engine/types'
import {
  isObj, isPkType, entriesOf, isMoveDef, isFusionDef, isItemDef, isRelicDef, isMon, isPassiveMap, isDict, isTypeChart,
  findBaseStats, monTypes, monKey, relicParams,
  isSpeciesList, isLearnsetMap, isAbilityMap, isDexMoveList, isItemInfoMap, isTypeTable, typeTableToChart, isLocaleBundle,
  isRosterEntry, isSeasonConfig, isMapList, isLabList, isVitaminDef, isFormList, isSpeciesExtraMap, isArchetypeTable, findPassiveSpeciesRules,
  type PassiveSpeciesRule,
} from './detectors'
import { FnHandle, openGame, type BuiltMoves } from './serve-and-load'
import { findRoster, type RosterEntry } from './roster'
import { downloadAssets } from './download'
import { generateGolden } from './golden'
import { findDirector, type DirectorResult } from './director'
import { findDifficulties, type DifficultyResult } from './difficulty'
import { findRunModes, type ModesResult } from './run-modes'
import { writeGameIds } from './game-ids'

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
  /** informazioni per il riepilogo (non avvisi) */
  notes?: {
    speciesOutsideDex: number; maxDex: number | null
    /** roster: voci trovate e Pokémon di pokemon.json senza voce nella linea (passiva dalla prima abilità, nessun kit) */
    roster: { entries: number; fallback: number; mons: number }
  }
}

interface Candidates {
  mons: Map<string, Obj>; moves: Map<string, Obj>; fusions: Map<string, Obj>; items: Map<string, Obj>; relics: Map<string, Obj>
  passives: Map<string, Obj>; typeChart: Obj | null; dict: Record<string, string>; functions: FnRef[]
  /** roster giocabile: id specie → {id, passive, kit} */
  roster: Map<number, Obj>
  /** ultima specie usata dal gioco in questa stagione (`maxDex`), se trovata */
  maxDex: number | null
  /** elenco delle mappe e del Laboratorio, come nei bundle (il primo trovato) */
  maps: Obj[] | null
  lab: Obj[] | null
  /** vitamine (la prima di ogni chiave), forme di Johto (id), mod in più per specie (id → voce) */
  vitamins: Map<string, Obj>
  /** tabella degli archetipi (il primo trovato) */
  archetypes: Obj | null
  forms: number[] | null
  speciesExtras: Map<number, Obj> | null
}

const toObj = (x: unknown): Obj => (x instanceof Map ? Object.fromEntries(x) : (x as Obj))

/** Impronta stabile (chiavi ordinate) per capire se due duplicati hanno lo stesso contenuto. */
const fingerprint = (x: unknown) => JSON.stringify(x, (_k, v: unknown) => {
  if (v instanceof FnHandle) return '[fn]'
  if (v instanceof Map) return { '[map]': [...v] }
  if (v instanceof Set) return { '[set]': [...v] }
  if (v === undefined) return '[undef]'
  if (isObj(v)) return Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
  return v
})

const CATEGORY = {
  mons: 'pokémon', moves: 'mosse', fusions: 'fusioni', items: 'strumenti', relics: 'reliquie', passives: 'passive',
} as const
type Cat = keyof typeof CATEGORY
const MAX_SAMPLES = 8
/** Primi esempi di un elenco, con il conteggio di quelli non mostrati. */
const sample = (xs: string[]) => xs.slice(0, MAX_SAMPLES).join(', ') + (xs.length > MAX_SAMPLES ? `, …e altri ${xs.length - MAX_SAMPLES}` : '')

function collect(modules: Record<string, Record<string, unknown>>, w: Warnings): Candidates {
  const c: Candidates = {
    mons: new Map(), moves: new Map(), fusions: new Map(), items: new Map(), relics: new Map(), passives: new Map(),
    typeChart: null, dict: Object.create(null) as Record<string, string>, functions: [], roster: new Map(), maxDex: null,
    maps: null, lab: null, vitamins: new Map(), archetypes: null, forms: null, speciesExtras: null,
  }
  const origin = new Map<string, string>() // "categoria:chiave" → file
  const fusionMoves = new Set<string>() // mosse con arch "fusion": devono avere una FusionDef con la stessa chiave
  const dupCount = new Map<Cat, number>()
  const nearMiss: string[] = []

  for (const [file, ns] of Object.entries(modules)) {
    const isIt = file.startsWith('it-')
    /** Il primo vince; un duplicato con contenuto diverso viene segnalato con entrambi i file. */
    const putFirst = (cat: Cat, k: string, v: Obj) => {
      const m = c[cat] as Map<string, Obj>
      const id = `${cat}:${k}`
      if (!m.has(k)) { m.set(k, v); origin.set(id, file); return }
      if (fingerprint(m.get(k)) === fingerprint(v)) return
      const n = (dupCount.get(cat) ?? 0) + 1
      dupCount.set(cat, n)
      if (n <= MAX_SAMPLES) w.add(`${CATEGORY[cat]}: chiave duplicata "${k}" con contenuto diverso in ${origin.get(id)} e ${file} (tengo la prima)`)
    }
    walk(ns, (v, path) => {
      if (v instanceof FnHandle) { c.functions.push({ file, path: path.join('.'), fn: v }); return }
      if (isMapList(v)) {
        if (!c.maps) c.maps = (v as unknown[]).filter(isObj)
        else if (fingerprint(c.maps) !== fingerprint((v as unknown[]).filter(isObj))) w.add(`mappe: un secondo elenco diverso in ${file} (tengo il primo)`)
        return false
      }
      if (isLabList(v)) {
        if (!c.lab) c.lab = (v as unknown[]).filter(isObj)
        else if (fingerprint(c.lab) !== fingerprint((v as unknown[]).filter(isObj))) w.add(`laboratorio: un secondo elenco diverso in ${file} (tengo il primo)`)
        return false
      }
      if (isArchetypeTable(v)) { if (!c.archetypes) c.archetypes = toObj(v); return false }
      if (isFormList(v)) { if (!c.forms) c.forms = (v as Obj[]).map(f => f.form as number); return false }
      if (isSpeciesExtraMap(v)) {
        if (!c.speciesExtras) c.speciesExtras = new Map(entriesOf(v)!.map(([k, x]) => [Number(k), x as Obj]))
        return false
      }
      if (isVitaminDef(v)) { const o = v as Obj; if (!c.vitamins.has(o.key as string)) c.vitamins.set(o.key as string, o); return false }
      if (isFusionDef(v)) { putFirst('fusions', (v as Obj).key as string, v as Obj); return false }
      if (isMoveDef(v)) {
        // le fusioni compaiono anche come "mosse" (arch fusion, id 50000+): restano solo come FusionDef
        if ((v as Obj).arch !== 'fusion') putFirst('moves', (v as Obj).key as string, v as Obj)
        else fusionMoves.add((v as Obj).key as string)
        return false
      }
      if (isRelicDef(v)) { putFirst('relics', (v as Obj).key as string, v as Obj); return false }
      if (isItemDef(v)) { putFirst('items', (v as Obj).key as string, v as Obj); return false }
      if (isMon(v)) { putFirst('mons', monKey(v as Obj)!, v as Obj); return }
      if (isRosterEntry(v)) { const r = v as Obj; if (!c.roster.has(r.id as number)) c.roster.set(r.id as number, r); return false }
      if (isSeasonConfig(v)) { if (c.maxDex === null) c.maxDex = (v as Obj).maxDex as number; return false }
      if (isTypeChart(v)) { if (!c.typeChart) c.typeChart = toObj(v); return false }
      if (isPassiveMap(v)) {
        for (const [k, p] of entriesOf(v)!) putFirst('passives', k as string, p as Obj)
        return
      }
      if (isIt && isDict(v)) {
        for (const [k, t] of entriesOf(v)!) if (typeof k === 'string' && typeof t === 'string' && !Object.hasOwn(c.dict, k)) c.dict[k] = t
        return false
      }
      // Ha l'aria di un dato di gioco ma nessun detector lo accetta: viene scartato, quindi lo si segnala.
      if (isObj(v) && typeof (v.key ?? v.id) === 'string' && ('rarity' in v || 'arch' in v || 'kind' in v)) {
        nearMiss.push(`${String(v.key ?? v.id)} (${file})`)
      }
    })
  }
  for (const [cat, n] of dupCount) {
    if (n > MAX_SAMPLES) w.add(`${CATEGORY[cat]}: altre ${n - MAX_SAMPLES} chiavi duplicate con contenuto diverso (tengo la prima)`)
  }
  const orphans = [...fusionMoves].filter(k => !c.fusions.has(k))
  if (orphans.length) w.add(`mosse: ${orphans.length} mosse con arch "fusion" senza una fusione con la stessa chiave (scartate): ${sample(orphans)}`)
  if (nearMiss.length) {
    const more = nearMiss.length > MAX_SAMPLES ? `, …e altri ${nearMiss.length - MAX_SAMPLES}` : ''
    w.add(`${nearMiss.length} oggetti con key e rarity/arch/kind non riconosciuti da nessun detector (scartati): ${nearMiss.slice(0, MAX_SAMPLES).join(', ')}${more}`)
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
  return { key, name: str(raw.name, key), types, base: findBaseStats(raw)!, ...(passive ? { passive } : {}), learnable, ...evoStageOf(raw) }
}

/** Stadio evolutivo della specie (0 base, 1 prima evoluzione, 2 seconda), se il dato c'è. */
const evoStageOf = (raw: Obj): { evoStage?: number } =>
  Number.isInteger(raw.evoStage) && (raw.evoStage as number) >= 0 ? { evoStage: raw.evoStage as number } : {}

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
    ...(num(raw.pulses) !== undefined && (raw.pulses as number) > 1 ? { pulses: raw.pulses as number } : {}),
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
  // il registro del gioco marca `repeats` al caricamento (per chiave o nella definizione)
  if (raw.repeats === true) out.repeats = true
  return out
}

/** Il gioco usa `max ?? 10` ovunque legga il limite di copie di uno strumento. */
export const ITEM_MAX_DEFAULT = 10

function normItem(raw: Obj, w: Warnings, info?: Map<string, Obj>): ItemDef {
  const key = raw.key as string
  // gli strumenti del gioco non hanno il nome: il gioco lo prende da items.json (registry.items)
  const name = str(raw.name ?? info?.get(key)?.name, '')
  if (!name) w.add('strumenti: nome mancante (né nel bundle né in items.json), uso la chiave')
  return {
    key, name: name || key, desc: str(raw.desc, ''), rarity: raw.rarity as ItemDef['rarity'],
    mods: normMods(raw.mods, `strumenti/${key}`, w), max: num(raw.max) ?? ITEM_MAX_DEFAULT,
  }
}

function normRelic(raw: Obj, w: Warnings): RelicDef {
  const key = raw.key as string
  const p = isObj(raw.passive) ? raw.passive : {}
  // forma reale: `passive` è il nome della passiva, `desc` la sua descrizione, `v` i parametri
  const flat = typeof raw.passive === 'string'
  const src = relicParams(raw)
  const params: Record<string, number> = {}
  for (const [k, v] of Object.entries(isObj(src) ? src : {})) {
    if (num(v) !== undefined) params[k] = v as number
    else w.add(`reliquie/${key}: parametro non numerico "${k}" scartato`)
  }
  const passiveName = str(raw.passiveName ?? (flat ? raw.passive : p.name), '')
  if (!passiveName) w.add('reliquie: nome della passiva mancante')
  return {
    key, name: str(raw.name, key), rarity: raw.rarity as number, mods: normMods(raw.mods, `reliquie/${key}`, w),
    passiveName, passiveDesc: str(raw.passiveDesc ?? (flat ? raw.desc : p.desc), ''), params,
  }
}

function normPassive(key: string, raw: Obj, w: Warnings, abilities?: Map<string, Obj>): PassiveDef {
  // un terzo delle passive di buildplan-* non ha il nome: il gioco lo prende da abilities.json
  const name = str(raw.name ?? abilities?.get(key)?.name, '')
  if (!name) w.add('passive: nome mancante (né nel bundle né in abilities.json), uso la chiave')
  const out: PassiveDef = {
    key, name: name || key, desc: str(raw.desc, ''), mods: normMods(raw.mods, `passive/${key}`, w),
    hasTick: raw.tick !== undefined && raw.tick !== null && raw.tick !== false,
  }
  if (isObj(raw.typeBoost)) {
    const tb: Partial<Record<PkType, number>> = {}
    for (const [t, v] of Object.entries(raw.typeBoost)) if (isPkType(t) && num(v) !== undefined) tb[t] = v as number
    if (Object.keys(tb).length) out.typeBoost = tb
  }
  if (num(raw.dmgTaken) !== undefined) out.dmgTaken = raw.dmgTaken as number
  // Ogni altro campo (funzioni del gioco come afterHit/onDodge, soglie come lowHp) è un effetto condizionale.
  if (Object.keys(raw).some(k => !PASSIVE_PLAIN_FIELDS.has(k))) out.conditional = true
  return out
}

/** Campi di una passiva che il motore valuta (o che sono solo testo). */
const PASSIVE_PLAIN_FIELDS = new Set(['name', 'desc', 'mods', 'tick', 'typeBoost', 'dmgTaken'])

/** Vitamine del gioco, nell'ordine dei bundle; quelle con statistica sconosciuta si scartano con avviso. */
function normVitamins(raw: Map<string, Obj>, w: Warnings): VitaminDef[] {
  if (!raw.size) { w.add('vitamine non trovate nei bundle: niente vitamine nelle build'); return [] }
  const out: VitaminDef[] = []
  for (const [key, v] of raw) {
    if (!isStatKey(v.stat)) { w.add(`vitamine/${key}: statistica sconosciuta "${String(v.stat)}" scartata`); continue }
    const d: VitaminDef = { key, name: str(v.name, key), desc: str(v.desc, ''), stat: v.stat, per: v.per as number, kind: v.kind as VitaminDef['kind'] }
    if (Array.isArray(v.extra)) {
      const extra = v.extra.filter(isObj).filter(e => isStatKey(e.stat) && num(e.mul) !== undefined).map(e => ({ stat: e.stat as StatKey, mul: e.mul as number }))
      if (extra.length !== v.extra.length) w.add(`vitamine/${key}: extra non riconosciuti scartati`)
      if (extra.length) d.extra = extra
    }
    if (v.dice === true) d.dice = true
    out.push(d)
  }
  return out
}

/**
 * Statistiche della linea evolutiva come `lineStats` del gioco: forme finali seguendo le evoluzioni
 * (solo specie con id ≤ maxDex; le forme di Johto non sono evoluzioni), media se più di una.
 */
function lineBases(species: Obj[], maxDex: number | null, johto: Set<number>): Map<number, BaseStats> {
  const inDex = (id: unknown) => typeof id === 'number' && id > 0 && (maxDex === null || id <= maxDex)
  const byId = new Map(species.filter(s => isObj(s) && inDex(s.id)).map(s => [s.id as number, s]))
  const evos = new Map<number, number[]>()
  for (const s of byId.values()) {
    const from = s.evoFrom
    if (from == null || !inDex(from) || johto.has(s.id as number)) continue
    evos.set(from as number, [...(evos.get(from as number) ?? []), s.id as number])
  }
  const finals = (id: number, seen: Set<number>): number[] => {
    const next = (evos.get(id) ?? []).filter(n => !seen.has(n))
    return next.length ? next.flatMap(n => finals(n, new Set([...seen, n]))) : [id]
  }
  const out = new Map<number, BaseStats>()
  for (const id of byId.keys()) {
    const stats = finals(id, new Set([id])).map(f => findBaseStats(byId.get(f)!)).filter((b): b is BaseStats => !!b)
    if (!stats.length) continue
    const avg = (k: keyof BaseStats) => stats.reduce((a, b) => a + b[k], 0) / stats.length
    out.set(id, stats.length === 1 ? { ...stats[0]! } : { hp: avg('hp'), atk: avg('atk'), def: avg('def'), spa: avg('spa'), spd: avg('spd'), spe: avg('spe') })
  }
  return out
}

/**
 * Evoluzioni nella partita, come il gioco: la linea segue le evoluzioni delle specie (id ≤ maxDex, senza le forme
 * di Johto); il livello del passo r (da 0) è quello del roster della forma base se lo fissa (evoLevels[r], o
 * evoLevel per il primo passo e per le linee che si ramificano), altrimenti dal livello di evoluzione della specie
 * a (assente: 20 dalla forma base, 34 dopo): round(8 + a) tra 16 e 30 se la forma evolve ancora, altrimenti
 * round(22 + 0,6 a) tra 36 e 50; ogni passo almeno un livello dopo il precedente.
 */
function evoLines(species: Obj[], maxDex: number | null, johto: Set<number>, roster: Map<number, Obj>): Map<number, { from?: number; levels: number[] }> {
  const inDex = (id: unknown) => typeof id === 'number' && id > 0 && (maxDex === null || id <= maxDex)
  const byId = new Map(species.filter(s => isObj(s) && inDex(s.id)).map(s => [s.id as number, s]))
  const kids = new Map<number, number[]>()
  for (const s of byId.values()) {
    const from = s.evoFrom
    if (from == null || !inDex(from) || !byId.has(from as number) || johto.has(s.id as number)) continue
    kids.set(from as number, [...(kids.get(from as number) ?? []), s.id as number])
  }
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)
  const stepLevel = (parent: Obj, child: Obj) => {
    const a = num(child.evoLevel) ?? (parent.evoStage === 0 ? 20 : 34)
    return kids.get(child.id as number)?.length ? Math.max(16, Math.min(30, Math.round(8 + a))) : Math.max(36, Math.min(50, Math.round(22 + a * 0.6)))
  }
  const out = new Map<number, { from?: number; levels: number[] }>()
  for (const s of byId.values()) {
    const chain: Obj[] = [s]
    for (let x = s; ;) {
      const p = byId.get(x.evoFrom as number)
      if (!p || chain.includes(p) || johto.has(x.id as number) || !kids.get(p.id as number)?.includes(x.id as number)) break
      chain.unshift(p); x = p
    }
    const root = roster.get(chain[0]!.id as number)
    const fixed = Array.isArray(root?.evoLevels) ? (root!.evoLevels as unknown[]) : []
    const levels: number[] = []
    for (let r = 1; r < chain.length; r++) {
      const own = num(fixed[r - 1]) ?? ((r === 1 || root?.branch) && num(root?.evoLevel) !== undefined ? num(root?.evoLevel) : undefined)
      const lv = own ?? (root?.branch ? 36 : stepLevel(chain[r - 1]!, chain[r]!))
      levels.push(Math.max(lv, (levels[levels.length - 1] ?? 1) + 1))
    }
    out.set(s.id as number, { ...(chain.length > 1 ? { from: chain[chain.length - 2]!.id as number } : {}), levels })
  }
  return out
}

/** Mod per specie: tabella esportata (id → mods, forse `rain`) e regole "passiva + specie" lette come testo. */
function normSpeciesExtras(raw: Map<number, Obj> | null, rules: PassiveSpeciesRule[], keyById: Map<number, string>, w: Warnings): SpeciesExtra[] {
  const out: SpeciesExtra[] = []
  if (!raw) w.add('mod in più per specie (forme di Johto) non trovati nei bundle')
  for (const [id, v] of raw ?? []) {
    const mon = keyById.get(id)
    if (!mon) continue
    const e: SpeciesExtra = { mon, mods: normMods(v.mods, `extra/${id}`, w) }
    const rain = normMods(v.rain, `extra/${id}`, w)
    if (rain.length) e.rain = rain
    out.push(e)
  }
  if (!rules.length) w.add('regole "passiva + specie" non riconosciute nel testo dei bundle')
  for (const r of rules) {
    const mods = normMods(r.mods, `extra/${r.passive}`, w)
    for (const id of r.species) { const mon = keyById.get(id); if (mon && mods.length) out.push({ mon, passive: r.passive, mods }) }
  }
  return out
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

/**
 * Pesi dei nemici di una mappa nella stima dell'efficacia dei tipi. Sono una stima, non un dato del
 * gioco: gli abitanti compaiono sempre, boss, guardiani, totem ed evocatori meno spesso, gli speciali di rado.
 */
export const MAP_ENEMY_WEIGHTS = { residents: 1, bosses: 0.5, guardians: 0.5, totems: 0.5, summoners: 0.5, specials: 0.25 } as const

const flatInts = (x: unknown): number[] => (Array.isArray(x) ? x.flat(2).filter((n): n is number => Number.isInteger(n)) : [])

/** Mappe con i nemici risolti da id di specie a chiave; i Pokémon che non sono tra i `mons` si scartano. */
function normMaps(raw: Obj[] | null, species: Obj[] | null, mons: Mon[], w: Warnings): MapDef[] {
  if (!raw) { w.add('mappe non trovate nei bundle: niente scelta della mappa'); return [] }
  const known = new Set(mons.map(m => m.key))
  const keyById = new Map((species ?? []).filter(isObj).map(s => [s.id as number, monKey(s)]))
  const missing = new Set<number>()
  const keys = (ids: number[]) => {
    const out: string[] = []
    for (const id of ids) {
      const k = keyById.get(id)
      if (k && known.has(k)) { if (!out.includes(k)) out.push(k) } else missing.add(id)
    }
    return out
  }
  const out = raw.map((m): MapDef => {
    const weight = new Map<string, number>()
    for (const [field, wt] of Object.entries(MAP_ENEMY_WEIGHTS)) {
      for (const k of keys(flatInts(m[field]))) weight.set(k, Math.max(weight.get(k) ?? 0, wt))
    }
    const types = (Array.isArray(m.types) ? m.types : []).filter(isPkType)
    return {
      key: m.id as string, name: str(m.name, m.id as string), desc: str(m.desc, ''), types,
      // lato del mapa (unità del gioco): distanze dei tragitti e numero di casse
      ...(typeof m.size === 'number' && m.size > 0 ? { size: m.size } : {}),
      late: (Array.isArray(m.late) ? m.late : []).filter(isPkType),
      enemies: [...weight].map(([mon, wt]) => ({ mon, w: wt })),
      bosses: keys(flatInts(m.bosses)), legendaries: keys(flatInts(m.legendaries)),
      weather: (Array.isArray(m.weather) ? m.weather : []).filter((x): x is string => typeof x === 'string'),
      // guardiani candidati per zona (uno per zona viene scelto a caso) e leggendari del santuario
      ...(Array.isArray(m.guardians) ? { guardians: m.guardians.map(z => keys(flatInts([z]))) } : {}),
      ...(isObj(m.sanctuary) ? { sanctuary: { legendaries: keys(flatInts((m.sanctuary as Obj).legendaries)) } } : {}),
    }
  })
  if (missing.size) w.add(`mappe: ${missing.size} specie nemiche non presenti tra i Pokémon estratti (scartate): ${sample([...missing].map(String))}`)
  const empty = out.filter(m => !m.enemies.length).map(m => m.key)
  if (empty.length) w.add(`mappe senza nemici tra i Pokémon estratti (scartate): ${sample(empty)}`)
  return out.filter(m => m.enemies.length)
}

function normLab(raw: Obj[] | null, w: Warnings): LabUpgrade[] {
  if (!raw) { w.add('Laboratorio non trovato nei bundle: niente opzione "Laboratorio al massimo"'); return [] }
  return raw.map((u): LabUpgrade => {
    const key = u.id as string
    const out: LabUpgrade = { key, name: str(u.name, key), desc: str(u.desc, ''), max: u.max as number }
    if (u.stat !== undefined) {
      if (isStatKey(u.stat) && num(u.per) !== undefined) { out.stat = u.stat; out.per = u.per as number }
      else w.add(`laboratorio/${key}: statistica sconosciuta "${String(u.stat)}" scartata`)
    }
    return out
  })
}

// ---------------------------------------------------------------- file di /data/

/** I JSON di /data/ che il registro del gioco carica all'avvio, riconosciuti per forma. */
interface DataSet {
  species: Obj[] | null
  learnsets: Map<number, unknown[][]> | null
  abilities: Map<number, Obj> | null
  dexMoves: Map<number, Obj> | null
  itemInfo: Map<string, Obj> | null
  typeTable: Obj | null
  locale: Obj | null
}

const DATA_KINDS: [keyof DataSet, (x: unknown) => boolean][] = [
  ['species', isSpeciesList], ['learnsets', isLearnsetMap], ['abilities', isAbilityMap], ['dexMoves', isDexMoveList],
  ['typeTable', isTypeTable], ['locale', isLocaleBundle], ['itemInfo', isItemInfoMap],
]

function readDataSet(files: Record<string, unknown>, w: Warnings): DataSet {
  const d: DataSet = { species: null, learnsets: null, abilities: null, dexMoves: null, itemInfo: null, typeTable: null, locale: null }
  for (const [name, x] of Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const kind = DATA_KINDS.find(([, ok]) => ok(x))?.[0]
    if (!kind) { w.add(`file di dati non riconosciuto da nessun detector (ignorato): ${name}`); continue }
    if (d[kind]) { w.add(`file di dati: ${name} ha la stessa forma di un altro (${kind}), tengo il primo`); continue }
    const o = x as Obj
    switch (kind) {
      case 'species': d.species = x as Obj[]; break
      case 'learnsets': d.learnsets = new Map(Object.entries(o).map(([k, v]) => [Number(k), v as unknown[][]])); break
      case 'abilities': d.abilities = new Map(Object.entries(o).map(([k, v]) => [Number(k), v as Obj])); break
      case 'dexMoves': d.dexMoves = new Map((x as unknown[]).filter(isObj).map(m => [m.id as number, m])); break
      case 'itemInfo': d.itemInfo = new Map(Object.entries(o).map(([k, v]) => [k, v as Obj])); break
      case 'typeTable': d.typeTable = o; break
      case 'locale': d.locale = o; break
    }
  }
  return d
}

/**
 * Pokémon da pokemon.json, come li costruisce il gioco: passiva dal roster della linea evolutiva
 * (altrimenti la prima abilità), mosse apprendibili = kit del roster + learnset della specie e delle
 * pre-evoluzioni, limitate alle mosse del gioco. Con il kit (in ordine) e il livello d'apprendimento di ogni mossa
 * del learnset (learnsets.json, il più basso della linea): il gioco le offre solo da un certo livello. Solo le specie con id ≤ maxDex della stagione.
 */
function speciesToMons(d: DataSet, c: Candidates, gameMoves: Set<string>, w: Warnings): { mons: Mon[]; skipped: number; fallback: number } {
  const all = d.species ?? []
  const species = all.filter(s => isObj(s) && isMon(s))
  if (species.length < all.length) w.add(`mons: ${all.length - species.length} voci di pokemon.json senza tipi o statistiche valide (scartate)`)
  const byId = new Map(species.map(s => [s.id as number, s]))
  const out: Mon[] = []
  let skipped = 0, fallback = 0
  const noPassive: string[] = [], noMoves: string[] = [], kitMissing: string[] = []
  for (const s of species) {
    const id = s.id as number
    if (c.maxDex !== null && id > c.maxDex) { skipped++; continue }
    const key = monKey(s)!
    if (c.mons.has(key)) continue
    // linea evolutiva all'indietro (con difesa dai cicli); il roster è quello del primo antenato che ne ha uno
    const line: Obj[] = []
    for (let x: Obj | undefined = s; x && !line.includes(x); x = byId.get(x.evoFrom as number)) line.push(x)
    const roster = line.map(x => c.roster.get(x.id as number)).find(Boolean)
    const kit = (roster?.kit as string[] | undefined) ?? []
    if (!roster) fallback++
    // una voce per mossa e roster (le evoluzioni condividono il roster del primo antenato)
    for (const k of kit) { const tag = `${k} (roster ${String(roster?.id)})`; if (!gameMoves.has(k) && !kitMissing.includes(tag)) kitMissing.push(tag) }
    const learn = new Set<string>(kit.filter(k => gameMoves.has(k)))
    // livello d'apprendimento di ogni mossa del learnset: il più basso della linea (gioco: specie e pre-evoluzioni)
    const learnLevels: Record<string, number> = {}
    for (const x of line) {
      for (const entry of d.learnsets?.get(x.id as number) ?? []) {
        const k = d.dexMoves?.get(entry[0] as number)?.key
        if (typeof k !== 'string' || !gameMoves.has(k)) continue
        learn.add(k)
        const lv = typeof entry[1] === 'number' && Number.isFinite(entry[1]) ? entry[1] : null
        if (lv !== null && !kit.includes(k)) learnLevels[k] = Math.min(learnLevels[k] ?? Infinity, lv)
      }
    }
    const firstAbility = Array.isArray(s.abilities) ? d.abilities?.get(s.abilities[0] as number)?.key : undefined
    const passive = [roster?.passive, firstAbility].find(x => typeof x === 'string' && x.length) as string | undefined
    if (!passive) noPassive.push(key)
    if (!learn.size) noMoves.push(key)
    c.mons.set(key, s)
    out.push({ key, name: str(s.name, key), types: monTypes(s)! as Mon['types'], base: findBaseStats(s)!, ...(passive ? { passive } : {}), learnable: [...learn],
      // kit del roster in ordine (si sbloccano per posizione) e livelli del learnset: per le mosse offerte per livello
      ...(kit.length ? { kit: [...kit] } : {}), ...(Object.keys(learnLevels).length ? { learnLevels } : {}), ...evoStageOf(s) })
  }
  if (kitMissing.length) w.add(`mons: ${kitMissing.length} mosse del kit del roster non trovate tra le mosse del gioco (scartate): ${sample(kitMissing)}`)
  if (noPassive.length) w.add(`mons: ${noPassive.length} senza passiva (né dal roster né da abilities.json): ${sample(noPassive)}`)
  if (noMoves.length) w.add(`mons: ${noMoves.length} senza mosse del gioco apprendibili: ${sample(noMoves)}`)
  return { mons: out, skipped, fallback }
}

/**
 * Voci ES→IT dai JSON di /data/ (nomi di Pokémon, abilità, tipi, mosse del gioco, strumenti), aggiunte
 * al dizionario senza sostituire quelle del bundle it-*.
 */
function localeDict(d: DataSet, mons: Mon[], raw: Map<string, Obj>, gameMoves: Set<string>): [string, string][] {
  const it = d.locale
  if (!it) return []
  const pairs: [string, string][] = []
  const add = (es: unknown, tr: unknown) => { if (typeof es === 'string' && typeof tr === 'string' && es && tr && es !== tr) pairs.push([es, tr]) }
  const itMap = (k: string): Obj => (isObj(it[k]) ? (it[k] as Obj) : {})
  for (const m of mons) add(m.name, itMap('pokemon')[String(raw.get(m.key)?.id)])
  for (const [id, a] of d.abilities ?? []) {
    const t = itMap('abilities')[String(id)]
    if (isObj(t)) { add(a.name, t.name); add(a.desc, t.desc) }
  }
  const names = isObj(d.typeTable?.names) ? (d.typeTable!.names as Obj) : {}
  for (const [t, es] of Object.entries(names)) add(es, itMap('types')[t])
  for (const [id, m] of d.dexMoves ?? []) if (gameMoves.has(m.key as string)) add(m.name, itMap('moves')[String(id)])
  for (const [k, info] of d.itemInfo ?? []) { const t = itMap('items')[k]; if (isObj(t)) add(info.name, t.name) }
  return pairs
}

export function extractGameData(
  modules: Record<string, Record<string, unknown>>,
  meta: { version: string; extractedAt: string },
  /** JSON di /data/ (percorso → contenuto) */
  files: Record<string, unknown> = {},
  /** Dati letti come testo dai bundle (vedi findPassiveSpeciesRules). */
  text: { passiveSpeciesRules?: PassiveSpeciesRule[]; roster?: RosterEntry[] } = {},
): Extraction {
  const w = new Warnings()
  const c = collect(modules, w)
  // roster letto dal testo (array privati dei moduli, v0.10.45): completa quello esportato, che vince per id
  for (const e of text.roster ?? []) if (!c.roster.has(e.id)) c.roster.set(e.id, { ...e, kit: [...e.kit] })
  const d = readDataSet(files, w)
  const abilityByKey = new Map([...(d.abilities?.values() ?? [])].map(a => [a.key as string, a]))
  const bundleMons = [...c.mons.values()].map(m => normMon(m, w))
  const moves = [...c.moves.values()].map(m => normMove(m, w))
  const gameMoves = new Set(moves.map(m => m.key))
  const fromData = speciesToMons(d, c, gameMoves, w)
  const rosterNote = { entries: c.roster.size, fallback: fromData.fallback, mons: fromData.mons.length }
  const rosterProblem = rosterIssue(rosterNote)
  if (rosterProblem) w.add(`ATTENZIONE: ${rosterProblem}`)
  const typeChart = c.typeChart ?? (d.typeTable ? typeTableToChart(d.typeTable) : null)
  const data: GameData = {
    version: meta.version,
    extractedAt: meta.extractedAt,
    mons: [...bundleMons, ...fromData.mons],
    moves,
    fusions: [...c.fusions.values()].map(f => normFusion(f, w)),
    items: [...c.items.values()].map(i => normItem(i, w, d.itemInfo ?? undefined)),
    relics: [...c.relics.values()].map(r => normRelic(r, w)),
    passives: [...c.passives].map(([k, p]) => normPassive(k, p, w, abilityByKey)),
    typeChart: normTypeChart(typeChart),
  }
  const allMons = [...bundleMons, ...fromData.mons]
  // Statistiche della linea (lineStats del gioco) e indice id di specie → chiave dei Pokémon estratti.
  const keyById = new Map<number, string>()
  for (const m of allMons) { const id = c.mons.get(m.key)?.id; if (typeof id === 'number') keyById.set(id, m.key) }
  if (!c.forms) w.add('forme di Johto non trovate nei bundle: le statistiche della linea le contano come evoluzioni')
  const lines = lineBases((d.species ?? []).filter(isObj), c.maxDex, new Set(c.forms ?? []))
  for (const m of allMons) {
    const id = c.mons.get(m.key)?.id
    const lb = typeof id === 'number' ? lines.get(id) : undefined
    if (lb) m.lineBase = lb
  }
  // Livelli di evoluzione nella partita (gioco: roster, poi livello della specie con la formula di runEvolution)
  const evo = evoLines((d.species ?? []).filter(isObj), c.maxDex, new Set(c.forms ?? []), c.roster)
  for (const m of allMons) {
    const id = c.mons.get(m.key)?.id
    const e = typeof id === 'number' ? evo.get(id) : undefined
    const from = e?.from !== undefined ? keyById.get(e.from) : undefined
    if (from) m.evoFrom = from
    if (e?.levels.length && from) m.evoLevels = e.levels
  }
  if (allMons.length && !allMons.some(m => m.lineBase)) w.add('statistiche della linea evolutiva non calcolabili (pokemon.json mancante?): uso le statistiche della specie')
  const maps = normMaps(c.maps, d.species, allMons, w)
  if (maps.length) data.maps = maps
  const lab = normLab(c.lab, w)
  if (lab.length) data.lab = lab
  const vitamins = normVitamins(c.vitamins, w)
  if (vitamins.length) data.vitamins = vitamins
  if (c.archetypes) {
    const arch: NonNullable<GameData['archetypes']> = {}
    for (const [k, v] of Object.entries(c.archetypes)) arch[k as MoveDef['arch']] = { stats: [...((v as Obj).stats as UpgradeStat[])] }
    data.archetypes = arch
  } else w.add('tabella degli archetipi non trovata: miglioramenti dei livelli delle mosse non valutati')
  const extras = normSpeciesExtras(c.speciesExtras, text.passiveSpeciesRules ?? [], keyById, w)
  if (extras.length) data.speciesExtras = extras
  if (Object.keys(c.dict).length) data.dict = c.dict
  else w.add('dizionario ES→IT non trovato nel bundle it-*')
  const extra = localeDict(d, fromData.mons, c.mons, gameMoves)
  if (extra.length) {
    const dict = data.dict ?? (Object.create(null) as Record<string, string>)
    for (const [es, tr] of extra) if (!Object.hasOwn(dict, es)) dict[es] = tr
    data.dict = dict
  }
  return {
    data, warnings: w.list(), raw: { mons: c.mons, moves: c.moves }, functions: c.functions,
    notes: { speciesOutsideDex: fromData.skipped, maxDex: c.maxDex, roster: rosterNote },
  }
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

/**
 * Roster rotto: nessuna voce, oppure più della metà dei Pokémon di pokemon.json senza voce nella linea (passiva dalla
 * prima abilità invece di quella del roster, nessun kit). Con la v0.10.42 sono 40 su 251. null se va bene.
 */
export function rosterIssue(n: { entries: number; fallback: number; mons: number }): string | null {
  if (!n.mons) return null
  if (!n.entries) return 'roster giocabile non trovato nei bundle (né esportato né come letterale): nessun kit e passive dalla prima abilità'
  if (n.fallback > n.mons / 2) return `${n.fallback} Pokémon su ${n.mons} senza voce del roster nella linea (${n.entries} voci trovate): passive dalla prima abilità e nessun kit`
  return null
}

/** Ferma l'estrazione se il roster è rotto (vedi rosterIssue): passive e kit sbagliati per quasi tutti i Pokémon. */
export function checkRoster(ex: Pick<Extraction, 'notes'>): void {
  const issue = ex.notes ? rosterIssue(ex.notes.roster) : null
  if (issue) throw new Error(`Roster non riconosciuto, i bundle sono cambiati: ${issue}`)
}

function bundleTexts(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const f of readdirSync(join(dir, 'assets'))) if (/\.js$/.test(f)) files[f] = readFileSync(join(dir, 'assets', f), 'utf8')
  return files
}

/** Roster giocabile dai bundle JS, letti come testo (anche gli array non esportati, vedi roster.ts). */
export function readRoster(dir: string): ReturnType<typeof findRoster> {
  return findRoster(bundleTexts(dir))
}

/** Direttore delle apparizioni dai bundle JS, letti come testo. */
export function readDirector(dir: string): DirectorResult {
  return findDirector(bundleTexts(dir))
}

/** Lotte con i boss, modalità senza fine e Prórroga dai bundle JS, letti come testo. */
export function readRunModes(dir: string): ModesResult {
  return findRunModes(bundleTexts(dir))
}

/** Livelli di difficoltà dai bundle JS, letti come testo. */
export function readDifficulties(dir: string): DifficultyResult {
  return findDifficulties(bundleTexts(dir))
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

export interface ArmorFormula {
  /** costante K di riduzione = armatura / (armatura + K) */
  k: number
  /** riduzione massima */
  cap: number | null
  /** armatura dalle statistiche base: def × perDef + spd × perSpd, ciascuna normalizzata (stat / BST × 6) */
  perDef: number | null
  perSpd: number | null
}

/**
 * Cerca nel testo di un bundle (mai eseguito) la riduzione dei danni dell'armatura, nella forma
 * `Math.min(CAP, x / (x + K))`, e il calcolo dell'armatura `armor: A*f(e.def) + B*f(e.spd)`.
 */
export function findArmorFormula(code: string): ArmorFormula | null {
  const red = /Math\.min\(\s*([\w$.]+)\s*,\s*([\w$]+)\s*\/\s*\(\s*\2\s*\+\s*(\d+(?:\.\d+)?)\s*\)\s*\)/.exec(code)
  if (!red) return null
  const capSrc = red[1]!
  let cap: number | null = Number.isFinite(Number(capSrc)) ? Number(capSrc) : null
  if (cap === null) {
    const m = new RegExp(String.raw`(?:^|[^\w$.])${capSrc.replace(/\$/g, '\\$')}\s*=\s*(\d*\.?\d+(?:e-?\d+)?)`).exec(code)
    if (m) cap = Number(m[1])
  }
  const st = /armor\s*[:=]\s*(\d*\.?\d+)\s*\*\s*[\w$]+\(\s*[\w$]+\.def\s*\)\s*\+\s*(\d*\.?\d+)\s*\*\s*[\w$]+\(\s*[\w$]+\.spd\s*\)/.exec(code)
  return { k: Number(red[3]), cap, perDef: st ? Number(st[1]) : null, perSpd: st ? Number(st[2]) : null }
}

/** Descrizione breve (non codice) della formula dell'armatura, per docs/reference/armor.txt. */
export function describeArmor(f: ArmorFormula, source: string, version: string): string[] {
  const n = (x: number) => String(x).replace('.', ',')
  const lines = [
    `# Riduzione danni dell'armatura (${version}, letta come testo da ${source})`,
    '',
    `- Riduzione = armatura / (armatura + ${n(f.k)})${f.cap !== null ? `, al massimo ${n(f.cap)}` : ''}. È la frazione di danno tolta: la scheda del gioco la mostra come "-X%".`,
    `- Esempi: ${[10, 45, 100].map(a => `${a} armatura → -${Math.round((a / (a + f.k)) * 100)}%`).join(', ')}.`,
    '- Con armatura negativa la riduzione è negativa (danno in più, mostrato come "+X%"); un valore non numerico vale 0.',
  ]
  if (f.perDef !== null && f.perSpd !== null) {
    lines.push(`- Armatura di base = ${n(f.perDef)} × Def normalizzata + ${n(f.perSpd)} × Dif. Sp. normalizzata, dove normalizzata = statistica / (somma delle 6 statistiche base) × 6; poi si aggiungono i mod "armor" (add) di strumenti, reliquie, passive e vitamine.`)
  }
  return lines
}

/**
 * Cosa scrivere per l'armatura: `doc` è la descrizione in prosa per docs/reference/armor.txt (solo se la
 * formula è stata riconosciuta); `candidates` sono i frammenti di codice di main-*.js da tenere nella cache,
 * mai nel repository, quando la formula non si riconosce.
 */
export function planArmorOutput(dir: string, version: string): { doc: string | null; candidates: string | null; source: string | null } {
  // La formula sta nel bundle stats-*; se non si trova lì, si cerca negli altri e poi si ripiega sui frammenti di main-*.js.
  const assetFiles = readdirSync(join(dir, 'assets')).filter(f => f.endsWith('.js')).sort((a, b) => Number(!a.startsWith('stats-')) - Number(!b.startsWith('stats-')))
  for (const f of assetFiles) {
    const found = findArmorFormula(readFileSync(join(dir, 'assets', f), 'utf8'))
    if (found) return { doc: describeArmor(found, f, version).join('\n') + '\n', candidates: null, source: f }
  }
  const mainBundle = assetFiles.find(f => /^main-.*\.js$/.test(f))
  const snippets = mainBundle ? findArmorSnippets(readFileSync(join(dir, 'assets', mainBundle), 'utf8')) : []
  const candidates = [
    `# Riduzione danni dell'armatura: frammenti candidati da ${mainBundle ?? '(main-*.js non trovato)'} (${version}), letti solo come testo.`,
    '# Codice del gioco: resta nella cache locale, non va copiato nel repository. Da verificare a mano.',
    '',
    ...(snippets.length ? snippets.flatMap((x, i) => [`## candidato ${i + 1}`, x, '']) : ['(nessun candidato trovato)']),
  ].join('\n') + '\n'
  return { doc: null, candidates, source: mainBundle ?? null }
}

export function formatSummary(data: GameData, warnings: string[]): string {
  const lines = [
    `Versione ${data.version} (${data.extractedAt})`,
    `  mons ${data.mons.length}, moves ${data.moves.length}, fusions ${data.fusions.length}, items ${data.items.length}, relics ${data.relics.length}, passives ${data.passives.length}, typeChart ${Object.keys(data.typeChart).length} tipi, dict ${Object.keys(data.dict ?? {}).length} voci, maps ${data.maps?.length ?? 0}, lab ${data.lab?.length ?? 0}, vitamins ${data.vitamins?.length ?? 0}, speciesExtras ${data.speciesExtras?.length ?? 0}, lineBase ${data.mons.filter(m => m.lineBase).length}, archetypes ${Object.keys(data.archetypes ?? {}).length}, fusioni con copie ${data.fusions.filter(f => f.repeats).length}`,
  ]
  if (warnings.length) lines.push(`Avvisi (${warnings.length}):`, ...warnings.map(w => `  - ${w}`))
  return lines.join('\n')
}

// ---------------------------------------------------------------- main

/** JSON di `dir/data/` (anche in sottocartelle), per percorso relativo; letti solo come dati. */
export function readDataFiles(dir: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const base = join(dir, 'data')
  const go = (rel: string) => {
    let entries: string[]
    try { entries = readdirSync(join(base, rel)) } catch { return }
    for (const f of entries.sort()) {
      const r = rel ? `${rel}/${f}` : f
      if (f.endsWith('.json')) out[r] = JSON.parse(readFileSync(join(base, r), 'utf8')) as unknown
      else if (!f.includes('.')) go(r)
    }
  }
  go('')
  return out
}

/** Passiva del gioco nota per avere effetti a runtime (Robo, `extraMods`): serve a riconoscere la funzione di ricerca. */
export const HOOK_PROBE_PASSIVE = 'pickpocket'

/**
 * Gli effetti a runtime delle passive (afterHit, onDodge, extraMods, …) stanno in tabelle non esportate,
 * raggiungibili solo con la funzione del gioco `passiva → effetti`: la si cerca tra le funzioni di moves-*
 * (risultato = oggetto con funzioni, tra cui `extraMods`, per HOOK_PROBE_PASSIVE) e la si chiama per ogni
 * passiva; quelle con effetti diventano `conditional`. Se non si trova, si avvisa e non si cambia nulla.
 */
async function markConditionalPassives(session: Pick<Awaited<ReturnType<typeof openGame>>, 'call'>, ex: Extraction, warn: (m: string) => void = m => console.warn(`Attenzione: ${m}`)): Promise<void> {
  const hasFns = (v: unknown) => isObj(v) && Object.values(v).some(x => x instanceof FnHandle)
  let finder: FnRef | null = null
  for (const ref of ex.functions.filter(r => r.file.startsWith('moves-'))) {
    try {
      const v = await session.call(ref.fn, [HOOK_PROBE_PASSIVE], { timeoutMs: 500 })
      if (hasFns(v) && isObj(v) && v.extraMods instanceof FnHandle) { finder = ref; break }
    } catch { /* probe fallita: si prova la successiva */ }
  }
  if (!finder) { warn('funzione degli effetti a runtime delle passive non trovata: le passive con soli effetti a runtime non sono segnalate'); return }
  let n = 0
  for (const p of ex.data.passives) {
    try {
      if (hasFns(await session.call(finder.fn, [p.key], { timeoutMs: 500 }))) { if (!p.conditional) n++; p.conditional = true }
    } catch { warn(`passive/${p.key}: effetti a runtime non verificabili`) }
  }
  console.log(`Passive con effetti a runtime: ${n} in più (funzione ${finder.path} di ${finder.file})`)
}

/** Regole "passiva + specie" dal testo dei bundle (mai eseguito): la prima cartella di asset che ne contiene. */
export function readPassiveSpeciesRules(dir: string): PassiveSpeciesRule[] {
  let files: string[]
  try { files = readdirSync(join(dir, 'assets')).filter(f => f.endsWith('.js')).sort() } catch { return [] }
  for (const f of files) {
    const rules = findPassiveSpeciesRules(readFileSync(join(dir, 'assets', f), 'utf8'))
    if (rules.length) return rules
  }
  return []
}

const writeJson = (p: string, v: unknown) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(v, null, 2) + '\n') }

export interface MainDeps {
  download?: () => Promise<{ version: string; dir: string; warnings?: string[] }>
  open?: typeof openGame
  thresholds?: (data: GameData) => void
}

/**
 * Esegue l'estrazione completa. Tutti i file vengono scritti insieme, solo alla fine,
 * dopo che soglie, schema e golden sono andati a buon fine.
 */
export async function main(root = process.cwd(), deps: MainDeps = {}): Promise<void> {
  const { version, dir, warnings: dlWarnings = [] } = await (deps.download ?? (() => downloadAssets({ cacheRoot: join(root, '.cache') })))()
  if (dlWarnings.length) {
    console.warn(`Attenzione: ${dlWarnings.length} riferimenti interni ai bundle non trovati (404), saltati:`)
    for (const w of dlWarnings) console.warn(`  - ${w}`)
  }
  const session = await (deps.open ?? openGame)(dir, { log: m => console.log(m) })
  try {
    for (const [f, e] of Object.entries(session.errors)) console.warn(`Import fallito per ${f}: ${e.split('\n')[0]}`)
    for (const w of session.warnings) console.warn(`Attenzione: ${w}`)
    // Le mosse vere non sono dati esportati: il gioco le costruisce dai JSON di /data/ con una sua funzione.
    // Un errore qui non deve impedire la diagnosi delle soglie: si avvisa e si prosegue senza.
    const runWarnings: string[] = []
    let built: BuiltMoves | null = null
    if (typeof session.buildGameMoves === 'function') {
      try {
        const r = await session.buildGameMoves()
        built = r.built
        runWarnings.push(...r.warnings)
      } catch (e) {
        runWarnings.push(`costruzione delle mosse fallita, proseguo senza: ${(e as Error).message.split('\n')[0]}`)
      }
    }
    if (built) console.log(`Mosse costruite dal gioco: ${built.moves.length} (funzione ${built.fn} di ${built.file})`)
    else runWarnings.push('registro o costruttore delle mosse non trovato: niente mosse vere (solo quelle esportate dai bundle)')
    if (session.stubbed?.length) console.log(`  file di /data/ non scaricati e serviti vuoti al registro: ${session.stubbed.join(', ')}`)
    for (const w of runWarnings) console.warn(`Attenzione: ${w}`)
    const modules = built ? { ...session.modules, [`${built.file}#mosse-costruite`]: { moves: built.moves } } : session.modules
    const roster = readRoster(dir)
    const ex = extractGameData(modules, { version, extractedAt: new Date().toISOString() }, readDataFiles(dir), { passiveSpeciesRules: readPassiveSpeciesRules(dir), roster: roster.entries })
    console.log(formatSummary(ex.data, [...runWarnings, ...ex.warnings]))
    if (ex.notes) console.log(`  roster: ${ex.notes.roster.entries} voci${roster.sources.length ? ` (lette anche dal testo di ${roster.sources.join(', ')})` : ''}; ${ex.notes.roster.fallback} Pokémon su ${ex.notes.roster.mons} senza voce nella linea`)
    if (ex.notes?.maxDex) console.log(`  specie fino alla n. ${ex.notes.maxDex} (maxDex della stagione); ${ex.notes.speciesOutsideDex} specie di pokemon.json oltre il limite non incluse`)
    try {
      (deps.thresholds ?? checkThresholds)(ex.data)
    } catch (e) {
      const failed = Object.keys(session.errors)
      if (!failed.length) throw e
      throw new Error(`${(e as Error).message}. Attenzione: ${failed.length} bundle non importati (${failed.join(', ')}), `
        + 'i conteggi bassi possono dipendere da questo e non dai detector (vedi gli avvisi sopra).')
    }
    checkRoster(ex)
    await markConditionalPassives(session, ex)
    const dir4 = readDirector(dir)
    if (dir4.director) { ex.data.director = dir4.director; console.log(`  direttore delle apparizioni: ${Object.keys(dir4.director).length} costanti (${[...new Set(Object.values(dir4.sources))].join(', ')})`) }
    else console.warn(`Attenzione: direttore delle apparizioni non riconosciuto (mancano ${dir4.missing.join(', ')}): pressione dei nemici non valutata`)
    const tiers = readDifficulties(dir)
    if (tiers.difficulties) { ex.data.difficulties = tiers.difficulties; console.log(`  difficoltà: ${tiers.difficulties.map(t => t.name).join(', ')} (${[...new Set(Object.values(tiers.sources))].join(', ')})`) }
    else console.warn(`Attenzione: livelli di difficoltà non riconosciuti (mancano ${tiers.missing.join(', ')}): solo la difficoltà normale`)
    const modes = readRunModes(dir)
    const where = (b: string) => [...new Set(Object.entries(modes.sources).filter(([k]) => k.startsWith(`${b}.`)).map(([, v]) => v))].join(', ')
    if (modes.bossFights) { ex.data.bossFights = modes.bossFights; console.log(`  lotte con i boss (${where('boss')})`) }
    if (modes.bossStrikes) { ex.data.bossStrikes = modes.bossStrikes; console.log(`  colpi dei boss: ${modes.bossStrikes.hits.length} (${where('colpi dei boss')})`) }
    if (modes.endless) { ex.data.endless = modes.endless; console.log(`  modalità senza fine (${where('senza fine')})`) }
    if (modes.overtime) { ex.data.overtime = modes.overtime; console.log(`  Prórroga (${where('Prórroga')})`) }
    if (modes.missing.length) console.warn(`Attenzione: modalità della partita non riconosciute del tutto (mancano ${modes.missing.join(', ')}): quei blocchi non sono scritti e i relativi obiettivi restano approssimati`)
    // Si valida con lo schema ma si scrive l'oggetto originale: l'output di zod scarta le chiavi "__proto__" del dizionario.
    gameDataSchema.parse(ex.data)
    const golden = await generateGolden((fn, args) => session.call(fn, args), ex)
    const armor = planArmorOutput(dir, version)

    writeJson(join(root, 'data/game-data.json'), ex.data)
    // id numerici per il codice build del gioco (Build → Importa codice): non toccano game-data né la classifica
    writeGameIds(root, dir, ex.data)
    writeJson(join(root, 'tests/golden/stats.json'), golden.stats)
    writeJson(join(root, 'tests/golden/fusion.json'), golden.fusion)
    if (armor.doc) {
      mkdirSync(join(root, 'docs/reference'), { recursive: true })
      writeFileSync(join(root, 'docs/reference/armor.txt'), armor.doc)
    } else {
      writeFileSync(join(dir, 'armor-candidates.txt'), armor.candidates!)
      console.warn(`Attenzione: formula dell'armatura non riconosciuta; frammenti candidati in ${join(dir, 'armor-candidates.txt')} (docs/reference/armor.txt non modificato)`)
    }
    console.log(`Scritti data/game-data.json, tests/golden/stats.json (${golden.stats.length} casi), tests/golden/fusion.json (${golden.fusion.length} casi)${armor.doc ? `, docs/reference/armor.txt (formula da ${armor.source})` : ''}`)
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

/**
 * Effetti a runtime di strumenti e Reliquie (colpi, critici, bajas, timer, PS bassi, stati), come valori ATTESI
 * in regime stazionario, con i numeri letti dai bundle del gioco (parafrasati in ogni commento). La tabella
 * data/runtime-effects.ts dice quali sono valutati, stimati, neutri, di economia o non valutati.
 *
 * Ipotesi comuni del motore (stime):
 * - un effetto ad area colpisce `area` bersagli, come il danno alle ondate delle mosse (DPS × area); uno su
 *   un solo nemico ne colpisce uno;
 * - uno stato applicato con frequenza λ (per bersaglio) e durata D copre il bersaglio una frazione 1 − e^(−λD)
 *   del tempo (si assume che il nemico viva abbastanza da essere colpito più volte);
 * - i colpi extra non fissi passano per la stessa catena del danno delle mosse (extraHit) e per i moltiplicatori
 *   dei colpi qui sotto; quelli fissi (Gemelo, Prisma) prendono una parte del colpo che li genera.
 */
import { CLASSIC_EVENT_TIMES, ENDLESS_EVENTS, EVENTS_EARLY, EVENTS_EARLY_MIN, ZONE_SECONDS } from '../../data/director-events'
import { PASSIVE_RUNTIME } from '../../data/passive-runtime'
import { RUNTIME_EFFECTS } from '../../data/runtime-effects'
import { TYPE_ITEMS } from '../../data/special-effects'
import {
  ULT_BASE, ULT_COMMON_CAP, ULT_IFRAMES_EXTRA, ULT_MAX_STAGE, ULT_PASSIVE_SECS, ULT_PER_LEVEL, ULT_PER_STAGE, ZONE_DMG_MUL, ultOf,
} from '../../data/ultimate'
import { critFactor, extraHit } from './combat'
import { AMBER_ALLY, POWER_ALTAR } from '../../data/map-elements'
import { MAP_SOURCE, hasAmber, powerUptime } from './mapmods'
import type { DpsCtx } from './combat'
import { baseStatsFor } from './effects'
import { emptyPassiveFx, passiveFx } from './passives'
import { growthStage } from './stats'
import type { Build, GameData, MoveClass, Mon, Objective, PkType, StatBlock } from './types'

/** Una mossa (o fusione) della build: DPS per bersaglio sulle ondate e sui boss, danno alle ondate, colpi al secondo per bersaglio. */
export interface MovePart {
  key: string; arch: string; type: PkType; cls: MoveClass; status: string | null; statusChance: number; mob: number; boss: number; clear: number; hits: number; cd: number
  /** Portata della mossa (m, combat.ts moveReach): senza, il raggio di mira (AIM_DEFAULT). */
  reach?: number
}
/** Portata di una mossa senza dato (raggio di mira tipico del gioco). */
export const AIM_DEFAULT = 14
/**
 * Posizione dei nemici (stima del motore): l'orda è uniforme intorno a te, quindi i colpi di una mossa cadono su
 * nemici sparsi in modo uniforme nel cerchio della sua portata. Quota dei colpi entro `r` m e oltre `r` m.
 */
export const shareWithin = (p: Pick<MovePart, 'reach'>, r: number): number => Math.min(1, (r / Math.max(1e-6, p.reach ?? AIM_DEFAULT)) ** 2)
export const shareBeyond = (p: Pick<MovePart, 'reach'>, r: number): number => 1 - shareWithin(p, r)

/** Salvataggio da un colpo letale: PS dopo (frazione dei PS massimi + scudo, oppure PS fissi), invulnerabilità, una volta per zona o per partita, ricarica. */
export interface Rescue {
  key: string; frac: number; flat: number; iframes: number; perZone: boolean; cd: number
  /** Danno ad area quando scatta (somma sui bersagli delle ondate; `burstType` solo per il calcolo). */
  burst?: number; burstType?: PkType
}
/** Effetto sotto una soglia di PS (frazione dei PS massimi): scudo o cura in PS, invulnerabilità, ricarica. */
export interface LowHp { key: string; below: number; add: number; iframes: number; cd: number }
/** Parametri dei moltiplicatori che dipendono dallo stato della partita (colpi ricevuti, bajas, PS). */
export interface Dyn {
  metronome: number; claw: { kills: number; step: number; max: number } | null; cell: number; reaper: number
  amber: { above: number; dmg: number } | null; adrenaline: number; abyss: { step: number; max: number; secs: number } | null
  fast: number; lure: number
  /** Caramelo Furia nella build (un solo moltiplicatore, non per copia). */
  rage: boolean
  /** Passive: sotto `below` dei PS danno × mul (Mar Llamas e simili). */
  pinch?: { below: number; mul: number } | null
  /** Passive: Impulso (cariche senza danni), Rivalidad (élite sconfitte), Aprendiz (bajas della partita). */
  speedBoost?: boolean; rivalry?: boolean; apprentice?: boolean
  /** Marabunta (e-swarm): +1% ogni `per` nemici vicini, al più `max`. */
  swarm?: { per: number; max: number } | null
}
/** Effetti che la simulazione delle ondate applica passo per passo (vedi pressure.ts). */
export interface RtSim {
  /** Danno agli altri nemici per baja (somma sui bersagli); in più per baja di élite. */
  perKill: number; perKillElite: number
  /** PS recuperati per baja (× cure della modalità). */
  perKillHeal: number
  /** Danno per schivata (somma sui bersagli), al più dodgeCap schivate al secondo. */
  perDodge: number; dodgeCap: number
  /** Danno a chi ti tocca per colpo ricevuto (spine). */
  thorns: number
  /** Periodi (s) dei colpi bloccati del tutto e di quelli dimezzati. */
  blocks: number[]; halves: number[]
  /** Frazione del tempo in cui tutti i nemici vicini sono fermi (tempo fermato): contatti evitati. */
  contactCut: number
  /** Frazione dei nemici fermi per stati di controllo (storditi, congelati, addormentati): contano solo gli altri. */
  ccCut: number
  /** Moltiplicatore del danno sulle élite. */
  eliteMul: number
  /** Parte del danno subito che torna come cura (Campana Clara). */
  healTaken: number
  /** Scudo rigenerato al secondo (non è una cura: non scala con le cure). */
  shieldHps: number
  rescues: Rescue[]; lowHp: LowHp[]; dyn: Dyn
  /** Riduzione fissa di ogni colpo ricevuto (PS), il colpo resta almeno il 25%. */
  hitCut?: number
  /** Il primo colpo ogni `every` s ridotto di `frac`. */
  cuts?: { every: number; frac: number }[]
  /** A PS pieni il danno ricevuto è dimezzato (Multiescamas). */
  fullHalf?: boolean
  /** Ogni `every` s torni ai PS di `back` s prima, se erano almeno `min` × PS massimi in più (Viaje en el Tiempo). */
  rewind?: { every: number; back: number; min: number }
}
export interface RuntimeOut {
  mob: number; boss: number; clear: number
  /** PS al secondo in più (già × cure). */
  heal: number
  sim: RtSim
  /** Moltiplicatore dinamico contro i boss (stato prudente: colpito di continuo, nessuna baja). */
  bossDyn: number
  /** Sorgenti valutate con un'ipotesi del motore. */
  estimated: string[]
  /** Danno da contatto delle ondate × questo (passive che indeboliscono i nemici vicini). */
  takenMul: number
}

/** Modalità e difficoltà della partita (gli effetti legati agli eventi del direttore ne dipendono). */
export interface RtCtx { objective: Objective; tier: number }

/** Stato della partita per i moltiplicatori dinamici. */
export interface DynState {
  lambda: number; killRate: number; kills: number; hpFrac: number; eliteKills: number
  /** Nemici vivi della simulazione (per Marabunta: ipotesi, tutti intorno a te entro 12 m). */
  alive?: number
}

/** Durate di base degli stati (gioco: × durata; quelli segnati × 0,35 sui jefes). */
const STATUS_SECS: Record<string, { secs: number; boss: boolean }> = {
  burn: { secs: 3, boss: false }, poison: { secs: 5, boss: false }, paralysis: { secs: 3, boss: false },
  frozen: { secs: 1.6, boss: true }, sleep: { secs: 3, boss: true }, confusion: { secs: 3, boss: true },
  wet: { secs: 5, boss: false }, curse: { secs: 4, boss: false }, healblock: { secs: 6, boss: false },
  charm: { secs: 3, boss: true }, root: { secs: 2, boss: true }, stun: { secs: 0.5, boss: true },
}
/** Riduzione delle durate degli stati di controllo sui jefes (gioco). */
export const BOSS_CC = 0.35
/** Stato del gioco per lo stato di una mossa (es. trap → enraizar). */
const STATUS_OF: Record<string, string> = {
  burn: 'burn', poison: 'poison', paralysis: 'paralysis', freeze: 'freeze', sleep: 'sleep', yawn: 'sleep', confusion: 'confusion',
  trap: 'root', 'leech-seed': 'root', root: 'root', 'heal-block': 'healblock', embargo: 'healblock', healblock: 'healblock',
  infatuation: 'charm', charm: 'charm', nightmare: 'curse', curse: 'curse', wet: 'wet', stun: 'stun',
}
const PLAIN_STATUSES = ['burn', 'paralysis', 'confusion', 'wet', 'curse', 'healblock', 'charm', 'root'] as const
const ALL_STATUSES = ['burn', 'poison', 'paralysis', 'frozen', 'sleep', 'confusion', 'wet', 'curse', 'healblock', 'charm', 'root', 'stun'] as const
const DYN_KEYS = ['metronome', 'cell-battery', 'adrenaline-orb', 'fast-ball', 'lure-ball', 'u-claw', 'rage-candy-bar'] as const
/** Probabilità di stato per colpo degli strumenti (per copia, × probabilità di stati). */
const ITEM_PROCS: Record<string, [string, number]> = {
  'flame-orb': ['burn', 0.05], 'toxic-orb': ['poison', 0.06], 'snowball': ['freeze', 0.06], 'grip-claw': ['root', 0.06],
  'love-ball': ['charm', 0.05], 'awakening': ['sleep', 0.025],
}

/** Numero atteso di eventi di Poisson (frequenza k) prima di una pausa più lunga di `w` s (serie, catene). */
const chain = (k: number, w: number) => Math.expm1(Math.min(30, Math.max(0, k) * w))
/** E[min(cap, a·T)] con T esponenziale di frequenza λ (età dall'ultimo colpo ricevuto). */
const capped = (a: number, cap: number, lambda: number) =>
  a <= 0 ? 0 : lambda <= 1e-9 ? cap : (a / lambda) * (1 - Math.exp(-(cap / a) * lambda))

/** Moltiplicatore del danno dei parametri dinamici nello stato `st` (prodotto di parti separate, come il gioco). */
export function dynMul(d: Dyn, st: DynState): number {
  let m = 1
  // Metrónomo: +2% per secondo senza colpi, fino a +40% per copia (età dall'ultimo colpo ~ esponenziale)
  if (d.metronome) m *= 1 + capped(0.02, 0.4, st.lambda) * d.metronome
  // Garra (u-claw): +step ogni `kills` bajas senza colpi, al più max
  if (d.claw) m *= 1 + capped(d.claw.step * st.killRate / d.claw.kills, d.claw.max, st.lambda)
  // Tela Segadora: +1% ogni 100 bajas della partita, al più +30% per copia
  if (d.reaper) m *= 1 + Math.min(0.3, Math.floor(st.kills / 100) * 0.01) * d.reaper
  // Pila: +1,5% velocità d'attacco ogni 10 bajas di serie (si perde dopo 3 s senza bajas), al più +25% per copia
  if (d.cell) m *= 1 + Math.min(0.25, Math.floor(chain(st.killRate, 3) / 10) * 0.015) * d.cell
  // Ámbar: con più di `above` dei PS
  if (d.amber && st.hpFrac > d.amber.above) m *= 1 + d.amber.dmg
  // Orbe Adrenalina: 3 s di +12% velocità d'attacco per copia dopo ogni colpo ricevuto
  if (d.adrenaline) m *= 1 + 0.12 * d.adrenaline * (1 - Math.exp(-3 * st.lambda))
  // Abismo: ogni remate +step per `secs` s, al più max (remates ≈ bajas dei nemici comuni)
  if (d.abyss) m *= 1 + Math.min(d.abyss.max, d.abyss.step * chain(st.killRate, d.abyss.secs))
  // Rapid Ball (Frenesí): +1 per baja, −6 al secondo, al più 140; ognuno +0,25% (modello a flusso)
  if (d.fast) m *= 1 + 0.0025 * (st.killRate > 6 ? 140 : 0)
  // Caramelo Furia: più danno con meno PS (dai PS della simulazione), lo stesso con una o più copie
  if (d.rage) m *= 1 + RAGE_MAX * Math.min(1, Math.max(0, (1 - st.hpFrac) / RAGE_SPAN))
  // Lure Ball: +2% per copia per élite sconfitta nella zona, al più +20%
  if (d.lure) m *= 1 + Math.min(0.2, 0.02 * d.lure * st.eliteKills)
  // passive: sotto la soglia dei PS
  if (d.pinch && st.hpFrac < d.pinch.below) m *= d.pinch.mul
  // Impulso: una carica ogni 20 s senza danni (+5% velocità d'attacco, al più 5), un colpo ne toglie una
  if (d.speedBoost) m *= 1 + capped(0.05 / 20, 0.25, st.lambda)
  // Rivalidad: ×1,01 per élite, Alfa o jefe sconfitto (fino a ×1,25; élite della zona, prudente)
  if (d.rivalry) m *= 1 + Math.min(0.25, 0.01 * st.eliteKills)
  // Aprendiz: +1% ogni 150 bajas della partita (fino a +15%)
  if (d.apprentice) m *= 1 + Math.min(0.15, Math.floor(st.kills / 150) * 0.01)
  // Marabunta: +1% ogni `per` nemici entro 12 m (i vivi della simulazione, l'orda ti sta intorno), al più `max`
  if (d.swarm) m *= 1 + Math.min(d.swarm.max, Math.floor((st.alive ?? 0) / d.swarm.per) * 0.01)
  return m
}

/** La specie può ancora evolvere (le statistiche della linea non sono le sue). */
export function canEvolve(mon: Mon): boolean {
  const l = mon.lineBase
  if (!l) return false
  const b = mon.base
  return l.hp !== b.hp || l.atk !== b.atk || l.def !== b.def || l.spa !== b.spa || l.spd !== b.spd || l.spe !== b.spe
}

/** Parametri delle Reliquie per chiave (cache per GameData). */
const paramsCache = new WeakMap<GameData, Map<string, Record<string, number>>>()
/** Lo scudo si ricarica dopo 3 s senza colpi (gioco). */
export const SHIELD_REGEN_DELAY = 3

function relicParams(data: GameData): Map<string, Record<string, number>> {
  let m = paramsCache.get(data)
  if (!m) { m = new Map(); for (const r of data.relics) if (!m.has(r.key)) m.set(r.key, r.params); paramsCache.set(data, m) }
  return m
}

const EMPTY_DYN: Dyn = { metronome: 0, claw: null, cell: 0, reaper: 0, amber: null, adrenaline: 0, abyss: null, fast: 0, lure: 0, rage: false }
/** Caramelo Furia (gioco): danno × (1 + RAGE_MAX × clamp((1 − PS/PS massimi) / RAGE_SPAN, 0, 1)): ×1 a PS pieni, ×1,6 dal 40%. */
export const RAGE_MAX = 0.6
export const RAGE_SPAN = 0.6

/**
 * Applica gli effetti a runtime ai totali delle mosse. `s` sono le statistiche finali, `mob`/`boss` i contesti
 * del danno (mappa e boss), `parts` le mosse (e fusioni) che sparano.
 */
export function applyRuntime(build: Build, data: GameData, mon: Mon, s: StatBlock, partsIn: MovePart[], mob: DpsCtx, boss: DpsCtx, ctx: RtCtx = { objective: 'damage', tier: 0 }): RuntimeOut {
  let parts = partsIn
  const n = (k: string) => Math.max(0, build.items[k] ?? 0)
  const relic = (k: string) => (build.relics.includes(k) ? (relicParams(data).get(k) ?? {}) : null)
  const estimated: string[] = []
  const est = (k: string) => { if (RUNTIME_EFFECTS[k]?.kind === 'estimate' && !estimated.includes(k)) estimated.push(k) }
  const estPassive = (k: string) => { if (PASSIVE_RUNTIME[k]?.kind === 'estimate' && !estimated.includes(k)) estimated.push(k) }
  const L = Math.max(1, build.level)
  const relicDmg = (v: number) => v * (1 + 0.1 * L) // gioco: danno delle Reliquie × (1 + 0,1 × livello)
  const area = Math.max(0, s.area)
  const crit = Math.min(1, Math.max(0, s.critChance + s.megaCrit))
  // zona della build (Speedrun a tratti); assente = fine partita: zona 3 (senza fine: l'ultimo tratto, stadio 3)
  const zoneMul = ZONE_DMG_MUL[Math.max(1, Math.min(ZONE_DMG_MUL.length, Math.round(build.zone ?? 3))) - 1]!
  const hitIfr = data.director?.hitIframes ?? 0.5

  // ── Passiva (passives.ts): moltiplicatori per mossa prima dei totali ──
  let pfx = emptyPassiveFx()
  if (mon.passive) {
    let h0 = 0, m0 = 0, c0 = 0
    for (const p of parts) { h0 += p.hits; m0 += p.mob; c0 += p.clear }
    pfx = passiveFx(mon.passive, {
      mon, L, zoneMul, s, area, targets: m0 > 0 ? c0 / m0 : area, hits: h0, parts, contactRate: 1 / Math.max(1e-3, hitIfr),
      baseMoveSpeed: baseStatsFor(build, data, mon).moveSpeed, ...(mob.weather ? { weather: mob.weather } : {}), ...(build.map ? { map: build.map } : {}),
    })
    const f = pfx.partMul
    if (f) parts = parts.map(p => { const k = f(p); return k === 1 ? p : { ...p, mob: p.mob * k, boss: p.boss * k, clear: p.clear * k } })
    estPassive(mon.passive)
  }
  // Reliquie con la distanza dei nemici (orda uniforme nella portata di ogni mossa, stima): A bocajarro (entro `r` m)
  // e Francotirador (oltre `r` m)
  const knuckle = relic('c-knuckle'), lens = relic('r-lens')
  if (knuckle || lens) {
    parts = parts.map(p => {
      const k = (knuckle ? 1 + (knuckle.dmg ?? 0.1) * shareWithin(p, knuckle.r ?? 4) : 1) * (lens ? 1 + (lens.dmg ?? 0.2) * shareBeyond(p, lens.r ?? 9) : 1)
      return k === 1 ? p : { ...p, mob: p.mob * k, boss: p.boss * k, clear: p.clear * k }
    })
    if (knuckle) est('c-knuckle')
    if (lens) est('r-lens')
  }

  // ── Ultimate (data/ultimate.ts): usi al secondo sulle ondate (carica dalle bajas comuni) e coi jefes (solo il tempo) ──
  const ultType: PkType = mon.types[0] ?? 'normal'
  const ult = ultOf(ultType)
  const hourglass = relic('u-hourglass'), clockR = relic('l-clock')
  const ultRate = (n('soul-dew') ? 1.4 : 1) * (n('poke-flute') ? 1.25 : 1) * (mon.passive === 'lunar-blessing' ? 1.3 : 1)
    * (hourglass ? 1 + (hourglass.ult ?? 0.15) : 1)
  const clockUlt = clockR ? (clockR.ult ?? 0.2) / (clockR.every ?? 15) : 0
  const usesOf = (charge: number) => (charge > 0 ? 1 / (1 / charge + ult.dur) : 0)
  const ultMob = usesOf(ultRate * (1 / ULT_PASSIVE_SECS + ULT_COMMON_CAP) + clockUlt)
  const ultBoss = usesOf(ultRate / ULT_PASSIVE_SECS + clockUlt)
  const ultDmg = ULT_BASE * (1 + ULT_PER_LEVEL * L) * zoneMul * (1 + ULT_PER_STAGE * Math.min(ULT_MAX_STAGE, growthStage(L, mon.evoStage ?? 0)))
  for (const k of ['soul-dew', 'poke-flute', 'u-hourglass', 'l-clock']) if (n(k) || build.relics.includes(k)) est(k)

  let mobT = 0, bossT = 0, clearT = 0, hits = 0
  for (const p of parts) { mobT += p.mob; bossT += p.boss; clearT += p.clear; hits += p.hits }
  const targets = mobT > 0 ? clearT / mobT : area
  const avgHit = (x: number) => (hits > 0 ? x / hits : 0)
  const critRate = hits * crit

  // ── Stati: frequenza per bersaglio, danno del colpo che li applica ──
  const heldTypes = new Set(Object.entries(TYPE_ITEMS).filter(([k]) => n(k) > 0).map(([, t]) => t))
  type Src = { rate: number; mob: number; boss: number }
  const srcMob: Record<string, Src> = {}, srcBoss: Record<string, Src> = {}
  const add = (to: Record<string, Src>, st: string, rate: number, hitMob: number, hitBoss: number) => {
    if (!(rate > 0)) return
    const x = (to[st] ??= { rate: 0, mob: 0, boss: 0 })
    x.mob = (x.mob * x.rate + hitMob * rate) / (x.rate + rate)
    x.boss = (x.boss * x.rate + hitBoss * rate) / (x.rate + rate)
    x.rate += rate
  }
  for (const p of parts) {
    const st = p.status ? STATUS_OF[p.status] : undefined
    if (!st || !(p.statusChance > 0) || !(p.hits > 0)) continue
    if (pfx.noStatus && st !== 'wet') continue
    // gioco: probabilità = stato della mossa × probabilità di stati × 1,1 con lo strumento del tipo
    const c = Math.min(1, p.statusChance * s.statusChance * (heldTypes.has(p.type) ? 1.1 : 1))
    add(srcMob, st, p.hits * c, p.mob / p.hits, p.boss / p.hits)
    add(srcBoss, st, p.hits * c, p.mob / p.hits, p.boss / p.hits)
  }
  for (const [k, [st, per]] of Object.entries(ITEM_PROCS)) {
    if (!n(k) || pfx.noStatus) continue
    const rate = hits * Math.min(1, per * n(k) * s.statusChance)
    add(srcMob, st, rate, avgHit(mobT), avgHit(bossT)); add(srcBoss, st, rate, avgHit(mobT), avgHit(bossT)); est(k)
  }
  const conch = relic('r-conch')
  if (conch) { add(srcMob, 'wet', 1 / (conch.every ?? 8), 0, 0); add(srcBoss, 'wet', 1 / (conch.every ?? 8), 0, 0) }
  // Electrizador e Zafiro tempesta (u-storm) colpiscono pochi nemici: contano sul jefe
  if (n('electirizer')) add(srcBoss, 'paralysis', 0.35 / 2.5, 0, 0)
  const storm = relic('u-storm')
  if (storm) add(srcBoss, 'paralysis', 0.3 / (storm.every ?? 5), 0, 0)
  if (n('clear-bell')) { add(srcMob, 'burn', 0.8 / 15, 0, 0); add(srcBoss, 'burn', 0.8 / 15, 0, 0) }
  // Piedra Solar: ogni 6 s raggio sul più forte e bruciatura (70%) intorno
  if (n('sun-stone')) { add(srcMob, 'burn', 0.7 * Math.min(1, s.statusChance) / 6, 0, 0); add(srcBoss, 'burn', 0.7 * Math.min(1, s.statusChance) / 6, 0, 0) }
  // stati delle passive: colpi periodici (bersagli: n più vicini o area) e stati senza danno
  const sc = Math.min(1, Math.max(0, s.statusChance))
  for (const t of pfx.ticks) {
    if (!t.status || !t.chance) continue
    const st = STATUS_OF[t.status] ?? t.status
    const cover = t.n === null ? 1 : Math.min(1, t.n / Math.max(1, targets))
    const c = Math.min(1, t.chance * sc)
    add(srcMob, st, t.rate * c * cover, extraHit(t.v, t.type, t.cls, s, mob), extraHit(t.v, t.type, t.cls, s, boss))
    if (t.boss) add(srcBoss, st, t.rate * c, extraHit(t.v, t.type, t.cls, s, mob), extraHit(t.v, t.type, t.cls, s, boss))
  }
  for (const pr of pfx.procs) {
    const st = STATUS_OF[pr.st] ?? pr.st
    if (pr.mob) add(srcMob, st, pr.rate, 0, 0)
    if (pr.boss) add(srcBoss, st, pr.rate, 0, 0)
  }

  const sludge = 1 + 0.25 * n('black-sludge')
  const keep = n('awakening') ? Math.min(0.7, 0.25 + 0.15 * n('awakening')) : 0
  const iceK = n('ice-heal') ? 1.6 + 0.3 * (n('ice-heal') - 1) : 0
  /** Coperture degli stati e moltiplicatori dei colpi per un tipo di bersaglio. */
  const statusSide = (src: Record<string, Src>, isBoss: boolean, side: 'mob' | 'boss') => {
    const dur = (st: string) => STATUS_SECS[st]!.secs * Math.max(0, s.duration) * (isBoss && STATUS_SECS[st]!.boss ? BOSS_CC : 1)
    const up = (st: string, d = dur(st)) => 1 - Math.exp(-(src[st]?.rate ?? 0) * d)
    const u: Record<string, number> = {}
    for (const st of PLAIN_STATUSES) u[st] = up(st)
    u.poison = up('poison', dur('poison') * sludge)
    // stordimento (gioco): stato «stun» 0,5 s e retroceso 0,35 s (probabilità per colpo), al più uno ogni 1,5 s per nemico
    const stunRate = src.stun?.rate ?? 0, flinchRate = hits * Math.max(0, s.flinch)
    const stunEvents = Math.min(1 / 1.5, stunRate + flinchRate)
    const stunSecs = stunRate + flinchRate > 0 ? (stunRate * 0.5 + flinchRate * 0.35) / (stunRate + flinchRate) : 0
    u.stun = Math.min(1, stunEvents * stunSecs * (isBoss ? BOSS_CC : 1))
    // congelamento: 3 raffreddamenti (o 1 se bagnato); il Hielo Fundido lo consuma al colpo dopo
    const fRate = (src.freeze?.rate ?? 0) * (u.wet + (1 - u.wet) / 3)
    const fDur = dur('frozen')
    u.frozen = 1 - Math.exp(-fRate * (iceK && hits > 0 ? Math.min(fDur, 1 / hits) : fDur))
    u.chill = 1 - Math.exp(-(src.freeze?.rate ?? 0) * 3)
    // sonno: un colpo sveglia, salvo il Despertar (resta addormentato con probabilità `keep`)
    const sRate = src.sleep?.rate ?? 0
    const sleepHits = hits > 0 ? Math.min(hits * dur('sleep'), 1 / (1 - keep)) : 0
    u.sleep = hits > 0 ? 1 - Math.exp(-sRate * sleepHits / hits) : 0
    // immunità (gioco): dopo 3 s di controllo (2 s per jefes e grandi) il nemico è immune 2 s (5 s): copertura al
    // più 3/5 (2/7) per stordimento, congelamento e sonno insieme
    const hard = 1 - (1 - u.stun) * (1 - u.frozen) * (1 - u.sleep), capHard = isBoss ? 2 / 7 : 3 / 5
    if (hard > capHard) { const k = capHard / hard; u.stun *= k; u.frozen *= k; u.sleep *= k }
    let mul = 1
    mul *= 1 + 0.25 * u.curse // maledetti ×1,25
    if (iceK) mul *= 1 + (hits > 0 ? Math.min(1, fRate / hits) : 0) * (1.2 * iceK - 1)
    else mul *= 1 + 0.2 * u.frozen // congelati ×1,2
    mul *= 1 + (hits > 0 ? Math.min(1, sRate * sleepHits / hits) : 0) * 0.8 // addormentati ×1,8
    const cc = 1 - (1 - u.stun) * (1 - u.root) * (1 - u.paralysis) * (1 - u.frozen) * (1 - u.sleep)
    if (n('binding-band')) { mul *= 1 + 0.2 * n('binding-band') * cc; est('binding-band') }
    if (n('grip-claw')) mul *= 1 + 0.1 * u.root
    if (n('love-ball')) mul *= 1 + 0.15 * u.charm
    if (n('full-heal')) { mul *= 1 + Math.min(0.3, 0.06 * ALL_STATUSES.reduce((a, k) => a + u[k]!, 0)) * n('full-heal'); est('full-heal') }
    const any = 1 - ALL_STATUSES.reduce((a, k) => a * (1 - u[k]!), 1)
    const ember = relic('c-ember')
    if (ember) { mul *= 1 + (ember.status ?? 0.08) * any; est('c-ember') }
    if (conch) { mul *= 1 + (conch.wet ?? 0.1) * u.wet; est('r-conch') }
    if (iceK) est('ice-heal')
    if (n('awakening')) est('awakening')
    // danno nel tempo (gioco): bruciatura 30% del colpo al secondo, veleno 12% × (0,6 + 0,2 × accumuli, al più 10)
    const sd = Math.max(0, s.statusDamage)
    const stacks = Math.min(10, 1 + (src.poison?.rate ?? 0) * dur('poison') * sludge)
    const dot = u.burn * 0.3 * sd * (src.burn?.[side] ?? 0) + u.poison * 0.12 * sd * (0.6 + 0.2 * stacks) * (src.poison?.[side] ?? 0)
    return { u, mul, cc, dot, stacks }
  }
  const sm = statusSide(srcMob, false, 'mob'), sb = statusSide(srcBoss, true, 'boss')

  // ── Moltiplicatori dei colpi (non fissi) ──
  let mobMul = sm.mul, bossMul = sb.mul
  const both = (k: number) => { mobMul *= k; bossMul *= k }
  // passiva: moltiplicatori fissi, dagli stati, critici sicuri, cariche dalle paralisi
  mobMul *= pfx.mobMul; bossMul *= pfx.bossMul
  if (pfx.byStatus) { mobMul *= pfx.byStatus(sm.u, 'mob'); bossMul *= pfx.byStatus(sb.u, 'boss') }
  if (pfx.critTime > 0) {
    const forced = critFactor(s, Math.max(0, 1 - s.critChance - s.megaCrit))
    both(((1 - pfx.critTime) * critFactor(s) + pfx.critTime * forced) / critFactor(s))
  }
  if (pfx.motor) both(1 + 0.02 * Math.min(15, (srcMob.paralysis?.rate ?? 0) * targets * 4))
  // Ultimate: Máscara Ritual ×1,25 per 8 s dopo il lancio; Poké Flauta +30% velocità d'attacco per 6 s
  const mask = relic('u-mask')
  if (mask) {
    const k = mask.mul ?? 0.25, secs = mask.secs ?? 8
    mobMul *= 1 + k * Math.min(1, secs * ultMob); bossMul *= 1 + k * Math.min(1, secs * ultBoss)
    est('u-mask')
  }
  if (n('poke-flute')) { mobMul *= 1 + 0.3 * Math.min(1, 6 * ultMob); bossMul *= 1 + 0.3 * Math.min(1, 6 * ultBoss) }
  // Corona dell'Alfa: +5% per Alfa, Dominante, Invocatore o jefe sconfitto nella zona (al più +30%), a parte
  const crownR = relic('e-crown')
  if (crownR) {
    const st = crownStacks(ctx, data)
    const step = crownR.step ?? 0.05, max = crownR.max ?? 0.3
    mobMul *= 1 + Math.min(max, step * st.mob); bossMul *= 1 + Math.min(max, step * st.boss)
    est('e-crown')
  }
  if (n('stick')) both(1 + 7 * Math.min(1, 0.03 * n('stick'))) // ¡Bonk!: 3% per copia di ×8
  if (n('level-ball')) both(1 + Math.min(0.25, 0.005 * L) * n('level-ball'))
  if (n('heavy-ball')) both(1 + Math.min(0.3, Math.max(0, s.maxHp - 100) / 2500) * n('heavy-ball'))
  if (n('up-grade')) both(1 + Math.min(0.35, 0.025 * Object.values(build.items).filter(c => c > 0).length))
  if (n('bicycle')) both(1 + Math.min(0.35, 0.5 * Math.max(0, s.moveSpeed / Math.max(1e-9, baseStatsFor(build, data, mon).moveSpeed) - 1)) * n('bicycle'))
  const moss = relic('c-moss')
  if (moss) both(1 + Math.min(moss.max ?? 0.16, Math.max(0, s.regen) * (moss.per ?? 0.02)))
  const chalice = relic('l-chalice')
  if (chalice) both(1 + Math.min(chalice.max ?? 0.5, Math.max(0, s.luck) / (chalice.per ?? 5) * 0.01))
  const die = relic('c-die')
  if (die) both(critFactor(s, Math.min(die.max ?? 0.12, Math.max(0, s.luck) / (die.per ?? 10) * 0.01)) / critFactor(s))
  const scythe = relic('r-scythe')
  if (scythe) { const b = scythe.below ?? 0.35; both(1 / (1 - b + b / (1 + (scythe.dmg ?? 0.25)))); est('r-scythe') }
  // remates (non jefes): il nemico muore quando gli resta la soglia dei PS
  let execute = 0
  if (n('razor-fang')) execute = Math.max(execute, 0.04 + 0.04 * n('razor-fang'))
  const abyss = relic('l-abyss')
  if (abyss) { execute = Math.max(execute, abyss.below ?? 0.12); est('l-abyss') }
  if (execute > 0) mobMul /= 1 - execute
  if (n('silph-scope')) { bossMul *= 1 + 0.4 * n('silph-scope'); est('silph-scope') } // il jefe è sempre il più forte: sempre marcato
  const crystal = relic('c-crystal'), crown = relic('e-crown')
  if (crystal) bossMul *= 1 + (crystal.big ?? 0.12)
  if (crown) bossMul *= 1 + (crown.big ?? 0.25)
  const twin = relic('e-twin')
  if (twin) {
    // ripetizione fissa a metà del colpo; ricarica `cd` dopo ogni ripetizione
    const ch = twin.chance ?? 0.1
    both(1 + (twin.share ?? 0.5) * ch / (1 + ch * hits * (twin.cd ?? 0.125)))
    est('e-twin')
  }

  let mob2 = mobT * mobMul + sm.dot
  let boss2 = bossT * bossMul + sb.dot
  let clear2 = clearT * mobMul + sm.dot * targets
  // danno nel tempo e moltiplicatori degli stati delle mosse: coperture attese (stima)
  for (const p of parts) if (p.status && STATUS_OF[p.status] && p.statusChance > 0 && !estimated.includes(p.key)) estimated.push(p.key)

  // l-clock: ogni 15 s le mosse si ricaricano: in media si risparmia metà ricarica (un uso in più ogni 2 cicli)
  const clock = relic('l-clock')
  if (clock) {
    const every = clock.every ?? 15
    for (const p of parts) { const f = Math.min(1, p.cd / every) / 2; mob2 += p.mob * mobMul * f; boss2 += p.boss * bossMul * f; clear2 += p.clear * mobMul * f }
    est('l-clock')
  }
  // Poké Flauta: al lancio della Ultimate le mosse si ricaricano (come il Reloj del Bosque, a ogni lancio)
  if (n('poke-flute') && ultMob > 0) {
    for (const p of parts) {
      const fm = Math.min(1, p.cd * ultMob) / 2, fb = Math.min(1, p.cd * ultBoss) / 2
      mob2 += p.mob * mobMul * fm; boss2 += p.boss * bossMul * fb; clear2 += p.clear * mobMul * fm
    }
  }

  // ── Colpi extra periodici e su critico ──
  const hitM = (v: number, t: PkType, c: MoveClass) => extraHit(v, t, c, s, mob) * mobMul
  const hitB = (v: number, t: PkType, c: MoveClass) => extraHit(v, t, c, s, boss) * bossMul
  const aoe = (rate: number, v: number, t: PkType, c: MoveClass) => { clear2 += rate * hitM(v, t, c) * area; boss2 += rate * hitB(v, t, c) }
  if (storm) { const r = 1 / (storm.every ?? 5); clear2 += r * hitM(relicDmg(storm.dmg ?? 22), 'electric', 'special'); boss2 += r * hitB(relicDmg(storm.dmg ?? 22), 'electric', 'special') }
  const bell = relic('r-bell')
  if (bell) aoe(1 / (bell.every ?? 7), relicDmg(bell.dmg ?? 24), 'normal', 'special')
  if (conch) aoe(1 / (conch.every ?? 8), relicDmg(conch.dmg ?? 14), 'water', 'special')
  const cyclone = relic('e-cyclone')
  if (cyclone) aoe((cyclone.secs ?? 3) * (cyclone.rate ?? 4) / (cyclone.every ?? 5), relicDmg(cyclone.dmg ?? 18), 'flying', 'special')
  const star = relic('l-star')
  if (star) aoe(1 / (star.every ?? 10), relicDmg(star.dmg ?? 120), 'psychic', 'special')
  // Manto de Escarcha: nova di ghiaccio quando lo scudo si rompe (al più ogni `cd` s). Lo scudo si ricarica solo
  // dopo 3 s senza colpi (gioco): con i contatti a ritmo λ (circondati) una pausa così arriva λ·e^(−3λ) volte al
  // secondo, e il colpo dopo rompe lo scudo appena ricaricato
  const frost = relic('r-frost')
  if (frost) {
    const lambda = 1 / Math.max(1e-3, hitIfr)
    aoe(Math.min(1 / (frost.cd ?? 8), lambda * Math.exp(-SHIELD_REGEN_DELAY * lambda)), relicDmg(frost.dmg ?? 40), 'ice', 'special')
    est('r-frost')
  }
  if (n('electirizer')) {
    // ogni 2,5 s un fulmine su 2 + copie nemici vicini, 30 × (1 + 0,07 × livello)
    const v = 30 * (1 + 0.07 * L)
    clear2 += (Math.min(area, 2 + n('electirizer')) / 2.5) * hitM(v, 'electric', 'special'); boss2 += hitB(v, 'electric', 'special') / 2.5
  }
  if (n('old-rod')) {
    // ogni 9 s: Gyarados (5% + 3% per copia) 50 × copie × (1 + 0,1 L) ad area, altrimenti Magikarp 18 × copie × (1 + 0,08 L)
    const g = Math.min(1, 0.05 + 0.03 * n('old-rod'))
    const gy = 50 * n('old-rod') * (1 + 0.1 * L), mk = 18 * n('old-rod') * (1 + 0.08 * L)
    clear2 += (g * hitM(gy, 'water', 'physical') * area + (1 - g) * hitM(mk, 'water', 'physical')) / 9
    boss2 += (g * hitB(gy, 'water', 'physical') + (1 - g) * hitB(mk, 'water', 'physical')) / 9
    est('old-rod')
  }
  if (n('clear-bell')) { aoe(1 / 15, 80 * (1 + 0.09 * L), 'fire', 'special'); est('clear-bell') }
  if (n('thunder-stone')) clear2 += Math.min(5, critRate) * hitM((10 + 0.8 * L) * n('thunder-stone'), 'electric', 'special')
  const prism = relic('e-prism')
  if (prism && hits > 0) {
    // ogni critico: `n` raggi fissi al 35% del colpo critico su altri nemici, al più ogni `cd` s
    const critHit = avgHit(mobT * mobMul) * s.critDamage / Math.max(1e-9, critFactor(s))
    clear2 += Math.min(critRate, 1 / (prism.cd ?? 0.3)) * (prism.n ?? 2) * (prism.share ?? 0.35) * critHit
    est('e-prism')
  }
  // Ultimate: colpi sui nemici comuni nella portata (area) e sul jefe; come gli altri colpi ad area non entra nel
  // contatore del danno sul bersaglio più colpito (mob), che fa la vita dei guardiani
  {
    const vm = hitM(ultDmg * ult.mob, ultType, ult.cls), vb = hitB(ultDmg * ult.boss, ultType, ult.cls)
    clear2 += ultMob * vm * area; boss2 += ultBoss * vb
  }
  // Ámbar Viejo: un Aerodactyl in picchiata ogni 25 s e a ogni Ultimate, 40 × (1 + 0,09 L) ad area (aturde 40%)
  if (n('old-amber')) { aoe(1 / 25 + ultMob, 40 * (1 + 0.09 * L), 'rock', 'physical'); est('old-amber') }
  // Piedra Solar: ogni 6 s, 60 × copie × (1 + 0,09 L) sul più forte e intorno
  if (n('sun-stone')) { aoe(1 / 6, 60 * n('sun-stone') * (1 + 0.09 * L), 'fire', 'special'); est('sun-stone') }
  // Ala Plateada: ogni 5 s raffica di 22 × (1 + 0,08 L) intorno
  if (n('silver-wing')) { aoe(1 / 5, 22 * (1 + 0.08 * L), 'flying', 'special'); est('silver-wing') }
  // Lustresfera: ogni 8 s una grieta attira e scoppia, 30 × (1 + 0,08 L)
  if (n('lustrous-orb')) { aoe(1 / 8, 30 * (1 + 0.08 * L), 'dragon', 'special'); est('lustrous-orb') }
  // Forma Massima (Altare del potere): un colpo ad area ogni 2,2 s per la frazione del tempo con la forma; tipo e
  // classe del Pokémon (primo tipo, statistica d'attacco più alta: stima)
  const uptime = powerUptime(build.mapPicks)
  if (uptime > 0) {
    const pp = POWER_ALTAR.pulse
    aoe(uptime / pp.every, pp.base * (1 + pp.perLevel * L) * zoneMul * pp.mul, mon.types[0], mon.base.atk >= mon.base.spa ? 'physical' : 'special')
    if (!estimated.includes(MAP_SOURCE + 'altare-potere')) estimated.push(MAP_SOURCE + 'altare-potere')
  }
  // Alleato dell'Ambra (Aerodactyl): colpo base e mossa propria (4 rocce) ad area, con la velocità d'attacco
  const ally = hasAmber(build.mapPicks) ? data.mons.find(m => m.key === AMBER_ALLY.mon) : undefined
  if (ally) {
    const A = AMBER_ALLY, b = A.bond, z = Math.min(3, Math.max(1, Math.round(build.zone ?? 3)))
    const bst = ally.base.hp + ally.base.atk + ally.base.def + ally.base.spa + ally.base.spd + ally.base.spe
    const power = (A.base + A.perLevel * L) * (A.bstK + bst / A.bstDiv) * (1 + A.perZone * (z - 1)) * (1 + A.perBond * b)
    const cls: MoveClass = ally.base.atk >= ally.base.spa ? 'physical' : 'special', as = Math.sqrt(Math.max(0.01, s.attackSpeed))
    aoe(as / A.basicEvery[cls], power, ally.types[0], cls)
    aoe(as / (A.sigEvery * (1 - A.sigBondCut * b)), A.sig.n * A.sig.mul * power, ally.types[0], cls)
    if (!estimated.includes(MAP_SOURCE + 'fossile-amber')) estimated.push(MAP_SOURCE + 'fossile-amber')
  }
  // colpi periodici della passiva
  for (const t of pfx.ticks) {
    const cnt = t.n === null ? area : t.n
    clear2 += t.rate * hitM(t.v, t.type, t.cls) * cnt
    if (t.boss) boss2 += t.rate * hitB(t.v, t.type, t.cls)
  }

  // ── Cure ──
  const healing = Math.max(0, s.healing)
  let heal = 0
  const crimson = relic('r-crimson')
  if (crimson) heal += Math.min(critRate, 1 / (crimson.cd ?? 0.25)) * (crimson.heal ?? 0.01) * s.maxHp * healing
  // Baya Ziuela: ogni 30 s, 12% dei PS + 4% per copia in più
  if (n('lum-berry')) { heal += (0.12 + 0.04 * (n('lum-berry') - 1)) * s.maxHp / 30 * healing; est('lum-berry') }
  // passiva: cure e scudi; Bendición Lunar: 15% dei PS a ogni Ultimate
  heal += pfx.heal * healing + (pfx.healByStatus ? pfx.healByStatus(sm.u) * healing : 0)
  if (mon.passive === 'lunar-blessing') heal += 0.15 * s.maxHp * ultMob * healing
  const aegis = relic('r-aegis')
  let shieldHps = aegis ? (aegis.shield ?? 0.12) * s.maxHp / (aegis.every ?? 12) : 0
  shieldHps += pfx.shieldHps
  if (pfx.dodgeShield > 0) {
    // scudo a ogni schivata: schivate al secondo quando si è circondati
    const ev = Math.min(0.95, Math.max(0, s.evasion))
    const cycle = (1 - ev) * hitIfr + ev * (data.director?.dodgeIframes ?? 0.25)
    shieldHps += pfx.dodgeShield * s.maxHp * ev / Math.max(1e-3, cycle)
  }

  // ── Per baja ──
  const lv8 = 1 + 0.08 * L
  let perKill = 0, perKillHeal = 0, perKillElite = 0
  if (n('fire-stone')) { perKill += sm.u.burn * 0.5 * hitM(20 * n('fire-stone') * lv8, 'fire', 'special') * area; est('fire-stone') }
  if (n('water-stone')) { perKill += sm.u.wet * 0.5 * hitM(20 * n('water-stone') * lv8, 'water', 'special') * area; est('water-stone') }
  if (n('ice-stone')) { perKill += Math.max(sm.u.frozen, sm.u.chill) * hitM(14 * n('ice-stone') * lv8, 'ice', 'special') * area; est('ice-stone') }
  if (n('griseous-orb')) { perKill += 0.12 * hitM(18 * n('griseous-orb') * lv8, 'ghost', 'special') * area; est('griseous-orb') }
  if (n('leaf-stone')) { perKill += 0.1 * hitM(12 * n('leaf-stone') * lv8, 'grass', 'physical') * area; perKillHeal += 0.1 * 0.01 * s.maxHp * healing; est('leaf-stone') }
  if (n('light-ball')) { perKill += sm.u.paralysis * 3 * hitM(26 * n('light-ball') * lv8, 'electric', 'special'); est('light-ball') }
  if (n('berry-juice')) perKillHeal += Math.min(0.5, 0.05 * n('berry-juice')) * 0.02 * s.maxHp * healing
  const meteor = relic('r-meteor')
  if (meteor) { perKill += hitM(relicDmg(meteor.dmg ?? 70), 'rock', 'special') * area / (meteor.every ?? 60); est('r-meteor') }
  const lantern = relic('r-lantern')
  if (lantern) { perKill += (lantern.chance ?? 0.1) * hitM(relicDmg(lantern.dmg ?? 24), 'ghost', 'special') * area; est('r-lantern') }
  const volcano = relic('e-volcano')
  if (volcano) { perKill += sm.u.burn * hitM(relicDmg(volcano.dmg ?? 34), 'fire', 'special') * area; est('e-volcano') }
  const venom = relic('u-venom')
  if (venom && sm.dot > 0 && hits > 0) {
    // il veleno passa a `n` vicini: il suo danno nel tempo per la durata del veleno
    const poisonDot = 0.12 * Math.max(0, s.statusDamage) * (0.6 + 0.2 * sm.stacks) * (srcMob.poison?.mob ?? 0)
    perKill += sm.u.poison * (venom.n ?? 3) * poisonDot * STATUS_SECS.poison!.secs * Math.max(0, s.duration) * sludge
    est('u-venom')
  }
  if (pfx.perKill) {
    const pk = pfx.perKill
    perKill += (pk.burned ? sm.u.burn! : 1) * pk.chance * hitM(pk.v, pk.type, pk.cls) * area
  }
  const horn = relic('u-horn')
  if (horn) { perKillElite += hitM(relicDmg(horn.dmg ?? 30), 'normal', 'physical') * area; est('u-horn') }

  // ── Spine, schivate, blocchi ──
  const thornsBase = Math.max(0, s.thorns) * (1 + 0.05 * L)
  // con il Casco Dentado le spine non sono fisse (Acero, físico) e maledicono l'attaccante
  const thorns = n('rocky-helmet') ? hitM(thornsBase, 'steel', 'physical') * 1.25 : thornsBase
  const mirror = relic('u-mirror')
  const perDodge = mirror ? hitM(relicDmg(mirror.dmg ?? 40), 'steel', 'special') * area : 0
  if (mirror) est('u-mirror')
  const blocks: number[] = [], halves: number[] = []
  if (n('guard-spec')) blocks.push(Math.max(1, 14 - 3 * (n('guard-spec') - 1)))
  if (n('dome-fossil')) blocks.push(10)
  const scale = relic('u-scale')
  if (scale) halves.push(scale.every ?? 8)
  let contactCut = 0
  const eclock = relic('e-clock')
  if (eclock) { contactCut = 1 - (1 - contactCut) * (1 - (eclock.secs ?? 1.5) / (eclock.every ?? 15)); est('e-clock') }
  if (n('adamant-orb')) { contactCut = 1 - (1 - contactCut) * (1 - 3 / 20); est('adamant-orb') }
  // Ultimate: invulnerabile per la sua durata + 0,6 s
  contactCut = 1 - (1 - contactCut) * (1 - Math.min(1, (ult.dur + ULT_IFRAMES_EXTRA) * ultMob))
  // nemici fermi (storditi, congelati, addormentati) non ti toccano (stima): contano solo i nemici liberi
  const ccCut = 1 - (1 - sm.u.stun) * (1 - sm.u.frozen) * (1 - sm.u.sleep)
  const fang = relic('c-fang')

  // ── Salvataggi e PS bassi ──
  const rescues: Rescue[] = []
  const dragon = relic('l-dragon')
  // l'onda del drago colpisce tutto intorno (9 m): danno della Reliquia, tipo Drago
  if (dragon) { rescues.push({ key: 'l-dragon', frac: dragon.hp ?? 0.4, flat: 0, iframes: dragon.secs ?? 3, perZone: true, cd: 0, burst: hitM(relicDmg(dragon.dmg ?? 100), 'dragon', 'special') * area }); est('l-dragon') }
  // ordine del gioco: Dragón, Banda Focus a 1 PS (sash), Cinta Focus, Ala Arcoíris, Revivir, Revivir Máximo
  if (n('focus-sash')) rescues.push({ key: 'focus-sash', frac: 0, flat: 1, iframes: 1.5, perZone: true, cd: 0 })
  // Banda Focus: probabilità 1 − 0,85^copie di restare a 1 PS → PS attesi
  if (n('focus-band')) { rescues.push({ key: 'focus-band', frac: 0, flat: 1 - 0.85 ** n('focus-band'), iframes: 0, perZone: false, cd: 20 }); est('focus-band') }
  // rinascita in fiamme: (40 + 6 × livello) × zona di Fuoco a 7 m (brucia)
  if (n('rainbow-wing')) { rescues.push({ key: 'rainbow-wing', frac: 0.5, flat: 0, iframes: 3, perZone: true, cd: 0, burst: hitM((40 + 6 * L) * zoneMul, 'fire', 'special') * area }); est('rainbow-wing') }
  // Revivir e Revivir Máximo: ogni copia è un uso (lo strumento si consuma), con 2,5 e 3 s di invulnerabilità
  for (let i = 0; i < n('revive'); i++) rescues.push({ key: 'revive', frac: 0.35, flat: 0, iframes: 2.5, perZone: false, cd: Infinity })
  for (let i = 0; i < n('max-revive'); i++) rescues.push({ key: 'max-revive', frac: 0.6, flat: 0, iframes: 3, perZone: false, cd: Infinity })
  if (pfx.rescue) {
    const r = pfx.rescue
    // Fénix: una volta per zona; nella Sopravvivenza ogni 5 min
    const endless = ctx.objective === 'survival'
    rescues.push({ key: r.key, frac: r.frac, flat: r.flat, iframes: r.iframes, perZone: !endless, cd: endless ? r.cd : 0, burst: hitM(r.burst ?? 0, r.burstType ?? 'fire', 'special') * area })
  }
  const lowHp: LowHp[] = []
  const heart = relic('u-heart')
  if (heart) lowHp.push({ key: 'u-heart', below: heart.below ?? 0.35, add: (heart.shield ?? 0.2) * s.maxHp, iframes: 0, cd: heart.cd ?? 40 })
  if (n('sitrus-berry')) lowHp.push({ key: 'sitrus-berry', below: 0.3, add: 0.35 * s.maxHp, iframes: 0, cd: 45 })
  if (n('max-repel')) lowHp.push({ key: 'max-repel', below: 0.25, add: 0, iframes: 0.8, cd: Math.max(1, 40 - 8 * (n('max-repel') - 1)) })

  const amber = relic('c-amber'), claw = relic('u-claw')
  const swarm = relic('e-swarm')
  const dyn: Dyn = {
    ...EMPTY_DYN,
    metronome: n('metronome'), cell: n('cell-battery'), reaper: n('reaper-cloth'), adrenaline: n('adrenaline-orb'),
    fast: n('fast-ball'), lure: n('lure-ball'), rage: n('rage-candy-bar') > 0,
    claw: claw ? { kills: claw.kills ?? 20, step: claw.step ?? 0.03, max: claw.max ?? 0.15 } : null,
    amber: amber ? { above: amber.above ?? 0.8, dmg: amber.dmg ?? 0.07 } : null,
    abyss: abyss ? { step: abyss.step ?? 0.01, max: abyss.max ?? 0.25, secs: abyss.secs ?? 6 } : null,
    pinch: pfx.pinch, speedBoost: pfx.speedBoost, rivalry: pfx.rivalry, apprentice: pfx.apprentice,
    swarm: swarm ? { per: swarm.per ?? 8, max: swarm.max ?? 0.2 } : null,
  }
  if (swarm) est('e-swarm')
  for (const k of DYN_KEYS) if (n(k) || build.relics.includes(k)) est(k)
  // contro i boss: stato prudente (colpito di continuo, nessuna baja, PS pieni)
  const bossDyn = dynMul({ ...dyn, reaper: 0, apprentice: false }, { lambda: 1 / Math.max(1e-3, hitIfr), killRate: 0, kills: 0, hpFrac: 1, eliteKills: 0 })

  return {
    mob: mob2, boss: boss2, clear: clear2, heal, bossDyn, estimated, takenMul: pfx.takenMul,
    sim: {
      perKill, perKillElite, perKillHeal, perDodge, dodgeCap: mirror ? 1 / (mirror.cd ?? 0.5) : 0, thorns, blocks, halves, contactCut, ccCut,
      eliteMul: (fang ? 1 + (fang.elite ?? 0.12) : 1) * pfx.eliteMul, healTaken: n('clear-bell') ? 0.75 * Math.min(6, 15) / 15 : 0, shieldHps,
      rescues, lowHp, dyn,
      ...(pfx.hitCut > 0 ? { hitCut: pfx.hitCut } : {}), ...(pfx.cuts.length ? { cuts: pfx.cuts } : {}),
      ...(pfx.fullHalf ? { fullHalf: true } : {}), ...(pfx.rewind ? { rewind: pfx.rewind } : {}),
    },
  }
}

/**
 * Accumuli attesi della Corona dell'Alfa (data/director-events.ts) sulle ondate (media sul tempo di una zona) e
 * contro il jefe (quelli della zona quando arriva). Speedrun: il guardiano si sveglia appena entri nella zona,
 * quindi nessun accumulo. KO: si resta nella zona fino allo sciame finale (gli eventi arrivano prima con la
 * difficoltà). Sopravvivenza (sempre Normale): eventi della modalità senza fine, media su tratti di una zona.
 */
export function crownStacks(ctx: RtCtx, data: GameData): { mob: number; boss: number } {
  const T = data.director?.stageSeconds ?? ZONE_SECONDS
  if (ctx.objective === 'speed') return { mob: 0, boss: 0 }
  let times: number[]
  if (ctx.objective === 'survival') {
    times = []
    for (const e of Object.values(ENDLESS_EVENTS)) for (let t = e.first; t < T; t += e.every) times.push(t)
  } else {
    const tier = Math.max(0, Math.min(EVENTS_EARLY.length - 1, Math.floor(ctx.tier)))
    const early = EVENTS_EARLY[tier]!
    const raw: number[] = [...CLASSIC_EVENT_TIMES.alpha, ...CLASSIC_EVENT_TIMES.totem, ...CLASSIC_EVENT_TIMES.summoner]
    if (tier >= CLASSIC_EVENT_TIMES.totemLate.fromTier) raw.push(CLASSIC_EVENT_TIMES.totemLate.at)
    times = raw.map(t => Math.max(EVENTS_EARLY_MIN, t - early))
  }
  times = times.filter(t => t < T).sort((a, b) => a - b)
  // ogni evento aggiunge un accumulo dal suo istante alla fine della zona (contano i primi 6)
  let area = 0
  times.forEach((t, i) => { if (i < 6) area += T - t })
  const mob = area / T
  return { mob, boss: ctx.objective === 'survival' ? mob : Math.min(6, times.length) }
}

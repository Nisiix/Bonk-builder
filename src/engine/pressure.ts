/**
 * Pressione dei nemici: simulazione a passi delle partite del gioco con i numeri estratti dai bundle.
 *
 * - Partita classica (GameData.director): 3 zone; ogni passo (PRESSURE_STEP s) il direttore guadagna crediti
 *   (rendita × (1 + k × (zona − 1)) × difficoltà × quantità di nemici) e li spende in nemici della mappa (costo
 *   1 + BST / k), finché i vivi non raggiungono il tetto della zona. Vita e danno crescono col tempo virtuale τ
 *   (tempo + spostamento della zona); le élite (probabilità che sale col tempo, × «eliteSpawn») sono in media.
 *   Dopo stageSeconds s in una zona parte lo sciame finale (vita, danno e crediti che crescono al minuto).
 * - Lotte con i boss (GameData.bossFights): guardiani delle zone 1–3 e leggendario del santuario (zona 4), con
 *   la vita adattata al tuo DPS recente come nel gioco (vedi bossFightSeconds).
 * - Prórroga del santuario (GameData.overtime): dopo la vittoria, round con nemici che pesano di più (KO e vita)
 *   e un moltiplicatore dei KO in classifica, incassato se esci vivo.
 * - Modalità senza fine (GameData.endless): orologio, curve di vita e danno, cataclisma e apocalisse del gioco;
 *   sempre a difficoltà Normale.
 *
 * In ogni passo: capacità di KO = DPS alle ondate (DPS per bersaglio × area) / vita media del nemico; i KO del
 * passo sono il minimo tra nemici presenti e capacità, quelli non uccisi restano vivi (arretrato).
 * Contatto (gioco): un nemico che ti tocca colpisce con il suo danno (× tipi, × armatura, × passiva), al più
 * hitCap × PS massimi per colpo, poi sei invulnerabile per hitIframes s (dopo una schivata dodgeIframes s): con
 * nemici addosso il danno al secondo non dipende da quanti sono. «Addosso» = arretrato dei nemici non uccisi:
 * probabilità di contatto min(1, arretrato) (stima del motore: solo chi sopravvive arriva a te).
 * PS: si parte da PS massimi + scudo, si recupera `heal` PS/s (× le cure della modalità); a 0 si muore.
 *
 * Non valutati: vedi PRESSURE_UNMODELED e le liste per modalità. Il gioco può rappresentare più nemici con uno
 * solo (peso) quando i vivi superano il tetto di quelli disegnati: qui ogni nemico conta uno (Prórroga a parte).
 */
import { dynMul } from './runtime'
import type { RtSim } from './runtime'
import type { BossStrikeDef, DifficultyDef, DirectorDef, GameData, PkType, StatBlock } from './types'

export const PRESSURE_STEP = 10
export const CLASSIC_ZONES = 3
/** Indice della zona del santuario (zona 4 del gioco: il tempo di zona riparte da 0 all'ingresso). */
export const SANCTUARY_ZONE = 3
/** Secondi di sciame finale in tabella per zona (oltre si resta all'ultimo passo). */
export const SWARM_SECONDS = 600

export const PRESSURE_UNMODELED: readonly string[] = [
  'eventi del direttore (sciami, stampede, ondate di élite, Alfa, totem, evocatori) non valutati',
  'nemici che attaccano a distanza non valutati: conta solo il contatto',
]
/** Senza i colpi dei boss nei dati. */
export const BOSS_DAMAGE_UNMODELED = 'danno dei boss non valutato'
/** Con i colpi dei boss: cosa resta fuori dal controllo della lotta. */
export const BOSS_HITS_UNMODELED = 'danno dei boss: colpi delle meccaniche proprie di alcune specie, attacchi del leggendario del santuario, pozze, proiettili e Rugidos non valutati'

/**
 * Lotta con un guardiano nel tempo (vedi fightGuardian): un colpo ogni BOSS_STRIKE_EVERY s per tutta la durata
 * della lotta. Gioco: il boss sceglie a caso una mossa del moveset comune (senza ripetere l'ultima) e aspetta il
 * tempo che la mossa restituisce, da 2,8 a 3,6 s senza furia; qui la più breve (2,8 s), la scelta più prudente.
 */
export const BOSS_STRIKE_EVERY = 2.8
/**
 * Frazione dei colpi che ti prendono (scelta del motore, non un valore del gioco: i colpi sono telegrafati e si
 * possono evitare spostandosi). Con tutti (1) quasi nessuna build regge il primo guardiano, mentre nel gioco le
 * build forti finiscono la partita: 0,5 è il valore più prudente provato (1; 0,5; 0,33; 0,25) con cui le build
 * migliori completano. Ogni colpo è il più forte del moveset (bossBiggestHit).
 */
export const BOSS_STRIKE_HIT = 0.5
/** Partita classica (KO e Speedrun). */
export const CLASSIC_UNMODELED: readonly string[] = [
  'difficoltà: velocità dei nemici, eventi più grandi e anticipati e ricompense non valutati',
]
/** KO: cosa del conteggio del gioco resta fuori. */
export const KO_UNMODELED: readonly string[] = [
  'KO: si resta in ogni zona fino all\'inizio dello sciame finale, o si va prima dal guardiano se serve per reggerne i colpi; restare a fare KO nello sciame e ondate durante le lotte coi guardiani non valutati',
  'Prórroga: marea (PS persi al secondo), sigilli e offerte non valutati; si incassa alla fine dell\'ultimo round superato',
]
/** Speedrun: cosa della durata della corsa resta fuori. */
export const SPEED_UNMODELED: readonly string[] = [
  'Speedrun: tragitto fino all\'altare e al portale e fasi della lotta del santuario non valutati; il guardiano si sveglia appena entri nella zona',
]
/** Modalità senza fine. */
export const ENDLESS_UNMODELED: readonly string[] = [
  'senza fine: ondate improvvise, patti, salvataggi con Revivir, élite e boss della notte e PS persi nel crollo non valutati',
]

/** Livello di difficoltà predefinito del gioco (Normale). */
export const DEFAULT_TIER = 0

/** Il livello `tier` dei dati; senza tabella delle difficoltà solo il livello predefinito (moltiplicatori 1). */
export function difficultyOf(data: GameData, tier: number): DifficultyDef | null {
  const found = data.difficulties?.find(t => t.tier === tier)
  if (found) return found
  if (tier !== DEFAULT_TIER || data.difficulties?.length) return null
  return { tier, name: 'Normal', enemyHp: 1, enemyDmg: 1, enemySpeed: 1, enemyAmount: 1, cap: 1, elite: 0, events: 1, eventsEarly: 0, xpMult: 1, stardust: 1 }
}

/**
 * Un passo: `rate` nemici al secondo (a quantità 1), vita e danno di un nemico, probabilità di élite, tetto dei vivi.
 * Prórroga: la quantità è limitata tra 1 e `amountMax`, ogni nemico pesa `w` (vita e KO) e arrivano anche
 * `elites` élite al secondo (peso 1). `heal` moltiplica il recupero.
 */
export interface Step {
  zone: number; t: number; rate: number; hp: number; dmg: number; elite: number; cap: number
  heal: number; w: number; elites: number; amountMax?: number
  /** Esperienza di un nemico comune del passo (senza élite, esperienza della build e difficoltà); vedi XP_*. */
  xp?: number
  /** Probabilità di élite in più per punto di `difficulty` del giocatore oltre 1 (prima di × eliteSpawn); assente: 0. */
  eliteDiff?: number
}
/**
 * Una lotta: vita base per candidato (a difficoltà 1), secondi, tetto; per i guardiani anche il danno del boss
 * per candidato (statistica del nemico, senza il danno del direttore) e il suo primo tipo.
 */
export interface Fight { hp: number[]; secs: number; cap: number | null; zone: number; dmg?: number[]; types?: (PkType | undefined)[]; xp?: number }
export interface PressureTable {
  /** Zone 1–3: stageSeconds s, poi SWARM_SECONDS s di sciame finale; zoneStart[z] è il primo passo della zona. */
  steps: Step[]; zoneStart: number[]; zoneEnd: number[]
  d: DirectorDef; tier: number; diff: DifficultyDef
  /** Vita base dei guardiani (per candidato, a difficoltà 1) e del leggendario del santuario; null senza dati. */
  guardians: Fight[] | null; legendary: Fight | null
  mix: { hp: number; dmg: number; cost: number; xp: number }
  /** Passi della Prórroga per secondo d'inizio (in cache). */
  overtime: Map<number, Step[]>
  /** Danno del direttore per i colpi dei boss, per zona e secondo (in cache). */
  bossDmg: Map<number, number>
}

/** Media pesata dei nemici della mappa: vita base, danno base e costo in crediti. null senza nemici noti. */
function mapEnemies(data: GameData, mapKey: string, d: DirectorDef): { hp: number; dmg: number; cost: number; xp: number } | null {
  const map = data.maps?.find(m => m.key === mapKey)
  if (!map) return null
  const mons = new Map(data.mons.map(m => [m.key, m]))
  let w = 0, hp = 0, dmg = 0, cost = 0, xp = 0
  for (const e of map.enemies) {
    const m = mons.get(e.mon)
    if (!m || !(e.w > 0)) continue
    const b = m.base
    const bst = b.hp + b.atk + b.def + b.spa + b.spd + b.spe
    w += e.w
    hp += e.w * (d.enemyHpBase + bst * d.enemyHpPerBst)
    dmg += e.w * (d.enemyDmgBase + b.atk / d.enemyDmgAtkDiv + b.spa / d.enemyDmgSpaDiv)
    cost += e.w * (1 + bst / d.costPerBst)
    xp += e.w * (1 + bst / XP_PER_BST)
  }
  return w > 0 ? { hp: hp / w, dmg: dmg / w, cost: cost / w, xp: xp / w } : null
}

/**
 * Esperienza di un nemico (gioco): (1 + BST / 300) × (1 + (v − 1) × 0,35) × peso, dove v è il fattore della vita
 * dei primi minuti (lo stesso `early` della vita); élite × 6, jefes × 60.
 */
export const XP_PER_BST = 300
export const XP_EARLY_K = 0.35
export const XP_ELITE = 6
export const XP_BOSS = 60

const at = (i: number, xs: number[]) => xs[Math.min(i, xs.length - 1)]!
/** Curva della vita della partita classica nella zona `zone` (da 0) a `m` minuti di tempo virtuale. */
const classicHp = (d: DirectorDef, zone: number, m: number) =>
  (1 + d.hpLin * m + at(zone, d.hpQuad) * Math.max(0, m - (zone === 0 ? d.hpDelay1 : 0)) ** 2) * at(zone, d.hpZone)

/** Passo della partita classica nella zona `zone` (da 0) a `t` s di zona; oltre stageSeconds è sciame finale. */
function classicStep(d: DirectorDef, mix: PressureTable['mix'], diff: DifficultyDef, tier: number, zone: number, t: number): Step {
  // spostamento del tempo virtuale della zona (gioco: assente oltre la zona 3, cioè nel santuario)
  const tau = t + (d.timeOffset[zone] ?? 0) * Math.min(1, t / d.timeOffsetRamp)
  const m = tau / 60
  const over = Math.max(0, t - d.stageSeconds) / 60
  const early = d.early + d.earlyExtra * Math.max(0, 1 - tau / d.earlyUntil)
  const late = zone === 0 ? 1 : at(tier, zone === 1 ? d.late : d.lateEnd)
  const dmgMult = (1 + d.dmgLin * m) * at(zone, d.dmgZone) * late
  const income = (d.incomeBase + d.incomeLin * tau + d.incomePow * (tau / 60) ** d.incomeExp) * (1 + d.incomeStage * zone)
  const cap = Math.min(d.maxEnemies, Math.round((d.capBase + d.capLin * tau + d.capQuad * (tau / 60) ** 2) * (1 + d.capStage * zone) * diff.cap))
  // gioco: nella zona 1 nessuna élite nei primi eliteSafeSecs s di zona
  const noElite = zone === 0 && t < (d.eliteSafeSecs ?? 0)
  return {
    zone, t, cap, heal: 1, w: 1, elites: 0, eliteDiff: noElite ? 0 : d.eliteDifficulty ?? 0,
    rate: income * diff.enemyAmount * (over > 0 ? d.swarmIncome : 1) / mix.cost,
    hp: mix.hp * classicHp(d, zone, m) * early * diff.enemyHp * d.swarmHp ** over,
    dmg: mix.dmg * dmgMult * diff.enemyDmg * d.swarmDmg ** over,
    elite: noElite ? 0 : d.eliteBase + d.eliteMin * t / 60 + d.eliteStage * zone + diff.elite,
    xp: mix.xp * (1 + (early - 1) * XP_EARLY_K),
  }
}

const bstOf = (data: GameData, key: string): number | null => {
  const m = data.mons.find(x => x.key === key)
  return m ? m.base.hp + m.base.atk + m.base.def + m.base.spa + m.base.spd + m.base.spe : null
}

/**
 * Lotte della partita classica (gioco): il guardiano di una zona si sveglia all'altare (qui appena entri, a τ
 * sotto minMinutes: la sua vita base usa la curva a minMinutes) e il leggendario del santuario ha la vita della
 * curva della zona sanctuaryStage a sanctuaryMinutes × zoneHp[3] × i fattori del santuario. Vita × statistica
 * del nemico (12 + BST × k del direttore) × bossHp × difficoltà del livello. Candidati del guardiano: quelli
 * della mappa per zona (uno a caso), o il boss della zona se la mappa non li elenca.
 */
function fightsOf(data: GameData, mapKey: string, d: DirectorDef, diff: DifficultyDef): Pick<PressureTable, 'guardians' | 'legendary'> {
  const f = data.bossFights
  const map = data.maps?.find(m => m.key === mapKey)
  if (!f || !map) return { guardians: null, legendary: null }
  const statHp = (k: string) => { const b = bstOf(data, k); return b === null ? null : d.enemyHpBase + b * d.enemyHpPerBst }
  const monOf = (k: string) => data.mons.find(m => m.key === k)
  const lists = map.guardians ?? (map.bosses.length >= CLASSIC_ZONES ? map.bosses.slice(0, CLASSIC_ZONES).map(b => [b]) : null)
  let guardians: Fight[] | null = null
  if (lists && lists.length >= CLASSIC_ZONES) {
    guardians = lists.slice(0, CLASSIC_ZONES).map((list, z) => {
      const cands = list.flatMap(k => { const m = monOf(k); return m ? [m] : [] })
      return {
        zone: z, secs: at(z, f.guardianSecs), cap: Math.max(0, at(z, f.capSecs) - f.capBank),
        hp: cands.map(m => statHp(m.key)! * classicHp(d, z, f.minMinutes) * at(z, f.zoneHp) * f.bossHp * diff.enemyHp),
        dmg: cands.map(m => d.enemyDmgBase + m.base.atk / d.enemyDmgAtkDiv + m.base.spa / d.enemyDmgSpaDiv),
        types: cands.map(m => m.types[0]),
        // esperienza del guardiano (media dei candidati): jefe × 60
        xp: cands.reduce((a, m) => a + XP_BOSS * (1 + bstOf(data, m.key)! / XP_PER_BST), 0) / Math.max(1, cands.length),
      }
    })
    if (guardians.some(g => !g.hp.length)) guardians = null
  }
  let legendary: Fight | null = null
  const legs = (map.sanctuary?.legendaries ?? []).flatMap(k => { const h = statHp(k); return h === null ? [] : [h] })
  if (legs.length) {
    const k = classicHp(d, f.sanctuaryStage - 1, f.sanctuaryMinutes) * at(SANCTUARY_ZONE, f.zoneHp) * f.sanctuaryHp.reduce((a, x) => a * x, 1) * f.bossHp * diff.enemyHp
    // il leggendario del santuario ha le sue fasi: nessun tetto al danno al secondo (gioco)
    legendary = { hp: legs.map(h => h * k), secs: f.legendarySecs, cap: null, zone: SANCTUARY_ZONE }
  }
  return { guardians, legendary }
}

const tables = new WeakMap<GameData, Map<string, PressureTable | null>>()

/**
 * Tabella della partita classica per mappa e difficoltà (in cache). null senza direttore, senza nemici della
 * mappa o con un livello di difficoltà sconosciuto.
 */
export function pressureTable(data: GameData, mapKey: string, tier = DEFAULT_TIER): PressureTable | null {
  let byMap = tables.get(data)
  if (!byMap) { byMap = new Map(); tables.set(data, byMap) }
  const key = `${mapKey}#${tier}`
  if (byMap.has(key)) return byMap.get(key)!
  const d = data.director
  const mix = d ? mapEnemies(data, mapKey, d) : null
  const diff = difficultyOf(data, tier)
  let out: PressureTable | null = null
  if (d && mix && diff) {
    const steps: Step[] = [], zoneStart: number[] = [], zoneEnd: number[] = []
    for (let z = 0; z < CLASSIC_ZONES; z++) {
      zoneStart.push(steps.length)
      for (let t = PRESSURE_STEP / 2; t < d.stageSeconds; t += PRESSURE_STEP) steps.push(classicStep(d, mix, diff, tier, z, t))
      zoneEnd.push(steps.length)
      for (let t = d.stageSeconds + PRESSURE_STEP / 2; t < d.stageSeconds + SWARM_SECONDS; t += PRESSURE_STEP) steps.push(classicStep(d, mix, diff, tier, z, t))
    }
    out = { steps, zoneStart, zoneEnd, d, tier, diff, mix, overtime: new Map(), bossDmg: new Map(), ...fightsOf(data, mapKey, d, diff) }
  }
  byMap.set(key, out)
  return out
}

/**
 * Passi della Prórroga (gioco): nemici del direttore nel santuario (zona 4, a `start` + s di zona) × hpMul ×
 * hpPerMin^(s/60) × lateHp^(oltre late s); danno × dmgPerMin^(s/60) × lateDmg^(...); nemici al secondo
 * min(rateMax, rate0 + rateGrow × s), ognuno di peso min(weightMax, 1 + s / weightSecs); ogni eliteEvery s
 * elites0 + eliteGrow × (round + 1) élite; al più `bodies` vivi; cure × max(healFloor, 1 − (s − drainFrom) /
 * (healEnd − drainFrom)). null senza dati della Prórroga.
 */
export function overtimeSteps(data: GameData, tab: PressureTable, start: number): Step[] | null {
  const o = data.overtime
  if (!o) return null
  const key = Math.max(0, Math.round(start / PRESSURE_STEP))
  const hit = tab.overtime.get(key)
  if (hit) return hit
  const steps: Step[] = []
  const total = o.roundSecs * o.maxRounds
  for (let s = PRESSURE_STEP / 2; s < total; s += PRESSURE_STEP) {
    const base = classicStep(tab.d, tab.mix, tab.diff, tab.tier, SANCTUARY_ZONE, key * PRESSURE_STEP + s)
    const round = Math.floor(s / o.roundSecs)
    steps.push({
      zone: SANCTUARY_ZONE, t: s, elite: 0, cap: o.bodies, amountMax: o.amountMax,
      rate: Math.min(o.rateMax, o.rate0 + o.rateGrow * s),
      w: Math.min(o.weightMax, 1 + s / o.weightSecs),
      elites: (o.elites0 + o.eliteGrow * (round + 1)) / o.eliteEvery,
      hp: base.hp * o.hpMul * o.hpPerMin ** (s / 60) * o.lateHp ** (Math.max(0, s - o.late) / 60),
      dmg: base.dmg * o.dmgPerMin ** (s / 60) * o.lateDmg ** (Math.max(0, s - o.late) / 60),
      heal: Math.max(o.healFloor, Math.min(1, 1 - (s - o.drainFrom) / (o.healEnd - o.drainFrom))),
      xp: (base.xp ?? 0) * Math.min(o.weightMax, 1 + s / o.weightSecs),
    })
  }
  tab.overtime.set(key, steps)
  return steps
}

/** Moltiplicatore dei KO del round `r` (da 0) nella classifica: la lista, poi +1 a round (senza sigilli). */
export function overtimeMult(data: GameData, r: number): number {
  const m = data.overtime?.mult ?? [1]
  return r < m.length ? m[r]! : m[m.length - 1]! + (r - m.length + 1)
}

export interface EndlessTable { steps: Step[]; d: DirectorDef; horizon: number }
const endlessTables = new WeakMap<GameData, Map<string, EndlessTable | null>>()

/**
 * Tabella della modalità senza fine per mappa (in cache), fino a collapseEnd s (poi le cure sono 0 e il gioco
 * toglie PS al secondo, non valutato). Gioco: la modalità forza sempre il livello di difficoltà 0 (Normale),
 * quindi la tabella non ha un livello. null senza direttore, dati della modalità o nemici della mappa.
 */
export function endlessTable(data: GameData, mapKey: string): EndlessTable | null {
  let byMap = endlessTables.get(data)
  if (!byMap) { byMap = new Map(); endlessTables.set(data, byMap) }
  if (byMap.has(mapKey)) return byMap.get(mapKey)!
  const d = data.director, e = data.endless
  const mix = d ? mapEnemies(data, mapKey, d) : null
  // livello forzato a Normale: si usano i moltiplicatori del livello 0
  const diff = difficultyOf(data, DEFAULT_TIER)
  let out: EndlessTable | null = null
  if (d && e && mix && diff) {
    const steps: Step[] = []
    for (let t = PRESSURE_STEP / 2; t < e.collapseEnd; t += PRESSURE_STEP) {
      const min = t / 60
      const clock = min <= e.clockKnee ? min : e.clockKnee + e.clockSlope * (min - e.clockKnee)
      const cs = clock * 60
      const tau = cs < e.vtKnee ? cs : e.vtKnee + e.vtSlope * (cs - e.vtKnee)
      const phase = t >= e.apocalypse ? e.incomeApoc : t >= e.cataclysm ? e.incomeCata : 1
      const income = (d.incomeBase + d.incomeLin * tau + d.incomePow * (tau / 60) ** d.incomeExp) * (1 + Math.min(e.incomeRamp, cs / e.incomeRampSecs)) * phase
      const c = Math.max(0, t - e.cataclysm) / 60, a = Math.max(0, t - e.apocalypse) / 60
      const grow = Math.max(0, clock - e.growFrom), night = Math.max(0, clock - e.night / 60)
      const hpCurve = (1 + e.hpLin * clock + e.hpQuad * Math.max(0, clock - e.hpQuadDelay) ** 2 + e.hpCube * clock ** 3) * e.hpGrow ** grow * e.hpNight ** night
      const dmgCurve = (1 + e.dmgLin * clock) * (1 + e.dmgLin2 * clock) * e.dmgGrow ** grow * e.dmgNight ** night
      const early = d.early + d.earlyExtra * Math.max(0, 1 - tau / d.earlyUntil)
      const collapse = Math.max(0, Math.min(1, 1 - (t - e.collapse) / (e.collapseEnd - e.collapse)))
      // gioco: le cure calano anche con l'orologio (oltre healDecayFrom min, fino a healDecayFloor)
      const decay = e.healDecayRate === undefined ? 1 : Math.max(e.healDecayFloor ?? 0, 1 - e.healDecayRate * Math.max(0, clock - (e.healDecayFrom ?? 0)))
      steps.push({
        zone: 0, t, w: 1, elites: 0, eliteDiff: d.eliteDifficulty ?? 0,
        rate: income * diff.enemyAmount / mix.cost,
        hp: mix.hp * hpCurve * e.hpKCata ** c * e.hpKApoc ** a * e.hpKApoc2 ** (a * a) * early * diff.enemyHp,
        dmg: mix.dmg * dmgCurve * e.dmgKCata ** c * e.dmgKApoc ** a * e.dmgKApoc2 ** (a * a) * diff.enemyDmg,
        elite: Math.min(e.eliteMax, e.eliteBase + e.eliteMin * clock) + diff.elite,
        cap: Math.min(d.maxEnemies, Math.round((d.capBase + d.capLin * tau + d.capQuad * (tau / 60) ** 2) * (1 + e.capMin * clock))),
        heal: Math.max(e.healMin, 1 - e.healRate * a) * collapse * decay,
        // esperienza: la stessa formula della partita classica, col fattore dei primi minuti del tempo virtuale
        xp: mix.xp * (1 + (early - 1) * XP_EARLY_K),
      })
    }
    out = { steps, d, horizon: e.collapseEnd }
  }
  byMap.set(mapKey, out)
  return out
}

export interface PressureInput {
  /** DPS alle ondate (DPS per bersaglio × area), contro i nemici della mappa. */
  clearDps: number
  /** Statistiche finali (PS, scudo, elusione, difficoltà, quantità di nemici, élite). */
  stats: Pick<StatBlock, 'maxHp' | 'shieldMax' | 'evasion' | 'difficulty' | 'enemyAmount' | 'eliteSpawn'> & { eliteDamage?: number }
  /** Frazione di un colpo che arriva: (1 − armatura) × tipi dei nemici × passiva. */
  taken: number
  /** Recupero in PS al secondo. */
  heal: number
  /** Lotte con i boss: DPS recente del contatore del gioco (per bersaglio, sulle ondate) e DPS sui boss. */
  meterDps?: number
  bossDps?: number
  /** Colpo di un boss dopo tipi (primo tipo del boss), armatura e modificatori del danno subito; senza: nessun controllo. */
  /** Danno di un colpo dei boss dopo tipi, armatura e modificatori: un prodotto di moltiplicatori (lineare in `raw`). */
  mitigate?: (raw: number, type: PkType | undefined) => number
  /** Effetti a runtime di strumenti e Reliquie (runtime.ts): bajas, spine, blocchi, salvataggi, PS bassi, moltiplicatori dinamici. */
  rt?: RtSim
  /**
   * Chiamata a ogni passo con i KO (pesati) e l'esperienza di un nemico del passo (élite comprese), e a ogni
   * guardiano sconfitto (`boss`): per la stima dell'economia.
   */
  onKills?: (kos: number, xpEach: number, boss: boolean) => void
  /** Chiamata a fine zona della partita classica dei KO (dopo il guardiano), con i secondi giocati nella zona (senza la lotta). */
  onZone?: (zone: number, secs: number) => void
  /** Guardiani più forti per zona (Grido di Rhydon): moltiplicatori della vita e del danno dei colpi. */
  guardian?: readonly { hp: number; dmg: number }[]
}

export interface PressureResult {
  /** Secondi sopravvissuti (al più la fine della modalità simulata). */
  survivedSec: number
  /** KO della classifica: partita classica e, se incassata, la Prórroga col suo moltiplicatore. */
  kos: number
  /** Vittoria viva (KO e Speedrun) o orizzonte raggiunto (senza fine). */
  completed: boolean
  /** Speedrun: secondi della corsa (lotte con i boss). */
  runSec?: number
  /** Margine: PS minimi lungo la partita / PS massimi (+ scudo), tra 0 e 1. */
  margin: number
}

/**
 * Stato della simulazione: PS, nemici vivi, secondi, PS minimi, morte; per gli effetti a runtime anche bajas
 * (totali, al secondo nell'ultimo passo, élite della zona), ricariche degli effetti a PS bassi e salvataggi usati.
 */
interface Run {
  hp: number; pool: number; alive: number; t: number; min: number; dead: boolean
  kills: number; killRate: number; zoneElite: number; lowCd: number[]; rescueAt: number[]; rescueZone: boolean[]
}

function newRun(input: PressureInput): Run {
  const pool = Math.max(1, input.stats.maxHp + input.stats.shieldMax)
  const rt = input.rt
  return {
    hp: pool, pool, alive: 0, t: 0, min: 1, dead: false, kills: 0, killRate: 0, zoneElite: 0,
    lowCd: rt ? rt.lowHp.map(() => -Infinity) : [], rescueAt: rt ? rt.rescues.map(() => -Infinity) : [], rescueZone: rt ? rt.rescues.map(() => false) : [],
  }
}

/** Copia dello stato (le liste solo se gli effetti a runtime ne hanno: è nel ciclo più caldo). */
function snapshot(r: Run): Run {
  return {
    hp: r.hp, pool: r.pool, alive: r.alive, t: r.t, min: r.min, dead: r.dead, kills: r.kills, killRate: r.killRate, zoneElite: r.zoneElite,
    lowCd: r.lowCd.length ? r.lowCd.slice() : r.lowCd, rescueAt: r.rescueAt.length ? r.rescueAt.slice() : r.rescueAt,
    rescueZone: r.rescueZone.length ? r.rescueZone.slice() : r.rescueZone,
  }
}
function restore(r: Run, b: Run): void {
  r.hp = b.hp; r.alive = b.alive; r.t = b.t; r.min = b.min; r.dead = b.dead; r.kills = b.kills; r.killRate = b.killRate; r.zoneElite = b.zoneElite
  r.lowCd = b.lowCd; r.rescueAt = b.rescueAt; r.rescueZone = b.rescueZone
}

/** Nuova zona (gioco): nuovi nemici; i salvataggi «una volta per zona» tornano disponibili; accumuli di zona azzerati. */
function newZone(r: Run): void {
  r.alive = 0; r.zoneElite = 0
  r.rescueZone = r.rescueZone.map(() => false)
}

/**
 * Usa il primo salvataggio disponibile (ordine del gioco); restituisce i secondi di invulnerabilità e il danno ad
 * area che scatena (onda del drago, fiamme della rinascita), o null se non ce ne sono.
 */
function useRescue(r: Run, rt: RtSim, maxHp: number): { iframes: number; burst: number } | null {
  for (let i = 0; i < rt.rescues.length; i++) {
    const x = rt.rescues[i]!
    if (r.rescueZone[i] || r.t < r.rescueAt[i]!) continue
    if (x.perZone) r.rescueZone[i] = true
    r.rescueAt[i] = x.perZone ? -Infinity : r.t + x.cd
    r.hp = Math.min(r.pool, x.frac * maxHp + x.flat)
    return { iframes: x.iframes, burst: x.burst ?? 0 }
  }
  return null
}

/**
 * Probabilità di élite di un nemico del passo (gioco): probabilità del passo + eliteDiff × (difficulty − 1), × eliteSpawn.
 */
function eliteChance(st: Step, s: PressureInput['stats']): number {
  return Math.min(1, Math.max(0, st.elite + (st.eliteDiff ?? 0) * (s.difficulty - 1)) * Math.max(0, s.eliteSpawn))
}
/** Vita relativa di un'élite per il danno della build: eliteHp / (c-fang × eliteDamage). */
const eliteHpOf = (d: DirectorDef, input: PressureInput) => d.eliteHp / ((input.rt?.eliteMul ?? 1) * Math.max(1e-9, input.stats.eliteDamage ?? 1))

/** Avanza di `dt` s col passo `st`; restituisce i KO (pesati). */
function advance(r: Run, st: Step, dt: number, input: PressureInput, d: DirectorDef, diffAmount: number, onKills = input.onKills): number {
  const s = input.stats
  const rt = input.rt
  const own = Math.max(0, s.difficulty) * Math.max(0, s.enemyAmount)
  const amount = st.amountMax === undefined ? own : Math.max(1, Math.min(st.amountMax, own * diffAmount))
  const ev = Math.min(0.95, Math.max(0, s.evasion))
  const cycle = (1 - ev) * d.hitIframes + ev * d.dodgeIframes
  const hitRate = (1 - ev) / cycle
  const elite = eliteChance(st, s)
  const normal = st.rate * amount, fixed = st.elites
  const fe = fixed > 0 ? fixed / (normal + fixed) : 0
  const hpK = Math.max(0, s.difficulty)
  // per nemico: vita e KO col peso, élite fisse (Prórroga) e casuali (× eliteSpawn) in media (c-fang: élite più
  // fragili; gioco: il danno contro le élite è × eliteDamage, come contro i boss)
  const eHp = eliteHpOf(d, input)
  const bodyHp = st.hp * hpK * ((1 - fe) * st.w * (1 + elite * (eHp - 1)) + fe * eHp)
  const bodyKo = (1 - fe) * st.w + fe
  const bodyDmg = st.dmg * ((1 - fe) * (1 + elite * (d.eliteDmg - 1)) + fe * d.eliteDmg)
  // contatti all'inizio del passo (nemici addosso del passo prima): spine, schivate e moltiplicatori dinamici
  // contatto: probabilità min(1, nemici liberi) (quelli fermi per uno stato non contano), × tempo non fermato
  const cut = 1 - (rt?.contactCut ?? 0), free = 1 - (rt?.ccCut ?? 0)
  const near0 = Math.min(1, r.alive * free) * cut
  let extra = 0, ratio = 0, dyn = 1
  if (rt) {
    dyn = dynMul(rt.dyn, { lambda: near0 * hitRate, killRate: r.killRate, kills: r.kills, hpFrac: r.hp / r.pool, eliteKills: r.zoneElite, alive: r.alive })
    extra = rt.thorns * near0 * hitRate + rt.perDodge * Math.min(rt.dodgeCap, near0 * ev / cycle)
    // danno ad area per baja: ogni KO ne libera altri (serie geometrica, al più metà della vita per baja)
    ratio = Math.min(0.5, (rt.perKill + elite * rt.perKillElite) / Math.max(bodyHp, 1e-9))
  }
  // nel passo i KO liberano posti sotto il tetto dei vivi: possono apparire al più tetto − vivi + KO possibili
  const capacity = (Math.max(0, input.clearDps) * dyn + extra) * dt / Math.max(bodyHp, 1e-9) / (1 - ratio)
  const spawned = Math.min((normal + fixed) * dt, Math.max(0, st.cap - r.alive) + capacity)
  const kills = Math.min(r.alive + spawned, capacity)
  r.alive = Math.min(Math.max(st.cap, r.alive), r.alive + spawned - kills)
  let hit = Math.min(bodyDmg * input.taken, d.hitCap * s.maxHp)
  // riduzione fissa per colpo (Armadura Batalla): il colpo resta almeno il 25%
  if (rt?.hitCut) hit = Math.max(0.25 * hit, hit - rt.hitCut)
  let landed = Math.min(1, r.alive * free) * cut * hitRate
  let dmgRate = landed * hit
  if (rt) {
    // colpi bloccati del tutto (uno per periodo), poi i primi colpi di ogni periodo dimezzati
    for (const T of rt.blocks) landed = Math.max(0, landed - 1 / T)
    let halved = 0
    for (const T of rt.halves) halved += Math.min(landed, 1 / T)
    // primi colpi ridotti di una parte (Piel Viscosa)
    let cut = 0
    for (const c of rt.cuts ?? []) cut += c.frac * Math.min(landed, 1 / c.every)
    dmgRate = hit * Math.max(0, landed - 0.5 * Math.min(landed, halved) - cut) * (1 - rt.healTaken)
  }
  const killRate = kills / dt
  const heal = Math.max(0, input.heal) * st.heal + (rt ? rt.perKillHeal * killRate * st.heal + rt.shieldHps : 0)
  // Multiescamas: a PS pieni il colpo è dimezzato; con le cure che superano il danno si torna pieni dopo metà colpo
  // (colpi dimezzati al secondo = 1 / (attesa del colpo + ritorno ai PS pieni)), altrimenti solo il primo del passo
  if (rt?.fullHalf && landed > 0 && r.hp >= r.pool - 1e-6) {
    const back = heal > dmgRate ? 0.5 * hit / (heal - dmgRate) : Infinity
    const k = Number.isFinite(back) ? 1 / (1 / landed + back) : Math.min(landed, 1 / dt)
    dmgRate = Math.max(0, dmgRate - 0.5 * hit * Math.min(landed, k))
  }
  let net = dmgRate - heal
  // Viaje en el Tiempo: perdendo PS, ogni `every` s si recupera quanto perso negli ultimi `back` s (se basta)
  if (rt?.rewind && net > 0 && net * rt.rewind.back >= rt.rewind.min * s.maxHp) net *= 1 - rt.rewind.back / rt.rewind.every
  r.killRate = killRate; r.kills += kills * bodyKo; r.zoneElite += kills * elite
  onKills?.(kills * bodyKo, (st.xp ?? 0) * (1 + elite * (XP_ELITE - 1)), false)
  // PS nel passo: effetti a PS bassi pronti alla loro soglia, poi salvataggi a 0; altrimenti si muore
  let left = dt, bonus = 0
  for (let guard = 0; guard < 16 && left > 1e-9; guard++) {
    if (!(net > 0)) { r.hp = Math.min(r.pool, r.hp - net * left); r.t += left; left = 0; break }
    let next = 0, which = -1
    if (rt) rt.lowHp.forEach((x, i) => {
      const th = x.below * s.maxHp
      if (r.t >= r.lowCd[i]! && th > next && th < r.pool) { next = th; which = i }
    })
    if (which >= 0 && r.hp <= next) {
      // già sotto la soglia: scatta subito
      const x = rt!.lowHp[which]!
      r.lowCd[which] = r.t + x.cd
      r.hp = Math.min(r.pool, r.hp + x.add)
      const free = Math.min(left, x.iframes)
      r.t += free; left -= free
      continue
    }
    const target = Math.max(0, next)
    const reach = (r.hp - target) / net
    if (reach >= left) { r.hp -= net * left; r.t += left; left = 0; break }
    r.hp = target; r.t += reach; left -= reach
    r.min = Math.min(r.min, r.hp / r.pool)
    if (target > 0) continue
    const used = rt ? useRescue(r, rt, s.maxHp) : null
    if (used === null) {
      r.hp = 0; r.min = 0; r.dead = true
      return (kills + bonus) * bodyKo * (1 - left / dt)
    }
    // danno ad area del salvataggio: KO in più tra i nemici addosso
    if (used.burst > 0) { const k = Math.min(r.alive, used.burst / Math.max(bodyHp, 1e-9)); r.alive -= k; bonus += k; r.kills += k * bodyKo }
    const f = Math.min(left, used.iframes)
    r.t += f; left -= f
  }
  r.min = Math.min(r.min, r.hp / r.pool)
  return (kills + bonus) * bodyKo
}

/**
 * Durata di una lotta (gioco): vita alla comparsa = DPS recente × secs × (1 + tierK × livello) × difficoltà, se
 * supera la vita base, al più hpCap × base; poi vita / DPS sui boss, e un guardiano non scende sotto il tetto
 * (capSecs − riserva). Media sui candidati. Infinity senza DPS sui boss.
 */
export function bossFightSeconds(data: GameData, fight: { hp: number[]; secs: number; cap: number | null }, tier: number, difficulty: number, meterDps: number, bossDps: number, hpMul = 1): number {
  const f = data.bossFights
  if (!f || !(bossDps > 0)) return Infinity
  const k = Math.max(0, difficulty)
  const budget = Math.max(0, meterDps) * fight.secs * (1 + f.tierK * tier) * k
  let sum = 0
  for (const h0 of fight.hp) {
    const base = h0 * k * hpMul
    const hp = budget > base ? Math.min(budget, f.hpCap * base) : base
    sum += Math.max(fight.cap ?? 0, exhausted(f, fight.secs, hp / bossDps))
  }
  return sum / fight.hp.length
}

/**
 * Stanchezza (gioco): oltre exhaustAfter × secs s il boss subisce danno × exhaustBase^(s in più / exhaustSecs), quindi
 * una lotta che durerebbe `t` s a danno costante finisce prima: si risolve l'integrale del moltiplicatore.
 */
function exhausted(f: NonNullable<GameData['bossFights']>, secs: number, t: number): number {
  const t0 = f.exhaustAfter * secs
  if (!(t > t0) || !Number.isFinite(t)) return t
  const ln = Math.log(f.exhaustBase)
  return t0 + f.exhaustSecs / ln * Math.log(1 + (t - t0) * ln / f.exhaustSecs)
}

/**
 * Colpo più forte (PS) di un guardiano della lotta `fight` a `t` s di zona, sul peggiore dei candidati (gioco:
 * danno del boss = statistica × danno del direttore × bossDmg; colpo = × moltiplicatore × danno del livello, poi
 * tipi, armatura e modificatori; almeno minimo × PS, al più tetto × PS). null senza colpi nei dati o senza `mitigate`.
 */
export function bossBiggestHit(data: GameData, tab: PressureTable, fight: Fight, t: number, input: PressureInput): number | null {
  const sh = data.bossStrikes && input.mitigate && fight.dmg?.length ? shapeOf(data.bossStrikes, tab, input, fight) : null
  if (!sh) return null
  const zd = zoneDmgOf(tab, fight.zone, t) * (input.guardian?.[fight.zone]?.dmg ?? 1)
  let worst = 0
  for (let j = 0; j < sh.a.length; j++) worst = Math.max(worst, Math.min(Math.max(sh.a[j]! * zd, sh.least[j]!), sh.cap[j]!))
  return worst
}

/** Danno del direttore della zona a `t` s (stessa formula dei nemici, senza la statistica della mappa); in cache. */
function zoneDmgOf(tab: PressureTable, zone: number, t: number): number {
  const key = zone * 1e6 + t
  let v = tab.bossDmg.get(key)
  if (v === undefined) { v = classicStep(tab.d, { hp: 1, dmg: 1, cost: 1, xp: 1 }, tab.diff, tab.tier, zone, t).dmg; tab.bossDmg.set(key, v) }
  return v
}

interface Shape { a: number[]; least: number[]; cap: number[] }
const shapes = new WeakMap<PressureInput, Map<Fight, Shape>>()
/**
 * Colpi di un guardiano per una build, per candidato e colpo: il danno che arriva è a × danno del direttore (a =
 * statistica × bossDmg × moltiplicatore × frazione che arriva; `mitigate` è un prodotto di moltiplicatori, quindi
 * basta valutarla su 1), il minimo e il tetto in PS non dipendono dal tempo. In cache per simulazione.
 */
function shapeOf(k: BossStrikeDef, tab: PressureTable, input: PressureInput, fight: Fight): Shape {
  let byFight = shapes.get(input)
  if (!byFight) { byFight = new Map(); shapes.set(input, byFight) }
  let sh = byFight.get(fight)
  if (sh) return sh
  sh = { a: [], least: [], cap: [] }
  const maxHp = input.stats.maxHp, tierK = at(tab.tier, k.strikeTier)
  fight.dmg!.forEach((base, i) => {
    const f = Math.max(0, input.mitigate!(1, fight.types?.[i]))
    for (const [mult, floor, cap] of k.hits) {
      const tierFloor = floor! >= k.bigFloor ? floor! : floor! * tierK
      sh!.a.push(base * k.bossDmg * mult! * f)
      sh!.least.push(maxHp * tierFloor * (1 - k.floorMitigation * (1 - Math.min(1, f))))
      sh!.cap.push(cap! * maxHp)
    }
  })
  byFight.set(fight, sh)
  return sh
}

/** Passo della zona `zone` a `t` s di zona (oltre la fine della zona si resta all'ultimo passo). */
function stepAt(tab: PressureTable, zone: number, t: number): Step {
  const first = tab.zoneStart[zone]!, last = (zone + 1 < CLASSIC_ZONES ? tab.zoneStart[zone + 1]! : tab.steps.length) - 1
  return tab.steps[Math.min(first + Math.max(0, Math.floor(t / PRESSURE_STEP + 1e-9)), last)]!
}

/**
 * Contatore del DPS recente del gioco sulle ondate a `t` s della zona: il gioco registra su un nemico al più la vita
 * che gli resta (diviso il suo peso), quindi il bersaglio migliore di un secondo vale al più la vita di un nemico:
 * il DPS per bersaglio della build, al più la vita media di un nemico del passo (élite comprese).
 */
export function meterAt(tab: PressureTable, zone: number, t: number, input: PressureInput): number {
  const st = stepAt(tab, zone, t)
  const hp = st.hp * Math.max(0, input.stats.difficulty) * (1 + eliteChance(st, input.stats) * (tab.d.eliteHp - 1))
  return Math.min(Math.max(0, input.meterDps ?? 0), hp)
}

/** Durata della lotta col guardiano `fight` svegliato a `t` s di zona (contatore limitato dalla vita dei nemici). */
export function guardianSeconds(data: GameData, tab: PressureTable, fight: Fight, t: number, input: PressureInput): number {
  return bossFightSeconds(data, fight, tab.tier, input.stats.difficulty, meterAt(tab, fight.zone, t, input), input.bossDps ?? 0, input.guardian?.[fight.zone]?.hp ?? 1)
}

/**
 * Durata della lotta col leggendario: il contatore vede le ondate di fine zona 3 o, se più alto, il guardiano 3
 * (la sua lotta è dentro la finestra del contatore; gioco: il danno sul boss si registra dopo il suo tetto, cioè al
 * più vita / capSecs).
 */
export function legendarySeconds(data: GameData, tab: PressureTable, input: PressureInput): number {
  if (!tab.legendary) return 0
  const z = CLASSIC_ZONES - 1, g = tab.guardians?.[z], f = data.bossFights
  const k = Math.max(0, input.stats.difficulty)
  const rate = g && f && g.hp.length ? Math.min(input.bossDps ?? 0, g.hp.reduce((a, h) => a + h, 0) / g.hp.length * k / at(z, f.capSecs)) : 0
  const meter = Math.max(meterAt(tab, z, tab.d.stageSeconds, input), rate)
  return bossFightSeconds(data, tab.legendary, tab.tier, input.stats.difficulty, meter, input.bossDps ?? 0)
}

/** Ingresso con le cure × k (ferita dopo un colpo dei boss), in cache. */
const wounded = new WeakMap<PressureInput, PressureInput>()
function woundedInput(input: PressureInput, k: number): PressureInput {
  let w = wounded.get(input)
  if (!w) {
    const rt = input.rt
    w = { ...input, heal: input.heal * k, ...(rt ? { rt: { ...rt, shieldHps: rt.shieldHps * k, perKillHeal: rt.perKillHeal * k } } : {}) }
    wounded.set(input, w)
  }
  return w
}

/** Ondate durante la lotta (Speedrun): da `from` s di zona; i KO si sommano in `kos`. */
export interface FightWaves { from: number; kos: number; onKills?: PressureInput['onKills'] }

/**
 * Lotta con un guardiano nel tempo, per `secs` s (gioco): un colpo ogni BOSS_STRIKE_EVERY s, dal risveglio, ognuno
 * il più forte del moveset (bossBiggestHit) × BOSS_STRIKE_HIT; la schivata conta × evade sui colpi (valore atteso).
 * Tra un colpo e l'altro le cure (× woundHeal per wound s dopo il colpo, la ferita del gioco); lo scudo del gioco si
 * ricarica solo dopo 3 s senza colpi, quindi qui non si ricarica a parte (resta nel totale dei PS, come nelle
 * ondate). A 0 PS un salvataggio (ordine del gioco, con la sua invulnerabilità), altrimenti si perde. Con `waves`
 * le ondate della zona continuano intanto (cure comprese); senza, contano solo le cure. Lascia in `r` i PS dopo
 * la lotta. null senza colpi nei dati (nessun controllo; con `waves` si giocano solo le ondate).
 */
export function fightGuardian(data: GameData, tab: PressureTable, fight: Fight, t: number, input: PressureInput, r: Run, secs: number, waves?: FightWaves): boolean | null {
  const hit = bossBiggestHit(data, tab, fight, t, input)
  if (hit === null) {
    if (waves && Number.isFinite(secs)) waves.kos += runSegment(r, tab, fight.zone, input, waves.from, secs, waves.onKills)
    return null
  }
  // senza DPS sui boss la lotta non finisce
  if (!Number.isFinite(secs)) { r.hp = 0; r.min = 0; r.dead = true; return false }
  const k = data.bossStrikes!
  const ev = Math.min(0.95, Math.max(0, input.stats.evasion))
  const dmg = hit * BOSS_STRIKE_HIT * (1 - ev * (k.evade ?? 1))
  const wound = k.wound ? at(tab.tier, k.wound) : 0
  const hurt = (k.woundHeal ?? 1) < 1 ? woundedInput(input, k.woundHeal!) : input
  const healOf = (x: PressureInput) => Math.max(0, x.heal) + (x.rt?.shieldHps ?? 0)
  let safe = 0
  for (let tk = 0; tk < secs - 1e-9; tk += BOSS_STRIKE_EVERY) {
    if (tk >= safe - 1e-9 && dmg > 0) {
      r.hp -= dmg
      if (r.hp <= 0) {
        const free = input.rt ? useRescue(r, input.rt, input.stats.maxHp) : null
        if (free === null) { r.hp = 0; r.min = 0; r.dead = true; return false }
        safe = tk + free.iframes
      }
      r.min = Math.min(r.min, r.hp / r.pool)
    }
    const dt = Math.min(BOSS_STRIKE_EVERY, secs - tk), w = Math.min(dt, wound)
    if (waves) {
      if (w > 1e-9) waves.kos += runSegment(r, tab, fight.zone, hurt, waves.from + tk, w, waves.onKills)
      if (dt - w > 1e-9 && !r.dead) waves.kos += runSegment(r, tab, fight.zone, input, waves.from + tk + w, dt - w, waves.onKills)
      if (r.dead) return false
    } else {
      r.hp = Math.min(r.pool, r.hp + healOf(hurt) * w + healOf(input) * (dt - w))
    }
  }
  return true
}

/**
 * Come fightGuardian senza ondate, ma senza cambiare `r`: la lotta si vincerebbe adesso? (controllo di runKoZone,
 * a ogni passo: senza copie dello stato). null senza colpi nei dati.
 */
function winsGuardian(data: GameData, tab: PressureTable, fight: Fight, t: number, input: PressureInput, r: Run, secs: number): boolean | null {
  const hit = bossBiggestHit(data, tab, fight, t, input)
  if (hit === null) return null
  if (!Number.isFinite(secs)) return false
  const k = data.bossStrikes!
  const ev = Math.min(0.95, Math.max(0, input.stats.evasion))
  const dmg = hit * BOSS_STRIKE_HIT * (1 - ev * (k.evade ?? 1))
  const wound = k.wound ? at(tab.tier, k.wound) : 0
  const rt = input.rt
  const heal = Math.max(0, input.heal) + (rt?.shieldHps ?? 0), healW = heal * (k.woundHeal ?? 1)
  let hp = r.hp, safe = 0
  let used: boolean[] | null = null
  for (let tk = 0; tk < secs - 1e-9; tk += BOSS_STRIKE_EVERY) {
    if (tk >= safe - 1e-9 && dmg > 0) {
      hp -= dmg
      if (hp <= 0) {
        // primo salvataggio disponibile (ordine del gioco), come useRescue
        let free: number | null = null
        if (rt) {
          for (let i = 0; i < rt.rescues.length; i++) {
            if (r.rescueZone[i] || r.t < r.rescueAt[i]! || used?.[i]) continue
            const x = rt.rescues[i]!
            ;(used ??= [])[i] = true
            hp = Math.min(r.pool, x.frac * input.stats.maxHp + x.flat)
            free = x.iframes
            break
          }
        }
        if (free === null) return false
        safe = tk + free
      }
    }
    const dt = Math.min(BOSS_STRIKE_EVERY, secs - tk), w = Math.min(dt, wound)
    hp = Math.min(r.pool, hp + healW * w + heal * (dt - w))
  }
  return true
}

/**
 * Zona dei KO: si resta fino a stageSeconds, ma il guardiano si sveglia quando vuoi (gioco), quindi si va da lui
 * prima che i PS scendano sotto quel che serve per vincerne la lotta (passo per passo: il passo dopo il quale la
 * lotta non si vincerebbe più non si gioca). Se già adesso non si vincerebbe, andarci prima non salva: si resta a
 * fare KO. Senza controllo dei colpi si resta tutta la zona. Restituisce i KO e i secondi giocati. KO ed
 * esperienza di un passo rifiutato non arrivano a `onKills`.
 */
function runKoZone(data: GameData, r: Run, tab: PressureTable, zone: number, input: PressureInput, g: Fight | undefined): { kos: number; secs: number } {
  const secs = tab.d.stageSeconds
  const check = (t: number) => (g ? winsGuardian(data, tab, g, t, input, r, guardianSeconds(data, tab, g, t, input)) : null)
  const pending: [number, number, boolean][] = []
  const hook = input.onKills
  const buffer = hook ? (k: number, x: number, b: boolean) => { pending.push([k, x, b]) } : NO_KILLS
  let kos = 0, done = 0, canLeave = check(0) === true
  for (let i = tab.zoneStart[zone]!; done < secs - 1e-9 && !r.dead; i++) {
    const dt = Math.min(PRESSURE_STEP, secs - done)
    // la copia serve solo per tornare indietro, cioè se adesso si può andare dal guardiano
    const before = canLeave ? snapshot(r) : null
    pending.length = 0
    const k = advance(r, tab.steps[i]!, dt, input, tab.d, tab.diff.enemyAmount, buffer)
    const ok = !r.dead && check(done + dt) === true
    if (before && !ok) { restore(r, before); break }
    for (const [a, b, c] of pending) hook!(a, b, c)
    canLeave = ok
    kos += k
    done += dt
  }
  return { kos, secs: done }
}
const NO_KILLS = () => {}

/**
 * KO (classifica «más bajas»): si resta in ogni zona stageSeconds s, o meno se serve per vincere la lotta col
 * guardiano (vedi runKoZone e fightGuardian; i PS dopo la lotta passano alla zona dopo); i KO contano anche se si
 * muore (il punteggio però penalizza la morte, vedi runScore). Con santuario, leggendario e dati della Prórroga:
 * lotta col leggendario, poi round della Prórroga; si incassa alla fine dell'ultimo round superato vivi (KO del
 * round × moltiplicatore), oppure, se conviene, si muore nel round e i suoi KO contano senza moltiplicatore.
 * `phases`: build della zona 1, 2, 3 (Inizio, Metà, Fine) al loro livello; oltre, e nel santuario, `input`.
 */
export function simulateKos(data: GameData, tab: PressureTable, input: PressureInput, phases?: readonly PressureInput[]): PressureResult {
  const zoneInput = (z: number) => (phases && z < phases.length ? phases[z]! : input)
  let cur = zoneInput(0)
  const r = newRun(cur)
  let kos = 0
  for (let z = 0; z < CLASSIC_ZONES && !r.dead; z++) {
    const next = zoneInput(z)
    if (next !== cur) { runRebind(r, next); cur = next }
    const g = tab.guardians?.[z]
    const zone = runKoZone(data, r, tab, z, cur, g)
    kos += zone.kos
    // lotta col guardiano: se non la vince nemmeno andandoci prima, la partita finisce lì (i KO fatti contano)
    if (!r.dead && g) fightGuardian(data, tab, g, zone.secs, cur, r, guardianSeconds(data, tab, g, zone.secs, cur))
    if (!r.dead && g?.xp) cur.onKills?.(1, g.xp, true)
    if (!r.dead) cur.onZone?.(z, zone.secs)
    // la zona dopo (e il santuario) si apre con nuovi nemici; i PS restano (gioco)
    newZone(r)
  }
  if (r.dead) return { survivedSec: r.t, kos, completed: false, margin: 0 }
  if (cur !== input) { runRebind(r, input); cur = input }
  const leg = tab.legendary ? legendarySeconds(data, tab, input) : Infinity
  const steps = Number.isFinite(leg) ? overtimeSteps(data, tab, leg) : null
  if (!steps || !data.overtime) return { survivedSec: r.t, kos, completed: true, margin: r.min }
  r.t += leg
  const perRound = data.overtime.roundSecs / PRESSURE_STEP
  let cashed = 0, raw = 0, round = 0, roundKos = 0, margin = r.min, time = r.t
  for (let i = 0; i < steps.length && !r.dead; i++) {
    roundKos += advance(r, steps[i]!, PRESSURE_STEP, input, tab.d, tab.diff.enemyAmount)
    if (!r.dead && (i + 1) % perRound === 0) {
      cashed += roundKos * overtimeMult(data, round); raw += roundKos
      round++; roundKos = 0; margin = r.min; time = r.t
    }
  }
  // morire nel round: i KO fatti contano senza moltiplicatore; meglio incassare prima, se vale di più
  // (margine: PS minimi fino all'ultimo round superato, la parte giocata senza rischio)
  if (r.dead && raw + roundKos > cashed) return { survivedSec: r.t, kos: kos + raw + roundKos, completed: true, margin }
  return { survivedSec: time, kos: kos + cashed, completed: true, margin }
}

/**
 * Speedrun (classifica «victoria más rápida»: tempo della vittoria) con la build completa da subito: il guardiano
 * si sveglia appena entri nella zona e lo si combatte nel tempo con le ondate addosso (fightGuardian), poi il
 * leggendario del santuario. Tempo = somma delle lotte; tragitti e farm sono nel piano (speedplan.ts).
 */
export function simulateSpeedrun(data: GameData, tab: PressureTable, input: PressureInput): PressureResult | null {
  if (!tab.guardians) return null
  const r = newRun(input)
  const times = tab.guardians.map(g => guardianSeconds(data, tab, g, 0, input))
  const leg = tab.legendary ? legendarySeconds(data, tab, input) : 0
  const runSec = times.reduce((a, x) => a + x, 0) + leg
  let kos = 0
  for (let z = 0; z < CLASSIC_ZONES && !r.dead; z++) {
    if (!Number.isFinite(times[z]!)) { r.dead = true; r.min = 0; break }
    const waves: FightWaves = { from: 0, kos: 0 }
    fightGuardian(data, tab, tab.guardians[z]!, 0, input, r, times[z]!, waves)
    kos += waves.kos
    // la zona dopo si apre con nuovi nemici
    newZone(r)
  }
  if (r.dead) return { survivedSec: r.t, kos, completed: false, runSec, margin: 0 }
  return { survivedSec: r.t + leg, kos, completed: true, runSec, margin: r.min }
}

/**
 * Modalità senza fine (classifica «supervivencia más larga»): secondi sopravvissuti fino all'orizzonte.
 * `phases`: build dei primi tratti di `phaseSecs` s (Inizio, Metà, Fine); oltre, `input`.
 */
export function simulateEndless(tab: EndlessTable, input: PressureInput, phases?: readonly PressureInput[], phaseSecs = Infinity): PressureResult {
  const at = (t: number) => { const i = Math.floor(t / phaseSecs); return phases && i < phases.length ? phases[i]! : input }
  let cur = at(0)
  const r = newRun(cur)
  let kos = 0
  for (const st of tab.steps) {
    const next = at(st.t)
    if (next !== cur) { runRebind(r, next); cur = next }
    kos += advance(r, st, PRESSURE_STEP, cur, tab.d, 1)
    if (r.dead) break
  }
  return { survivedSec: r.t, kos, completed: !r.dead, margin: r.dead ? 0 : r.min }
}

/**
 * Speedrun a tratti (speedplan.ts): la corsa con la build che cresce lungo la partita. Lo stato è quello della
 * simulazione (PS, nemici vivi, salvataggi); si avanza a pezzi di zona, si cambia build e si lotta coi guardiani.
 */
export type RunState = Run
export const runStart = (input: PressureInput): RunState => newRun(input)
export const runClone = (r: RunState): RunState => snapshot(r)
export const runNewZone = (r: RunState): void => newZone(r)
export const runDead = (r: RunState): boolean => r.dead

/**
 * Cambio di build: i PS massimi nuovi (i PS in più si aggiungono a quelli attuali, scelta del motore), effetti a
 * PS bassi e salvataggi della nuova build pronti.
 */
export function runRebind(r: RunState, input: PressureInput): void {
  const pool = Math.max(1, input.stats.maxHp + input.stats.shieldMax)
  r.hp = Math.min(pool, r.hp + Math.max(0, pool - r.pool))
  r.pool = pool
  const rt = input.rt
  if (r.lowCd.length !== (rt?.lowHp.length ?? 0)) r.lowCd = rt ? rt.lowHp.map(() => -Infinity) : []
  if (r.rescueAt.length !== (rt?.rescues.length ?? 0)) { r.rescueAt = rt ? rt.rescues.map(() => -Infinity) : []; r.rescueZone = rt ? rt.rescues.map(() => false) : [] }
}

/**
 * `secs` s della zona `zone` da `from` s di zona (passi della tabella; oltre la fine si resta all'ultimo). `onKills`
 * riceve i KO e l'esperienza di un nemico di ogni pezzo di passo. Restituisce i KO.
 */
export function runSegment(r: RunState, tab: PressureTable, zone: number, input: PressureInput, from: number, secs: number, onKills?: PressureInput['onKills']): number {
  const first = tab.zoneStart[zone]!, last = (zone + 1 < CLASSIC_ZONES ? tab.zoneStart[zone + 1]! : tab.steps.length) - 1
  let kos = 0, t = from
  const end = from + secs
  while (t < end - 1e-9 && !r.dead) {
    const k = Math.floor(t / PRESSURE_STEP + 1e-9)
    const dt = Math.min((k + 1) * PRESSURE_STEP, end) - t
    kos += advance(r, tab.steps[Math.min(first + k, last)]!, dt, input, tab.d, tab.diff.enemyAmount, onKills)
    t += dt
  }
  return kos
}

/**
 * Guardiano della zona svegliato a `t` s di zona (gioco): la vita base usa la curva della zona al tempo virtuale
 * di quel momento (tempo di zona + spostamento della zona), almeno a minMinutes. In cache per zona e secondo.
 */
export function guardianAt(data: GameData, tab: PressureTable, zone: number, t: number): Fight | null {
  const g = tab.guardians?.[zone]
  const f = data.bossFights
  if (!g || !f) return null
  const tau = t + (tab.d.timeOffset[zone] ?? 0) * Math.min(1, t / tab.d.timeOffsetRamp)
  const m = tau / 60
  if (m <= f.minMinutes) return g
  const key = `${zone}#${Math.round(t)}`
  let byT = guardianCache.get(tab)
  if (!byT) { byT = new Map(); guardianCache.set(tab, byT) }
  let out = byT.get(key)
  if (!out) {
    const k = classicHp(tab.d, zone, m) / classicHp(tab.d, zone, f.minMinutes)
    out = { ...g, hp: g.hp.map(h => h * k) }
    byT.set(key, out)
  }
  return out
}
const guardianCache = new WeakMap<PressureTable, Map<string, Fight>>()

/** Lotta col guardiano `fight` svegliato a `t` s di zona nella corsa a tratti `r`, con le ondate (vedi fightGuardian). */
export function runFightGuardian(data: GameData, tab: PressureTable, fight: Fight, t: number, input: PressureInput, r: RunState, secs: number, onKills?: PressureInput['onKills']): boolean {
  return fightGuardian(data, tab, fight, t, input, r, secs, { from: t, kos: 0, ...(onKills ? { onKills } : {}) }) !== false && !r.dead
}

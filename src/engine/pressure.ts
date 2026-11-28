/**
 * Pressione dei nemici: simulazione a passi della partita classica (3 zone) con il direttore delle apparizioni
 * del gioco (GameData.director). Modello del motore, con i numeri del gioco:
 *
 * - Ogni passo (PRESSURE_STEP s) il direttore guadagna crediti (rendita × (1 + k × (zona − 1)) × difficoltà ×
 *   quantità di nemici) e li spende in nemici della mappa (costo 1 + BST / k), finché i vivi non raggiungono il
 *   tetto della zona. Vita e danno dei nemici crescono col tempo virtuale τ (tempo + spostamento della zona),
 *   come nel gioco; le élite (probabilità che sale col tempo, × statistica «eliteSpawn») sono contate in media.
 * - Capacità di KO: DPS alle ondate (clear: DPS per bersaglio × area) / vita media del nemico. I KO del passo
 *   sono il minimo tra nemici presenti e capacità; quelli non uccisi restano vivi (arretrato).
 * - Contatto (gioco): un nemico che ti tocca colpisce con il suo danno (× tipi, × armatura, × passiva), al più
 *   hitCap × PS massimi per colpo, poi sei invulnerabile per hitIframes s (dopo una schivata dodgeIframes s):
 *   con nemici addosso il danno al secondo non dipende da quanti sono. «Addosso» = arretrato dei nemici non
 *   uccisi: probabilità di contatto min(1, arretrato) (stima del motore: solo chi sopravvive arriva a te).
 * - PS: si parte da PS massimi + scudo, si recupera `heal` PS/s (rigenerazione, % e robo di vita); a 0 si muore.
 *
 * - Difficoltà (GameData.difficulties, livello `tier`): vita, danno, quantità e tetto dei nemici, élite in più e
 *   danno di fine zona (late, lateEnd del direttore) del livello scelto.
 *
 * Non valutati (vedi PRESSURE_UNMODELED): eventi del direttore (sciami, stampede, ondate di élite, Alfa, totem,
 * evocatori), nemici a distanza, danno dei boss. Il gioco può rappresentare più nemici con uno solo (peso)
 * quando i vivi superano il tetto di quelli disegnati: qui ogni nemico conta uno.
 */
import type { DifficultyDef, DirectorDef, GameData, StatBlock } from './types'

export const PRESSURE_STEP = 10
export const CLASSIC_ZONES = 3
/** Orizzonte della Sopravvivenza oltre la partita: secondi di «enjambre final» nella zona 3 (fuori tempo). */
export const SURVIVAL_OVERTIME = 600

export const PRESSURE_UNMODELED: readonly string[] = [
  'eventi del direttore (sciami, stampede, ondate di élite, Alfa, totem, evocatori) non valutati',
  'nemici che attaccano a distanza non valutati: conta solo il contatto',
  'danno dei boss non valutato',
  'difficoltà: velocità dei nemici, eventi più grandi e anticipati e ricompense non valutati',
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

interface Step { zone: number; t: number; income: number; hp: number; dmg: number; elite: number; cap: number }
export interface PressureTable { steps: Step[]; classicSteps: number; d: DirectorDef; tier: number }

/** Media pesata dei nemici della mappa: vita base, danno base e costo in crediti. null senza nemici noti. */
function mapEnemies(data: GameData, mapKey: string, d: DirectorDef): { hp: number; dmg: number; cost: number } | null {
  const map = data.maps?.find(m => m.key === mapKey)
  if (!map) return null
  const mons = new Map(data.mons.map(m => [m.key, m]))
  let w = 0, hp = 0, dmg = 0, cost = 0
  for (const e of map.enemies) {
    const m = mons.get(e.mon)
    if (!m || !(e.w > 0)) continue
    const b = m.base
    const bst = b.hp + b.atk + b.def + b.spa + b.spd + b.spe
    w += e.w
    hp += e.w * (d.enemyHpBase + bst * d.enemyHpPerBst)
    dmg += e.w * (d.enemyDmgBase + b.atk / d.enemyDmgAtkDiv + b.spa / d.enemyDmgSpaDiv)
    cost += e.w * (1 + bst / d.costPerBst)
  }
  return w > 0 ? { hp: hp / w, dmg: dmg / w, cost: cost / w } : null
}

const tables = new WeakMap<GameData, Map<string, PressureTable | null>>()

/**
 * Tabella dei passi per mappa e difficoltà (in cache): zone 1–3 di stageSeconds, poi SURVIVAL_OVERTIME s fuori
 * tempo in zona 3. null senza direttore, senza nemici della mappa o con un livello di difficoltà sconosciuto.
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
    const steps: Step[] = []
    const at = (i: number, xs: number[]) => xs[Math.min(i, xs.length - 1)]!
    const push = (zone: number, t: number) => {
      const tau = t + at(zone, d.timeOffset) * Math.min(1, t / d.timeOffsetRamp)
      const m = tau / 60
      const over = Math.max(0, t - d.stageSeconds) / 60
      const delay = zone === 0 ? d.hpDelay1 : 0
      const hpMult = (1 + d.hpLin * m + at(zone, d.hpQuad) * Math.max(0, m - delay) ** 2) * at(zone, d.hpZone)
      const early = d.early + d.earlyExtra * Math.max(0, 1 - tau / d.earlyUntil)
      const late = zone === 0 ? 1 : at(tier, zone === 1 ? d.late : d.lateEnd)
      const dmgMult = (1 + d.dmgLin * m) * at(zone, d.dmgZone) * late
      const income = (d.incomeBase + d.incomeLin * tau + d.incomePow * (tau / 60) ** d.incomeExp) * (1 + d.incomeStage * zone)
      const cap = Math.min(d.maxEnemies, Math.round((d.capBase + d.capLin * tau + d.capQuad * (tau / 60) ** 2) * (1 + d.capStage * zone) * diff.cap))
      steps.push({
        zone, t,
        income: income * diff.enemyAmount * (over > 0 ? d.swarmIncome : 1) / mix.cost,
        hp: mix.hp * hpMult * early * diff.enemyHp * d.swarmHp ** over,
        dmg: mix.dmg * dmgMult * diff.enemyDmg * d.swarmDmg ** over,
        elite: d.eliteBase + d.eliteMin * t / 60 + d.eliteStage * zone + diff.elite,
        cap,
      })
    }
    for (let z = 0; z < CLASSIC_ZONES; z++) for (let t = PRESSURE_STEP / 2; t < d.stageSeconds; t += PRESSURE_STEP) push(z, t)
    const classicSteps = steps.length
    for (let t = d.stageSeconds + PRESSURE_STEP / 2; t < d.stageSeconds + SURVIVAL_OVERTIME; t += PRESSURE_STEP) push(CLASSIC_ZONES - 1, t)
    out = { steps, classicSteps, d, tier }
  }
  byMap.set(key, out)
  return out
}

export interface PressureInput {
  /** DPS alle ondate (DPS per bersaglio × area), contro i nemici della mappa. */
  clearDps: number
  /** Statistiche finali (PS, scudo, elusione, difficoltà, quantità di nemici, élite). */
  stats: Pick<StatBlock, 'maxHp' | 'shieldMax' | 'evasion' | 'difficulty' | 'enemyAmount' | 'eliteSpawn'>
  /** Frazione di un colpo che arriva: (1 − armatura) × tipi dei nemici × passiva. */
  taken: number
  /** Recupero in PS al secondo. */
  heal: number
}

export interface PressureResult {
  /** Secondi sopravvissuti (al più l'orizzonte). */
  survivedSec: number
  /** KO nella partita classica (fino alla morte o alla fine delle 3 zone). */
  kos: number
  /** Le 3 zone superate vive. */
  completed: boolean
  /** Secondi della partita classica (3 zone). */
  classicSec: number
}

/** Simula la partita (e, con `overtime`, il fuori tempo della Sopravvivenza). */
export function simulatePressure(tab: PressureTable, input: PressureInput, overtime = false): PressureResult {
  const { d } = tab
  const s = input.stats
  const amount = Math.max(0, s.difficulty) * Math.max(0, s.enemyAmount)
  const hpK = Math.max(0, s.difficulty)
  const pool = Math.max(1, s.maxHp + s.shieldMax)
  const ev = Math.min(0.95, Math.max(0, s.evasion))
  const hitRate = (1 - ev) / ((1 - ev) * d.hitIframes + ev * d.dodgeIframes)
  const n = overtime ? tab.steps.length : tab.classicSteps
  const dt = PRESSURE_STEP
  let hp = pool, alive = 0, kos = 0, t = 0
  for (let i = 0; i < n; i++) {
    const st = tab.steps[i]!
    const elite = Math.min(1, st.elite * Math.max(0, s.eliteSpawn))
    const enemyHp = st.hp * hpK * (1 + elite * (d.eliteHp - 1))
    const enemyDmg = st.dmg * (1 + elite * (d.eliteDmg - 1))
    const spawned = Math.min(st.income * amount * dt, Math.max(0, st.cap - alive))
    const kills = Math.min(alive + spawned, Math.max(0, input.clearDps) * dt / Math.max(enemyHp, 1e-9))
    alive += spawned - kills
    if (i < tab.classicSteps) kos += kills
    const hit = Math.min(enemyDmg * input.taken, d.hitCap * s.maxHp)
    const net = Math.min(1, alive) * hit * hitRate - Math.max(0, input.heal)
    if (net > 0 && hp - net * dt <= 0) {
      t += hp / net
      return { survivedSec: t, kos, completed: i >= tab.classicSteps, classicSec: tab.classicSteps * dt }
    }
    hp = Math.min(pool, hp - net * dt)
    t += dt
  }
  return { survivedSec: t, kos, completed: true, classicSec: tab.classicSteps * dt }
}

import type { Mon, MoveClass, StatBlock, StatKey } from './types'

/**
 * Blocco iniziale, come nel gioco: partono da 1 attackSpeed, area, duration, projSpeed, knockback,
 * xpGain, gold, statusDamage, healing, superEffective, eliteDamage, powerup e anche difficulty,
 * jumpHeight, statusChance, enemyAmount, eliteSpawn, slam; tutte le altre da 0. Scritto come letterale a forma fissa (non aggiungendo chiavi una per volta): così V8
 * non lo mette in "dictionary mode" e le copie in applyMods restano veloci (percorso caldo
 * dell'ottimizzatore).
 */
const blankBlock = (): StatBlock => ({
  typeBoost: {},
  maxHp: 0, regen: 0, armor: 0, evasion: 0, shieldMax: 0, moveSpeed: 0, damage: 0, physical: 0, special: 0,
  attackSpeed: 1, projectiles: 0, area: 1, duration: 1, projSpeed: 1, critChance: 0, critDamage: 0,
  lifesteal: 0, thorns: 0, knockback: 1, pickupRange: 0, xpGain: 1, gold: 1, luck: 0, difficulty: 1,
  eliteDamage: 1, extraJumps: 0, jumpHeight: 1, statusChance: 1, statusDamage: 1, healing: 1,
  superEffective: 1, flinch: 0, bounces: 0, enemyAmount: 1, megaCrit: 0, overheal: 0, powerup: 1,
  eliteSpawn: 1, slam: 1,
})

const classValues = (mon: Mon) => {
  const b = mon.base
  const total = b.hp + b.atk + b.def + b.spa + b.spd + b.spe
  const norm = (x: number) => (x / total) * 6
  return {
    norm,
    physical: Math.max(0.85, 1.02 + 0.3 * (norm(b.atk) - 1)),
    special: Math.max(0.85, 1.02 + 0.3 * (norm(b.spa) - 1)),
  }
}

/**
 * Statistiche iniziali come la funzione del gioco: `mon.base` sono le statistiche passate al gioco (per una
 * build sono quelle della linea, vedi lineStatsMon), `growth` lo stadio di crescita (0–2, vedi growthStage).
 */
export function computeBaseStats(
  mon: Mon,
  growth: number,
  extra: Partial<Record<StatKey, number>> = {},
): StatBlock {
  const { norm, physical, special } = classValues(mon)
  const b = mon.base
  const s = 1 + growth * 0.12

  const block = blankBlock()

  block.maxHp = Math.round((70 + 45 * norm(b.hp)) * s)
  block.regen = 0.25 + 0.25 * norm(b.hp)
  block.armor = 6 * norm(b.def) + 3 * norm(b.spd)
  block.evasion = 0.02 + 0.02 * norm(b.spe)
  block.moveSpeed = 0.92 + 0.12 * norm(b.spe)
  block.damage = s
  block.physical = physical
  block.special = special
  block.critChance = 0.05
  block.critDamage = 1.75
  block.pickupRange = 6

  for (const k of Object.keys(extra) as StatKey[]) block[k] += extra[k] ?? 0
  return block
}

export function classBias(mon: Mon): MoveClass | null {
  const { physical, special } = classValues(mon)
  if (Math.abs(physical - special) < 0.05) return null
  return physical > special ? 'physical' : 'special'
}

/**
 * Il gioco calcola statistiche e classe del kit con `lineStats`: le statistiche della forma finale della
 * linea (media se si ramifica), non quelle della specie. Ritorna il Pokémon con `base` = statistiche della linea.
 */
export function lineStatsMon(mon: Mon): Mon {
  return mon.lineBase ? { ...mon, base: mon.lineBase } : mon
}

/** Soglie della Madurez: le linee che evolvono meno crescono ai livelli 24 e 44 (gioco). */
export const MATURITY_LEVELS = [24, 44] as const

/**
 * Crescita usata dal gioco per le statistiche: `evoStage + max(0, Madurez − evoStage)` = max(stadio, Madurez),
 * dove la Madurez conta le soglie 24 e 44 raggiunte e vale 0 mentre un'evoluzione è in attesa
 * (`pendingEvo`). Ogni punto dà +12% di danno e PS.
 */
export function growthStage(level: number, evoStage = 0, pendingEvo = false): number {
  const maturity = pendingEvo ? 0 : MATURITY_LEVELS.filter(l => level >= l).length
  return Math.max(Math.max(0, evoStage), maturity)
}

/**
 * Livello della build di fine partita per Speedrun e Sopravvivenza, e punto di partenza dei KO. Curva del gioco:
 * esperienza per livello = round(8 + 5,5 L + L^1,8), nessun tetto di livello nella partita classica (la modalità
 * senza fine moltiplica l'esperienza richiesta con la sua curva). Con l'esperienza dei nemici del gioco (Round 8,
 * vedi economy.ts) una build che sconfigge tutto e resta in ogni zona fino allo sciame finale arriva molto più in
 * alto (circa Nv. 38 già a fine zona 1 col Laboratorio al massimo, con la build che cresce: speedplan.ts, growthRun):
 * con levelFromRun il livello viene dalla partita stimata (punto fisso, vedi optimize), per i KO al basso
 * dell'intervallo (economy.ts, KO_LOW_SHARE) all'ingresso del santuario, per la Sopravvivenza alla morte nella
 * modalità senza fine. Lo Speedrun usa il livello del suo piano. Conta per la crescita (Madurez a 24 e 44) e per le
 * scelte di livello disponibili (una per livello).
 */
export const ENDGAME_LEVEL = 40

/**
 * Livello delle mosse di una build di fine partita: il massimo del gioco (8; 10 con l'Estuche MT, non
 * modellato). La Macchina di Bill fonde o unisce solo due mosse a questo livello.
 */
export const MOVE_LEVEL = 8

/** Livello di una fusione appena creata (il gioco la crea a livello 1, con i mod sommati delle due mosse). */
export const FUSION_LEVEL = 1

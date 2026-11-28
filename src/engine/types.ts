export type PkType = 'normal'|'fire'|'water'|'grass'|'electric'|'ice'|'fighting'|'poison'|'ground'|'flying'|'psychic'|'bug'|'rock'|'ghost'|'dragon'|'dark'|'steel'|'fairy';
export type StatKey = 'maxHp'|'regen'|'armor'|'evasion'|'shieldMax'|'moveSpeed'|'damage'|'physical'|'special'|'attackSpeed'|'projectiles'|'area'|'duration'|'projSpeed'|'critChance'|'critDamage'|'lifesteal'|'thorns'|'knockback'|'pickupRange'|'xpGain'|'gold'|'luck'|'difficulty'|'eliteDamage'|'extraJumps'|'jumpHeight'|'statusChance'|'statusDamage'|'healing'|'superEffective'|'flinch'|'bounces'|'enemyAmount'|'megaCrit'|'overheal'|'powerup'|'eliteSpawn'|'slam';
export interface Mod { stat: StatKey; add?: number; mul?: number }
export interface BaseStats { hp: number; atk: number; def: number; spa: number; spd: number; spe: number }
export interface Mon { key: string; name: string; types: [PkType] | [PkType, PkType]; base: BaseStats; passive?: string; learnable: string[]; /** Stadio evolutivo (0 base, 1, 2): dai dati di gioco. */ evoStage?: number
  /**
   * Statistiche di base della linea evolutiva come le usa il gioco: quelle della forma finale (media se
   * la linea si ramifica; le evoluzioni di Johto sono forme a parte e non contano). Assente = `base`.
   */
  lineBase?: BaseStats
}
export type MoveClass = 'physical'|'special';
export interface MoveDef { key: string; name: string; type: PkType; type2?: PkType; cls: MoveClass; arch: 'strike'|'lob'|'wave'|'fusion'|'weather'|'buff'|'barrage'|'meteor'|'vortex'|'boomerang'|'cone'|'dash'|'nova'|'spin'|'bolt'|'homing'|'aura'|'beam'|'smite'|'drain'|'orbit'|'chain'|'random'|'orb'|'trail'|'trap'; dmg: number; cd: number; count: number; area: number; speed: number; dur: number; pierce: number; status: string|null; statusChance: number; drain: number; critBonus: number; flinch: number; power: number
  /** Impulsi delle mosse nova/spin (es. Enfado 3): il gioco conta danno × 0,4 × impulsi. Assente = 1. */
  pulses?: number
}
export interface FusionDef { key: string; kind: 'signature'|'reaction'|'type'|'glitch'; moves?: [string, string]; pair?: [PkType[], PkType[]]; type: PkType; type2?: PkType; cls: MoveClass; cd: number; power: number; hits: number; member?: number; name: string; desc: string
  /** Il gioco lancia fino a 2 copie in più al 70% (una per proiettile in più), verso altri bersagli. */
  repeats?: boolean
}
export interface ItemDef { key: string; name: string; desc: string; rarity: 0|1|2|3|4; mods: Mod[]; max: number }
export interface RelicDef { key: string; name: string; rarity: number; mods: Mod[]; passiveName: string; passiveDesc: string; params: Record<string, number> }
export interface PassiveDef {
  key: string; name: string; desc: string; mods: Mod[]; hasTick: boolean
  /** Bonus ADDITIVI al moltiplicatore di danno di un tipo (es. Absorbe Fuego +0,2 Fuoco). */
  typeBoost?: Partial<Record<PkType, number>>
  /** Moltiplicatore del danno subito (es. 0,8 = −20%). */
  dmgTaken?: number
  /** La passiva ha anche effetti condizionali (funzioni o soglie del gioco) che il motore non valuta. */
  conditional?: boolean
}
/**
 * Vitamina del gioco. Ogni livello somma la rarità dell'offerta all'accumulo `acc` (comune 1): il mod è
 * `per × acc` (add) oppure `1 + per × acc` (mul); `extra` aggiunge `1 + mul × acc`. `dice`: statistica a caso.
 */
export interface VitaminDef { key: string; name: string; desc: string; stat: StatKey; per: number; kind: 'add' | 'mul'; extra?: { stat: StatKey; mul: number }[]; dice?: boolean }
/**
 * Mod in più del gruppo della passiva legati alla specie (forme di Johto, o una passiva su una specie
 * precisa). `passive` presente = valgono solo con quella passiva; `rain` = solo con la pioggia (non valutati).
 */
export interface SpeciesExtra { mon: string; passive?: string; mods: Mod[]; rain?: Mod[] }
/** Un Pokémon nemico di una mappa con il suo peso nella stima (abitanti 1, boss/guardiani/totem 0.5, speciali 0.25). */
export interface MapEnemy { mon: string; w: number }
export interface MapDef { key: string; name: string; desc: string; types: PkType[]; late: PkType[]; enemies: MapEnemy[]; bosses: string[]; legendaries: string[]; weather: string[] }
/** Potenziamento del Laboratorio: quelli con `stat` e `per` sommano per × livello alle statistiche di base. */
export interface LabUpgrade { key: string; name: string; desc: string; max: number; stat?: StatKey; per?: number }
/** Statistiche che un livello di mossa può migliorare (gioco: due a caso dalla lista dell'archetipo). */
export type UpgradeStat = 'dmg' | 'cd' | 'count' | 'area' | 'speed' | 'dur' | 'pierce' | 'crit' | 'status' | 'bounce'
/** Archetipo di mossa del gioco: le statistiche che i suoi livelli possono migliorare. */
export interface ArchetypeDef { stats: UpgradeStat[] }
export interface GameData { version: string; extractedAt: string; mons: Mon[]; moves: MoveDef[]; fusions: FusionDef[]; items: ItemDef[]; relics: RelicDef[]; passives: PassiveDef[]; typeChart: Record<PkType, Partial<Record<PkType, number>>>; dict?: Record<string, string>; maps?: MapDef[]; lab?: LabUpgrade[]; vitamins?: VitaminDef[]; speciesExtras?: SpeciesExtra[]; archetypes?: Partial<Record<MoveDef['arch'], ArchetypeDef>>; director?: DirectorDef; difficulties?: DifficultyDef[] }

/**
 * Direttore delle apparizioni della partita classica (gioco, letto dai bundle). Tempi in secondi, minuti dove detto.
 * τ = tempo della zona + timeOffset[zona] × min(1, tempo / timeOffsetRamp); m = τ / 60.
 */
/**
 * Livello di difficoltà della partita classica (Normale, Difficile, Incubo), dalla tabella per livello del gioco.
 * Moltiplicatori dei nemici: vita (anche dei boss), danno, velocità, quantità (rendita dei crediti), tetto dei
 * vivi; `elite` si somma alla probabilità di élite. Il danno di fine zona (late, lateEnd) è nel direttore,
 * indicizzato con `tier`. Eventi (`events` × quanti nemici, `eventsEarly` s prima), velocità dei nemici e
 * ricompense (esperienza, polvere di stelle) non sono valutati dal motore.
 */
export interface DifficultyDef {
  /** Indice del livello nel gioco (0 = Normale, quello predefinito). */
  tier: number
  /** Nome spagnolo del gioco (tradotto con il dizionario). */
  name: string
  enemyHp: number; enemyDmg: number; enemySpeed: number; enemyAmount: number; cap: number; elite: number
  events: number; eventsEarly: number; xpMult: number; stardust: number
}
export interface DirectorDef {
  /** Durata di una zona: oltre parte l'«enjambre final» (fuori tempo). */
  stageSeconds: number
  timeOffset: number[]
  timeOffsetRamp: number
  /** Vita: (1 + hpLin × m + hpQuad[z] × max(0, m − ritardo)²) × hpZone[z]; ritardo = hpDelay1 solo in zona 1. */
  hpZone: number[]
  hpQuad: number[]
  hpLin: number
  hpDelay1: number
  /** Vita in più a inizio zona: early + earlyExtra × max(0, 1 − τ / earlyUntil). */
  early: number
  earlyExtra: number
  earlyUntil: number
  /** Vita di un nemico: (enemyHpBase + BST × enemyHpPerBst) × moltiplicatori. */
  enemyHpBase: number
  enemyHpPerBst: number
  /** Danno da contatto di un nemico: (enemyDmgBase + Att / enemyDmgAtkDiv + At.Sp / enemyDmgSpaDiv) × moltiplicatori. */
  enemyDmgBase: number
  enemyDmgAtkDiv: number
  enemyDmgSpaDiv: number
  /** Danno: (1 + dmgLin × m) × dmgZone[z] × (zona 2: late[0], zona ≥ 3: lateEnd[0]). */
  dmgLin: number
  dmgZone: number[]
  late: number[]
  lateEnd: number[]
  /** Crediti al secondo: incomeBase + incomeLin × τ + incomePow × (τ/60)^incomeExp, × (1 + incomeStage × (zona − 1)). */
  incomeBase: number
  incomeLin: number
  incomePow: number
  incomeExp: number
  incomeStage: number
  /** Costo di un nemico in crediti: 1 + BST / costPerBst. */
  costPerBst: number
  /** Nemici vivi al massimo: round((capBase + capLin × τ + capQuad × (τ/60)²) × (1 + capStage × (zona − 1))), al più maxEnemies. */
  capBase: number
  capLin: number
  capQuad: number
  capStage: number
  maxEnemies: number
  /** Probabilità di élite: eliteBase + eliteMin × minuti di zona + eliteStage × (zona − 1); vita × eliteHp, danno × eliteDmg. */
  eliteBase: number
  eliteMin: number
  eliteStage: number
  eliteHp: number
  eliteDmg: number
  /** Fuori tempo (enjambre final): vita × swarmHp^min, danno × swarmDmg^min, crediti × swarmIncome. */
  swarmHp: number
  swarmDmg: number
  swarmIncome: number
  /** Contatto: un colpo toglie al più hitCap × PS massimi, poi invulnerabilità per hitIframes s (schivata: dodgeIframes s). */
  hitCap: number
  hitIframes: number
  dodgeIframes: number
}
export type StatBlock = Record<StatKey, number> & { typeBoost: Partial<Record<PkType, number>> };
export interface Build {
  monKey: string; level: number; moves: string[]; unions: [string, string][]; items: Record<string, number>; relics: string[]
  /** Vitamine: chiave (GameData.vitamins) → livelli presi (ogni livello a rarità comune). */
  vitamins: Record<string, number>
  /** Mappa della partida (chiave di GameData.maps): i nemici danno efficacia dei tipi e debolezze. Assente = nemico neutro. */
  map?: string
  /** Livello di difficoltà della partita (`tier` di GameData.difficulties). Assente = Normale (0). */
  difficulty?: number
  /** Laboratorio al massimo: i potenziamenti con statistica si sommano alla base. */
  labMax?: boolean
  /** Livello ★ delle fusioni (chiave dell'Unione "a+b" → 1–5; assente = ★1). Ogni ★ in più costa una scelta di livello. */
  fusionStars?: Record<string, number>
  /**
   * Livello di ogni mossa (chiave → 1–8; assente = livello massimo, 8). Una mossa al livello L costa L scelte di
   * livello (la carta "nuova mossa" più L − 1 miglioramenti; la mossa iniziale è gratis). Le mosse di un'Unione
   * devono essere al livello 8.
   */
  moveLevels?: Record<string, number>
}
export type Objective = 'survival'|'speed'|'damage';

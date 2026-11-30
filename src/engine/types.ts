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
  /** Pre-evoluzione nella linea della partita (chiave), se c'è. */
  evoFrom?: string
  /**
   * Kit del roster della linea, in ordine (gioco: la mossa alla posizione i si offre dal livello KIT_LEVELS[i], vedi
   * learn.ts). Assente nei dati vecchi: le mosse di `learnable` sono tutte disponibili.
   */
  kit?: string[]
  /** Livello d'apprendimento delle mosse del learnset (il più basso della linea); assente = disponibili da subito. */
  learnLevels?: Record<string, number>
  /**
   * Livelli a cui la linea evolve nella partita fino a questa forma (uno per evoluzione, dalla forma base): dal
   * roster del gioco se li fissa, altrimenti dalla formula del gioco sul livello di evoluzione della specie.
   */
  evoLevels?: number[]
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
export interface MapDef {
  key: string; name: string; desc: string; types: PkType[]; late: PkType[]; enemies: MapEnemy[]; bosses: string[]; legendaries: string[]; weather: string[]
  /** Guardiani possibili per zona (il gioco ne sceglie uno); assente = bosses[zona]. */
  guardians?: string[][]
  /** Santuario (4ª zona con il leggendario e la Prórroga); assente = la 3ª zona ha il leggendario. */
  sanctuary?: { legendaries: string[] }
  /** Lato del mapa in unità del gioco (assente = MAP_SIZE_DEFAULT): tragitto fino all'altare e numero di casse. */
  size?: number
}
/** Potenziamento del Laboratorio: quelli con `stat` e `per` sommano per × livello alle statistiche di base. */
export interface LabUpgrade { key: string; name: string; desc: string; max: number; stat?: StatKey; per?: number }
/** Statistiche che un livello di mossa può migliorare (gioco: due a caso dalla lista dell'archetipo). */
export type UpgradeStat = 'dmg' | 'cd' | 'count' | 'area' | 'speed' | 'dur' | 'pierce' | 'crit' | 'status' | 'bounce'
/** Archetipo di mossa del gioco: le statistiche che i suoi livelli possono migliorare. */
export interface ArchetypeDef { stats: UpgradeStat[] }
export interface GameData { version: string; extractedAt: string; mons: Mon[]; moves: MoveDef[]; fusions: FusionDef[]; items: ItemDef[]; relics: RelicDef[]; passives: PassiveDef[]; typeChart: Record<PkType, Partial<Record<PkType, number>>>; dict?: Record<string, string>; maps?: MapDef[]; lab?: LabUpgrade[]; vitamins?: VitaminDef[]; speciesExtras?: SpeciesExtra[]; archetypes?: Partial<Record<MoveDef['arch'], ArchetypeDef>>; director?: DirectorDef; difficulties?: DifficultyDef[]; bossFights?: BossFightDef; bossStrikes?: BossStrikeDef; endless?: EndlessDef; overtime?: OvertimeDef }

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
  /**
   * Élite e statistica `difficulty` del giocatore: + eliteDifficulty × (difficulty − 1) alla probabilità (prima di
   * × eliteSpawn); nella zona 1 nessuna élite prima di eliteSafeSecs s. Assenti nei dati vecchi: nessun effetto.
   */
  eliteDifficulty?: number
  eliteSafeSecs?: number
  /** Fuori tempo (enjambre final): vita × swarmHp^min, danno × swarmDmg^min, crediti × swarmIncome. */
  swarmHp: number
  swarmDmg: number
  swarmIncome: number
  /** Contatto: un colpo toglie al più hitCap × PS massimi, poi invulnerabilità per hitIframes s (schivata: dodgeIframes s). */
  hitCap: number
  hitIframes: number
  dodgeIframes: number
}
/**
 * Lotte con i boss della partita classica. Il guardiano di una zona si sveglia quando vuoi (altare); la vita del
 * boss alla comparsa è il tuo DPS recente (85° percentile del danno al secondo sul bersaglio più colpito) ×
 * secondi della lotta × (1 + tierK × livello di difficoltà) × statistica «difficulty», tra la vita base e
 * hpCap × la base; un guardiano non perde vita più in fretta di vita / capSecs.
 */
export interface BossFightDef {
  /** Secondi della lotta: guardiani per zona e leggendario. */
  guardianSecs: number[]
  legendarySecs: number
  /** Tempo minimo della lotta con un guardiano (vita / capSecs al secondo al più). */
  capSecs: number[]
  /** Riserva del tetto: il danno di capBank s può arrivare subito, quindi la lotta dura almeno capSecs − capBank s. */
  capBank: number
  tierK: number
  hpCap: number
  /** Vita base: (vita del nemico) × curva della zona a max(minMinutes, m) × zoneHp[zona] × bossHp. */
  zoneHp: number[]
  minMinutes: number
  bossHp: number
  /** Leggendario del santuario: curva della zona `sanctuaryStage` al minuto `sanctuaryMinutes` × zoneHp[3] × i fattori. */
  sanctuaryStage: number
  sanctuaryMinutes: number
  sanctuaryHp: number[]
  /** Stanchezza: oltre exhaustAfter × secondi della lotta il boss subisce danno × exhaustBase^(secondi in più / exhaustSecs). */
  exhaustAfter: number; exhaustBase: number; exhaustSecs: number
}
/**
 * Colpi dei boss (moveset comune dei guardiani e contatto). Danno di un colpo = danno del boss alla comparsa
 * (statistica del nemico × danno del direttore × bossDmg) × moltiplicatore × danno del livello; poi tipi,
 * armatura e modificatori; almeno minimo × PS massimi (minimo × strikeTier[livello] sotto bigFloor, ridotto di
 * floorMitigation × la parte assorbita); al più tetto × PS massimi.
 */
export interface BossStrikeDef {
  bossDmg: number
  /** Colpi: [moltiplicatore, minimo, tetto] (frazioni dei PS massimi); l'ultimo è il contatto. */
  hits: number[][]
  bigFloor: number
  strikeTier: number[]
  floorMitigation: number
  /** Schivate sui colpi: la probabilità di schivare conta × evade (assente: 1). */
  evade?: number
  /** Ferita dopo un colpo: per wound[livello] s le cure valgono × woundHeal (assenti: nessuna ferita). */
  wound?: number[]; woundHeal?: number
}
/**
 * Modalità senza fine (classifica «tiempo sobrevivido», sempre a difficoltà Normale). t = secondi di partita.
 * Orologio (min): t/60 fino a clockKnee, poi clockKnee + clockSlope × (t/60 − clockKnee). Tempo virtuale τ =
 * orologio in s, oltre vtKnee s: vtKnee + vtSlope × (τ − vtKnee).
 */
export interface EndlessDef {
  clockKnee: number; clockSlope: number; vtKnee: number; vtSlope: number
  /** Crediti: rendita classica a τ × (1 + min(incomeRamp, τ / incomeRampSecs)) × (cataclisma: incomeCata, apocalisse: incomeApoc). */
  incomeRamp: number; incomeRampSecs: number; incomeCata: number; incomeApoc: number
  /** Inizio di cataclisma e apocalisse (s di partita). */
  cataclysm: number; apocalypse: number
  /** Vita (e = orologio in min): (1 + hpLin e + hpQuad max(0, e − hpQuadDelay)² + hpCube e³) × hpGrow^max(0, e − growFrom) × hpNight^max(0, e − night/60). */
  hpLin: number; hpQuad: number; hpQuadDelay: number; hpCube: number; growFrom: number; hpGrow: number; night: number; hpNight: number
  /** Danno: (1 + dmgLin e)(1 + dmgLin2 e) × dmgGrow^max(0, e − growFrom) × dmgNight^max(0, e − night/60). */
  dmgLin: number; dmgLin2: number; dmgGrow: number; dmgNight: number
  /** Dopo cataclisma/apocalisse (minuti c, a): vita × hpKCata^c × hpKApoc^a × hpKApoc2^(a²); danno idem con dmgK*. */
  hpKCata: number; hpKApoc: number; hpKApoc2: number; dmgKCata: number; dmgKApoc: number; dmgKApoc2: number
  /** Cure × max(healMin, 1 − healRate × min dopo l'apocalisse) × (1 − (t − collapse) / (collapseEnd − collapse)), tra 0 e 1. */
  healMin: number; healRate: number; collapse: number; collapseEnd: number
  /** Tetto dei vivi: formula classica a τ × (1 + capMin × orologio in min). Élite: min(eliteMax, eliteBase + eliteMin × orologio). */
  capMin: number; eliteMax: number; eliteBase: number; eliteMin: number
  /** Cure anche × max(healDecayFloor, 1 − healDecayRate × max(0, orologio in min − healDecayFrom)); assenti: nessun calo. */
  healDecayFloor?: number; healDecayRate?: number; healDecayFrom?: number
}
/**
 * Prórroga del santuario (dopo la vittoria, mappe con santuario): round di roundSecs s fino a maxRounds; i KO del
 * round r valgono mult[r] (oltre la lista: +1 a round) nella classifica se esci vivo dal portale.
 */
export interface OvertimeDef {
  roundSecs: number; maxRounds: number; mult: number[]
  /** Nemici al secondo: min(rateMax, rate0 + rateGrow × s) × clamp(difficoltà × quantità, 1, amountMax), al più `bodies` vivi. */
  rate0: number; rateGrow: number; rateMax: number; amountMax: number; bodies: number
  /** Peso di un nemico (vita e KO): min(weightMax, 1 + s / weightSecs). */
  weightSecs: number; weightMax: number
  /** Vita × hpMul × hpPerMin^(s/60) × lateHp^(max(0, s − late)/60); danno × dmgPerMin^(s/60) × lateDmg^(...). */
  hpMul: number; hpPerMin: number; dmgPerMin: number; late: number; lateHp: number; lateDmg: number
  /** Ogni eliteEvery s: elites0 + eliteGrow × (round + 1) élite. */
  eliteEvery: number; elites0: number; eliteGrow: number
  /** Cure × max(healFloor, 1 − (s − drainFrom) / (healEnd − drainFrom)). */
  drainFrom: number; healEnd: number; healFloor: number
}
export type StatBlock = Record<StatKey, number> & { typeBoost: Partial<Record<PkType, number>> };
/** Elementi della mappa presi in un tratto (valori attesi; 0 o assente = non presi). */
export interface MapZonePick {
  /** Ditto: strumenti copiati, una copia per voce (solo strumenti già nella build e non al massimo). */
  ditto?: string[]
  /** Altari di Gengar presi (classica: 1 per zona). */
  gengar?: number
  /** Altari maledetti presi. */
  cursedAltar?: number
  /** Poké Ball maledette aperte. */
  cursedBalls?: number
  /** Fossile scelto alle Rovine. */
  fossil?: 'helix' | 'dome' | 'amber'
  /** Fossile Domo: benedizione ancestrale attesa (chiave → valore atteso, come BlessingZone.keys). */
  dome?: Record<string, number>
  /** Gabbie aperte (classica). */
  cages?: number
  /** Grida di Rhydon (classica, 0–3 prima del guardiano della zona). */
  rhydon?: number
  /** Altari della sfida vinti. */
  challenges?: number
  /** Cariche della Forma Massima usate (Altare del potere). */
  power?: number
  /**
   * Strumenti a caso presi nel tratto (altare maledetto, Poké Ball maledette, Helix, casse gratis): copie attese
   * (randomitems.ts), oltre agli strumenti della build.
   */
  gifts?: Record<string, number>
}
export interface Build {
  monKey: string; level: number; moves: string[]; unions: [string, string][]; items: Record<string, number>; relics: string[]
  /** Vitamine: chiave (GameData.vitamins) → livelli presi (ogni livello a rarità comune). */
  vitamins: Record<string, number>
  /** Mappa della partida (chiave di GameData.maps): i nemici danno efficacia dei tipi e debolezze. Assente = nemico neutro. */
  map?: string
  /** Livello di difficoltà della partita (`tier` di GameData.difficulties). Assente = Normale (0). */
  difficulty?: number
  /**
   * Zona (1–4, 4 = santuario) in cui si valuta la build: il moltiplicatore del danno della zona del gioco vale per la
   * Ultimate e i colpi periodici delle passive. Assente = fine partita (zona 3). Lo usa la corsa a tratti dello Speedrun.
   */
  zone?: number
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
  /**
   * Benedizioni e Porygon attesi (src/engine/blessings.ts), una voce per tratto della partita (zone 1, 2, 3; senza
   * fine: i tratti delle fasi). Valgono tutte insieme per la build; le fasi tengono solo i tratti fino al loro.
   */
  blessings?: BlessingZone[]
  /**
   * Elementi della mappa scelti (src/engine/mapchoices.ts), una voce per tratto come le benedizioni: copie di Ditto,
   * altari di Gengar e maledetti, Poké Ball maledette, fossile. Le fasi tengono solo i tratti fino al loro.
   */
  mapPicks?: MapZonePick[]
}
/**
 * Benedizioni di un tratto della partita (valori attesi, campo medio). `keys`: chiave della benedizione → somma dei
 * moltiplicatori di rarità presi (Proiettili: proiettili). `porygon`: peso atteso di ogni guadagno e perdita scelti.
 */
export interface BlessingZone { keys: Record<string, number>; porygon?: { gain: Record<string, number>; loss: Record<string, number> } }
export type Objective = 'survival'|'speed'|'damage';

export type PkType = 'normal'|'fire'|'water'|'grass'|'electric'|'ice'|'fighting'|'poison'|'ground'|'flying'|'psychic'|'bug'|'rock'|'ghost'|'dragon'|'dark'|'steel'|'fairy';
export type StatKey = 'maxHp'|'regen'|'armor'|'evasion'|'shieldMax'|'moveSpeed'|'damage'|'physical'|'special'|'attackSpeed'|'projectiles'|'area'|'duration'|'projSpeed'|'critChance'|'critDamage'|'lifesteal'|'thorns'|'knockback'|'pickupRange'|'xpGain'|'gold'|'luck'|'difficulty'|'eliteDamage'|'extraJumps'|'jumpHeight'|'statusChance'|'statusDamage'|'healing'|'superEffective'|'flinch'|'bounces'|'enemyAmount'|'megaCrit'|'overheal'|'powerup'|'eliteSpawn'|'slam';
export interface Mod { stat: StatKey; add?: number; mul?: number }
export interface BaseStats { hp: number; atk: number; def: number; spa: number; spd: number; spe: number }
export interface Mon { key: string; name: string; types: [PkType] | [PkType, PkType]; base: BaseStats; passive?: string; learnable: string[] }
export type MoveClass = 'physical'|'special';
export interface MoveDef { key: string; name: string; type: PkType; type2?: PkType; cls: MoveClass; arch: 'strike'|'lob'|'wave'|'fusion'|'weather'|'buff'|'barrage'|'meteor'|'vortex'|'boomerang'|'cone'|'dash'|'nova'|'spin'|'bolt'|'homing'|'aura'|'beam'|'smite'|'drain'|'orbit'|'chain'|'random'|'orb'|'trail'|'trap'; dmg: number; cd: number; count: number; area: number; speed: number; dur: number; pierce: number; status: string|null; statusChance: number; drain: number; critBonus: number; flinch: number; power: number }
export interface FusionDef { key: string; kind: 'signature'|'reaction'|'type'|'glitch'; moves?: [string, string]; pair?: [PkType[], PkType[]]; type: PkType; type2?: PkType; cls: MoveClass; cd: number; power: number; hits: number; member?: number; name: string; desc: string }
export interface ItemDef { key: string; name: string; desc: string; rarity: 0|1|2|3|4; mods: Mod[]; max: number }
export interface RelicDef { key: string; name: string; rarity: number; mods: Mod[]; passiveName: string; passiveDesc: string; params: Record<string, number> }
export interface PassiveDef { key: string; name: string; desc: string; mods: Mod[]; hasTick: boolean }
export interface GameData { version: string; extractedAt: string; mons: Mon[]; moves: MoveDef[]; fusions: FusionDef[]; items: ItemDef[]; relics: RelicDef[]; passives: PassiveDef[]; typeChart: Record<PkType, Partial<Record<PkType, number>>>; dict?: Record<string, string> }
export type StatBlock = Record<StatKey, number> & { typeBoost: Partial<Record<PkType, number>> };
export interface Build { monKey: string; level: number; moves: string[]; unions: [string, string][]; items: Record<string, number>; relics: string[]; vitamins: Partial<Record<StatKey, number>> }
export type Objective = 'survival'|'speed'|'damage';

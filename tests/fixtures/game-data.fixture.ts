/**
 * FIXTURE DI TEST — NON SONO DATI DEL GIOCO.
 *
 * Dataset piccolo scritto a mano per i test del motore. Le chiavi imitano quelle del gioco
 * perché i test dei task successivi le citano, ma tutti i numeri (statistiche, danni,
 * tempi di ricarica, rarità, moltiplicatori…) sono INVENTATI. I dati veri arrivano solo
 * da `npm run extract` in data/game-data.json.
 */
import type { GameData, MoveDef } from '../../src/engine/types'

const move = (m: Pick<MoveDef, 'key' | 'name' | 'type' | 'cls' | 'arch' | 'dmg' | 'cd'> & Partial<MoveDef>): MoveDef => ({
  count: 1, area: 1, speed: 8, dur: 0, pierce: 0, status: null, statusChance: 0, drain: 0, critBonus: 0, flinch: 0, power: 1,
  ...m,
})

const noTypes = {
  normal: {}, fire: {}, water: {}, grass: {}, electric: {}, ice: {}, fighting: {}, poison: {}, ground: {},
  flying: {}, psychic: {}, bug: {}, rock: {}, ghost: {}, dragon: {}, dark: {}, steel: {}, fairy: {},
}

export const fixtureData: GameData = {
  version: 'fixture',
  extractedAt: '2026-11-28T00:00:00.000Z',
  mons: [
    {
      key: 'bulbasaur', name: 'Bulbasaur', types: ['grass', 'poison'],
      base: { hp: 45, atk: 49, def: 49, spa: 65, spd: 65, spe: 45 }, // classBias: special
      // Statistiche della linea (forma finale) inventate: il motore le usa al posto di `base`.
      lineBase: { hp: 80, atk: 82, def: 83, spa: 100, spd: 100, spe: 80 }, evoStage: 0,
      passive: 'photosynthesis',
      learnable: ['razor-leaf', 'solar-beam', 'vine-whip', 'sludge-bomb', 'tackle', 'leech-seed', 'quick-attack'],
    },
    {
      key: 'squirtle', name: 'Squirtle', types: ['water'],
      base: { hp: 44, atk: 48, def: 65, spa: 50, spd: 64, spe: 43 },
      passive: 'torrent-shell',
      learnable: ['water-gun', 'bubble', 'tackle', 'bite'],
    },
    {
      key: 'eevee', name: 'Eevee', types: ['normal'],
      base: { hp: 55, atk: 55, def: 50, spa: 55, spd: 65, spe: 55 }, // atk = spa → classBias null
      learnable: ['tackle', 'quick-attack', 'bite', 'water-gun', 'ember'],
    },
    {
      key: 'machop', name: 'Machop', types: ['fighting'],
      base: { hp: 70, atk: 80, def: 50, spa: 35, spd: 35, spe: 35 }, // classBias: physical
      learnable: ['karate-chop', 'tackle', 'bite'],
    },
  ],
  moves: [
    move({ key: 'razor-leaf', name: 'Hoja Afilada', type: 'grass', cls: 'physical', arch: 'strike', dmg: 12, cd: 1.2, critBonus: 0.1 }),
    move({ key: 'solar-beam', name: 'Rayo Solar', type: 'grass', cls: 'special', arch: 'wave', dmg: 30, cd: 4, area: 2, pierce: 9, power: 1.2 }),
    move({ key: 'vine-whip', name: 'Látigo Cepa', type: 'grass', cls: 'physical', arch: 'strike', dmg: 9, cd: 0.9, count: 2 }),
    move({ key: 'sludge-bomb', name: 'Bomba Lodo', type: 'poison', cls: 'special', arch: 'lob', dmg: 18, cd: 2.2, area: 1.5, status: 'poison', statusChance: 0.3 }),
    move({ key: 'tackle', name: 'Placaje', type: 'normal', cls: 'physical', arch: 'strike', dmg: 8, cd: 0.8 }),
    move({ key: 'leech-seed', name: 'Drenadoras', type: 'grass', cls: 'special', arch: 'lob', dmg: 6, cd: 3, dur: 4, drain: 0.5 }),
    move({ key: 'quick-attack', name: 'Ataque Rápido', type: 'normal', cls: 'physical', arch: 'strike', dmg: 7, cd: 0.6, speed: 14 }),
    move({ key: 'water-gun', name: 'Pistola Agua', type: 'water', cls: 'special', arch: 'lob', dmg: 10, cd: 1 }),
    move({ key: 'bubble', name: 'Burbuja', type: 'water', cls: 'special', arch: 'wave', dmg: 7, cd: 1.4, count: 3, status: 'slow', statusChance: 0.2 }),
    move({ key: 'bite', name: 'Mordisco', type: 'dark', cls: 'physical', arch: 'strike', dmg: 11, cd: 1.1, flinch: 0.2 }),
    move({ key: 'ember', name: 'Ascuas', type: 'fire', cls: 'special', arch: 'lob', dmg: 10, cd: 1.1, status: 'burn', statusChance: 0.1 }),
    move({ key: 'karate-chop', name: 'Golpe Kárate', type: 'fighting', cls: 'physical', arch: 'strike', dmg: 13, cd: 1.3, critBonus: 0.2 }),
    move({ key: 'growth', name: 'Desarrollo', type: 'grass', cls: 'special', arch: 'buff', dmg: 0, cd: 8, dur: 5 }),
    move({ key: 'uproar', name: 'Alboroto', type: 'normal', cls: 'special', arch: 'nova', dmg: 9, cd: 2.4, area: 6, pierce: 99, pulses: 2 }),
    move({ key: 'rain-dance', name: 'Danza Lluvia', type: 'water', type2: 'electric', cls: 'special', arch: 'weather', dmg: 2, cd: 10, dur: 6, area: 4 }),
  ],
  fusions: [
    { key: 'fu-1', kind: 'signature', moves: ['razor-leaf', 'solar-beam'], type: 'grass', cls: 'special', cd: 3.4, power: 1, hits: 4.6, repeats: true, name: 'Rayo Floral', desc: 'Fusión de prueba.' },
    { key: 'fu-2', kind: 'signature', moves: ['water-gun', 'bite'], type: 'water', type2: 'dark', cls: 'physical', cd: 2.8, power: 1.1, hits: 3, name: 'Colmillo Marea', desc: 'Fusión de prueba.' },
    { key: 're-steam', kind: 'reaction', pair: [['water'], ['fire']], type: 'water', cls: 'special', cd: 3, power: 1.2, hits: 2, name: 'Vapor', desc: 'Reacción de prueba.' },
    { key: 'ty-grass', kind: 'type', type: 'grass', cls: 'special', cd: 2.5, power: 1.05, hits: 3, member: 2, name: 'Fusión Planta', desc: 'Fusión de tipo.' },
    { key: 'glitch', kind: 'glitch', type: 'normal', cls: 'physical', cd: 4, power: 0.7, hits: 1, name: 'Glitch', desc: 'Fusión fallida.' },
  ],
  items: [
    { key: 'oran-berry', name: 'Baya Aranja', desc: '+15 PS máximos.', rarity: 0, mods: [{ stat: 'maxHp', add: 15 }], max: 5 },
    { key: 'quick-powder', name: 'Polvo Veloz', desc: 'Más velocidad.', rarity: 1, mods: [{ stat: 'moveSpeed', mul: 1.07 }], max: 3 },
    { key: 'muscle-band', name: 'Cinta Fuerte', desc: 'Más daño físico.', rarity: 1, mods: [{ stat: 'physical', add: 0.1 }], max: 3 },
    { key: 'scope-lens', name: 'Lente Mirino', desc: 'Más crítico.', rarity: 2, mods: [{ stat: 'critChance', add: 0.05 }], max: 3 },
    { key: 'rage-candy-bar', name: 'Caramelo Furia', desc: 'Efecto condicional.', rarity: 2, mods: [], max: 1 },
    { key: 'thick-club', name: 'Hueso Grueso', desc: 'Efecto condicional.', rarity: 3, mods: [], max: 2 },
    { key: 'leftovers', name: 'Restos', desc: 'Regeneración.', rarity: 3, mods: [{ stat: 'regen', add: 0.5 }], max: 2 },
    { key: 'wide-lens', name: 'Lupa', desc: 'Più area.', rarity: 2, mods: [{ stat: 'area', mul: 1.25 }], max: 2 },
    { key: 'expert-belt', name: 'Cinta Experto', desc: 'Più danno a élite e capi.', rarity: 2, mods: [{ stat: 'eliteDamage', mul: 1.25 }], max: 2 },
    { key: 'choice-specs', name: 'Gafas Elegidas', desc: 'Mucho daño especial.', rarity: 4, mods: [{ stat: 'special', mul: 1.25 }, { stat: 'attackSpeed', mul: 0.9 }], max: 1 },
  ],
  relics: [
    { key: 'ancient-amber', name: 'Ámbar Antiguo', rarity: 2, mods: [{ stat: 'armor', add: 2 }], passiveName: 'Caparazón', passiveDesc: 'Bloquea un golpe cada {cd} s.', params: { cd: 10, chance: 0.1 } },
    { key: 'lucky-coin', name: 'Moneda Suerte', rarity: 1, mods: [{ stat: 'gold', mul: 1.1 }], passiveName: 'Suerte', passiveDesc: 'Más oro.', params: {} },
    { key: 'moon-shard', name: 'Fragmento Lunar', rarity: 3, mods: [{ stat: 'special', add: 0.05 }, { stat: 'luck', add: 1 }], passiveName: 'Luz Lunar', passiveDesc: 'De noche, más daño.', params: {} },
    { key: 'ember-core', name: 'Núcleo Ígneo', rarity: 4, mods: [], passiveName: 'Combustión', passiveDesc: 'Quema al golpear.', params: {} },
  ],
  passives: [
    { key: 'photosynthesis', name: 'Fotosintesi', desc: 'Rigenera PS col sole.', mods: [{ stat: 'regen', add: 0.3 }], hasTick: false },
    { key: 'torrent-shell', name: 'Guscio Torrente', desc: 'Impulso d\'acqua periodico.', mods: [], hasTick: true },
    // Nessun Pokémon della fixture la usa: i test la assegnano dove serve (passiva senza mods né tick).
    { key: 'night-veil', name: 'Velo Notturno', desc: 'Di notte, effetto condizionale.', mods: [], hasTick: false },
    // Nessun Pokémon la usa: bonus di tipo additivo e danno subito, come le passive estratte.
    { key: 'thick-hide', name: 'Pelle Spessa', desc: '−10% danno subito, +20% danno Fuoco.', mods: [], hasTick: false, typeBoost: { fire: 0.2 }, dmgTaken: 0.9 },
    // Come sopra, ma con effetti a runtime che il motore non valuta.
    { key: 'overgrow-x', name: 'Espesura', desc: 'Con PS bassi più danno. +10% danno Planta.', mods: [], hasTick: false, typeBoost: { grass: 0.1 }, conditional: true },
  ],
  typeChart: {
    ...noTypes,
    fire: { grass: 2, water: 0.5, fire: 0.5 },
    water: { fire: 2, grass: 0.5, water: 0.5 },
    grass: { water: 2, fire: 0.5, grass: 0.5, poison: 0.5 },
    poison: { grass: 2, poison: 0.5 },
    fighting: { normal: 2 },
  },
  dict: {
    'Normal': 'Normale', 'Difícil': 'Difficile', 'Pesadilla': 'Incubo',
    'Fotosíntesis': 'Fotosintesi',
    'Rayo Floral': 'Raggio Floreale',
    'Baya Aranja': 'Bacca Arancia',
    'Hoja Afilada': 'Foglielama',
    'Proteína': 'Proteina',
  },
  // SOLO TEST: mappe e Laboratorio inventati, con la forma dei dati estratti.
  maps: [
    {
      key: 'prato', name: 'Prado de Prueba', desc: 'Mappa di test.', types: ['grass'], late: ['water'],
      enemies: [{ mon: 'bulbasaur', w: 1 }, { mon: 'squirtle', w: 0.5 }, { mon: 'nessuno', w: 1 }],
      bosses: ['squirtle'], legendaries: [], weather: ['clear'],
      guardians: [['squirtle'], ['squirtle', 'eevee'], ['bulbasaur']], sanctuary: { legendaries: ['eevee'] },
    },
  ],
  lab: [
    { key: 'dmg', name: 'Entrenamiento', desc: '+4% daño por nivel.', max: 8, stat: 'damage', per: 0.04 },
    { key: 'hp', name: 'Resistencia', desc: '+8 PS máx. por nivel.', max: 8, stat: 'maxHp', per: 8 },
    { key: 'slot-move', name: '4.º movimiento', desc: 'Desbloquea el cuarto hueco de movimiento.', max: 1 },
    { key: 'slot-vit', name: 'Huecos de vitamina', desc: '+1 hueco de vitamina por nivel.', max: 2 },
  ],
  // SOLO TEST: vitamine inventate, con la forma della tabella estratta (per livello: add per × livelli, mul 1 + per × livelli).
  vitamins: [
    { key: 'protein', name: 'Proteína', desc: 'Daño físico', stat: 'physical', per: 0.1, kind: 'mul' },
    { key: 'calcium', name: 'Calcio', desc: 'Daño especial', stat: 'special', per: 0.1, kind: 'mul' },
    { key: 'iron', name: 'Hierro', desc: 'Armadura', stat: 'armor', per: 5, kind: 'add' },
    { key: 'hp-up', name: 'Más PS', desc: 'PS máx.', stat: 'maxHp', per: 18, kind: 'add' },
    { key: 'carbos', name: 'Carburante', desc: 'Velocidad', stat: 'moveSpeed', per: 0.07, kind: 'mul' },
    { key: 'super-lure', name: 'Supercebo', desc: 'Aparición de élites', stat: 'eliteSpawn', per: 0.18, kind: 'mul', extra: [{ stat: 'eliteDamage', mul: 0.05 }] },
    { key: 'loaded-dice', name: 'Dado Trucado', desc: 'Una estadística al azar', stat: 'luck', per: 0, kind: 'add', dice: true },
  ],
  // SOLO TEST: mod per specie inventati (Machop senza passiva).
  speciesExtras: [{ mon: 'machop', mods: [{ stat: 'physical', mul: 1.1 }] }],
  // SOLO TEST: direttore delle apparizioni inventato (stessa forma di quello estratto, numeri diversi).
  director: {
    stageSeconds: 300, timeOffset: [0, 60, 120], timeOffsetRamp: 20,
    hpZone: [1, 1.5, 2], hpQuad: [0.05, 0.04, 0.03], hpLin: 0.3, hpDelay1: 1,
    early: 1.3, earlyExtra: 1, earlyUntil: 240,
    enemyHpBase: 10, enemyHpPerBst: 0.05, enemyDmgBase: 4, enemyDmgAtkDiv: 15, enemyDmgSpaDiv: 25,
    dmgLin: 0.1, dmgZone: [1, 1.3, 1.6], late: [1.05, 1.2, 1.4], lateEnd: [1.1, 1.3, 1.5],
    incomeBase: 0.3, incomeLin: 0.004, incomePow: 0.2, incomeExp: 1.7, incomeStage: 0.3, costPerBst: 200,
    capBase: 10, capLin: 0.6, capQuad: 4, capStage: 0.5, maxEnemies: 1000,
    eliteBase: 0.01, eliteMin: 0.004, eliteStage: 0.03, eliteHp: 4, eliteDmg: 1.5,
    swarmHp: 5, swarmDmg: 2, swarmIncome: 5,
    hitCap: 0.4, hitIframes: 0.5, dodgeIframes: 0.25,
  },
  // SOLO TEST: livelli di difficoltà inventati (stessa forma di quelli estratti, numeri diversi).
  difficulties: [
    { tier: 0, name: 'Normal', enemyHp: 1, enemyDmg: 1, enemySpeed: 1, enemyAmount: 1, cap: 1, elite: 0, events: 1, eventsEarly: 0, xpMult: 1, stardust: 1 },
    { tier: 1, name: 'Difícil', enemyHp: 1.3, enemyDmg: 1.3, enemySpeed: 1.05, enemyAmount: 1.2, cap: 1.1, elite: 0.03, events: 1.1, eventsEarly: 10, xpMult: 1.1, stardust: 1.5 },
    { tier: 2, name: 'Pesadilla', enemyHp: 1.6, enemyDmg: 1.7, enemySpeed: 1.1, enemyAmount: 1.5, cap: 1.2, elite: 0.06, events: 1.3, eventsEarly: 20, xpMult: 1.2, stardust: 2 },
  ],
  // SOLO TEST: lotte con i boss, modalità senza fine e Prórroga inventate (stessa forma di quelle estratte, numeri diversi).
  bossFights: {
    guardianSecs: [30, 40, 50], legendarySecs: 50, capSecs: [20, 25, 30], capBank: 2, tierK: 0.2, hpCap: 3,
    zoneHp: [0.7, 0.6, 0.5, 0.5], minMinutes: 2, bossHp: 50, sanctuaryStage: 3, sanctuaryMinutes: 6, sanctuaryHp: [1.5, 2],
    exhaustAfter: 2, exhaustBase: 3, exhaustSecs: 15,
  },
  bossStrikes: {
    bossDmg: 2, hits: [[1.2, 0.02, 0.05], [1.6, 0.03, 0.05], [1, 0.01, 0.04]], bigFloor: 0.3, strikeTier: [1, 1.3, 1.5], floorMitigation: 0.4,
  },
  endless: {
    clockKnee: 10, clockSlope: 1.2, vtKnee: 500, vtSlope: 0.5, incomeRamp: 0.5, incomeRampSecs: 3000, incomeCata: 2, incomeApoc: 3,
    cataclysm: 1500, apocalypse: 2100, hpLin: 0.3, hpQuad: 0.1, hpQuadDelay: 1, hpCube: 0.002, growFrom: 15, hpGrow: 1.05,
    night: 2400, hpNight: 1.1, dmgLin: 0.1, dmgLin2: 0.02, dmgGrow: 1.02, dmgNight: 1.05,
    hpKCata: 1.05, hpKApoc: 1.1, hpKApoc2: 1.02, dmgKCata: 1.04, dmgKApoc: 1.08, dmgKApoc2: 1.02,
    healMin: 0.3, healRate: 0.05, collapse: 3000, collapseEnd: 4200, capMin: 0.01, eliteMax: 0.2, eliteBase: 0.01, eliteMin: 0.005,
  },
  overtime: {
    roundSecs: 30, maxRounds: 10, mult: [1.5, 2, 3], rate0: 20, rateGrow: 0.5, rateMax: 100, amountMax: 2, bodies: 200,
    weightSecs: 40, weightMax: 5, hpMul: 1.4, hpPerMin: 3, dmgPerMin: 1.8, late: 200, lateHp: 8, lateDmg: 3,
    eliteEvery: 20, elites0: 4, eliteGrow: 2, drainFrom: 60, healEnd: 240, healFloor: 0.4,
  },
  // SOLO TEST: liste dei miglioramenti per archetipo inventate (le subite di livello ne pescano 2 a caso).
  archetypes: {
    strike: { stats: ['dmg', 'cd', 'area', 'crit'] },
    wave: { stats: ['dmg', 'cd', 'area', 'count'] },
    lob: { stats: ['dmg', 'cd', 'count', 'area', 'status'] },
    nova: { stats: ['dmg', 'cd', 'area', 'status'] },
    buff: { stats: ['cd', 'dur'] },
    weather: { stats: ['cd', 'dur'] },
    fusion: { stats: ['dmg', 'cd', 'area', 'count', 'dur', 'crit'] },
  },
}

/**
 * Variante per lo Speedrun col farm (speedplan.ts): ondate quasi innocue, guardiani molto resistenti ed
 * esperienza abbondante. Con la fixture di base le ondate uccidono la build piccola dell'inizio prima del primo
 * guardiano, quindi nessuna corsa col farm arriva alla vittoria; qui conviene farmare un po' prima di svegliare il
 * guardiano, ma non troppo. Numeri inventati come il resto.
 */
export function farmFixture(base: GameData = fixtureData): GameData {
  const d = structuredClone(base)
  const dir = d.director!
  d.director = { ...dir, enemyDmgBase: dir.enemyDmgBase * 0.05, enemyDmgAtkDiv: dir.enemyDmgAtkDiv / 0.05, enemyDmgSpaDiv: dir.enemyDmgSpaDiv / 0.05 }
  d.bossFights = { ...d.bossFights!, bossHp: d.bossFights!.bossHp * 8 }
  d.difficulties = d.difficulties!.map(t => ({ ...t, xpMult: t.xpMult * 10 }))
  return d
}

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
    move({ key: 'rain-dance', name: 'Danza Lluvia', type: 'water', type2: 'electric', cls: 'special', arch: 'weather', dmg: 2, cd: 10, dur: 6, area: 4 }),
  ],
  fusions: [
    { key: 'fu-1', kind: 'signature', moves: ['razor-leaf', 'solar-beam'], type: 'grass', cls: 'special', cd: 3.4, power: 1, hits: 4.6, name: 'Rayo Floral', desc: 'Fusión de prueba.' },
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
    'Fotosíntesis': 'Fotosintesi',
    'Rayo Floral': 'Raggio Floreale',
    'Baya Aranja': 'Bacca Arancia',
    'Hoja Afilada': 'Foglielama',
  },
  // SOLO TEST: mappe e Laboratorio inventati, con la forma dei dati estratti.
  maps: [
    {
      key: 'prato', name: 'Prado de Prueba', desc: 'Mappa di test.', types: ['grass'], late: ['water'],
      enemies: [{ mon: 'bulbasaur', w: 1 }, { mon: 'squirtle', w: 0.5 }, { mon: 'nessuno', w: 1 }],
      bosses: ['squirtle'], legendaries: [], weather: ['clear'],
    },
  ],
  lab: [
    { key: 'dmg', name: 'Entrenamiento', desc: '+4% daño por nivel.', max: 8, stat: 'damage', per: 0.04 },
    { key: 'hp', name: 'Resistencia', desc: '+8 PS máx. por nivel.', max: 8, stat: 'maxHp', per: 8 },
    { key: 'slot-move', name: '4.º movimiento', desc: 'Desbloquea el cuarto hueco de movimiento.', max: 1 },
  ],
}

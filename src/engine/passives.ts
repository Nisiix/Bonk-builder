/**
 * Effetti a runtime delle passive (colpi periodici, moltiplicatori condizionali, cure, stati): valori ATTESI in
 * regime stazionario, con i numeri letti dai bundle del gioco v0.10.42 (parafrasati in ogni commento). La tabella
 * data/passive-runtime.ts dice quali sono stimati, neutri o non valutati e cosa resta fuori.
 *
 * Colpi periodici delle passive (gioco): danno (a + b × livello) × moltiplicatore della zona (ZONE_DMG_MUL), ogni
 * `every` s; colpiscono gli `n` nemici più vicini o, senza `n`, quelli nella loro area (ipotesi del motore: `area`
 * bersagli, come gli altri effetti ad area di runtime.ts). Gli stati dei colpi hanno la loro probabilità ×
 * probabilità di stati.
 * Ipotesi comuni del motore (stime):
 * - «chi ti tocca»: i contatti arrivano al ritmo dei colpi ricevuti (1 / invulnerabilità dopo un colpo), divisi
 *   tra i nemici intorno;
 * - un moltiplicatore che vale per una parte del tempo conta con quella parte (es. 4 s ogni 8 s → metà);
 * - i bonus col meteo contano con la quota di tempo di quel meteo sulla mappa (weather.ts);
 * - in movimento per una quota MOVING_SHARE del tempo (si schiva l'orda quasi sempre), fermi per il resto; gli
 *   effetti «correndo» contano con quella quota, quelli «da fermo» col resto;
 * - le zone a terra (scie, piume) colpiscono ogni ZONE_TICK s chi c'è dentro (gioco): ipotesi, un nemico ci passa 1 s;
 * - travolgere chi hai davanti correndo: al ritmo dei contatti (i nemici che ti toccherebbero);
 * - distanza dei nemici: orda uniforme intorno a te nella portata di ogni mossa (runtime.ts shareWithin);
 * - salti e scivolate restano fuori (data/passive-runtime.ts, `rest`).
 */
import { expectedMul, shareOf, type WeatherShares } from './weather'
import type { MoveClass, Mon, PkType, StatBlock } from './types'
import { shareBeyond, type MovePart, type Rescue } from './runtime'
import { PLAYER_SPEED } from './economy'

/** Quota del tempo di partita in movimento (stima del motore: si schiva l'orda quasi sempre). */
export const MOVING_SHARE = 0.9
/** Le zone a terra colpiscono chi c'è dentro ogni 0,45 s (gioco). */
export const ZONE_TICK = 0.45
/** Colpi di una zona a terra per nemico: ipotesi, un nemico ci passa sopra 1 s. */
const PATCH_HITS = 1 / ZONE_TICK

export interface PassiveEnv {
  mon: Mon
  /** Livello della build. */
  L: number
  /** Moltiplicatore del danno della zona (ZONE_DMG_MUL). */
  zoneMul: number
  s: StatBlock
  /** Bersagli di un effetto ad area (statistica area). */
  area: number
  /** Nemici colpiti in media dalle mosse (clear / mob). */
  targets: number
  /** Colpi al secondo per bersaglio, somma delle mosse. */
  hits: number
  parts: MovePart[]
  /** Colpi ricevuti al secondo quando si è circondati (1 / invulnerabilità dopo un colpo). */
  contactRate: number
  /** Velocità di movimento senza strumenti (per i bonus «per velocità in più»). */
  baseMoveSpeed: number
  /** Quote di meteo della partita (weather.ts) e mappa: per i bonus col meteo, come valore atteso. */
  weather?: WeatherShares
  map?: string
}

/** Colpo periodico: danno per colpo, colpi al secondo, bersagli (`n` più vicini, null = area), colpisce il jefe. */
export interface PassiveTick {
  v: number; rate: number; type: PkType; cls: MoveClass; n: number | null; boss: boolean
  status?: string; chance?: number
}
/** Stato applicato dalla passiva: frequenza per bersaglio. */
export interface PassiveProc { st: string; rate: number; mob: boolean; boss: boolean }

export interface PassiveFx {
  ticks: PassiveTick[]
  procs: PassiveProc[]
  /** Moltiplicatore dei colpi di una mossa (es. Golpes ×1,2). */
  partMul: ((p: MovePart) => number) | null
  /** Moltiplicatori di tutti i colpi sulle ondate e sul jefe. */
  mobMul: number; bossMul: number
  /** Moltiplicatore che dipende dalle coperture degli stati (es. paralizzati ×1,25). */
  byStatus: ((u: Readonly<Record<string, number>>, side: 'mob' | 'boss') => number) | null
  /** Frazione del tempo con critico sicuro. */
  critTime: number
  /** PS al secondo (prima delle cure) e scudo al secondo. */
  heal: number; shieldHps: number
  /** Cura al secondo che dipende dagli stati delle ondate. */
  healByStatus: ((u: Readonly<Record<string, number>>) => number) | null
  /** Danno da contatto delle ondate × questo. */
  takenMul: number
  /** I colpi della build non causano stati (salvo Mojado). */
  noStatus: boolean
  /** Sotto `below` dei PS, danno × mul. */
  pinch: { below: number; mul: number } | null
  /** Danno ad area per baja: probabilità × colpo (somma sui bersagli). Con `burned`, solo i bruciati. */
  perKill: { chance: number; v: number; type: PkType; cls: MoveClass; burned?: boolean } | null
  rescue: Rescue | null
  /** Riduzione fissa di ogni colpo ricevuto (PS), al più fino al 25% del colpo. */
  hitCut: number
  /** Il primo colpo ogni `every` s ridotto di `frac`. */
  cuts: { every: number; frac: number }[]
  /** Scudo per schivata (frazione dei PS massimi). */
  dodgeShield: number
  /** Danno contro le élite × questo. */
  eliteMul: number
  /** Parametri dinamici in più (vedi runtime.ts Dyn). */
  speedBoost: boolean; rivalry: boolean; apprentice: boolean
  /** Motor Drive: cariche dalle paralisi date (runtime.ts). */
  motor: boolean
  /** A PS pieni il danno ricevuto è dimezzato (simulazione delle ondate, pressure.ts). */
  fullHalf: boolean
  /** Ogni `every` s torni ai PS di `back` s prima, se erano almeno `min` (frazione dei PS massimi) in più. */
  rewind: { every: number; back: number; min: number } | null
}

export const emptyPassiveFx = (): PassiveFx => ({
  ticks: [], procs: [], partMul: null, mobMul: 1, bossMul: 1, byStatus: null, critTime: 0, heal: 0, shieldHps: 0,
  healByStatus: null, takenMul: 1, noStatus: false, pinch: null, perKill: null, rescue: null, hitCut: 0, cuts: [],
  dodgeShield: 0, eliteMul: 1, speedBoost: false, rivalry: false, apprentice: false, motor: false, fullHalf: false, rewind: null,
})

/** Passive con un effetto in questo file (le altre: data/passive-runtime.ts). */
export const PASSIVE_KEYS: ReadonlySet<string> = new Set([
  'calming-aroma', 'heat-haze', 'brute-jaws', 'rock-head', 'steel-plumage', 'chlorophyll', 'regenerator', 'second-head',
  'flame-pressure', 'sand-jet', 'download', 'loyal-guard', 'pickpocket', 'hyper-cutter', 'limber-kicks', 'time-eye',
  'tailwind', 'frost-kiss', 'natural-cure', 'shell-bomb', 'hell-howl', 'volcano-beast', 'honey-paws', 'blaze', 'overgrow',
  'torrent', 'swarm', 'volt-pressure', 'speed-boost', 'beacon', 'battle-armor', 'north-wind', 'skill-link', 'bone-keeper',
  'sea-guardian', 'alphabet', 'pendulum', 'aftermath', 'water-veil', 'ice-pressure', 'ice-body', 'tail-hand',
  'long-tongue', 'slimy-skin', 'ill-omen', 'twin-heads', 'magnet-pull', 'serpent-glare', 'arena-trap', 'anger-point',
  'tentacles', 'poison-point', 'static', 'cute-charm', 'rivalry', 'flame-body', 'mold-breaker', 'iron-fist',
  'strong-jaw', 'leek-master', 'sludge-body', 'toxic-cloud', 'parental-bond', 'star-core', 'barrier-wall',
  'motor-drive', 'spiral-shell', 'genome', 'lookout', 'star-swarm', 'spider-silk', 'abyssal-lure', 'bubble-guard',
  'wail', 'puff-spikes', 'horn-toss', 'reef', 'suction-aim', 'delivery', 'wave-rider', 'illusion-antlers', 'spin-top',
  'moomoo-milk', 'rainbow-phoenix', 'pichu-surge', 'star-dust', 'balloon-bounce', 'apprentice', 'sweet-smooch',
  'tantrum', 'tinted-lens', 'swift-swim', 'solar-power', 'cotton-drift', 'truffle-snout', 'blazing-hooves', 'magma-armor',
  'mud-trail', 'thunder-beast', 'rhino-charge', 'stampede', 'dynamo', 'mimic-tree', 'multiscale',
  'time-travel',
])

/** Mosse «patada», «puño» e «hueso» (gioco: per nome della mossa). */
const isKick = (k: string) => k.includes('kick')
const isPunch = (k: string) => k.includes('punch')
const isBone = (k: string) => k.includes('bone')

/** Effetti a runtime della passiva `key` (vuoti se la passiva non ne ha qui). */
export function passiveFx(key: string, e: PassiveEnv): PassiveFx {
  const fx = emptyPassiveFx()
  if (!PASSIVE_KEYS.has(key)) return fx
  const sc = Math.max(0, e.s.statusChance)
  /** Colpo periodico del gioco: (a + b × livello) × zona, ogni `every` s. */
  const tick = (a: number, b: number, every: number, type: PkType, cls: MoveClass, o: { n?: number; status?: string; chance?: number; boss?: boolean; times?: number } = {}) => {
    const t: PassiveTick = { v: (a + b * e.L) * e.zoneMul, rate: (o.times ?? 1) / every, type, cls, n: o.n ?? null, boss: o.boss ?? true }
    if (o.status) { t.status = o.status; t.chance = o.chance ?? 1 }
    fx.ticks.push(t)
  }
  /** Stato senza danno ogni `every` s sui bersagli (n più vicini o area). */
  const proc = (st: string, chance: number, every: number, o: { n?: number; boss?: boolean } = {}) => {
    const cover = o.n ? Math.min(1, o.n / Math.max(1, e.targets)) : 1
    fx.procs.push({ st, rate: Math.min(1, chance * sc) * cover / every, mob: true, boss: o.boss ?? true })
  }
  /** Stato a chi ti tocca: i contatti divisi tra i nemici intorno. */
  const contact = (st: string, chance = 1) => fx.procs.push({ st, rate: Math.min(1, chance * sc) * e.contactRate / Math.max(1, e.targets), mob: true, boss: false })
  const mul = (k: number) => { fx.mobMul *= k; fx.bossMul *= k }
  const parts = (f: (p: MovePart) => boolean, k: number) => { const prev = fx.partMul; fx.partMul = p => (prev ? prev(p) : 1) * (f(p) ? k : 1) }
  const maxHp = Math.max(0, e.s.maxHp)
  const species = e.mon.key
  /** Quota di tempo col meteo (senza dati: sereno). */
  const sky = (...w: Parameters<typeof shareOf>[1][]) => (e.weather ? shareOf(e.weather, ...w) : 0)

  switch (key) {
    case 'calming-aroma':
      // ogni 4 s un anello di 5 m incanta 3 s (−40% danno) e cura 1% dei PS per nemico, al più 6% (ipotesi: almeno 6 nemici)
      proc('charm', 1, 4, { boss: false })
      fx.heal += 0.06 * maxHp / 4
      fx.takenMul *= 1 - 0.4 * (3 / 4)
      break
    case 'heat-haze':
      // ogni 6 s onda di calore di 4 m che brucia; danno di Fuego ×1,04 per bruciato vicino (al più 6)
      tick(5, 1.2, 6, 'fire', 'special', { status: 'burn', chance: 1 })
      fx.byStatus = (u, side) => {
        const near = side === 'boss' ? Math.min(6, u.burn! * Math.max(0, e.targets - 1)) : Math.min(6, u.burn! * e.targets)
        const fire = firePart(e.parts)
        return 1 + fire * 0.04 * near
      }
      break
    case 'brute-jaws':
      // nessuno stato dai colpi, salvo Mojado (il +20% è nei mods)
      fx.noStatus = true
      break
    case 'rock-head':
      // Embestidas ×1,3; ogni 6 s rocce sui 3 nemici più vicini (aturdono 50%)
      parts(p => p.arch === 'dash', 1.3)
      tick(8, 2, 6, 'rock', 'physical', { n: 3, status: 'stun', chance: 0.5 })
      break
    case 'steel-plumage':
      // ogni 4 s una piuma resta 10 s e taglia chi la calpesta (zona: colpo ogni 0,45 s): ipotesi, un nemico ci passa 1 s
      tick(4, 1, 4, 'steel', 'physical', { n: 1, times: PATCH_HITS, boss: false })
      break
    case 'chlorophyll':
      // ogni 6 s nube di polline di 4,5 m che avvelena (danno del colpo periodico, tipo Planta); col sole ×1,2 danno
      tick(3, 0.6, 6, 'grass', 'special', { status: 'poison', chance: 1 })
      mul(expectedMul(sky('sun'), 1.2))
      break
    case 'regenerator':
      // ogni 5 s le liane enraizzano e colpiscono i 4 più vicini; gli enraizzati ricevono ×1,12
      tick(5, 1.2, 5, 'grass', 'physical', { n: 4, status: 'root', chance: 1 })
      fx.byStatus = u => 1 + 0.12 * u.root!
      break
    case 'second-head':
      // ogni 2 s morso sul nemico più vicino alle spalle
      tick(6, 1.5, 2, 'normal', 'physical', { n: 1, boss: false })
      break
    case 'flame-pressure':
      // ogni 6 s anello di fiamme di 6 m che brucia (90%)
      tick(6, 1.5, 6, 'fire', 'special', { status: 'burn', chance: 0.9 })
      break
    case 'sand-jet': {
      // aura di sabbia (6 m) che colpisce ogni 0,6 s; attacchi di Roca ×1,15. Con la tempesta di sabbia l'aura è
      // ×1,3 più larga (bersagli ×1,3, ipotesi come l'area) e fa ×2 danno: valore atteso sulla quota di sabbia.
      tick(1.5, 0.35, 0.6, 'rock', 'special')
      const t = fx.ticks[fx.ticks.length - 1]!
      t.v *= expectedMul(sky('sand'), 2 * 1.3)
      parts(p => p.type === 'rock', 1.15)
      break
    }
    case 'download':
      // ogni 8 s, 2,5 s di critici sicuri
      fx.critTime = 2.5 / 8
      break
    case 'loyal-guard':
      // ogni 3 s i vicini intimiditi: −40% danno e ×1,15 danno ricevuto (ipotesi: fino all'impulso dopo)
      fx.takenMul *= 0.6
      mul(1.15)
      break
    case 'pickpocket':
      // i critici congelano (20%)
      fx.procs.push({ st: 'freeze', rate: e.hits * Math.min(1, Math.max(0, e.s.critChance)) * Math.min(1, 0.2 * sc), mob: true, boss: true })
      break
    case 'hyper-cutter': {
      // Golpes ×1,2; ogni 5.º colpo di un Golpe (Kingler 4.º) una pinza ×2,4 che stordisce
      const every = species === 'kingler' ? 4 : 5
      parts(p => p.arch === 'strike', 1.2 * (1 + 1.4 / every))
      const strikeHits = e.parts.filter(p => p.arch === 'strike').reduce((a, p) => a + p.hits, 0)
      if (strikeHits > 0) fx.procs.push({ st: 'stun', rate: strikeHits / every, mob: true, boss: true })
      break
    }
    case 'limber-kicks':
      // patadas ×1,2; ogni 3 s patada giratoria a 3,5 m
      parts(p => isKick(p.key), 1.2)
      tick(6, 1.5, 3, 'fighting', 'physical')
      break
    case 'time-eye':
      // ogni 4 s un raggio psichico dove si ammassa l'orda (confonde 25%); dopo 1 s fermo ×1,2 danno (quota da fermo)
      tick(12, 2, 4, 'psychic', 'special', { status: 'confusion', chance: 0.25, boss: false })
      mul(expectedMul(1 - MOVING_SHARE, 1.2))
      break
    case 'tailwind':
      // ×1,01 per ogni 2% di velocità in più, fino a ×1,25
      mul(1 + Math.min(0.25, 0.5 * Math.max(0, e.s.moveSpeed / Math.max(1e-9, e.baseMoveSpeed) - 1)))
      break
    case 'frost-kiss': {
      // chi ti tocca resta incantato; colpire un incantato lo raffredda (50% a colpo)
      contact('charm')
      const charmRate = Math.min(1, sc) * e.contactRate / Math.max(1, e.targets)
      const charmed = 1 - Math.exp(-charmRate * 3)
      fx.procs.push({ st: 'freeze', rate: e.hits * 0.5 * charmed, mob: true, boss: false })
      break
    }
    case 'natural-cure':
      // ogni 10 s un uovo che cura il 10% (ipotesi: lo raccogli)
      fx.heal += 0.1 * maxHp / 10
      break
    case 'shell-bomb':
      // ogni 8 s Púas sotto di te: pungono e frenano (enraizar 40%)
      tick(3, 0.7, 8, 'steel', 'physical', { status: 'root', chance: 0.4, boss: false })
      break
    case 'hell-howl':
      // ogni 8 s ululato: 4 s di ×1,15 danno e ×0,8 danno ricevuto
      mul(1 + 0.15 * 0.5)
      fx.takenMul *= 1 - 0.2 * 0.5
      break
    case 'volcano-beast':
      // ogni 6 s un vulcano sotto il nemico più forte (brucia)
      tick(14, 3, 6, 'fire', 'special', { n: 1, status: 'burn', chance: 1 })
      break
    case 'honey-paws': {
      // ogni 10 s cura il 5% e i 3 Golpes dopo fanno ×1,4
      fx.heal += 0.05 * maxHp / 10
      const prev = fx.partMul
      fx.partMul = p => (prev ? prev(p) : 1) * (p.arch === 'strike' && p.hits > 0 ? 1 + 0.4 * Math.min(1, 0.3 / p.hits) : 1)
      break
    }
    case 'blaze': case 'overgrow': case 'torrent': case 'swarm':
      // sotto il 40% dei PS, ×1,4 danno
      fx.pinch = { below: 0.4, mul: 1.4 }
      break
    case 'volt-pressure':
      // ogni 5 s tre fulmini su nemici vicini (paralizzano 80%)
      tick(8, 2, 5, 'electric', 'special', { n: 3, status: 'paralysis', chance: 0.8 })
      break
    case 'speed-boost':
      // una carica ogni 20 s senza danni (+5% velocità d'attacco, al più 5); un colpo ne toglie una
      fx.speedBoost = true
      break
    case 'beacon':
      // ogni 5 s scintille a 5 m che paralizzano (70%); i paralizzati ricevono ×1,25
      tick(4, 1, 5, 'electric', 'special', { status: 'paralysis', chance: 0.7 })
      fx.byStatus = u => 1 + 0.25 * u.paralysis!
      break
    case 'battle-armor':
      // ogni colpo ricevuto −(3 + 0,3 × livello); Kabutops: Golpes e Bumeranes ×1,2
      fx.hitCut = 3 + 0.3 * e.L
      if (species === 'kabutops') parts(p => p.arch === 'strike' || p.arch === 'boomerang', 1.2)
      break
    case 'north-wind':
      // ogni 5 s cura il 2% e bagna e frena i nemici a 7 m
      fx.heal += 0.02 * maxHp / 5
      proc('wet', 1, 5)
      break
    case 'skill-link':
      // ×1,05 per proiettile, fino a ×1,3
      mul(1 + Math.min(0.3, 0.05 * Math.max(0, e.s.projectiles)))
      break
    case 'bone-keeper':
      // attacchi d'osso ×1,2; sotto il 40% dei PS ×1,35
      parts(p => isBone(p.key), 1.2)
      fx.pinch = { below: 0.4, mul: 1.35 }
      break
    case 'sea-guardian':
      // ogni 7 s un vortice di 5 m sul gruppo più denso: bagna e colpisce; con un meteo (non sereno) Meteorobola ×1,4
      tick(5, 1.3, 7, 'water', 'special', { status: 'wet', chance: 1 })
      parts(p => p.key === 'weather-ball', expectedMul(1 - sky('clear'), 1.4))
      break
    case 'alphabet': {
      // una lettera ogni 5 livelli (al più 28): ×(1 + 0,015 per lettera); le lettere colpiscono girando (ogni 0,5 s)
      const letters = Math.min(28, Math.floor(e.L / 5))
      mul(1 + 0.015 * letters)
      if (letters > 0) tick(1.5, 0.3, 0.5, 'psychic', 'special', { n: Math.min(letters, Math.max(1, e.area)) })
      break
    }
    case 'pendulum': {
      // ogni 5 s addormenta i 4 più vicini (Hypno 6); ogni addormentato entro 6 m cura 0,5% al secondo (al più 5)
      const n = species === 'hypno' ? 6 : 4
      proc('sleep', 1, 5, { n })
      fx.healByStatus = u => 0.005 * maxHp * Math.min(5, u.sleep! * e.targets)
      break
    }
    case 'aftermath':
      // ogni baja: 12% (Electrode 20%) di esplosione di 3 m che paralizza (60%)
      fx.perKill = { chance: species === 'electrode' ? 0.2 : 0.12, v: (6 + 2 * e.L) * e.zoneMul, type: 'electric', cls: 'special' }
      break
    case 'water-veil':
      // ogni schivata: scudo del 6% dei PS
      fx.dodgeShield = 0.06
      break
    case 'ice-pressure':
      // ogni secondo i nemici a 6 m si raffreddano
      proc('freeze', 1, 1)
      break
    case 'ice-body':
      // ogni 4 s schegge a 5 m che raffreddano
      tick(3, 0.8, 4, 'ice', 'special', { status: 'freeze', chance: 1 })
      break
    case 'tail-hand':
      // +20% velocità d'attacco su Golpes e Ráfagas
      parts(p => p.arch === 'strike' || p.arch === 'barrage', 1.2)
      break
    case 'long-tongue':
      // ogni 3 s la lingua prende i 3 più vicini a 8 m: paralizza e maledice
      tick(5, 1.2, 3, 'normal', 'physical', { n: 3, status: 'paralysis', chance: 1 })
      proc('curse', 1, 3, { n: 3 })
      break
    case 'slimy-skin':
      // il primo colpo ogni 6 s ridotto del 60%; con la pioggia ×1,2 danno
      fx.cuts.push({ every: 6, frac: 0.6 })
      mul(expectedMul(sky('rain'), 1.2))
      break
    case 'ill-omen':
      // ogni 6 s il nemico più forte maledetto 5 s: ×1,3 (il jefe)
      fx.bossMul *= 1 + 0.3 * (5 / 6)
      break
    case 'twin-heads':
      // ogni attacco 25% (Dodrio 35%) di ripetersi subito
      mul(species === 'dodrio' ? 1.35 : 1.25)
      break
    case 'magnet-pull':
      // ogni 4 s impulso a 9 m che paralizza (40%); Magneton e Magnezone lo fanno anche danneggiare
      if (species === 'magneton' || species === 'magnezone') tick(4, 1, 4, 'electric', 'special', { status: 'paralysis', chance: 0.4 })
      else proc('paralysis', 0.4, 4)
      break
    case 'serpent-glare':
      // ogni 4 s paralizza i nemici davanti (7 m): ipotesi, metà di quelli intorno
      fx.procs.push({ st: 'paralysis', rate: Math.min(1, sc) * 0.5 / 4, mob: true, boss: true })
      break
    case 'arena-trap':
      // ogni 2 s il suolo trema a 4,5 m: danno e enraizar (80%)
      tick(4, 1.2, 2, 'ground', 'physical', { status: 'root', chance: 0.8 })
      break
    case 'anger-point':
      // combattendo la furia sale al massimo: ×1,04 per carica, 6 (Primeape 8); al massimo ×1,1 danno ricevuto
      mul(1 + 0.04 * (species === 'primeape' ? 8 : 6))
      fx.takenMul *= 1.1
      break
    case 'tentacles': {
      // ogni 2 s colpi sui 2 più vicini (Tentacruel 4), +1 ogni 4 proiettili (al più +4); avvelenano 80%
      const n = (species === 'tentacruel' ? 4 : 2) + Math.min(4, Math.floor(Math.max(0, e.s.projectiles) / 4))
      tick(6, 1.5, 2, 'poison', 'physical', { n, status: 'poison', chance: 0.8 })
      break
    }
    case 'poison-point':
      // chi ti tocca si avvelena; gli avvelenati ricevono ×1,1
      contact('poison')
      fx.byStatus = u => 1 + 0.1 * u.poison!
      break
    case 'static':
      // chi ti tocca resta paralizzato
      contact('paralysis')
      break
    case 'cute-charm':
      contact('charm')
      break
    case 'rivalry':
      // ×1,25 contro élite, Alfa e jefes; ×1,01 per ognuno sconfitto (fino a ×1,25)
      fx.bossMul *= 1.25
      fx.eliteMul *= 1.25
      fx.rivalry = true
      break
    case 'flame-body':
      // chi ti tocca si brucia; un bruciato che muore esplode a 3 m
      contact('burn')
      fx.perKill = { chance: 1, v: (6 + 1.6 * e.L) * e.zoneMul, type: 'fire', cls: 'special', burned: true }
      break
    case 'mold-breaker':
      fx.bossMul *= 1.2
      break
    case 'iron-fist':
      // puñetazos ×1,2; ogni 3 s un pugno al più vicino a 4 m
      parts(p => isPunch(p.key), 1.2)
      tick(8, 2, 3, 'fighting', 'physical', { n: 1 })
      break
    case 'strong-jaw':
      parts(p => p.arch === 'strike', 1.2)
      break
    case 'leek-master':
      // 4% dei colpi ×8
      mul(1 + 7 * 0.04)
      break
    case 'sludge-body':
      // colpo ricevuto: pozza 4 s che avvelena (60%) chi la calpesta
      contact('poison', 0.6)
      break
    case 'toxic-cloud':
      // nube di 4 m (Weezing 5,5) che avvelena ogni secondo
      tick(2, 0.5, 1, 'poison', 'special', { status: 'poison', chance: 1 })
      break
    case 'parental-bond':
      // ogni colpo ripetuto al 25%
      mul(1.25)
      break
    case 'star-core':
      fx.heal += 0.05 * maxHp / 8
      break
    case 'barrier-wall':
      fx.shieldHps += 0.1 * maxHp / 6
      break
    case 'motor-drive':
      // una carica per ogni paralisi data (4 s): ×1,02 per carica, al più 15 (vedi runtime: dalle paralisi)
      fx.motor = true
      break
    case 'spiral-shell':
      // Roca e Agua ×1,15; ogni 5 s anello di rocce (5 m)
      parts(p => p.type === 'rock' || p.type === 'water', 1.15)
      tick(5, 1.2, 5, 'rock', 'physical')
      break
    case 'genome':
      // ogni 6 s il critico dopo libera un'onda psichica di 5 m che stordisce
      if (e.hits * Math.max(0, e.s.critChance) > 0) tick(6, 1.5, 6, 'psychic', 'special', { status: 'stun', chance: 1 })
      break
    case 'lookout':
      // ogni 8 s il più forte marcato 6 s: ×1,25 (il jefe)
      fx.bossMul *= 1 + 0.25 * (6 / 8)
      break
    case 'star-swarm':
      // ogni 5 colpi una stella teledirigita
      if (e.hits > 0) fx.ticks.push({ v: (6 + 1.5 * e.L) * e.zoneMul, rate: e.hits / 5, type: 'bug', cls: 'physical', n: 1, boss: true })
      break
    case 'spider-silk':
      // ogni 6 s ragnatela di 4 m: enraizza; gli enraizzati ricevono ×1,2
      proc('root', 1, 6)
      fx.byStatus = u => 1 + 0.2 * u.root!
      break
    case 'abyssal-lure':
      // ogni 5 s attira e paralizza (40%) a 8 m
      proc('paralysis', 0.4, 5)
      break
    case 'bubble-guard':
      // ogni 6 s scudo del 12%; rompendosi bagna a 4 m
      fx.shieldHps += 0.12 * maxHp / 6
      proc('wet', 1, 6, { boss: false })
      break
    case 'wail':
      // ogni 5 s lamento a 6 m: ×1,02 per nemico spaventato vicino, al più ×1,2
      mul(1 + Math.min(0.2, 0.02 * e.targets))
      break
    case 'puff-spikes':
      // ogni 6 s dodici aculei ad anello che avvelenano
      tick(5, 1.2, 6, 'poison', 'physical', { n: Math.min(12, Math.max(1, e.area)), status: 'poison', chance: 1 })
      break
    case 'horn-toss':
      // ×1,25 contro Alfa e jefes; ogni 4 s il Golpe dopo lancia in aria (danno ad area all'atterraggio)
      fx.bossMul *= 1.25
      if (e.parts.some(p => p.arch === 'strike')) tick(7, 1.8, 4, 'bug', 'physical')
      break
    case 'reef':
      // 1% dei PS al secondo; un corallo ogni 8 s (dura 15 s, al più 4) spara gemme ogni 1,5 s
      fx.heal += 0.01 * maxHp
      tick(2.5, 0.6, 1.5, 'rock', 'special', { n: 1, times: Math.min(4, 15 / 8) })
      break
    case 'suction-aim': {
      // ×1,2 ai nemici a più di 8 m (orda uniforme nella portata di ogni mossa, stima); Octillery: ogni 5 s una
      // ventosa enraizza il più vicino
      const prev = fx.partMul
      fx.partMul = p => (prev ? prev(p) : 1) * (1 + 0.2 * shareBeyond(p, 8))
      if (species === 'octillery') tick(3, 0.8, 5, 'water', 'special', { n: 1, status: 'root', chance: 1 })
      break
    }
    case 'delivery':
      // ogni 12 s un regalo: 75% esplode a 4 m, 25% cura il 10%
      tick(12, 3, 12 / 0.75, 'normal', 'special')
      fx.heal += 0.25 * 0.1 * maxHp / 12
      break
    case 'wave-rider':
      // un Remoraid spara ogni 1,5 s (bagna 50%)
      tick(6, 1.5, 1.5, 'water', 'special', { n: 1, status: 'wet', chance: 0.5 })
      break
    case 'illusion-antlers':
      // ogni 6 s due copie che esplodono confondendo
      tick(6, 1.5, 6, 'psychic', 'special', { times: 2, status: 'confusion', chance: 1, boss: false })
      break
    case 'spin-top':
      parts(p => p.arch === 'spin', 1.25)
      break
    case 'moomoo-milk':
      // ogni 15 s una bottiglia che cura il 15% (ipotesi: la raccogli)
      fx.heal += 0.15 * maxHp / 15
      break
    case 'rainbow-phoenix':
      // una volta per zona (Sopravvivenza: ogni 5 min) rinasci col 50% in un'esplosione di fuoco
      fx.rescue = { key: 'rainbow-phoenix', frac: 0.5, flat: 0, iframes: 0, perZone: true, cd: 300, burst: (40 + 7 * e.L) * e.zoneMul, burstType: 'fire' }
      break
    case 'pichu-surge': {
      // ogni 8 attacchi una scarica a 6 m (paralizza 50%)
      const attacks = e.parts.reduce((a, p) => a + (p.cd > 0 ? 1 / p.cd : 0), 0)
      if (attacks > 0) fx.ticks.push({ v: (6 + 1.5 * e.L) * e.zoneMul, rate: attacks / 8, type: 'electric', cls: 'special', n: null, boss: true, status: 'paralysis', chance: 0.5 })
      break
    }
    case 'star-dust':
      tick(10, 2, 5, 'fairy', 'special', { n: 1, status: 'charm', chance: 0.3 })
      break
    case 'balloon-bounce':
      tick(5, 1.2, 6, 'fairy', 'special', { status: 'sleep', chance: 0.4 })
      break
    case 'apprentice':
      fx.apprentice = true
      break
    case 'sweet-smooch':
      // ogni 5 s un bacio al più vicino lo incanta; gli incantati ricevono ×1,25
      tick(4, 1, 5, 'psychic', 'special', { n: 1, status: 'charm', chance: 1 })
      fx.byStatus = u => 1 + 0.25 * u.charm!
      break
    case 'tantrum':
      // ogni 10 s brucia tutto a 4,5 m e ×1,25 per 3 s
      tick(6, 1.5, 10, 'fire', 'special', { status: 'burn', chance: 0.6 })
      mul(1 + 0.25 * 0.3)
      break
    case 'tinted-lens':
      // i colpi poco efficaci fanno danno normale: nel contesto del danno (objectives.ts, DpsCtx.tinted); con la nebbia ×1,15
      mul(expectedMul(sky('fog'), 1.15))
      break
    case 'swift-swim': {
      // con la pioggia ×1,2 danno; senza, ×1,2 contro i nemici bagnati
      const rain = sky('rain')
      mul(expectedMul(rain, 1.2))
      fx.byStatus = u => 1 + 0.2 * (1 - rain) * (u.wet ?? 0)
      break
    }
    case 'solar-power':
      // col sole ×1,3 ai colpi speciali
      parts(p => p.cls === 'special', expectedMul(sky('sun'), 1.3))
      break
    case 'cotton-drift':
      // col sole ×1,15 danno
      mul(expectedMul(sky('sun'), 1.15))
      break
    case 'truffle-snout':
      // con la grandine o nel Ghiacciaio ×1,2 danno
      mul(e.map === 'glacier' ? 1.2 : expectedMul(sky('hail'), 1.2))
      break
    // ── PS (simulazione delle ondate) ──
    case 'multiscale':
      // a PS pieni (meno di 0,5 PS sotto il massimo) ricevi ×0,5 danno
      fx.fullHalf = true
      break
    case 'time-travel':
      // ogni 30 s, se 5 s prima avevi almeno il 6% dei PS massimi in più, torni a quei PS
      fx.rewind = { every: 30, back: 5, min: 0.06 }
      break
    case 'mimic-tree':
      // odia l'acqua: con la pioggia ×0,85 danno (l'albero da fermo resta fuori)
      mul(expectedMul(sky('rain'), 0.85))
      break
    // ── Correndo (quota MOVING_SHARE) ──
    case 'blazing-hooves': {
      // correndo, un'impronta di fuoco ogni 0,26 s (Rapidash 0,2 s) che brucia (40%); danno ×(1 + metà della velocità
      // in più), al più ×1,5. Rapidash: ×1,1 danno mentre si muove.
      const rapidash = species === 'rapidash'
      tick(3, 0.5, (rapidash ? 0.2 : 0.26) / MOVING_SHARE, 'fire', 'special', { n: 1, times: PATCH_HITS, boss: false, status: 'burn', chance: 0.4 })
      fx.ticks[fx.ticks.length - 1]!.v *= Math.min(1.5, 1 + 0.5 * Math.max(0, e.s.moveSpeed / Math.max(1e-9, e.baseMoveSpeed) - 1))
      if (rapidash) mul(expectedMul(MOVING_SHARE, 1.1))
      break
    }
    case 'magma-armor': {
      // correndo, una pozza di lava ogni 0,3 s che brucia (35%); Magcargo ×1,2
      tick(3, 0.5, 0.3 / MOVING_SHARE, 'fire', 'special', { n: 1, times: PATCH_HITS, boss: false, status: 'burn', chance: 0.35 })
      if (species === 'magcargo') fx.ticks[fx.ticks.length - 1]!.v *= 1.2
      break
    }
    case 'mud-trail':
      // correndo, una pozza di fango ogni 0,32 s che enraizza (30%)
      tick(3, 0.45, 0.32 / MOVING_SHARE, 'ground', 'special', { n: 1, times: PATCH_HITS, boss: false, status: 'root', chance: 0.3 })
      break
    case 'thunder-beast':
      // correndo a più dell'80% della velocità, una scia di fulmini ogni 0,2 s che paralizza (50%)
      tick(4, 0.8, 0.2 / MOVING_SHARE, 'electric', 'special', { n: 1, times: PATCH_HITS, boss: false, status: 'paralysis', chance: 0.5 })
      break
    case 'rhino-charge': {
      // dopo 0,8 s di corsa travolgi chi hai davanti (al più ogni 0,15 s, stordisce 30%) e ricevi ×0,75 danno
      const rate = MOVING_SHARE * Math.min(1 / 0.15, e.contactRate)
      tick(8, 2, 1 / Math.max(1e-9, rate), 'rock', 'physical', { n: 1, boss: false, status: 'stun', chance: 0.3 })
      fx.takenMul *= expectedMul(MOVING_SHARE, 0.75)
      break
    }
    case 'stampede': {
      // correndo, ogni 0,5 s carichi chi hai davanti (2,5 m)
      const rate = MOVING_SHARE * Math.min(1 / 0.5, e.contactRate)
      tick(8, 2, 1 / Math.max(1e-9, rate), 'normal', 'physical', { n: 1, boss: false })
      break
    }
    case 'dynamo': {
      // ogni 60 m percorsi una scarica sui 4 nemici vicini (13 m) che paralizza (50%)
      const metersPerSec = MOVING_SHARE * PLAYER_SPEED * Math.max(0.1, e.s.moveSpeed)
      tick(10, 2.5, 60 / metersPerSec, 'electric', 'special', { n: 4, status: 'paralysis', chance: 0.5 })
      break
    }
  }
  return fx
}

/** Parte del danno delle mosse di tipo Fuego (sulle ondate). */
function firePart(parts: MovePart[]): number {
  const all = parts.reduce((a, p) => a + p.mob, 0)
  return all > 0 ? parts.filter(p => p.type === 'fire').reduce((a, p) => a + p.mob, 0) / all : 0
}

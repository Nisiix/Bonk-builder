import { describe, test, expect } from 'vitest'
import { computeBaseStats, classBias } from '../../src/engine/stats'
import type { Mon } from '../../src/engine/types'
import { loadGolden } from '../golden/load'

const flat: Mon = { key:'t', name:'T', types:['normal'], base:{hp:50,atk:50,def:50,spa:50,spd:50,spe:50}, learnable:[] };
test('livello 0, statistiche uguali', () => {
  const s = computeBaseStats(flat, 0);
  expect(s.maxHp).toBe(115); expect(s.regen).toBeCloseTo(0.5); expect(s.armor).toBeCloseTo(9);
  expect(s.evasion).toBeCloseTo(0.04); expect(s.moveSpeed).toBeCloseTo(1.04);
  expect(s.physical).toBeCloseTo(1.02); expect(s.special).toBeCloseTo(1.02); expect(s.damage).toBe(1);
  expect(s.critChance).toBe(0.05); expect(s.critDamage).toBe(1.75); expect(s.pickupRange).toBe(6);
});
test('valori iniziali uguali al gioco: 1 per difficulty, jumpHeight, statusChance, enemyAmount, eliteSpawn, slam', () => {
  const s = computeBaseStats(flat, 0);
  for (const k of ['difficulty', 'jumpHeight', 'statusChance', 'enemyAmount', 'eliteSpawn', 'slam'] as const) expect(s[k], k).toBe(1);
  for (const k of ['luck', 'extraJumps', 'flinch', 'bounces', 'megaCrit', 'overheal'] as const) expect(s[k], k).toBe(0);
});
test('livello 10 scala PS e danno', () => {
  const s = computeBaseStats(flat, 10);
  expect(s.maxHp).toBe(253); expect(s.damage).toBeCloseTo(2.2);
});
test('extra si somma', () => { expect(computeBaseStats(flat, 0, { armor: 5 }).armor).toBeCloseTo(14); });
test('classBias', () => {
  expect(classBias(flat)).toBeNull();
  expect(classBias({ ...flat, base: { ...flat.base, atk: 100 } })).toBe('physical');
  expect(classBias({ ...flat, base: { ...flat.base, spa: 100 } })).toBe('special');
});

// Golden test: confronto con la funzione statistiche originale del gioco.
// tests/golden/stats.json esiste solo dopo un'estrazione reale (npm run extract): se manca, il blocco viene saltato.
interface StatsGoldenCase { mon: Mon; level: number; out: Record<string, number>; cls?: 'physical' | 'special' | null }
const golden = loadGolden<StatsGoldenCase[]>('stats')

describe.skipIf(!golden)('golden: statistiche del gioco originale (tests/golden/stats.json)', () => {
  test('almeno 30 casi', () => expect(golden!.length).toBeGreaterThanOrEqual(30))
  for (const c of golden ?? []) {
    test(`${c.mon.key} livello ${c.level}`, () => {
      const s = computeBaseStats(c.mon, c.level)
      for (const [k, v] of Object.entries(s)) {
        if (typeof v !== 'number') continue
        expect(c.out[k], `chiave ${k} assente nel golden`).toBeTypeOf('number')
        expect(Math.abs(v - c.out[k]!), `chiave ${k}`).toBeLessThanOrEqual(1e-6)
      }
      if (c.cls !== undefined) expect(classBias(c.mon)).toBe(c.cls)
    })
  }
})

test('livello di fine partita: 40 (curva dei PE e sfide del gioco, nessun tetto dichiarato)', async () => {
  const { ENDGAME_LEVEL } = await import('../../src/engine/stats')
  expect(ENDGAME_LEVEL).toBe(40)
})

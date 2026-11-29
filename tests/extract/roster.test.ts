import { describe, test, expect } from 'vitest'
import { findRoster, findRosterEntries } from '../../scripts/extract/roster'

// INVENTATO: modulo minificato sintetico con la forma della v0.10.45 (array privati, fuori da export{}), nomi di fantasia
const code = 'var t=e=>e;var Aa=[{id:7,role:t(`Uno, due`),passive:`p-alfa`,kit:[`m-a`,`m-b`,`m-c`,`m-d`],rank:`raro`,'
  + 'challenge:{desc:t(`Hola, {mundo}.`),counter:`x`,goal:8e3}},{id:9,passive:"p-beta",kit:["m-e"]}],'
  + 'Bb=[{id:12,passive:`p-gamma`,kit:[`m-f`,`m-g`],evoLevels:[18,33],branch:[40,41],solo:!0},{id:7,passive:`p-doppio`,kit:[`m-z`]}];'
  + 'var Cc={id:3,passive:`p`,kit:[]},Dd={key:t(`k`),id:4,passive:`p`,kit:[`m`]},Ee={id:5,passive:t(`x`),kit:[`m`]},Ff={id:6.5,passive:`p`,kit:[`m`]};'
  + 'function f(){return Aa.concat(Bb)}export{f as a};'

describe('roster dal testo dei bundle (array non esportati)', () => {
  test('voci con id intero, passiva e kit di stringhe, anche tra campi calcolati; livelli di evoluzione e rami; la prima per id', () => {
    expect(findRosterEntries(code)).toEqual([
      // i campi calcolati (role, challenge.desc) restano fuori, quelli letterali dentro
      { id: 7, passive: 'p-alfa', kit: ['m-a', 'm-b', 'm-c', 'm-d'], rank: 'raro', challenge: { counter: 'x', goal: 8000 } },
      { id: 9, passive: 'p-beta', kit: ['m-e'] },
      { id: 12, passive: 'p-gamma', kit: ['m-f', 'm-g'], evoLevels: [18, 33], branch: [40, 41], solo: true },
    ])
  })
  test('niente kit vuoto, chiave key, passiva calcolata o id non intero; niente roster senza le parole chiave', () => {
    const ids = findRosterEntries(code).map(e => e.id)
    for (const id of [3, 4, 5, 6.5]) expect(ids).not.toContain(id)
    expect(findRosterEntries('var a=[{id:1,passiva:`x`}];export{a}')).toEqual([])
  })
  test('tutti i bundle, nell\'ordine dei nomi: la prima voce per id vince, e i file che ne hanno', () => {
    const r = findRoster({ 'z-2.js': 'var Q=[{id:7,passive:`p-z`,kit:[`m-q`]},{id:20,passive:`p-n`,kit:[`m-n`]}]', 'math-1.js': code, 'main-1.js': 'console.log(1)' })
    expect(r.sources).toEqual(['math-1.js', 'z-2.js'])
    expect(r.entries.find(e => e.id === 7)!.passive).toBe('p-alfa')
    expect(r.entries.map(e => e.id).sort((a, b) => a - b)).toEqual([7, 9, 12, 20])
  })
})

import { describe, test, expect } from 'vitest'
import { findDirector } from '../../scripts/extract/director'
import { findDifficulties } from '../../scripts/extract/difficulty'
import { difficultyDef, directorDef } from '../../src/engine/schema'
import { fixtureData } from '../fixtures/game-data.fixture'

/**
 * Testo sintetico minificato con la stessa forma delle espressioni cercate (nomi e numeri inventati, uguali al
 * direttore della fixture): non è codice del gioco, solo un bersaglio per le sonde.
 */
const PARTS = [
  'var a=[0,60,120];function q(e,t){let n=[1,1.5,2][e-1]??2,r=[0.05,0.04,0.03][e-1]??0.03,i=Math.max(0,t-(e===1?1:0));return(1+t*0.3+i*i*r)*n}',
  'var T={hp:[1,1.3,1.6],dmg:[1,1.3,1.7],speed:[1,1.05,1.1],amount:[1,1.2,1.5],cap:[1,1.1,1.2],elite:[0,.03,.06],events:[1,1.1,1.3],early:[0,10,20],late:[1.05,1.2,1.4],lateEnd:[1.1,1.3,1.5],fury:[.5,.5,.6]};',
  'var z=[1,1.3,1.6],g=e=>0.3+0.004*e+0.2*(e/60)**1.7;',
  'for(let m of x){let c=1+m.bst/200;this.cards.push({id:m.id,cost:c})}',
  'var cap=Math.round((10+t*0.6+(t/60)**2*4)*(1+(r.stage-1)*0.5));',
  'var inc=w*(1+(r.stage-1)*0.3)*r.difficulty*r.enemyAmount*r.diff.enemyAmount*(this.finalSwarm?5:1);',
  'var el=0.01+this.run.stageTime/60*0.004+(this.run.stage-1)*0.03;',
  'function dm(){return(1+m*0.1)*z*l*this.q(d.dmg)}',
  'function ea(){return 1.3+1*Math.max(0,1-this.tau()/240)}',
  'var tt=s+(o[this.run.stage-1]??0)*Math.min(1,s/20);',
  'var SW={hp:5,dmg:2,near:[1]};',
  'if(this.stageTime>=300&&this.director.x){}',
  'var h=(10+m.bst*0.05)*w,u=1;e&&(h*=4);',
  'var dd=(4+b.atk/15+b.spa/25)*k*(a?2:b?3:c?4:d?5:e?1.5:1);',
  'var y=1,Kf=0.4;function hit(p){let c=this.big?.25:Kf;p.hurt(this.dmg[0],c)}',
  'function hurt(){this.iframes=0.5,this.flash=1}',
  'if(this.chance(this.stats.evasion)){p.stats.dodges++,this.iframes=0.25}',
  'var y=2,Mx=1000;this.maxEnemies=this.coop?500:Mx;',
  'let i=this.run.stage===1&&this.run.stageTime<60,c=!i&&R.chance((s+(this.run.player.stats.difficulty-1)*.07+0)*q);',
]

/** Oggetto della difficoltà della partita e nomi dei livelli (stessa forma, testo sintetico). */
const TIER_PARTS = [
  'let s=a.tier;this.diff={enemyHp:T.hp[s]??1,enemyDamage:T.dmg[s]??1,enemySpeed:T.speed[s]??1,enemyAmount:T.amount[s]??1,xp:1,xpMult:1+s*.1,stardust:1+s*.5};',
  'el.textContent=[N(`Normal`),N(`Difícil`),N(`Pesadilla`)][e.tier];',
]

describe('direttore delle apparizioni', () => {
  test('trova tutte le costanti, anche sparse su più file', () => {
    const files = { 'a.js': PARTS.slice(0, 9).join('\n'), 'b.js': PARTS.slice(9).join('\n') }
    const r = findDirector(files)
    expect(r.missing).toEqual([])
    // élite e statistica «difficulty» (numeri inventati, non nella fixture)
    expect(r.director).toEqual({ ...fixtureData.director, eliteDifficulty: 0.07, eliteSafeSecs: 60 })
    expect(directorDef.safeParse(r.director).success).toBe(true)
    expect(r.sources.hpZone).toBe('a.js')
    expect(r.sources.maxEnemies).toBe('b.js')
  })

  test('una costante mancante: nessun direttore e la chiave è segnalata', () => {
    const r = findDirector({ 'a.js': PARTS.filter(p => !p.includes('near:')).join('\n') })
    expect(r.director).toBeNull()
    expect(r.missing).toEqual(['swarmHp', 'swarmDmg'])
  })
})

describe('livelli di difficoltà', () => {
  test('tabella per livello, oggetto della partita e nomi: come la fixture', () => {
    const r = findDifficulties({ 'a.js': PARTS.join('\n'), 'm.js': TIER_PARTS.join('\n') })
    expect(r.missing).toEqual([])
    expect(r.difficulties).toEqual(fixtureData.difficulties)
    for (const t of r.difficulties!) expect(difficultyDef.safeParse(t).success).toBe(true)
    expect(r.sources).toEqual({ tabella: 'a.js', diff: 'm.js', nomi: 'm.js' })
  })
  test('senza i nomi dei livelli: nessuna difficoltà', () => {
    const r = findDifficulties({ 'a.js': PARTS.join('\n'), 'm.js': TIER_PARTS[0]! })
    expect(r.difficulties).toBeNull()
    expect(r.missing).toEqual(['nomi'])
  })
})

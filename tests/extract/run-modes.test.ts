import { describe, test, expect } from 'vitest'
import { findRunModes } from '../../scripts/extract/run-modes'
import { bossFightDef, bossStrikeDef, endlessDef, overtimeDef } from '../../src/engine/schema'
import { fixtureData } from '../fixtures/game-data.fixture'

/**
 * Testo sintetico minificato con la stessa forma delle espressioni cercate (nomi e numeri inventati, uguali ai
 * dati della fixture): non è codice del gioco, solo un bersaglio per le sonde.
 */
const BOSS = [
  'def(K,`BOSS_ZONE_HP`,[.7,.6,.5,.5]);var B1={guardian:[30,40,50],legendary:50,x:1},B2=2;function B3(e,t){return e.combat.meter.budget(t*(1+.2*e.tier)*e.player.stats.difficulty)}var B4={guardian:[20,25,30],y:2};function B5(e,t,n){let r=e.enemies;t<0||!Number.isFinite(n)||(n=Math.min(n,r.maxHp[t]*3))}',
  'q.capRate[i]=q.maxHp[i]/s,q.capBank[i]=q.capRate[i]*2;',
  'let h=(10+c.bst*.05)*w,u=1;a&&(h*=4),b&&(h*=20),d&&(h*=50);',
  'let n=K.curve(3,6)*K.BOSS_ZONE_HP[3]*this.diff.enemyHp*this.player.stats.difficulty*1.5*2,r=this.boss.spawn(t);',
  'exhaust(e){let t=this.fightT-this.fightSecs*2;return t>0?Math.min(1e9,3**(t/15)):1}',
]
const STRIKE = [
  'this.dmg[s]=(4+g.atk/15+g.spa/25)*i*(f?2:d?1.5:1);',
  'var Kq=.1,Xq=(e,t)=>({floor:t>=.3?t:t*(T.strike[e.tier]??1)*1,evade:.5});',
  'var Bq=class{constructor(e){C(this,`run`,void 0),C(this,`chargeMul`,1.6)}strike(e,t,n=Kq){let r=this.run,i=r.player,a=r.enemies;return i.hurt(a.dmg[e]*t*r.diff.enemyDamage,a.tp(e),-1,a.x[e],a.z[e],!1,.3,e,Xq(r,n))}'
    + 'slam(e){this.strike(e,1.2)}charge(e){this.strike(e,this.chargeMul,.12)}},Zq=class{x(){this.strike(e,9,.9)}};',
  'let e=D&2?A(n):De?.2:Kf;r.hurt(this.dmg[b]*(this.charm[b]>0?.6:1)*n.diff.enemyDamage,this.type0(b),b,NaN,NaN,!1,e,b,D&4?{floor:.05*(C.strike[n.tier]??1)}:void 0);',
  'var T={hp:[1],strike:[1,1.3,1.5],strikeSanctuary:[1,1,1],wound:[3,4,5]};',
  'heal(e){let n=(1)*(this.woundT>0?.4:1)*this.run.seals.healMul()*2}',
  'var Nq=.4;c.floor&&(d=Math.max(d,this.maxHp*c.floor*(1-Nq*(e>0?1:0))));',
]
const ENDLESS = [
  'var Q={cataclysm:1500,apocalypse:2100},c1=e=>{let t=Math.max(0,e)/60;return t<=10?t:10+1.2*(t-10)},c2=e=>m(e,Q.apocalypse),'
    + 'c3=e=>{let t=c2(e);return 1.05**m(e,Q.cataclysm)*1.1**t*1.02**(t*t)},c4=e=>{let t=c2(e);return 1.04**m(e,Q.cataclysm)*1.08**t*1.02**(t*t)},'
    + 'c5=e=>1+.02*c2(e),c6=e=>w(c1(e)*60)*(e>=Q.apocalypse?3:e>=Q.cataclysm?2:1),c7=e=>Math.max(.3,1-.05*c2(e)),R={rescues:2,jump:1,collapse:3000,collapseEnd:4200};',
  'var d1=e=>e<500?e:500+.5*(e-500),d2=e=>g(d1(e))*(1+Math.min(.5,e/3000)),d3=(e,t)=>t**+Math.max(0,e-15),'
    + 'd4=e=>{let t=Math.max(0,e-1);return(1+.3*e+.1*t*t+.002*e*e*e)*d3(e,1.05)*1.1**Math.max(0,e-P.night/60)},'
    + 'd5=e=>(1+.1*e)*(1+.02*e)*d3(e,1.02)*1.05**Math.max(0,e-P.night/60);',
  'var h9=e=>Math.max(.2,1-.03*Math.max(0,e-25)),P={milestone:200,phases:[0,500,1000],night:2400};',
  'let a=this.tau(),o=r.clock/60;this.caps(Math.round((10+a*.6+(a/60)**2*4)*(1+.01*o)));',
  's=a?Math.min(.2,.01+a.clock/60*.005)*a.curse.elite:0;',
]
const OVERTIME = [
  'var OT={roundSecs:30,maxRounds:10,late:200,lateHp:8,lateDmg:3,mult:[1.5,2,3],sealMult:.1,bodies:200,rate0:20,rateGrow:.5,rateMax:100,amountMax:2,'
    + 'weightSecs:40,weightMax:5,eliteEvery:20,elites0:4,eliteGrow:2,hpPerMin:3,dmgPerMin:1.8,drainFrom:60,healEnd:240,healFloor:.4,dust:{round:1,full:2}};',
  'o.spawn(k,u,d,f.hpMult()*1.4*cv(this.secs),f.dmgMult(),e,t);',
]

/** Modalità senza fine trovata: quella della fixture col calo delle cure del testo sintetico. */
const ENDLESS_FOUND = { ...fixtureData.endless, healDecayFloor: 0.2, healDecayRate: 0.03, healDecayFrom: 25 }

describe('lotte con i boss, modalità senza fine e Prórroga', () => {
  test('trova tutti i blocchi, anche sparsi su più file, con lo schema', () => {
    const r = findRunModes({ 'a.js': [...BOSS.slice(0, 2), ...ENDLESS.slice(0, 2)].join('\n'), 'b.js': [...BOSS.slice(2), ...ENDLESS.slice(2), ...OVERTIME].join('\n'), 'c.js': STRIKE.join('\n') })
    expect(r.missing).toEqual([])
    expect(r.bossFights).toEqual(fixtureData.bossFights)
    // colpi della classe del moveset comune (non quelli di altre classi), il contatto per ultimo
    // con schivata sui colpi e ferita (numeri inventati, non nella fixture)
    // colpi del frammento qui sopra (la fixture ha colpi più leggeri, tarati sulla lotta nel tempo)
    expect(r.bossStrikes).toEqual({ ...fixtureData.bossStrikes, hits: [[1.2, 0.1, 0.3], [1.6, 0.12, 0.3], [1, 0.05, 0.2]], evade: 0.5, wound: [3, 4, 5], woundHeal: 0.4 })
    expect(bossStrikeDef.safeParse(r.bossStrikes).success).toBe(true)
    expect(r.endless).toEqual(ENDLESS_FOUND)
    expect(r.overtime).toEqual(fixtureData.overtime)
    expect(bossFightDef.safeParse(r.bossFights).success).toBe(true)
    expect(endlessDef.safeParse(r.endless).success).toBe(true)
    expect(overtimeDef.safeParse(r.overtime).success).toBe(true)
    expect(r.sources['boss.lotte']).toBe('a.js')
    expect(r.sources['Prórroga.vita']).toBe('b.js')
  })
  test('un pezzo mancante: quel blocco non viene scritto ed è segnalato (niente numeri inventati)', () => {
    const r = findRunModes({ 'a.js': [...BOSS.slice(1), ...ENDLESS, ...OVERTIME.slice(1), ...STRIKE.slice(1)].join('\n') })
    expect(r.bossFights).toBeNull()
    expect(r.overtime).toBeNull()
    expect(r.bossStrikes).toBeNull()
    expect(r.endless).toEqual(ENDLESS_FOUND)
    expect(r.missing).toEqual(['boss.lotte', 'colpi dei boss.danno del boss', 'Prórroga.tabella'])
  })
  test('la tabella della Prórroga senza una chiave attesa non vale', () => {
    const r = findRunModes({ 'a.js': OVERTIME.map(s => s.replace('healFloor:.4,', '')).join('\n') })
    expect(r.overtime).toBeNull()
    expect(r.missing).toContain('Prórroga.tabella')
  })
})

// FIXTURE INVENTATA: riproduce la formula documentata nel piano.
import{h as c}from"./shared-Zz99.js";
const K=["maxHp","regen","armor","evasion","shieldMax","moveSpeed","damage","physical","special","attackSpeed","projectiles","area","duration","projSpeed","critChance","critDamage","lifesteal","thorns","knockback","pickupRange","xpGain","gold","luck","difficulty","eliteDamage","extraJumps","jumpHeight","statusChance","statusDamage","healing","superEffective","flinch","bounces","enemyAmount","megaCrit","overheal","powerup","eliteSpawn","slam"];
const M=["attackSpeed","area","duration","projSpeed","knockback","xpGain","gold","statusDamage","healing","superEffective","eliteDamage","powerup"];
function n(e){const b=e.base,t=b.hp+b.atk+b.def+b.spa+b.spd+b.spe;return x=>x/t*6}
function a(e,l,x={}){const o={typeBoost:{}};for(const k of K)o[k]=M.includes(k)?1:0;const r=n(e),b=e.base,s=1+l*.12*c;
o.maxHp=Math.round((70+45*r(b.hp))*s);o.regen=.25+.25*r(b.hp);o.armor=6*r(b.def)+3*r(b.spd);o.evasion=.02+.02*r(b.spe);o.moveSpeed=.92+.12*r(b.spe);o.damage=s;
o.physical=Math.max(.85,1.02+.3*(r(b.atk)-1));o.special=Math.max(.85,1.02+.3*(r(b.spa)-1));o.critChance=.05;o.critDamage=1.75;o.pickupRange=6;
for(const k in x)o[k]+=x[k];return o}
function i(e){const o=a(e,0);return Math.abs(o.physical-o.special)<.05?null:o.physical>o.special?"physical":"special"}
export{a,i,K as k};

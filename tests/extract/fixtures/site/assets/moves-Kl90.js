// FIXTURE INVENTATA
const M=new Map([
["razor-leaf",{key:"razor-leaf",name:"Hoja Afilada",type:"grass",cls:"physical",arch:"strike",dmg:12,cd:1.2,count:1,area:1,speed:10,dur:0,pierce:0,status:null,statusChance:0,drain:0,critBonus:.1,flinch:0,power:1}],
["solar-beam",{key:"solar-beam",name:"Rayo Solar",type:"grass",cls:"special",arch:"wave",dmg:30,cd:4,count:1,area:2,speed:0,dur:1,pierce:9,status:null,statusChance:0,drain:0,critBonus:0,flinch:0,power:1.2}],
["water-gun",{key:"water-gun",name:"Pistola Agua",type:"water",cls:"special",arch:"lob",dmg:10,cd:1,area:1,speed:8,status:null}],
["bite",{key:"bite",name:"Mordisco",type:"dark",cls:"physical",arch:"strike",dmg:11,cd:1.1,count:1,status:null,flinch:.2}],
["tackle",{key:"tackle",name:"Placaje",type:"normal",cls:"physical",arch:"strike",dmg:8,cd:.8,count:1,status:null}]]);
const C={};for(const t of["normal","fire","water","grass","electric","ice","fighting","poison","ground","flying","psychic","bug","rock","ghost","dragon","dark","steel","fairy"])C[t]={};
C.fire.grass=2;C.fire.water=.5;C.water.fire=2;C.grass.water=2;C.grass.fire=.5;
export{M as m,C as c};

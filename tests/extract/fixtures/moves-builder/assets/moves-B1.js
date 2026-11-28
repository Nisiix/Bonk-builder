// FIXTURE INVENTATA: registro con load() che legge /data/ e un costruttore di mosse a un argomento.
const R={byId:new Map(),moves:new Map(),async load(){
  const list=await (await fetch("/data/moves.json")).json();
  for(const m of list){this.moves.set(m.key,m);this.byId.set(m.id,m)}
  await (await fetch("/data/pokemon.json")).json();
  await (await fetch("/data/sprites.json")).json();
}};
function b(id){const m=R.byId.get(id);
  if(m.key==="m-bad")throw new Error("rotta");
  if(m.key==="m-skip")return null;
  if(m.key==="m-nokey")return{arch:"strike"};
  const out={key:m.key,arch:"strike",dmg:m.id};
  if(m.key==="m-deep")out.extra={a:{b:{c:{d:{e:{f:1}}}}}};
  return out}
export{R as r,b};

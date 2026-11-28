// FIXTURE INVENTATA
function u(e,t,n,o,s,c,l={}){return{key:e,rarity:t,name:n,mods:o,passiveName:s,passiveDesc:c,params:l}}
const I=[
{key:"oran-berry",rarity:0,name:"Baya Aranja",desc:"+15 PS",mods:[{stat:"maxHp",add:15}],max:5},
{key:"quick-powder",rarity:1,desc:"Velocidad",mods:[{stat:"moveSpeed",mul:1.07}],max:3},
{key:"thick-club",rarity:3,desc:"Condicional",mods:[],max:2},
{key:"odd-charm",rarity:2,desc:"Mod desconocido",mods:[{stat:"typeBoost",type:"fire",add:.1}]}];
const R=[u("ancient-amber",2,"Ámbar Antiguo",[{stat:"armor",add:2}],"Caparazón","Bloquea",{chance:.1}),u("lucky-coin",1,"Moneda",[{stat:"gold",mul:1.1}],"Suerte","Más oro")];
export{I as i,R as r,u};

// FIXTURE INVENTATA
const F=[
{key:"fu-1",kind:"signature",moves:["razor-leaf","solar-beam"],type:"grass",cls:"special",cd:3.4,power:1,hits:4.6,range:8,status:null,name:"Rayo Floral"},
{key:"fu-2",kind:"signature",moves:["water-gun","bite"],type:"water",cls:"physical",cd:2.8,power:1.1,hits:3,range:5,status:null},
{key:"re-steam",kind:"reaction",pair:[["water"],["fire"]],type:"water",cls:"special",cd:3,power:1.2,hits:2,range:6,status:"burn"},
{key:"ty-grass",kind:"type",type:"grass",cls:"special",cd:2.5,power:1.05,hits:3,range:6,status:null},
{key:"glitch",kind:"glitch",type:"normal",cls:"physical",cd:4,power:.7,hits:1,range:3,status:null}];
const P=[
{key:"bulbasaur",name:"Bulbasaur",types:["grass","poison"],base:{hp:45,atk:49,def:49,spa:65,spd:65,spe:45},passive:"photosynthesis",moves:["razor-leaf","solar-beam","tackle"]},
{key:"squirtle",name:"Squirtle",types:["water"],base:{hp:44,atk:48,def:65,spa:50,spd:64,spe:43},passive:"torrent-shell",moves:["water-gun","bite","tackle"]},
{key:"machop",name:"Machop",types:["fighting"],base:{hp:70,atk:80,def:50,spa:35,spd:35,spe:35},moves:["tackle","bite"]}];
export{F as f,P as p};

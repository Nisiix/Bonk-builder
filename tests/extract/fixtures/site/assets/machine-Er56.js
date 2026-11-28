// FIXTURE INVENTATA: firma, poi reazione, poi tipo uguale, altrimenti glitch.
import{f as F}from"./registry-Qw34.js";
const T={"razor-leaf":"grass","solar-beam":"grass","water-gun":"water",bite:"dark",tackle:"normal",ember:"fire"};
function r(a,b){const s=F.find(f=>f.kind==="signature"&&(f.moves[0]===a&&f.moves[1]===b||f.moves[0]===b&&f.moves[1]===a));if(s)return s;
const ta=T[a],tb=T[b];const x=F.find(f=>f.kind==="reaction"&&(f.pair[0].includes(ta)&&f.pair[1].includes(tb)||f.pair[0].includes(tb)&&f.pair[1].includes(ta)));if(x)return x;
if(ta&&ta===tb){const t=F.find(f=>f.kind==="type"&&f.type===ta);if(t)return t}return F.find(f=>f.kind==="glitch")}
export{r};

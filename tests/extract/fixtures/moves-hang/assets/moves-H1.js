// FIXTURE INVENTATA: registro il cui load() non risponde mai.
const R={byId:new Map(),moves:new Map(),load(){return new Promise(()=>{})}};
export{R as r};

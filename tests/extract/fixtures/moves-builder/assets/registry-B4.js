// FIXTURE INVENTATA: import fallito (dipende da main a caricamento, che viene bloccato).
const m=await import("./main-B5.js");export const x=m.y;

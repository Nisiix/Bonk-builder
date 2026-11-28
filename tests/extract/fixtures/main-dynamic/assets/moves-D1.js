// FIXTURE INVENTATA: carica main con un import dinamico al caricamento (sfugge all'analisi statica).
const m=await import("./main-D2.js");export const x=m.y;

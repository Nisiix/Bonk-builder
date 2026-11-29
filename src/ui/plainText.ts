/**
 * Toglie dai testi del motore i livelli («Nv. N») e le durate stimate delle lotte: la pagina mostra solo i nomi
 * (richiesta di Nisiix), non livelli né risultati della simulazione. I testi restano nel motore perché il suo codice
 * entra nell'impronta della classifica: cambiarli chiederebbe un ricalcolo completo.
 */
export function withoutLevels(text: string): string {
  return text
    .replace(/^Nv\. \d+ \(\d+ scelt[ae] di livello\) · /, '')
    .replace(/;? (?:le due mosse )?al Nv\. \d+/g, '')
    .replace(/ \(Nv\. \d+\)/g, '')
    .replace(/;? (?:lotta di|leggendario in) circa \d+ s/g, '')
}

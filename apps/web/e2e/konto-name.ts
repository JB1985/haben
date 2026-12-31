/** Text für einen regulären Ausdruck */
export const maskiert = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, (zeichen) => `\\${zeichen}`);

/**
 * Ein Eintrag samt der Kontonummer, die Auswahllisten dahinter nennen: „Fahrzeug (0320)“ (#4566). Die Nummer darf fehlen, etwa
 * bei „Regulär“; dass sie stimmt, prüfen die Tests zu lib/konto-nummer.ts und die Abläufe, die sie ausschreiben.
 */
export const mitKonto = (text: string): RegExp => new RegExp(`^${maskiert(text)}(?: \\([0-9]{4}\\))?$`);

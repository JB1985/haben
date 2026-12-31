import { TAX_TREATMENTS, type TaxTreatment } from "@haben/core";
import { useId, useState } from "react";

/*
 * Nennt die E-Rechnung eine Steuerkategorie, die nicht zur gewählten Behandlung passt, lässt sich die
 * Rechnung nach Bestätigung trotzdem übernehmen. Nummer, Datum und Beträge müssen weiter übereinstimmen. Die Bestätigung
 * gilt nur für die Behandlung, bei der sie gesetzt wurde.
 */
export function useKategorieAbweichung(kategorien: readonly { code: string; behandlungen: readonly TaxTreatment[] }[] | undefined, treatment: TaxTreatment) {
  const [bestaetigtFuer, setBestaetigtFuer] = useState<TaxTreatment | null>(null);
  const kategorie = kategorien?.find((k) => !k.behandlungen.includes(treatment))?.code;
  const aktiv = kategorie !== undefined && bestaetigtFuer === treatment;
  const angaben: { kategorieAbweichungUebernehmen?: true } = aktiv ? { kategorieAbweichungUebernehmen: true } : {};
  return { kategorie, treatment, aktiv, angaben, setAktiv: (an: boolean) => setBestaetigtFuer(an ? treatment : null) };
}

export function KategorieAbweichung({ kategorie, treatment, aktiv, setAktiv }: Omit<ReturnType<typeof useKategorieAbweichung>, "angaben">) {
  const hintId = useId();
  if (kategorie === undefined) return null;
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input type="checkbox" checked={aktiv} aria-describedby={hintId} onChange={(event) => setAktiv(event.target.checked)} />
        Trotz Steuerkategorie {kategorie} in der E-Rechnung als „{TAX_TREATMENTS[treatment].kurz}“ übernehmen
      </label>
      <span id={hintId} className="field-hint">
        Die Datei passt nicht zur gewählten Behandlung. Sie wird unverändert archiviert und widerspricht dann der Buchung: Lass die Rechnungsstellung im
        Fremdsystem berichtigen.
      </span>
    </div>
  );
}

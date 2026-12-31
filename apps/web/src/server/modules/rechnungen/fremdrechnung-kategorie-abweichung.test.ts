import type { IncomingInvoice } from "@haben/dokumente";
import { describe, expect, it } from "vitest";
import { xmlMismatch } from "./fremdrechnung-xml.ts";
import type { AdoptInput } from "./fremdrechnung.ts";

/* eine E-Rechnung mit falscher Steuerkategorie lässt sich nach Bestätigung trotzdem übernehmen */
const datei = {
  number: "EU-1",
  issueDate: "2026-12-26",
  taxes: [{ category: "O", rate: 0, base: 2400, tax: 0 }],
} as unknown as IncomingInvoice;

const angaben = (zusatz: Partial<AdoptInput> = {}) =>
  ({
    number: "EU-1",
    issueDate: "2026-12-26",
    art: "rechnung",
    taxTreatment: "reverse_charge",
    taxes: [{ rate: 0, net: 2400, tax: 0 }],
    ...zusatz,
  }) as AdoptInput;

describe("Abweichende Steuerkategorie der E-Rechnung", () => {
  it("wird ohne Bestätigung abgelehnt", () => {
    expect(xmlMismatch(datei, angaben())).toContain("Steuerkategorie O statt");
  });

  it("geht mit Bestätigung durch", () => {
    expect(xmlMismatch(datei, angaben({ kategorieAbweichungUebernehmen: true }))).toBeNull();
  });

  it("lässt abweichende Beträge auch mit Bestätigung nicht durch", () => {
    const andere = angaben({ kategorieAbweichungUebernehmen: true, taxes: [{ rate: 0, net: 2500, tax: 0 }] });
    expect(xmlMismatch(datei, andere)).toBe("Netto oder Steuer je Steuersatz weichen ab");
  });
});

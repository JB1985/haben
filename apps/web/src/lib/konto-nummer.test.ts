import {
  ACCOUNTS,
  bareinnahmePosting,
  DARLEHEN_TEIL_KEYS,
  darlehenPosting,
  invoicePosting,
  type Kontenrahmen,
  TAX_TREATMENT_KEYS,
  totalsFromTaxes,
} from "@haben/core";
import { describe, expect, it } from "vitest";
import { bareinnahmeKonto, behandlungKonto, behandlungText, darlehenTeile, eingangSteuerKonto, mitNummer, steuerzahlungKonto } from "./konto-nummer.ts";

const KONTENRAHMEN: Kontenrahmen[] = ["SKR03", "SKR04"];
const KALENDERJAHR = { beginnMonat: 1, gruendung: null };

describe("Kontonummern in Auswahllisten (#4566)", () => {
  it.each(KONTENRAHMEN)("%s: nennt je Steuerbehandlung das Konto, auf das die Rechnung bucht, bei Ist und Soll", (kontenrahmen) => {
    for (const treatment of TAX_TREATMENT_KEYS.filter((t) => t !== "regulaer")) {
      for (const assetDisposal of [false, true]) {
        for (const versteuerung of ["ist", "soll"] as const) {
          const zeilen = invoicePosting(totalsFromTaxes([{ rate: 0, base: 5_000, tax: 0 }]), kontenrahmen, versteuerung, treatment, assetDisposal);
          expect(zeilen.map((z) => z.account)).toContain(behandlungKonto(kontenrahmen, treatment, assetDisposal));
        }
      }
    }
  });

  it("nennt das Konto hinter dem Namen, „Regulär“ ohne: Dort legt es erst der Steuersatz fest", () => {
    expect(behandlungText("SKR04", "drittland")).toBe("Nicht-EU-Ausland: Dienstleistung, ohne deutsche Umsatzsteuer (4338)");
    expect(behandlungText("SKR03", "drittland")).toBe("Nicht-EU-Ausland: Dienstleistung, ohne deutsche Umsatzsteuer (8338)");
    expect(behandlungText("SKR04", "regulaer")).toBe("Inland: Regulär (19 %, 7 % oder 0 %)");
  });

  it("lässt den Namen ohne Kontenrahmen oder Konto, wie er ist", () => {
    expect(behandlungText(null, "drittland")).toBe("Nicht-EU-Ausland: Dienstleistung, ohne deutsche Umsatzsteuer");
    expect(mitNummer("Anlagegut", null)).toBe("Anlagegut");
  });

  it("nennt am Beleg nach § 13b Steuer und Vorsteuer, für Kleinunternehmer ohne Vorsteuer; wo der Satz entscheidet, nichts", () => {
    expect(eingangSteuerKonto("SKR04", "eu", false)).toBe("3837/1407");
    expect(eingangSteuerKonto("SKR03", "drittland", false)).toBe(`${ACCOUNTS.SKR03.ustRc}/${ACCOUNTS.SKR03.vorsteuerRc}`);
    expect(eingangSteuerKonto("SKR04", "bau", true)).toBe("3837");
    expect(eingangSteuerKonto("SKR04", null, false)).toBeNull();
    expect(eingangSteuerKonto("SKR04", "ig_erwerb", false)).toBeNull();
  });

  it.each(KONTENRAHMEN)("%s: nennt das Konto, auf das eine Bareinnahme bucht", (kontenrahmen) => {
    for (const angabe of [
      { behandlung: "regulaer", steuersatz: 1900 },
      { behandlung: "regulaer", steuersatz: 700 },
      { behandlung: "kleinunternehmer", steuersatz: 0 },
    ] as const) {
      expect(bareinnahmePosting(angabe, 5_000, kontenrahmen).map((z) => z.account)).toContain(bareinnahmeKonto(kontenrahmen, angabe));
    }
  });

  it("richtet das Konto einer Steuerzahlung nach Jahr und Richtung; was Haben nicht bucht, hat keine Nummer", () => {
    const konto = (jahr: number, betrag: number) =>
      steuerzahlungKonto("SKR04", "gmbh", KALENDERJAHR, { art: "kst", jahr, posten: "steuer" }, { amount: betrag, bookingDate: "2026-06-10" });
    expect(new Set([konto(2026, -100), konto(2025, -100), konto(2025, 100)]).size).toBe(3);
    const ust = { art: "ust", jahr: 2026, posten: "steuer" } as const;
    expect(steuerzahlungKonto("SKR04", "gmbh", KALENDERJAHR, ust, { amount: -100, bookingDate: "2026-06-10" })).toBeNull();
  });

  it("nennt je Teil eines Darlehens das gebuchte Konto, Zinsen auf dem eigenen Zinskonto", () => {
    const darlehen = { geber: "bank", laufzeit: "bis5", zweck: "betrieb" } as const;
    const konten = darlehenTeile(darlehen, "SKR04");
    for (const teil of DARLEHEN_TEIL_KEYS) {
      expect(darlehenPosting(darlehen, teil, 100, "SKR04").map((z) => z.account)).toContain(konten[teil]);
    }
    const eigenes = darlehenTeile(darlehen, "SKR04", "7321");
    expect(eigenes).toEqual({ ...konten, zins: "7321" });
  });
});

import { type EbTransaction, enableBankingStatement, entryReferenceOf } from "@haben/import";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { BankError } from "./bank-error.ts";
import { abrufNachVertrag } from "./vertrag-abruf.ts";

/*
 * Bankreferenz aus Tag und laufender Nummer: Kommt am selben Tag eine Zahlung dazu, rücken die Nummern
 * weiter. Haben erkennt solche Umsätze am Inhalt. Jeder Test nimmt ein eigenes Konto.
 */

const TAG = "2026-10-29";
const zahlung = (nummer: number, amount: string, name: string, over: Partial<EbTransaction> = {}): EbTransaction => ({
  entry_reference: `${TAG}-${nummer}`,
  transaction_amount: { currency: "EUR", amount },
  credit_debit_indicator: "DBIT",
  status: "BOOK",
  booking_date: TAG,
  creditor: { name },
  creditor_account: { iban: "DE89370400440532013000" },
  remittance_information: [`Rechnung ${name}`],
  ...over,
});
/** Gültige deutsche IBAN mit Prüfziffer (ISO 13616) */
function iban(konto: number): string {
  const bban = `50010517${String(konto).padStart(10, "0")}`;
  const rest = [...`${bban}131400`].reduce((r, d) => (r * 10 + Number(d)) % 97, 0);
  return `DE${String(98 - rest).padStart(2, "0")}${bban}`;
}
const lastschrift = (nummer: number) => zahlung(nummer, "89.00", "Domains GmbH");
const eingang = (nummer: number) => zahlung(nummer, "20.00", "Kunde", { credit_debit_indicator: "CRDT", debtor: { name: "Kunde" } });

describe.skipIf(!testDatabaseUrl)("Bankreferenz aus Tag und laufender Nummer (Postgres)", () => {
  let importBatch: typeof import("./import-batch.ts");
  let konflikt: typeof import("./import-konflikt.ts");
  let db: typeof import("../../db/index.ts").db;
  let sql: postgres.Sql;
  let nr = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    importBatch = await import("./import-batch.ts");
    konflikt = await import("./import-konflikt.ts");
    ({ db } = await import("../../db/index.ts"));
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function neuesKonto() {
    const [konto] = await sql<{ id: string }[]>`insert into bank_accounts (name, iban) values (${`Konto ${++nr}`}, ${iban(nr)}) returning id`;
    return { id: konto!.id, hash: `hash-laufend-${nr}` };
  }
  type Konto = Awaited<ReturnType<typeof neuesKonto>>;

  function abruf(konto: Konto, transactions: EbTransaction[]) {
    const fenster = { transactions, balances: [], dateFrom: "2026-10-22", dateTo: "2026-10-31" };
    const fetchId = `laufend-${++nr}`;
    return abrufNachVertrag({
      identificationHash: konto.hash,
      ...fenster,
      now: new Date("2026-10-31T12:00:00Z"),
      fetchId,
      statement: enableBankingStatement({ account: { uid: "u" }, ...fenster }),
      source: { filename: `Abruf ${fetchId}`, sha256: fetchId },
    });
  }

  /** Wie vor der Änderung: Die laufende Nummer gilt als feste Kennung */
  function abrufFrueher(konto: Konto, transactions: EbTransaction[]) {
    const { fallbackEvents: _, ...input } = abruf(konto, transactions).input;
    const movements = input.batch.movements.map((m) => ({ ...m, sourceEventId: m.references!.providerReference! }));
    return { ...input, batch: { ...input.batch, movements }, eventOf: entryReferenceOf(transactions) };
  }

  type Lieferung = ReturnType<typeof abruf>["input"];
  const speichere = (konto: Konto, input: Lieferung) => db.transaction((t) => importBatch.storeBatch(t, input, konto.id));
  const betraege = async (konto: Konto) =>
    (await sql<{ amount: number }[]>`select amount from bank_transactions where bank_account_id = ${konto.id} order by amount`).map((u) => u.amount);

  /** Stand mit offenem Konflikt, wie ihn die frühere Fassung hinterließ */
  async function mitKonflikt() {
    const konto = await neuesKonto();
    await speichere(konto, abrufFrueher(konto, [lastschrift(0)]));
    const zweiter = abrufFrueher(konto, [eingang(0), lastschrift(1)]);
    const fehler = await speichere(konto, zweiter).then(
      () => null,
      (e: BankError) => e,
    );
    expect(fehler?.message).toContain("Konflikt mit schon übernommenen Umsätzen");
    await db.transaction((t) => konflikt.recordRefusedBatch(t, konto.id, zweiter, fehler!));
    const [offen] = await sql<{ id: string }[]>`select c.id from import_conflicts c join import_movements m on m.id = c.movement_id
      join import_sources s on s.id = m.source_id where s.bank_account_id = ${konto.id}`;
    return { konto, konfliktId: offen!.id };
  }

  it("legt nur die neue Zahlung an, wenn die Nummern am selben Tag weiterrücken", async () => {
    const konto = await neuesKonto();
    expect((await speichere(konto, abruf(konto, [lastschrift(0)]).input)).added).toBe(1);
    expect((await speichere(konto, abruf(konto, [eingang(0), lastschrift(1)]).input)).added).toBe(1);
    expect((await speichere(konto, abruf(konto, [zahlung(0, "7.00", "Dritte"), eingang(1), lastschrift(2)]).input)).added).toBe(1);
    expect((await speichere(konto, abruf(konto, [zahlung(0, "7.00", "Dritte"), eingang(1), lastschrift(2)]).input)).added).toBe(0);
    expect(await betraege(konto)).toEqual([-8900, -700, 2000]);
  });

  it("behält zwei gleiche Zahlungen am selben Tag, auch wenn die zweite erst später kommt, ohne Dublettenverdacht", async () => {
    const konto = await neuesKonto();
    await speichere(konto, abruf(konto, [lastschrift(0)]).input);
    expect((await speichere(konto, abruf(konto, [lastschrift(0), lastschrift(1)]).input)).added).toBe(1);
    expect((await speichere(konto, abruf(konto, [eingang(0), lastschrift(1), lastschrift(2)]).input)).added).toBe(1);
    expect(await betraege(konto)).toEqual([-8900, -8900, 2000]);
    expect(
      await sql`select r.id from bank_duplicate_reviews r join bank_transactions t on t.id = r.transaction_id where t.bank_account_id = ${konto.id}`,
    ).toEqual([]);
  });

  it("erkennt Umsätze wieder, die noch unter ihrer laufenden Nummer gespeichert sind", async () => {
    const konto = await neuesKonto();
    await speichere(konto, abrufFrueher(konto, [lastschrift(0)]));
    expect((await speichere(konto, abruf(konto, [eingang(0), lastschrift(1)]).input)).added).toBe(1);
    expect(await betraege(konto)).toEqual([-8900, 2000]);
  });

  it("zeigt einen offenen Konflikt aus einer laufenden Nummer nicht mehr; der nächste Abruf holt die neue Zahlung", async () => {
    const { konto, konfliktId } = await mitKonflikt();
    expect((await konflikt.openConflicts()).filter((k) => k.id === konfliktId)).toEqual([]);
    expect((await speichere(konto, abruf(konto, [eingang(0), lastschrift(1)]).input)).added).toBe(1);
    expect(await betraege(konto)).toEqual([-8900, 2000]);
  });

  it.each(["keep", "add"] as const)("hat nach einer schon getroffenen Entscheidung (%s) beide Zahlungen genau einmal", async (decision) => {
    const { konto, konfliktId } = await mitKonflikt();
    await konflikt.resolveConflict("test", { conflictId: konfliktId, decision });
    await speichere(konto, abruf(konto, [eingang(0), lastschrift(1)]).input);
    expect(await betraege(konto)).toEqual([-8900, 2000]);
  });

  /** Umsatz aus einer Datei, die nach der Bindung importiert wurde, mit anders geschriebenem Verwendungszweck */
  async function ausDatei(konto: Konto, amount: number) {
    const [datei] = await sql<{ id: string }[]>`insert into bank_imports (bank_account_id, filename, format, sha256, added, skipped)
      values (${konto.id}, 'auszug.csv', 'dkb-csv', ${`datei-${++nr}`}, 1, 0) returning id`;
    await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, currency, counterparty_name, purpose, dedup_hash)
      values (${konto.id}, ${datei!.id}, ${TAG}, ${amount}, 'EUR', 'Domains GmbH', 'Anders geschrieben', ${`datei-${nr}`})`;
  }

  it("legt einen Umsatz nicht noch einmal an, den eine Datei am selben Tag mit demselben Betrag schon hat", async () => {
    const konto = await neuesKonto();
    await speichere(konto, abruf(konto, []).input);
    await ausDatei(konto, -8900);
    expect((await speichere(konto, abruf(konto, [lastschrift(0)]).input)).added).toBe(0);
    expect((await speichere(konto, abruf(konto, [eingang(0), lastschrift(1)]).input)).added).toBe(1);
    // Eine zweite Zahlung über denselben Betrag steht nicht in der Datei
    expect((await speichere(konto, abruf(konto, [eingang(0), lastschrift(1), lastschrift(2)]).input)).added).toBe(1);
    expect(await betraege(konto)).toEqual([-8900, -8900, 2000]);
  });

  it("erkennt auch einen Dateiumsatz wieder, der früher mit einer laufenden Nummer verbunden wurde", async () => {
    const konto = await neuesKonto();
    await speichere(konto, abruf(konto, []).input);
    await ausDatei(konto, -8900);
    expect((await speichere(konto, abrufFrueher(konto, [lastschrift(0)]))).added).toBe(0);
    expect((await speichere(konto, abruf(konto, [eingang(0), lastschrift(1)]).input)).added).toBe(1);
    expect(await betraege(konto)).toEqual([-8900, 2000]);
  });

  it("meldet für eine laufende Nummer keine mehrfach vergebene Referenz", async () => {
    expect(abruf(await neuesKonto(), [eingang(0), lastschrift(1)]).hinweise).toEqual([]);
  });
});

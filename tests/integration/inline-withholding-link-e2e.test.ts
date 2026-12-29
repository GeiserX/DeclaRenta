import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { trading212Parser } from "../../src/parsers/trading212.js";
import { parseEtoroXlsx } from "../../src/parsers/etoro.js";
import { lightyearParser } from "../../src/parsers/lightyear.js";
import { scalableParser } from "../../src/parsers/scalable.js";
import { tradeRepublicParser } from "../../src/parsers/trade-republic.js";
import { freedom24Parser } from "../../src/parsers/freedom24.js";
import { createEmptyStatement, finalizeMergedStatement, mergeStatement } from "../../src/parsers/merge.js";
import { generateTaxReport } from "../../src/generators/report.js";
import type { Statement } from "../../src/types/broker.js";
import type { EcbRateMap } from "../../src/types/ecb.js";

// ===========================================================================
// Issue #496: preserve explicit parent-dividend link for inline withholding
// rows across all brokers whose exports carry the withholding on the dividend
// row itself (Trading 212, eToro, Lightyear, Scalable Capital, Trade Republic,
// Freedom24).
//
// Repro:
//   1. Same security pays an untaxed dividend on 2025-12-30, followed by a
//      taxed dividend on 2026-01-02 (within 7 days).
//   2. Without an explicit parent link, matchWithholdings() pairs the
//      2026-01-02 withholding with the 2025-12-30 dividend: the 2025 report
//      claims 2026's tax (understating 2025 tax), and the 2026 report gets 0
//      withholding in Casilla 0588 (overstating 2026 tax).
//   3. The same happens for ticker-only (blank ISIN) dividends within 7 days.
// ===========================================================================

function rates(): EcbRateMap {
  const m: EcbRateMap = new Map();
  const d = new Date("2025-12-15T00:00:00Z");
  while (d <= new Date("2026-02-01T00:00:00Z")) {
    m.set(d.toISOString().slice(0, 10), new Map([["GBP", "1.20"], ["USD", "0.90"]]));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return m;
}

function runReport(statements: Statement[], brokerName: string, year: number) {
  const target = createEmptyStatement();
  for (const s of statements) mergeStatement(target, s, brokerName);
  return generateTaxReport(finalizeMergedStatement(target), rates(), year);
}

const FR = "FR0000120693";
const US = "US0378331005";

const T212_HEADER =
  "Action,Time (UTC),ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),Withholding tax,Currency (Withholding tax)";

describe("issue #496 — inline withholding stays linked to its parent dividend", () => {
  describe("Trading 212", () => {
    it("cross-year: untaxed 2025-12-30 dividend does not steal 2026-01-02 inline 5 GBP withholding", () => {
      const csv = [
        T212_HEADER,
        `Dividend (Dividend),2025-12-30 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID1,10,1.00,GBP,1.00,,,10.00,"GBP",0.00,GBP`,
        `Dividend (Dividend),2026-01-02 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID2,10,1.50,GBP,1.00,,,15.00,"GBP",5.00,GBP`,
      ].join("\n");
      const stmt = trading212Parser.parse(csv);

      const r2025 = runReport([stmt], "Trading 212", 2025);
      expect(r2025.dividends.entries).toHaveLength(1);
      expect(r2025.dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("0.00");
      expect(r2025.doubleTaxation.deduction.toFixed(2)).toBe("0.00");

      const r2026 = runReport([stmt], "Trading 212", 2026);
      expect(r2026.dividends.entries).toHaveLength(1);
      // 20 GBP gross x 1.20 = 24.00 EUR; 5 GBP withheld x 1.20 = 6.00 EUR.
      expect(r2026.dividends.grossIncome.toFixed(2)).toBe("24.00");
      expect(r2026.dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("6.00");
      expect(r2026.doubleTaxation.byCountry["FR"]!.taxPaid.toFixed(2)).toBe("6.00");
    });

    it("ticker-only (blank ISIN) same-currency dividends within 7 days: earlier untaxed does not steal later withholding", () => {
      const csv = [
        T212_HEADER,
        `Dividend (Dividend),2026-01-02 14:00:00+00:00,,RI,"Pernod Ricard",,ID1,10,1.00,EUR,1.00,,,10.00,"EUR",0.00,EUR`,
        `Dividend (Dividend),2026-01-05 14:00:00+00:00,,RI,"Pernod Ricard",,ID2,10,1.50,EUR,1.00,,,15.00,"EUR",5.00,EUR`,
      ].join("\n");
      const r = runReport([trading212Parser.parse(csv)], "Trading 212", 2026);
      expect(r.dividends.entries.map((e) => [e.payDate, e.grossAmountEur.toFixed(2), e.withholdingTaxEur.toFixed(2)])).toEqual([
        ["2026-01-02", "10.00", "0.00"],
        ["2026-01-05", "20.00", "5.00"],
      ]);
    });

    it("hybrid export: inline withholding stays linked while separate Dividend (Dividend tax) row pairs with the other dividend regardless of order", () => {
      const csv = [
        T212_HEADER,
        // Earlier untaxed dividend + later dividend with duplicate separate tax row
        `Dividend (Dividend),2025-12-30 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID1,10,1.00,EUR,1.00,,,10.00,"EUR",0.00,EUR`,
        `Dividend (Dividend),2026-01-02 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID2,10,1.50,EUR,1.00,,,15.00,"EUR",5.00,EUR`,
        `Dividend (Dividend tax),2026-01-02 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID3,,,,,,,-5.00,"EUR",,`,
      ].join("\n");
      const stmt = trading212Parser.parse(csv);
      expect(runReport([stmt], "Trading 212", 2025).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("0.00");
      expect(runReport([stmt], "Trading 212", 2026).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("5.00");
    });

    it("hybrid same-day export: unlinked separate-tax dividend listed first does not steal inline-tax dividend's withholding", () => {
      const csv = [
        T212_HEADER,
        `Dividend (Dividend),2026-01-05 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID1,10,2.00,EUR,1.00,,,20.00,"EUR",,`,
        `Dividend (Dividend),2026-01-05 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID2,10,1.20,EUR,1.00,,,12.00,"EUR",3.00,EUR`,
        `Dividend (Dividend tax),2026-01-05 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID3,,,,,,,-5.00,"EUR",,`,
      ].join("\n");
      const r = runReport([trading212Parser.parse(csv)], "Trading 212", 2026);
      expect(r.dividends.entries.map((e) => [e.grossAmountEur.toFixed(2), e.withholdingTaxEur.toFixed(2)])).toEqual([
        ["20.00", "5.00"],
        ["15.00", "3.00"],
      ]);
    });

    it("hybrid export with separate tax row appearing before the dividend row still links to the right dividend", () => {
      const csv = [
        T212_HEADER,
        `Dividend (Dividend tax),2026-01-02 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID3,,,,,,,-5.00,"EUR",,`,
        `Dividend (Dividend),2025-12-30 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID1,10,1.00,EUR,1.00,,,10.00,"EUR",0.00,EUR`,
        `Dividend (Dividend),2026-01-02 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID2,10,1.50,EUR,1.00,,,15.00,"EUR",5.00,EUR`,
      ].join("\n");
      const stmt = trading212Parser.parse(csv);
      expect(runReport([stmt], "Trading 212", 2025).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("0.00");
      expect(runReport([stmt], "Trading 212", 2026).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("5.00");
    });

    it("duplicate ID column values in a single CSV are disambiguated so inline withholding still attaches to its own row", () => {
      const csv = [
        T212_HEADER,
        `Dividend (Dividend),2025-12-30 14:00:00+00:00,${FR},RI,"Pernod Ricard",,DUP,10,1.00,EUR,1.00,,,10.00,"EUR",0.00,EUR`,
        `Dividend (Dividend),2026-01-02 14:00:00+00:00,${FR},RI,"Pernod Ricard",,DUP,10,1.50,EUR,1.00,,,15.00,"EUR",5.00,EUR`,
      ].join("\n");
      const stmt = trading212Parser.parse(csv);
      expect(runReport([stmt], "Trading 212", 2025).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("0.00");
      expect(runReport([stmt], "Trading 212", 2026).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("5.00");
    });
  });

  describe("eToro", () => {
    function buildEtoro(divRows: string[][]): Uint8Array {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        ["Date of Payment", "Instrument Name", "Net Dividend Received (USD)", "Withholding Tax Amount (USD)", "ISIN"],
        ...divRows,
      ]);
      XLSX.utils.book_append_sheet(wb, ws, "Dividends");
      const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Uint8Array;
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }

    it("cross-year: untaxed 2025-12-30 dividend does not steal 2026-01-02 withholding", async () => {
      const buf = buildEtoro([
        ["30/12/2025", "AAPL", "10.00", "0.00", US],
        ["02/01/2026", "AAPL", "15.00", "5.00", US],
      ]);
      const stmt = await parseEtoroXlsx(buf);
      expect(runReport([stmt], "eToro", 2025).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("0.00");
      const r2026 = runReport([stmt], "eToro", 2026);
      // 5 USD x 0.90 = 4.50 EUR
      expect(r2026.dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("4.50");
    });

    it("merged two-file exports with identical row indices do not collide on dividendTransactionID", async () => {
      // Both files have row index 1 on the same day and instrument, so raw row-based IDs collide.
      const file1 = await parseEtoroXlsx(buildEtoro([["02/01/2026", "AAPL", "10.00", "0.00", US]]));
      const file2 = await parseEtoroXlsx(buildEtoro([["02/01/2026", "AAPL", "15.00", "5.00", US]]));
      const r = runReport([file1, file2], "eToro", 2026);
      expect(r.dividends.entries.map((e) => [e.grossAmountEur.toFixed(2), e.withholdingTaxEur.toFixed(2)])).toEqual([
        ["9.00", "0.00"],
        ["18.00", "4.50"],
      ]);
    });
  });

  describe("Lightyear", () => {
    const LY_HEADER = "Date,Reference,Ticker,ISIN,Type,Quantity,CCY,Price/share,Gross Amount,FX Rate,Fee,Net Amt.,Tax Amt.";

    it("cross-year: untaxed 2025-12-30 dividend does not steal 2026-01-02 withholding", () => {
      const csv = [
        LY_HEADER,
        `30/12/2025 06:00:00,DD-1,AAPL,${US},Dividend,,USD,,10.00,,,10.00,0.00`,
        `02/01/2026 06:00:00,DD-2,AAPL,${US},Dividend,,USD,,20.00,,,15.00,5.00`,
      ].join("\n");
      const stmt = lightyearParser.parse(csv);
      expect(runReport([stmt], "Lightyear", 2025).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("0.00");
      expect(runReport([stmt], "Lightyear", 2026).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("4.50");
    });

    it("inline refund row stays unlinked and reduces an earlier dividend's linked withholding", () => {
      const csv = [
        LY_HEADER,
        `02/01/2026 06:00:00,DD-1,AAPL,${US},Dividend,,USD,,20.00,,,15.00,5.00`,
        `05/01/2026 06:00:00,DD-2,AAPL,${US},Dividend,,USD,,0.00,,,2.00,-2.00`,
      ].join("\n");
      const r = runReport([lightyearParser.parse(csv)], "Lightyear", 2026);
      // Net withholding = 5.00 - 2.00 = 3.00 USD x 0.90 = 2.70 EUR.
      expect(r.dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("2.70");
    });
  });

  describe("Scalable Capital", () => {
    const SC_HEADER = "date;time;status;reference;description;assetType;type;isin;shares;price;amount;fee;tax;currency";

    it("cross-year: untaxed 2025-12-30 distribution does not steal 2026-01-02 withholding", () => {
      const csv = [
        SC_HEADER,
        `2025-12-30;09:00;Executed;REF1;Apple;Security;Dividend;${US};0;0;10,00;0;0;EUR`,
        `2026-01-02;09:00;Executed;REF2;Apple;Security;Dividend;${US};0;0;20,00;0;-5,00;EUR`,
      ].join("\n");
      const stmt = scalableParser.parse(csv);
      expect(runReport([stmt], "Scalable Capital", 2025).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("0.00");
      expect(runReport([stmt], "Scalable Capital", 2026).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("5.00");
    });

    it("reversal dividend's refund stays unlinked and nets out the earlier linked withholding", () => {
      const csv = [
        SC_HEADER,
        `2026-01-02;09:00;Executed;REF1;Apple;Security;Dividend;${US};0;0;20,00;0;-5,00;EUR`,
        `2026-01-05;09:00;Executed;REF2;Apple;Security;Dividend;${US};0;0;-20,00;0;5,00;EUR`,
      ].join("\n");
      const r = runReport([scalableParser.parse(csv)], "Scalable Capital", 2026);
      expect(r.dividends.grossIncome.toFixed(2)).toBe("0.00");
      expect(r.doubleTaxation.deduction.toFixed(2)).toBe("0.00");
    });

    it("same-day reversal + rebooking with a sibling sharing the reversed tax amount retains both surviving withholdings", () => {
      const csv = [
        SC_HEADER,
        `2026-01-02;09:00;Executed;REF1;Apple;Security;Dividend;${US};0;0;100,00;0;-15,00;EUR`,
        `2026-01-02;09:01;Executed;REF2;Apple;Security;Dividend;${US};0;0;-100,00;0;15,00;EUR`,
        `2026-01-02;09:02;Executed;REF3;Apple;Security;Dividend;${US};0;0;100,00;0;-20,00;EUR`,
        `2026-01-02;09:03;Executed;REF4;Apple;Security;Dividend;${US};0;0;50,00;0;-15,00;EUR`,
      ].join("\n");
      const r = runReport([scalableParser.parse(csv)], "Scalable Capital", 2026);
      expect(r.dividends.grossIncome.toFixed(2)).toBe("150.00");
      expect(r.dividends.entries.map((e) => [e.grossAmountEur.toFixed(2), e.withholdingTaxEur.toFixed(2)])).toEqual([
        ["100.00", "20.00"],
        ["50.00", "15.00"],
      ]);
    });

    it("two same-day rebooked dividend groups coordinate across withholding groups in both orders", () => {
      const rowsA = [
        `2026-01-02;09:00;Executed;REF1;Apple;Security;Dividend;${US};0;0;100,00;0;-15,00;EUR`,
        `2026-01-02;09:01;Executed;REF2;Apple;Security;Dividend;${US};0;0;100,00;0;-20,00;EUR`,
        `2026-01-02;09:02;Executed;REF3;Apple;Security;Dividend;${US};0;0;-100,00;0;15,00;EUR`,
        `2026-01-02;09:03;Executed;REF4;Apple;Security;Dividend;${US};0;0;50,00;0;-15,00;EUR`,
        `2026-01-02;09:04;Executed;REF5;Apple;Security;Dividend;${US};0;0;50,00;0;-30,00;EUR`,
        `2026-01-02;09:05;Executed;REF6;Apple;Security;Dividend;${US};0;0;-50,00;0;30,00;EUR`,
        `2026-01-02;09:06;Executed;REF7;Apple;Security;Dividend;${US};0;0;70,00;0;-30,00;EUR`,
      ];
      const rowsB = [rowsA[4]!, rowsA[5]!, rowsA[3]!, rowsA[6]!, rowsA[0]!, rowsA[1]!, rowsA[2]!];
      for (const rows of [rowsA, rowsB]) {
        const r = runReport([scalableParser.parse([SC_HEADER, ...rows].join("\n"))], "Scalable Capital", 2026);
        expect(r.dividends.grossIncome.toFixed(2)).toBe("220.00");
        const wht = r.dividends.entries.reduce((s, e) => s + Number(e.withholdingTaxEur.toString()), 0);
        expect(wht).toBe(65);
      }
    });
  });

  describe("Trade Republic", () => {
    const TR_HEADER =
      '"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description","transaction_id","counterparty_name","counterparty_iban","payment_reference","mcc_code"';

    it("cross-year: untaxed 2025-12-30 dividend does not steal 2026-01-02 withholding (including cross-currency USD/EUR)", () => {
      const csv = [
        TR_HEADER,
        `"2025-12-30T10:00:00Z","2025-12-30","securities","CASH","DIVIDEND","STOCK","Apple","${US}","","","0","0","0","EUR","10.00","USD","0.90","Div","tr-1","","","",""`,
        `"2026-01-02T10:00:00Z","2026-01-02","securities","CASH","DIVIDEND","STOCK","Apple","${US}","","","0","0","-3.00","EUR","20.00","USD","0.90","Div","tr-2","","","",""`,
      ].join("\n");
      const stmt = tradeRepublicParser.parse(csv);
      expect(runReport([stmt], "Trade Republic", 2025).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("0.00");
      expect(runReport([stmt], "Trade Republic", 2026).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("3.00");
    });
  });

  describe("Freedom24", () => {
    it("cross-year: untaxed 2025-12-30 dividend does not steal 2026-01-02 withholding", () => {
      const json = JSON.stringify({
        report: {
          trades: { detailed: [] },
          corporate_actions: {
            detailed: [
              { date: "2025-12-30 00:00:00", ticker: "AAPL.US", isin: US, type_id: "dividend", amount: "10.00", tax_amount: "0.00", curr_c: "USD" },
              { date: "2026-01-02 00:00:00", ticker: "AAPL.US", isin: US, type_id: "dividend", amount: "20.00", tax_amount: "-5.00", curr_c: "USD" },
            ],
          },
        },
      });
      const stmt = freedom24Parser.parse(json);
      expect(runReport([stmt], "Freedom24", 2025).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("0.00");
      expect(runReport([stmt], "Freedom24", 2026).dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("4.50");
    });
  });

  describe("excluded out-of-range dividend next to valid linked sibling", () => {
    it("excludes only the out-of-range dividend's inline withholding and keeps the sibling's inline withholding", () => {
      const csv = [
        T212_HEADER,
        `Dividend (Dividend),2026-01-02 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID1,10,1e22,EUR,1.00,,,1e23,"EUR",5.00,EUR`,
        `Dividend (Dividend),2026-01-05 14:00:00+00:00,${FR},RI,"Pernod Ricard",,ID2,10,1.50,EUR,1.00,,,15.00,"EUR",3.00,EUR`,
      ].join("\n");
      const r = runReport([trading212Parser.parse(csv)], "Trading 212", 2026);
      expect(r.dividends.entries).toHaveLength(1);
      expect(r.dividends.entries[0]!.payDate).toBe("2026-01-05");
      expect(r.dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("3.00");
      expect(r.messages.some((m) => m.id === "report.withholding_of_excluded_dividend")).toBe(true);
    });
  });
});

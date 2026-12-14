import { describe, it, expect } from "vitest";
import { trading212Parser } from "../../src/parsers/trading212.js";
import { createEmptyStatement, finalizeMergedStatement, mergeStatement } from "../../src/parsers/merge.js";
import { generateTaxReport } from "../../src/generators/report.js";
import type { Statement } from "../../src/types/broker.js";
import type { EcbRateMap } from "../../src/types/ecb.js";

// ===========================================================================
// Trading 212's newer export writes a dividend's withholding in its own
// "Withholding tax" column, in the instrument's currency, while Total is the
// gross in the account currency (GBP here): 10 shares x 2.00 EUR = 20 EUR
// gross at 0.85 shows Total 17.00 GBP with 5.00 EUR withheld, where the net
// would be 12.75 GBP. The parser used to ignore the column, so box 0588 lost
// every foreign withholding of a GBP account.
// Rates are EUR per unit, built in memory: GBP 1.20, USD 0.90.
// ===========================================================================

function rates(): EcbRateMap {
  const m: EcbRateMap = new Map();
  const d = new Date("2025-12-15T00:00:00Z");
  while (d <= new Date("2027-01-31T00:00:00Z")) {
    m.set(d.toISOString().slice(0, 10), new Map([["GBP", "1.20"], ["USD", "0.90"]]));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return m;
}

const HEADER =
  "Action,Time (UTC),ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),Withholding tax,Currency (Withholding tax),Stamp duty,Currency (Stamp duty),Stamp duty reserve tax,Currency (Stamp duty reserve tax),Currency conversion fee,Currency (Currency conversion fee),French transaction tax,Currency (French transaction tax)";

const FR = "FR0000120693";
const US = "US29452E1010";
const UK = "GB0002875804";

// 10 shares x 2.00 EUR = 20 EUR gross, 5.00 EUR withheld; Total 17.00 GBP.
const frDiv = (wh = "5.00", whCcy = "EUR", total = "17.00") =>
  `Dividend (Dividend),2026-07-24 14:00:00+00:00,${FR},RI,"Pernod Ricard",,,10,2.000000,EUR,0.85000000,,,${total},"GBP",${wh},${whCcy},,,,,,,,`;
// 100 shares x 0.50 USD = 50 USD gross, 7.50 USD withheld; Total 37.50 GBP.
const usDiv = `Dividend (Dividend),2026-11-30 15:00:00+00:00,${US},EQH,"Equitable",,,100,0.500000,USD,0.75000000,,,37.50,"GBP",7.50,USD,,,,,,,,`;
// A UK dividend: Trading 212 writes 0.00 GBX withheld.
const ukDiv = `Dividend (Dividend),2026-05-07 15:00:00+00:00,${UK},BATS,"British American Tobacco",,,10,61.260000,GBX,0.01000000,,,6.13,"GBP",0.00,GBX,,,,,,,,`;

const parse = (...rows: string[]) => trading212Parser.parse([HEADER, ...rows].join("\n"));
const withholdings = (s: Statement) => s.cashTransactions.filter((c) => c.type === "Withholding Tax");

function report(s: Statement) {
  const target = createEmptyStatement();
  mergeStatement(target, s, "Trading 212");
  return generateTaxReport(finalizeMergedStatement(target), rates(), 2026);
}

describe("Trading 212 'Withholding tax' column", () => {
  it("books the column as a withholding in its own currency, Total as the gross", () => {
    const s = parse(frDiv(), usDiv, ukDiv);
    expect(s.cashTransactions.filter((c) => c.type === "Dividends").map((c) => [c.symbol, c.amount, c.currency])).toEqual([
      ["RI", "17", "GBP"], ["EQH", "37.5", "GBP"], ["BATS", "6.13", "GBP"],
    ]);
    expect(withholdings(s).map((c) => [c.symbol, c.isin, c.amount, c.currency, c.dateTime])).toEqual([
      ["RI", FR, "-5", "EUR", "20260724"],
      ["EQH", US, "-7.5", "USD", "20261130"],
    ]);
  });

  it("credits the withholdings in 0588: 0029 at the GBP gross, the tax at its own currency", () => {
    const r = report(parse(frDiv(), usDiv, ukDiv));
    // 0029 = (17.00 + 37.50 + 6.13) x 1.20 = 72.756.
    expect(r.dividends.grossIncome.toFixed(2)).toBe("72.76");
    // FR: 5.00 EUR. US: 7.50 USD x 0.90 = 6.75 EUR.
    expect(r.doubleTaxation.byCountry["FR"]!.taxPaid.toFixed(2)).toBe("5.00");
    expect(r.doubleTaxation.byCountry["US"]!.taxPaid.toFixed(2)).toBe("6.75");
    expect(r.doubleTaxation.deduction.greaterThan(0)).toBe(true);
  });

  it("controls: no column, an empty or a zero cell book no withholding", () => {
    const noColumn = trading212Parser.parse([
      "Action,Time (UTC),ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total)",
      `Dividend (Dividend),2026-07-24 14:00:00+00:00,${FR},RI,"Pernod Ricard",,,10,2.000000,EUR,0.85000000,,,17.00,"GBP"`,
    ].join("\n"));
    expect(withholdings(noColumn)).toEqual([]);
    expect(withholdings(parse(frDiv("", "")))).toEqual([]);
    expect(withholdings(parse(frDiv("0.00", "EUR"), frDiv("-0.00", "GBX")))).toEqual([]);
  });

  it("reads a GBX cell in pounds and a negative cell as a refund", () => {
    expect(withholdings(parse(frDiv("150", "GBX"))).map((c) => [c.amount, c.currency])).toEqual([["-1.5", "GBP"]]);
    expect(withholdings(parse(frDiv("-1.00", "EUR"))).map((c) => c.amount)).toEqual(["1"]);
  });

  it("names a cell it cannot read and books the dividend with no withholding", () => {
    for (const [wh, ccy, named] of [["abc", "EUR", 'Withholding tax: "abc"'], ["5.00", "", 'Currency (Withholding tax): ""']] as const) {
      const s = parse(frDiv(wh, ccy));
      expect(withholdings(s)).toEqual([]);
      expect(s.cashTransactions.filter((c) => c.type === "Dividends")).toHaveLength(1);
      expect(s.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable")?.context?.rows).toContain(named);
    }
  });

  it("does not book the withholding of a dividend whose Total cannot be read", () => {
    const s = parse(frDiv("5.00", "EUR", "abc"));
    expect(s.cashTransactions).toEqual([]);
    expect(s.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable")?.context?.rows).toContain("-5 EUR");
  });
});

describe("Trading 212 'Stamp duty' column", () => {
  it("adds UK stamp duty to the cost of a buy", () => {
    const s = parse(
      `Market buy,2026-07-06 09:00:00+00:00,GB0002875804,BATS,"British American Tobacco",,EOF1,10.0000000000,4000.0000000000,GBX,100.00000000,,,402.00,"GBP",,,2.00,"GBP",,,,,,`,
    );
    expect(s.trades[0]!.taxes).toBe("-2");
  });
});

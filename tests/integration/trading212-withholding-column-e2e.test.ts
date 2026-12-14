import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { trading212Parser } from "../../src/parsers/trading212.js";
import { createEmptyStatement, finalizeMergedStatement, mergeStatement } from "../../src/parsers/merge.js";
import { generateTaxReport } from "../../src/generators/report.js";
import { FxFifoEngine } from "../../src/engine/fx-fifo.js";
import type { Statement } from "../../src/types/broker.js";
import type { EcbRateMap } from "../../src/types/ecb.js";

// ===========================================================================
// Trading 212's newer export writes a dividend's withholding in its own
// "Withholding tax" column, in the instrument's currency, while BOTH
// "Price / share" and "Total" are NET of that withholding:
// - 10 shares x 1.50 EUR net (2.00 EUR gross - 25% = 5.00 EUR withheld)
//   shows Price / share = 1.50 EUR, Total = 12.75 GBP at 0.85, Withholding tax = 5.00 EUR.
// The parser grosses up the dividend (shares x Price / share + withholding in
// the instrument's currency, or Total + withholding when same currency) so
// Casilla 0029 receives the gross income and Casilla 0588 credits the tax.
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

// 10 shares x 1.50 EUR net = 15.00 EUR net, 5.00 EUR withheld -> 20.00 EUR gross; Total 12.75 GBP at 0.85.
const frDiv = (
  wh = "5.00",
  whCcy = "EUR",
  total = "12.75",
  opts: { isin?: string; ticker?: string; time?: string; shares?: string; price?: string; priceCcy?: string; totalCcy?: string } = {},
) => {
  const isin = opts.isin ?? FR;
  const ticker = opts.ticker ?? "RI";
  const time = opts.time ?? "2026-07-24 14:00:00+00:00";
  const shares = opts.shares ?? "10";
  const price = opts.price ?? "1.500000";
  const priceCcy = opts.priceCcy ?? "EUR";
  const totalCcy = opts.totalCcy ?? "GBP";
  return `Dividend (Dividend),${time},${isin},${ticker},"Pernod Ricard",,,${shares},${price},${priceCcy},0.85000000,,,${total},"${totalCcy}",${wh},${whCcy},,,,,,,,`;
};

// 100 shares x 0.425 USD net = 42.50 USD net, 7.50 USD withheld -> 50.00 USD gross; Total 31.88 GBP at 0.75.
const usDiv = `Dividend (Dividend),2026-11-30 15:00:00+00:00,${US},EQH,"Equitable",,,100,0.425000,USD,0.75000000,,,31.88,"GBP",7.50,USD,,,,,,,,`;
// A UK dividend: Trading 212 writes 0.00 GBX withheld (no gross-up needed).
const ukDiv = `Dividend (Dividend),2026-05-07 15:00:00+00:00,${UK},BATS,"British American Tobacco",,,10,61.260000,GBX,0.01000000,,,6.13,"GBP",0.00,GBX,,,,,,,,`;

const parse = (...rows: string[]) => trading212Parser.parse([HEADER, ...rows].join("\n"));
const dividends = (s: Statement) => s.cashTransactions.filter((c) => c.type === "Dividends");
const withholdings = (s: Statement) => s.cashTransactions.filter((c) => c.type === "Withholding Tax");

function report(s: Statement) {
  const target = createEmptyStatement();
  mergeStatement(target, s, "Trading 212");
  return generateTaxReport(finalizeMergedStatement(target), rates(), 2026);
}

describe("Trading 212 'Withholding tax' column", () => {
  it("grosses up cross-currency dividends in the instrument currency and books withholding in the same currency", () => {
    const s = parse(frDiv(), usDiv, ukDiv);
    expect(dividends(s).map((c) => [c.symbol, c.amount, c.currency])).toEqual([
      ["RI", "20", "EUR"],
      ["EQH", "50", "USD"],
      ["BATS", "6.13", "GBP"],
    ]);
    expect(withholdings(s).map((c) => [c.symbol, c.isin, c.amount, c.currency, c.dateTime])).toEqual([
      ["RI", FR, "-5", "EUR", "20260724"],
      ["EQH", US, "-7.5", "USD", "20261130"],
    ]);
  });

  it("credits the withholdings in 0588 with grossed-up 0029 income at ECB rates", () => {
    const r = report(parse(frDiv(), usDiv, ukDiv));
    // 0029 = 20.00 EUR + (50.00 USD x 0.90 = 45.00 EUR) + (6.13 GBP x 1.20 = 7.356 EUR) = 72.356 EUR.
    expect(r.dividends.grossIncome.toFixed(2)).toBe("72.36");
    // FR: 5.00 EUR. US: 7.50 USD x 0.90 = 6.75 EUR.
    expect(r.doubleTaxation.byCountry["FR"]!.taxPaid.toFixed(2)).toBe("5.00");
    expect(r.doubleTaxation.byCountry["US"]!.taxPaid.toFixed(2)).toBe("6.75");
    expect(r.doubleTaxation.deduction.greaterThan(0)).toBe(true);
  });

  it("grosses up same-currency dividends directly from Total + Withholding tax", () => {
    const s = parse(frDiv("5.00", "EUR", "15.00", { totalCcy: "EUR" }));
    expect(dividends(s).map((c) => [c.symbol, c.amount, c.currency])).toEqual([["RI", "20", "EUR"]]);
    expect(withholdings(s).map((c) => [c.symbol, c.amount, c.currency])).toEqual([["RI", "-5", "EUR"]]);
  });

  it("matches cross-currency withholding for ticker-only dividends without an ISIN", () => {
    const s = parse(frDiv("5.00", "EUR", "12.75", { isin: "" }));
    expect(dividends(s).map((c) => [c.symbol, c.isin, c.amount, c.currency])).toEqual([["RI", "", "20", "EUR"]]);
    expect(withholdings(s).map((c) => [c.symbol, c.isin, c.amount, c.currency])).toEqual([["RI", "", "-5", "EUR"]]);
    const r = report(s);
    expect(r.dividends.grossIncome.toFixed(2)).toBe("20.00");
    expect(r.dividends.entries[0]!.withholdingTaxEur.toFixed(2)).toBe("5.00");
  });

  it("does not book un-grossed withholding when cross-currency native net cannot be computed", () => {
    const cases = [
      // Missing shares
      { row: frDiv("5.00", "EUR", "12.75", { shares: "" }), expectedCell: 'No. of shares: ""' },
      // Zero shares
      { row: frDiv("5.00", "EUR", "12.75", { shares: "0" }), expectedCell: 'No. of shares: "0"' },
      // Zero price
      { row: frDiv("5.00", "EUR", "12.75", { price: "0" }), expectedCell: 'Price / share: "0"' },
      // Mismatched withholding vs price currency
      { row: frDiv("5.00", "USD", "12.75", { priceCcy: "EUR" }), expectedCell: 'Currency (Price / share): "EUR"' },
      // Missing Currency (Price / share)
      { row: frDiv("5.00", "EUR", "12.75", { priceCcy: "" }), expectedCell: 'Currency (Price / share): ""' },
    ];
    for (const { row, expectedCell } of cases) {
      const s = parse(row);
      expect(dividends(s).map((c) => [c.amount, c.currency])).toEqual([["12.75", "GBP"]]);
      expect(withholdings(s)).toEqual([]);
      const msg = s.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable");
      expect(msg?.context?.rows).toContain('Withholding tax: "5.00"');
      expect(msg?.context?.rows).toContain(expectedCell);
    }
  });

  it("controls: no column, an empty or a zero cell book no withholding and keep Total as-is", () => {
    const noColumn = trading212Parser.parse([
      "Action,Time (UTC),ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total)",
      `Dividend (Dividend),2026-07-24 14:00:00+00:00,${FR},RI,"Pernod Ricard",,,10,2.000000,EUR,0.85000000,,,17.00,"GBP"`,
    ].join("\n"));
    expect(withholdings(noColumn)).toEqual([]);
    expect(dividends(noColumn).map((c) => [c.amount, c.currency])).toEqual([["17", "GBP"]]);
    expect(withholdings(parse(frDiv("", "")))).toEqual([]);
    expect(withholdings(parse(frDiv("0.00", "EUR"), frDiv("-0.00", "GBX")))).toEqual([]);
  });

  it("reads GBX withholding in pounds (same-currency and cross-currency) and negative withholding as a non-grossed refund", () => {
    // Same-currency GBP account + GBX withholding: 12.75 + 1.50 = 14.25 GBP.
    const sameGbx = parse(frDiv("150", "GBX", "12.75", { totalCcy: "GBP" }));
    expect(dividends(sameGbx).map((c) => [c.amount, c.currency])).toEqual([["14.25", "GBP"]]);
    expect(withholdings(sameGbx).map((c) => [c.amount, c.currency])).toEqual([["-1.5", "GBP"]]);

    // Cross-currency EUR account + GBX Price/share (10 x 60 GBX = 6 GBP net) + 150 GBX (1.5 GBP) -> 7.5 GBP gross.
    const crossGbx = parse(frDiv("150", "GBX", "7.00", { shares: "10", price: "60", priceCcy: "GBX", totalCcy: "EUR" }));
    expect(dividends(crossGbx).map((c) => [c.amount, c.currency])).toEqual([["7.5", "GBP"]]);
    expect(withholdings(crossGbx).map((c) => [c.amount, c.currency])).toEqual([["-1.5", "GBP"]]);

    // Negative withholding (refund): does NOT gross up Total, books positive Withholding Tax.
    const refund = parse(frDiv("-1.00", "EUR", "12.75"));
    expect(dividends(refund).map((c) => [c.amount, c.currency])).toEqual([["12.75", "GBP"]]);
    expect(withholdings(refund).map((c) => [c.amount, c.currency])).toEqual([["1", "EUR"]]);
  });

  it("names a cell it cannot read and books the dividend with no withholding", () => {
    for (const [wh, ccy, named] of [["abc", "EUR", 'Withholding tax: "abc"'], ["5.00", "", 'Currency (Withholding tax): ""']] as const) {
      const s = parse(frDiv(wh, ccy));
      expect(withholdings(s)).toEqual([]);
      expect(dividends(s)).toHaveLength(1);
      expect(s.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable")?.context?.rows).toContain(named);
    }
  });

  it("does not book the withholding of a dividend whose Total cannot be read", () => {
    const s = parse(frDiv("5.00", "EUR", "abc"));
    expect(s.cashTransactions).toEqual([]);
    expect(s.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable")?.context?.rows).toContain("-5 EUR");
  });

  it("preserves a valid same-day sibling dividend's inline withholding when another dividend's Total is unreadable", () => {
    const badRow = frDiv("5.00", "EUR", "abc");
    const goodRow = frDiv("3.00", "EUR", "10.00", { shares: "10", price: "1.200000" });
    const s = parse(badRow, goodRow);
    // Valid dividend keeps its grossed-up 15 EUR and -3 EUR withholding.
    expect(dividends(s).map((c) => [c.symbol, c.amount, c.currency])).toEqual([["RI", "15", "EUR"]]);
    expect(withholdings(s).map((c) => [c.symbol, c.amount, c.currency])).toEqual([["RI", "-3", "EUR"]]);
    // Unreadable dividend names only its own -5 EUR withholding, not the sibling's -3 EUR.
    const rows = s.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable")?.context?.rows ?? "";
    expect(rows).toContain("-5 EUR");
    expect(rows).not.toContain("-3 EUR");
  });

  it("does not leak orphan refunds, dangling hyphens, duplicate warnings, or spurious undated warnings on rejected rows", () => {
    // 1. Unidentified dividend with negative withholding (refund): no orphan cashTransaction, clean text.
    const anonRefund = parse(frDiv("-2.00", "EUR", "12.75", { isin: "", ticker: "" }));
    expect(anonRefund.cashTransactions).toEqual([]);
    const anonRefundMsg = anonRefund.parserMessages?.find((m) => m.id === "parser.cash_row_unidentified")?.context?.rows ?? "";
    expect(anonRefundMsg).toContain("Withholding tax 2 EUR");
    expect(anonRefundMsg).not.toContain("Withholding tax - ");

    // 2. Unidentified dividend with positive withholding: no dangling hyphen.
    const anonTax = parse(frDiv("5.00", "EUR", "12.75", { isin: "", ticker: "" }));
    expect(anonTax.cashTransactions).toEqual([]);
    const anonTaxMsg = anonTax.parserMessages?.find((m) => m.id === "parser.cash_row_unidentified")?.context?.rows ?? "";
    expect(anonTaxMsg).toContain("Withholding tax -5 EUR");
    expect(anonTaxMsg).not.toContain("Withholding tax - ");

    // 3. Rejected dividend (unreadable Total) that also has an unreadable date: no spurious cash_row_undated.
    const badTotalBadDate = parse(frDiv("5.00", "EUR", "abc", { time: "not-a-date" }));
    expect(badTotalBadDate.cashTransactions).toEqual([]);
    expect(badTotalBadDate.parserMessages?.find((m) => m.id === "parser.cash_row_undated")).toBeUndefined();
    expect(badTotalBadDate.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable")?.context?.count).toBe("1");

    // 4. Both Total and Withholding tax unreadable on one row: single unreadableIncome entry naming both cells.
    const bothBad = parse(frDiv("xyz", "EUR", "abc"));
    expect(bothBad.cashTransactions).toEqual([]);
    const bothBadMsg = bothBad.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable");
    expect(bothBadMsg?.context?.count).toBe("1");
    expect(bothBadMsg?.context?.rows).toContain('Total: "abc"');
    expect(bothBadMsg?.context?.rows).toContain('Withholding tax: "xyz"');

    // 5. Undated valid dividend with inline withholding: single undated cash warning with withholding in parentheses.
    const undatedValid = parse(frDiv("5.00", "EUR", "12.75", { time: "not-a-date" }));
    expect(undatedValid.cashTransactions).toEqual([]);
    const undatedMsg = undatedValid.parserMessages?.find((m) => m.id === "parser.cash_row_undated");
    expect(undatedMsg?.context?.count).toBe("1");
    expect(undatedMsg?.context?.rows).toContain("-5 EUR");
  });

  it("handles Withholding tax on zero-Total dividend rows (refund, positive tax, unreadable)", () => {
    // Negative withholding on zero-Total dividend -> booked as positive refund.
    const zeroRefund = parse(frDiv("-1.00", "EUR", "0.00"));
    expect(dividends(zeroRefund)).toEqual([]);
    expect(withholdings(zeroRefund).map((c) => [c.symbol, c.amount, c.currency])).toEqual([["RI", "1", "EUR"]]);

    // Negative withholding on zero-Total dividend without security -> unidentifiedCash, not booked.
    const zeroAnonRefund = parse(frDiv("-1.00", "EUR", "0.00", { isin: "", ticker: "" }));
    expect(zeroAnonRefund.cashTransactions).toEqual([]);
    expect(zeroAnonRefund.parserMessages?.find((m) => m.id === "parser.cash_row_unidentified")).toBeDefined();

    // Positive withholding on zero-Total dividend -> not booked as orphaned deduction, reported in unreadableIncome.
    const zeroPos = parse(frDiv("5.00", "EUR", "0.00"));
    expect(zeroPos.cashTransactions).toEqual([]);
    const zeroPosMsg = zeroPos.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable");
    expect(zeroPosMsg?.context?.rows).toContain('Total: "0.00"');
    expect(zeroPosMsg?.context?.rows).toContain('Withholding tax: "5.00"');

    // Unreadable withholding on zero-Total dividend -> reported in unreadableIncome.
    const zeroBad = parse(frDiv("abc", "EUR", "0.00"));
    expect(zeroBad.cashTransactions).toEqual([]);
    expect(zeroBad.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable")?.context?.rows).toContain('Withholding tax: "abc"');
  });

  it("avoids double-counting in hybrid CSVs while still grossing up and handling multi-period transitional CSVs", () => {
    // Same security + date has BOTH a separate Dividend (Dividend tax) row AND a matching inline Withholding tax cell:
    // gross-up still runs so Casilla 0029 receives gross income, while only one Withholding Tax row is booked.
    const separateTaxSameDay = `Dividend (Dividend tax),2026-07-24 14:00:00+00:00,${FR},RI,"Pernod Ricard",,,,,,,,,-5.00,"EUR",,,,,,,,,,`;
    const hybrid = parse(frDiv("5.00", "EUR", "12.75"), separateTaxSameDay);
    expect(dividends(hybrid).map((c) => [c.symbol, c.amount, c.currency])).toEqual([["RI", "20", "EUR"]]);
    expect(withholdings(hybrid).map((c) => [c.symbol, c.amount, c.currency])).toEqual([["RI", "-5", "EUR"]]);

    // Same-currency EUR hybrid row (Total=15 EUR net, inline 5 EUR, separate -5 EUR): grossed up to 20 EUR, tax booked once.
    const eurHybrid = parse(frDiv("5.00", "EUR", "15.00", { totalCcy: "EUR" }), separateTaxSameDay);
    expect(dividends(eurHybrid).map((c) => [c.symbol, c.amount, c.currency])).toEqual([["RI", "20", "EUR"]]);
    expect(withholdings(eurHybrid).map((c) => [c.symbol, c.amount, c.currency])).toEqual([["RI", "-5", "EUR"]]);

    // Multi-period transitional CSV: March uses separate Dividend (Dividend tax) row, July uses inline Withholding tax.
    const marchDiv = frDiv("", "", "17.00", { time: "2026-03-15 14:00:00+00:00" });
    const marchTax = `Dividend (Dividend tax),2026-03-15 14:00:00+00:00,${FR},RI,"Pernod Ricard",,,,,,,,,-4.00,"EUR",,,,,,,,,,`;
    const julyDiv = frDiv("5.00", "EUR", "12.75", { time: "2026-07-24 14:00:00+00:00" });
    const transitional = parse(marchDiv, marchTax, julyDiv);
    expect(dividends(transitional).map((c) => [c.dateTime, c.amount, c.currency])).toEqual([
      ["20260315", "17", "GBP"],
      ["20260724", "20", "EUR"],
    ]);
    expect(withholdings(transitional).map((c) => [c.dateTime, c.amount, c.currency])).toEqual([
      ["20260315", "-4", "EUR"],
      ["20260724", "-5", "EUR"],
    ]);
  });

  it("matches duplicate separate tax rows one-to-one, skips unbookable separate rows, and keeps distinct same-day withholdings", () => {
    const day = "2026-07-24 14:00:00+00:00";
    const sepRow = (isin: string, ticker: string, total: string, ccy = "EUR") =>
      `Dividend (Dividend tax),${day},${isin},${ticker},"Pernod Ricard",,,,,,,,,${total},"${ccy}",,,,,,,,,,`;
    const book = (s: Statement) => [...dividends(s), ...withholdings(s)].map((c) => [c.type, c.amount, c.currency]);
    const grossedOnce = [["Dividends", "20", "EUR"], ["Withholding Tax", "-5", "EUR"]];
    // Separate row names only the ISIN; the dividend names ticker and ISIN.
    expect(book(parse(frDiv("5.00", "EUR", "12.75"), sepRow(FR, "", "-5.00")))).toEqual(grossedOnce);
    // Separate row names ticker and ISIN; the dividend names only the ISIN.
    expect(book(parse(frDiv("5.00", "EUR", "12.75", { ticker: "" }), sepRow(FR, "RI", "-5.00")))).toEqual(grossedOnce);
    // A zero separate row withholds nothing: the inline cell is booked and grossed up.
    expect(book(parse(frDiv(), sepRow(FR, "RI", "0.00")))).toEqual(grossedOnce);
    // An unbookable separate tax row (missing Currency (Total)) warns and must not suppress valid inline withholding.
    const unbookableSep = parse(frDiv("5.00", "EUR", "12.75"), sepRow(FR, "RI", "-5.00", ""));
    expect(book(unbookableSep)).toEqual(grossedOnce);
    expect(unbookableSep.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable")).toBeDefined();
    // Distinct same-day dividends (3 EUR inline + -5 EUR separate) both keep their withholding (8 EUR total).
    const distinctSameDay = parse(
      frDiv("3.00", "EUR", "10.20", { price: "1.200000" }),
      frDiv("", "", "15.00", { totalCcy: "EUR" }),
      sepRow(FR, "RI", "-5.00"),
    );
    expect(withholdings(distinctSameDay).map((c) => [c.amount, c.currency])).toEqual([["-3", "EUR"], ["-5", "EUR"]]);
    // A zero-Total inline refund on a day with a matching separate refund row in a signed file is not booked twice.
    const priorNegTax = `Dividend (Dividend tax),2026-03-15 14:00:00+00:00,${FR},RI,"Pernod Ricard",,,,,,,,,-4.00,"EUR",,,,,,,,,,`;
    const dupRefund = parse(priorNegTax, frDiv("-1.00", "EUR", "0.00"), sepRow(FR, "RI", "1.00"));
    expect(withholdings(dupRefund).filter((c) => c.dateTime === "20260724")).toHaveLength(1);
  });

  it("flags EUR-credited cross-currency dividends as brokerConvertedToBase so fx-fifo creates no phantom FX lot", () => {
    // EUR account receives 40 EUR for a USD dividend (10 shares x 4.50 USD net + 10 USD withheld = 55 USD gross).
    const eurCreditedUsdDiv = `Dividend (Dividend),2026-11-30 15:00:00+00:00,${US},EQH,"Equitable",,,10,4.500000,USD,0.88888889,,,40.00,"EUR",10.00,USD,,,,,,,,`;
    const eurStmt = parse(eurCreditedUsdDiv);
    expect(dividends(eurStmt).map((c) => [c.amount, c.currency, c.brokerConvertedToBase])).toEqual([["55", "USD", true]]);
    expect(withholdings(eurStmt).map((c) => [c.amount, c.currency, c.brokerConvertedToBase])).toEqual([["-10", "USD", true]]);
    expect(FxFifoEngine.extractCashFxEvents(eurStmt.cashTransactions, rates())).toEqual([]);
    const eurReport = report(eurStmt);
    // 0029 = 55 USD x 0.90 = 49.50 EUR; 0588 taxPaid = 10 USD x 0.90 = 9.00 EUR.
    expect(eurReport.dividends.grossIncome.toFixed(2)).toBe("49.50");
    expect(eurReport.doubleTaxation.byCountry["US"]!.taxPaid.toFixed(2)).toBe("9.00");

    // Genuine USD-credited USD dividend (Total in USD): not converted to EUR, so it opens a 45 USD FX lot.
    const usdCreditedUsdDiv = `Dividend (Dividend),2026-11-30 15:00:00+00:00,${US},EQH,"Equitable",,,10,4.500000,USD,1.00000000,,,45.00,"USD",10.00,USD,,,,,,,,`;
    const usdStmt = parse(usdCreditedUsdDiv);
    expect(dividends(usdStmt).map((c) => [c.amount, c.currency, c.brokerConvertedToBase])).toEqual([["55", "USD", undefined]]);
    const fxEvents = FxFifoEngine.extractCashFxEvents(usdStmt.cashTransactions, rates());
    expect(fxEvents).toHaveLength(1);
    expect(fxEvents[0]!.currency).toBe("USD");
    expect(fxEvents[0]!.quantity.toFixed(2)).toBe("45.00");
  });

  it("names an unreadable inline withholding on a dividend with no ticker and no ISIN, and treats a zero cell with no currency as none", () => {
    const anon = parse(frDiv("abc", "EUR", "12.75", { isin: "", ticker: "" }));
    expect(anon.cashTransactions).toEqual([]);
    expect(anon.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable")?.context?.rows).toContain('Withholding tax: "abc"');
    const zeroNoCcy = parse(frDiv("0.00", ""));
    expect(withholdings(zeroNoCcy)).toEqual([]);
    expect(dividends(zeroNoCcy).map((c) => [c.amount, c.currency])).toEqual([["12.75", "GBP"]]);
    expect(zeroNoCcy.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable")).toBeUndefined();
    // A refund with no currency is named, never booked in a blank currency.
    const refundNoCcy = parse(frDiv("-1.00", ""));
    expect(withholdings(refundNoCcy)).toEqual([]);
    expect(refundNoCcy.parserMessages?.find((m) => m.id === "parser.cash_income_amount_unreadable")?.context?.rows).toContain('Currency (Withholding tax): ""');
  });

  it("remains retrocompatible with all legacy Trading 212 fixtures", () => {
    const fixtures = [
      "trading212-sample.csv",
      "trading212-v2-sample.csv",
      "trading212-extended-sample.csv",
      "trading212-dividends-sample.csv",
      "trading212-cash-sample.csv",
    ];
    for (const file of fixtures) {
      const content = readFileSync(new URL(`../fixtures/${file}`, import.meta.url), "utf-8");
      expect(trading212Parser.detect(content)).toBe(true);
      const s = trading212Parser.parse(content);
      expect(s.trades.length + s.cashTransactions.length).toBeGreaterThan(0);
    }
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

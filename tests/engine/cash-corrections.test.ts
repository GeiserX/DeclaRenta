import { describe, it, expect } from "vitest";
import { collapseCorrections } from "../../src/engine/cash-corrections.js";
import { calculateDividends } from "../../src/engine/dividends.js";
import type { CashTransaction } from "../../src/types/ibkr.js";
import type { EcbRateMap } from "../../src/types/ecb.js";

// ===========================================================================
// Broker correction/reversal collapsing (Giovanni's bug, issue: DEGIRO
// duplicate dividend + storno). A duplicated cash movement and its opposite-
// sign reversal must cancel BEFORE the dividend/interest engines run, so the
// real payment nets correctly in both the gross (0029) and the withholding —
// instead of the reversal being .abs()'d into an addition that triples the
// retención (€19 → €57).
// ===========================================================================

function makeCashTx(overrides: Partial<CashTransaction>): CashTransaction {
  return {
    transactionID: "1",
    accountId: "U1",
    symbol: "TEF",
    description: "TELEFONICA Dividendo",
    isin: "ES0178430E18",
    currency: "EUR",
    dateTime: "2025-06-10",
    settleDate: "2025-06-10",
    amount: "100",
    fxRateToBase: "1",
    type: "Dividends",
    ...overrides,
  };
}

function makeRateMap(rates: Record<string, Record<string, string>>): EcbRateMap {
  const map: EcbRateMap = new Map();
  for (const [date, currencies] of Object.entries(rates)) {
    map.set(date, new Map(Object.entries(currencies)));
  }
  return map;
}

describe("collapseCorrections", () => {
  it("rows with no ISIN cancel only within one symbol (a withholding of AAA is not reversed by a refund of BBB)", () => {
    const txs: CashTransaction[] = [
      makeCashTx({ transactionID: "a", isin: "", symbol: "AAA", amount: "-1.50", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "b", isin: "", symbol: "BBB", amount: "1.50", type: "Withholding Tax" }),
    ];
    expect(collapseCorrections(txs)).toBe(txs);
  });

  it("rows with no ISIN and the same symbol still cancel", () => {
    const txs: CashTransaction[] = [
      makeCashTx({ transactionID: "a1", isin: "", symbol: "AAA", amount: "-1.50", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "a2", isin: "", symbol: "AAA", amount: "-1.50", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "a3", isin: "", symbol: "AAA", amount: "1.50", type: "Withholding Tax" }),
    ];
    expect(collapseCorrections(txs).map((t) => t.transactionID)).toEqual(["a1"]);
  });

  it("with no ISIN, AAA keeps its withholding after collapsing next to BBB's refund", () => {
    const rates = makeRateMap({ "2025-06-10": { EUR: "1" } });
    const txs: CashTransaction[] = [
      makeCashTx({ transactionID: "da", isin: "", symbol: "AAA", amount: "10" }),
      makeCashTx({ transactionID: "wa", isin: "", symbol: "AAA", amount: "-1.50", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "db", isin: "", symbol: "BBB", amount: "10" }),
      makeCashTx({ transactionID: "wb", isin: "", symbol: "BBB", amount: "-3.00", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "rb", isin: "", symbol: "BBB", amount: "1.50", type: "Withholding Tax" }),
    ];
    const entries = calculateDividends(collapseCorrections(txs), rates);
    expect(entries.map((e) => [e.symbol, e.withholdingTaxEur.toFixed(2)])).toEqual([
      ["AAA", "1.50"],
      ["BBB", "1.50"],
    ]);
  });

  it("cancels an exact opposite-sign reversal pair (duplicate dividend + storno)", () => {
    const txs: CashTransaction[] = [
      makeCashTx({ transactionID: "d1", amount: "100" }), // real
      makeCashTx({ transactionID: "d2", amount: "100" }), // duplicate
      makeCashTx({ transactionID: "d3", amount: "-100" }), // reversal
    ];
    const out = collapseCorrections(txs);
    // The duplicate (+100) and the reversal (−100) annihilate; the real +100 survives.
    expect(out).toHaveLength(1);
    expect(out[0]!.transactionID).toBe("d1");
    expect(out[0]!.amount).toBe("100");
  });

  it("cancels a withholding reversal pair, leaving the single real withholding", () => {
    const txs: CashTransaction[] = [
      makeCashTx({ transactionID: "w1", amount: "-19", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "w2", amount: "-19", type: "Withholding Tax" }), // duplicate
      makeCashTx({ transactionID: "w3", amount: "19", type: "Withholding Tax" }), // reversal
    ];
    const out = collapseCorrections(txs);
    expect(out).toHaveLength(1);
    expect(out[0]!.amount).toBe("-19"); // one real −19 retención survives
  });

  it("does NOT cancel two same-sign rows (genuine duplicate payments are ambiguous)", () => {
    // Two real −19 withholdings on two real dividends are NOT a reversal pair.
    const txs: CashTransaction[] = [
      makeCashTx({ transactionID: "w1", amount: "-19", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "w2", amount: "-19", type: "Withholding Tax" }),
    ];
    const out = collapseCorrections(txs);
    expect(out).toHaveLength(2); // untouched — conservative
  });

  it("is the identity on a stream with no reversals (byte-identical, same reference)", () => {
    const txs: CashTransaction[] = [
      makeCashTx({ transactionID: "d1", amount: "100" }),
      makeCashTx({ transactionID: "w1", amount: "-19", type: "Withholding Tax" }),
    ];
    const out = collapseCorrections(txs);
    expect(out).toBe(txs); // returns the same array reference when nothing cancels
  });

  it("does not pair across different (type, isin, currency, date, |amount|)", () => {
    const txs: CashTransaction[] = [
      makeCashTx({ transactionID: "a", amount: "100", isin: "ES0178430E18" }),
      makeCashTx({ transactionID: "b", amount: "-100", isin: "US0378331005" }), // different ISIN
      makeCashTx({ transactionID: "c", amount: "100", dateTime: "2025-06-10" }),
      makeCashTx({ transactionID: "d", amount: "-100", dateTime: "2025-09-10" }), // different date
      makeCashTx({ transactionID: "e", amount: "50", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "f", amount: "-30", type: "Withholding Tax" }), // different magnitude
    ];
    const out = collapseCorrections(txs);
    expect(out).toHaveLength(6); // no key matches → nothing cancels
  });

  it("does not pair across brokers or across converted and unconverted rows (PR #445 review)", () => {
    // A genuine USD credit at one broker is not a reversal of a broker-converted
    // row at another; the FX path keeps the first and skips the second.
    const usd = { currency: "USD", isin: "US0378331005" };
    const txs: CashTransaction[] = [
      makeCashTx({ ...usd, transactionID: "a", amount: "10", brokerSource: "ibkr" }),
      makeCashTx({ ...usd, transactionID: "b", amount: "-10", brokerSource: "degiro" }), // other broker
      makeCashTx({ ...usd, transactionID: "c", amount: "10", brokerSource: "tr" }),
      makeCashTx({ ...usd, transactionID: "d", amount: "-10", brokerSource: "tr", brokerConvertedToBase: true }), // converted
    ];
    expect(collapseCorrections(txs)).toBe(txs);
  });

  it("still cancels a pair at one broker with the same conversion status", () => {
    const txs: CashTransaction[] = [
      makeCashTx({ transactionID: "a", amount: "10", brokerSource: "tr", brokerConvertedToBase: true }),
      makeCashTx({ transactionID: "b", amount: "-10", brokerSource: "tr", brokerConvertedToBase: true }),
      makeCashTx({ transactionID: "c", amount: "10", brokerSource: "ibkr" }),
      makeCashTx({ transactionID: "d", amount: "-10", brokerSource: "ibkr" }),
    ];
    expect(collapseCorrections(txs)).toEqual([]);
  });

  it("preserves order and keeps the EARLIEST of identical survivors", () => {
    const txs: CashTransaction[] = [
      makeCashTx({ transactionID: "keep-before", amount: "50" }),
      makeCashTx({ transactionID: "first100", amount: "100" }),
      makeCashTx({ transactionID: "rev", amount: "-100" }),
      makeCashTx({ transactionID: "second100", amount: "100" }),
      makeCashTx({ transactionID: "keep-after", amount: "70" }),
    ];
    const out = collapseCorrections(txs).map((t) => t.transactionID);
    // One +100/−100 pair cancels; the EARLIEST +100 (first100) is kept and the
    // later one is cancelled with rev. The two distinct-amount rows are untouched
    // and order is preserved. (first100 and second100 are identical-key rows, so
    // which survives is economically irrelevant; keeping the earliest is the
    // intended, matcher-friendly choice.)
    expect(out).toEqual(["keep-before", "first100", "keep-after"]);
  });
});

describe("calculateDividends with collapsed corrections (Giovanni's full DEGIRO case)", () => {
  it("nets a duplicate dividend + reversal to ONE gross and ONE withholding (€100 / €19, not 3×)", () => {
    const rates = makeRateMap({ "2025-06-10": { EUR: "1" } });
    const raw: CashTransaction[] = [
      makeCashTx({ transactionID: "d1", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "d2", amount: "100", type: "Dividends" }), // duplicate
      makeCashTx({ transactionID: "d3", amount: "-100", type: "Dividends" }), // reversal
      makeCashTx({ transactionID: "w1", amount: "-19", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "w2", amount: "-19", type: "Withholding Tax" }), // duplicate
      makeCashTx({ transactionID: "w3", amount: "19", type: "Withholding Tax" }), // reversal
    ];
    const entries = calculateDividends(collapseCorrections(raw), rates);
    // One real dividend survives, with one real withholding.
    expect(entries).toHaveLength(1);
    expect(entries[0]!.grossAmountEur.toFixed(2)).toBe("100.00");
    expect(entries[0]!.withholdingTaxEur.toFixed(2)).toBe("19.00"); // NOT 57.00
    const totalGross = entries.reduce((s, e) => s.plus(e.grossAmountEur), entries[0]!.grossAmountEur.minus(entries[0]!.grossAmountEur));
    expect(totalGross.toFixed(2)).toBe("100.00");
  });

  // Before issue #438 the matcher took one row per dividend and its absolute
  // value, so this input gave 57.00 (3 × |19|). It now sums every row of a
  // dividend with its sign, so even uncollapsed the total is the real 19.00.
  it("WITHOUT collapsing, the matcher alone nets the reversal too (issue #438; was 57.00)", () => {
    const rates = makeRateMap({ "2025-06-10": { EUR: "1" } });
    const raw: CashTransaction[] = [
      makeCashTx({ transactionID: "d1", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "d2", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "d3", amount: "-100", type: "Dividends" }),
      makeCashTx({ transactionID: "w1", amount: "-19", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "w2", amount: "-19", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "w3", amount: "19", type: "Withholding Tax" }),
    ];
    const entries = calculateDividends(raw, rates); // no collapse
    const total = entries.reduce((s, e) => s.plus(e.withholdingTaxEur), entries[0]!.withholdingTaxEur.minus(entries[0]!.withholdingTaxEur));
    expect(total.toFixed(2)).toBe("19.00");
  });
});

describe("collapseCorrections with explicit dividendTransactionID links (issue #496)", () => {
  const rates = makeRateMap({ "2025-06-10": { EUR: "1" } });

  it("same-day reversal + rebooking with a different tax keeps the rebooked dividend linked to its surviving withholding", () => {
    const raw: CashTransaction[] = [
      makeCashTx({ transactionID: "d1", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w1", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d1" }),
      makeCashTx({ transactionID: "d2", amount: "-100", type: "Dividends" }),
      makeCashTx({ transactionID: "w2", amount: "15", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "d3", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w3", amount: "-20", type: "Withholding Tax", dividendTransactionID: "d3" }),
    ];
    const collapsed = collapseCorrections(raw);
    expect(collapsed.map((t) => t.transactionID)).toEqual(["d3", "w3"]);
    const entries = calculateDividends(collapsed, rates);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.grossAmountEur.toFixed(2)).toBe("100.00");
    expect(entries[0]!.withholdingTaxEur.toFixed(2)).toBe("20.00");
  });

  it("same-day duplicate + reversal with identical tax keeps the earliest linked pair intact", () => {
    const raw: CashTransaction[] = [
      makeCashTx({ transactionID: "d1", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w1", amount: "-19", type: "Withholding Tax", dividendTransactionID: "d1" }),
      makeCashTx({ transactionID: "d2", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w2", amount: "-19", type: "Withholding Tax", dividendTransactionID: "d2" }),
      makeCashTx({ transactionID: "d3", amount: "-100", type: "Dividends" }),
      makeCashTx({ transactionID: "w3", amount: "19", type: "Withholding Tax" }),
    ];
    const collapsed = collapseCorrections(raw);
    expect(collapsed.map((t) => t.transactionID)).toEqual(["d1", "w1"]);
    const entries = calculateDividends(collapsed, rates);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.withholdingTaxEur.toFixed(2)).toBe("19.00");
  });

  it("same-day reversal of one dividend cancels its own linked withholding ahead of a different-amount sibling's identical-amount withholding", () => {
    const raw: CashTransaction[] = [
      makeCashTx({ transactionID: "d1", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w1", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d1" }),
      makeCashTx({ transactionID: "d2", amount: "50", type: "Dividends" }),
      makeCashTx({ transactionID: "w2", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d2" }),
      makeCashTx({ transactionID: "d3", amount: "-100", type: "Dividends" }),
      makeCashTx({ transactionID: "w3", amount: "15", type: "Withholding Tax" }),
    ];
    const collapsed = collapseCorrections(raw);
    expect(collapsed.map((t) => t.transactionID)).toEqual(["d2", "w2"]);
    const entries = calculateDividends(collapsed, rates);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.grossAmountEur.toFixed(2)).toBe("50.00");
    expect(entries[0]!.withholdingTaxEur.toFixed(2)).toBe("15.00");
  });

  it("coordinates dividend-survivor choice with withholding cancellation when a sibling shares the reversed tax amount", () => {
    // 100/-15, -100/+15, 100/-20, 50/-15 on the same day: must cancel (100, -15)
    // with (-100, +15) rather than cancelling 50's -15 and orphaning 100's -20.
    const raw: CashTransaction[] = [
      makeCashTx({ transactionID: "d1", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w1", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d1" }),
      makeCashTx({ transactionID: "d2", amount: "-100", type: "Dividends" }),
      makeCashTx({ transactionID: "w2", amount: "15", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "d3", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w3", amount: "-20", type: "Withholding Tax", dividendTransactionID: "d3" }),
      makeCashTx({ transactionID: "d4", amount: "50", type: "Dividends" }),
      makeCashTx({ transactionID: "w4", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d4" }),
    ];
    const collapsed = collapseCorrections(raw);
    expect(collapsed.map((t) => t.transactionID)).toEqual(["d3", "w3", "d4", "w4"]);
    const entries = calculateDividends(collapsed, rates);
    expect(entries.map((e) => [e.grossAmountEur.toFixed(2), e.withholdingTaxEur.toFixed(2)])).toEqual([
      ["100.00", "20.00"],
      ["50.00", "15.00"],
    ]);
  });

  it("tracks remaining dividend cancellation slots so a second refund does not over-cancel a surviving dividend's withholding", () => {
    const raw: CashTransaction[] = [
      makeCashTx({ transactionID: "d1", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w1", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d1" }),
      makeCashTx({ transactionID: "d2", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w2", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d2" }),
      makeCashTx({ transactionID: "d3", amount: "-100", type: "Dividends" }),
      makeCashTx({ transactionID: "w3", amount: "15", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "d4", amount: "50", type: "Dividends" }),
      makeCashTx({ transactionID: "w4", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d4" }),
      makeCashTx({ transactionID: "w5", amount: "15", type: "Withholding Tax" }),
    ];
    const collapsed = collapseCorrections(raw);
    // d2/w2 cancel against d3/w3 (1 slot on the 100 group); the extra +15 cancels
    // d4's w4 (highest-index surviving parent) while preserving earliest d1/w1.
    expect(collapsed.map((t) => t.transactionID)).toEqual(["d1", "w1", "d4"]);
  });

  it("explicitly linked refund cancels only its own parent dividend's withholding", () => {
    const raw: CashTransaction[] = [
      makeCashTx({ transactionID: "d1", dateTime: "20250608", amount: "20", type: "Dividends" }),
      makeCashTx({ transactionID: "d2", dateTime: "20250610", amount: "20", type: "Dividends" }),
      makeCashTx({ transactionID: "w1", dateTime: "20250610", amount: "-5", type: "Withholding Tax", dividendTransactionID: "d1" }),
      makeCashTx({ transactionID: "w2", dateTime: "20250610", amount: "-5", type: "Withholding Tax", dividendTransactionID: "d2" }),
      makeCashTx({ transactionID: "r1", dateTime: "20250610", amount: "5", type: "Withholding Tax", dividendTransactionID: "d1" }),
    ];
    const collapsed = collapseCorrections(raw);
    expect(collapsed.map((t) => t.transactionID)).toEqual(["d1", "d2", "w2"]);
  });

  it("explicitly linked refund with no same-day withholding for its parent does not cancel another dividend's withholding", () => {
    const crossRates = makeRateMap({
      "2025-06-08": { EUR: "1" },
      "2025-06-10": { EUR: "1" },
    });
    const raw: CashTransaction[] = [
      makeCashTx({ transactionID: "d1", dateTime: "20250608", amount: "20", type: "Dividends" }),
      makeCashTx({ transactionID: "w1", dateTime: "20250608", amount: "-5", type: "Withholding Tax", dividendTransactionID: "d1" }),
      makeCashTx({ transactionID: "d2", dateTime: "20250610", amount: "20", type: "Dividends" }),
      makeCashTx({ transactionID: "w2", dateTime: "20250610", amount: "-5", type: "Withholding Tax", dividendTransactionID: "d2" }),
      makeCashTx({ transactionID: "r1", dateTime: "20250610", amount: "5", type: "Withholding Tax", dividendTransactionID: "d1" }),
    ];
    const collapsed = collapseCorrections(raw);
    expect(collapsed.map((t) => t.transactionID)).toEqual(["d1", "w1", "d2", "w2", "r1"]);
    const entries = calculateDividends(collapsed, crossRates);
    expect(entries.map((e) => [e.payDate, e.withholdingTaxEur.toFixed(2)])).toEqual([
      ["2025-06-08", "0.00"],
      ["2025-06-10", "5.00"],
    ]);
  });

  it("coordinates cancellation choices across multiple pending withholding groups regardless of group order", () => {
    // Two dividend groups with 1 slot each (100 and 50) + surviving 70, and two
    // pending withholding groups (-15 can cancel 100 or 50; -30 can only cancel 50).
    // Must match -15 -> 100 and -30 -> 50 in both orderings (gross 220, WHT 65).
    const orderA: CashTransaction[] = [
      makeCashTx({ transactionID: "d100a", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w100a", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d100a" }),
      makeCashTx({ transactionID: "d100b", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w100b", amount: "-20", type: "Withholding Tax", dividendTransactionID: "d100b" }),
      makeCashTx({ transactionID: "d100r", amount: "-100", type: "Dividends" }),
      makeCashTx({ transactionID: "w15r", amount: "15", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "d50a", amount: "50", type: "Dividends" }),
      makeCashTx({ transactionID: "w50a", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d50a" }),
      makeCashTx({ transactionID: "d50b", amount: "50", type: "Dividends" }),
      makeCashTx({ transactionID: "w50b", amount: "-30", type: "Withholding Tax", dividendTransactionID: "d50b" }),
      makeCashTx({ transactionID: "d50r", amount: "-50", type: "Dividends" }),
      makeCashTx({ transactionID: "w30r", amount: "30", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "d70", amount: "70", type: "Dividends" }),
      makeCashTx({ transactionID: "w70", amount: "-30", type: "Withholding Tax", dividendTransactionID: "d70" }),
    ];
    const orderB: CashTransaction[] = [
      makeCashTx({ transactionID: "d50b", amount: "50", type: "Dividends" }),
      makeCashTx({ transactionID: "w50b", amount: "-30", type: "Withholding Tax", dividendTransactionID: "d50b" }),
      makeCashTx({ transactionID: "d50r", amount: "-50", type: "Dividends" }),
      makeCashTx({ transactionID: "w30r", amount: "30", type: "Withholding Tax" }),
      makeCashTx({ transactionID: "d50a", amount: "50", type: "Dividends" }),
      makeCashTx({ transactionID: "w50a", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d50a" }),
      makeCashTx({ transactionID: "d70", amount: "70", type: "Dividends" }),
      makeCashTx({ transactionID: "w70", amount: "-30", type: "Withholding Tax", dividendTransactionID: "d70" }),
      makeCashTx({ transactionID: "d100a", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w100a", amount: "-15", type: "Withholding Tax", dividendTransactionID: "d100a" }),
      makeCashTx({ transactionID: "d100b", amount: "100", type: "Dividends" }),
      makeCashTx({ transactionID: "w100b", amount: "-20", type: "Withholding Tax", dividendTransactionID: "d100b" }),
      makeCashTx({ transactionID: "d100r", amount: "-100", type: "Dividends" }),
      makeCashTx({ transactionID: "w15r", amount: "15", type: "Withholding Tax" }),
    ];

    for (const raw of [orderA, orderB]) {
      const collapsed = collapseCorrections(raw);
      const entries = calculateDividends(collapsed, rates);
      const gross = entries.reduce((sum, e) => sum + Number(e.grossAmountEur.toString()), 0);
      const wht = entries.reduce((sum, e) => sum + Number(e.withholdingTaxEur.toString()), 0);
      expect(gross).toBe(220);
      expect(wht).toBe(65);
    }
  });
});

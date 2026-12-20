/**
 * Nano is XNO today, but Kraken and older Binance exports still write NANO.
 * Every path that keys a coin by its ticker must see one coin: FIFO across
 * brokers, manual opening lots and manual crypto prices saved under NANO.
 */
import { describe, it, expect } from "vitest";
import { binanceParser } from "../../src/parsers/binance.js";
import { krakenParser } from "../../src/parsers/kraken.js";
import { tradeRepublicParser } from "../../src/parsers/trade-republic.js";
import { createEmptyStatement, finalizeMergedStatement, mergeStatement } from "../../src/parsers/merge.js";
import { generateTaxReport } from "../../src/generators/report.js";
import { buildManualRateMap, normalizeManualQuote } from "../../src/engine/manual-rates.js";
import { canonicalCryptoSymbol, canonicalizeCryptoSymbols, isCryptoSymbolAlias } from "../../src/engine/crypto-aliases.js";
import { manualOpeningLotKey, normalizeManualOpeningLot } from "../../src/engine/manual-opening-lots.js";
import type { Statement } from "../../src/types/broker.js";
import type { EcbRateMap } from "../../src/types/ecb.js";

const NO_RATES: EcbRateMap = new Map();

const KRAKEN_HEADER = '"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"';
/** Kraken sells 5 Nano for 10 EUR on 10/06/2025. */
const KRAKEN_NANO_SELL = [
  KRAKEN_HEADER,
  '"TXIDXNO1","ORDERXNO1","NANOEUR","2025-06-10 10:00:00","sell","limit","2.000000","10.000000","0.000000","5.000000","0.0","","LIDXNO1"',
].join("\n");

const TR_HEADER =
  '"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description","transaction_id","counterparty_name","counterparty_iban","payment_reference","mcc_code"';

function report(statements: [Statement, string][], options?: Parameters<typeof generateTaxReport>[3]) {
  const merged = createEmptyStatement();
  for (const [s, broker] of statements) mergeStatement(merged, s, broker);
  return generateTaxReport(finalizeMergedStatement(merged), NO_RATES, 2025, options);
}

const ids = (r: ReturnType<typeof generateTaxReport>) => r.messages.map((m) => m.id);

describe("NANO and XNO are one coin", () => {
  it("canonicalCryptoSymbol renames only the alias", () => {
    expect(canonicalCryptoSymbol(" nano ")).toBe("XNO");
    expect(canonicalCryptoSymbol("XNO")).toBe("XNO");
    expect(canonicalCryptoSymbol("btc")).toBe("BTC");
  });

  it("a stock with the ticker NANO keeps it", () => {
    const statement = createEmptyStatement();
    statement.trades.push({ symbol: "NANO", assetCategory: "STK", currency: "USD", commissionCurrency: "USD" } as Statement["trades"][number]);
    statement.trades.push({ symbol: "NANO", assetCategory: "CRYPTO", currency: "EUR", commissionCurrency: "NANO" } as Statement["trades"][number]);
    canonicalizeCryptoSymbols(statement);
    expect(statement.trades[0]!.symbol).toBe("NANO");
    expect(statement.trades[1]!.symbol).toBe("XNO");
    expect(statement.trades[1]!.commissionCurrency).toBe("XNO");
  });

  it("merge renames NANO from any parser: trades, rewards and holdings, but not the hints", () => {
    const source = createEmptyStatement();
    source.trades.push({ symbol: "NANO", assetCategory: "CRYPTO", currency: "EUR", commissionCurrency: "EUR" } as Statement["trades"][number]);
    source.cashTransactions.push({ symbol: "NANO", currency: "NANO", type: "Crypto Reward Income" } as Statement["cashTransactions"][number]);
    source.cashTransactions.push({ symbol: "NANO", currency: "USD", type: "Dividends" } as Statement["cashTransactions"][number]);
    source.openPositions.push({ symbol: "NANO", assetCategory: "CRYPTO" } as Statement["openPositions"][number]);
    source.manualRateHints = [{ currency: "NANO", date: "2025-01-10", eurPerUnit: "1" }];
    const merged = mergeStatement(createEmptyStatement(), source, "Coinbase");
    expect(merged.trades[0]!.symbol).toBe("XNO");
    expect(merged.cashTransactions.map((c) => `${c.symbol}/${c.currency}`)).toEqual(["XNO/XNO", "NANO/USD"]);
    expect(merged.openPositions[0]!.symbol).toBe("XNO");
    expect(merged.holdingsBySource?.[0]?.openPositions[0]?.symbol).toBe("XNO");
    // A hint keeps its ticker: buildManualRateMap renames it and needs to
    // know it named the old ticker.
    expect(merged.manualRateHints?.[0]?.currency).toBe("NANO");
    expect(buildManualRateMap(merged.manualRateHints!).get("2025-01-10")?.get("XNO")).toBe("1");
  });

  it("an XNO hint wins over a NANO hint for the same day, whichever broker is merged first", () => {
    const withHint = (currency: string, eurPerUnit: string): Statement => {
      const s = createEmptyStatement();
      s.manualRateHints = [{ currency, date: "2025-06-10", eurPerUnit }];
      return s;
    };
    for (const order of [[["XNO", "3"], ["NANO", "2"]], [["NANO", "2"], ["XNO", "3"]]]) {
      const merged = createEmptyStatement();
      for (const [currency, rate] of order) mergeStatement(merged, withHint(currency!, rate!), "Broker");
      const map = buildManualRateMap(merged.manualRateHints!);
      expect(map.get("2025-06-10")?.get("XNO")).toBe("3");
      expect(map.get("2025-06-10")?.has("NANO")).toBe(false);
    }
  });

  it("a Binance NANOEUR buy covers a Kraken NANOEUR sale", () => {
    const binance = binanceParser.parse([
      "Date(UTC),Pair,Side,Price,Executed,Amount,Fee",
      "2021-03-01 10:00:00,NANOEUR,BUY,1.50,5,7.50,0EUR",
    ].join("\n"));
    expect(binance.trades.map((t) => t.symbol)).toEqual(["XNO"]);
    const r = report([[binance, "Binance"], [krakenParser.parse(KRAKEN_NANO_SELL), "Kraken"]]);
    expect(ids(r)).not.toContain("fifo.sell_without_lots");
    const disposals = r.capitalGains.disposals;
    expect(disposals).toHaveLength(1);
    expect(disposals[0]!.symbol).toBe("XNO");
    expect(disposals[0]!.costBasisEur.toString()).toBe("7.5");
    expect(disposals[0]!.gainLossEur.toString()).toBe("2.5");
  });

  it.each([["NANOBTC", "BTC"], ["NANOUSDT", "USDT"]])("Binance %s emits XNO and keeps the quote", (pair, quote) => {
    const statement = binanceParser.parse([
      "Date(UTC),Pair,Side,Price,Executed,Amount,Fee",
      `2021-03-01 10:00:00,${pair},BUY,0.5,10,5,0.01NANO`,
    ].join("\n"));
    const xno = statement.trades.find((t) => t.symbol === "XNO")!;
    expect(xno).toBeDefined();
    expect(xno.buySell).toBe("BUY");
    expect(xno.quantity).toBe("10");
    expect(xno.commissionCurrency).toBe("XNO");
    expect(statement.trades.every((t) => t.symbol === "XNO" || t.symbol === quote)).toBe(true);
    expect(statement.trades.some((t) => t.symbol === "NANO" || t.currency === "NANO")).toBe(false);
  });

  it("a Binance NANO Earn reward is income in XNO and covers a Trade Republic XNO sale", () => {
    const binance = binanceParser.parse([
      "User_ID,UTC_Time,Account,Operation,Coin,Change,Remark,EUR_Value",
      "1,2025-01-10 04:00:00,Spot,Simple Earn Flexible Interest,NANO,5,Binance Earn,7.5",
    ].join("\n"));
    expect(binance.cashTransactions[0]!.symbol).toBe("XNO");
    expect(binance.cashTransactions[0]!.currency).toBe("XNO");
    expect(binance.manualRateHints?.map((h) => h.currency)).toEqual(["NANO"]);
    const tr = tradeRepublicParser.parse([
      TR_HEADER,
      '"2025-06-10T10:00:00.000Z","2025-06-10","DEFAULT","TRADING","SELL","CRYPTO","Nano","XNO","-5.0000000000","2.000000","10.00","","","EUR","","","","Sell trade Nano, quantity: 5","tx-xno-sell","","","",""',
    ].join("\n"));
    const r = report([[binance, "Binance"], [tr, "Trade Republic"]]);
    expect(ids(r)).not.toContain("fifo.sell_without_lots");
    expect(r.capitalGains.disposals[0]!.costBasisEur.toString()).toBe("7.5");
    expect(r.capitalGains.disposals[0]!.gainLossEur.toString()).toBe("2.5");
  });

  it("a Binance NANOEUR buy covers a Binance XNOEUR sale", () => {
    const binance = binanceParser.parse([
      "Date(UTC),Pair,Side,Price,Executed,Amount,Fee",
      "2021-03-01 10:00:00,NANOEUR,BUY,1.50,5,7.50,0EUR",
      "2025-06-10 10:00:00,XNOEUR,SELL,2.00,5,10.00,0EUR",
    ].join("\n"));
    const r = report([[binance, "Binance"]]);
    expect(ids(r)).not.toContain("fifo.sell_without_lots");
    expect(r.capitalGains.disposals[0]!.gainLossEur.toString()).toBe("2.5");
  });

  it("a manual opening lot saved as NANO covers a Kraken NANOEUR sale", () => {
    const lot = {
      symbol: "NANO", description: "Nano", isin: "", assetCategory: "CRYPTO", currency: "EUR",
      acquireDate: "2024-01-10", quantity: "5", pricePerShare: "1.5",
    };
    expect(manualOpeningLotKey(lot)).toBe("CRYPTO:XNO");
    expect(normalizeManualOpeningLot(lot)!.symbol).toBe("XNO");
    const r = report([[krakenParser.parse(KRAKEN_NANO_SELL), "Kraken"]], { manualOpeningLots: [lot] });
    expect(ids(r)).not.toContain("fifo.sell_without_lots");
    expect(r.capitalGains.disposals[0]!.costBasisEur.toString()).toBe("7.5");
    expect(r.capitalGains.disposals[0]!.gainLossEur.toString()).toBe("2.5");
  });

  it("a manual opening lot of a stock named NANO keeps its symbol", () => {
    const lot = {
      symbol: "NANO", description: "Nanometrics", isin: "", assetCategory: "STK", currency: "EUR",
      acquireDate: "2024-01-10", quantity: "5", pricePerShare: "1.5",
    };
    expect(manualOpeningLotKey(lot)).toBe("STK:NANO");
    expect(normalizeManualOpeningLot(lot)!.symbol).toBe("NANO");
  });

  it("a manual price saved under NANO values a Kraken NANOXBT swap", () => {
    const swap = krakenParser.parse([
      KRAKEN_HEADER,
      '"TXIDXNO2","ORDERXNO2","NANOXBT","2025-06-10 10:00:00","sell","limit","0.00002","0.0002","0","10","0.0","",""',
    ].join("\n"));
    const lot = {
      symbol: "XNO", description: "Nano", isin: "", assetCategory: "CRYPTO", currency: "EUR",
      acquireDate: "2024-01-10", quantity: "10", pricePerShare: "1",
    };
    const manualRates = buildManualRateMap([{ currency: "NANO", date: "2025-06-10", eurPerUnit: "2" }]);
    const r = report([[swap, "Kraken"]], { manualRates, manualOpeningLots: [lot] });
    expect(ids(r)).not.toContain("report.crypto_valuation_unresolved");
    const sale = r.capitalGains.disposals.find((d) => d.symbol === "XNO")!;
    expect(sale.proceedsEur.toString()).toBe("20");
    expect(sale.gainLossEur.toString()).toBe("10");
  });

  it("a manual price under XNO wins over one under NANO for the same day", () => {
    const either = [
      [{ currency: "XNO", date: "2025-06-10", eurPerUnit: "3" }, { currency: "NANO", date: "2025-06-10", eurPerUnit: "2" }],
      [{ currency: "NANO", date: "2025-06-10", eurPerUnit: "2" }, { currency: "XNO", date: "2025-06-10", eurPerUnit: "3" }],
    ];
    for (const quotes of either) {
      const map = buildManualRateMap(quotes);
      expect(map.get("2025-06-10")?.get("XNO")).toBe("3");
      expect(map.get("2025-06-10")?.has("NANO")).toBe(false);
    }
  });

  it("isCryptoSymbolAlias trims and ignores case, and is false for the current ticker", () => {
    expect(isCryptoSymbolAlias(" nano ")).toBe(true);
    expect(isCryptoSymbolAlias("NANO")).toBe(true);
    expect(isCryptoSymbolAlias("XNO")).toBe(false);
    expect(isCryptoSymbolAlias("BTC")).toBe(false);
  });

  it("canonicalizeCryptoSymbols keeps any other ticker exactly as written", () => {
    const statement = createEmptyStatement();
    statement.trades.push({ symbol: "btc", assetCategory: "CRYPTO", currency: "eur", commissionCurrency: "nano" } as Statement["trades"][number]);
    canonicalizeCryptoSymbols(statement);
    expect(statement.trades[0]!.symbol).toBe("btc");
    expect(statement.trades[0]!.currency).toBe("eur");
    expect(statement.trades[0]!.commissionCurrency).toBe("XNO");
  });

  it("canonicalizeCryptoSymbols renames crypto holdings per source and leaves a NANO stock alone", () => {
    const statement = createEmptyStatement();
    statement.openPositions.push({ symbol: "NANO", assetCategory: "STK" } as Statement["openPositions"][number]);
    statement.holdingsBySource = [{
      brokerSource: "Kraken",
      openPositions: [
        { symbol: "NANO", assetCategory: "CRYPTO" } as Statement["openPositions"][number],
        { symbol: "NANO", assetCategory: "STK" } as Statement["openPositions"][number],
      ],
    } as NonNullable<Statement["holdingsBySource"]>[number]];
    canonicalizeCryptoSymbols(statement);
    expect(statement.openPositions[0]!.symbol).toBe("NANO");
    expect(statement.holdingsBySource[0]!.openPositions.map((p) => p.symbol)).toEqual(["XNO", "NANO"]);
  });

  it("a crypto opening lot keeps the typed ticker unless it is an alias", () => {
    const lot = (symbol: string) => ({
      symbol, description: "", isin: "", assetCategory: "CRYPTO", currency: "EUR",
      acquireDate: "2024-01-10", quantity: "5", pricePerShare: "1.5",
    });
    expect(normalizeManualOpeningLot(lot("btc"))!.symbol).toBe("btc");
    expect(normalizeManualOpeningLot(lot("nano"))!.symbol).toBe("XNO");
  });
});

describe("manual prices under NANO and XNO", () => {
  const rate = (quotes: { currency: string; date: string; eurPerUnit: string }[], date: string, currency: string) =>
    buildManualRateMap(quotes).get(date)?.get(currency);

  it("an XNO price blocks a NANO price only on its own day", () => {
    const quotes = [
      { currency: "XNO", date: "2025-06-10", eurPerUnit: "3" },
      { currency: "NANO", date: "2025-06-11", eurPerUnit: "2" },
    ];
    expect(rate(quotes, "2025-06-10", "XNO")).toBe("3");
    expect(rate(quotes, "2025-06-11", "XNO")).toBe("2");
  });

  it("a price for another coin does not block a NANO price", () => {
    const quotes = [
      { currency: "BTC", date: "2025-06-10", eurPerUnit: "90000" },
      { currency: "NANO", date: "2025-06-10", eurPerUnit: "2" },
    ];
    expect(rate(quotes, "2025-06-10", "XNO")).toBe("2");
    expect(rate(quotes, "2025-06-10", "BTC")).toBe("90000");
  });

  it("the later of two NANO prices wins, and an XNO price still wins in any order", () => {
    const nano2 = { currency: "NANO", date: "2025-06-10", eurPerUnit: "2" };
    const nano3 = { currency: "NANO", date: "2025-06-10", eurPerUnit: "3" };
    const xno4 = { currency: "XNO", date: "2025-06-10", eurPerUnit: "4" };
    expect(rate([nano2, nano3], "2025-06-10", "XNO")).toBe("3");
    expect(rate([xno4, nano2, nano3], "2025-06-10", "XNO")).toBe("4");
    expect(rate([nano2, xno4, nano3], "2025-06-10", "XNO")).toBe("4");
    expect(rate([nano2, nano3, xno4], "2025-06-10", "XNO")).toBe("4");
  });

  it("normalizeManualQuote renames only the alias", () => {
    expect(normalizeManualQuote({ currency: "nano", date: "20250610", eurPerUnit: "2,5" })).toEqual({ currency: "XNO", date: "2025-06-10", eurPerUnit: "2.5" });
    expect(normalizeManualQuote({ currency: "sol", date: "2025-06-10", eurPerUnit: "140" })?.currency).toBe("SOL");
    expect(normalizeManualQuote({ currency: "USDT", date: "2025-06-10", eurPerUnit: "0.9" })?.currency).toBe("USD");
  });
});

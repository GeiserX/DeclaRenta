import { describe, it, expect } from "vitest";
import { krakenParser } from "../../src/parsers/kraken.js";

// ---------------------------------------------------------------------------
// Fixtures — Trades CSV
// ---------------------------------------------------------------------------

const TRADES_CSV = [
  '"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"',
  '"TXID1","ORDERID1","XBTEUR","2024-01-15 10:30:00","buy","limit","42000.50","21000.25","5.25","0.5","0.0","","LID1"',
  '"TXID2","ORDERID2","ETHEUR","2024-02-20 14:00:00","sell","market","2800.00","14000.00","3.50","5.0","0.0","","LID2"',
  '"TXID3","ORDERID3","DOTUSD","2024-03-10 09:15:00","buy","limit","7.50","750.00","1.00","100.0","0.0","","LID3"',
].join("\n");

const TRADES_CSV_BOM = "\uFEFF" + TRADES_CSV;

// ---------------------------------------------------------------------------
// Fixtures — Ledgers CSV
// ---------------------------------------------------------------------------

const LEDGERS_CSV = [
  '"txid","refid","time","type","subtype","aclass","asset","amount","fee","balance"',
  '"LID1","REFID1","2024-01-15 10:30:00","trade","","currency","ZEUR","-21005.50","0.00","50000.00"',
  '"LID2","REFID1","2024-01-15 10:30:00","trade","","currency","XXBT","0.5","0.0005","1.5"',
  '"LID3","REFID2","2024-06-01 00:00:00","staking","","currency","XETH","0.025","0.0001","5.025"',
  '"LID4","REFID3","2024-07-15 12:00:00","staking","","currency","DOT","1.5","0.01","100.0"',
].join("\n");

// ---------------------------------------------------------------------------
// Tests — detect()
// ---------------------------------------------------------------------------

describe("krakenParser", () => {
  describe("detect", () => {
    it("should detect Kraken Trades CSV", () => {
      expect(krakenParser.detect(TRADES_CSV)).toBe(true);
    });

    it("should detect Kraken Ledgers CSV", () => {
      expect(krakenParser.detect(LEDGERS_CSV)).toBe(true);
    });

    it("should detect CSV with BOM", () => {
      expect(krakenParser.detect(TRADES_CSV_BOM)).toBe(true);
    });

    it("should not detect Scalable Capital CSV", () => {
      expect(
        krakenParser.detect("date;time;status;reference;description;assetType;type;isin;shares;price;amount;fee;tax;currency"),
      ).toBe(false);
    });

    it("should not detect IBKR XML", () => {
      expect(krakenParser.detect("<FlexQueryResponse>")).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // Tests — Trades CSV parsing
  // ---------------------------------------------------------------------------

  describe("parse Trades CSV", () => {
    it("should parse a BTC buy trade", () => {
      const result = krakenParser.parse(TRADES_CSV);
      const buy = result.trades.find((t) => t.tradeID === "TXID1");
      expect(buy).toBeDefined();
      expect(buy!.symbol).toBe("BTC");
      expect(buy!.description).toBe("BTC/EUR");
      expect(buy!.buySell).toBe("BUY");
      expect(buy!.quantity).toBe("0.5");
      expect(buy!.tradePrice).toBe("42000.50");
      expect(buy!.tradeMoney).toBe("21000.25");
      expect(buy!.currency).toBe("EUR");
      expect(buy!.assetCategory).toBe("CRYPTO");
      expect(buy!.isin).toBe("");
      expect(buy!.exchange).toBe("KRAKEN");
    });

    it("should parse an ETH sell trade", () => {
      const result = krakenParser.parse(TRADES_CSV);
      const sell = result.trades.find((t) => t.tradeID === "TXID2");
      expect(sell).toBeDefined();
      expect(sell!.symbol).toBe("ETH");
      expect(sell!.buySell).toBe("SELL");
      expect(sell!.quantity).toBe("-5");
      expect(sell!.proceeds).toBe("14000");
      expect(sell!.cost).toBe("0");
      expect(sell!.openCloseIndicator).toBe("C");
    });

    it("should handle pairs without X/Z prefix (DOTUSD)", () => {
      const result = krakenParser.parse(TRADES_CSV);
      const dot = result.trades.find((t) => t.tradeID === "TXID3");
      expect(dot).toBeDefined();
      expect(dot!.symbol).toBe("DOT");
      expect(dot!.currency).toBe("USD");
    });

    it("should convert Kraken datetime to YYYYMMDD", () => {
      const result = krakenParser.parse(TRADES_CSV);
      expect(result.trades[0]!.tradeDate).toBe("20240115");
      expect(result.trades[1]!.tradeDate).toBe("20240220");
      expect(result.trades[2]!.tradeDate).toBe("20240310");
    });

    it("should extract fees as negative commission", () => {
      const result = krakenParser.parse(TRADES_CSV);
      const buy = result.trades.find((t) => t.tradeID === "TXID1");
      expect(buy!.commission).toBe("-5.25");
    });

    it("should set zero commission when fee is zero", () => {
      const csv = [
        '"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"',
        '"TX0","ORD0","XBTEUR","2024-01-01 00:00:00","buy","limit","40000","4000","0","0.1","0","",""',
      ].join("\n");
      const result = krakenParser.parse(csv);
      expect(result.trades[0]!.commission).toBe("0");
    });

    it("should handle BOM in Trades CSV", () => {
      const result = krakenParser.parse(TRADES_CSV_BOM);
      expect(result.trades.length).toBe(3);
    });

    it("should return empty cashTransactions for Trades CSV", () => {
      const result = krakenParser.parse(TRADES_CSV);
      expect(result.cashTransactions).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  // Tests — Kraken symbol mapping
  // ---------------------------------------------------------------------------

  describe("symbol mapping", () => {
    it("should map XXBT pair to BTC", () => {
      const csv = [
        '"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"',
        '"TX1","ORD1","XXBTXETH","2024-01-01 00:00:00","buy","limit","15","150","0.1","10","0","",""',
      ].join("\n");
      const result = krakenParser.parse(csv);
      expect(result.trades[0]!.symbol).toBe("BTC");
    });

    it("should map XBTEUR to BTC/EUR", () => {
      const result = krakenParser.parse(TRADES_CSV);
      const btc = result.trades.find((t) => t.tradeID === "TXID1");
      expect(btc!.symbol).toBe("BTC");
      expect(btc!.currency).toBe("EUR");
    });

    it("should keep unknown short symbols unchanged", () => {
      const csv = [
        '"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"',
        '"TX1","ORD1","ADAEUR","2024-01-01 00:00:00","buy","limit","0.5","50","0.1","100","0","",""',
      ].join("\n");
      const result = krakenParser.parse(csv);
      expect(result.trades[0]!.symbol).toBe("ADA");
    });
  });

  // ---------------------------------------------------------------------------
  // Tests — Ledgers CSV parsing (staking)
  // ---------------------------------------------------------------------------

  describe("parse Ledgers CSV", () => {
    it("should parse staking rewards as CashTransactions", () => {
      const result = krakenParser.parse(LEDGERS_CSV);
      expect(result.cashTransactions).toHaveLength(2);
    });

    it("should map staking ETH reward correctly", () => {
      const result = krakenParser.parse(LEDGERS_CSV);
      const ethStake = result.cashTransactions.find((t) => t.symbol === "ETH");
      expect(ethStake).toBeDefined();
      // Staking = rendimiento del capital mobiliario (savings base, Casilla
      // 0027) — routed via Crypto Reward Income/ahorro so it stays out of the
      // double-taxation/withholding-country pool and isn't mis-bucketed.
      expect(ethStake!.type).toBe("Crypto Reward Income");
      expect(ethStake!.taxBucket).toBe("ahorro");
      expect(ethStake!.description).toBe("Staking reward - ETH");
      expect(ethStake!.dateTime).toBe("20240601");
      expect(parseFloat(ethStake!.amount)).toBeCloseTo(0.0249, 4);
      // Paid in the coin with no fiat value → quantity carried, EUR basis omitted.
      expect(ethStake!.rewardQuantity).toBeDefined();
      expect(ethStake!.rewardCostBasisEur).toBeUndefined();
    });

    it("should map staking DOT reward with clean symbol", () => {
      const result = krakenParser.parse(LEDGERS_CSV);
      const dotStake = result.cashTransactions.find((t) => t.symbol === "DOT");
      expect(dotStake).toBeDefined();
      expect(dotStake!.dateTime).toBe("20240715");
      expect(parseFloat(dotStake!.amount)).toBeCloseTo(1.49, 2);
    });

    it("should ignore non-staking ledger entries", () => {
      const result = krakenParser.parse(LEDGERS_CSV);
      // LID1 and LID2 are type=trade, should be ignored
      const tradeEntries = result.cashTransactions.filter((t) =>
        t.transactionID.includes("LID1") || t.transactionID.includes("LID2"),
      );
      expect(tradeEntries).toHaveLength(0);
    });

    it("should return empty trades for Ledgers CSV", () => {
      const result = krakenParser.parse(LEDGERS_CSV);
      expect(result.trades).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  // Tests — error handling
  // ---------------------------------------------------------------------------

  describe("error handling", () => {
    it("should throw on empty input", () => {
      expect(() => krakenParser.parse("")).toThrow("vacío");
    });

    it("should throw on unrecognized format", () => {
      expect(() => krakenParser.parse("col1,col2,col3\na,b,c")).toThrow("no reconocido");
    });

    it("should book a readable row with an empty txid under a row id (#467)", () => {
      const csv = [
        '"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"',
        '"","ORDERID1","XBTEUR","2024-01-15 10:30:00","buy","limit","42000","21000","5","0.5","0","",""',
      ].join("\n");
      const result = krakenParser.parse(csv);
      expect(result.trades.map((t) => [t.tradeID, t.buySell, t.quantity])).toEqual([["kraken-row-1", "BUY", "0.5"]]);
    });

    it("throws on non-Kraken content with specific message", () => {
      expect(() => krakenParser.parse("Foo,Bar\ndata1,data2")).toThrow("no reconocido");
    });
  });
});

// ---------------------------------------------------------------------------
// Trades CSV: a crypto-quoted pair is a permuta (Art. 37.1.h LIRPF)
// ---------------------------------------------------------------------------

describe("krakenParser — crypto↔crypto trades emit both legs", () => {
  const HEADER = '"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"';

  it("an XETHXXBT buy disposes of the BTC paid and acquires the ETH received", () => {
    const csv = [HEADER, '"TXP1","ORDP1","XETHXXBT","2024-06-03 10:00:00","buy","limit","0.05","1","0.001","20","0","",""'].join("\n");
    const { trades } = krakenParser.parse(csv);
    expect(trades).toHaveLength(2);

    const ethBuy = trades.find((t) => t.symbol === "ETH")!;
    expect(ethBuy.tradeID).toBe("TXP1");
    expect(ethBuy.buySell).toBe("BUY");
    expect(ethBuy.quantity).toBe("20");
    expect(ethBuy.currency).toBe("BTC");
    expect(ethBuy.commission).toBe("-0.001");

    const btcSell = trades.find((t) => t.symbol === "BTC")!;
    expect(btcSell.buySell).toBe("SELL");
    expect(btcSell.quantity).toBe("-1");
    expect(btcSell.currency).toBe("ETH");
    expect(btcSell.proceeds).toBe("20");
    expect(btcSell.tradeDate).toBe("20240603");
  });

  it("an XETHXXBT sell disposes of the ETH and gives the received BTC a lot", () => {
    const csv = [HEADER, '"TXP2","ORDP2","XETHXXBT","2024-06-03 10:00:00","sell","limit","0.05","0.5","0.0005","10","0","",""'].join("\n");
    const { trades } = krakenParser.parse(csv);
    expect(trades).toHaveLength(2);

    const ethSell = trades.find((t) => t.symbol === "ETH")!;
    expect(ethSell.buySell).toBe("SELL");
    expect(ethSell.quantity).toBe("-10");
    expect(ethSell.currency).toBe("BTC");

    const btcBuy = trades.find((t) => t.symbol === "BTC")!;
    expect(btcBuy.buySell).toBe("BUY");
    expect(btcBuy.quantity).toBe("0.5");
    expect(btcBuy.currency).toBe("ETH");
    expect(btcBuy.cost).toBe("10");
  });

  it("a fiat-quoted XXBTZEUR trade still emits exactly one trade", () => {
    const csv = [HEADER, '"TXP3","ORDP3","XXBTZEUR","2024-01-15 10:00:00","buy","limit","20000","20000","5","1","0","",""'].join("\n");
    const { trades } = krakenParser.parse(csv);
    expect(trades).toHaveLength(1);
    expect(trades[0]!.symbol).toBe("BTC");
    expect(trades[0]!.currency).toBe("EUR");
  });
});

// ---------------------------------------------------------------------------
// Kraken asset codes: stablecoin quotes, DOGE and staking suffixes
// ---------------------------------------------------------------------------

describe("krakenParser — stablecoin-quoted pairs split into real coin names", () => {
  const HEADER = '"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"';
  const row = (id: string, pair: string) =>
    `"${id}","ORD${id}","${pair}","2024-06-03 10:00:00","buy","limit","100","100","0","1","0","",""`;
  const main = (pair: string) => {
    const result = krakenParser.parse([HEADER, row("T1", pair)].join("\n"));
    return { trade: result.trades.find((t) => t.tradeID === "T1")!, messages: result.parserMessages };
  };

  it.each([
    ["XBTUSDT", "BTC", "USDT"],
    ["ETHUSDC", "ETH", "USDC"],
    ["SOLUSDT", "SOL", "USDT"],
    ["XBTPYUSD", "BTC", "PYUSD"],
    ["XBTEURT", "BTC", "EURT"],
    ["USDCUSDT", "USDC", "USDT"],
  ])("%s → %s/%s with no warning", (pair, symbol, currency) => {
    const { trade, messages } = main(pair);
    expect(trade.symbol).toBe(symbol);
    expect(trade.currency).toBe(currency);
    expect(messages).toBeUndefined();
  });

  it("a USDT-quoted buy is a permuta: the USDT paid gets its own disposal leg", () => {
    const { trades } = krakenParser.parse([HEADER, row("T1", "XBTUSDT")].join("\n"));
    expect(trades).toHaveLength(2);
    const usdt = trades.find((t) => t.symbol === "USDT")!;
    expect(usdt.buySell).toBe("SELL");
    expect(usdt.currency).toBe("BTC");
  });

  it.each([["XXDGZEUR"], ["XDGEUR"]])("%s is DOGE", (pair) => {
    const { trade, messages } = main(pair);
    expect(trade.symbol).toBe("DOGE");
    expect(trade.currency).toBe("EUR");
    expect(messages).toBeUndefined();
  });

  // Kraken still writes Nano as NANO; the coin and other brokers use XNO.
  it.each([["NANOEUR"], ["NANO/EUR"]])("%s is XNO/EUR", (pair) => {
    const { trade, messages } = main(pair);
    expect(trade.symbol).toBe("XNO");
    expect(trade.currency).toBe("EUR");
    expect(messages).toBeUndefined();
  });

  it("a NANOXBT swap books both legs as XNO and BTC", () => {
    const { trades, parserMessages } = krakenParser.parse([HEADER, row("T1", "NANOXBT")].join("\n"));
    expect(trades).toHaveLength(2);
    const xno = trades.find((t) => t.symbol === "XNO")!;
    const btc = trades.find((t) => t.symbol === "BTC")!;
    expect(xno.buySell).toBe("BUY");
    expect(xno.currency).toBe("BTC");
    expect(btc.buySell).toBe("SELL");
    expect(btc.currency).toBe("XNO");
    expect(parserMessages).toBeUndefined();
  });

  it.each([
    ["ETHDAI", "ETH", "DAI"],
    ["XBTCHF", "BTC", "CHF"],
  ])("%s (quote resolvable through ECB) → %s/%s with no warning", (pair, symbol, currency) => {
    const { trade, messages } = main(pair);
    expect(trade.symbol).toBe(symbol);
    expect(trade.currency).toBe(currency);
    expect(messages).toBeUndefined();
  });

  it("an unknown 6+ char pair keeps the last-3 guess but warns that it was not recognized", () => {
    const { trade, messages } = main("ABCDEF");
    expect(trade.symbol).toBe("ABC");
    expect(trade.currency).toBe("DEF");
    expect(messages).toHaveLength(1);
    expect(messages![0]!.id).toBe("kraken.unrecognized_pair");
    expect(messages![0]!.severity).toBe("warning");
    expect(messages![0]!.message).toContain("ABCDEF");
    expect(messages![0]!.message).toContain("ABC/DEF");
  });
});

describe("krakenParser — Ledgers CSV staking assets and Earn rewards", () => {
  const HEADER = '"txid","refid","time","type","subtype","aclass","asset","amount","fee","balance"';
  const row = (id: string, type: string, subtype: string, asset: string, amount = "1") =>
    `"${id}","R${id}","2024-06-01 00:00:00","${type}","${subtype}","currency","${asset}","${amount}","0","10"`;

  it.each([
    ["DOT.S", "DOT"],
    ["XTZ.S", "XTZ"],
    ["ADA.S", "ADA"],
    ["ETH2.S", "ETH"],
    ["ETH2", "ETH"],
    ["DOT28.S", "DOT"],
    ["KSM07.S", "KSM"],
    ["ATOM21.S", "ATOM"],
    ["XBT.M", "BTC"],
    ["SOL.F", "SOL"],
    ["NANO", "XNO"],
    ["NANO.S", "XNO"],
  ])("staking reward in %s is booked as %s", (asset, symbol) => {
    const result = krakenParser.parse([HEADER, row("L1", "staking", "", asset)].join("\n"));
    expect(result.cashTransactions).toHaveLength(1);
    expect(result.cashTransactions[0]!.symbol).toBe(symbol);
    expect(result.cashTransactions[0]!.currency).toBe(symbol);
  });

  it("an earn/reward row is one savings-base reward income", () => {
    const result = krakenParser.parse([
      HEADER,
      row("L1", "earn", "reward", "ETH", "0.01"),
      row("L2", "earn", "allocation", "ETH", "-1"),
      row("L3", "earn", "deallocation", "ETH", "1"),
    ].join("\n"));
    expect(result.cashTransactions).toHaveLength(1);
    const reward = result.cashTransactions[0]!;
    expect(reward.symbol).toBe("ETH");
    expect(reward.type).toBe("Crypto Reward Income");
    expect(reward.taxBucket).toBe("ahorro");
    expect(reward.amount).toBe("0.01");
    expect(result.parserMessages).toBeUndefined();
  });

  it("ledger rows of types the parser does not read are counted in an info message", () => {
    const result = krakenParser.parse([
      HEADER,
      row("L1", "rollover", "", "ZEUR", "-2"),
      row("L2", "custodytransfer", "", "XXBT", "0.02"),
      row("L3", "deposit", "", "ZEUR", "1000"),
      row("L4", "withdrawal", "", "ZEUR", "-10"),
      row("L5", "trade", "", "XXBT", "0.01"),
      row("L6", "transfer", "spottostaking", "DOT", "-5"),
      row("L7", "staking", "", "DOT.S", "0.1"),
    ].join("\n"));
    expect(result.cashTransactions).toHaveLength(1);
    expect(result.parserMessages).toHaveLength(1);
    const msg = result.parserMessages![0]!;
    expect(msg.id).toBe("kraken.ledger_rows_ignored");
    expect(msg.severity).toBe("info");
    expect(msg.message).toContain("rollover");
    expect(msg.message).toContain("custodytransfer");
    expect(msg.message).not.toContain("deposit");
    expect(msg.message).not.toContain("trade");
    expect(msg.context).toEqual({ count: "2", types: "rollover (1), custodytransfer (1)" });
  });
});

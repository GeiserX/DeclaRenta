import { describe, it, expect, beforeEach } from "vitest";
import {
  clearManualOpeningLots,
  clearManualRates,
  getManualRates,
  renderManualRatesPanel,
  setManualRate,
  getManualOpeningLots,
  renderManualOpeningLotsPanel,
  setManualOpeningLots,
  saveManualRates,
  saveManualOpeningLotGroups,
} from "../../src/web/manual-rates.js";
import { lookupRateInMap } from "../../src/engine/ecb.js";
import type { UnresolvedValuation } from "../../src/types/tax.js";

// Shim localStorage exactly as tests/web/profile.test.ts does (no jsdom).
let store: Record<string, string> = {};
beforeEach(() => {
  store = {};
  globalThis.localStorage = {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, val: string) => {
      store[key] = val;
    },

    removeItem: (key: string) => {
      store = Object.fromEntries(Object.entries(store).filter(([entryKey]) => entryKey !== key));
    },

    clear: () => {
      store = {};
    },
    get length() {
      return Object.keys(store).length;
    },
    key: (i: number) => Object.keys(store)[i] ?? null,
  };
});

const KEY = "declarenta_manual_rates";
const OPENING_LOTS_KEY = "declarenta_manual_opening_lots";

describe("setManualRate / getManualRates", () => {
  it("persists a quote and resolves it through getManualRates", () => {
    setManualRate("SOL", "2025-04-10", "40");
    const map = getManualRates();
    expect(lookupRateInMap(map, "2025-04-10", "SOL")!.toFixed(0)).toBe("40");
  });

  it("upper-cases a hand-typed lowercase currency", () => {
    setManualRate("sol", "2025-04-10", "40");
    expect(lookupRateInMap(getManualRates(), "2025-04-10", "SOL")).not.toBeNull();
  });

  it("normalizes a stablecoin ticker so the USD-keyed lookup matches", () => {
    setManualRate("USDT", "2025-04-10", "0.92");
    // Stored under USD; lookupRateInMap normalizes USDT→USD too.
    expect(lookupRateInMap(getManualRates(), "2025-04-10", "USDT")!.toFixed(2)).toBe("0.92");
    expect(lookupRateInMap(getManualRates(), "2025-04-10", "USD")!.toFixed(2)).toBe("0.92");
  });

  it("upserts (does not duplicate) when the same currency+date is saved twice", () => {
    setManualRate("SOL", "2025-04-10", "40");
    setManualRate("SOL", "2025-04-10", "42");
    const stored: unknown = JSON.parse(store[KEY]!);
    expect(Array.isArray(stored) && stored.length).toBe(1);
    expect(lookupRateInMap(getManualRates(), "2025-04-10", "SOL")!.toFixed(0)).toBe("42");
  });

  it("ignores an invalid (non-positive) rate rather than persisting it", () => {
    expect(setManualRate("SOL", "2025-04-10", "0")).toBe(false);
    expect(store[KEY]).toBeUndefined();
    expect(getManualRates().size).toBe(0);
  });

  it("returns true and canonicalizes a comma-decimal rate on persist", () => {
    expect(setManualRate("SOL", "2025-04-10", "142,50")).toBe(true);
    const stored = JSON.parse(store[KEY]!) as { eurPerUnit: string }[];
    expect(stored[0]!.eurPerUnit).toBe("142.50");
    expect(lookupRateInMap(getManualRates(), "2025-04-10", "SOL")!.toFixed(2)).toBe("142.50");
  });

  it("returns false for a non-numeric rate", () => {
    expect(setManualRate("SOL", "2025-04-10", "abc")).toBe(false);
  });
});

describe("getManualRates resilience", () => {
  it("returns an empty map when nothing is stored", () => {
    expect(getManualRates().size).toBe(0);
  });

  it("tolerates corrupt JSON in storage", () => {
    store[KEY] = "{not valid json";
    expect(getManualRates().size).toBe(0);
  });

  it("tolerates a non-array JSON payload", () => {
    store[KEY] = '{"currency":"SOL"}';
    expect(getManualRates().size).toBe(0);
  });

  it("skips malformed entries but keeps valid ones", () => {
    store[KEY] = JSON.stringify([{ currency: "SOL", date: "2025-04-10", eurPerUnit: "40" }, { currency: "BAD" }]);
    const map = getManualRates();
    expect(lookupRateInMap(map, "2025-04-10", "SOL")).not.toBeNull();
    expect(map.size).toBe(1);
  });
});

describe("clearManualRates", () => {
  it("empties getManualRates after a price was saved", () => {
    setManualRate("SOL", "2025-04-10", "40");
    clearManualRates();
    expect(store[KEY]).toBeUndefined();
    expect(getManualRates().size).toBe(0);
  });
});

describe("renderManualRatesPanel with nothing left to value", () => {
  it("renders nothing when no prices are saved", () => {
    expect(renderManualRatesPanel([])).toBe("");
  });

  it("lists the saved prices in a collapsed panel with an editable value and a clear button", () => {
    setManualRate("SOL", "2025-04-10", "30000");
    const html = renderManualRatesPanel([]);

    expect(html).toContain('<details class="crypto-rates-panel crypto-rates-stored-panel">');
    expect(html).toContain('data-currency="SOL"');
    expect(html).toContain('data-date="2025-04-10"');
    expect(html).toContain('value="30000"');
    expect(html).toContain('id="crypto-rates-save-btn"');
    expect(html).toContain('id="crypto-rates-clear-btn"');
  });

  it("offers the clear button next to Save while swaps still need a price and prices are saved", () => {
    const unresolved: UnresolvedValuation[] = [
      { symbol: "BTC", description: "BTC", currency: "ETH", date: "2025-05-01", quantity: "1", reason: "no-ecb" },
    ];
    expect(renderManualRatesPanel(unresolved)).not.toContain("crypto-rates-clear-btn");
    setManualRate("SOL", "2025-04-10", "40");
    const html = renderManualRatesPanel(unresolved);
    expect(html).toContain("crypto-rates-clear-btn");
    // The SOL price is for a swap that no longer needs one: it stays editable
    // in a collapsed list inside the same panel, with one Save button.
    expect(html).toContain('<details class="crypto-rates-stored-inline">');
    expect(html).toMatch(/data-currency="SOL"\s+data-date="2025-04-10"[\s\S]*value="40"/);
    expect(html.match(/id="crypto-rates-save-btn"/g)).toHaveLength(1);
  });

  it("does not list a saved price twice when its swap is still in the table", () => {
    setManualRate("ETH", "2025-05-01", "3000");
    const unresolved: UnresolvedValuation[] = [
      { symbol: "BTC", description: "BTC", currency: "ETH", date: "2025-05-01", quantity: "1", reason: "no-ecb" },
    ];
    const html = renderManualRatesPanel(unresolved);
    expect(html).not.toContain("crypto-rates-stored-inline");
    expect(html.match(/data-currency="ETH"/g)).toHaveLength(1);
  });
});

describe("setManualOpeningLots / getManualOpeningLots", () => {
  it("persists multiple opening lots for one transferred position", () => {
    const saved = setManualOpeningLots("US0378331005", [
      {
        symbol: "AAPL",
        description: "APPLE INC",
        isin: "US0378331005",
        assetCategory: "STK",
        currency: "USD",
        acquireDate: "2024-01-10",
        quantity: "14",
        pricePerShare: "100",
      },
      {
        symbol: "AAPL",
        description: "APPLE INC",
        isin: "US0378331005",
        assetCategory: "STK",
        currency: "USD",
        acquireDate: "2024-02-01",
        quantity: "3",
        pricePerShare: "200",
      },
    ]);

    expect(saved).toBe(2);
    const stored = JSON.parse(store[OPENING_LOTS_KEY]!) as { isin: string }[];
    expect(stored).toHaveLength(2);
    expect(getManualOpeningLots()).toHaveLength(2);
    expect(getManualOpeningLots()[0]!.isin).toBe("US0378331005");
  });

  it("ignores invalid opening lots", () => {
    const saved = setManualOpeningLots("US0378331005", [
      {
        symbol: "AAPL",
        description: "APPLE INC",
        isin: "US0378331005",
        assetCategory: "STK",
        currency: "USD",
        acquireDate: "2024-01-10",
        quantity: "0",
        pricePerShare: "100",
      },
    ]);

    expect(saved).toBe(0);
    expect(store[OPENING_LOTS_KEY]).toBeUndefined();
    expect(getManualOpeningLots()).toHaveLength(0);
  });

  it("skips malformed persisted opening lots without throwing", () => {
    store[OPENING_LOTS_KEY] = JSON.stringify([
      {
        symbol: "AAPL",
        description: "APPLE INC",
        isin: "US0378331005",
        assetCategory: "STK",
        currency: "USD",
        acquireDate: "2024-01-10",
        quantity: "14",
        pricePerShare: "100",
      },
      {
        symbol: null,
        description: 42,
        isin: null,
        assetCategory: {},
        currency: "USD",
        acquireDate: [],
        quantity: {},
        pricePerShare: "50",
      },
    ]);

    expect(() => getManualOpeningLots()).not.toThrow();
    expect(getManualOpeningLots()).toHaveLength(1);
    expect(getManualOpeningLots()[0]!.symbol).toBe("AAPL");
  });

  it("can clear saved opening lots", () => {
    setManualOpeningLots("US0378331005", [
      {
        symbol: "AAPL",
        description: "APPLE INC",
        isin: "US0378331005",
        assetCategory: "STK",
        currency: "USD",
        acquireDate: "2024-01-10",
        quantity: "14",
        pricePerShare: "100",
      },
    ]);

    clearManualOpeningLots();

    expect(store[OPENING_LOTS_KEY]).toBeUndefined();
    expect(getManualOpeningLots()).toHaveLength(0);
  });

  it("clears one persisted opening-lot group when saved with no valid rows", () => {
    setManualOpeningLots("US0378331005", [
      {
        symbol: "AAPL",
        description: "APPLE INC",
        isin: "US0378331005",
        assetCategory: "STK",
        currency: "USD",
        acquireDate: "2024-01-10",
        quantity: "14",
        pricePerShare: "100",
      },
    ]);
    setManualOpeningLots("US5949181045", [
      {
        symbol: "MSFT",
        description: "MICROSOFT CORP",
        isin: "US5949181045",
        assetCategory: "STK",
        currency: "USD",
        acquireDate: "2024-01-12",
        quantity: "5",
        pricePerShare: "200",
      },
    ]);

    expect(setManualOpeningLots("US0378331005", [])).toBe(1);

    const lots = getManualOpeningLots();
    expect(lots).toHaveLength(1);
    expect(lots[0]!.isin).toBe("US5949181045");
  });

  it("renders saved opening lots even without active missing-lot messages", () => {
    setManualOpeningLots("US0378331005", [
      {
        symbol: "AAPL",
        description: "APPLE INC",
        isin: "US0378331005",
        assetCategory: "STK",
        currency: "USD",
        acquireDate: "2024-01-10",
        quantity: "14",
        pricePerShare: "100",
      },
    ]);

    const html = renderManualOpeningLotsPanel([]);

    expect(html).toContain('<details class="manual-opening-lots-panel');
    expect(html).toContain("AAPL");
    expect(html).toContain("manual-opening-lots-clear-btn");
  });

  it("keeps the panel open when there are active missing-lot issues", () => {
    const html = renderManualOpeningLotsPanel([
      {
        id: "fifo.insufficient_lots",
        severity: "warning",
        message: "missing lots",
        context: {
          symbol: "AAPL",
          description: "APPLE INC",
          isin: "US0378331005",
          assetCategory: "STK",
          currency: "USD",
          date: "2025-03-10",
          quantity: "14",
        },
      },
    ]);

    expect(html).toContain('<details class="manual-opening-lots-panel crypto-rates-panel" open>');
  });

  it("caps manual opening lot dates at today", () => {
    const today = new Date().toISOString().slice(0, 10);
    const html = renderManualOpeningLotsPanel([
      {
        id: "fifo.insufficient_lots",
        severity: "warning",
        message: "missing lots",
        context: {
          symbol: "AAPL",
          description: "APPLE INC",
          isin: "US0378331005",
          assetCategory: "STK",
          currency: "USD",
          date: "2025-03-10",
          quantity: "14",
        },
      },
    ]);

    expect(html).toContain(`type="date" max="${today}"`);
  });
});

describe("a write the browser refuses is not counted as saved (#472)", () => {
  const refuse = () => {
    globalThis.localStorage.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  };
  const lot = (quantity: string, isin = "US0378331005") => ({
    symbol: "AAPL",
    description: "APPLE INC",
    isin,
    assetCategory: "STK",
    currency: "USD",
    acquireDate: "2024-01-10",
    quantity,
    pricePerShare: "100",
  });

  it("setManualRate and saveManualRates", () => {
    refuse();
    expect(setManualRate("SOL", "2025-04-10", "40")).toBe(false);
    expect(saveManualRates([{ currency: "SOL", date: "2025-04-10", eurPerUnit: "40" }])).toEqual({ saved: 0, written: false, stale: 0 });
    expect(store[KEY]).toBeUndefined();
  });

  it("an invalid quote alone needs no write and is no failure", () => {
    refuse();
    expect(saveManualRates([{ currency: "SOL", date: "2025-04-10", eurPerUnit: "abc" }])).toEqual({ saved: 0, written: true, stale: 0 });
  });

  it("saveManualRates stores several quotes in one write", () => {
    let writes = 0;
    globalThis.localStorage.setItem = (k: string, v: string) => {
      writes++;
      store[k] = v;
    };
    expect(saveManualRates([
      { currency: "SOL", date: "2025-04-10", eurPerUnit: "40" },
      { currency: "ETH", date: "2025-05-01", eurPerUnit: "3000" },
      { currency: "ETH", date: "2025-05-02", eurPerUnit: "0" },
    ])).toEqual({ saved: 2, written: true, stale: 0 });
    expect(writes).toBe(1);
    expect(JSON.parse(store[KEY]!)).toHaveLength(2);
  });

  it("setManualOpeningLots and saveManualOpeningLotGroups", () => {
    refuse();
    expect(setManualOpeningLots("US0378331005", [lot("14")])).toBe(0);
    expect(saveManualOpeningLotGroups([{ groupKey: "US0378331005", lots: [lot("14")] }])).toEqual({ saved: 0, written: false });
    expect(store[OPENING_LOTS_KEY]).toBeUndefined();
  });

  it("saveManualOpeningLotGroups writes every group at once and keeps the per-group counting", () => {
    setManualOpeningLots("US0378331005", [lot("14")]);
    const result = saveManualOpeningLotGroups([
      { groupKey: "US0378331005", lots: [lot("", "US0378331005")] }, // emptied: counts 1
      { groupKey: "US5949181045", lots: [lot("3", "US5949181045"), lot("4", "US5949181045")] },
    ]);
    expect(result).toEqual({ saved: 3, written: true });
    expect(getManualOpeningLots().map((l) => l.quantity)).toEqual(["3", "4"]);
  });
});

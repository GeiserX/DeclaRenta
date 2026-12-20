// @vitest-environment jsdom
/**
 * The manual-price and opening-lot panels with prices and lots saved under
 * Nano's old ticker (NANO) beside its current one (XNO). Both name one coin,
 * so the panels show one price per day, never let a stale NANO row overwrite
 * an XNO price, and keep every saved lot with its own currency.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  bindManualOpeningLotsPanel,
  bindManualRatesPanel,
  clearManualRates,
  getManualOpeningLots,
  getManualRates,
  renderManualOpeningLotsPanel,
  renderManualRatesPanel,
  saveManualRates,
  setManualRate,
  readOpeningLotsDraft,
  applyOpeningLotsDraft,
} from "../../src/web/manual-rates.js";
import type { ManualOpeningLot, UnresolvedValuation } from "../../src/types/tax.js";

const RATES_KEY = "declarenta_manual_rates";
const LOTS_KEY = "declarenta_manual_opening_lots";
const DAY = "2025-06-10";

const stored = (): { currency: string; date: string; eurPerUnit: string }[] =>
  JSON.parse(localStorage.getItem(RATES_KEY) ?? "[]") as { currency: string; date: string; eurPerUnit: string }[];
const storeRates = (rates: unknown[]): void => {
  localStorage.setItem(RATES_KEY, JSON.stringify(rates));
};
const xnoRow = (date = DAY): UnresolvedValuation =>
  ({ symbol: "XNO", description: "Nano", date, quantity: "10", currency: "XNO" }) as UnresolvedValuation;

function mount(html: string): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.replaceChildren(container);
  return container;
}

/** In-memory storage, as panel-saved-label.test.ts uses: Node 25+ has its own `localStorage` global. */
function memoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => {
      store.set(key, val);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
  };
}

function ratesPanel(unresolved: UnresolvedValuation[]): { container: HTMLElement; saves: string[] } {
  const container = mount(renderManualRatesPanel(unresolved));
  const saves: string[] = [];
  bindManualRatesPanel(container, (a) => {
    saves.push(a);
  });
  return { container, saves };
}

const rateInputs = (c: HTMLElement) => [...c.querySelectorAll<HTMLInputElement>(".crypto-rate-input")];
const save = (c: HTMLElement, id: string): void => {
  c.querySelector<HTMLButtonElement>(id)!.click();
};

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
});

describe("prefill of an unresolved row", () => {
  it("an XNO price wins over a NANO price of the same day", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }, { currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    expect(rateInputs(ratesPanel([xnoRow()]).container)[0]!.value).toBe("3");
    storeRates([{ currency: "XNO", date: DAY, eurPerUnit: "3" }, { currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    expect(rateInputs(ratesPanel([xnoRow()]).container)[0]!.value).toBe("3");
  });

  it("falls back to the NANO price when no XNO price is saved", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    expect(rateInputs(ratesPanel([xnoRow()]).container)[0]!.value).toBe("2");
  });

  it("ignores a price of another day or another coin, and an unreadable saved entry", () => {
    storeRates([
      { currency: "NANO", date: "2025-06-11", eurPerUnit: "2" },
      { currency: "BTC", date: DAY, eurPerUnit: "90000" },
      { currency: "XNO", date: DAY, eurPerUnit: 3 },
    ]);
    expect(rateInputs(ratesPanel([xnoRow()]).container)[0]!.value).toBe("");
  });

  it("does not list the NANO price it already shows a second time", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }, { currency: "BTC", date: DAY, eurPerUnit: "90000" }]);
    const inputs = rateInputs(ratesPanel([xnoRow()]).container);
    expect(inputs.map((i) => `${i.dataset.currency}=${i.value}`)).toEqual(["XNO=2", "BTC=90000"]);
  });
});

describe("saveManualRates with NANO and XNO", () => {
  it("saving XNO removes the NANO price of that day", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }, { currency: "NANO", date: "2025-06-11", eurPerUnit: "5" }]);
    expect(saveManualRates([{ currency: "XNO", date: DAY, eurPerUnit: "3" }])).toEqual({ saved: 1, written: true, stale: 0 });
    expect(stored()).toEqual([
      { currency: "NANO", date: "2025-06-11", eurPerUnit: "5" },
      { currency: "XNO", date: DAY, eurPerUnit: "3" },
    ]);
  });

  it("a NANO price saved on purpose replaces the XNO price, as the last write", () => {
    storeRates([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    expect(saveManualRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]).saved).toBe(1);
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "2" }]);
    expect(getManualRates().get(DAY)?.get("XNO")).toBe("2");
  });

  it("an unchanged row never writes its older price over one saved since", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }, { currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    expect(saveManualRates([{ currency: "NANO", date: DAY, eurPerUnit: "2", unchangedFrom: "2" }])).toEqual({ saved: 0, written: true, stale: 1 });
    // The newer XNO price stays, and the NANO copy it beats is gone.
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
  });

  it("an unchanged row whose price is still stored is saved again (and moved to XNO)", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    expect(saveManualRates([{ currency: "NANO", date: DAY, eurPerUnit: "2,0", unchangedFrom: "2" }])).toEqual({ saved: 1, written: true, stale: 0 });
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "2.0" }]);
  });

  it("repeated NANO prices keep the last one, in one batch and in two calls, as the engine reads them", () => {
    saveManualRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }, { currency: "NANO", date: DAY, eurPerUnit: "4" }]);
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "4" }]);
    localStorage.clear();
    setManualRate("NANO", DAY, "2");
    setManualRate("NANO", DAY, "4");
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "4" }]);
  });

  it("in one batch XNO wins over NANO in any order, and an edited row wins over an unchanged one", () => {
    saveManualRates([{ currency: "XNO", date: DAY, eurPerUnit: "3" }, { currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    localStorage.clear();
    saveManualRates([
      { currency: "XNO", date: DAY, eurPerUnit: "5" },
      { currency: "XNO", date: DAY, eurPerUnit: "3", unchangedFrom: "3" },
    ]);
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "5" }]);
  });

  it("keeps other coins of the day, replaces a padded old ticker, and goes on after a stale row", () => {
    storeRates([
      { currency: "BTC", date: DAY, eurPerUnit: "100" },
      { currency: " nano ", date: ` ${DAY}`, eurPerUnit: "1" },
    ]);
    expect(saveManualRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]).saved).toBe(1);
    expect(stored()).toEqual([
      { currency: "BTC", date: DAY, eurPerUnit: "100" },
      { currency: "XNO", date: DAY, eurPerUnit: "2" },
    ]);
    storeRates([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    expect(saveManualRates([
      { currency: "NANO", date: DAY, eurPerUnit: "2", unchangedFrom: "2" },
      { currency: "SOL", date: DAY, eurPerUnit: "50" },
    ])).toEqual({ saved: 1, written: true, stale: 1 });
    expect(stored()).toEqual([
      { currency: "XNO", date: DAY, eurPerUnit: "3" },
      { currency: "SOL", date: DAY, eurPerUnit: "50" },
    ]);
  });

  it("an unreadable XNO price does not hide a readable NANO price, in the panel or the engine", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }, { currency: "XNO", date: DAY, eurPerUnit: "abc" }]);
    expect(rateInputs(ratesPanel([xnoRow()]).container)[0]!.value).toBe("2");
    expect(rateInputs(ratesPanel([]).container).map((i) => i.value)).toEqual(["2"]);
    expect(getManualRates().get(DAY)?.get("XNO")).toBe("2");
  });

  it("the stored-price panel shows the last of repeated NANO prices, as the engine does", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }, { currency: "NANO", date: DAY, eurPerUnit: "4" }]);
    expect(rateInputs(ratesPanel([]).container).map((i) => i.value)).toEqual(["4"]);
    expect(getManualRates().get(DAY)?.get("XNO")).toBe("4");
  });

  it("the stored-price panel shows one row per coin and day, and an edit of the NANO row is kept as XNO", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    const { container, saves } = ratesPanel([]);
    const inputs = rateInputs(container);
    expect(inputs.map((i) => i.dataset.currency)).toEqual(["NANO"]);
    inputs[0]!.value = "3";
    save(container, "#crypto-rates-save-btn");
    expect(saves).toEqual(["save"]);
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
  });

  it("a legacy NANO entry beside an XNO entry is not shown, so Save keeps the XNO price", () => {
    storeRates([{ currency: "XNO", date: DAY, eurPerUnit: "2" }, { currency: "NANO", date: DAY, eurPerUnit: "9" }]);
    const { container } = ratesPanel([]);
    const inputs = rateInputs(container);
    expect(inputs.map((i) => `${i.dataset.currency}=${i.value}`)).toEqual(["XNO=2"]);
    inputs[0]!.value = "3";
    save(container, "#crypto-rates-save-btn");
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
  });

  it("saved prices stay editable", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }, { currency: "SOL", date: "2025-06-11", eurPerUnit: "50" }]);
    for (const input of rateInputs(ratesPanel([xnoRow()]).container)) {
      expect(input.readOnly).toBe(false);
      expect(input.disabled).toBe(false);
    }
  });
});

describe("a panel drawn before another tab saved an XNO price", () => {
  const savedLabel = (c: HTMLElement) => c.querySelector<HTMLElement>(".crypto-rates-saved-msg")!;

  it("an unchanged NANO row keeps the newer XNO price, shows no «Guardado» and redraws", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    const { container, saves } = ratesPanel([]);
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }, { currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    save(container, "#crypto-rates-save-btn");
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    expect(savedLabel(container).hidden).toBe(true);
    expect(saves).toEqual(["refresh"]);
  });

  it("a NANO row the user edits is saved as XNO", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    const { container, saves } = ratesPanel([]);
    storeRates([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    rateInputs(container)[0]!.value = "4";
    save(container, "#crypto-rates-save-btn");
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "4" }]);
    expect(savedLabel(container).hidden).toBe(false);
    expect(saves).toEqual(["save"]);
  });

  it("a second edit before the redraw is saved too", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    const { container, saves } = ratesPanel([]);
    const input = rateInputs(container)[0]!;
    input.value = "4";
    save(container, "#crypto-rates-save-btn");
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "4" }]);
    expect(input.dataset.currency).toBe("XNO");
    expect(input.dataset.initialValue).toBe("4");
    input.value = "5";
    save(container, "#crypto-rates-save-btn");
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "5" }]);
    expect(saves).toEqual(["save", "save"]);
  });

  it("an unchanged XNO row prefilled from NANO keeps the newer XNO price", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    const { container, saves } = ratesPanel([xnoRow()]);
    expect(rateInputs(container)[0]!.value).toBe("2");
    storeRates([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    save(container, "#crypto-rates-save-btn");
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    expect(savedLabel(container).hidden).toBe(true);
    expect(saves).toEqual(["refresh"]);
  });

  it("control: an unchanged row whose price nobody changed still saves, with «Guardado»", () => {
    storeRates([{ currency: "XNO", date: DAY, eurPerUnit: "2" }]);
    const { container, saves } = ratesPanel([xnoRow()]);
    save(container, "#crypto-rates-save-btn");
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "2" }]);
    expect(savedLabel(container).hidden).toBe(false);
    expect(saves).toEqual(["save"]);
  });
});

describe("opening lots of NANO and XNO", () => {
  const lot = (symbol: string, currency: string, price = "1.50"): ManualOpeningLot => ({
    symbol, description: "Nano", isin: "", assetCategory: "CRYPTO", currency,
    acquireDate: "2024-01-10", quantity: "5", pricePerShare: price,
  });
  const lotsPanel = (): HTMLElement => {
    const container = mount(renderManualOpeningLotsPanel([]));
    bindManualOpeningLotsPanel(container, () => {});
    return container;
  };
  const savedLots = () => getManualOpeningLots().map((l) => `${l.symbol} ${l.quantity}@${l.pricePerShare} ${l.currency}`);

  it("a Save keeps each lot's own currency", () => {
    localStorage.setItem(LOTS_KEY, JSON.stringify([lot("NANO", "EUR"), lot("XNO", "USD", "1.60")]));
    const container = lotsPanel();
    const rows = [...container.querySelectorAll<HTMLTableRowElement>(".manual-opening-lot-row")];
    expect(rows.map((r) => r.dataset.lotCurrency)).toEqual(["EUR", "USD"]);
    expect(rows.map((r) => r.querySelector<HTMLElement>(".manual-opening-lot-currency")!.hidden)).toEqual([true, false]);
    save(container, "#manual-opening-lots-save-btn");
    expect(savedLots()).toEqual(["XNO 5@1.5 EUR", "XNO 5@1.6 USD"]);
  });

  it("a Save keeps two lots that look the same", () => {
    localStorage.setItem(LOTS_KEY, JSON.stringify([lot("NANO", "EUR"), lot("XNO", "EUR")]));
    save(lotsPanel(), "#manual-opening-lots-save-btn");
    expect(savedLots()).toEqual(["XNO 5@1.5 EUR", "XNO 5@1.5 EUR"]);
  });

  it("a redraw keeps each typed row's currency, and a new row takes the group's", () => {
    localStorage.setItem(LOTS_KEY, JSON.stringify([lot("NANO", "EUR"), lot("XNO", "USD", "1.60")]));
    const before = lotsPanel();
    before.querySelector<HTMLButtonElement>(".manual-opening-lot-add")!.click();
    const draft = readOpeningLotsDraft(before.querySelector<HTMLElement>(".manual-opening-lots-panel")!);
    expect([...draft.groups.values()][0]!.map((r) => r.currency)).toEqual(["EUR", "USD", "EUR"]);

    localStorage.setItem(LOTS_KEY, JSON.stringify([lot("NANO", "EUR")]));
    const after = lotsPanel();
    applyOpeningLotsDraft(after.querySelector<HTMLElement>(".manual-opening-lots-panel")!, draft);
    const rows = [...after.querySelectorAll<HTMLTableRowElement>(".manual-opening-lot-row")];
    expect(rows.map((r) => r.dataset.lotCurrency)).toEqual(["EUR", "USD", "EUR"]);
    expect(rows[1]!.querySelector<HTMLElement>(".manual-opening-lot-currency")!.hidden).toBe(false);
    rows[2]!.querySelector<HTMLInputElement>("[data-field='acquireDate']")!.value = "2024-02-01";
    rows[2]!.querySelector<HTMLInputElement>("[data-field='quantity']")!.value = "1";
    rows[2]!.querySelector<HTMLInputElement>("[data-field='pricePerShare']")!.value = "2";
    save(after, "#manual-opening-lots-save-btn");
    expect(savedLots()).toEqual(["XNO 5@1.5 EUR", "XNO 5@1.6 USD", "XNO 1@2 EUR"]);
  });
});

describe("Manual price normalization parity and external-clear protection", () => {
  it("engine, panel, and untouched Save agree on padded currency and padded date entries", () => {
    for (const [label, paddedEntry, expected] of [
      ["padded currency", { currency: " XNO ", date: DAY, eurPerUnit: "8" }, "8"],
      ["padded date", { currency: "XNO", date: ` ${DAY} `, eurPerUnit: "3" }, "3"],
    ] as const) {
      localStorage.clear();
      storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }, paddedEntry]);

      // Engine before untouched Save reads the same price the panel shows.
      expect(getManualRates().get(DAY)?.get("XNO"), label).toBe(expected);

      const box = mount(renderManualRatesPanel([xnoRow()]));
      const input = box.querySelector<HTMLInputElement>(".crypto-rate-input")!;
      expect(input.value, label).toBe(expected);

      const onSave = vi.fn();
      bindManualRatesPanel(box, onSave);
      box.querySelector<HTMLButtonElement>("#crypto-rates-save-btn")!.click();

      // Untouched Save preserves the exact same engine valuation and stores clean canonical keys.
      expect(getManualRates().get(DAY)?.get("XNO"), label).toBe(expected);
      expect(stored(), label).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: expected }]);
    }
  });

  it("does not resurrect an externally cleared price when saving an unrelated new price", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    const solRow = { symbol: "SOL", description: "Solana", date: DAY, quantity: "1", currency: "SOL" } as UnresolvedValuation;
    const box = mount(renderManualRatesPanel([solRow]));
    const onSave = vi.fn();
    bindManualRatesPanel(box, onSave);

    // Another tab clears all stored prices before the user fills in SOL.
    clearManualRates();
    const solInput = box.querySelector<HTMLInputElement>('.crypto-rate-input[data-currency="SOL"]')!;
    solInput.value = "55";
    box.querySelector<HTMLButtonElement>("#crypto-rates-save-btn")!.click();

    expect(stored()).toEqual([{ currency: "SOL", date: DAY, eurPerUnit: "55" }]);
    expect(onSave).toHaveBeenCalledWith("save");
  });

  it("resets data-initial-value on local Clear so re-entering the same price before redraw saves it", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    const box = mount(renderManualRatesPanel([xnoRow()]));
    const onSave = vi.fn();
    bindManualRatesPanel(box, onSave);

    box.querySelector<HTMLButtonElement>("#crypto-rates-clear-btn")!.click();
    expect(onSave).toHaveBeenLastCalledWith("clear");
    expect(stored()).toEqual([]);

    // User re-enters the exact price that was cleared before the panel redraws.
    const input = box.querySelector<HTMLInputElement>(".crypto-rate-input")!;
    expect(input.dataset.initialValue).toBe("");
    input.value = "2";
    box.querySelector<HTMLButtonElement>("#crypto-rates-save-btn")!.click();

    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "2" }]);
    expect(onSave).toHaveBeenLastCalledWith("save");
  });

  it("scopes stale cleanup to the matching date and keeps exact-ticker prefill date-isolated", () => {
    const otherDay = "2025-06-11";
    storeRates([
      { currency: "NANO", date: DAY, eurPerUnit: "2" },
      { currency: "XNO", date: DAY, eurPerUnit: "3" },
      { currency: "NANO", date: otherDay, eurPerUnit: "7" },
    ]);
    const res = saveManualRates([{ currency: "NANO", date: DAY, eurPerUnit: "2", unchangedFrom: "2" }]);
    expect(res).toEqual({ saved: 0, written: true, stale: 1 });
    // Stale cleanup drops NANO on DAY only, leaving otherDay untouched.
    expect(stored()).toEqual([
      { currency: "XNO", date: DAY, eurPerUnit: "3" },
      { currency: "NANO", date: otherDay, eurPerUnit: "7" },
    ]);

    // Exact-ticker XNO on DAY must not prefill an unresolved XNO row on another date.
    localStorage.clear();
    storeRates([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    const box = mount(renderManualRatesPanel([xnoRow(otherDay)]));
    const input = box.querySelector<HTMLInputElement>(`.crypto-rate-input[data-date="${otherDay}"]`)!;
    expect(input.value).toBe("");
  });
});

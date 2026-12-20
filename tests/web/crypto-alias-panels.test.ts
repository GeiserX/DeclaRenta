// @vitest-environment jsdom
/**
 * The manual-price and opening-lot panels with prices and lots saved under
 * Nano's old ticker (NANO) beside its current one (XNO). Both name one coin,
 * so the panels show one price per day, never let a stale NANO row overwrite
 * an XNO price, and keep every saved lot with its own currency.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  bindManualOpeningLotsPanel,
  bindManualRatesPanel,
  getManualOpeningLots,
  getManualRates,
  renderManualOpeningLotsPanel,
  renderManualRatesPanel,
  saveManualRates,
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
  localStorage.clear();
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
    expect(saveManualRates([{ currency: "XNO", date: DAY, eurPerUnit: "3" }])).toEqual({ saved: 1, written: true });
    expect(stored()).toEqual([
      { currency: "NANO", date: "2025-06-11", eurPerUnit: "5" },
      { currency: "XNO", date: DAY, eurPerUnit: "3" },
    ]);
  });

  it("a stale NANO price never overwrites a saved XNO price", () => {
    storeRates([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    saveManualRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
    expect(getManualRates().get(DAY)?.get("XNO")).toBe("3");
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

  it("a stale panel's unchanged NANO row does not overwrite an XNO price saved since", () => {
    storeRates([{ currency: "NANO", date: DAY, eurPerUnit: "2" }]);
    const { container } = ratesPanel([]);
    storeRates([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]); // saved in another tab
    save(container, "#crypto-rates-save-btn");
    expect(stored()).toEqual([{ currency: "XNO", date: DAY, eurPerUnit: "3" }]);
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

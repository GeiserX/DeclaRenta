import Decimal from "decimal.js";
import { normalizeDate } from "./dates.js";
import { normalizeDecimalString } from "./manual-rates.js";
import { tradeOutOfRange } from "./amount-range.js";
import { canonicalCryptoSymbol, isCryptoSymbolAlias } from "./crypto-aliases.js";
import type { Trade } from "../types/ibkr.js";
import type { ManualOpeningLot } from "../types/tax.js";

export type { ManualOpeningLot };

type ManualOpeningLotIdentity = Pick<ManualOpeningLot, "symbol" | "isin" | "assetCategory" | "conid">;

/** Match the FIFO engine's grouping key so stored manual lots target the same queue. */
export function manualOpeningLotKey(lot: ManualOpeningLotIdentity): string {
  const assetCategory = lot.assetCategory.trim().toUpperCase();
  const symbol = lot.symbol.trim().toUpperCase();
  const isin = lot.isin.trim().toUpperCase();
  const conid = (lot.conid ?? "").trim();
  // A lot saved under a coin's old ticker (NANO) belongs to the coin's pool (XNO).
  if (assetCategory === "CRYPTO") return `CRYPTO:${canonicalCryptoSymbol(symbol)}`;
  if (isin) return isin;
  if (conid) return `${assetCategory}:conid:${conid}`;
  return `${assetCategory}:${symbol}`;
}

/**
 * Normalize and validate one manual opening lot entered by the user.
 *
 * Tolerates raw UI/localStorage data (`unknown` strings, comma decimals,
 * YYYYMMDD dates) and returns a canonical shape or null when the entry is not
 * usable for FIFO.
 */
export function normalizeManualOpeningLot(lot: ManualOpeningLot): ManualOpeningLot | null {
  const asString = (value: unknown): string => (typeof value === "string" ? value : "");

  const description = asString(lot.description).trim();
  const isin = asString(lot.isin).trim().toUpperCase();
  const conid = asString(lot.conid).trim() || undefined;
  const assetCategory = asString(lot.assetCategory).trim().toUpperCase();
  // FIFO keys a coin on its current ticker: a lot typed or stored as NANO
  // must cover a sale of XNO. Other assets keep the symbol as typed.
  const typedSymbol = asString(lot.symbol).trim();
  const symbol = assetCategory === "CRYPTO" && isCryptoSymbolAlias(typedSymbol) ? canonicalCryptoSymbol(typedSymbol) : typedSymbol;
  const currency = asString(lot.currency).trim().toUpperCase();
  const acquireDate = normalizeDate(asString(lot.acquireDate).trim());
  const quantityRaw = normalizeDecimalString(asString(lot.quantity));
  const priceRaw = normalizeDecimalString(asString(lot.pricePerShare));

  if (!assetCategory || !currency || !acquireDate) return null;
  if (!symbol && !isin && !conid) return null;

  let quantity: Decimal;
  let pricePerShare: Decimal;
  try {
    quantity = new Decimal(quantityRaw);
    pricePerShare = new Decimal(priceRaw);
  } catch {
    return null;
  }

  if (!quantity.isFinite() || !pricePerShare.isFinite()) return null;
  if (!quantity.greaterThan(0) || !pricePerShare.greaterThan(0)) return null;
  // A quantity, price or cost no broker writes (`tradeOutOfRange`: more than 20
  // integer digits, or below 10^-20) is no lot: decimal.js reads
  // "1e1000000000" as finite, and the lot's cost reached FIFO and every
  // output (#470). The web form marks the row invalid.
  if (tradeOutOfRange({
    quantity: quantity.toString(), tradePrice: pricePerShare.toString(),
    multiplier: "1", commission: "0", taxes: "0", tradeMoney: "0",
  })) return null;

  return {
    symbol,
    description,
    isin,
    ...(conid ? { conid } : {}),
    assetCategory,
    currency,
    acquireDate,
    quantity: quantity.toString(),
    pricePerShare: pricePerShare.toString(),
  };
}

/** Narrow arbitrary parsed JSON to validated manual opening lots. */
export function coerceManualOpeningLots(parsed: unknown): ManualOpeningLot[] {
  if (!Array.isArray(parsed)) return [];
  const lots: ManualOpeningLot[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const normalized = normalizeManualOpeningLot(item as ManualOpeningLot);
    if (normalized) lots.push(normalized);
  }
  return lots;
}

/**
 * Convert validated opening lots into synthetic BUY trades for the FIFO engine.
 *
 * These trades exist only inside report generation; they are never written back
 * to the parsed broker statement.
 */
export function buildManualOpeningLotTrades(lots: ManualOpeningLot[]): Trade[] {
  return lots.map((lot, index) => {
    const quantity = new Decimal(lot.quantity);
    const pricePerShare = new Decimal(lot.pricePerShare);
    const total = quantity.mul(pricePerShare);
    return {
      tradeID: `MANUAL-LOT-${index + 1}`,
      accountId: "MANUAL",
      ...(lot.conid ? { conid: lot.conid } : {}),
      symbol: lot.symbol,
      description: lot.description,
      isin: lot.isin,
      assetCategory: lot.assetCategory as Trade["assetCategory"],
      currency: lot.currency,
      tradeDate: lot.acquireDate,
      settlementDate: lot.acquireDate,
      quantity: quantity.toString(),
      tradePrice: pricePerShare.toString(),
      tradeMoney: total.toString(),
      proceeds: total.toString(),
      cost: total.toString(),
      fifoPnlRealized: "0",
      fxRateToBase: "0",
      buySell: "BUY",
      openCloseIndicator: "O",
      exchange: "MANUAL",
      commissionCurrency: lot.currency,
      commission: "0",
      taxes: "0",
      multiplier: "1",
      notes: "manual-opening-lot",
    };
  });
}

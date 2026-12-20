/**
 * Shared manual crypto-rate parsing.
 *
 * Both the web UI (localStorage) and the CLI (`--crypto-rates`) let the user
 * supply EUR-per-unit quotes for crypto↔crypto permutas that have no ECB rate.
 * This module is the single source of truth for turning those raw quotes into
 * an EcbRateMap, so the validation/normalization rules can't drift between the
 * two entry points.
 *
 * Rules applied to every quote:
 *   - date    → normalized to YYYY-MM-DD (accepts YYYYMMDD and IBKR datetimes)
 *   - currency→ upper-cased AND stablecoin-normalized (USDT→USD) so the key
 *     matches how lookups resolve currencies; otherwise a hand-typed "USDT"
 *     would be stored under a key the lookup never queries. A coin's old
 *     ticker becomes its current one (NANO→XNO, `crypto-aliases.ts`), as the
 *     parsers write it.
 *   - eurPerUnit → validated with Decimal; non-finite or ≤0 entries dropped,
 *     and so is a rate no price reaches (more than 20 integer digits, or below
 *     10^-20, `numberTextOutOfRange`): decimal.js reads "1e1000000000" as
 *     finite, and a sale valued with it ran the CLI out of memory (#470).
 */

import Decimal from "decimal.js";
import type { EcbRateMap } from "../types/ecb.js";
import type { ManualRateQuote } from "../types/tax.js";
import { normalizeDate } from "./dates.js";
import { normalizeCurrency } from "./ecb.js";
import { numberTextOutOfRange } from "./amount-range.js";
import { canonicalCryptoSymbol, isCryptoSymbolAlias } from "./crypto-aliases.js";

export type { ManualRateQuote };

/**
 * Normalize a human-typed decimal string to the dot-decimal form decimal.js
 * accepts. Spanish/EU users type "142,50" or "1.234,56"; we strip thousands
 * separators (spaces, NBSP, thin space) and convert a comma decimal mark to a
 * dot. A dot after the last comma ("1,234.56") is the decimal mark, so the
 * commas are thousands. A dot-only string (already canonical) passes through
 * untouched. Shared by every hand-typed amount (manual rates, opening lots).
 */
export function normalizeDecimalString(raw: string): string {
  let s = raw.trim().replace(/[\s  ]/g, "");
  const lastComma = s.lastIndexOf(",");
  if (lastComma >= 0 && s.lastIndexOf(".") > lastComma) {
    // "1,234.56" → the dot is the decimal mark, commas are thousands.
    s = s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    // Comma present → treat comma as the decimal mark and dots as thousands.
    s = s.replace(/\./g, "").replace(",", ".");
  }
  return s;
}

/**
 * Validate and normalize a single quote. Returns null if the quote is unusable
 * (bad shape or non-positive/non-finite rate) so callers can skip it. The
 * stored eurPerUnit is canonicalized to dot-decimal so every consumer parses it
 * identically with decimal.js.
 */
export function normalizeManualQuote(
  quote: ManualRateQuote,
): { date: string; currency: string; eurPerUnit: string } | null {
  const eurPerUnit = normalizeDecimalString(quote.eurPerUnit);
  let rate: Decimal;
  try {
    rate = new Decimal(eurPerUnit);
  } catch {
    return null;
  }
  if (!rate.isFinite() || rate.lessThanOrEqualTo(0)) return null;
  if (numberTextOutOfRange(eurPerUnit)) return null;

  const currency = normalizeCurrency(quote.currency.trim().toUpperCase());
  return {
    date: normalizeDate(quote.date.trim()),
    currency: isCryptoSymbolAlias(currency) ? canonicalCryptoSymbol(currency) : currency,
    eurPerUnit,
  };
}

/**
 * Build an EcbRateMap (date → currency → EUR-per-1-unit) from raw quotes.
 * Invalid entries are silently skipped. Later quotes for the same currency+date
 * win (last-write-wins), matching how the UI upserts a single row. A quote
 * stored under a coin's old ticker (NANO) values the coin (XNO) only when no
 * quote names the current ticker for that date: the current one is the newer
 * entry, typed after the rename.
 */
export function buildManualRateMap(quotes: ManualRateQuote[]): EcbRateMap {
  const map: EcbRateMap = new Map();
  const explicit = new Set<string>();
  for (const quote of quotes) {
    const norm = normalizeManualQuote(quote);
    if (norm === null) continue;
    const key = `${norm.date}|${norm.currency}`;
    const fromAlias = isCryptoSymbolAlias(quote.currency);
    if (fromAlias && explicit.has(key)) continue;
    if (!fromAlias) explicit.add(key);
    if (!map.has(norm.date)) map.set(norm.date, new Map());
    map.get(norm.date)!.set(norm.currency, norm.eurPerUnit);
  }
  return map;
}

/**
 * Narrow arbitrary parsed JSON to ManualRateQuote[]. Tolerates corrupt data:
 * non-arrays yield [], and entries missing the three string fields are dropped.
 */
export function coerceManualQuotes(parsed: unknown): ManualRateQuote[] {
  if (!Array.isArray(parsed)) return [];
  const quotes: ManualRateQuote[] = [];
  for (const raw of parsed as unknown[]) {
    if (raw == null || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    if (
      typeof rec.currency === "string" &&
      typeof rec.date === "string" &&
      typeof rec.eurPerUnit === "string"
    ) {
      quotes.push({ currency: rec.currency, date: rec.date, eurPerUnit: rec.eurPerUnit });
    }
  }
  return quotes;
}

/**
 * Crypto tickers that one coin carries under two names.
 *
 * FIFO, anti-churning (art. 33.5.e LIRPF) and Modelo 721 key a coin by its
 * ticker (`CRYPTO:${symbol}`). A coin that a broker still lists under an old
 * ticker opens a second pool: its sale finds no lot bought at another broker
 * under the new ticker, and is booked at cost 0. Each alias maps the old
 * ticker to the one the coin uses today.
 *
 * - NANO → XNO: Nano was XRB before 2018, NANO from 2018 to November 2021,
 *   and XNO since. Kraken and older Binance exports still write NANO.
 *
 * Only a rename of the same coin goes here. A ticker that later named another
 * coin (LUNA, now Terra 2.0) or a swap to a new token (MATIC to POL) needs a
 * date, so it is out of this table.
 */
import type { Statement } from "../types/broker.js";

export const CRYPTO_SYMBOL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  NANO: "XNO",
});

/** The coin's current ticker: trimmed, upper-cased and with any alias resolved. */
export function canonicalCryptoSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  return CRYPTO_SYMBOL_ALIASES[upper] ?? upper;
}

/** True when `symbol` is an old ticker that {@link canonicalCryptoSymbol} renames. */
export function isCryptoSymbolAlias(symbol: string): boolean {
  return Object.hasOwn(CRYPTO_SYMBOL_ALIASES, symbol.trim().toUpperCase());
}

/** Rename an aliased ticker; any other text stays exactly as written. */
function renamed(symbol: string): string {
  return isCryptoSymbolAlias(symbol) ? canonicalCryptoSymbol(symbol) : symbol;
}

/**
 * Rename every old crypto ticker in a parsed statement, in place: crypto
 * trades (coin, quote and fee coin), crypto reward income and crypto holdings.
 * Rows of any other asset class keep their ticker, so a stock named NANO is
 * never touched. The parser's EUR valuation hints keep the ticker they were
 * written with: `buildManualRateMap` renames them and needs to know which
 * hint named the old ticker, so a hint for XNO wins over one for NANO on the
 * same day in whatever order the brokers were merged.
 */
export function canonicalizeCryptoSymbols(statement: Statement): Statement {
  for (const t of statement.trades) {
    if (t.assetCategory !== "CRYPTO") continue;
    t.symbol = renamed(t.symbol);
    t.currency = renamed(t.currency);
    t.commissionCurrency = renamed(t.commissionCurrency);
  }
  for (const c of statement.cashTransactions) {
    if (c.type !== "Crypto Reward Income") continue;
    c.symbol = renamed(c.symbol);
    c.currency = renamed(c.currency);
  }
  const positions = [statement.openPositions, ...(statement.holdingsBySource ?? []).map((s) => s.openPositions)];
  for (const list of positions) {
    for (const p of list) {
      if (p.assetCategory === "CRYPTO") p.symbol = renamed(p.symbol);
    }
  }
  return statement;
}

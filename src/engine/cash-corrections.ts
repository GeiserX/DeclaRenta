/**
 * Broker correction/reversal collapsing.
 *
 * Brokers (DEGIRO especially) sometimes credit a cash movement, then credit a
 * DUPLICATE of it by mistake, then issue a CORRECTION (storno/reversal) that
 * reverses the duplicate with an opposite-sign line of the same magnitude. The
 * economic reality is the single original movement, but the raw transaction
 * stream contains the original + duplicate + reversal.
 *
 * If those rows reach the dividend/interest engines unnetted, two things break:
 *   • Gross income (Casilla 0029) double-counts the duplicate (only partially
 *     self-correcting, because the reversal carries `type:"Dividends"` and is
 *     summed with its sign — fragile, and wrong if the pair straddles a filter).
 *   • Withholding was computed per matched entry as `.abs()` (dividends.ts), so
 *     a −€19 original, a −€19 duplicate and a +€19 reversal all became +€19 and
 *     ADDED to €57 instead of netting to the real €19. Since issue #438
 *     dividends.ts sums every withholding row of a dividend with its sign, so
 *     corrections this pass leaves (partial, or on another date) net there too.
 *
 * The fix is to cancel exact reversal pairs at the SOURCE, before any consumer
 * runs. A reversal is, by construction, an opposite-sign line of identical
 * magnitude for the same (type, security, currency, date), at the same broker
 * and with the same conversion status (`brokerConvertedToBase`). We pair each
 * positive with an equal-magnitude negative in its group and drop both.
 * Whatever is left is the genuine net movement.
 *
 * DELIBERATELY CONSERVATIVE — only EXACT opposite-sign pairs cancel:
 *   • Two SAME-sign rows of equal magnitude (e.g. two real −€19 withholdings on
 *     two real dividends) are NOT a reversal and are left untouched.
 *   • A +X cancels a −X only; a partial/rounded reversal whose magnitude differs
 *     does not match and falls through to today's behavior (no worse than now).
 * So a file with no reversals is byte-identical after this pass.
 */

import Decimal from "decimal.js";
import type { CashTransaction } from "../types/ibkr.js";
import { normalizeDate } from "./dates.js";

const isDividendType = (type: CashTransaction["type"]): boolean =>
  type === "Dividends" || type === "Payment In Lieu Of Dividends";

const sameBroker = (a: CashTransaction, b: CashTransaction): boolean =>
  !a.brokerSource || !b.brokerSource || a.brokerSource === b.brokerSource;

/**
 * Cancel exact opposite-sign reversal pairs in a cash-transaction stream.
 *
 * Groups by `(type, security, currency, normalized date, |amount|, broker,
 * converted)`, where the security is the ISIN, or the symbol when the row has
 * no ISIN. Within each group, cancels `min(#positive, #negative)` pairs (a
 * reversal annihilates one same-magnitude movement of the opposite sign),
 * preserving the original order of every surviving row (the dividend matcher
 * relies on index order for its lowest-index tie-break, so order must be
 * stable). When inline `Withholding Tax` rows carry `dividendTransactionID`
 * (issue #496), cancellation keeps surviving linked dividend/withholding pairs
 * intact rather than cancelling the linked dividend and orphaning its tax.
 *
 * Pure: returns a new array; never mutates the input.
 */
export function collapseCorrections(transactions: CashTransaction[]): CashTransaction[] {
  // Bucket original indices by the reversal-pair key, split by sign.
  const groups = new Map<string, { type: CashTransaction["type"]; positives: number[]; negatives: number[] }>();

  transactions.forEach((tx, index) => {
    const amount = new Decimal(tx.amount);
    if (amount.isZero()) return; // a zero line can't be (or cancel) a reversal
    // The security is its ISIN, or its symbol when the row has none: two rows
    // with no ISIN of different symbols are not a reversal of each other.
    const security = tx.isin ? `isin:${tx.isin}` : `symbol:${tx.symbol}`;
    // The broker and the conversion status scope the pair too: a row at one
    // broker is never a reversal of a row at another, and a broker-converted
    // row (no foreign currency held) never cancels one that held it. The FX
    // path reads these rows, so such a pair would drop a genuine credit from
    // the currency pool (PR #445 review).
    const scope = `${tx.brokerSource ?? ""}|${tx.brokerConvertedToBase === true ? "converted" : ""}`;
    const key = `${tx.type}|${security}|${tx.currency}|${normalizeDate(tx.dateTime)}|${amount.abs().toString()}|${scope}`;
    const group = groups.get(key) ?? { type: tx.type, positives: [], negatives: [] };
    if (amount.isPositive()) group.positives.push(index);
    else group.negatives.push(index);
    groups.set(key, group);
  });

  // Positive dividends in a group where every positive is cancelled (no choice
  // of survivor). A linked withholding pointing to one of those dividends
  // cancels ahead of a sibling withholding whose parent dividend survives.
  const definitelyCancelledById = new Map<string, CashTransaction[]>();
  for (const { type, positives, negatives } of groups.values()) {
    if (!isDividendType(type) || positives.length === 0 || negatives.length < positives.length) continue;
    for (const idx of positives) {
      const div = transactions[idx]!;
      if (!div.transactionID) continue;
      const list = definitelyCancelledById.get(div.transactionID);
      if (list) list.push(div);
      else definitelyCancelledById.set(div.transactionID, [div]);
    }
  }

  // Mark min(pos,neg) pairs per group as cancelled, taking the HIGHEST indices
  // on each side first. This preserves the EARLIEST (original) rows — both the
  // intuitive outcome ("the duplicate and its reversal cancel, the original
  // survives") and the one the dividend matcher's lowest-index tie-break expects.
  const cancelled = new Set<number>();

  // Step 1: cancel non-dividend groups (including Withholding Tax) first so we
  // know which linked withholdings survive when choosing dividend survivors.
  for (const { type, positives, negatives } of groups.values()) {
    if (isDividendType(type)) continue;
    const pairs = Math.min(positives.length, negatives.length);
    if (pairs === 0) continue;
    for (let i = 0; i < pairs; i++) {
      cancelled.add(positives[positives.length - 1 - i]!);
    }
    if (type === "Withholding Tax" && definitelyCancelledById.size > 0 && negatives.length > pairs) {
      const deadParent: number[] = [];
      const liveParent: number[] = [];
      for (const idx of negatives) {
        const w = transactions[idx]!;
        const dead = w.dividendTransactionID
          ? (definitelyCancelledById.get(w.dividendTransactionID) ?? []).some((div) => sameBroker(w, div))
          : false;
        if (dead) deadParent.push(idx);
        else liveParent.push(idx);
      }
      const order = [...deadParent.reverse(), ...liveParent.reverse()];
      for (let i = 0; i < pairs; i++) cancelled.add(order[i]!);
    } else {
      for (let i = 0; i < pairs; i++) {
        cancelled.add(negatives[negatives.length - 1 - i]!);
      }
    }
  }

  // Collect surviving linked withholdings so a dividend group with multiple
  // positives cancels unlinked positives ahead of one whose linked withholding
  // survived (e.g. same-day reversal + rebooking with a different tax amount).
  const survivingLinkedById = new Map<string, CashTransaction[]>();
  transactions.forEach((tx, index) => {
    if (cancelled.has(index) || tx.type !== "Withholding Tax" || !tx.dividendTransactionID) return;
    const list = survivingLinkedById.get(tx.dividendTransactionID);
    if (list) list.push(tx);
    else survivingLinkedById.set(tx.dividendTransactionID, [tx]);
  });

  // Step 2: cancel dividend groups.
  for (const { type, positives, negatives } of groups.values()) {
    if (!isDividendType(type)) continue;
    const pairs = Math.min(positives.length, negatives.length);
    if (pairs === 0) continue;
    for (let i = 0; i < pairs; i++) {
      cancelled.add(negatives[negatives.length - 1 - i]!);
    }
    if (survivingLinkedById.size > 0 && positives.length > pairs) {
      const unlinked: number[] = [];
      const linked: number[] = [];
      for (const idx of positives) {
        const div = transactions[idx]!;
        const hasLink = div.transactionID
          ? (survivingLinkedById.get(div.transactionID) ?? []).some((w) => sameBroker(w, div))
          : false;
        if (hasLink) linked.push(idx);
        else unlinked.push(idx);
      }
      const order = [...unlinked.reverse(), ...linked.reverse()];
      for (let i = 0; i < pairs; i++) cancelled.add(order[i]!);
    } else {
      for (let i = 0; i < pairs; i++) {
        cancelled.add(positives[positives.length - 1 - i]!);
      }
    }
  }

  if (cancelled.size === 0) return transactions; // no reversals → unchanged (identity)
  return transactions.filter((_, index) => !cancelled.has(index));
}

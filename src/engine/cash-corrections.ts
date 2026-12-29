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
  type Group = {
    type: CashTransaction["type"];
    positives: number[];
    negatives: number[];
    remainingSlots: number;
  };
  const groups = new Map<string, Group>();
  let hasAnyLink = false;

  for (let index = 0; index < transactions.length; index++) {
    const tx = transactions[index]!;
    if (tx.dividendTransactionID) hasAnyLink = true;
    const amount = new Decimal(tx.amount);
    if (amount.isZero()) continue; // a zero line can't be (or cancel) a reversal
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
    const group = groups.get(key) ?? { type: tx.type, positives: [], negatives: [], remainingSlots: 0 };
    if (amount.isPositive()) group.positives.push(index);
    else group.negatives.push(index);
    groups.set(key, group);
  }

  // Mark min(pos,neg) pairs per group as cancelled, taking the HIGHEST indices
  // on each side first. This preserves the EARLIEST (original) rows — both the
  // intuitive outcome ("the duplicate and its reversal cancel, the original
  // survives") and the one the dividend matcher's lowest-index tie-break expects.
  const cancelled = new Set<number>();

  if (!hasAnyLink) {
    for (const { positives, negatives } of groups.values()) {
      const pairs = Math.min(positives.length, negatives.length);
      for (let i = 0; i < pairs; i++) {
        cancelled.add(positives[positives.length - 1 - i]!);
        cancelled.add(negatives[negatives.length - 1 - i]!);
      }
    }
    if (cancelled.size === 0) return transactions; // no reversals → unchanged (identity)
    return transactions.filter((_, index) => !cancelled.has(index));
  }

  // Index positive dividends by transactionID with their reversal group's
  // remaining cancellation slots so Step 1 coordinates withholding cancellation
  // with dividend cancellation (both definitely-cancelled groups and groups
  // with a choice of survivor).
  type DivParent = { divIndex: number; div: CashTransaction; group: Group };
  const positiveDivsById = new Map<string, DivParent[]>();
  const chosenCancelledDivs = new Set<number>();
  for (const group of groups.values()) {
    if (!isDividendType(group.type)) continue;
    const pairs = Math.min(group.positives.length, group.negatives.length);
    const allCancelled = group.positives.length > 0 && group.negatives.length >= group.positives.length;
    group.remainingSlots = allCancelled ? 0 : pairs;
    for (const divIndex of group.positives) {
      if (allCancelled) chosenCancelledDivs.add(divIndex);
      const div = transactions[divIndex]!;
      if (!div.transactionID) continue;
      const list = positiveDivsById.get(div.transactionID);
      const entry: DivParent = { divIndex, div, group };
      if (list) list.push(entry);
      else positiveDivsById.set(div.transactionID, [entry]);
    }
  }

  // Count how many uncancelled negative linked withholdings reference each
  // (transactionID, broker) so Step 1 prefers cancelling a dividend's sole
  // linked withholding rather than leaving another linked withholding orphaned.
  const linkedNegCountByDiv = new Map<number, number>();
  transactions.forEach((tx) => {
    if (tx.type !== "Withholding Tax" || !tx.dividendTransactionID) return;
    if (!new Decimal(tx.amount).isNegative()) return;
    for (const p of positiveDivsById.get(tx.dividendTransactionID) ?? []) {
      if (sameBroker(tx, p.div)) {
        linkedNegCountByDiv.set(p.divIndex, (linkedNegCountByDiv.get(p.divIndex) ?? 0) + 1);
      }
    }
  });
  const markNegCancelled = (negIdx: number): void => {
    cancelled.add(negIdx);
    const w = transactions[negIdx]!;
    if (!w.dividendTransactionID) return;
    for (const p of positiveDivsById.get(w.dividendTransactionID) ?? []) {
      if (sameBroker(w, p.div)) {
        linkedNegCountByDiv.set(p.divIndex, Math.max(0, (linkedNegCountByDiv.get(p.divIndex) ?? 0) - 1));
      }
    }
  };

  // Step 1: cancel non-dividend groups (including Withholding Tax) first so we
  // know which linked withholdings survive when choosing dividend survivors.
  // Defer Withholding Tax groups that have a choice among negatives until after
  // linked-refund pairs and forced cancellations run.
  const whtChoiceGroups: { unlinkedPositives: number[]; remainingNegatives: number[] }[] = [];

  for (const { type, positives, negatives } of groups.values()) {
    if (isDividendType(type)) continue;
    if (type !== "Withholding Tax") {
      const pairs = Math.min(positives.length, negatives.length);
      for (let i = 0; i < pairs; i++) {
        cancelled.add(positives[positives.length - 1 - i]!);
        cancelled.add(negatives[negatives.length - 1 - i]!);
      }
      continue;
    }

    // Explicitly linked refunds may cancel ONLY a negative withholding that
    // belongs to the exact same parent dividend; unmatched linked refunds stay
    // in the stream for matchWithholdings() to apply strictly to their parent
    // (or report in `unjoined`).
    const linkedPositives: number[] = [];
    const unlinkedPositives: number[] = [];
    for (const idx of positives) {
      if (transactions[idx]!.dividendTransactionID) linkedPositives.push(idx);
      else unlinkedPositives.push(idx);
    }
    for (let i = linkedPositives.length - 1; i >= 0; i--) {
      const posIdx = linkedPositives[i]!;
      const targetId = transactions[posIdx]!.dividendTransactionID!;
      let matchNeg = -1;
      for (let j = negatives.length - 1; j >= 0; j--) {
        const negIdx = negatives[j]!;
        if (cancelled.has(negIdx)) continue;
        if (transactions[negIdx]!.dividendTransactionID === targetId) {
          matchNeg = negIdx;
          break;
        }
      }
      if (matchNeg >= 0) {
        cancelled.add(posIdx);
        markNegCancelled(matchNeg);
      }
    }

    const remainingNegatives = negatives.filter((idx) => !cancelled.has(idx));
    const pairs = Math.min(unlinkedPositives.length, remainingNegatives.length);
    if (pairs === 0) continue;
    for (let i = 0; i < pairs; i++) {
      cancelled.add(unlinkedPositives[unlinkedPositives.length - 1 - i]!);
    }
    if (remainingNegatives.length === pairs) {
      for (const negIdx of remainingNegatives) markNegCancelled(negIdx);
    } else {
      whtChoiceGroups.push({ unlinkedPositives, remainingNegatives });
    }
  }

  // Resolve Withholding Tax groups where unlinked refunds are fewer than
  // remaining negatives, coordinating across all pending groups before
  // committing dividend cancellation slots:
  //   1. Greedily cancel negatives whose parent is already dead/missing/chosen
  //      (consumes no dividend slot, strictly dominant).
  //   2. Run unit-capacity max-flow (BFS augmenting paths) across all pending
  //      withholding groups and all slot-bearing dividend groups so two groups
  //      never steal each other's only compatible slot (Phase A: sole linked
  //      withholding parents; Phase B: multi-withholding parents). Highest
  //      negative index is explored first to preserve earliest originals on ties.
  //   3. Any leftover refunds cancel remaining negatives in priority order:
  //      newly dead parent, unlinked, then surviving parent (highest index first).
  if (whtChoiceGroups.length > 0) {
    const isDeadParent = (w: CashTransaction): boolean => {
      if (!w.dividendTransactionID) return false;
      const parents = (positiveDivsById.get(w.dividendTransactionID) ?? []).filter((p) => sameBroker(w, p.div));
      return parents.length === 0 || parents.every((p) => chosenCancelledDivs.has(p.divIndex));
    };

    const need = whtChoiceGroups.map(({ unlinkedPositives, remainingNegatives }) =>
      Math.min(unlinkedPositives.length, remainingNegatives.length),
    );

    // Phase 1: dead/missing/already-cancelled parents (slot-free).
    whtChoiceGroups.forEach(({ remainingNegatives }, g) => {
      for (let j = remainingNegatives.length - 1; j >= 0 && need[g]! > 0; j--) {
        const negIdx = remainingNegatives[j]!;
        if (cancelled.has(negIdx)) continue;
        if (isDeadParent(transactions[negIdx]!)) {
          markNegCancelled(negIdx);
          need[g]!--;
        }
      }
    });

    // Phase 2: coordinated max-flow matching across all pending choice groups
    // and slot-bearing dividend groups.
    const divNodeOf = new Map<number, number>();
    const grpNodeOf = new Map<Group, number>();
    const divIndexList: number[] = [];
    const divGroupList: Group[] = [];
    type FlowCandidate = { g: number; negIdx: number; divIndex: number; group: Group; sole: boolean };
    const candidates: FlowCandidate[] = [];

    whtChoiceGroups.forEach(({ remainingNegatives }, g) => {
      if (need[g]! <= 0) return;
      const seenDivInGroup = new Set<number>();
      for (let j = remainingNegatives.length - 1; j >= 0; j--) {
        const negIdx = remainingNegatives[j]!;
        if (cancelled.has(negIdx)) continue;
        const w = transactions[negIdx]!;
        if (!w.dividendTransactionID) continue;
        const parents = (positiveDivsById.get(w.dividendTransactionID) ?? []).filter(
          (p) => sameBroker(w, p.div) && !chosenCancelledDivs.has(p.divIndex) && p.group.remainingSlots > 0,
        );
        for (let p = parents.length - 1; p >= 0; p--) {
          const parent = parents[p]!;
          if (seenDivInGroup.has(parent.divIndex)) continue;
          seenDivInGroup.add(parent.divIndex);
          if (!divNodeOf.has(parent.divIndex)) {
            divNodeOf.set(parent.divIndex, divIndexList.length);
            divIndexList.push(parent.divIndex);
          }
          if (!grpNodeOf.has(parent.group)) {
            grpNodeOf.set(parent.group, divGroupList.length);
            divGroupList.push(parent.group);
          }
          candidates.push({
            g,
            negIdx,
            divIndex: parent.divIndex,
            group: parent.group,
            sole: (linkedNegCountByDiv.get(parent.divIndex) ?? 0) <= 1,
          });
        }
      }
    });

    if (candidates.length > 0) {
      const G = whtChoiceGroups.length;
      const D = divIndexList.length;
      const P = divGroupList.length;
      const S = 0;
      const wBase = 1;
      const dBase = wBase + G;
      const pBase = dBase + D;
      const T = pBase + P;

      type Edge = { to: number; rev: number; cap: number; negIdx?: number; divIndex?: number; group?: Group };
      const adj: Edge[][] = Array.from({ length: T + 1 }, () => []);
      const addEdge = (u: number, v: number, cap: number, meta?: { negIdx: number; divIndex: number; group: Group }): void => {
        const fwd: Edge = meta ? { to: v, rev: adj[v]!.length, cap, ...meta } : { to: v, rev: adj[v]!.length, cap };
        const rev: Edge = { to: u, rev: adj[u]!.length, cap: 0 };
        adj[u]!.push(fwd);
        adj[v]!.push(rev);
      };

      for (let g = 0; g < G; g++) {
        if (need[g]! > 0) addEdge(S, wBase + g, need[g]!);
      }
      const divGroupAdded = new Set<number>();
      for (const c of candidates) {
        const dIdx = divNodeOf.get(c.divIndex)!;
        if (!divGroupAdded.has(dIdx)) {
          divGroupAdded.add(dIdx);
          addEdge(dBase + dIdx, pBase + grpNodeOf.get(c.group)!, 1);
        }
      }
      for (let p = 0; p < P; p++) {
        addEdge(pBase + p, T, divGroupList[p]!.remainingSlots);
      }

      const augmentAll = (): void => {
        for (;;) {
          const parentNode = new Int32Array(T + 1).fill(-1);
          const parentEdge = new Int32Array(T + 1).fill(-1);
          const queue: number[] = [S];
          parentNode[S] = S;
          for (let q = 0; q < queue.length && parentNode[T] === -1; q++) {
            const u = queue[q]!;
            const edges = adj[u]!;
            for (let ei = 0; ei < edges.length; ei++) {
              const e = edges[ei]!;
              if (e.cap > 0 && parentNode[e.to] === -1) {
                parentNode[e.to] = u;
                parentEdge[e.to] = ei;
                queue.push(e.to);
                if (e.to === T) break;
              }
            }
          }
          if (parentNode[T] === -1) break;
          for (let v = T; v !== S; v = parentNode[v]!) {
            const u = parentNode[v]!;
            const e = adj[u]![parentEdge[v]!]!;
            e.cap -= 1;
            adj[v]![e.rev]!.cap += 1;
          }
        }
      };

      // Phase A: parents whose sole uncancelled linked withholding is cancelled.
      for (const c of candidates) {
        if (c.sole) {
          addEdge(wBase + c.g, dBase + divNodeOf.get(c.divIndex)!, 1, {
            negIdx: c.negIdx,
            divIndex: c.divIndex,
            group: c.group,
          });
        }
      }
      augmentAll();

      // Phase B: multi-withholding parents (only if spare capacity remains).
      let hasMulti = false;
      for (const c of candidates) {
        if (!c.sole) {
          hasMulti = true;
          addEdge(wBase + c.g, dBase + divNodeOf.get(c.divIndex)!, 1, {
            negIdx: c.negIdx,
            divIndex: c.divIndex,
            group: c.group,
          });
        }
      }
      if (hasMulti) augmentAll();

      for (let g = 0; g < G; g++) {
        for (const e of adj[wBase + g]!) {
          if (e.negIdx !== undefined && e.cap === 0) {
            markNegCancelled(e.negIdx);
            chosenCancelledDivs.add(e.divIndex!);
            e.group!.remainingSlots--;
            need[g]!--;
          }
        }
      }
    }

    // Phase 3: remaining refunds cancel newly dead parents, then unlinked
    // withholdings, then surviving-parent withholdings (highest index first).
    whtChoiceGroups.forEach(({ remainingNegatives }, g) => {
      if (need[g]! <= 0) return;
      const dead: number[] = [];
      const unlinkedNeg: number[] = [];
      const surviving: number[] = [];
      for (const negIdx of remainingNegatives) {
        if (cancelled.has(negIdx)) continue;
        const w = transactions[negIdx]!;
        if (!w.dividendTransactionID) unlinkedNeg.push(negIdx);
        else if (isDeadParent(w)) dead.push(negIdx);
        else surviving.push(negIdx);
      }
      const order = [...dead.reverse(), ...unlinkedNeg.reverse(), ...surviving.reverse()];
      for (let i = 0; i < need[g]!; i++) markNegCancelled(order[i]!);
    });
  }

  // Collect surviving negative linked withholdings so a dividend group with
  // multiple positives cancels unlinked positives ahead of one whose linked
  // withholding survived (e.g. same-day reversal + rebooking with a different
  // tax amount).
  const survivingLinkedById = new Map<string, CashTransaction[]>();
  transactions.forEach((tx, index) => {
    if (cancelled.has(index) || tx.type !== "Withholding Tax" || !tx.dividendTransactionID) return;
    if (!new Decimal(tx.amount).isNegative()) return;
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
    if (positives.length > pairs) {
      const unlinked: number[] = [];
      const chosenStillLinked: number[] = [];
      const linked: number[] = [];
      for (const idx of positives) {
        const div = transactions[idx]!;
        const hasLink = div.transactionID
          ? (survivingLinkedById.get(div.transactionID) ?? []).some((w) => sameBroker(w, div))
          : false;
        if (!hasLink) unlinked.push(idx);
        else if (chosenCancelledDivs.has(idx)) chosenStillLinked.push(idx);
        else linked.push(idx);
      }
      const order = [...unlinked.reverse(), ...chosenStillLinked.reverse(), ...linked.reverse()];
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

import type { Entry } from '../types';
import { round2 } from './calculations';

export function settlementAmount(balanceHkd: number, rate: number): number {
  balanceHkd = round2(balanceHkd); // edit mode adds floats: 0.01 + 0.06 = 0.06999…
  if (balanceHkd <= 0 || rate <= 0) return 0;
  const nearest = round2(balanceHkd / rate);
  return round2(nearest * rate) <= balanceHkd ? nearest : round2(nearest - 0.01);
}

export function offsetAmount(amount: number, rate: number): number {
  return round2(amount * rate);
}

/** A bank amount (billed or received), with the entry amount it was typed or saved against (0 = none yet). */
export interface BoundText {
  text: string;
  amount: number;
}
/** It stops applying once the entry amount is a different number. */
export const boundText = (draft: BoundText | undefined, total: number): string | undefined =>
  draft && (!draft.amount || !total || draft.amount === total) ? draft.text : undefined;

/** A recurring rule bills in its account's currency; with no account it keeps the currency chosen for it. */
export const subscriptionCurrency = (account?: { currency: string }, chosen?: string): string =>
  account?.currency ?? chosen ?? 'HKD';

/** First usable foreign → HKD rate. A stored 1 is what an unset rate looked like, so it needs confirming. */
export const knownRate = (...rates: (number | undefined)[]): number | undefined =>
  rates.find((r) => !!r && r > 0 && r !== 1);

// AppContext supplies entries newest first.
export function recentEntryTemplates(entries: Entry[], limit = 5): Entry[] {
  const recent: Entry[] = [];
  const keys = new Set<string>();
  for (const entry of entries) {
    const key = JSON.stringify([entry.title, entry.categoryId, entry.amount]);
    if (keys.has(key)) continue;
    keys.add(key);
    recent.push(entry);
    if (recent.length === limit) break;
  }
  return recent;
}

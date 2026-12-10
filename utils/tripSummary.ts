import type { Entry } from '../types';
import { localDay, myExpense, myShare, round2, totalsByCategory } from './calculations';

interface TripFilters {
  start: string;
  end: string;
  currency: string;
  wallets: string[];
  categories: string[];
}

export function tripSummary(entries: Entry[], filters: TripFilters) {
  const { start, end, currency, wallets, categories } = filters;
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
  if (!(days > 0)) return null;
  const expenses = entries.filter((entry) => {
    if (entry.currency !== currency || myShare(entry) <= 0) return false;
    const day = localDay(entry.occurredAt);
    return day >= start && day <= end
      && (!wallets.length || wallets.includes(entry.accountId ?? ''))
      && (!categories.length || categories.includes(entry.categoryId ?? ''));
  });
  const spend = round2(expenses.reduce((sum, entry) => sum + myShare(entry), 0));
  const booked = round2(expenses.reduce((sum, entry) => sum + myExpense(entry), 0));
  return { expenses, spend, booked, days, daily: round2(spend / days), top: totalsByCategory(expenses, 'expense').slice(0, 5) };
}

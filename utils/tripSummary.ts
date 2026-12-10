import type { Entry } from '../types';
import { localDay, myExpense, myShare, round2, totalsByCategory } from './calculations';

interface TripFilters {
  start: string;
  end: string;
  currency: string;
  wallets: string[];
  categories: string[];
}

function dayNumber(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const instant = new Date(day);
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === day
    ? instant.getTime() / 86_400_000 : NaN;
}

export function tripSummary(entries: Entry[], filters: TripFilters, today = localDay(new Date().toISOString())) {
  const { start, end, currency, wallets, categories } = filters;
  const days = dayNumber(end) - dayNumber(start) + 1;
  if (!(days > 0)) return null;
  // Mid-trip, average over the days so far; before or after the trip, over the whole range.
  const elapsed = today >= start && today <= end ? dayNumber(today) - dayNumber(start) + 1 : days;
  const expenses = entries.filter((entry) => {
    if (entry.currency !== currency || myShare(entry) <= 0) return false;
    const day = localDay(entry.occurredAt);
    return day >= start && day <= end
      && (!wallets.length || wallets.includes(entry.accountId ?? ''))
      && (!categories.length || categories.includes(entry.categoryId ?? ''));
  });
  const spend = round2(expenses.reduce((sum, entry) => sum + myShare(entry), 0));
  const booked = round2(expenses.reduce((sum, entry) => sum + myExpense(entry), 0));
  return { expenses, spend, booked, days, elapsed, daily: round2(spend / elapsed), top: totalsByCategory(expenses, 'expense').slice(0, 5) };
}

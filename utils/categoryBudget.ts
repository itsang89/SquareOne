import type { Entry, Subscription } from '../types';
import { bookedHkd, localDay, myExpense, round2 } from './calculations';

export function parseBudget(text: string) {
  return /^\d{1,10}(\.\d{1,2})?$/.test(text.trim()) ? Number(text) : NaN;
}

export function readBudgets(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, amount]) =>
    typeof amount === 'number' && amount > 0 && Number.isFinite(parseBudget(String(amount)))));
}

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

function dueThisMonth(rule: Subscription, monthStart: string, monthEnd: string): string[] {
  const due = new Date(rule.nextDate + 'T00:00:00Z');
  if (!Number.isFinite(due.getTime()) || rule.nextDate > monthEnd) return [];
  if (rule.cadence === 'weekly') {
    const week = 7 * 86_400_000;
    const first = due.getTime() + Math.max(0, Math.ceil((Date.parse(monthStart) - due.getTime()) / week)) * week;
    const dates: string[] = [];
    for (let time = first; time <= Date.parse(monthEnd); time += week) dates.push(isoDay(new Date(time)));
    return dates;
  }
  if (rule.nextDate >= monthStart) return [rule.nextDate];
  const [year, month] = monthStart.split('-').map(Number);
  if (rule.cadence === 'yearly' && due.getUTCMonth() + 1 !== month) return [];
  const day = Math.min(rule.anchorDay ?? due.getUTCDate(), daysInMonth(year, month));
  return [isoDay(new Date(Date.UTC(year, month - 1, day)))];
}

export function budgetStatus(entries: Entry[], subscriptions: Subscription[], today: string) {
  const [year, month, elapsed] = today.split('-').map(Number);
  const days = daysInMonth(year, month);
  const monthStart = today.slice(0, 7) + '-01';
  const monthEnd = today.slice(0, 7) + '-' + days;
  const rows = new Map<string, { spent: number; discretionary: number; bookedAhead: number; recurringAhead: number; due: number }>();
  const row = (id: string) => {
    const current = rows.get(id) ?? { spent: 0, discretionary: 0, bookedAhead: 0, recurringAhead: 0, due: 0 };
    rows.set(id, current);
    return current;
  };
  const posted = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== 'expense') continue;
    const day = localDay(entry.occurredAt);
    if (day < monthStart || day > monthEnd) continue;
    if (entry.subscriptionId) posted.add(entry.subscriptionId + ':' + day);
    if (!entry.categoryId) continue;
    const amount = myExpense(entry);
    const current = row(entry.categoryId);
    if (day <= today) {
      current.spent += amount;
      if (!entry.subscriptionId) current.discretionary += amount;
    } else if (entry.subscriptionId) {
      current.recurringAhead += amount;
    } else {
      current.bookedAhead += amount;
    }
  }
  for (const rule of subscriptions) {
    if (!rule.active || rule.kind !== 'expense' || !rule.categoryId) continue;
    for (const day of dueThisMonth(rule, monthStart, monthEnd)) {
      if (!posted.has(rule.id + ':' + day)) row(rule.categoryId).due += bookedHkd(rule.amount, rule.fxRate);
    }
  }
  return new Map([...rows].map(([id, { spent, discretionary, bookedAhead, recurringAhead, due }]) => [id, {
    spent: round2(spent),
    due: round2(due),
    projected: round2(spent + recurringAhead + due + Math.max(bookedAhead, discretionary / elapsed * (days - elapsed))),
  }]));
}

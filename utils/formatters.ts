import { onTimezoneChange } from './calculations';

const moneyFmt = new Map<string, Intl.NumberFormat>();
let shortDateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
let longDateFmt = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

onTimezoneChange(() => {
  shortDateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  longDateFmt = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
});

/** Format a number as currency. HKD-first app, so HKD by default. */
export function formatCurrency(amount: number, currency = 'HKD'): string {
  let f = moneyFmt.get(currency);
  if (!f) {
    f = new Intl.NumberFormat('en-HK', { style: 'currency', currency });
    moneyFmt.set(currency, f);
  }
  return f.format(amount);
}

/**
 * Format a date string or object into a human-readable format
 */
export function formatDate(date: string | Date, variant: 'short' | 'long' | 'relative' = 'long'): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const ms = d.getTime();
  if (isNaN(ms)) return 'Invalid date';

  if (variant === 'short') {
    return shortDateFmt.format(d);
  }

  if (variant === 'relative') {
    const diffDays = Math.floor(Math.abs(Date.now() - ms) / 86_400_000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays} days ago`;
    return shortDateFmt.format(d);
  }

  return longDateFmt.format(d);
}

/** Text to show for a caught error. Supabase returns plain `{ message }` objects, not Error instances. */
export function errorMessage(err: unknown): string {
  if (typeof err === 'string' && err) return err;
  return (err as { message?: string } | null)?.message || 'Something went wrong.';
}

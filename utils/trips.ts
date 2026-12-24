import type { Entry, SpendScope, Trip } from '../types';
import { localDay, myExpense, myShare, round2 } from './calculations';

const ACTIVE_TRIP_KEY = 'squareone_active_trip_id';

export function loadActiveTripId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_TRIP_KEY) || null;
  } catch {
    return null;
  }
}

export function saveActiveTripId(id: string | null): void {
  try {
    if (id) localStorage.setItem(ACTIVE_TRIP_KEY, id);
    else localStorage.removeItem(ACTIVE_TRIP_KEY);
  } catch {
    // ignore storage errors
  }
}

/** Filter entries by spend scope: normal (no trip), all, all trips, or one trip ID. */
export function filterByScope(entries: Entry[], scope: SpendScope): Entry[] {
  if (scope === 'all') return entries;
  if (scope === 'normal') return entries.filter((e) => !e.tripId);
  if (scope === 'trips') return entries.filter((e) => Boolean(e.tripId));
  return entries.filter((e) => e.tripId === scope);
}

/** True when a trip expense occurred before the trip's start date (e.g. flights, bedding, Railcard). */
export function isPreTripEntry(entry: Entry, trip?: Trip): boolean {
  if (!trip?.startDate) return false;
  return localDay(entry.occurredAt) < trip.startDate;
}

function dayNum(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(t) ? t / 86_400_000 : NaN;
}

export interface TripStats {
  entries: Entry[];
  count: number;
  totalHkd: number;
  preTripHkd: number;
  inTripHkd: number;
  /** Native spend by currency for in-trip expenses only. */
  inTripByCurrency: Record<string, number>;
  /** Native spend by currency across all trip expenses. */
  totalByCurrency: Record<string, number>;
  /** Daily average of in-trip expenses in HKD (excludes pre-trip bookings). */
  dailyAvgHkd: number | null;
  /** Daily average of in-trip expenses in the trip's default currency. */
  dailyAvgDefaultCurrency: number | null;
  elapsedDays: number;
  totalDays: number | null;
  daysLeft: number | null;
  budgetPct: number | null;
  budgetLeftHkd: number | null;
}

/** Compute budget, pre-trip vs in-trip split, and pure daily average for one trip. */
export function computeTripStats(
  trip: Trip,
  allEntries: Entry[],
  today = localDay(new Date().toISOString())
): TripStats {
  const tripEntries = allEntries.filter((e) => e.tripId === trip.id);
  let totalHkd = 0;
  let preTripHkd = 0;
  let inTripHkd = 0;
  const inTripByCurrency: Record<string, number> = {};
  const totalByCurrency: Record<string, number> = {};
  const inTripDays = new Set<string>();

  for (const e of tripEntries) {
    if (e.kind !== 'expense') continue;
    const hkd = myExpense(e);
    const native = myShare(e);
    if (hkd <= 0) continue;
    totalHkd += hkd;
    totalByCurrency[e.currency] = round2((totalByCurrency[e.currency] ?? 0) + native);
    if (isPreTripEntry(e, trip)) {
      preTripHkd += hkd;
    } else {
      inTripHkd += hkd;
      inTripByCurrency[e.currency] = round2((inTripByCurrency[e.currency] ?? 0) + native);
      inTripDays.add(localDay(e.occurredAt));
    }
  }

  totalHkd = round2(totalHkd);
  preTripHkd = round2(preTripHkd);
  inTripHkd = round2(inTripHkd);

  const startN = trip.startDate ? dayNum(trip.startDate) : NaN;
  const endN = trip.endDate ? dayNum(trip.endDate) : NaN;
  const todayN = dayNum(today);
  const totalDays = Number.isFinite(startN) && Number.isFinite(endN) && endN >= startN ? endN - startN + 1 : null;

  let elapsedDays = 0;
  let daysLeft: number | null = null;
  if (Number.isFinite(startN) && Number.isFinite(todayN)) {
    if (todayN < startN) {
      elapsedDays = 0;
      daysLeft = totalDays;
    } else if (Number.isFinite(endN) && todayN > endN) {
      elapsedDays = totalDays ?? inTripDays.size;
      daysLeft = 0;
    } else {
      elapsedDays = todayN - startN + 1;
      daysLeft = Number.isFinite(endN) ? Math.max(0, endN - todayN) : null;
    }
  } else {
    elapsedDays = inTripDays.size;
  }

  // If user has logged in-trip expenses even without dates set, fall back to active days count.
  const denom = elapsedDays > 0 ? elapsedDays : inTripDays.size;
  const dailyAvgHkd = denom > 0 && inTripHkd > 0 ? round2(inTripHkd / denom) : null;
  const defaultNative = inTripByCurrency[trip.defaultCurrency] ?? 0;
  const dailyAvgDefaultCurrency = denom > 0 && defaultNative > 0 ? round2(defaultNative / denom) : null;

  const budgetPct = trip.budgetHkd && trip.budgetHkd > 0 ? Math.round((totalHkd / trip.budgetHkd) * 100) : null;
  const budgetLeftHkd = trip.budgetHkd && trip.budgetHkd > 0 ? round2(trip.budgetHkd - totalHkd) : null;

  return {
    entries: tripEntries,
    count: tripEntries.length,
    totalHkd,
    preTripHkd,
    inTripHkd,
    inTripByCurrency,
    totalByCurrency,
    dailyAvgHkd,
    dailyAvgDefaultCurrency,
    elapsedDays,
    totalDays,
    daysLeft,
    budgetPct,
    budgetLeftHkd,
  };
}

/** One short status for a dated trip: "Starts in 18 days", "12 days left", "Ended". */
export function tripCountdown(trip: Trip, today = localDay(new Date().toISOString())): string | null {
  const now = dayNum(today);
  const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
  const start = dayNum(trip.startDate ?? '');
  const end = dayNum(trip.endDate ?? '');
  if (now < start) return `Starts in ${days(start - now)}`;
  if (now > end) return 'Ended';
  if (now === end) return 'Last day';
  return end > now ? `${days(end - now)} left` : null;
}

/** Total HKD spent across all other trips (e.g. weekend Europe trips while viewing Exeter). */
export function otherTripsTotalHkd(excludeTripId: string, entries: Entry[]): number {
  let sum = 0;
  for (const e of entries) {
    if (e.kind === 'expense' && e.tripId && e.tripId !== excludeTripId) sum += myExpense(e);
  }
  return round2(sum);
}

/** Pick the featured trip: active trip first, else nearest non-archived trip
 *  (ongoing, then soonest upcoming, then undated, then most recently ended; ties keep list order). */
export function featuredTrip(
  trips: Trip[],
  activeTripId: string | null,
  today = localDay(new Date().toISOString())
): Trip | undefined {
  const live = trips.filter((t) => !t.archived);
  const active = activeTripId ? live.find((t) => t.id === activeTripId) : undefined;
  if (active) return active;
  const now = dayNum(today);
  const distance = (t: Trip): number => {
    const start = dayNum(t.startDate ?? '');
    const end = dayNum(t.endDate ?? '');
    if (now < start) return start - now;
    if (now > end) return 2e7 + now - end;
    return Number.isNaN(start) && Number.isNaN(end) ? 1e7 : 0; // day gaps stay well under 1e7
  };
  return live.sort((a, b) => distance(a) - distance(b))[0];
}

/** True when an active trip should auto-tag new expenses on `day` (YYYY-MM-DD).
 *  Undated trips always match; dated trips only auto-tag inside [startDate, endDate] inclusive. */
export function tripAutoTagsOnDay(trip: Trip | undefined, day = localDay(new Date().toISOString())): boolean {
  if (!trip || trip.archived) return false;
  const now = dayNum(day);
  if (!Number.isFinite(now)) return false;
  const start = dayNum(trip.startDate ?? '');
  const end = dayNum(trip.endDate ?? '');
  if (Number.isFinite(start) && now < start) return false;
  if (Number.isFinite(end) && now > end) return false;
  return true;
}

import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { NeoCard } from '../components/NeoCard';
import { DataLoadErrorBanner } from '../components/DataLoadErrorBanner';
import { useAppContext } from '../context/AppContext';
import { CategoryBreakdown } from '../components/Charts/CategoryBreakdown';
import { TrendChart } from '../components/Charts/TrendChart';
import { NetWorthChart, type NWPoint } from '../components/Charts/NetWorthChart';
import {
  dailySeries, elapsedDays, getTimezoneRevision, monthlySeries, monthRange, netWorthSeries, onTimezoneChange, totalsByCategory, yearRange,
} from '../utils/calculations';
import { filterByScope } from '../utils/trips';
import { latestFx } from '../utils/entryUi';
import { formatPeriod, parsePeriod } from '../utils/chartParams';
import { directionalSlide, EASE_OUT_EXPO, springs } from '../utils/animations';
import { useAnimations } from '../hooks/useAnimations';
import { useToday } from '../hooks/useToday';
import type { SpendScope } from '../types';

type Tab = 'expense' | 'income' | 'trend' | 'networth';
const TABS: [Tab, string][] = [['expense', 'Expenses'], ['income', 'Income'], ['trend', 'Trend'], ['networth', 'Net worth']];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const endOf = (d: Date) => new Date(d.getTime() - 1); // last ms before d

export const Charts: React.FC = () => {
  const { entries, categories, accounts, trips, loading, error, refetch } = useAppContext();
  const [params, setParams] = useSearchParams();
  const [periodDir, setPeriodDir] = useState(1);
  const { getVariants, getTransition, prefersReducedMotion } = useAnimations();
  const todayKey = useToday();
  const today = new Date();
  const tab: Tab = TABS.find(([k]) => k === params.get('tab'))?.[0] ?? 'expense';
  const { year, month } = parsePeriod(params.get('p'), today); // month null = whole year
  const setParam = (key: string, value: string | null) => {
    const p = new URLSearchParams(params);
    if (value === null) p.delete(key); else p.set(key, value);
    setParams(p, { replace: true });
  };
  const setTab = (t: Tab) => setParam('tab', t === 'expense' ? null : t);
  const setPeriod = (y: number, m: number | null) => setParam('p', formatPeriod(y, m));

  const liveTrips = useMemo(() => trips.filter((t) => !t.archived), [trips]);
  const hasTrips = liveTrips.length > 0 || entries.some((e) => Boolean(e.tripId));
  const rawScope = params.get('trip') ?? 'all';
  const scope: SpendScope = !hasTrips ? 'all' : rawScope;
  const setScope = (next: SpendScope) => setParam('trip', next === 'all' ? null : next);
  const scopedEntries = useMemo(() => filterByScope(entries, scope), [entries, scope]);

  const tzRev = useSyncExternalStore(onTimezoneChange, getTimezoneRevision, getTimezoneRevision);
  const range = useMemo(() => {
    void tzRev; // Local midnight can move even when the calendar date stays the same.
    return month === null ? yearRange(year) : monthRange(year, month);
  }, [year, month, tzRev]);
  const isCurrent = year === today.getFullYear() && (month === null || month === today.getMonth());
  const step = (dir: -1 | 1) => {
    setPeriodDir(dir);
    if (month === null) return setPeriod(year + dir, null);
    const d = new Date(year, month + dir, 1);
    setPeriod(d.getFullYear(), d.getMonth());
  };
  const switchTo = (m: boolean) => setPeriod(year, m ? (year === today.getFullYear() ? today.getMonth() : 0) : null);

  // Compute only the active tab's dataset instead of recalculating all 4 charts on every switch.
  const categoryRows = useMemo(() => {
    if (tab !== 'expense' && tab !== 'income') return [];
    return totalsByCategory(tab === 'expense' ? scopedEntries : entries, tab, range);
  }, [tab, scopedEntries, entries, range]);

  const trendData = useMemo(() => {
    void todayKey;
    if (tab !== 'trend') return null;
    const series = month === null ? monthlySeries(scopedEntries, year) : dailySeries(scopedEntries, year, month);
    return { series, elapsed: elapsedDays(range) };
  }, [tab, scopedEntries, year, month, range, todayKey]);

  const fx = useMemo(() => (tab === 'networth' ? latestFx(entries, accounts) : undefined), [tab, entries, accounts]);

  const netWorthData = useMemo<{ points: NWPoint[]; ended: boolean }>(() => {
    void todayKey;
    if (tab !== 'networth') return { points: [], ended: false };
    const now = new Date();
    const ends: { at: Date; label: string }[] = [];
    if (month === null) for (let m = 0; m < 12; m++) ends.push({ at: endOf(new Date(year, m + 1, 1)), label: MONTHS[m] });
    else for (let d = 1; d <= new Date(year, month + 1, 0).getDate(); d++) ends.push({ at: endOf(new Date(year, month, d + 1)), label: String(d) });
    const past = ends.filter((e) => e.at.getTime() <= now.getTime());
    const cur = ends.find((e) => e.at.getTime() > now.getTime());
    const pts = cur && range.from.getTime() <= now.getTime() ? [...past, { ...cur, at: now }] : past;
    const nw = netWorthSeries(accounts, entries, [endOf(range.from), ...pts.map((p) => p.at)], fx);
    return {
      points: nw.map((p, i) => ({ label: i === 0 ? '' : pts[i - 1].label, value: p.value })),
      ended: range.to.getTime() <= now.getTime(),
    };
  }, [tab, accounts, entries, year, month, range, fx, todayKey]);

  const title = month === null ? String(year) : `${MONTHS[month]} ${year}`;
  const arrow = 'w-11 h-11 bg-white dark:bg-zinc-900 border-2 border-black shadow-neo-sm neo-press-sm flex items-center justify-center disabled:opacity-30 disabled:shadow-none text-black dark:text-zinc-100';

  return (
    <div className="min-h-screen pb-28 bg-neo-bg dark:bg-zinc-950 text-black dark:text-zinc-100">
      <header className="sticky top-0 z-20 bg-neo-bg/95 dark:bg-zinc-950/95 backdrop-blur-md border-b-2 border-black px-5 py-4">
        <h1 className="text-3xl font-black uppercase leading-none tracking-tight">Charts</h1>
      </header>
      <DataLoadErrorBanner error={error} loading={loading} onRetry={refetch} />
      <div className="max-w-md mx-auto p-5 space-y-4">

      <div className="flex items-center gap-2">
        <button className={arrow} onClick={() => step(-1)} aria-label="Previous period"><ChevronLeft /></button>
        <div className="flex-1 text-center overflow-hidden" aria-live="polite">
          <motion.div
            key={title}
            custom={periodDir}
            variants={getVariants(directionalSlide)}
            initial="initial"
            animate="animate"
            className="font-black text-lg"
          >
            {title}
          </motion.div>
        </div>
        <button className={arrow} onClick={() => step(1)} disabled={isCurrent} aria-label="Next period"><ChevronRight /></button>
      </div>

      <div className="grid grid-cols-2 border-2 border-black shadow-neo-sm bg-white dark:bg-zinc-900 relative" role="tablist" aria-label="Period type">
        {([true, false] as const).map((m, idx) => {
          const selected = (month !== null) === m;
          return (
            <button
              key={String(m)}
              role="tab"
              aria-selected={selected}
              onClick={() => switchTo(m)}
              className={`relative py-2.5 font-bold select-none transition-colors duration-150 ${idx === 0 ? 'border-r-2 border-black' : ''} ${
                selected ? 'text-black' : 'hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              {selected && (
                <motion.span
                  layoutId="charts-period-plate"
                  className="absolute inset-0 bg-neo-yellow"
                  transition={getTransition(springs.plate)}
                  aria-hidden="true"
                />
              )}
              <span className="relative z-10">{m ? 'Month' : 'Year'}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-4 gap-1.5" role="tablist" aria-label="Chart type">
        {TABS.map(([k, label]) => {
          const active = tab === k;
          return (
            <button
              key={k}
              role="tab"
              aria-selected={active}
              onClick={() => setTab(k)}
              className={`relative py-2.5 px-1 border-2 border-black font-bold text-xs uppercase tracking-tight select-none neo-press-sm ${
                active ? 'text-black shadow-neo-sm' : 'bg-white dark:bg-zinc-900'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="charts-tab-plate"
                  className="absolute inset-0 bg-neo-yellow"
                  transition={getTransition(springs.plate)}
                  aria-hidden="true"
                />
              )}
              <span className="relative z-10">{label}</span>
            </button>
          );
        })}
      </div>

      {hasTrips && (tab === 'expense' || tab === 'trend') && (
        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-5 px-5 py-0.5" aria-label="Trip scope">
          {([
            ['all', 'All'],
            ['normal', 'Normal HK'],
            ...liveTrips.map((t) => [t.id, `${t.icon ? `${t.icon} ` : ''}${t.name}`] as [SpendScope, string]),
            ['trips', 'All trips'],
          ] as [SpendScope, string][]).map(([k, label]) => {
            const active = scope === k;
            return (
              <button
                key={k}
                type="button"
                aria-pressed={active}
                onClick={() => setScope(k)}
                className={`relative shrink-0 min-h-[40px] px-3 border-2 border-black font-bold text-xs select-none neo-press-sm ${
                  active ? 'text-black shadow-neo-sm' : 'bg-white dark:bg-zinc-900'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="charts-scope-plate"
                    className="absolute inset-0 bg-neo-blue"
                    transition={getTransition(springs.plate)}
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </div>
      )}

      {loading && entries.length === 0 ? (
        <NeoCard className="h-56 neo-skeleton" />
      ) : (
        <motion.div
          key={tab}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.16, ease: EASE_OUT_EXPO }}
        >
          {tab === 'expense' || tab === 'income' ? (
            <CategoryBreakdown kind={tab} rows={categoryRows} entries={tab === 'expense' ? scopedEntries : entries} categories={categories} range={range} />
          ) : tab === 'trend' && trendData ? (
            <TrendChart series={trendData.series} daily={month !== null} days={trendData.elapsed} />
          ) : (
            <NetWorthChart points={netWorthData.points} hasData={accounts.length > 0 || entries.length > 0} closeLabel={netWorthData.ended ? `End of ${title}` : 'Now'} table={month === null} />
          )}
        </motion.div>
      )}
      </div>
    </div>
  );
};

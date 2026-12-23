import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal, X } from 'lucide-react';
import { DayGroups } from '../components/DayGroups';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { DataLoadErrorBanner } from '../components/DataLoadErrorBanner';
import { TransactionSkeleton } from '../components/LoadingSkeleton';
import { SELECT_CLASS } from '../components/Chip';
import { useAppContext } from '../context/AppContext';
import { getTimezoneRevision, localMonth, monthRange, onTimezoneChange, rangeTotals } from '../utils/calculations';
import { firstWholeDays, indexById, KIND_LABEL } from '../utils/entryUi';
import { matchesEntryQuery, normalizeSearchQuery } from '../utils/search';
import { categoryStyle } from '../utils/categoryStyle';
import { collapsiblePanel, directionalSlide, springs } from '../utils/animations';
import { useAnimations } from '../hooks/useAnimations';
import type { EntryKind } from '../types';

const PAGE = 150;
const thisMonth = () => localMonth(new Date().toISOString());

const shiftMonth = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/**
 * Filters live in the URL so other screens can deep-link, e.g. /ledger?account=ID&month=all.
 * Params: q, kind, category, account, friend, month (YYYY-MM | all).
 */
export const Ledger: React.FC = () => {
  const { entries, accounts, categories, friends, trips, loading, error, refetch } = useAppContext();
  const [params, setParams] = useSearchParams();
  const [showFilters, setShowFilters] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [monthDir, setMonthDir] = useState(1);
  const [tzRev, setTzRev] = useState(() => getTimezoneRevision());
  useEffect(() => onTimezoneChange(() => setTzRev(getTimezoneRevision())), []);
  const { getVariants, getTransition, prefersReducedMotion } = useAnimations();

  const q = params.get('q') ?? '';
  const deferredQ = useDeferredValue(q);
  const month = params.get('month') ?? thisMonth();
  const kind = params.get('kind') ?? '';
  const category = params.get('category') ?? '';
  const account = params.get('account') ?? '';
  const friend = params.get('friend') ?? '';
  const trip = params.get('trip') ?? '';
  const filterCount = [kind, category, account, friend, trip].filter(Boolean).length;

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
    setLimit(PAGE);
  };

  const stepMonth = (dir: -1 | 1) => {
    setMonthDir(dir);
    set('month', shiftMonth(month, dir));
  };

  const lookups = useMemo(() => ({ accounts, categories, friends, trips }), [accounts, categories, friends, trips]);

  const filtered = useMemo(() => {
    void tzRev; // months and the page's day cut depend on the local timezone
    const nq = normalizeSearchQuery(deferredQ);
    return entries.filter((e) => {
      if (month !== 'all' && localMonth(e.occurredAt) !== month) return false;
      if (kind && e.kind !== kind) return false;
      if (category && e.categoryId !== category) return false;
      if (account && e.accountId !== account && e.toAccountId !== account) return false;
      if (friend && e.friendId !== friend && !e.shares.some((s) => s.friendId === friend)) return false;
      if (trip === 'normal' && e.tripId) return false;
      if (trip === 'trips' && !e.tripId) return false;
      if (trip && trip !== 'normal' && trip !== 'trips' && e.tripId !== trip) return false;
      return !nq || matchesEntryQuery(e, nq, lookups);
    });
  }, [entries, deferredQ, month, kind, category, account, friend, trip, lookups, tzRev]);

  const visible = useMemo(() => firstWholeDays(filtered, limit), [filtered, limit]);

  const totals = useMemo(() => {
    if (month === 'all') return rangeTotals(filtered);
    const [y, m] = month.split('-').map(Number);
    return rangeTotals(filtered, monthRange(y, m - 1));
  }, [filtered, month]);

  const clearFilters = () => {
    const next = new URLSearchParams(params);
    ['q', 'kind', 'category', 'account', 'friend', 'trip'].forEach((k) => next.delete(k));
    setParams(next, { replace: true });
  };
  const tripLabel = (id: string) => {
    if (id === 'normal') return 'Normal HK';
    if (id === 'trips') return 'All trips';
    const t = indexById(trips).get(id);
    return t ? `${t.icon ? `${t.icon} ` : ''}${t.name}` : 'Trip';
  };
  const activeChips = [
    kind && { key: 'kind', label: KIND_LABEL[kind as EntryKind] ?? kind },
    category && { key: 'category', label: indexById(categories).get(category)?.name ?? 'Category' },
    account && { key: 'account', label: indexById(accounts).get(account)?.name ?? 'Account' },
    friend && { key: 'friend', label: indexById(friends).get(friend)?.name ?? 'Friend' },
    trip && { key: 'trip', label: tripLabel(trip) },
  ].filter(Boolean) as { key: string; label: string }[];

  const monthText = month === 'all' ? 'All time'
    : new Date(`${month}-01T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  return (
    <div className="min-h-screen pb-28 bg-neo-bg dark:bg-zinc-950">
      <header className="sticky top-0 z-20 bg-neo-bg/95 dark:bg-zinc-950/95 backdrop-blur-md border-b-2 border-black px-5 pt-5 pb-3 space-y-3">
        <h1 className="text-3xl font-black uppercase leading-none tracking-tight dark:text-zinc-100">Ledger</h1>

        <div className="flex gap-2">
          <div className="flex-1 flex items-center justify-between bg-white dark:bg-zinc-900 border-2 border-black shadow-neo-sm overflow-hidden">
            <button
              type="button"
              aria-label="Previous month"
              disabled={month === 'all'}
              onClick={() => stepMonth(-1)}
              className="p-3 hover:bg-neo-yellow/30 active:bg-neo-yellow/60 transition-colors disabled:opacity-20 disabled:hover:bg-transparent dark:text-zinc-100"
            >
              <ChevronLeft size={20} />
            </button>
            <div className="flex-1 text-center overflow-hidden" aria-live="polite">
              <motion.span
                key={month}
                custom={monthDir}
                variants={getVariants(directionalSlide)}
                initial="initial"
                animate="animate"
                className="inline-block font-black uppercase text-sm dark:text-zinc-100"
              >
                {monthText}
              </motion.span>
            </div>
            <button
              type="button"
              aria-label="Next month"
              disabled={month === 'all' || month >= thisMonth()}
              onClick={() => stepMonth(1)}
              className="p-3 hover:bg-neo-yellow/30 active:bg-neo-yellow/60 transition-colors disabled:opacity-20 disabled:hover:bg-transparent dark:text-zinc-100"
            >
              <ChevronRight size={20} />
            </button>
          </div>
          <button
            type="button"
            aria-pressed={month === 'all'}
            onClick={() => set('month', month === 'all' ? thisMonth() : 'all')}
            className={`px-3 border-2 border-black font-bold text-sm shadow-neo-sm neo-press-sm ${month === 'all' ? 'bg-neo-yellow text-black' : 'bg-white dark:bg-zinc-900 dark:text-zinc-100'}`}
          >
            {month === 'all' ? 'All time ✓' : 'All time'}
          </button>
        </div>

        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-600 pointer-events-none" aria-hidden />
            <input
              type="search"
              value={q}
              onChange={(e) => set('q', e.target.value)}
              placeholder="Search title, note, amount…"
              aria-label="Search entries"
              className="w-full pl-9 pr-3 py-2.5 border-2 border-black font-bold text-sm bg-white dark:bg-zinc-900 dark:text-zinc-100 focus:shadow-neo-sm transition-shadow duration-150"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            aria-label="Filters"
            aria-expanded={showFilters}
            className={`relative w-11 border-2 border-black grid place-items-center shadow-neo-sm neo-press-sm ${filterCount || showFilters ? 'bg-neo-yellow text-black' : 'bg-white dark:bg-zinc-900 dark:text-zinc-100'}`}
          >
            <SlidersHorizontal size={18} />
            {filterCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 bg-black text-neo-yellow text-[10px] font-black grid place-items-center leading-none">
                {filterCount}
              </span>
            )}
          </button>
        </div>

        <AnimatePresence initial={false}>
          {showFilters && (
            <motion.div
              key="ledger-filters"
              variants={getVariants(collapsiblePanel)}
              initial="hidden"
              animate="visible"
              exit="hidden"
              className="overflow-hidden"
            >
              <div className="grid grid-cols-2 gap-2 pt-0.5 pb-1 pr-1">
                <select aria-label="Kind" className={SELECT_CLASS} value={kind} onChange={(e) => set('kind', e.target.value)}>
                  <option value="">All kinds</option>
                  {(Object.keys(KIND_LABEL) as EntryKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                </select>
                <select aria-label="Category" className={SELECT_CLASS} value={category} onChange={(e) => set('category', e.target.value)}>
                  <option value="">All categories</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{categoryStyle(c).emoji ?? ''} {c.name}</option>)}
                </select>
                <select aria-label="Account" className={SELECT_CLASS} value={account} onChange={(e) => set('account', e.target.value)}>
                  <option value="">All accounts</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.archived ? ' (archived)' : ''}</option>)}
                </select>
                <select aria-label="Friend" className={SELECT_CLASS} value={friend} onChange={(e) => set('friend', e.target.value)}>
                  <option value="">All friends</option>
                  {friends.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
                {trips.length > 0 && (
                  <select aria-label="Trip" className={`${SELECT_CLASS} col-span-2`} value={trip} onChange={(e) => set('trip', e.target.value)}>
                    <option value="">All scopes (Normal + Trips)</option>
                    <option value="normal">Normal HK (excl. trips)</option>
                    <option value="trips">All trips</option>
                    {trips.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.icon ? `${t.icon} ` : ''}{t.name}{t.archived ? ' (archived)' : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {activeChips.length > 0 && (
            <motion.div
              key="active-chips"
              variants={getVariants(collapsiblePanel)}
              initial="hidden"
              animate="visible"
              exit="hidden"
              className="overflow-hidden"
            >
              <div className="flex flex-wrap gap-2 py-1 pr-1">
                <AnimatePresence mode="popLayout">
                  {activeChips.map(({ key, label }) => (
                    <motion.button
                      key={key}
                      layout
                      type="button"
                      onClick={() => set(key, '')}
                      aria-label={`Remove filter ${label}`}
                      initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.88 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                      transition={getTransition(springs.snappy)}
                      className="flex items-center gap-1 pl-2.5 pr-1.5 py-1 bg-neo-yellow text-black border-2 border-black shadow-neo-sm neo-press-sm text-sm font-bold"
                    >
                      {label} <X size={14} aria-hidden />
                    </motion.button>
                  ))}
                </AnimatePresence>
                <button type="button" onClick={clearFilters} className="px-2 py-1 text-sm font-bold underline underline-offset-4 dark:text-zinc-100">
                  Clear all
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <p className="text-sm font-bold tabular-nums dark:text-zinc-100">
          <span>Spent <AnimatedNumber value={totals.expense} decimals={2} prefix="HK$" duration={320} /></span>
          <span className="mx-2 text-gray-600">·</span>
          <span className="text-neo-greenDark">Income <AnimatedNumber value={totals.income} decimals={2} prefix="HK$" duration={320} /></span>
          <span className="ml-2 font-medium text-gray-600">{filtered.length} entries</span>
        </p>
      </header>

      <DataLoadErrorBanner error={error} loading={loading} onRetry={refetch} />

      <main className="p-5 space-y-5">
        {loading ? (
          [1, 2, 3, 4].map((i) => <TransactionSkeleton key={i} />)
        ) : filtered.length === 0 ? (
          <div className="text-center py-16 space-y-3">
            <p className="font-bold dark:text-zinc-100">{q || filterCount ? 'No entries match' : month === 'all' ? 'No entries yet' : `No entries in ${monthText}`}</p>
            {(q || filterCount > 0) && (
              <button type="button" onClick={clearFilters} className="px-4 py-2 bg-white dark:bg-zinc-900 dark:text-zinc-100 border-2 border-black shadow-neo-sm neo-press-sm font-bold">
                Clear search and filters
              </button>
            )}
          </div>
        ) : (
          <DayGroups entries={visible} lookups={lookups} />
        )}
        {filtered.length > visible.length && (
          <button type="button" onClick={() => setLimit(visible.length + PAGE)} className="w-full py-3 border-2 border-black bg-white dark:bg-zinc-900 font-black uppercase text-sm shadow-neo-sm neo-press-sm dark:text-zinc-100">
            Show more ({filtered.length - visible.length})
          </button>
        )}
      </main>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Search, Settings, Users } from 'lucide-react';
import { NeoCard } from '../components/NeoCard';
import { DayGroups } from '../components/DayGroups';
import { MonthSummary } from '../components/Home/MonthSummary';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { DataLoadErrorBanner } from '../components/DataLoadErrorBanner';
import { TransactionSkeleton } from '../components/LoadingSkeleton';
import { useAppContext } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useSearch } from '../context/SearchContext';
import { getTimezoneRevision, onTimezoneChange, parseIsoTime, rangeTotals, totalOwed, weekRange } from '../utils/calculations';
import { computeTripStats, featuredTrip, tripCountdown } from '../utils/trips';
import { latestFx } from '../utils/entryUi';
import { IS_DEMO_MODE } from '../utils/demoSeed';
import { formatCurrency } from '../utils/formatters';
import { hkd } from '../components/Charts/format';
import { directionalSlide, EASE_OUT_EXPO } from '../utils/animations';
import { useAnimations } from '../hooks/useAnimations';
import { useToday } from '../hooks/useToday';

let shortDayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
onTimezoneChange(() => {
  shortDayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
});

const iconBtn =
  'w-12 h-12 bg-white dark:bg-zinc-900 border-2 border-black shadow-neo-sm neo-press-sm flex flex-col items-center justify-center gap-0.5 text-black dark:text-zinc-100';
const iconLabel = 'text-[9px] font-black uppercase leading-none';

export const Home: React.FC = () => {
  const { friends, entries, accounts, categories, trips, activeTripId, loading, error, refetch } = useAppContext();
  const { user } = useAuth();
  const { openSearch } = useSearch();
  const { getVariants, prefersReducedMotion } = useAnimations();
  const todayKey = useToday(); // the app can stay open past Sunday midnight

  const owed = useMemo(() => totalOwed(entries), [entries]);
  const owingFriendsCount = useMemo(() => friends.filter((f) => f.balance > 0).length, [friends]);
  const lookups = useMemo(() => ({ accounts, categories, friends, trips }), [accounts, categories, friends, trips]);
  const pinTrip = featuredTrip(trips, activeTripId); // not memoized: depends on today's date
  const pinStats = useMemo(() => (pinTrip ? computeTripStats(pinTrip, entries) : null), [pinTrip, entries]);
  // "Starts in 18 days · £1.00 = HK$10.12"
  const pinStatus = useMemo(() => {
    if (!pinTrip) return '';
    const c = pinTrip.defaultCurrency;
    const rate = c === 'HKD' ? undefined : latestFx(entries, accounts)[c];
    return [tripCountdown(pinTrip, todayKey), rate && `${formatCurrency(1, c)} = HK$${Number(rate.toFixed(4))}`].filter(Boolean).join(' · ');
  }, [pinTrip, entries, accounts, todayKey]);
  const [week, setWeek] = useState(0); // 0 = this week, -1 = last week…
  const [weekDir, setWeekDir] = useState(1);
  const [tzRev, setTzRev] = useState(() => getTimezoneRevision());
  useEffect(() => onTimezoneChange(() => setTzRev(getTimezoneRevision())), []);
  const stepWeek = (delta: -1 | 1) => {
    setWeekDir(delta);
    setWeek((w) => w + delta);
  };
  const range = useMemo(() => { void tzRev; void todayKey; return weekRange(week); }, [week, todayKey, tzRev]);
  const weekEntries = useMemo(() => {
    const from = range.from.getTime(), to = range.to.getTime();
    return entries.filter((e) => { const t = parseIsoTime(e.occurredAt); return t >= from && t < to; });
  }, [entries, range]);
  const totals = useMemo(() => rangeTotals(weekEntries), [weekEntries]);
  const weekLabel = week === 0 ? 'This week' : week === -1 ? 'Last week' : `${-week} weeks ago`;
  const weekDates = `${shortDayFmt.format(range.from)} – ${shortDayFmt.format(new Date(range.to.getTime() - 1))}`;

  const tripBudgetPct = pinStats?.budgetPct ?? null;
  const tripBarScale = tripBudgetPct !== null ? Math.min(1, Math.max(0, tripBudgetPct / 100)) : 0;

  return (
    <div className="min-h-screen pb-28 bg-neo-bg dark:bg-zinc-950 transition-colors duration-300">
      <header className="sticky top-0 z-20 bg-neo-bg/95 dark:bg-zinc-950/95 backdrop-blur-md border-b-2 border-black px-5 py-3 flex items-center justify-between">
        <div className="min-w-0">
          <h2 className="text-xl font-black uppercase leading-none tracking-tight dark:text-zinc-100">SquareOne</h2>
          <p className="text-xs font-bold text-gray-600 dark:text-zinc-400 uppercase tracking-widest mt-1 truncate">Hi, {user?.name || 'there'}</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={openSearch} className={iconBtn}><Search size={18} strokeWidth={2.5} aria-hidden="true" /><span className={iconLabel}>Search</span></button>
          <Link to="/friends" className={iconBtn}><Users size={18} strokeWidth={2.5} aria-hidden="true" /><span className={iconLabel}>Friends</span></Link>
          <Link to="/profile" className={iconBtn}><Settings size={18} strokeWidth={2.5} aria-hidden="true" /><span className={iconLabel}>Settings</span></Link>
        </div>
      </header>

      <DataLoadErrorBanner error={error} loading={loading} onRetry={refetch} />

      <div className="p-5 space-y-5">
        {IS_DEMO_MODE && (
          <div className="bg-neo-purple/40 border-2 border-black px-3 py-2 text-xs font-bold text-black flex items-center justify-between">
            <span>LOCAL DEMO SANDBOX · Not connected to live DB</span>
            <Link to="/trips" className="underline font-black uppercase py-3 -my-3">Trips</Link>
          </div>
        )}

        {pinTrip && pinStats && (
          <Link
            to={`/trips?id=${pinTrip.id}`}
            className="group block bg-neo-blue border-2 border-black shadow-neo neo-press p-3.5 text-black space-y-2.5"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 bg-white border-2 border-black grid place-items-center text-lg shrink-0 motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:-rotate-3">
                  {pinTrip.icon || '✈️'}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-black text-sm uppercase tracking-wide truncate">{pinTrip.name}</span>
                    {activeTripId === pinTrip.id && (
                      <span className="px-1.5 py-0.5 bg-neo-green border border-black text-[10px] font-black uppercase">
                        Auto-tag ON
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-bold text-black/80 mt-0.5 tabular-nums truncate">
                    {hkd(pinStats.totalHkd)}
                    {pinTrip.budgetHkd ? ` / ${hkd(pinTrip.budgetHkd)}` : ''}
                    {` · ${pinTrip.defaultCurrency} default`}
                  </p>
                  {pinStatus && <p className="text-xs font-bold text-black/80 tabular-nums">{pinStatus}</p>}
                </div>
              </div>
              <ChevronRight
                size={20}
                strokeWidth={2.5}
                className="shrink-0 motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:translate-x-0.5"
              />
            </div>
            {tripBudgetPct !== null && (
              <div className="flex items-center gap-2">
                <div className="flex-1 h-2 bg-white/80 border border-black overflow-hidden">
                  <motion.div
                    className={`h-full origin-left ${tripBudgetPct >= 90 ? 'bg-neo-red' : 'bg-neo-yellow'}`}
                    initial={prefersReducedMotion ? { scaleX: tripBarScale } : { scaleX: 0 }}
                    animate={{ scaleX: tripBarScale }}
                    transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
                  />
                </div>
                <span className="text-[10px] font-black uppercase tabular-nums shrink-0">{tripBudgetPct}%</span>
              </div>
            )}
          </Link>
        )}

        <MonthSummary />

        <section>
          <Link
            to="/friends"
            className="group flex items-center justify-between gap-3 bg-neo-orange border-2 border-black shadow-neo neo-press p-4 text-black"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-xs font-bold uppercase tracking-widest text-black/75">Friends owe you</p>
                {owingFriendsCount > 0 && (
                  <span className="px-1.5 py-0.5 bg-white/85 border border-black text-[10px] font-black uppercase leading-none">
                    {owingFriendsCount} {owingFriendsCount === 1 ? 'friend' : 'friends'}
                  </span>
                )}
              </div>
              <p className="text-3xl font-black tracking-tighter mt-0.5">
                <AnimatedNumber value={owed} decimals={2} prefix="HK$" />
              </p>
            </div>
            <ChevronRight
              size={22}
              strokeWidth={2.75}
              className="shrink-0 motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:translate-x-1"
              aria-hidden="true"
            />
          </Link>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between bg-white dark:bg-zinc-900 border-2 border-black shadow-neo-sm overflow-hidden">
            <button
              type="button"
              aria-label="Previous week"
              onClick={() => stepWeek(-1)}
              className="p-3 hover:bg-neo-yellow/30 active:bg-neo-yellow/60 transition-colors dark:text-zinc-100"
            >
              <ChevronLeft size={22} />
            </button>
            <div className="text-center flex-1 overflow-hidden" aria-live="polite">
              <motion.div
                key={week}
                custom={weekDir}
                variants={getVariants(directionalSlide)}
                initial="initial"
                animate="animate"
              >
                <p className="font-black uppercase text-sm leading-tight dark:text-zinc-100">{weekLabel}</p>
                <p className="text-xs font-medium text-gray-600 dark:text-zinc-400">{weekDates}</p>
              </motion.div>
            </div>
            <button
              type="button"
              aria-label="Next week"
              disabled={week === 0}
              onClick={() => stepWeek(1)}
              className="p-3 hover:bg-neo-yellow/30 active:bg-neo-yellow/60 transition-colors disabled:opacity-20 disabled:hover:bg-transparent dark:text-zinc-100"
            >
              <ChevronRight size={22} />
            </button>
          </div>

          <div className="flex items-baseline justify-between px-1 text-sm font-bold tabular-nums">
            <span className="dark:text-zinc-100">
              Spent <AnimatedNumber value={totals.expense} decimals={2} prefix="HK$" duration={320} />
              {totals.income > 0 && (
                <span className="text-neo-greenDark ml-3">
                  Income <AnimatedNumber value={totals.income} decimals={2} prefix="HK$" duration={320} />
                </span>
              )}
            </span>
            <Link to="/ledger" className="text-xs font-bold uppercase underline decoration-2 underline-offset-4 py-3 -my-3 pl-3 hover:text-black dark:text-zinc-100">
              Ledger
            </Link>
          </div>

          {loading ? (
            [1, 2, 3, 4].map((i) => <TransactionSkeleton key={i} />)
          ) : (
            <motion.div
              key={week}
              custom={weekDir}
              variants={getVariants(directionalSlide)}
              initial="initial"
              animate="animate"
            >
              {weekEntries.length > 0 ? (
                <div className="space-y-5"><DayGroups entries={weekEntries} lookups={lookups} /></div>
              ) : (
                <NeoCard className="text-center py-8">
                  <p className="font-bold dark:text-zinc-100">No entries {week === 0 ? 'this week yet' : 'this week'}</p>
                  <p className="text-sm text-gray-600 dark:text-zinc-400 mt-1">{week === 0 ? 'Tap + to log an expense.' : 'Use the arrows to check another week.'}</p>
                </NeoCard>
              )}
            </motion.div>
          )}
        </section>
      </div>
    </div>
  );
};

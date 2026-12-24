import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { NeoCard } from '../NeoCard';
import { AnimatedNumber } from '../AnimatedNumber';
import { useAppContext } from '../../context/AppContext';
import { categoryName, getTimezoneRevision, localDay, monthRange, onTimezoneChange, pctChange, rangeTotals, totalsByCategory } from '../../utils/calculations';
import { indexById } from '../../utils/entryUi';
import { categoryStyle } from '../../utils/categoryStyle';
import { featuredTrip, filterByScope } from '../../utils/trips';
import { collapsiblePanel, EASE_OUT_EXPO, springs } from '../../utils/animations';
import { useAnimations } from '../../hooks/useAnimations';
import { hkd } from '../Charts/format';
import type { SpendScope } from '../../types';

const KEY = 'squareone_month_summary_collapsed';
const SCOPE_KEY = 'squareone_home_scope';

/** Monthly recap: spent vs last month and top categories (→ /charts). Supports Normal HK / Trip / All scope. */
export const MonthSummary: React.FC = () => {
  const { entries, categories, trips, activeTripId } = useAppContext();
  const { getVariants, getTransition, prefersReducedMotion } = useAnimations();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(KEY) === '1');
  const toggle = () => setCollapsed((c) => { localStorage.setItem(KEY, c ? '0' : '1'); return !c; });

  const hasTrips = useMemo(
    () => trips.some((t) => !t.archived) || entries.some((e) => Boolean(e.tripId)),
    [trips, entries]
  );
  const pin = featuredTrip(trips, activeTripId); // not memoized: depends on today's date
  const midTarget: SpendScope = pin ? pin.id : 'trips';

  const [scope, setScopeState] = useState<SpendScope>(() => localStorage.getItem(SCOPE_KEY) || 'normal');
  const setScope = (next: SpendScope) => {
    setScopeState(next);
    try { localStorage.setItem(SCOPE_KEY, next); } catch { /* ignore */ }
  };

  // Resolve scope: if no trips exist yet, show all; a stored trip means the trip tab (whichever
  // trip it shows now); if stored trip was deleted, fall back to normal.
  const effectiveScope: SpendScope = !hasTrips
    ? 'all'
    : scope === 'normal' || scope === 'all'
      ? scope
      : scope === 'trips' || trips.some((t) => t.id === scope) ? midTarget : 'normal';

  const [tzRev, setTzRev] = useState(() => getTimezoneRevision());
  useEffect(() => onTimezoneChange(() => setTzRev(getTimezoneRevision())), []);
  const scopedEntries = useMemo(() => filterByScope(entries, effectiveScope), [entries, effectiveScope]);
  const todayKey = localDay(new Date().toISOString());
  const { thisMonth, prevToDate } = useMemo(() => {
    void tzRev;
    const [y, m, d] = todayKey.split('-').map(Number);
    const curMonth = monthRange(y, m - 1);
    const prevMonth = monthRange(y, m - 2);
    const sameDay = new Date(y, m - 2, d + 1);
    return {
      thisMonth: curMonth,
      prevToDate: { from: prevMonth.from, to: sameDay < prevMonth.to ? sameDay : prevMonth.to },
    };
  }, [todayKey, tzRev]);

  const cur = useMemo(() => rangeTotals(scopedEntries, thisMonth), [scopedEntries, thisMonth]);
  const tripsThisMonth = useMemo(
    () => (hasTrips && effectiveScope === 'normal' ? rangeTotals(filterByScope(entries, 'trips'), thisMonth).expense : 0),
    [entries, hasTrips, effectiveScope, thisMonth]
  );

  // Compare like for like: last month up to the same day, not the full month.
  const prev = useMemo(() => (collapsed ? { expense: 0, income: 0, net: 0 } : rangeTotals(scopedEntries, prevToDate)), [collapsed, scopedEntries, prevToDate]);
  const diff = cur.expense - prev.expense;
  const pct = pctChange(cur.expense, prev.expense);
  const top = useMemo(() => (collapsed ? [] : totalsByCategory(scopedEntries, 'expense', thisMonth).slice(0, 3)), [collapsed, scopedEntries, thisMonth]);
  const categoryMap = useMemo(() => indexById(categories), [categories]);
  const topMax = top[0]?.total || 1;
  const label = 'text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-zinc-400';

  const midLabel = pin ? `${pin.icon ? `${pin.icon} ` : ''}${pin.name}` : 'Trips';
  const spentCaption =
    effectiveScope === 'normal' && hasTrips ? 'You spent (excl. trips)'
    : effectiveScope === midTarget && pin ? `${pin.name} this month`
    : 'You spent';
  const chartsHref = effectiveScope === 'all' ? '/charts' : `/charts?trip=${encodeURIComponent(effectiveScope)}`;

  return (
    <NeoCard color="bg-white dark:bg-zinc-900 text-black dark:text-zinc-100" className="overflow-hidden">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={!collapsed}
        className="w-full flex items-center justify-between gap-2 text-left py-2.5 -my-2.5 group"
      >
        <span className="text-xs font-black uppercase tracking-wider">This month</span>
        <span className="flex items-center gap-2">
          {collapsed && <span className="font-black tabular-nums text-sm">{hkd(cur.expense)} spent</span>}
          <ChevronDown
            size={18}
            aria-hidden="true"
            className={`motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out ${collapsed ? '-rotate-90' : ''}`}
          />
        </span>
      </button>

      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div
            key="month-summary-body"
            variants={getVariants(collapsiblePanel)}
            initial="hidden"
            animate="visible"
            exit="hidden"
            className="overflow-hidden"
          >
            <div className="pt-3.5 space-y-3.5">
              {hasTrips && (
                <div
                  className="grid grid-cols-3 border-2 border-black bg-neo-bg dark:bg-zinc-950 text-[11px] font-black uppercase relative"
                  role="tablist"
                  aria-label="Spending scope"
                >
                  {([
                    ['normal', 'Normal HK'],
                    [midTarget, midLabel],
                    ['all', 'All'],
                  ] as [SpendScope, string][]).map(([key, text], i) => {
                    const active = effectiveScope === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setScope(key)}
                        className={`relative py-2.5 px-1.5 truncate select-none transition-colors duration-150 ${
                          i < 2 ? 'border-r-2 border-black' : ''
                        } ${active ? 'text-black' : 'text-gray-700 dark:text-zinc-300 hover:bg-black/5 dark:hover:bg-white/5'}`}
                      >
                        {active && (
                          <motion.span
                            layoutId="home-scope-plate"
                            className="absolute inset-0 bg-neo-yellow"
                            transition={getTransition(springs.plate)}
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative z-10">{text}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <Link to={chartsHref} aria-label="Open charts" className="group block space-y-3.5">
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <div className={label}>{spentCaption}</div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-gray-600 dark:text-zinc-400 tabular-nums">
                      {effectiveScope === 'normal' && tripsThisMonth > 0 && `+${hkd(tripsThisMonth)} in trips`}
                      <ArrowUpRight
                        size={14}
                        strokeWidth={2.5}
                        className="motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5"
                        aria-hidden="true"
                      />
                    </span>
                  </div>
                  <div className="text-3xl font-black tracking-tight mt-0.5">
                    <AnimatedNumber value={cur.expense} decimals={0} prefix="HK$" />
                  </div>
                  {prev.expense > 0 && (
                    <div className="text-sm font-medium text-gray-600 dark:text-zinc-400 mt-0.5">
                      {diff === 0 ? 'Same as' : `${hkd(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than`} this time last month
                      {pct !== null && diff !== 0 && (
                        <span className={`font-black ml-1 ${diff > 0 ? 'text-neo-danger' : 'text-neo-greenDark'}`}>
                          ({pct > 0 ? '+' : ''}{pct}%)
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {(effectiveScope === 'normal' || effectiveScope === 'all') && (
                  <div className="grid grid-cols-2 gap-3 border-t-2 border-black pt-3">
                    <div>
                      <div className={label}>Income</div>
                      <div className="font-black text-base text-neo-greenDark">
                        <AnimatedNumber value={cur.income} decimals={0} prefix="HK$" />
                      </div>
                    </div>
                    <div>
                      <div className={label}>Income − spent</div>
                      <div className={`font-black text-base ${cur.net < 0 ? 'text-neo-danger' : 'text-neo-greenDark'}`}>
                        <AnimatedNumber value={cur.net} decimals={0} prefix="HK$" signed />
                      </div>
                    </div>
                  </div>
                )}

                {top.length > 0 && (
                  <div className="border-t-2 border-black pt-3">
                    <div className={label}>Top categories</div>
                    <div className="grid grid-cols-3 gap-2.5 mt-2">
                      {top.map((t) => {
                        const cat = t.categoryId ? categoryMap.get(t.categoryId) : undefined;
                        const barColor = cat ? categoryStyle(cat).color : '#D4D4D8';
                        const ratio = Math.max(0.14, t.total / topMax);
                        return (
                          <div key={t.categoryId ?? 'none'} className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 border border-black shrink-0"
                                style={{ backgroundColor: barColor }}
                                aria-hidden="true"
                              />
                              <span className="text-xs font-bold truncate">{categoryName(categories, t.categoryId)}</span>
                            </div>
                            <div className="font-black text-sm tabular-nums mt-0.5">{hkd(t.total)}</div>
                            <div className="mt-1.5 h-1.5 w-full bg-neo-bg dark:bg-zinc-800 border border-black overflow-hidden">
                              <motion.div
                                className="h-full origin-left"
                                style={{ backgroundColor: barColor }}
                                initial={prefersReducedMotion ? { scaleX: ratio } : { scaleX: 0 }}
                                animate={{ scaleX: ratio }}
                                transition={{ duration: 0.42, ease: EASE_OUT_EXPO }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </NeoCard>
  );
};

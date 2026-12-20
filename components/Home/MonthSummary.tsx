import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { NeoCard } from '../NeoCard';
import { useAppContext } from '../../context/AppContext';
import { categoryName, monthRange, pctChange, rangeTotals, totalsByCategory } from '../../utils/calculations';
import { featuredTrip, filterByScope } from '../../utils/trips';
import { hkd } from '../Charts/format';
import type { SpendScope } from '../../types';

const KEY = 'squareone_month_summary_collapsed';
const SCOPE_KEY = 'squareone_home_scope';

/** Monthly recap: spent vs last month and top categories (→ /charts). Supports Normal HK / Trip / All scope. */
export const MonthSummary: React.FC = () => {
  const { entries, categories, trips, activeTripId } = useAppContext();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(KEY) === '1');
  const toggle = () => setCollapsed((c) => { localStorage.setItem(KEY, c ? '0' : '1'); return !c; });

  const hasTrips = trips.some((t) => !t.archived) || entries.some((e) => Boolean(e.tripId));
  const pin = useMemo(() => featuredTrip(trips, activeTripId), [trips, activeTripId]);

  const [scope, setScopeState] = useState<SpendScope>(() => localStorage.getItem(SCOPE_KEY) || 'normal');
  const setScope = (next: SpendScope) => {
    setScopeState(next);
    try { localStorage.setItem(SCOPE_KEY, next); } catch { /* ignore */ }
  };

  // Resolve scope: if no trips exist yet, show all; if stored trip was deleted, fall back to normal.
  const effectiveScope: SpendScope = !hasTrips
    ? 'all'
    : scope === 'normal' || scope === 'all' || scope === 'trips'
      ? scope
      : trips.some((t) => t.id === scope) ? scope : 'normal';

  const scopedEntries = useMemo(() => filterByScope(entries, effectiveScope), [entries, effectiveScope]);
  const now = new Date();
  const thisMonth = monthRange(now.getFullYear(), now.getMonth());
  const cur = rangeTotals(scopedEntries, thisMonth);
  const tripsThisMonth = useMemo(
    () => (hasTrips ? rangeTotals(filterByScope(entries, 'trips'), thisMonth).expense : 0),
    [entries, hasTrips, thisMonth]
  );

  // Compare like for like: last month up to the same day, not the full month.
  const prevMonth = monthRange(now.getFullYear(), now.getMonth() - 1);
  const sameDay = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate() + 1);
  const prev = rangeTotals(scopedEntries, { from: prevMonth.from, to: sameDay < prevMonth.to ? sameDay : prevMonth.to });
  const diff = cur.expense - prev.expense;
  const pct = pctChange(cur.expense, prev.expense);
  const top = totalsByCategory(scopedEntries, 'expense', thisMonth).slice(0, 3);
  const label = 'text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-zinc-400';

  const midTarget: SpendScope = pin ? pin.id : 'trips';
  const midLabel = pin ? `${pin.icon ? `${pin.icon} ` : ''}${pin.name}` : 'Trips';
  const spentCaption =
    effectiveScope === 'normal' && hasTrips ? 'You spent (excl. trips)'
    : effectiveScope === midTarget && pin ? `${pin.name} this month`
    : 'You spent';
  const chartsHref = effectiveScope === 'all' ? '/charts' : `/charts?trip=${encodeURIComponent(effectiveScope)}`;

  return (
    <NeoCard color="bg-white dark:bg-zinc-900 text-black dark:text-zinc-100" className="space-y-3">
      <button type="button" onClick={toggle} aria-expanded={!collapsed} className="w-full flex items-center justify-between gap-2 text-left py-3 -my-3">
        <span className="text-xs font-black uppercase tracking-wider">This month</span>
        <span className="flex items-center gap-2">
          {collapsed && <span className="font-black">{hkd(cur.expense)} spent</span>}
          <ChevronDown size={18} aria-hidden="true" className={`transition-transform ${collapsed ? '-rotate-90' : ''}`} />
        </span>
      </button>

      {!collapsed && (
        <>
          {hasTrips && (
            <div className="grid grid-cols-3 border-2 border-black bg-neo-bg dark:bg-zinc-950 text-[11px] font-black uppercase" role="tablist" aria-label="Spending scope">
              {([
                ['normal', 'Normal HK'],
                [midTarget, midLabel],
                ['all', 'All'],
              ] as [SpendScope, string][]).map(([key, text], i) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={effectiveScope === key}
                  onClick={() => setScope(key)}
                  className={`py-3 px-1 truncate ${i < 2 ? 'border-r-2 border-black' : ''} ${
                    effectiveScope === key ? 'bg-neo-yellow text-black' : 'text-gray-700 dark:text-zinc-300'
                  }`}
                >
                  {text}
                </button>
              ))}
            </div>
          )}

          <Link to={chartsHref} aria-label="Open charts" className="block space-y-3">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <div className={label}>{spentCaption}</div>
                {effectiveScope === 'normal' && tripsThisMonth > 0 && (
                  <span className="text-[11px] font-bold text-gray-600 dark:text-zinc-400 tabular-nums">
                    +{hkd(tripsThisMonth)} in trips
                  </span>
                )}
              </div>
              <div className="text-3xl font-black">{hkd(cur.expense)}</div>
              {prev.expense > 0 && (
                <div className="text-sm font-medium text-gray-600 dark:text-zinc-400">
                  {diff === 0 ? 'Same as' : `${hkd(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than`} this time last month
                  {pct !== null && diff !== 0 && <span className={`font-black ml-1 ${diff > 0 ? 'text-neo-danger' : 'text-neo-greenDark'}`}>({pct > 0 ? '+' : ''}{pct}%)</span>}
                </div>
              )}
            </div>
            {(effectiveScope === 'normal' || effectiveScope === 'all') && (
              <div className="grid grid-cols-2 gap-2 border-t-2 border-black pt-3">
                <div><div className={label}>Income</div><div className="font-black text-neo-greenDark">{hkd(cur.income)}</div></div>
                <div><div className={label}>Income − spent</div><div className={`font-black ${cur.net < 0 ? 'text-neo-danger' : 'text-neo-greenDark'}`}>{hkd(cur.net, true)}</div></div>
              </div>
            )}
            {top.length > 0 && (
              <div className="border-t-2 border-black pt-3">
                <div className={label}>Top categories</div>
                <div className="grid grid-cols-3 gap-2 mt-1">
                  {top.map((t) => (
                    <div key={t.categoryId ?? 'none'} className="min-w-0">
                      <div className="text-xs font-bold truncate">{categoryName(categories, t.categoryId)}</div>
                      <div className="font-black text-sm">{hkd(t.total)}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Link>
        </>
      )}
    </NeoCard>
  );
};

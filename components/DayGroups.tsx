import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import type { Entry } from '../types';
import { EntryRow } from './EntryRow';
import { getTimezoneRevision, localDay, myExpense, incomeAmount, onTimezoneChange, refreshTimezoneCaches } from '../utils/calculations';
import { dayLabel, type Lookups } from '../utils/entryUi';
import { formatCurrency } from '../utils/formatters';
import { EASE_OUT_EXPO } from '../utils/animations';
import { useAnimations } from '../hooks/useAnimations';

/** Entries (newest first) grouped under day headers with that day's spent / income. Used by Ledger and Home. */
export const DayGroups: React.FC<{ entries: Entry[]; lookups: Lookups }> = React.memo(({ entries, lookups }) => {
  const { prefersReducedMotion } = useAnimations();
  // Refresh relative headers ("Today" / "Yesterday") and timezone caches across midnight or travel on resume.
  const [dayEpoch, setDayEpoch] = useState(() => `${localDay(new Date().toISOString())}|${getTimezoneRevision()}`);
  useEffect(() => {
    const syncDay = () => {
      refreshTimezoneCaches();
      setDayEpoch(`${localDay(new Date().toISOString())}|${getTimezoneRevision()}`);
    };
    const onVis = () => { if (document.visibilityState === 'visible') syncDay(); };
    const unsubTz = onTimezoneChange(() => {
      setDayEpoch(`${localDay(new Date().toISOString())}|${getTimezoneRevision()}`);
    });
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', syncDay);
    return () => {
      unsubTz();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', syncDay);
    };
  }, []);

  const days = useMemo(() => {
    void dayEpoch;
    const groups: { day: string; label: string; spent: number; earned: number; items: Entry[] }[] = [];
    for (const e of entries) {
      const day = localDay(e.occurredAt);
      let last = groups[groups.length - 1];
      if (!last || last.day !== day) {
        last = { day, label: dayLabel(day), spent: 0, earned: 0, items: [] };
        groups.push(last);
      }
      last.items.push(e);
      last.spent += myExpense(e);
      last.earned += incomeAmount(e);
    }
    return groups;
  }, [entries, dayEpoch]);

  return (
    <>
      {days.map(({ day, label, spent, earned, items }, idx) => {
        // Only stagger the first 6 visible groups; skip animation overhead for offscreen groups below the fold.
        const animateSection = !prefersReducedMotion && idx < 6;
        const delay = animateSection ? Math.min(idx * 0.025, 0.1) : 0;
        return (
          <motion.section
            key={day}
            aria-label={label}
            initial={animateSection ? { opacity: 0, y: 8 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={animateSection ? { duration: 0.18, delay, ease: EASE_OUT_EXPO } : { duration: 0 }}
          >
            <div className="flex items-baseline justify-between mb-1.5 px-1">
              <h2 className="text-xs font-black uppercase tracking-widest dark:text-zinc-100">{label}</h2>
              <span className="text-xs font-black tabular-nums">
                {spent > 0 && <span className="dark:text-zinc-100">-{formatCurrency(spent)}</span>}
                {earned > 0 && <span className="text-neo-greenDark ml-2">+{formatCurrency(earned)}</span>}
              </span>
            </div>
            <div className="border-2 border-black shadow-neo-sm divide-y-2 divide-black/10 overflow-hidden bg-white dark:bg-zinc-900">
              {items.map((e) => <EntryRow key={e.id} entry={e} lookups={lookups} />)}
            </div>
          </motion.section>
        );
      })}
    </>
  );
});
DayGroups.displayName = 'DayGroups';

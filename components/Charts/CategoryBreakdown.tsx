import React, { useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { NeoCard } from '../NeoCard';
import { AnimatedNumber } from '../AnimatedNumber';
import { categoryEntries, categoryName, incomeAmount, myExpense, type DateRange } from '../../utils/calculations';
import { formatDate } from '../../utils/formatters';
import type { Category, CategoryKind, Entry } from '../../types';
import type { CategoryTotal } from '../../utils/calculations';
import { CategoryTile } from '../CategoryTile';
import { categoryStyle } from '../../utils/categoryStyle';
import { collapsiblePanel, EASE_OUT_EXPO } from '../../utils/animations';
import { useAnimations } from '../../hooks/useAnimations';
import { hkd, UNCAT_COLOR } from './format';

interface Props {
  kind: CategoryKind;
  rows: CategoryTotal[];
  entries: Entry[];
  categories: Category[];
  range: DateRange;
}

export const CategoryBreakdown: React.FC<Props> = ({ kind, rows, entries, categories, range }) => {
  const [open, setOpen] = useState<string | null | undefined>(undefined); // undefined = none open
  const { getVariants, prefersReducedMotion } = useAnimations();
  const total = rows.reduce((s, r) => s + r.total, 0);
  const catOf = (r: CategoryTotal) => categories.find((c) => c.id === r.categoryId);
  const color = (r: CategoryTotal) => { const c = catOf(r); return c ? categoryStyle(c).color : UNCAT_COLOR; };

  if (rows.length === 0) {
    return (
      <NeoCard className="text-center py-10">
        <p className="font-bold">No {kind === 'expense' ? 'expenses' : 'income'} in this period</p>
        <p className="text-sm text-gray-600 dark:text-zinc-400 mt-1">
          Tap the + button to log {kind === 'expense' ? 'a purchase' : 'some income'}, or switch period above.
        </p>
      </NeoCard>
    );
  }

  return (
    <div className="space-y-4">
      <NeoCard className="relative h-56 overflow-hidden">
        <motion.div
          className="w-full h-full"
          initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.9, rotate: -14 }}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          transition={{ duration: 0.42, ease: EASE_OUT_EXPO }}
        >
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 1, height: 1 }}>
            <PieChart>
              <Pie
                data={rows.map((r) => ({ ...r }))}
                dataKey="total"
                startAngle={90}
                endAngle={-270}
                innerRadius="66%"
                outerRadius="95%"
                stroke="#000"
                strokeWidth={2}
                isAnimationActive={false}
                onClick={(d) => setOpen((d as unknown as CategoryTotal).categoryId)}
              >
                {rows.map((r) => (
                  <Cell key={r.categoryId ?? 'none'} fill={color(r)} className="cursor-pointer outline-none" />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
        </motion.div>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <span className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-zinc-400">
            {kind === 'expense' ? 'Spent' : 'Earned'}
          </span>
          <span className="text-xl font-black tracking-tight">
            <AnimatedNumber value={total} decimals={0} prefix="HK$" duration={380} />
          </span>
        </div>
      </NeoCard>

      <NeoCard className="p-0 divide-y-2 divide-black overflow-hidden">
        {rows.map((r) => {
          const isOpen = open === r.categoryId;
          const list = isOpen ? categoryEntries(entries, kind, r.categoryId, range) : [];
          const rowColor = color(r);
          return (
            <div key={r.categoryId ?? 'none'}>
              <button
                className="group relative w-full flex items-center gap-3 p-3.5 text-left hover:bg-neo-yellow/10 dark:hover:bg-zinc-800/70 active:bg-gray-100 dark:active:bg-zinc-800 transition-colors"
                onClick={() => setOpen(isOpen ? undefined : r.categoryId)}
                aria-expanded={isOpen}
              >
                <CategoryTile
                  category={catOf(r)}
                  size="sm"
                  className="motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:-translate-y-0.5"
                />
                <span className="flex-1 min-w-0">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="font-bold leading-tight truncate">{categoryName(categories, r.categoryId)}</span>
                    <span className="font-black tabular-nums shrink-0">{hkd(r.total)}</span>
                  </span>
                  <span className="mt-1.5 flex items-center gap-2">
                    <span className="flex-1 h-1.5 bg-neo-bg dark:bg-zinc-800 border border-black/80 overflow-hidden">
                      <motion.span
                        className="block h-full origin-left"
                        style={{ backgroundColor: rowColor }}
                        initial={prefersReducedMotion ? { scaleX: r.percent / 100 } : { scaleX: 0 }}
                        animate={{ scaleX: Math.max(0.02, r.percent / 100) }}
                        transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
                      />
                    </span>
                    <span className="text-[11px] font-bold text-gray-600 dark:text-zinc-400 tabular-nums w-9 text-right shrink-0">
                      {r.percent}%
                    </span>
                  </span>
                </span>
                <ChevronDown
                  size={16}
                  className={`shrink-0 motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out ${isOpen ? 'rotate-180' : ''}`}
                />
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.ul
                    key="cat-entries"
                    variants={getVariants(collapsiblePanel)}
                    initial="hidden"
                    animate="visible"
                    exit="hidden"
                    className="bg-gray-50 dark:bg-zinc-800/90 border-t-2 border-black px-3.5 py-1 overflow-hidden divide-y divide-black/10 dark:divide-white/10"
                  >
                    {list.map((e) => (
                      <li key={e.id} className="flex items-center gap-2 py-2.5 text-sm">
                        <span className="w-14 shrink-0 text-xs font-medium text-gray-600 dark:text-zinc-400">
                          {formatDate(e.occurredAt, 'short')}
                        </span>
                        <span className="flex-1 truncate font-medium">{e.title || '—'}</span>
                        <span className="font-bold tabular-nums">{hkd(kind === 'expense' ? myExpense(e) : incomeAmount(e))}</span>
                      </li>
                    ))}
                  </motion.ul>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </NeoCard>
    </div>
  );
};

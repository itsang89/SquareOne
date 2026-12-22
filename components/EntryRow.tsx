import React from 'react';
import { Link } from 'react-router-dom';
import type { Entry } from '../types';
import { entryView, indexById, type Lookups } from '../utils/entryUi';
import { CategoryTile } from './CategoryTile';
import { formatCurrency } from '../utils/formatters';

/** One entry in a list. Tap opens the edit screen. `forFriend` shows the friend's side of it. */
export const EntryRow: React.FC<{ entry: Entry; lookups: Lookups; forFriend?: string }> = React.memo(({ entry, lookups, forFriend }) => {
  const v = entryView(entry, lookups, forFriend);
  const tone = v.tone === 'in' ? 'text-neo-greenDark' : v.tone === 'out' ? 'text-neo-ink dark:text-zinc-100' : 'text-gray-600 dark:text-zinc-400';
  // Split expenses list each friend's share under the row.
  const shares = !forFriend && entry.kind === 'expense' ? entry.shares : [];
  const friendMap = shares.length > 0 ? indexById(lookups.friends) : undefined;
  return (
    <Link
      to={`/entry/${entry.id}`}
      className="group block p-3.5 bg-white dark:bg-zinc-900 hover:bg-neo-yellow/15 dark:hover:bg-zinc-800/80 active:bg-neo-yellow/25 dark:active:bg-zinc-800 transition-colors duration-150"
    >
      <span className="flex items-center gap-3">
        <CategoryTile
          category={v.cat}
          kind={v.kind}
          className="motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out motion-safe:group-hover:-translate-y-0.5 motion-safe:group-hover:shadow-neo-sm motion-safe:group-active:translate-y-0"
        />
        <span className="flex-1 min-w-0">
          <span className="block font-bold text-[15px] leading-tight line-clamp-2 break-words dark:text-zinc-100">{v.title}</span>
          <span className="block text-xs font-medium text-gray-600 dark:text-zinc-400 line-clamp-2 mt-0.5">
            {entry.pending && <span className="mr-1 px-1 border border-black bg-neo-yellow text-black text-[10px] font-black uppercase">Pending sync</span>}
            {v.trip && !forFriend && (
              <span className="mr-1 px-1 border border-black bg-neo-blue text-black text-[10px] font-black uppercase whitespace-nowrap">
                {v.trip.icon ? `${v.trip.icon} ` : ''}{v.trip.name}
              </span>
            )}
            {v.sub || '—'}
          </span>
        </span>
        <span className="text-right shrink-0 motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out motion-safe:group-hover:-translate-x-0.5">
          <span className={`block font-bold text-[15px] tabular-nums ${tone}`}>
            {v.sign}{formatCurrency(v.amount, v.currency)}
          </span>
          {v.secondary && (
            <span className="block text-[11px] font-bold text-gray-600 dark:text-zinc-400 tabular-nums">
              {v.secondary}
            </span>
          )}
        </span>
      </span>
      {shares.length > 0 && (
        <span className="block mt-2 ml-[52px] border-l-2 border-black/20 dark:border-zinc-600 pl-3 space-y-1">
          {shares.map((s) => (
            <span key={s.friendId} className="flex justify-between gap-2 text-xs font-bold">
              <span className="truncate text-gray-600 dark:text-zinc-400">
                {friendMap?.get(s.friendId)?.name ?? 'Friend'} owes you
              </span>
              <span className="tabular-nums text-neo-greenDark shrink-0">{formatCurrency(s.amount, entry.currency)}</span>
            </span>
          ))}
        </span>
      )}
    </Link>
  );
});
EntryRow.displayName = 'EntryRow';

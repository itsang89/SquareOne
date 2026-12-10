import { useState } from 'react';
import { useAppContext } from '../../context/AppContext';
import { NeoCard } from '../NeoCard';
import { categoryName, localDay } from '../../utils/calculations';
import { formatCurrency } from '../../utils/formatters';
import { tripSummary } from '../../utils/tripSummary';

const exeter = { start: '2027-01-11', end: '2027-06-11', currency: 'GBP', wallets: [] as string[], categories: [] as string[] };
const field = 'block w-full min-w-0 border-2 border-black bg-white p-2 text-black dark:bg-zinc-950 dark:text-zinc-100';

function Filter({ label, options, selected, onChange }: {
  label: string;
  options: { id: string; name: string }[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <details className="border-2 border-black p-2">
      <summary className="cursor-pointer font-bold">{label} · {selected.length || 'All'}</summary>
      <div className="mt-2 grid">
        {options.map(({ id, name }) => (
          <label key={id} className="flex min-h-9 items-center gap-2">
            <input type="checkbox" checked={selected.includes(id)}
              onChange={(event) => onChange(event.target.checked ? [...selected, id] : selected.filter((value) => value !== id))} />
            {name}
          </label>
        ))}
      </div>
    </details>
  );
}

export function TripSummary() {
  const { entries, accounts, categories, loading } = useAppContext();
  const [filters, setFilters] = useState(exeter);
  const { start, end, currency, wallets } = filters;
  const result = tripSummary(entries, filters);
  const currencies = [...new Set(['GBP', ...accounts.map((a) => a.currency), ...entries.map((e) => e.currency)])]
    .filter((code) => code !== 'HKD').sort();

  return (
    <section className="grid gap-4 p-5 lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-start">
      <NeoCard className="space-y-3">
        <h2 className="text-xl font-black uppercase">Trip / FX summary</h2>
        <button type="button" onClick={() => setFilters(exeter)}
          className="border-2 border-black bg-neo-yellow px-3 py-2 text-sm font-bold text-black shadow-neo-sm">
          Exeter · Jan 11–Jun 11, 2027
        </button>
        <div className="grid grid-cols-2 gap-2">
          <label className="min-w-0 text-sm font-bold">Start date
            <input type="date" className={field} value={start} onChange={(e) => setFilters({ ...filters, start: e.target.value })} />
          </label>
          <label className="min-w-0 text-sm font-bold">End date
            <input type="date" className={field} value={end} onChange={(e) => setFilters({ ...filters, end: e.target.value })} />
          </label>
        </div>
        <label className="block text-sm font-bold">Currency
          <select className={field} value={currency} onChange={(e) => setFilters({ ...filters, currency: e.target.value })}>
            {currencies.map((code) => <option key={code}>{code}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 items-start gap-2">
          <Filter label="Wallets" options={[...accounts, { id: '', name: 'No wallet' }]} selected={wallets}
            onChange={(ids) => setFilters({ ...filters, wallets: ids })} />
          <Filter label="Categories" options={[...categories.filter((c) => c.kind === 'expense'), { id: '', name: 'Uncategorised' }]}
            selected={filters.categories} onChange={(ids) => setFilters({ ...filters, categories: ids })} />
        </div>
      </NeoCard>
      <NeoCard className="space-y-4">
        {loading ? <p>Loading expenses…</p> : !result ? <p>Choose a valid start and end date.</p> : (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div><dt className="text-sm font-bold">{currency} spend</dt><dd className="text-2xl font-black">{formatCurrency(result.spend, currency)}</dd></div>
              <div><dt className="text-sm font-bold">Booked HKD</dt><dd className="text-2xl font-black">{formatCurrency(result.booked)}</dd></div>
              <div className="col-span-2 flex flex-wrap items-baseline justify-between gap-x-2 border-t border-black pt-2 sm:col-span-1 sm:block sm:border-0 sm:p-0">
                <dt className="text-sm font-bold">Daily average · {result.elapsed < result.days ? `day ${result.elapsed} of ${result.days}` : `${result.days} days`}</dt><dd className="text-2xl font-black">{formatCurrency(result.daily, currency)}</dd>
              </div>
            </dl>
            <p className="text-sm">Your share of expenses. Booked HKD uses the rate saved on each entry. During the trip, the average covers the days so far.</p>
            {result.expenses.length ? (
              <>
                <h3 className="font-black uppercase">Top categories · booked HKD</h3>
                <ul>{result.top.map((row) => (
                  <li key={row.categoryId ?? ''} className="flex justify-between gap-2 border-t border-black py-2 dark:border-zinc-700">
                    <span>{categoryName(categories, row.categoryId)}</span><strong>{formatCurrency(row.total)}</strong>
                  </li>
                ))}</ul>
                <details>
                  <summary className="cursor-pointer font-bold">Booked rates by entry</summary>
                  <ul className="space-y-2 py-2 text-sm">{result.expenses.map((entry) => (
                    <li key={entry.id}>{localDay(entry.occurredAt)} · {entry.title} · 1 {currency} = {entry.fxRate} HKD</li>
                  ))}</ul>
                </details>
              </>
            ) : <p className="font-bold">No matching {currency} expenses.</p>}
          </>
        )}
      </NeoCard>
    </section>
  );
}

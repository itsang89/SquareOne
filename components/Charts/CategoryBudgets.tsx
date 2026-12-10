import { useState } from 'react';
import { useAppContext } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { useLocalPreference } from '../../hooks/useLocalPreference';
import { budgetStatus, parseBudget, readBudgets } from '../../utils/categoryBudget';
import { localDay } from '../../utils/calculations';
import { formatCurrency } from '../../utils/formatters';
import { NeoButton } from '../NeoButton';
import { NeoCard } from '../NeoCard';
import { NeoInput } from '../NeoInput';

function BudgetEditor({ name, amount, save }: { name: string; amount?: number; save: (value: number) => boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? amount?.toString() ?? '';
  const [status, setStatus] = useState('');
  return (
    <form className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2" onSubmit={(event) => {
      event.preventDefault();
      const value = text.trim() ? parseBudget(text) : 0;
      if (!Number.isFinite(value)) {
        setStatus('Enter a valid HKD amount with up to two decimal places.');
        return;
      }
      if (save(value)) {
        setDraft(null);
        setStatus(value ? 'Budget saved' : 'Budget removed');
      } else {
        setStatus('Browser storage is unavailable.');
      }
    }}>
      <NeoInput label="Limit (HKD)" aria-label={name + ' monthly budget (HKD)'} inputMode="decimal"
        value={text} onChange={(event) => { setDraft(event.target.value); setStatus(''); }} />
      <NeoButton className="mt-6 !px-3" type="submit">Save budget</NeoButton>
      {status && <p role="status" className="col-span-2 text-sm">{status}</p>}
    </form>
  );
}

export function CategoryBudgets() {
  const { user } = useAuth();
  return user ? <BudgetContent key={user.id} userId={user.id} /> : null;
}

function BudgetContent({ userId }: { userId: string }) {
  const { categories, entries, subscriptions, loading } = useAppContext();
  const [budgets, saveBudgets] = useLocalPreference('squareone:budgets:' + userId, readBudgets);
  const now = new Date();
  const scores = budgetStatus(entries, subscriptions, localDay(now.toISOString()));
  const month = now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const items = categories.filter((category) => category.kind === 'expense' && (!category.archived || budgets[category.id]));

  return (
    <section className="space-y-4 p-5">
      <NeoCard>
        <h2 className="text-xl font-black uppercase">Category budgets</h2>
        <p className="font-bold">{month} · HKD</p>
        <p className="mt-2 text-sm">Your share of booked expenses. Month-end estimates use your daily pace plus unposted bills due this month at their saved rates.</p>
        <p className="mt-1 text-sm">Budgets repeat monthly and are saved in this browser. Clear an amount and save to remove it.</p>
      </NeoCard>
      {loading ? <p>Loading spending…</p> : !items.length ? <p>Add an expense category to set a budget.</p> :
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {items.map(({ id, name }) => {
            const { spent, due, projected } = scores.get(id) ?? { spent: 0, due: 0, projected: 0 };
            const amount = budgets[id];
            return (
              <NeoCard key={id}>
                <h3 className="mb-3 text-lg font-black">{name}</h3>
                <BudgetEditor name={name} amount={amount} save={(value) => saveBudgets((previous) => {
                  const next = { ...previous };
                  if (value) next[id] = value;
                  else delete next[id];
                  return next;
                })} />
                <dl className="space-y-1 text-sm">
                  {[
                    ['Spent', formatCurrency(spent)],
                    ['Remaining', amount ? formatCurrency(amount - spent) : 'Set a budget'],
                    ['Bills due', formatCurrency(due)],
                    ['Projected month-end', formatCurrency(projected)],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-2"><dt>{label}</dt><dd className="font-bold">{value}</dd></div>
                  ))}
                </dl>
              </NeoCard>
            );
          })}
        </div>}
    </section>
  );
}

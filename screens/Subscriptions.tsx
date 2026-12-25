import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Plus } from 'lucide-react';
import { BackButton } from '../components/BackButton';
import { DataLoadErrorBanner } from '../components/DataLoadErrorBanner';
import { NeoButton } from '../components/NeoButton';
import { NeoInput } from '../components/NeoInput';
import { NeoModal } from '../components/NeoModal';
import { DeleteConfirmButton } from '../components/DeleteConfirmButton';
import { FieldLabel, SELECT_CLASS } from '../components/Chip';
import { useAppContext } from '../context/AppContext';
import { useToast } from '../components/ToastContext';
import { localDay, round2 } from '../utils/calculations';
import { latestFx } from '../utils/entryUi';
import { fetchEntryFx, parseEntryFxRate } from '../utils/entryFx';
import { knownRate, subscriptionCurrency } from '../utils/entryForm';
import { formatCurrency } from '../utils/formatters';
import type { Cadence, Subscription } from '../types';

const PER_MONTH: Record<Cadence, number> = { weekly: 52 / 12, monthly: 1, yearly: 1 / 12 };

export const Subscriptions: React.FC = () => {
  const { subscriptions, accounts, categories, entries, loading, error, refetch, addSubscription, updateSubscription, deleteSubscription, isProcessing } = useAppContext();
  const { success, error: showError } = useToast();
  const [editing, setEditing] = useState<Subscription | 'new' | null>(null);
  const [f, setF] = useState({ title: '', amount: '', categoryId: '', accountId: '', kind: 'expense' as Subscription['kind'], cadence: 'monthly' as Cadence, nextDate: '', currency: 'HKD', fx: undefined as string | undefined });
  // Bumped on every open/close, so a slow save never closes a different editor.
  const session = useRef(0);

  const perMonth = (k: Subscription['kind']) => round2(subscriptions.filter((s) => s.active && s.kind === k).reduce((t, s) => t + s.amount * s.fxRate * PER_MONTH[s.cadence], 0));
  const cats = categories.filter((c) => c.kind === f.kind && !c.archived);

  const open = (s: Subscription | 'new') => {
    session.current++;
    setEditing(s);
    const first = accounts.find((a) => !a.archived);
    setF(s === 'new'
      ? { title: '', amount: '', categoryId: '', accountId: first?.id ?? '', kind: 'expense', cadence: 'monthly', nextDate: localDay(new Date().toISOString()), currency: first?.currency ?? 'HKD', fx: undefined }
      : { title: s.title, amount: String(s.amount), kind: s.kind, categoryId: s.categoryId ?? '', accountId: s.accountId ?? '', cadence: s.cadence, nextDate: s.nextDate, currency: s.currency, fx: undefined });
  };
  const close = () => {
    session.current++;
    setEditing(null);
  };

  const done = (r: { success: boolean; error?: Error }, msg: string, at: number) => {
    if (!r.success) return showError('Could not save subscription', r.error?.message);
    success(msg);
    if (at === session.current) close();
  };

  const saved = editing && editing !== 'new' ? editing : undefined;
  const account = accounts.find((a) => a.id === f.accountId);
  const currency = subscriptionCurrency(account, f.currency);
  const currencies = [...new Set(['HKD', 'GBP', 'EUR', 'USD', currency, ...accounts.map((a) => a.currency)])];

  const fxMap = useMemo(() => latestFx(entries, accounts), [entries, accounts]);
  // Booked rate, then the rule's own; with neither, today's ECB rate. Always shown, so it is what gets saved.
  const known = currency === 'HKD' ? 1
    : knownRate(fxMap[currency], saved?.currency === currency ? saved.fxRate : undefined);
  const [ecb, setEcb] = useState<{ currency: string; rate?: number }>();
  const needsLookup = editing !== null && !known;
  useEffect(() => {
    if (!needsLookup) return;
    let current = true;
    void fetchEntryFx(currency, localDay(new Date().toISOString())).then((r) => {
      if (current) setEcb({ currency, rate: r?.rate });
    });
    return () => { current = false; };
  }, [needsLookup, currency]);
  const rateText = f.fx ?? String(known ?? (ecb?.currency === currency ? ecb.rate ?? '' : ''));
  const fxRate = currency === 'HKD' ? 1 : parseEntryFxRate(rateText);
  const unverified = (s: Subscription) => s.currency !== 'HKD' && s.fxRate === 1;

  const amount = parseFloat(f.amount);
  const valid = f.title.trim() && amount > 0 && fxRate > 0 && f.nextDate && (f.kind === 'expense' || f.accountId); // income entries need an account

  const save = async () => {
    if (!valid || !editing) return;
    const at = session.current;
    const data = {
      title: f.title.trim(), kind: f.kind, amount, cadence: f.cadence, nextDate: f.nextDate, currency, fxRate,
      categoryId: f.categoryId || undefined, accountId: f.accountId || undefined,
    };
    // An untouched date is left out, so an editor open while the bill posts can't rewind it.
    done(saved
      ? await updateSubscription(saved.id, { ...data, nextDate: f.nextDate === saved.nextDate ? undefined : f.nextDate })
      : await addSubscription(data), 'Subscription saved', at);
  };

  const toggle = async (s: Subscription) => {
    const r = await updateSubscription(s.id, { active: !s.active });
    if (!r.success) showError('Could not update', r.error?.message);
  };

  return (
    <div className="min-h-screen pb-28 bg-neo-bg dark:bg-zinc-950">
      <header className="sticky top-0 z-20 bg-neo-bg/95 dark:bg-zinc-950/95 backdrop-blur-sm border-b-2 border-black px-5 py-3 flex items-center justify-between">
        <BackButton to="/profile" />
        <h1 className="text-lg font-black uppercase tracking-widest dark:text-zinc-100">Subscriptions</h1>
        <button type="button" onClick={() => open('new')} aria-label="Add subscription" className="w-11 h-11 bg-neo-yellow border-2 border-black shadow-neo-sm grid place-items-center"><Plus size={20} /></button>
      </header>

      <DataLoadErrorBanner error={error} loading={loading} onRetry={refetch} />

      <main className="p-5 space-y-4">
        <div className="bg-white dark:bg-zinc-900 dark:text-zinc-100 border-2 border-black shadow-neo p-4">
          <p className="text-xs font-bold uppercase tracking-widest opacity-70">Per month</p>
          <p className="text-3xl font-black tracking-tighter tabular-nums">{loading && subscriptions.length === 0 ? '…' : formatCurrency(perMonth('expense'))}</p>
          {perMonth('income') > 0 && <p className="text-sm font-bold text-green-700 dark:text-green-400 tabular-nums">+ {formatCurrency(perMonth('income'))} income</p>}
        </div>

        <ul className="space-y-3">
          {subscriptions.map((s) => (
            <li key={s.id} className={`flex items-stretch bg-white dark:bg-zinc-900 border-2 border-black shadow-neo-sm ${s.active ? '' : 'opacity-50'}`}>
              <button type="button" onClick={() => open(s)} className="flex-1 min-w-0 p-3 flex items-center justify-between gap-3 text-left">
                <span className="min-w-0">
                  <span className="block font-bold truncate dark:text-zinc-100">{s.title}</span>
                  <span className="block text-[11px] font-bold uppercase text-gray-600">
                    {s.cadence} · {s.active ? `next ${s.nextDate}` : 'paused'}
                  </span>
                  {unverified(s) && <span className="block text-[11px] font-black uppercase text-neo-danger">Rate not set (1:1) · tap to fix</span>}
                  {s.kind === 'income' && !s.accountId && <span className="block text-[11px] font-black uppercase text-neo-danger">Needs an account · tap to fix</span>}
                </span>
                <span className="font-black dark:text-zinc-100">{s.kind === 'income' ? '+' : ''}{formatCurrency(s.amount, s.currency)}</span>
              </button>
              <button type="button" onClick={() => void toggle(s)} aria-label={s.active ? `Pause ${s.title}` : `Resume ${s.title}`} className="px-3 border-l-2 border-black dark:text-zinc-100 hover:bg-neo-yellow/40">
                {s.active ? <Pause size={16} /> : <Play size={16} />}
              </button>
            </li>
          ))}
          {!loading && subscriptions.length === 0 && (
            <li className="text-center py-10 px-4 space-y-3">
              <p className="font-bold dark:text-zinc-100">No subscriptions yet</p>
              <p className="text-sm text-gray-600 dark:text-zinc-400">Add rent, phone or streaming once and SquareOne logs it on each due date.</p>
              <button type="button" onClick={() => open('new')} className="px-4 py-2 bg-neo-yellow text-black border-2 border-black shadow-neo-sm font-bold">Add subscription</button>
            </li>
          )}
        </ul>
      </main>

      <NeoModal isOpen={editing !== null} onClose={close} title={editing === 'new' ? 'New subscription' : 'Edit subscription'}>
        <FieldLabel>Type</FieldLabel>
        <select aria-label="Type" className={`${SELECT_CLASS} mb-4`} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Subscription['kind'], categoryId: '' })}>
          <option value="expense">Expense</option><option value="income">Income</option>
        </select>
        <NeoInput label="Title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={f.kind === 'income' ? 'Salary' : 'Netflix'} autoFocus />
        <NeoInput label={`Amount (${currency})`} aria-label="Amount" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^0-9.]/g, '') })} />
        <FieldLabel>Repeats</FieldLabel>
        <select aria-label="Cadence" className={`${SELECT_CLASS} mb-4`} value={f.cadence} onChange={(e) => setF({ ...f, cadence: e.target.value as Cadence })}>
          <option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option>
        </select>
        <FieldLabel>Next date</FieldLabel>
        <input type="date" aria-label="Next date" className={`${SELECT_CLASS} mb-4`} value={f.nextDate} onChange={(e) => setF({ ...f, nextDate: e.target.value })} />
        <FieldLabel>Category</FieldLabel>
        <select aria-label="Category" className={`${SELECT_CLASS} mb-4`} value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
          <option value="">None</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
        </select>
        <FieldLabel>Account</FieldLabel>
        <select aria-label="Account" className={`${SELECT_CLASS} mb-6`} value={f.accountId} onChange={(e) => {
          const next = accounts.find((a) => a.id === e.target.value);
          setF({ ...f, accountId: e.target.value, currency: next?.currency ?? currency, fx: undefined });
        }}>
          <option value="">None</option>
          {accounts.filter((a) => !a.archived || a.id === f.accountId).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
        </select>
        {!account && (
          <>
            <FieldLabel>Currency</FieldLabel>
            <select aria-label="Currency" className={`${SELECT_CLASS} mb-4`} value={currency} onChange={(e) => setF({ ...f, currency: e.target.value, fx: undefined })}>
              {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </>
        )}
        {currency !== 'HKD' && (
          <>
            <NeoInput label={`1 ${currency} in HKD`} aria-label={`${currency} to HKD rate`} inputMode="decimal" placeholder="rate" value={rateText} onChange={(e) => setF({ ...f, fx: e.target.value })} />
            {saved && unverified(saved) && saved.currency === currency && (
              <p className="text-xs font-bold text-neo-danger mb-4">Saved at 1:1. Check this rate before saving.</p>
            )}
          </>
        )}
        <div className="flex gap-3">
          {editing && editing !== 'new' && (
            <DeleteConfirmButton size="expanded" ariaLabel="Delete subscription" onConfirm={async () => { const at = session.current; done(await deleteSubscription(editing.id), 'Subscription deleted', at); }} />
          )}
          <NeoButton fullWidth variant="primary" isLoading={isProcessing} disabled={!valid} onClick={() => void save()}>Save</NeoButton>
        </div>
      </NeoModal>
    </div>
  );
};

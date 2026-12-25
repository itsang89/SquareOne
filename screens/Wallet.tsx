import React, { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronRight, Pencil, Plus, Scale } from 'lucide-react';
import { NeoButton } from '../components/NeoButton';
import { NeoInput } from '../components/NeoInput';
import { NeoModal } from '../components/NeoModal';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { DataLoadErrorBanner } from '../components/DataLoadErrorBanner';
import { DeleteConfirmButton } from '../components/DeleteConfirmButton';
import { useAppContext } from '../context/AppContext';
import { useToast } from '../components/ToastContext';
import { accountDeleteBlockReason, accountDeleteNotice } from '../utils/accounts';
import { accountBalances, netWorth, round2, totalOwed } from '../utils/calculations';
import { latestFx } from '../utils/entryUi';
import { formatCurrency } from '../utils/formatters';
import { IS_DEMO_MODE } from '../utils/demoSeed';
import { hkd } from '../components/Charts/format';
import { collapsiblePanel, EASE_OUT_EXPO } from '../utils/animations';
import { useAnimations } from '../hooks/useAnimations';
import type { Account } from '../types';

const UNTRACKED = 'Untracked';

export const Wallet: React.FC = () => {
  const { accounts, categories, entries, subscriptions, loading, error, refetch, addAccount, updateAccount, deleteAccount, addCategory, updateCategory, addEntry, deleteEntry, isProcessing, online } = useAppContext();
  const { success, error: showError } = useToast();
  const { getVariants, prefersReducedMotion } = useAnimations();
  const deleteHintId = useId();
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('HKD');
  const [recon, setRecon] = useState<Account | null>(null);
  // One id per reconcile session: a retry after a lost response upserts the same entry instead of adding the delta twice.
  const [reconId, setReconId] = useState('');
  const [actual, setActual] = useState('');
  const [checking, setChecking] = useState(false);

  const balances = useMemo(() => accountBalances(accounts, entries), [accounts, entries]);
  const fx = useMemo(() => latestFx(entries, accounts), [accounts, entries]);
  const worth = useMemo(() => netWorth(accounts, entries, fx), [accounts, entries, fx]);
  const owed = useMemo(() => totalOwed(entries), [entries]);
  const live = accounts.filter((a) => !a.archived);
  const archived = accounts.filter((a) => a.archived);

  const open = (a: Account | 'new') => {
    setEditing(a);
    setName(a === 'new' ? '' : a.name);
    setCurrency(a === 'new' ? 'HKD' : a.currency);
  };

  const save = async () => {
    if (!name.trim() || !editing) return;
    const r = editing === 'new'
      ? await addAccount({ name, currency: currency.trim().toUpperCase() || 'HKD', sort: accounts.length })
      : await updateAccount(editing.id, { name });
    if (r.success) { success(editing === 'new' ? 'Account added' : 'Account renamed'); setEditing(null); }
    else showError('Could not save account', r.error?.message);
  };

  const target = Number(actual);
  const reconValid = actual.trim() !== '' && Number.isFinite(target);
  // Balance without this session's own adjustment, so a retried upsert of the same id still lands on the target.
  const reconBase = useMemo(
    () => (recon ? accountBalances(accounts, entries.filter((e) => e.id !== reconId)) : null),
    [recon, accounts, entries, reconId]
  );
  const reconDiff = recon && reconValid ? round2(target - (reconBase?.get(recon.id) ?? 0)) : 0;
  const reconSaved = !!recon && entries.some((e) => e.id === reconId); // this session's adjustment already landed (e.g. lost response)
  const reconPending = !!recon && entries.some((e) => e.pending && (e.accountId === recon.id || e.toAccountId === recon.id));
  const nonPendingFx = useMemo(
    () => (recon && recon.currency !== 'HKD' ? latestFx(entries.filter((e) => !e.pending), accounts) : undefined),
    [recon, entries, accounts]
  );
  const reconFx = recon?.currency === 'HKD' ? 1 : recon ? nonPendingFx?.[recon.currency] : undefined;
  const reconReason = !online ? 'You are offline. Reconcile needs a connection.'
    : reconPending ? 'Wait for pending entries on this account to sync.'
    : !reconFx ? `No ${recon?.currency} rate yet. Log an entry in ${recon?.currency} first.` : !reconValid ? 'Enter the actual balance.' : reconDiff === 0 && !reconSaved ? 'Matches the app balance.' : '';

  // ponytail: online-only; two devices reconciling at once can overshoot (single-user app, accepted).
  const reconcile = async () => {
    if (!recon || reconReason) return;
    // The gap is only right against the server's current entries: another device or the agent may have logged some.
    if (!IS_DEMO_MODE) {
      setChecking(true);
      const fresh = await refetch();
      setChecking(false);
      if (!fresh) { showError('Could not adjust balance', "Couldn't check the latest balance. Try again."); return; }
      const base = accountBalances(accounts, fresh.filter((e) => e.id !== reconId)).get(recon.id) ?? 0;
      if (round2(target - base) !== reconDiff) {
        showError('Balance just updated', 'New entries arrived. Check the new gap, then save again.');
        return;
      }
    }
    if (reconDiff === 0) { // target equals the balance without our saved adjustment: remove it
      const d = await deleteEntry(reconId);
      if (d.success) { success('Balance adjusted', 'Previous adjustment removed'); setRecon(null); } else showError('Could not adjust balance', d.error?.message);
      return;
    }
    // The gap is real money you didn't log: more than expected = income, less = spending, under "Untracked".
    const up = reconDiff > 0;
    const kind = up ? 'income' : 'expense';
    const existing = categories.find((c) => c.kind === kind && c.name === UNTRACKED);
    let categoryId = existing?.id;
    if (existing?.archived) { // name is unique per kind incl. archived rows: restore it rather than create
      const u = await updateCategory(existing.id, { archived: false });
      if (!u.success) { showError('Could not adjust balance', u.error?.message); return; }
    }
    if (!categoryId) {
      const c = await addCategory({ name: UNTRACKED, kind, icon: '❓', color: '#D4D4D8' });
      if (!c.success || !c.id) { showError('Could not adjust balance', c.error?.message); return; }
      categoryId = c.id;
    }
    const r = await addEntry({
      id: reconId, kind, amount: Math.abs(reconDiff), title: up ? 'Untracked income' : 'Untracked spending',
      currency: recon.currency, fxRate: reconFx, accountId: recon.id, categoryId,
    }, { onlineOnly: true });
    if (r.success) { success('Balance adjusted', `${up ? '+' : '−'}${formatCurrency(Math.abs(reconDiff), recon.currency)}`); setRecon(null); }
    else { showError('Could not adjust balance', r.error?.message); void refetch(); } // a lost response may have saved: reload so a retry sees it
  };

  const setArchived = async (a: Account, value: boolean) => {
    const r = await updateAccount(a.id, { archived: value });
    if (r.success) { success(value ? 'Account archived' : 'Account restored'); setEditing(null); }
    else showError('Could not update account', r.error?.message);
  };

  const deleteBlockReason = useMemo(() => {
    if (!editing || editing === 'new') return null;
    if (error) return 'Could not verify entries or subscriptions. Retry loading first.';
    if (loading) return 'Loading account details…';
    return accountDeleteBlockReason(editing.id, entries, subscriptions);
  }, [editing, error, loading, entries, subscriptions]);

  const deleteNotice = useMemo(
    () => (editing && editing !== 'new' && !deleteBlockReason ? accountDeleteNotice(editing.id, subscriptions) : null),
    [editing, deleteBlockReason, subscriptions]
  );

  const remove = async (a: Account) => {
    if (isProcessing) return;
    const r = await deleteAccount(a.id);
    if (r.success) {
      success('Account deleted');
      setEditing((cur) => (cur && cur !== 'new' && cur.id === a.id ? null : cur));
    } else {
      showError('Could not delete account', r.error?.message);
    }
  };

  const row = (a: Account, idx: number) => (
    <motion.li
      key={a.id}
      initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: a.archived ? 0.65 : 1, y: 0 }}
      transition={{ duration: 0.22, delay: prefersReducedMotion ? 0 : Math.min(idx * 0.035, 0.16), ease: EASE_OUT_EXPO }}
      className="flex items-stretch bg-white dark:bg-zinc-900 border-2 border-black shadow-neo-sm neo-press-sm"
    >
      <Link
        to={`/ledger?account=${a.id}&month=all`}
        className="flex-1 min-w-0 flex items-center justify-between gap-2 p-3.5 hover:bg-neo-yellow/15 dark:hover:bg-zinc-800/70 transition-colors"
      >
        <span className="min-w-0">
          <span className="block font-bold text-base leading-tight break-words dark:text-zinc-100">{a.name}</span>
          <span className="flex items-center gap-1.5 flex-wrap text-xs font-medium text-gray-600 dark:text-zinc-400 mt-0.5">
            <span className="px-1 py-0.5 border border-black/30 dark:border-zinc-600 text-[10px] font-black uppercase leading-none bg-neo-bg dark:bg-zinc-800 text-black dark:text-zinc-200">
              {a.currency}
            </span>
            {a.archived && <span>archived</span>}
            {a.currency !== 'HKD' && !!balances.get(a.id) && (
              <span className="tabular-nums">
                {fx[a.currency] ? `≈ ${hkd((balances.get(a.id) ?? 0) * fx[a.currency])}` : 'no rate, counted 1:1'}
              </span>
            )}
          </span>
        </span>
        <span className={`font-black text-lg tabular-nums shrink-0 ${(balances.get(a.id) ?? 0) < 0 ? 'text-neo-danger' : 'dark:text-zinc-100'}`}>
          {formatCurrency(balances.get(a.id) ?? 0, a.currency)}
        </span>
      </Link>
      <button
        type="button"
        onClick={() => open(a)}
        aria-label={`Edit ${a.name}`}
        className="w-11 shrink-0 grid place-items-center border-l-2 border-black dark:text-zinc-100 hover:bg-neo-yellow/50 active:bg-neo-yellow transition-colors"
      >
        <Pencil size={16} />
      </button>
      <button
        type="button"
        onClick={() => { setRecon(a); setReconId(crypto.randomUUID()); setActual(String(balances.get(a.id) ?? 0)); }}
        aria-label={`Reconcile ${a.name}`}
        className="w-11 shrink-0 grid place-items-center border-l-2 border-black dark:text-zinc-100 hover:bg-neo-yellow/50 active:bg-neo-yellow transition-colors"
      >
        <Scale size={16} />
      </button>
    </motion.li>
  );

  return (
    <div className="min-h-screen pb-28 bg-neo-bg dark:bg-zinc-950">
      <header className="sticky top-0 z-20 bg-neo-bg/95 dark:bg-zinc-950/95 backdrop-blur-md border-b-2 border-black px-5 py-4 flex items-center justify-between">
        <h1 className="text-3xl font-black uppercase leading-none tracking-tight dark:text-zinc-100">Wallet</h1>
        <button
          type="button"
          onClick={() => open('new')}
          aria-label="Add account"
          className="group w-12 h-12 bg-neo-yellow border-2 border-black shadow-neo-sm neo-press-sm grid place-items-center text-black"
        >
          <Plus className="motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:rotate-90" strokeWidth={2.75} />
        </button>
      </header>
      <DataLoadErrorBanner error={error} loading={loading} onRetry={refetch} />

      <main className="p-5 space-y-5">
        <section className="bg-neo-yellow border-2 border-black shadow-neo p-5">
          <p className="text-xs font-bold uppercase tracking-widest text-black/70">Net worth</p>
          <p className="text-4xl font-black tracking-tighter text-black mt-0.5">
            <AnimatedNumber value={worth} decimals={2} prefix="HK$" />
          </p>
          <Link
            to="/friends"
            className="group mt-4 pt-3 border-t-2 border-black/15 flex items-center justify-between text-black"
          >
            <span className="text-xs font-black uppercase">Friends owe you (included)</span>
            <span className="flex items-center gap-1 font-black tabular-nums">
              {formatCurrency(owed)}
              <ChevronRight size={16} strokeWidth={2.75} className="motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
            </span>
          </Link>
        </section>

        <ul className="space-y-3">
          {live.map(row)}
          {!loading && live.length === 0 && (
            <li className="text-center py-8 font-black uppercase text-gray-600">No accounts yet. Tap + to add Bank, Cash…</li>
          )}
        </ul>

        {archived.length > 0 && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              aria-expanded={showArchived}
              className="text-xs font-black uppercase underline underline-offset-4 dark:text-zinc-100"
            >
              {showArchived ? 'Hide' : 'Show'} archived ({archived.length})
            </button>
            <AnimatePresence initial={false}>
              {showArchived && (
                <motion.ul
                  key="archived-accounts"
                  variants={getVariants(collapsiblePanel)}
                  initial="hidden"
                  animate="visible"
                  exit="hidden"
                  className="space-y-3 overflow-hidden pb-1 pr-1"
                >
                  {archived.map(row)}
                </motion.ul>
              )}
            </AnimatePresence>
          </div>
        )}
      </main>

      <NeoModal isOpen={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add account' : 'Edit account'}>
        <NeoInput label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Bank, Octopus, Mox…" autoFocus />
        {editing === 'new' && (
          <NeoInput label="Currency" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
        )}
        {!name.trim() && <p className="text-xs font-bold uppercase text-gray-600 dark:text-zinc-400">Enter a name to save.</p>}
        <div className="flex gap-3">
          {editing && editing !== 'new' && (
            <NeoButton fullWidth variant="neutral" isLoading={isProcessing} onClick={() => void setArchived(editing, !editing.archived)}>
              {editing.archived ? 'Restore' : 'Archive'}
            </NeoButton>
          )}
          <NeoButton fullWidth variant="primary" isLoading={isProcessing} disabled={!name.trim()} onClick={() => void save()}>Save</NeoButton>
        </div>
        {editing && editing !== 'new' && (
          <div className="mt-4 pt-4 border-t-2 border-black/15 dark:border-white/15 space-y-2">
            <div className="flex items-center">
              <DeleteConfirmButton
                key={editing.id}
                size="expanded"
                ariaLabel={`Delete ${editing.name}`}
                ariaDescribedBy={deleteHintId}
                disabled={isProcessing || !!deleteBlockReason}
                onConfirm={() => void remove(editing)}
              />
            </div>
            <p id={deleteHintId} className="text-xs font-bold text-gray-600 dark:text-zinc-400">
              {deleteBlockReason ?? deleteNotice ?? 'Permanently delete this unused account.'}
            </p>
          </div>
        )}
      </NeoModal>

      <NeoModal isOpen={recon !== null} onClose={() => setRecon(null)} title={`Reconcile ${recon?.name ?? ''}`}>
        <NeoInput label={`Actual balance (${recon?.currency ?? ''})`} type="number" inputMode="decimal" step="any" value={actual} onChange={(e) => setActual(e.target.value)} autoFocus />
        <p className="text-xs font-bold uppercase text-gray-600 dark:text-zinc-400">
          {reconReason || (reconDiff === 0 ? 'Removes the adjustment you just saved.' : `Logs ${formatCurrency(Math.abs(reconDiff), recon?.currency)} of untracked ${reconDiff > 0 ? 'income' : 'spending'}.`)}
        </p>
        <NeoButton fullWidth variant="primary" isLoading={isProcessing || checking} disabled={!!reconReason} onClick={() => void reconcile()}>Save</NeoButton>
      </NeoModal>
    </div>
  );
};

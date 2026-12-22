import React, { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Pencil, Plus, Zap } from 'lucide-react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { EASE_OUT_EXPO } from '../utils/animations';
import { useAnimations } from '../hooks/useAnimations';
import { BackButton } from '../components/BackButton';
import { NeoCard } from '../components/NeoCard';
import { NeoButton } from '../components/NeoButton';
import { NeoInput } from '../components/NeoInput';
import { NeoModal } from '../components/NeoModal';
import { Chip, FieldLabel } from '../components/Chip';
import { CategoryTile } from '../components/CategoryTile';
import { DeleteConfirmButton } from '../components/DeleteConfirmButton';
import { DataLoadErrorBanner } from '../components/DataLoadErrorBanner';
import { useAppContext } from '../context/AppContext';
import { useToast } from '../components/ToastContext';
import { categoryName, myExpense, round2, totalsByCategory } from '../utils/calculations';
import { computeTripStats, isPreTripEntry, otherTripsTotalHkd, tripAutoTagsOnDay } from '../utils/trips';
import { formatCurrency } from '../utils/formatters';
import { hkd } from '../components/Charts/format';
import type { Trip } from '../types';

const TRIP_EMOJI = ['🇬🇧', '🇫🇷', '🇪🇸', '🇯🇵', '🇮🇹', '🇩🇪', '🇨🇭', '🇳🇱', '🇹🇼', '🇰🇷', '✈️', '🎒'];
const CURRENCIES = ['GBP', 'EUR', 'HKD', 'USD', 'JPY', 'CHF'];
const BAR_COLORS = ['bg-neo-pink', 'bg-neo-green', 'bg-neo-yellow', 'bg-neo-blue', 'bg-neo-purple', 'bg-neo-orange'];

const fmtDateRange = (start?: string, end?: string): string => {
  if (!start && !end) return 'No dates set';
  const fmt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  if (start && end) return `${fmt(start)} – ${fmt(end)}`;
  return start ? `From ${fmt(start)}` : `Until ${fmt(end!)}`;
};

export const Trips: React.FC = () => {
  const {
    trips, activeTripId, setActiveTripId, entries, categories, accounts,
    loading, error, refetch, addTrip, updateTrip, deleteTrip, isProcessing,
  } = useAppContext();
  const { success, error: showError } = useToast();
  const { prefersReducedMotion } = useAnimations();
  const [params, setParams] = useSearchParams();
  const [showArchived, setShowArchived] = useState(false);

  const liveTrips = useMemo(() => trips.filter((t) => !t.archived), [trips]);
  const archivedTrips = useMemo(() => trips.filter((t) => t.archived), [trips]);

  const requested = params.get('id');
  const selectedId = requested === 'all'
    ? 'all'
    : requested && trips.some((t) => t.id === requested)
      ? requested
      : activeTripId && liveTrips.some((t) => t.id === activeTripId)
        ? activeTripId
        : liveTrips[0]?.id ?? 'all';

  const selectTab = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('id', id);
    setParams(next, { replace: true });
  };

  const selectedTrip = selectedId === 'all' ? undefined : trips.find((t) => t.id === selectedId);

  // Modal state for creating / editing a trip
  const [editing, setEditing] = useState<Trip | 'new' | null>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('🇬🇧');
  const [defaultCurrency, setDefaultCurrency] = useState('GBP');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [budget, setBudget] = useState('');

  const openModal = (t: Trip | 'new') => {
    setEditing(t);
    if (t === 'new') {
      setName(''); setIcon('✈️'); setDefaultCurrency('EUR'); setStartDate(''); setEndDate(''); setBudget('');
    } else {
      setName(t.name); setIcon(t.icon ?? '✈️'); setDefaultCurrency(t.defaultCurrency);
      setStartDate(t.startDate ?? ''); setEndDate(t.endDate ?? ''); setBudget(t.budgetHkd ? String(t.budgetHkd) : '');
    }
  };

  const budgetNum = budget.trim() ? parseFloat(budget) : undefined;
  const dateInvalid = Boolean(startDate && endDate && endDate < startDate);
  const canSave = Boolean(name.trim()) && !dateInvalid && (budgetNum === undefined || (Number.isFinite(budgetNum) && budgetNum > 0));

  const save = async () => {
    if (!canSave || !editing) return;
    const payload = {
      name: name.trim(),
      icon: icon.trim() || undefined,
      defaultCurrency: defaultCurrency.trim().toUpperCase() || 'GBP',
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      budgetHkd: budgetNum,
    };
    const r = editing === 'new' ? await addTrip(payload) : await updateTrip(editing.id, payload);
    if (r.success) {
      success(editing === 'new' ? 'Trip created' : 'Trip updated');
      if (editing === 'new' && 'id' in r && typeof r.id === 'string') selectTab(r.id);
      setEditing(null);
    } else {
      showError('Could not save trip', r.error?.message);
    }
  };

  const toggleArchive = async (t: Trip) => {
    const r = await updateTrip(t.id, { archived: !t.archived });
    if (r.success) {
      success(t.archived ? 'Trip restored' : 'Trip archived');
      setEditing(null);
    } else {
      showError('Could not update trip', r.error?.message);
    }
  };

  const remove = async (t: Trip) => {
    const r = await deleteTrip(t.id);
    if (r.success) {
      success('Trip deleted', 'Entries were kept as normal spending');
      setEditing(null);
      selectTab('all');
    } else {
      showError('Could not delete trip', r.error?.message);
    }
  };

  const stats = useMemo(
    () => (selectedTrip ? computeTripStats(selectedTrip, entries) : null),
    [selectedTrip, entries]
  );
  const sideTripsHkd = useMemo(
    () => (selectedTrip ? otherTripsTotalHkd(selectedTrip.id, entries) : 0),
    [selectedTrip, entries]
  );

  // "All Trips" rollup
  const allTripEntries = useMemo(() => entries.filter((e) => Boolean(e.tripId)), [entries]);
  const allTripsTotalHkd = useMemo(
    () => round2(allTripEntries.reduce((s, e) => s + myExpense(e), 0)),
    [allTripEntries]
  );
  const liveTripStats = useMemo(
    () => (selectedTrip ? null : new Map(liveTrips.map((t) => [t.id, computeTripStats(t, allTripEntries)]))),
    [selectedTrip, liveTrips, allTripEntries]
  );

  const visibleEntries = useMemo(
    () => (selectedTrip ? (stats?.entries ?? []) : allTripEntries),
    [selectedTrip, stats, allTripEntries]
  );
  const catBreakdown = useMemo(() => totalsByCategory(visibleEntries, 'expense').slice(0, 6), [visibleEntries]);
  const nativeSummary = useMemo(() => {
    if (!stats) return '';
    const parts = Object.entries(stats.inTripByCurrency)
      .filter(([, amt]) => amt > 0)
      .map(([cur, amt]) => formatCurrency(amt, cur));
    if (stats.preTripHkd > 0) parts.push(`${hkd(stats.preTripHkd)} pre-trip`);
    return parts.join(' + ');
  }, [stats]);

  const isAutoTag = Boolean(selectedTrip && activeTripId === selectedTrip.id);
  const toggleAutoTag = () => {
    if (!selectedTrip) return;
    if (isAutoTag) {
      setActiveTripId(null);
      success('Auto-tag turned off', 'New entries will default to Normal HK');
    } else {
      setActiveTripId(selectedTrip.id);
      const detail = tripAutoTagsOnDay(selectedTrip)
        ? `New entries default to ${selectedTrip.defaultCurrency}`
        : selectedTrip.startDate
          ? `Starts ${selectedTrip.startDate} — auto-tags ${selectedTrip.defaultCurrency} during trip dates`
          : `Auto-tags ${selectedTrip.defaultCurrency} during trip dates`;
      success(`Auto-tag ON for ${selectedTrip.name}`, detail);
    }
  };

  return (
    <div className="min-h-screen pb-28 bg-neo-bg dark:bg-zinc-950 text-black dark:text-zinc-100">
      <header className="sticky top-0 z-20 bg-neo-bg/95 dark:bg-zinc-950/95 backdrop-blur-md border-b-2 border-black px-5 py-3 flex items-center justify-between">
        <BackButton to="/dashboard" />
        <h1 className="text-lg font-black uppercase tracking-widest">Trips</h1>
        <button
          type="button"
          onClick={() => openModal('new')}
          aria-label="New trip"
          className="group w-11 h-11 bg-neo-yellow border-2 border-black shadow-neo-sm neo-press-sm grid place-items-center text-black"
        >
          <Plus size={22} strokeWidth={2.5} className="motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:rotate-90" />
        </button>
      </header>

      <DataLoadErrorBanner error={error} loading={loading} onRetry={refetch} />

      <div className="p-5 space-y-5">
        {trips.length === 0 && !loading ? (
          <NeoCard className="text-center py-10 space-y-3">
            <p className="text-3xl">✈️</p>
            <p className="font-black uppercase text-base dark:text-zinc-100">No trips yet</p>
            <p className="text-sm text-gray-600 dark:text-zinc-400">
              Create a trip like Exeter 2027 or Paris to keep exchange and travel costs out of your normal HK spending.
            </p>
            <NeoButton variant="primary" onClick={() => openModal('new')}>Create first trip</NeoButton>
          </NeoCard>
        ) : (
          <>
            {/* Horizontal Trip Switcher */}
            <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-5 px-5 pb-1">
              {liveTrips.map((t) => (
                <Chip
                  key={t.id}
                  active={selectedId === t.id}
                  onClick={() => selectTab(t.id)}
                  color="bg-neo-yellow"
                  className="text-xs"
                >
                  {t.icon ? `${t.icon} ` : ''}{t.name}
                </Chip>
              ))}
              <Chip
                active={selectedId === 'all'}
                onClick={() => selectTab('all')}
                color="bg-neo-yellow"
                className="text-xs"
              >
                All Trips
              </Chip>
            </div>

            {/* Single Trip View */}
            {selectedTrip && stats ? (
              <>
                <section className="bg-neo-yellow border-2 border-black shadow-neo p-4 space-y-3.5 text-black">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-black uppercase tracking-widest text-black/80">
                          {selectedTrip.icon ? `${selectedTrip.icon} ` : ''}{selectedTrip.name}
                        </span>
                        {isAutoTag && (
                          <span className="px-1.5 py-0.5 bg-neo-green border border-black text-[10px] font-black uppercase">
                            Active
                          </span>
                        )}
                        {selectedTrip.archived && (
                          <span className="px-1.5 py-0.5 bg-white border border-black text-[10px] font-black uppercase">
                            Archived
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-bold text-black/75 mt-0.5">
                        {fmtDateRange(selectedTrip.startDate, selectedTrip.endDate)} · {selectedTrip.defaultCurrency} default
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openModal(selectedTrip)}
                      aria-label={`Edit ${selectedTrip.name}`}
                      className="w-11 h-11 bg-white border-2 border-black shadow-neo-sm neo-press-sm grid place-items-center shrink-0"
                    >
                      <Pencil size={15} />
                    </button>
                  </div>

                  <div>
                    <p className="text-4xl font-black tracking-tighter tabular-nums leading-none">
                      <AnimatedNumber value={stats.totalHkd} decimals={0} prefix="HK$" duration={380} />
                    </p>
                    {nativeSummary && (
                      <p className="text-xs font-bold text-black/80 mt-1 tabular-nums">{nativeSummary}</p>
                    )}
                  </div>

                  {selectedTrip.budgetHkd && stats.budgetPct !== null && stats.budgetLeftHkd !== null && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs font-black uppercase">
                        <span>Budget · {stats.budgetPct}% used</span>
                        <span className={`tabular-nums ${stats.budgetLeftHkd < 0 ? 'text-neo-danger' : ''}`}>
                          {stats.budgetLeftHkd >= 0 ? `${hkd(stats.budgetLeftHkd)} left` : `${hkd(Math.abs(stats.budgetLeftHkd))} over`}
                        </span>
                      </div>
                      <div className="h-3.5 bg-white border-2 border-black overflow-hidden">
                        <motion.div
                          key={selectedTrip.id}
                          className={`h-full origin-left ${stats.budgetPct > 100 ? 'bg-neo-red' : 'bg-neo-green'}`}
                          initial={prefersReducedMotion ? { scaleX: Math.min(1, Math.max(0, stats.budgetPct / 100)) } : { scaleX: 0 }}
                          animate={{ scaleX: Math.min(1, Math.max(0, stats.budgetPct / 100)) }}
                          transition={{ duration: 0.48, ease: EASE_OUT_EXPO }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t-2 border-black">
                    <div className="bg-white border-2 border-black p-2">
                      <span className="block text-[10px] font-bold uppercase text-gray-600">Daily avg</span>
                      <span className="block font-black text-base tabular-nums mt-0.5">
                        {stats.dailyAvgDefaultCurrency !== null
                          ? formatCurrency(stats.dailyAvgDefaultCurrency, selectedTrip.defaultCurrency)
                          : stats.dailyAvgHkd !== null
                            ? hkd(stats.dailyAvgHkd)
                            : '—'}
                      </span>
                    </div>
                    <div className="bg-white border-2 border-black p-2">
                      <span className="block text-[10px] font-bold uppercase text-gray-600">Pre-trip</span>
                      <span className="block font-black text-base tabular-nums mt-0.5">{hkd(stats.preTripHkd)}</span>
                    </div>
                    <div className="bg-white border-2 border-black p-2">
                      <span className="block text-[10px] font-bold uppercase text-gray-600">Other trips</span>
                      <span className="block font-black text-base tabular-nums mt-0.5">{hkd(sideTripsHkd)}</span>
                    </div>
                  </div>
                </section>

                {/* Auto-tag Quick Switch */}
                {!selectedTrip.archived && (
                  <NeoCard color="bg-white dark:bg-zinc-900" className="!p-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 bg-neo-blue border-2 border-black grid place-items-center shrink-0 text-black">
                        <Zap size={18} strokeWidth={2.5} />
                      </div>
                      <div className="min-w-0">
                        <p className="font-black text-xs uppercase leading-tight dark:text-zinc-100">Auto-tag new entries</p>
                        <p className="text-[11px] font-medium text-gray-600 dark:text-zinc-400 truncate">
                          Defaults to {selectedTrip.name} · {selectedTrip.defaultCurrency}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isAutoTag}
                      onClick={toggleAutoTag}
                      className={`min-h-[44px] min-w-[52px] px-3 border-2 border-black shadow-neo-sm font-black text-xs uppercase shrink-0 ${
                        isAutoTag ? 'bg-neo-green text-black' : 'bg-neo-bg dark:bg-zinc-800 dark:text-zinc-100'
                      }`}
                    >
                      {isAutoTag ? 'ON' : 'OFF'}
                    </button>
                  </NeoCard>
                )}
              </>
            ) : (
              /* All Trips Rollup Hero */
              <section className="bg-neo-yellow border-2 border-black shadow-neo p-4 space-y-3 text-black">
                <span className="text-xs font-black uppercase tracking-widest text-black/80">All trips combined</span>
                <p className="text-4xl font-black tracking-tighter tabular-nums leading-none">{hkd(allTripsTotalHkd)}</p>
                <div className="space-y-1.5 pt-2 border-t-2 border-black">
                  {liveTrips.map((t) => {
                    const s = liveTripStats?.get(t.id);
                    if (!s) return null;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => selectTab(t.id)}
                        className="w-full flex items-center justify-between text-xs font-bold py-3 text-left hover:underline"
                      >
                        <span>{t.icon ? `${t.icon} ` : ''}{t.name} ({s.count})</span>
                        <span className="font-black tabular-nums">{hkd(s.totalHkd)}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Category Breakdown */}
            {catBreakdown.length > 0 && (
              <NeoCard color="bg-white dark:bg-zinc-900" className="space-y-3 !p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase tracking-wider dark:text-zinc-100">Where it went</span>
                  <Link
                    to={`/charts?trip=${selectedTrip ? selectedTrip.id : 'trips'}`}
                    className="text-xs font-bold underline py-3 -my-3 dark:text-zinc-100"
                  >
                    Open in Charts
                  </Link>
                </div>
                {catBreakdown.map((row, idx) => (
                  <div key={row.categoryId ?? 'none'} className="space-y-1">
                    <div className="flex justify-between text-xs font-bold dark:text-zinc-100">
                      <span>{categoryName(categories, row.categoryId)}</span>
                      <span className="font-black tabular-nums">{hkd(row.total)} ({row.percent}%)</span>
                    </div>
                    <div className="h-2.5 bg-neo-bg dark:bg-zinc-800 border border-black">
                      <div
                        className={`h-full ${BAR_COLORS[idx % BAR_COLORS.length]} border-r border-black`}
                        style={{ width: `${Math.max(4, row.percent)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </NeoCard>
            )}

            {/* Trip Entries List */}
            <section className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-black uppercase tracking-widest text-gray-600 dark:text-zinc-400">
                  Trip entries ({visibleEntries.length})
                </span>
                <Link
                  to={`/ledger?trip=${selectedTrip ? selectedTrip.id : 'trips'}&month=all`}
                  className="text-xs font-bold uppercase underline py-3 -my-3 dark:text-zinc-100"
                >
                  View in Ledger
                </Link>
              </div>
              {visibleEntries.length === 0 ? (
                <NeoCard className="text-center py-6 space-y-2">
                  <p className="font-bold text-sm dark:text-zinc-100">No entries tagged yet</p>
                  <Link
                    to="/add"
                    state={selectedTrip ? { tripId: selectedTrip.id } : undefined}
                    className="inline-block px-4 py-2 bg-neo-yellow text-black border-2 border-black shadow-neo-sm font-black uppercase text-xs"
                  >
                    + Add trip expense
                  </Link>
                </NeoCard>
              ) : (
                <div className="bg-white dark:bg-zinc-900 border-2 border-black shadow-neo-sm divide-y-2 divide-black/10">
                  {visibleEntries.slice(0, 10).map((e) => {
                    const cat = categories.find((c) => c.id === e.categoryId);
                    const acct = accounts.find((a) => a.id === e.accountId);
                    const tripForEntry = selectedTrip ?? trips.find((t) => t.id === e.tripId);
                    const pre = isPreTripEntry(e, tripForEntry);
                    const dayStr = new Date(e.occurredAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
                    return (
                      <Link key={e.id} to={`/entry/${e.id}`} className="p-3 flex items-center gap-3 hover:bg-gray-50 dark:hover:bg-zinc-800">
                        <CategoryTile category={cat} kind={e.kind} />
                        <div className="flex-1 min-w-0">
                          <span className="block font-bold text-sm line-clamp-2 break-words dark:text-zinc-100">{e.title || cat?.name || 'Expense'}</span>
                          <span className="block text-xs text-gray-600 dark:text-zinc-400">
                            {pre && (
                              <span className="mr-1 px-1 bg-neo-purple border border-black text-[9px] font-black uppercase text-black whitespace-nowrap">
                                Pre-trip
                              </span>
                            )}
                            {dayStr}{acct ? ` · ${acct.name}` : ''}
                          </span>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="block font-bold text-sm tabular-nums dark:text-zinc-100">
                            -{formatCurrency(e.amount, e.currency)}
                          </span>
                          {e.accountAmount && acct && acct.currency !== e.currency && (
                            <span className="block text-[11px] font-bold text-gray-600 dark:text-zinc-400 tabular-nums">
                              {formatCurrency(e.accountAmount, acct.currency)}
                            </span>
                          )}
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>

            {archivedTrips.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowArchived((v) => !v)}
                  className="text-xs font-black uppercase underline dark:text-zinc-100"
                >
                  {showArchived ? 'Hide' : 'Show'} archived ({archivedTrips.length})
                </button>
                {showArchived && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {archivedTrips.map((t) => (
                      <Chip key={t.id} active={selectedId === t.id} onClick={() => selectTab(t.id)} className="text-xs opacity-75">
                        {t.icon ? `${t.icon} ` : ''}{t.name}
                      </Chip>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Add / Edit Trip Modal */}
      <NeoModal
        isOpen={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'New trip' : 'Edit trip'}
      >
        <NeoInput
          label="Trip name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Exeter 2027, Paris Apr…"
          autoFocus
        />

        <div className="mb-4">
          <FieldLabel>Icon</FieldLabel>
          <div className="flex flex-wrap gap-1.5">
            {TRIP_EMOJI.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setIcon(em)}
                className={`w-9 h-9 border-2 border-black text-base grid place-items-center ${
                  icon === em ? 'bg-neo-yellow shadow-neo-sm' : 'bg-white dark:bg-zinc-900'
                }`}
              >
                {em}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-4">
          <FieldLabel>Default currency</FieldLabel>
          <div className="flex flex-wrap gap-1.5">
            {CURRENCIES.map((cur) => (
              <Chip
                key={cur}
                active={defaultCurrency === cur}
                onClick={() => setDefaultCurrency(cur)}
                className="!py-1 !px-2.5 text-xs"
              >
                {cur}
              </Chip>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-4">
          <div>
            <FieldLabel>Start date</FieldLabel>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full border-2 border-black p-2 font-bold text-sm bg-white dark:bg-zinc-900 dark:text-zinc-100"
            />
          </div>
          <div>
            <FieldLabel>End date</FieldLabel>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full border-2 border-black p-2 font-bold text-sm bg-white dark:bg-zinc-900 dark:text-zinc-100"
            />
          </div>
        </div>
        {dateInvalid && <p className="text-xs font-bold text-neo-danger mb-3">End date must be on or after start date.</p>}

        <NeoInput
          label="Budget in HKD (optional)"
          inputMode="decimal"
          value={budget}
          onChange={(e) => setBudget(e.target.value.replace(/[^0-9.]/g, ''))}
          placeholder="50000"
        />

        <div className="flex gap-2 mt-2">
          {editing && editing !== 'new' && (
            <>
              <DeleteConfirmButton size="expanded" ariaLabel="Delete trip" onConfirm={() => void remove(editing)} />
              <NeoButton variant="neutral" isLoading={isProcessing} onClick={() => void toggleArchive(editing)}>
                {editing.archived ? 'Restore' : 'Archive'}
              </NeoButton>
            </>
          )}
          <NeoButton fullWidth variant="primary" isLoading={isProcessing} disabled={!canSave} onClick={() => void save()}>
            Save
          </NeoButton>
        </div>
      </NeoModal>
    </div>
  );
};

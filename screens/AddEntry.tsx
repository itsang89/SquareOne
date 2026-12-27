import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, CalendarDays, CopyPlus } from 'lucide-react';
import { collapsiblePanel, springs } from '../utils/animations';
import { useAnimations } from '../hooks/useAnimations';
import { NeoButton } from '../components/NeoButton';
import { NeoModal } from '../components/NeoModal';
import { NeoInput } from '../components/NeoInput';
import { Avatar } from '../components/Avatar';
import { Chip, FieldLabel } from '../components/Chip';
import { DeleteConfirmButton } from '../components/DeleteConfirmButton';
import { FullPageLoading } from '../components/LoadingSpinner';
import { AmountInput } from '../components/AddEntry/AmountInput';
import { CategoryGrid } from '../components/AddEntry/CategoryGrid';
import { SplitEditor, type SplitMode } from '../components/AddEntry/SplitEditor';
import { DatePicker } from '../components/AddEntry/DatePicker';
import { useDraftBack } from '../components/AddEntry/useDraftBack';
import { useAuth } from '../context/AuthContext';
import { useAppContext } from '../context/AppContext';
import { useToast } from '../components/ToastContext';
import { accountBalances, exactRate, localDay, previousDay, round2 } from '../utils/calculations';
import { calculateExpression } from '../utils/calculator';
import { entryFxKey, fetchEntryFx, parseEntryFxRate, type EntryFx } from '../utils/entryFx';
import { boundText, offsetAmount, recentEntryTemplates, settlementAmount, type BoundText } from '../utils/entryForm';
import { categoriesByUse, dayLabel, dayToIso, KIND_LABEL, lastUsedAccountId, latestFx, splitEqual, tooSmallToSplit } from '../utils/entryUi';
import { tripAutoTagsOnDay } from '../utils/trips';
import { formatCurrency } from '../utils/formatters';
import { PRESET_AVATARS } from '../constants';
import type { Entry, EntryKind } from '../types';

const KINDS: { kind: EntryKind; color: string }[] = [
  { kind: 'expense', color: 'bg-neo-yellow' },
  { kind: 'income', color: 'bg-neo-green' },
  { kind: 'transfer', color: 'bg-neo-blue' },
  { kind: 'settlement', color: 'bg-neo-yellow' },
];

/** Router state other screens can pass: open on a kind, settle a friend, split with one, or log one paid by a friend. */
interface Preset { kind?: EntryKind; friendId?: string; splitFriendId?: string; paidByFriendId?: string; templateId?: string; tripId?: string }

export const AddEntry: React.FC = () => {
  const { id } = useParams();
  const { entries, loading } = useAppContext();
  const entry = id ? entries.find((e) => e.id === id) : undefined;
  const loc = useLocation();
  if (id && !entry) {
    return loading ? <FullPageLoading /> : (
      <div className="min-h-screen grid place-items-center p-6">
        <p className="font-black uppercase dark:text-zinc-100">Entry not found</p>
      </div>
    );
  }
  // Remount per entry and per navigation: jumping from a dirty New entry to an existing one must not carry the draft.
  return <EntryForm key={`${entry?.id ?? 'new'}:${loc.key}`} entry={entry} />;
};

const EntryForm: React.FC<{ entry?: Entry }> = ({ entry }) => {
  const nav = useNavigate();
  const loc = useLocation();
  const preset = (loc.state as Preset | null) ?? {};
  const { user } = useAuth();
  const { entries, accounts, categories, friends, trips, activeTripId, addEntry, updateEntry, deleteEntry, restoreEntry, addCategory, addFriend, isProcessing } = useAppContext();
  const { success, show, error: showError } = useToast();
  const { getVariants, getTransition, prefersReducedMotion } = useAnimations();
  const submittingRef = useRef(false);
  const datePickerWrapRef = useRef<HTMLDivElement>(null);

  const source = entry ?? entries.find((e) => e.id === preset.templateId);
  const initialKind: EntryKind = source?.kind ?? preset.kind ?? 'expense';
  const [kind, setKind] = useState<EntryKind>(initialKind);
  const presetBalance = friends.find((f) => f.id === preset.friendId)?.balance ?? 0;
  const [amountText, setAmount] = useState(() => String(source
    ? source.kind === 'settlement' && !source.accountId ? offsetAmount(source.amount, source.fxRate) : source.amount
    : 0));
  const [amountAuto, setAmountAuto] = useState(!source); // true until the user types: lets picking a friend prefill
  const [showNumpad, setShowNumpad] = useState(!source && presetBalance <= 0);
  const [categoryId, setCategoryId] = useState(source?.categoryId);
  // A form left open past midnight keeps its original "today".
  const [[today, yesterday]] = useState(() => { const now = localDay(new Date().toISOString()); return [now, previousDay(now)]; });
  const liveTrips = useMemo(() => trips.filter((t) => !t.archived || t.id === source?.tripId), [trips, source?.tripId]);
  const activeTrip = activeTripId ? trips.find((t) => t.id === activeTripId) : undefined;
  const autoTripId = tripAutoTagsOnDay(activeTrip, today) ? activeTrip?.id : undefined;
  const initialTripId = source
    ? source.tripId
    : preset.tripId ?? (initialKind === 'expense' ? autoTripId : undefined);
  const [tripId, setTripId] = useState<string | undefined>(initialTripId);
  const [currencyOverride, setCurrencyOverride] = useState<string | undefined>(() => {
    if (source) return source.currency;
    if (initialTripId) return trips.find((t) => t.id === initialTripId)?.defaultCurrency;
    return undefined;
  });
  const [billDraft, setBillDraft] = useState<BoundText | undefined>(() =>
    // Only when editing: a repeat is a new charge, so it converts at its own day's rate.
    entry?.accountAmount != null ? { text: String(entry.accountAmount), amount: entry.amount } : undefined
  );
  const [toDraft, setToDraft] = useState<BoundText | undefined>(() =>
    source?.toAmount != null ? { text: String(source.toAmount), amount: source.amount } : undefined
  );
  const [paidByFriend, setPaidByFriend] = useState(
    Boolean((source?.kind === 'expense' && source.friendId) || preset.paidByFriendId)
  );
  // accountId: undefined = not chosen yet (use last used), null = explicitly none
  const [accountId, setAccountId] = useState<string | null | undefined>(
    source ? source.accountId ?? null : preset.paidByFriendId ? null : undefined
  );
  const [toAccountId, setToAccountId] = useState(source?.toAccountId);
  const [friendId, setFriendId] = useState(source?.friendId ?? preset.paidByFriendId ?? preset.friendId);
  const [day, setDay] = useState(entry ? localDay(entry.occurredAt) : today);
  const [title, setTitle] = useState(source?.title ?? '');
  const [note, setNote] = useState(source?.note ?? '');
  const [fx, setFx] = useState<{ key: string; text: string }>();
  const [offsetPending, setOffsetPending] = useState(false);
  // What each entry type had when you left it, so a mis-tap on another type loses nothing.
  const [kindDrafts, setKindDrafts] = useState<Partial<Record<EntryKind, {
    currency?: string; bill?: BoundText; paidByFriend: boolean; accountId?: string | null;
  }>>>({});
  const [rateLookup, setRateLookup] = useState<{ key: string; rate?: EntryFx }>();

  const [splitOn, setSplitOn] = useState(!!source?.shares.length || !!preset.splitFriendId);
  const [shareIds, setShareIds] = useState<string[]>(source?.shares.map((s) => s.friendId) ?? (preset.splitFriendId ? [preset.splitFriendId] : []));
  const [mode, setMode] = useState<SplitMode>(source?.shares.length ? 'custom' : 'equal');
  const [custom, setCustom] = useState<Record<string, string>>(
    Object.fromEntries((source?.shares ?? []).map((s) => [s.friendId, String(s.amount)]))
  );

  const liveAccounts = useMemo(
    () => accounts.filter((a) => !a.archived || a.id === source?.accountId || a.id === source?.toAccountId),
    [accounts, source?.accountId, source?.toAccountId]
  );
  const hasMultiCurrencyAccounts = useMemo(() => new Set(liveAccounts.map((a) => a.currency)).size > 1, [liveAccounts]);
  const isFriendPaid = kind === 'expense' && paidByFriend;
  const defaultAccountId = useMemo(() => lastUsedAccountId(accounts, entries), [accounts, entries]);
  const fromId = isFriendPaid ? undefined : accountId === undefined ? defaultAccountId : accountId ?? undefined;
  const account = accounts.find((a) => a.id === fromId);
  // Transfers can target any other account (same-currency or cross-currency).
  const otherAccounts = liveAccounts.filter((a) => a.id !== fromId);
  const toId = toAccountId && toAccountId !== fromId ? toAccountId : otherAccounts[0]?.id;
  const toAccount = accounts.find((a) => a.id === toId);
  const isCrossCurrencyTransfer = kind === 'transfer' && Boolean(account && toAccount && account.currency !== toAccount.currency);
  const selectedTrip = kind === 'expense' && tripId ? trips.find((t) => t.id === tripId) : undefined;

  const currency = kind === 'settlement' && !account ? 'HKD'
    : kind === 'transfer' ? (account?.currency ?? 'HKD')
    : currencyOverride ?? (isFriendPaid ? 'HKD' : account?.currency ?? 'HKD');

  const isForeignOnAccount = kind !== 'transfer' && !isFriendPaid && Boolean(account && currency !== account.currency);
  const quickCurrencies = useMemo(() => {
    const set = new Set<string>(['HKD', 'GBP', 'EUR']);
    if (account?.currency) set.add(account.currency);
    if (selectedTrip?.defaultCurrency) set.add(selectedTrip.defaultCurrency);
    if (currency) set.add(currency);
    return [...set];
  }, [account?.currency, selectedTrip?.defaultCurrency, currency]);

  const fxMap = useMemo(() => latestFx(entries, accounts), [entries, accounts]);
  const lastFx = fxMap[currency];
  const savedFx = entry && currency === entry.currency && fromId === entry.accountId && day === localDay(entry.occurredAt)
    ? String(entry.fxRate) : undefined;
  const fxKey = entryFxKey(currency, day);
  const fxDraft = fx?.key === fxKey ? fx.text : undefined;
  const autoFx = rateLookup?.key === fxKey ? rateLookup.rate : undefined;
  const lookingUpFx = currency !== 'HKD' && fxDraft === undefined && savedFx === undefined && rateLookup?.key !== fxKey;
  const resolvedFxText = fxDraft ?? savedFx ?? (autoFx ? String(autoFx.rate) : undefined);
  const fxText = resolvedFxText ?? (lastFx ? String(lastFx) : '');
  const fxLabel = fxDraft !== undefined || savedFx !== undefined ? null
    : autoFx ? `ECB ${autoFx.date}` : lastFx ? 'last used' : null;
  const baseFxRate = currency === 'HKD' ? 1 : parseEntryFxRate(fxText);
  const offsetRate = currency === 'HKD' ? 1 : parseEntryFxRate(resolvedFxText ?? '');

  useEffect(() => {
    if (currency === 'HKD' || fxDraft !== undefined || savedFx !== undefined) return;
    let current = true;
    void fetchEntryFx(currency, day).then((rate) => {
      if (current) setRateLookup({ key: fxKey, rate });
    });
    return () => { current = false; };
  }, [currency, day, fxDraft, fxKey, savedFx]);

  // When editing a repayment or friend-paid expense, add it back: the balance already includes it.
  const friend = friends.find((f) => f.id === friendId);
  const balance = (friend?.balance ?? 0)
    + (entry && entry.friendId === friendId && (entry.kind === 'settlement' || entry.kind === 'expense')
      ? offsetAmount(entry.amount, entry.fxRate) : 0);
  const fullOwed = settlementAmount(balance, baseFxRate);
  const residual = round2(balance - offsetAmount(fullOwed, baseFxRate));
  const amount = !offsetPending && kind === 'settlement' && amountAuto && friendId ? String(Math.max(0, fullOwed)) : amountText;
  const evaluated = calculateExpression(amount);
  const total = evaluated.status === 'valid' ? evaluated.value : 0;

  const accountAmountDraft = boundText(billDraft, total);
  const toAmountText = boundText(toDraft, total) ?? '';
  // Cross-currency transfer received amount (e.g. HKD -> GBP).
  const parsedToAmount = isCrossCurrencyTransfer && /^\d{1,9}(\.\d{1,2})?$/.test(toAmountText.trim())
    ? Number(toAmountText.trim())
    : 0;
  // Moving foreign money into HKD, the bank amounts are the rate (same as agent_save_entry).
  const rateFromReceived = isCrossCurrencyTransfer && currency !== 'HKD' && toAccount?.currency === 'HKD';

  // Foreign spend on an account (e.g. GBP on Mox HKD): compute or override exact billed accountAmount.
  const autoAccountAmount = isForeignOnAccount && account?.currency === 'HKD' && total > 0 && baseFxRate > 0
    ? round2(total * baseFxRate)
    : undefined;
  const parsedAccountDraft = accountAmountDraft !== undefined && /^\d{1,9}(\.\d{1,2})?$/.test(accountAmountDraft.trim())
    ? Number(accountAmountDraft.trim())
    : 0;
  const resolvedAccountAmount = isForeignOnAccount
    ? (accountAmountDraft !== undefined ? parsedAccountDraft : (autoAccountAmount ?? 0))
    : undefined;
  // When user overrides exact billed HKD on an HKD card, keep fxRate aligned so charts & card balance agree.
  const fxRate = rateFromReceived ? exactRate(parsedToAmount, 1, total)
    : isForeignOnAccount && account?.currency === 'HKD' && accountAmountDraft !== undefined && parsedAccountDraft > 0 && total > 0
      ? exactRate(parsedAccountDraft, 1, total)
      : baseFxRate;
  // Editing: preview from the balance without this transfer, or it would be counted twice.
  const balances = useMemo(
    () => (isCrossCurrencyTransfer ? accountBalances(accounts, entries.filter((e) => e.id !== entry?.id)) : null),
    [isCrossCurrencyTransfer, accounts, entries, entry?.id]
  );

  // A fetched rate can complete the conversion immediately. Confirm a typed rate by tapping Offset again.
  if (offsetPending && offsetRate > 0 && fxDraft === undefined && evaluated.status === 'valid') {
    setOffsetPending(false);
    setAccountId(null);
    setCurrencyOverride(undefined);
    setBillDraft(undefined);
    setAmount(String(offsetAmount(total, offsetRate)));
    setFx(undefined);
  }

  const each = splitEqual(total, shareIds.length);
  const shares = splitOn && kind === 'expense' && !isFriendPaid
    ? shareIds.map((fid) => ({ friendId: fid, amount: mode === 'equal' ? each : round2(parseFloat(custom[fid]) || 0) })).filter((s) => s.amount > 0)
    : [];
  const owe = round2(shares.reduce((s, x) => s + x.amount, 0));
  const mine = round2(total - owe);

  const category = categories.find((c) => c.id === categoryId && c.kind === kind);
  const defaultTitle =
    kind === 'settlement' ? `${friend?.name ?? 'Friend'} repaid` : kind === 'transfer' ? 'Transfer' : category?.name ?? KIND_LABEL[kind];

  const amountProblem =
    evaluated.status === 'incomplete' ? 'Finish the expression'
    : evaluated.status === 'invalid' ? evaluated.reason === 'division-by-zero' ? "Can't divide by zero" : 'Check the expression'
    : evaluated.value < 0 ? 'Amount must be positive'
    : 'Enter an amount';

  const problem =
    offsetPending && lookingUpFx ? 'Looking up exchange rate for Offset…'
    : offsetPending && !offsetRate ? `Enter the ${currency} → HKD rate to use Offset`
    : offsetPending && evaluated.status === 'valid' ? 'Tap Offset to convert at this rate'
    : offsetPending ? amountProblem
    : total <= 0 && !(amountAuto && balance > 0 && kind === 'settlement') ? amountProblem
    : lookingUpFx && !rateFromReceived ? 'Looking up exchange rate…'
    : currency !== 'HKD' && !fxRate && !(rateFromReceived && !parsedToAmount) ? `Enter the ${currency} → HKD rate`
    : isForeignOnAccount && (!resolvedAccountAmount || resolvedAccountAmount <= 0) ? `Enter the ${account?.currency ?? ''} amount deducted from ${account?.name ?? 'account'}`
    : isCrossCurrencyTransfer && parsedToAmount <= 0 ? `Enter the ${toAccount?.currency ?? ''} amount received`
    : total <= 0 ? amountProblem
    : (kind === 'expense' || kind === 'income') && !entry && !category && !(source?.kind === kind && !source.categoryId) ? 'Pick a category'
    : splitOn && kind === 'expense' && !isFriendPaid && mode === 'custom' && shareIds.some((fid) => /^\s*[-−]/.test(custom[fid] ?? '')) ? 'Shares can\'t be negative'
    : splitOn && kind === 'expense' && !isFriendPaid && mode === 'custom' && shareIds.some((fid) => (custom[fid] ?? '').trim() !== '' && !/^\d+(\.\d{1,2})?$/.test(custom[fid].trim())) ? 'Check friends\' shares'
    : (kind === 'settlement' || isFriendPaid) && !friendId ? 'Pick a friend'
    : kind === 'transfer' && (!fromId || !toId || fromId === toId) ? 'Pick two different accounts'
    : (kind === 'income' || kind === 'transfer' || (kind === 'expense' && !isFriendPaid && accountId !== null)) && !fromId ? 'Add an account in Wallet first'
    : splitOn && kind === 'expense' && !isFriendPaid && mode === 'equal' && tooSmallToSplit(total, shareIds.length) ? 'Too small to split equally'
    : splitOn && kind === 'expense' && !isFriendPaid && shares.length === 0 ? 'Pick who to split with, or turn split off'
    : mine < 0 ? 'Friends\' shares exceed the total'
    : null;

  const pickCurrency = (next: string) => {
    setCurrencyOverride(next);
    setBillDraft(undefined);
    if (next !== currency) setFx(undefined);
  };

  const pickTrip = (nextTripId: string | undefined) => {
    setTripId(nextTripId);
    if (!entry) {
      if (nextTripId) {
        const t = trips.find((x) => x.id === nextTripId);
        if (t?.defaultCurrency) pickCurrency(t.defaultCurrency);
      } else {
        setCurrencyOverride(undefined);
        setBillDraft(undefined);
      }
    }
  };

  const pickAccount = (id: string | null) => {
    if (id === null && kind === 'settlement' && currency !== 'HKD') {
      if (!offsetRate || evaluated.status !== 'valid') {
        setAmount(amount);
        setOffsetPending(true);
        return;
      }
      setAmount(String(offsetAmount(total, offsetRate)));
    }
    setPaidByFriend(false);
    setOffsetPending(false);
    setBillDraft(undefined);
    const nextAcctCurrency = id ? accounts.find((a) => a.id === id)?.currency : 'HKD';
    // On transfer, currency follows source account; on expense/income, keep user's chosen currency if foreign!
    if (kind === 'transfer' && (nextAcctCurrency !== currency || id === toId)) {
      setFx(undefined);
      setToDraft(undefined);
    }
    setAccountId(id);
  };

  const switchKind = (next: EntryKind) => {
    if (next === kind) return;
    setKindDrafts((d) => ({ ...d, [kind]: { currency: currencyOverride, bill: billDraft, paidByFriend, accountId } }));
    const draft = kindDrafts[next];
    const nextAccountId = draft?.paidByFriend ? null : paidByFriend && accountId === null ? undefined : accountId;
    setOffsetPending(false);
    setPaidByFriend(Boolean(draft?.paidByFriend));
    setAccountId(nextAccountId);
    // A billed amount belongs to the account it was typed for.
    setBillDraft(draft && draft.accountId === nextAccountId ? draft.bill : undefined);
    if (draft) setCurrencyOverride(draft.currency);
    else if (next !== 'expense') setCurrencyOverride(undefined);
    else if (!entry && tripId) {
      const t = trips.find((x) => x.id === tripId);
      if (t?.defaultCurrency) setCurrencyOverride(t.defaultCurrency);
    }
    setKind(next);
  };

  const selectPaidByFriend = () => {
    setPaidByFriend(true);
    setAccountId(null);
    setBillDraft(undefined);
    setSplitOn(false);
    setOffsetPending(false);
  };

  const switchMode = (m: SplitMode) => {
    if (m === 'custom' && mode === 'equal') setCustom(Object.fromEntries(shareIds.map((fid) => [fid, String(each)])));
    setMode(m);
  };

  const toggleShare = (fid: string) => setShareIds((ids) => (ids.includes(fid) ? ids.filter((x) => x !== fid) : [...ids, fid]));

  const createCategory = async (name: string) => {
    const r = await addCategory({ name, kind: kind === 'income' ? 'income' : 'expense' });
    if (!r.success) showError('Could not add category', r.error?.message);
    return r.id;
  };

  const createFriend = async (name: string) => {
    const r = await addFriend({ name, avatar: PRESET_AVATARS[0] });
    if (!r.success) showError('Could not add friend', r.error?.message);
    else if (r.id) setShareIds((ids) => [...ids, r.id!]);
    return r.success;
  };

  const [calendarOpen, setCalendarOpen] = useState(false);
  const pickDay = (next: string) => {
    if (next !== day) {
      setFx(undefined);
      setRateLookup(undefined);
      setDay(next);
    }
    setCalendarOpen(false);
  };

  const dirty = !entry && (
    !!source || amount !== '0' || kind !== (preset.kind ?? 'expense') || categoryId !== undefined
    || paidByFriend !== Boolean(preset.paidByFriendId)
    || accountId !== (preset.paidByFriendId ? null : undefined) || toAccountId !== undefined
    || friendId !== (preset.paidByFriendId ?? preset.friendId)
    || billDraft !== undefined || toDraft !== undefined
    || offsetPending || day !== today || title !== '' || note !== '' || fx !== undefined || splitOn !== !!preset.splitFriendId
    || shareIds.join(',') !== (preset.splitFriendId ?? '') || mode !== 'equal' || Object.keys(custom).length > 0
  );
  const { back, leave, confirming, keepEditing } = useDraftBack(dirty);
  const categoryKind = kind === 'income' ? 'income' : 'expense';
  const sortedCategories = useMemo(
    () => categoriesByUse(categories, entries, categoryKind),
    [categories, entries, categoryKind]
  );
  const visibleCategories = useMemo(
    () => (category?.archived ? [...sortedCategories, category] : sortedCategories),
    [sortedCategories, category]
  );
  const showRecent = !entry && !dirty && !preset.friendId && !preset.splitFriendId && !preset.paidByFriendId && !preset.kind;
  const recent = useMemo(() => (showRecent ? recentEntryTemplates(entries) : []), [showRecent, entries]);
  const repeat = (source: Entry, replace = false) => void nav('/add', { replace, state: { templateId: source.id } });

  const save = async () => {
    if (problem || isProcessing || submittingRef.current) return;
    submittingRef.current = true;
    const money = kind === 'expense' || kind === 'income';
    const built = {
      kind, amount: total, title: title.trim() || defaultTitle, note: note.trim() || undefined,
      occurredAt: dayToIso(day, entry?.occurredAt), currency, fxRate,
      accountAmount: isForeignOnAccount && resolvedAccountAmount && resolvedAccountAmount > 0 ? round2(resolvedAccountAmount) : undefined,
      toAmount: isCrossCurrencyTransfer && parsedToAmount > 0 ? round2(parsedToAmount) : undefined,
      accountId: isFriendPaid ? undefined : fromId,
      toAccountId: kind === 'transfer' ? toId : undefined,
      categoryId: money ? category?.id : undefined,
      friendId: kind === 'settlement' || isFriendPaid ? friendId : undefined,
      tripId: kind === 'expense' ? selectedTrip?.id : undefined,
      shares,
    };
    const r = entry
      ? await updateEntry({ ...built, id: entry.id, requestId: entry.requestId, subscriptionId: entry.subscriptionId })
      : await addEntry(built);
    if (r.success) {
      const queued = 'queued' in r && r.queued;
      const summary = isCrossCurrencyTransfer && toAccount
        ? `${KIND_LABEL[kind]} ${formatCurrency(total, currency)} → ${formatCurrency(parsedToAmount, toAccount.currency)}`
        : `${KIND_LABEL[kind]} ${formatCurrency(total, currency)}`;
      success(entry ? 'Entry updated' : queued ? 'Saved offline' : 'Saved',
        `${summary}${queued ? ' · syncs when back online' : ''}`);
      leave();
    } else {
      submittingRef.current = false;
      showError('Could not save', r.error?.message);
    }
  };

  const remove = async () => {
    if (!entry || !user || submittingRef.current) return;
    submittingRef.current = true;
    const ownerId = user.id;
    const r = await deleteEntry(entry.id);
    if (r.success) {
      show({
        type: 'success', title: 'Entry deleted', duration: 7000,
        action: r.undoable && !entry.pending && navigator.onLine ? {
          label: 'Undo',
          onClick: () => void restoreEntry(entry, ownerId).then((u) => {
            if (!u.success) showError('Could not undo', u.error?.message);
          }),
        } : undefined,
      });
      leave();
    } else {
      submittingRef.current = false;
      showError('Could not delete', r.error?.message);
    }
  };

  const accountChips = ({
    value, onPick, none, friendChip, from = liveAccounts, color = 'bg-neo-yellow',
  }: {
    value?: string; onPick: (id: string | null) => void; none?: string; friendChip?: boolean; from?: typeof liveAccounts; color?: string;
  }) => (
    <div className={`flex gap-2 pb-1 ${kind === 'settlement' || friendChip || kind === 'transfer' ? 'flex-wrap' : 'overflow-x-auto no-scrollbar'}`}>
      {from.map((a) => (
        <Chip key={a.id} active={!isFriendPaid && a.id === value} onClick={() => onPick(a.id)} color={color}>
          <span>{a.name}</span>
          {hasMultiCurrencyAccounts && <span className="text-[10px] font-black opacity-70">{a.currency}</span>}
        </Chip>
      ))}
      {friendChip && (
        <Chip active={isFriendPaid} onClick={selectPaidByFriend} color="bg-neo-orange">Friend</Chip>
      )}
      {none && <Chip active={!isFriendPaid && value === undefined} onClick={() => onPick(null)} color="bg-neo-orange">{none}</Chip>}
      {liveAccounts.length === 0 && !friendChip && (
        <p className="text-xs font-bold uppercase text-gray-600">No accounts yet. <Link to="/wallet" className="underline">Add one in Wallet</Link></p>
      )}
    </div>
  );

  const owing = [...friends].sort((a, b) => b.balance - a.balance);
  const deductHkd = isFriendPaid && total > 0 && fxRate > 0 ? offsetAmount(total, fxRate) : 0;
  const afterFriendBalance = round2(balance - deductHkd);

  return (
    <div className="min-h-screen pb-32 bg-neo-bg dark:bg-zinc-950">
      <header className="sticky top-0 z-30 bg-neo-bg/95 dark:bg-zinc-950/95 backdrop-blur-md border-b-2 border-black px-5 py-3 flex items-center justify-between">
        <button
          type="button"
          onClick={back}
          aria-label="Go back"
          className="w-11 h-11 bg-white dark:bg-zinc-900 border-2 border-black shadow-neo-sm neo-press-sm grid place-items-center text-black dark:text-zinc-100"
        >
          <ArrowLeft size={24} aria-hidden="true" />
        </button>
        <h1 className="text-lg font-black uppercase tracking-widest dark:text-zinc-100">{entry ? 'Edit entry' : 'New entry'}</h1>
        {entry ? (
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => repeat(entry)} aria-label="Repeat as new entry" title="Repeat as new entry"
              className="w-11 h-11 bg-white dark:bg-zinc-900 border-2 border-black shadow-neo-sm neo-press-sm grid place-items-center text-black dark:text-zinc-100">
              <CopyPlus size={20} aria-hidden="true" />
            </button>
            <DeleteConfirmButton size="header" onConfirm={() => void remove()} ariaLabel="Delete entry" />
          </div>
        ) : <div className="w-10" />}
      </header>

      <main className="px-5 py-4 space-y-4 max-w-md mx-auto">
        {recent.length > 0 && (
          // One swipeable line so the form stays near the top; hidden once you start typing.
          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-5 px-5 py-0.5" aria-label="Recent entries">
            {recent.map((item) => (
              <Chip key={item.id} onClick={() => repeat(item, true)} className="!min-h-[36px] !py-1 text-xs">
                <span className="max-w-[9rem] truncate">{item.title || KIND_LABEL[item.kind]}</span>
                <span className="text-gray-600 dark:text-zinc-400">{formatCurrency(item.amount, item.currency)}</span>
              </Chip>
            ))}
          </div>
        )}
        <div className="grid grid-cols-4 gap-2" role="group" aria-label="Entry type">
          {KINDS.map(({ kind: k, color }) => {
            const active = kind === k;
            return (
              <button
                key={k}
                type="button"
                aria-pressed={active}
                onClick={() => switchKind(k)}
                className={`relative min-h-[42px] px-1 py-2 border-2 border-black text-[11px] font-black uppercase flex items-center justify-center select-none neo-press-sm ${
                  active ? 'shadow-neo-sm text-black' : 'bg-white dark:bg-zinc-900 text-gray-700 dark:text-zinc-200 dark:border-zinc-500'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="entry-kind-plate"
                    className={`absolute inset-0 ${color}`}
                    transition={getTransition(springs.plate)}
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{KIND_LABEL[k]}</span>
              </button>
            );
          })}
        </div>

        {kind === 'expense' && liveTrips.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <FieldLabel>Trip / Context</FieldLabel>
              {!entry && autoTripId && tripId === autoTripId && (
                <span className="text-[10px] font-black uppercase text-gray-600 dark:text-zinc-400 -mt-2">Auto from active trip</span>
              )}
            </div>
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
              <Chip active={!tripId} onClick={() => pickTrip(undefined)} className="text-xs">
                None (HK)
              </Chip>
              {liveTrips.map((t) => (
                <Chip
                  key={t.id}
                  active={tripId === t.id}
                  onClick={() => pickTrip(t.id)}
                  color="bg-neo-blue"
                  className="text-xs"
                >
                  {t.icon ? `${t.icon} ` : ''}{t.name}
                </Chip>
              ))}
              <Link
                to="/trips"
                className="shrink-0 px-3 py-2.5 border-2 border-dashed border-black text-xs font-bold flex items-center bg-white dark:bg-zinc-900 dark:text-zinc-100"
              >
                + Trip
              </Link>
            </div>
          </div>
        )}

        <AmountInput
          amount={amount}
          onAmountChange={(v) => { setAmount(v); setAmountAuto(false); }}
          showNumpad={showNumpad}
          onToggleNumpad={() => setShowNumpad((v) => !v)}
          currency={currency}
          currencies={kind !== 'transfer' && !(kind === 'settlement' && !account) ? quickCurrencies : undefined}
          onCurrencyChange={pickCurrency}
          label={isCrossCurrencyTransfer ? `You send (${currency})` : 'Amount'}
        />

        {isCrossCurrencyTransfer && toAccount && (
          <div className="space-y-3">
            <div className="bg-neo-yellow/40 dark:bg-neo-yellow/20 border-2 border-black shadow-neo-sm p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-widest text-black dark:text-zinc-100">
                  You receive in {toAccount.name} ({toAccount.currency})
                </span>
                <ArrowRight size={16} strokeWidth={2.5} className="text-black dark:text-zinc-100" />
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-xl font-black text-black/70 dark:text-zinc-300">
                  {formatCurrency(0, toAccount.currency).replace(/[\d.,\s-]/g, '')}
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`Amount received in ${toAccount.currency}`}
                  placeholder="0.00"
                  value={toAmountText}
                  onChange={(e) => setToDraft({ text: e.target.value.replace(/[^0-9.]/g, ''), amount: total })}
                  className="w-full bg-white dark:bg-zinc-900 border-2 border-black px-3 py-2 text-2xl font-black tabular-nums text-black dark:text-zinc-100 focus:outline-none focus:shadow-neo-sm"
                />
              </div>
            </div>
            {total > 0 && parsedToAmount > 0 && (
              <div className="bg-white dark:bg-zinc-900 border-2 border-black px-3.5 py-2.5 flex items-center justify-between text-xs font-bold">
                <span className="text-gray-700 dark:text-zinc-300">
                  Implied rate:{' '}
                  <strong className="text-black dark:text-zinc-100 tabular-nums">
                    {total >= parsedToAmount
                      ? `1 ${toAccount.currency} = ${(total / parsedToAmount).toFixed(3)} ${currency}`
                      : `1 ${currency} = ${(parsedToAmount / total).toFixed(3)} ${toAccount.currency}`}
                  </strong>
                </span>
                <span className="px-1.5 py-0.5 bg-neo-green border border-black text-[10px] font-black uppercase text-black">
                  Cross-FX
                </span>
              </div>
            )}
          </div>
        )}

        {kind === 'settlement' && (
          <div>
            <FieldLabel>Who paid you back?</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {owing.map((f) => (
                <Chip key={f.id} active={f.id === friendId} onClick={() => setFriendId(f.id)} color="bg-neo-yellow">
                  <Avatar src={f.avatar} alt={f.name} size="sm" />
                  <span className="text-left leading-tight">{f.name.split(' ')[0]}
                    <span className={`block text-[10px] ${f.balance > 0 ? 'text-neo-greenDark' : 'text-gray-600'}`}>
                      {f.balance > 0 ? `owes ${formatCurrency(f.balance)}` : 'settled'}
                    </span>
                  </span>
                </Chip>
              ))}
              {friends.length === 0 && <p className="text-xs font-bold uppercase text-gray-600">No friends yet.</p>}
            </div>
            {friend && balance > 0 && offsetRate > 0 && !offsetPending && (
              <div className="mt-2">
                {fullOwed > 0 && (
                  <Chip active={total === fullOwed} color="bg-neo-green" onClick={() => { setAmount(String(fullOwed)); setAmountAuto(false); }}>
                    {residual > 0 ? 'Up to' : 'Full'} {formatCurrency(fullOwed, currency)}
                  </Chip>
                )}
                {residual > 0 && (
                  <p className="mt-1 text-xs font-bold text-gray-600 dark:text-zinc-400">
                    {fullOwed > 0 ? `Leaves ${formatCurrency(residual)}` : `Smallest ${currency} amount would overpay`}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {(kind === 'expense' || kind === 'income') && (
          <div>
            <FieldLabel>Category</FieldLabel>
            <CategoryGrid
              categories={visibleCategories}
              selectedId={category?.id}
              onSelect={setCategoryId}
              onCreate={createCategory}
            />
          </div>
        )}

        <div>
          <FieldLabel>{kind === 'transfer' ? 'From account' : kind === 'settlement' ? 'Paid into' : kind === 'expense' ? 'Paid by' : 'Account'}</FieldLabel>
          {accountChips({
            value: fromId,
            onPick: pickAccount,
            friendChip: kind === 'expense',
            none: kind === 'settlement' ? 'Offset (no money moved)' : kind === 'expense' && source && !source.accountId && !source.friendId ? 'No account' : undefined,
          })}
          {isFriendPaid && (
            <div className="mt-4">
              <FieldLabel>Which friend paid?</FieldLabel>
              <div className="flex flex-wrap gap-2">
                {owing.map((f) => (
                  <Chip key={f.id} active={f.id === friendId} onClick={() => setFriendId(f.id)} color="bg-neo-orange">
                    <Avatar src={f.avatar} alt={f.name} size="sm" />
                    <span className="text-left leading-tight">{f.name.split(' ')[0]}
                      <span className={`block text-[10px] ${f.balance > 0 ? 'text-neo-greenDark' : f.balance < 0 ? 'text-neo-danger' : 'text-gray-600'}`}>
                        {f.balance > 0 ? `owes ${formatCurrency(f.balance)}` : f.balance < 0 ? `you owe ${formatCurrency(Math.abs(f.balance))}` : 'settled'}
                      </span>
                    </span>
                  </Chip>
                ))}
                {friends.length === 0 && (
                  <p className="text-xs font-bold uppercase text-gray-600">
                    No friends yet. <Link to="/friends" className="underline">Add one in Friends</Link>
                  </p>
                )}
              </div>
              {friend && deductHkd > 0 && (
                <div className={`mt-3 border-2 border-black p-3 flex items-center justify-between gap-2 ${
                  balance > 0 && afterFriendBalance >= 0 ? 'bg-neo-green/20 dark:bg-neo-green/10' : 'bg-neo-orange/20 dark:bg-neo-orange/15'
                }`}>
                  <div className="min-w-0">
                    <p className="text-xs font-black text-black dark:text-zinc-100 leading-snug">
                      {balance > 0 && afterFriendBalance >= 0
                        ? `Deducts from ${friend.name}'s loan`
                        : balance > 0
                          ? `Clears ${friend.name}'s ${formatCurrency(balance)} loan`
                          : `Adds to what you owe ${friend.name}`}
                    </p>
                    <p className={`text-[11px] font-bold mt-0.5 ${
                      balance > 0 && afterFriendBalance >= 0 ? 'text-neo-greenDark' : 'text-neo-danger'
                    }`}>
                      {balance > 0 && afterFriendBalance < 0
                        ? `You'll owe ${friend.name} ${formatCurrency(Math.abs(afterFriendBalance))}`
                        : `No account moved · counts as ${category?.name ?? 'Expense'}`}
                    </p>
                  </div>
                  <span className={`shrink-0 px-2 py-1 border-2 border-black text-[11px] font-black tabular-nums text-black ${
                    balance > 0 && afterFriendBalance >= 0 ? 'bg-neo-green' : 'bg-neo-orange'
                  }`}>
                    {balance < 0 ? `-${formatCurrency(Math.abs(balance))}` : formatCurrency(balance)} → {afterFriendBalance < 0 ? `-${formatCurrency(Math.abs(afterFriendBalance))}` : formatCurrency(afterFriendBalance)}
                  </span>
                </div>
              )}
            </div>
          )}
          {isForeignOnAccount && account ? (
            <div className="mt-3 bg-neo-blue/20 dark:bg-neo-blue/15 border-2 border-black p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="uppercase text-black dark:text-zinc-100">
                  {account.name} {kind === 'expense' ? 'deducts' : 'receives'} ({account.currency})
                </span>
                {fxLabel && fxRate === baseFxRate && (
                  <span className="px-1.5 py-0.5 bg-white dark:bg-zinc-900 border border-black text-[10px] font-black uppercase text-black dark:text-zinc-100">
                    {fxLabel}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {currency !== 'HKD' && (
                  <label className="flex items-center gap-1.5 text-xs font-bold text-black dark:text-zinc-100">
                    <span>1 {currency} =</span>
                    <input
                      inputMode="decimal"
                      aria-label={`${currency} to HKD rate`}
                      placeholder="rate"
                      value={accountAmountDraft !== undefined && fxRate > 0 ? String(Number(fxRate.toFixed(4))) : fxText}
                      onChange={(e) => {
                        setBillDraft(undefined);
                        setFx({ key: fxKey, text: e.target.value });
                      }}
                      className="w-20 border-2 border-black px-1.5 py-2 text-right font-black tabular-nums bg-white dark:bg-zinc-900"
                    />
                    <span>HKD</span>
                  </label>
                )}
                <label className="flex items-center gap-1.5 text-xs font-black text-black dark:text-zinc-100">
                  <span>{formatCurrency(0, account.currency).replace(/[\d.,\s-]/g, '')}</span>
                  <input
                    inputMode="decimal"
                    aria-label={`${account.name} billed amount in ${account.currency}`}
                    placeholder={autoAccountAmount ? String(autoAccountAmount) : '0.00'}
                    value={accountAmountDraft ?? (autoAccountAmount ? String(autoAccountAmount) : '')}
                    onChange={(e) => setBillDraft({ text: e.target.value.replace(/[^0-9.]/g, ''), amount: total })}
                    className="w-28 border-2 border-black px-2 py-2 text-right font-black text-sm tabular-nums bg-white dark:bg-zinc-900 shadow-neo-sm"
                  />
                </label>
              </div>
              <p className="text-[11px] font-medium text-gray-700 dark:text-zinc-300">
                Stores {formatCurrency(total, currency)} natively. Edit the {account.currency} amount anytime to match your bank statement.
              </p>
            </div>
          ) : currency !== 'HKD' && !rateFromReceived && (
            <label className="flex flex-wrap items-center gap-2 mt-2 text-xs font-bold uppercase dark:text-zinc-100">
              1 {currency} =
              <input
                inputMode="decimal"
                aria-label={`${currency} to HKD rate`}
                placeholder="rate"
                value={fxText}
                onChange={(e) => setFx({ key: fxKey, text: e.target.value })}
                className="w-24 border-2 border-black p-2 text-right bg-white dark:bg-zinc-900"
              />
              HKD
              {fxLabel && <span className="text-gray-600 dark:text-zinc-400">({fxLabel})</span>}
            </label>
          )}
        </div>

        {kind === 'transfer' && (
          <div className="space-y-3">
            <div>
              <FieldLabel>{hasMultiCurrencyAccounts ? 'To account (any currency)' : 'To account'}</FieldLabel>
              {accountChips({ value: toId, from: otherAccounts, color: 'bg-neo-blue', onPick: (id) => {
                if (!id) return;
                // A received amount typed for one currency means nothing in another.
                if (accounts.find((a) => a.id === id)?.currency !== toAccount?.currency) setToDraft(undefined);
                setToAccountId(id);
              } })}
            </div>
            {isCrossCurrencyTransfer && account && toAccount && balances && (
              <div className="bg-white dark:bg-zinc-900 border-2 border-black shadow-neo-sm p-3.5 space-y-2 text-black dark:text-zinc-100">
                <div className="text-[11px] font-black uppercase tracking-wider text-gray-600 dark:text-zinc-400">Balance update preview</div>
                <div className="flex items-center justify-between text-xs font-bold gap-2">
                  <span className="truncate">{account.name} ({account.currency})</span>
                  <span className="tabular-nums shrink-0">
                    {formatCurrency(balances.get(account.id) ?? 0, account.currency)} →{' '}
                    <span className="text-neo-danger">{formatCurrency(round2((balances.get(account.id) ?? 0) - total), account.currency)}</span>
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs font-bold gap-2 border-t-2 border-black/10 dark:border-white/10 pt-2">
                  <span className="truncate">{toAccount.name} ({toAccount.currency})</span>
                  <span className="tabular-nums shrink-0">
                    {formatCurrency(balances.get(toAccount.id) ?? 0, toAccount.currency)} →{' '}
                    <span className="text-neo-greenDark">{formatCurrency(round2((balances.get(toAccount.id) ?? 0) + parsedToAmount), toAccount.currency)}</span>
                  </span>
                </div>
                <p className="text-[11px] font-medium text-gray-600 dark:text-zinc-400">
                  Counted as a transfer — does not affect spending or income charts.
                </p>
              </div>
            )}
          </div>
        )}

        {kind === 'expense' && !isFriendPaid && (
          <div>
            <button
              type="button"
              onClick={() => setSplitOn((v) => !v)}
              aria-pressed={splitOn}
              className={`w-full text-left px-4 py-3 border-2 border-black font-black uppercase text-sm shadow-neo-sm neo-press-sm ${splitOn ? 'bg-neo-orange text-black' : 'bg-white dark:bg-zinc-900 dark:text-zinc-100'}`}
            >
              {splitOn ? '✓ Split with friends' : 'Split with friends'}
            </button>
            <AnimatePresence initial={false}>
              {splitOn && (
                <motion.div
                  key="split-editor"
                  variants={getVariants(collapsiblePanel)}
                  initial="hidden"
                  animate="visible"
                  exit="hidden"
                  className="overflow-hidden"
                >
                  <div className="mt-3 pb-1 pr-1">
                    <SplitEditor
                      friends={friends} ids={shareIds} onToggle={toggleShare} mode={mode} onMode={switchMode}
                      custom={custom} onCustom={(fid, v) => setCustom((c) => ({ ...c, [fid]: v }))}
                      each={each} mine={mine} owe={owe} currency={currency} onAddFriend={createFriend}
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        <div>
          <FieldLabel>Date</FieldLabel>
          <div className="flex flex-wrap gap-2">
            <Chip active={!calendarOpen && day === today} onClick={() => pickDay(today)}>Today</Chip>
            <Chip active={!calendarOpen && day === yesterday} onClick={() => pickDay(yesterday)}>Yesterday</Chip>
            <Chip active={calendarOpen || (day !== today && day !== yesterday)} onClick={() => setCalendarOpen((v) => !v)}>
              <CalendarDays size={16} aria-hidden="true" />
              {day !== today && day !== yesterday ? dayLabel(day) : 'Pick date'}
            </Chip>
          </div>
          <AnimatePresence initial={false}>
            {calendarOpen && (
              <motion.div
                key="date-picker"
                ref={datePickerWrapRef}
                variants={getVariants(collapsiblePanel)}
                initial="hidden"
                animate="visible"
                exit="hidden"
                onAnimationComplete={(def) => {
                  if (def === 'visible') {
                    datePickerWrapRef.current?.scrollIntoView?.({
                      block: 'center',
                      behavior: prefersReducedMotion ? 'auto' : 'smooth',
                    });
                  }
                }}
                className="overflow-hidden scroll-mb-36"
              >
                <div className="pb-1 pr-1">
                  <DatePicker value={day} today={today} onPick={pickDay} />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div>
          <FieldLabel>Title (optional)</FieldLabel>
          <NeoInput aria-label="Title" placeholder={defaultTitle} value={title} onChange={(e) => setTitle(e.target.value)} />
          <FieldLabel>Note</FieldLabel>
          <NeoInput aria-label="Note" placeholder="Anything to remember" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </main>

      <NeoModal
        isOpen={confirming}
        onClose={keepEditing}
        title="Discard this entry?"
        footer={
          <>
            <NeoButton className="!px-3" variant="neutral" onClick={keepEditing}>Keep editing</NeoButton>
            <NeoButton className="!px-3" onClick={leave}>Discard</NeoButton>
          </>
        }
      >
        <p>Your unsaved changes will be lost.</p>
      </NeoModal>

      <div className="fixed bottom-0 inset-x-0 z-40 bg-neo-bg dark:bg-zinc-950 border-t-2 border-black p-4">
        <div className="max-w-md mx-auto">
          {problem && <p className="text-xs font-black uppercase text-neo-danger mb-2 text-center">{problem}</p>}
          <NeoButton fullWidth variant="primary" disabled={!!problem} isLoading={isProcessing} onClick={() => void save()}>
            {entry ? 'Save changes' : `Save ${KIND_LABEL[kind].toLowerCase()}`}
            {total > 0 && (
              isCrossCurrencyTransfer && toAccount && parsedToAmount > 0
                ? ` · ${formatCurrency(total, currency)} → ${formatCurrency(parsedToAmount, toAccount.currency)}`
                : isForeignOnAccount && account && resolvedAccountAmount && resolvedAccountAmount > 0
                  ? ` · ${formatCurrency(total, currency)} (${formatCurrency(resolvedAccountAmount, account.currency)})`
                  : ` · ${formatCurrency(total, currency)}`
            )}
          </NeoButton>
        </div>
      </div>
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { MessageCircle, HandCoins, Search, X } from 'lucide-react';
import { NeoButton } from '../components/NeoButton';
import { NeoModal } from '../components/NeoModal';
import { Avatar } from '../components/Avatar';
import { useAppContext } from '../context/AppContext';
import { DetailHeader } from '../components/FriendDetail/DetailHeader';
import { EntryRow } from '../components/EntryRow';
import { EditFriendModal } from '../components/FriendDetail/EditFriendModal';
import { useToast } from '../components/ToastContext';
import { formatCurrency } from '../utils/formatters';
import { round2 } from '../utils/calculations';
import { matchesEntryQuery } from '../utils/search';

export const FriendDetail: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { entries, accounts, categories, friends, trips, getFriendById, updateFriend, deleteFriend, isProcessing } = useAppContext();
  const { success, error: showError } = useToast();
  
  const friend = id ? getFriendById(id) : undefined;
  const [showOptions, setShowOptions] = useState(false);
  const [query, setQuery] = useState('');
  const [showEditModal, setShowEditModal] = useState(false);
  const [editKey, setEditKey] = useState(0); // new form per open, so it never shows a cancelled or outdated name
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const lookups = useMemo(() => ({ accounts, categories, friends, trips }), [accounts, categories, friends, trips]);
  const friendEntries = useMemo(
    () => (friend ? entries.filter((e) => e.friendId === friend.id || e.shares.some((s) => s.friendId === friend.id)) : []),
    [entries, friend]
  );

  const calculatedBalance = friend?.balance ?? 0;

  const friendStats = useMemo(() => {
    let lent = 0;
    let repaid = 0;
    for (const e of friendEntries) {
      if (e.kind === 'settlement' || (e.kind === 'expense' && e.friendId === friend?.id)) {
        repaid += round2(e.amount * e.fxRate);
      } else {
        const share = e.shares.find((s) => s.friendId === friend?.id)?.amount ?? 0;
        lent += round2(share * e.fxRate);
      }
    }
    return { count: friendEntries.length, lent: round2(lent), repaid: round2(repaid) };
  }, [friendEntries, friend]);

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? friendEntries.filter((e) => matchesEntryQuery(e, q, lookups)) : friendEntries;
  }, [friendEntries, query, lookups]);

  const handleUpdateFriend = async (name: string, avatar: string) => {
    if (!friend) return;
    const result = await updateFriend(friend.id, { name, avatar });
    if (result.success) {
      success('Friend updated');
      setShowEditModal(false);
    } else {
      showError('Update failed', result.error?.message);
    }
  };

  const handleDeleteFriend = async () => {
    if (!friend) return;
    const result = await deleteFriend(friend.id);
    if (result.success) {
      success('Friend deleted');
      navigate('/friends');
    } else {
      showError('Delete failed', result.error?.message);
    }
  };

  if (!friend) {
    return (
      <div className="min-h-screen bg-neo-bg dark:bg-zinc-950 flex items-center justify-center px-6">
        <div className="w-full max-w-sm bg-white dark:bg-zinc-900 border-2 border-black shadow-neo p-8 text-center">
          <p className="text-lg font-black uppercase tracking-tight dark:text-zinc-100 mb-2">Friend not found</p>
          <p className="text-sm font-bold text-gray-600 dark:text-zinc-400 mb-6">
            This person isn&apos;t in your list or the link is invalid.
          </p>
          <NeoButton fullWidth variant="primary" onClick={() => navigate('/friends', { replace: true })}>
            Back to friends
          </NeoButton>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neo-bg dark:bg-zinc-950 flex flex-col pb-24 transition-colors duration-300">
      <DetailHeader
        onEdit={() => {
          setEditKey((k) => k + 1);
          setShowEditModal(true);
          setShowOptions(false);
        }}
        onDelete={() => {
          setShowDeleteConfirm(true);
          setShowOptions(false);
        }}
        showOptions={showOptions}
        onToggleOptions={() => setShowOptions(!showOptions)}
      />

      <section className="px-6 pt-8 pb-6 flex flex-col items-center text-center relative overflow-hidden bg-white dark:bg-zinc-900 border-b-2 border-black">
        <div className="absolute top-10 right-10 w-40 h-40 bg-neo-purple rounded-full blur-3xl opacity-60 dark:opacity-20 pointer-events-none mix-blend-multiply dark:mix-blend-normal"></div>
        <div className="absolute top-20 left-10 w-32 h-32 bg-neo-green rounded-full blur-3xl opacity-60 dark:opacity-20 pointer-events-none mix-blend-multiply dark:mix-blend-normal"></div>

        <div className="relative mb-4 z-10">
            <Avatar src={friend.avatar} alt={friend.name} size="xl" className="shadow-neo" />
            <div className="absolute bottom-0 right-0 w-8 h-8 bg-neo-yellow border-2 border-black rounded-full flex items-center justify-center shadow-sm">
                 <MessageCircle size={16} className="text-black" />
            </div>
        </div>

        <h2 className="text-2xl font-black uppercase tracking-tight mb-1 z-10 dark:text-zinc-100">{friend.name}</h2>
        
        <div className="flex items-center gap-2 mb-6 z-10 bg-black/5 dark:bg-white/5 px-3 py-1 rounded-full border border-black/10 dark:border-white/10">
             <div className={`w-2.5 h-2.5 rounded-full border border-black dark:border-zinc-400 ${calculatedBalance >= 0 ? 'bg-neo-green' : 'bg-neo-red animate-pulse'}`}></div>
             <p className={`text-xs font-bold uppercase tracking-widest ${calculatedBalance >= 0 ? 'text-neo-greenDark' : 'text-neo-danger'}`}>
                {calculatedBalance === 0 ? 'Settled' : calculatedBalance > 0 ? 'Owes you' : 'You owe'}
             </p>
        </div>

        <div className="relative inline-block mb-8 z-10 group cursor-default">
            <span className="text-6xl font-black tracking-tighter block relative z-10 dark:text-zinc-100">
                {formatCurrency(Math.abs(calculatedBalance))}
            </span>
            <div className="absolute bottom-2 left-0 w-full h-4 bg-neo-green/50 dark:bg-neo-green/30 -z-0 skew-x-12"></div>
        </div>

        {friendStats.count > 0 && (
          <div className="grid grid-cols-3 gap-2 w-full z-10 mb-6">
            {[
              { label: 'Entries', value: String(friendStats.count) },
              { label: 'Lent', value: formatCurrency(friendStats.lent) },
              { label: 'Repaid / Off', value: formatCurrency(friendStats.repaid) },
            ].map(({ label, value }) => (
              <div key={label} className="bg-neo-bg dark:bg-zinc-800 border-2 border-black p-2 text-center shadow-neo-sm">
                <p className="text-[9px] font-black uppercase tracking-widest text-gray-600 dark:text-zinc-400 mb-0.5">{label}</p>
                <p className="text-sm font-black dark:text-zinc-100 leading-tight">{value}</p>
              </div>
            ))}
          </div>
        )}

        <NeoButton fullWidth variant="primary" className="z-10" onClick={() => navigate('/add', { state: { kind: 'settlement', friendId: friend.id } })}>
            <HandCoins size={18} /> Settle up
        </NeoButton>
        <div className="grid grid-cols-2 gap-3 w-full mt-3 z-10">
          <NeoButton fullWidth variant="neutral" className="!px-2 text-xs" onClick={() => navigate('/add', { state: { splitFriendId: friend.id } })}>
            Split expense
          </NeoButton>
          <NeoButton fullWidth variant="neutral" className="!px-2 text-xs !bg-neo-orange/20 dark:!bg-neo-orange/20" onClick={() => navigate('/add', { state: { kind: 'expense', paidByFriendId: friend.id } })}>
            Paid for me
          </NeoButton>
        </div>
      </section>

      <main className="px-6 flex-1 overflow-y-auto">
        {friendEntries.length > 0 && (
          <div className="pt-4 pb-1">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-600 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search this history..."
                className="w-full pl-8 pr-8 py-2 border-2 border-black text-xs font-bold bg-white dark:bg-zinc-900 dark:text-zinc-100 focus:outline-none focus:shadow-neo-sm transition-shadow placeholder:text-gray-300 dark:placeholder:text-zinc-600"
              />
              {query && (
                <button onClick={() => setQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2">
                  <X size={13} className="text-gray-600" />
                </button>
              )}
            </div>
          </div>
        )}
        {filteredEntries.length === 0 ? (
          <p className="text-center py-10 font-black uppercase text-gray-600 dark:text-zinc-500">{query ? 'No results' : 'No history yet'}</p>
        ) : (
          <div className="mt-4 border-2 border-black shadow-neo-sm divide-y-2 divide-black/10">
            {filteredEntries.map((e) => <EntryRow key={e.id} entry={e} lookups={lookups} forFriend={friend.id} />)}
          </div>
        )}
      </main>

      <EditFriendModal
        key={editKey}
        isOpen={showEditModal}
        onClose={() => setShowEditModal(false)}
        friend={friend}
        onUpdate={handleUpdateFriend}
        isLoading={isProcessing}
      />

      <NeoModal
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        title="Delete Friend?"
      >
        <p className="font-bold text-gray-600 dark:text-zinc-400 mb-6 uppercase text-sm tracking-tight">
          This permanently deletes {friend.name}. A friend with entries or splits can&apos;t be deleted. This cannot be undone.
        </p>
        <div className="flex gap-3">
          <NeoButton fullWidth onClick={() => setShowDeleteConfirm(false)} variant="neutral">Cancel</NeoButton>
          <NeoButton fullWidth onClick={handleDeleteFriend} variant="accent" isLoading={isProcessing}>Delete</NeoButton>
        </div>
      </NeoModal>
    </div>
  );
};

import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Plus } from 'lucide-react';
import type { Category } from '../../types';
import { CategoryTile } from '../CategoryTile';
import { collapsiblePanel } from '../../utils/animations';
import { useAnimations } from '../../hooks/useAnimations';

interface Props {
  categories: Category[]; // already most-used first
  selectedId?: string;
  onSelect: (id: string) => void;
  /** Create a category; resolves to its id. */
  onCreate: (name: string) => Promise<string | undefined>;
}

const VISIBLE = 11;

export const CategoryGrid: React.FC<Props> = ({ categories, selectedId, onSelect, onCreate }) => {
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const { getVariants } = useAnimations();
  const shown = all ? categories : categories.slice(0, VISIBLE);
  // A selected category beyond the cut stays visible.
  const picked = categories.find((c) => c.id === selectedId);
  if (picked && !shown.includes(picked)) shown.push(picked);

  const create = async () => {
    if (!name.trim()) return;
    const id = await onCreate(name);
    if (id) {
      onSelect(id);
      setName('');
      setAdding(false);
    }
  };

  return (
    <div>
      <div className="grid grid-cols-4 gap-2">
        {shown.map((c) => {
          const selected = c.id === selectedId;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onSelect(c.id)}
              aria-pressed={selected}
              className={`flex flex-col items-center justify-center gap-1 py-2 px-1 border-2 border-black min-h-[68px] select-none neo-press-sm ${
                selected ? 'shadow-neo-sm bg-neo-yellow' : 'bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800'
              }`}
            >
              <CategoryTile category={c} size="sm" />
              <span className={`text-[10px] font-bold uppercase leading-tight text-center line-clamp-2 break-words w-full ${selected ? 'text-black' : 'dark:text-zinc-100'}`}>
                {c.name}
              </span>
            </button>
          );
        })}
        {!all && categories.length > VISIBLE && (
          <button type="button" onClick={() => setAll(true)} className="border-2 border-dashed border-black text-[10px] font-black uppercase dark:text-zinc-100 hover:bg-black/5 dark:hover:bg-white/5 transition-colors">
            All {categories.length}
          </button>
        )}
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          aria-label="New category"
          className="border-2 border-dashed border-black flex flex-col items-center justify-center gap-1 min-h-[68px] dark:text-zinc-100 hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
        >
          <Plus size={20} className={`motion-safe:transition-transform motion-safe:duration-150 ${adding ? 'motion-safe:rotate-45' : ''}`} />
          <span className="text-[10px] font-bold uppercase">New</span>
        </button>
      </div>
      <AnimatePresence initial={false}>
        {adding && (
          <motion.div
            key="new-category-form"
            variants={getVariants(collapsiblePanel)}
            initial="hidden"
            animate="visible"
            exit="hidden"
            className="overflow-hidden"
          >
            <div className="flex gap-2 mt-2 pb-1 pr-1">
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void create()}
                placeholder="Category name"
                className="flex-1 border-2 border-black p-2 font-bold bg-white dark:bg-zinc-900 dark:text-zinc-100 focus:shadow-neo-sm"
              />
              <button type="button" onClick={() => void create()} className="px-4 border-2 border-black bg-neo-green font-black uppercase text-sm shadow-neo-sm neo-press-sm text-black">
                Add
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

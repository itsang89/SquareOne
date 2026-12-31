import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Delete, Divide, X, Minus, Plus } from 'lucide-react';
import { calculateExpression } from '../../utils/calculator';
import { formatCurrency } from '../../utils/formatters';
import { collapsiblePanel, springs } from '../../utils/animations';
import { useAnimations } from '../../hooks/useAnimations';

interface AmountInputProps {
  amount: string;
  onAmountChange: (newAmount: string) => void;
  showNumpad: boolean;
  onToggleNumpad: () => void;
  currency: string;
  /** Optional quick currency switcher pills shown inside the amount card header. */
  currencies?: string[];
  onCurrencyChange?: (currency: string) => void;
  label?: string;
}

export const AmountInput: React.FC<AmountInputProps> = ({
  amount,
  onAmountChange,
  showNumpad,
  onToggleNumpad,
  currency,
  currencies,
  onCurrencyChange,
  label = 'Amount',
}) => {
  const { getVariants, getTransition, prefersReducedMotion } = useAnimations();
  const result = calculateExpression(amount);
  const handleNumpad = (val: string) => {
    if (val === 'back') {
      if (amount.length <= 1) {
        onAmountChange('0');
      } else {
        onAmountChange(amount.slice(0, -1));
      }
    } else if (val === '=') {
      if (result.status !== 'valid') return;
      if (amount !== String(result.value)) onAmountChange(String(result.value));
      if (showNumpad) onToggleNumpad();
    } else if (['+', '-', '*', '/'].includes(val)) {
      // Don't add operator if last char is already an operator
      if (/[+*/-]$/.test(amount)) {
        onAmountChange(amount.slice(0, -1) + val);
      } else if (amount !== '0') {
        onAmountChange(amount + val);
      }
    } else if (val === '.') {
      // Simple decimal logic: allow if the current "number" part doesn't have one
      const parts = amount.split(/[+*/-]/);
      const lastPart = parts[parts.length - 1];
      if (!lastPart.includes('.')) {
        onAmountChange(amount + '.');
      }
    } else {
      onAmountChange(amount === '0' ? val : amount + val);
    }
  };

  // Keep refs stable so the effect closure never goes stale
  const handleNumpadRef = useRef(handleNumpad);
  const onToggleNumpadRef = useRef(onToggleNumpad);
  const showNumpadRef = useRef(showNumpad);
  useEffect(() => {
    handleNumpadRef.current = handleNumpad;
    onToggleNumpadRef.current = onToggleNumpad;
    showNumpadRef.current = showNumpad;
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return; // ⌘1, ⌘−, ⌘R belong to the browser
      const target = e.target as HTMLElement;
      if (target.closest?.('[role=dialog]') || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;

      if (/^[0-9]$/.test(e.key) || e.key === '.') {
        if (!showNumpadRef.current) onToggleNumpadRef.current();
        handleNumpadRef.current(e.key);
        e.preventDefault();
      } else if (showNumpadRef.current) {
        if (e.key === 'Backspace') {
          handleNumpadRef.current('back');
          e.preventDefault();
        } else if (e.key === 'Enter' || e.key === '=') {
          // Enter on a focused category, account or Save presses it. On the amount or a keypad key it means Done.
          if (e.key === 'Enter' && target.closest?.('button, a') && !target.closest('[data-keypad]')) return;
          handleNumpadRef.current('=');
          e.preventDefault();
        } else if (['+', '-', '*', '/'].includes(e.key)) {
          handleNumpadRef.current(e.key);
          e.preventDefault();
        } else if (e.key === 'Escape') {
          onToggleNumpadRef.current();
          e.preventDefault();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const symbol = formatCurrency(0, currency).replace(/[\d.,\s-]/g, '');
  const isExpr = /[0-9.][+*/-][0-9.]/.test(amount);
  const shown = amount.replace(/\*/g, '×').replace(/\//g, '÷');
  const keys: { k: string; label: React.ReactNode; op?: boolean; aria?: string }[] = [
    { k: '7', label: '7' }, { k: '8', label: '8' }, { k: '9', label: '9' }, { k: '/', label: <Divide size={20} />, op: true, aria: 'Divide' },
    { k: '4', label: '4' }, { k: '5', label: '5' }, { k: '6', label: '6' }, { k: '*', label: <X size={20} />, op: true, aria: 'Multiply' },
    { k: '1', label: '1' }, { k: '2', label: '2' }, { k: '3', label: '3' }, { k: '-', label: <Minus size={20} />, op: true, aria: 'Minus' },
    { k: '.', label: '.' }, { k: '0', label: '0' }, { k: 'back', label: <Delete size={20} />, op: true, aria: 'Backspace' }, { k: '+', label: <Plus size={20} />, op: true, aria: 'Plus' },
  ];

  return (
    <div className="space-y-2.5">
      <div className="w-full bg-white dark:bg-zinc-900 border-2 border-black shadow-neo-sm overflow-hidden">
        {currencies && currencies.length > 1 && onCurrencyChange && (
          <div className="flex items-center justify-between px-4 pt-2.5 pb-1">
            <span className="text-xs font-bold uppercase tracking-widest text-gray-600 dark:text-zinc-400">{label}</span>
            <div className="flex border-2 border-black bg-neo-bg dark:bg-zinc-950 text-xs font-black relative" role="group" aria-label="Currency">
              {currencies.map((c, idx) => {
                const active = currency === c;
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onCurrencyChange(c)}
                    className={`relative px-3 py-2 select-none transition-colors duration-150 ${idx < currencies.length - 1 ? 'border-r-2 border-black' : ''} ${
                      active ? 'text-black' : 'text-gray-600 dark:text-zinc-300 hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="entry-currency-plate"
                        className="absolute inset-0 bg-neo-yellow"
                        transition={getTransition(springs.plate)}
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">{c}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <button
          type="button"
          data-keypad
          onClick={onToggleNumpad}
          aria-label={showNumpad ? 'Hide keypad' : 'Show keypad'}
          className={`w-full flex flex-col items-center justify-center hover:bg-neo-yellow/10 dark:hover:bg-zinc-800/40 transition-colors ${currencies && currencies.length > 1 ? 'pt-1.5 pb-4' : 'py-4'}`}
        >
          {!(currencies && currencies.length > 1) && (
            <span className="text-xs font-bold uppercase tracking-widest text-gray-600 dark:text-zinc-400">{label}</span>
          )}
          <motion.span
            key={amount}
            initial={prefersReducedMotion ? false : { scale: 1.03 }}
            animate={{ scale: 1 }}
            transition={{ duration: 0.12 }}
            className="mt-1 flex items-baseline justify-center gap-1.5 px-4 break-all text-black dark:text-zinc-100"
          >
            <span className="text-2xl font-bold text-gray-600 dark:text-zinc-400">{symbol}</span>
            <span className="text-5xl font-black tracking-tight tabular-nums">{shown}</span>
          </motion.span>
          {isExpr && result.status === 'valid' && (
            <span className="mt-1 text-sm font-bold text-gray-600 dark:text-zinc-400 tabular-nums">= {formatCurrency(result.value, currency)}</span>
          )}
        </button>
      </div>

      <AnimatePresence initial={false}>
        {showNumpad && (
          <motion.div
            key="amount-numpad"
            variants={getVariants(collapsiblePanel)}
            initial="hidden"
            animate="visible"
            exit="hidden"
            className="overflow-hidden"
          >
            <div data-keypad className="grid grid-cols-4 gap-2 pt-0.5 pb-1 pr-1">
              {keys.map(({ k, label, op, aria }) => (
                <button
                  key={k}
                  type="button"
                  aria-label={aria}
                  onClick={() => handleNumpad(k)}
                  className={`h-11 border-2 border-black grid place-items-center text-xl font-bold text-black dark:text-zinc-100 shadow-neo-sm neo-key select-none ${
                    op ? 'bg-neo-bg dark:bg-zinc-800 hover:bg-neo-yellow/25 dark:hover:bg-zinc-700' : 'bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800'
                  }`}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => handleNumpad('=')}
                className="col-span-4 h-11 border-2 border-black bg-neo-yellow hover:bg-[#f5c518] text-black font-black uppercase tracking-widest shadow-neo-sm neo-key select-none"
              >
                {isExpr ? '= Done' : 'Done'}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

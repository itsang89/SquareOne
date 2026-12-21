import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useToast, ToastType } from './ToastContext';
import { X, CheckCircle, AlertCircle, Info } from 'lucide-react';
import { springs } from '../utils/animations';
import { useAnimations } from '../hooks/useAnimations';

const ToastIcon = ({ type }: { type: ToastType }) => {
  switch (type) {
    case 'success': return <CheckCircle size={20} strokeWidth={2.5} />;
    case 'error': return <AlertCircle size={20} strokeWidth={2.5} />;
    case 'info': return <Info size={20} strokeWidth={2.5} />;
  }
};

const ToastColor = (type: ToastType) => {
  switch (type) {
    case 'success': return 'bg-neo-green text-black';
    case 'error': return 'bg-neo-red text-black';
    case 'info': return 'bg-neo-blue text-black';
  }
};

export const ToastContainer: React.FC = () => {
  const { toasts, remove, shorten } = useToast();
  const { pathname } = useLocation();
  const { prefersReducedMotion, getTransition } = useAnimations();

  // Toasts from the previous screen get a short life after navigation (long enough to read "Saved").
  useEffect(() => { shorten(1500); }, [pathname, shorten]);

  return (
    <div
      className="fixed bottom-28 right-4 left-4 sm:left-auto z-[9999] flex flex-col gap-2.5 sm:w-full sm:max-w-[330px] pointer-events-none"
      aria-live="polite"
    >
      <AnimatePresence mode="popLayout">
        {toasts.map((toast) => {
          const remainingSec = Math.max(0.05, (toast.duration ?? 5000) / 1000);
          return (
            <motion.div
              key={toast.id}
              layout
              role={toast.type === 'error' ? 'alert' : 'status'}
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: 40, scale: 0.96 }}
              transition={getTransition(springs.gentle)}
              drag={prefersReducedMotion ? false : 'x'}
              dragConstraints={{ left: 0, right: 160 }}
              dragElastic={0.15}
              onDragEnd={(_, info) => {
                if (info.offset.x > 65 || info.velocity.x > 300) remove(toast.id);
              }}
              className={`pointer-events-auto relative overflow-hidden border-2 border-black shadow-neo p-3.5 ${ToastColor(toast.type)} flex gap-3 items-start cursor-grab active:cursor-grabbing`}
            >
              <div className="mt-0.5 shrink-0">
                <ToastIcon type={toast.type} />
              </div>
              <div className="flex-1 min-w-0">
                <h4 className="font-black uppercase text-xs tracking-wider">{toast.title}</h4>
                {toast.description && (
                  <p className="text-xs mt-0.5 font-semibold">{toast.description}</p>
                )}
              </div>
              {toast.action && (
                <button
                  onClick={() => { toast.action!.onClick(); remove(toast.id); }}
                  className="self-center border-2 border-black bg-white text-black px-2.5 py-1 text-xs font-black uppercase shadow-neo-sm neo-press-sm shrink-0"
                >
                  {toast.action.label}
                </button>
              )}
              <button
                onClick={() => remove(toast.id)}
                aria-label="Dismiss"
                className="hover:bg-black/10 p-1.5 -mr-1.5 -mt-1.5 transition-colors shrink-0"
              >
                <X size={16} strokeWidth={2.5} />
              </button>
              {!prefersReducedMotion && (
                <motion.span
                  key={`${toast.id}-${toast.expiresAt ?? 0}`}
                  aria-hidden="true"
                  className="absolute bottom-0 left-0 right-0 h-[3px] bg-black/25 origin-left"
                  initial={{ scaleX: 1 }}
                  animate={{ scaleX: 0 }}
                  transition={{ duration: remainingSec, ease: 'linear' }}
                />
              )}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};

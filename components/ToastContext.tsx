import React, { createContext, useContext, useState, useCallback, useRef } from 'react';

export type ToastType = 'success' | 'error' | 'info';

export interface Toast {
  id: string;
  title: string;
  description?: string;
  type: ToastType;
  action?: { label: string; onClick: () => void }; // toasts with an action keep their full life across navigation
  duration?: number; // ms, default 5000
  /** Timestamp (ms) when this toast is scheduled to auto-dismiss. Updated by shorten(). */
  expiresAt?: number;
}

interface ToastContextType {
  toasts: Toast[];
  show: (toast: Omit<Toast, 'id'>) => void;
  clearActions: () => void;
  shorten: (ms: number) => void; // cut every plain toast's remaining life to at most ms, once
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  remove: (id: string) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);

  // Per-toast expiry: id -> { timer, expiresAt }.
  const timers = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; expiresAt: number; fixed?: boolean }>());

  const remove = useCallback((id: string) => {
    clearTimeout(timers.current.get(id)?.timer);
    timers.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const schedule = useCallback((id: string, ms: number, fixed?: boolean) => {
    clearTimeout(timers.current.get(id)?.timer);
    const expiresAt = Date.now() + ms;
    timers.current.set(id, { timer: setTimeout(() => remove(id), ms), expiresAt, fixed });
    return expiresAt;
  }, [remove]);

  const show = useCallback((toast: Omit<Toast, 'id'>) => {
    const id = Math.random().toString(36).substring(2, 9);
    const ms = toast.duration ?? 5000;
    const expiresAt = schedule(id, ms, !!toast.action);
    setToasts((prev) => [...prev, { ...toast, id, duration: ms, expiresAt }]);
  }, [schedule]);

  const clearActions = useCallback(() => {
    for (const [id, { fixed }] of timers.current) {
      if (fixed) remove(id);
    }
  }, [remove]);

  const shorten = useCallback((ms: number) => {
    const updated = new Map<string, number>();
    for (const [id, { expiresAt, fixed }] of timers.current) {
      if (!fixed && expiresAt - Date.now() > ms) {
        updated.set(id, schedule(id, ms));
      }
    }
    if (updated.size > 0) {
      setToasts((prev) =>
        prev.map((t) => (updated.has(t.id) ? { ...t, duration: ms, expiresAt: updated.get(t.id) } : t))
      );
    }
  }, [schedule]);

  const success = useCallback((title: string, description?: string) => {
    show({ title, description, type: 'success' });
  }, [show]);

  const error = useCallback((title: string, description?: string) => {
    show({ title, description, type: 'error' });
  }, [show]);

  return (
    <ToastContext.Provider value={{ toasts, show, clearActions, shorten, success, error, remove }}>
      {children}
    </ToastContext.Provider>
  );
};

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}

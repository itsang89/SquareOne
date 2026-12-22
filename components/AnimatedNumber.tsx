import { useLayoutEffect, useRef } from 'react';
import { useReducedMotion } from '../hooks/useAnimations';

interface AnimatedNumberProps {
  value: number;
  duration?: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  signed?: boolean;
  className?: string;
}

const numFmtCache = new Map<number, Intl.NumberFormat>();
function formatNum(value: number, decimals: number, prefix: string, suffix: string, signed: boolean): string {
  let fmt = numFmtCache.get(decimals);
  if (!fmt) {
    fmt = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    numFmtCache.set(decimals, fmt);
  }
  const isNeg = value < -0.0001;
  const sign = isNeg ? '-' : signed && value > 0.0001 ? '+' : '';
  return `${sign}${prefix}${fmt.format(Math.abs(value))}${suffix}`;
}

function easeOutExpo(t: number): number {
  return t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

/**
 * Component that animates number changes with crisp exponential counting.
 * Owns span.textContent exclusively inside useLayoutEffect + rAF so React never
 * flashes the target value for 1 frame or re-renders during animation.
 */
export function AnimatedNumber({
  value,
  duration = 420,
  decimals = 2,
  prefix = '',
  suffix = '',
  signed = false,
  className = '',
}: AnimatedNumberProps) {
  const prefersReducedMotion = useReducedMotion();
  const spanRef = useRef<HTMLSpanElement>(null);
  const initializedRef = useRef(false);
  const currentRef = useRef(value);
  const rafRef = useRef<number | undefined>(undefined);

  useLayoutEffect(() => {
    const el = spanRef.current;
    if (!el) return;

    if (rafRef.current !== undefined) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = undefined;
    }

    if (!initializedRef.current || prefersReducedMotion || currentRef.current === value) {
      initializedRef.current = true;
      currentRef.current = value;
      el.textContent = formatNum(value, decimals, prefix, suffix, signed);
      return;
    }

    const startValue = currentRef.current;
    const change = value - startValue;
    const startTime = performance.now();

    const animate = (now: number) => {
      const progress = Math.min((now - startTime) / duration, 1);
      const next = progress < 1 ? startValue + change * easeOutExpo(progress) : value;
      currentRef.current = next;
      el.textContent = formatNum(next, decimals, prefix, suffix, signed);
      if (progress < 1) {
        rafRef.current = requestAnimationFrame(animate);
      } else {
        rafRef.current = undefined;
      }
    };

    rafRef.current = requestAnimationFrame(animate);
    return () => {
      if (rafRef.current !== undefined) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = undefined;
      }
    };
  }, [value, duration, decimals, prefix, suffix, signed, prefersReducedMotion]);

  return <span ref={spanRef} className={`tabular-nums ${className}`} />;
}

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from './useAnimations';

interface UseNumberCounterOptions {
  duration?: number; // Duration in ms
  easing?: (t: number) => number; // Easing function
}

/**
 * Hook to smoothly interpolate numeric values from current displayed value to targetValue.
 * Interruptible: rapid target changes continue smoothly from the current rendered value.
 */
export function useNumberCounter(
  targetValue: number,
  options: UseNumberCounterOptions = {}
) {
  const { duration = 420, easing = easeOutExpo } = options;
  const prefersReducedMotion = useReducedMotion();
  const [displayValue, setDisplayValue] = useState(targetValue);
  const animationRef = useRef<number | undefined>(undefined);
  const currentValueRef = useRef(targetValue);

  useEffect(() => {
    if (prefersReducedMotion) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDisplayValue(targetValue);
      currentValueRef.current = targetValue;
      return;
    }

    if (currentValueRef.current === targetValue) {
      return;
    }

    const startValue = currentValueRef.current;
    const change = targetValue - startValue;
    const startTime = performance.now();

    const animate = (currentTime: number) => {
      const elapsed = currentTime - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const easedProgress = easing(progress);

      const currentValue = progress < 1 ? startValue + change * easedProgress : targetValue;
      currentValueRef.current = currentValue;
      setDisplayValue(currentValue);

      if (progress < 1) {
        animationRef.current = requestAnimationFrame(animate);
      }
    };

    animationRef.current = requestAnimationFrame(animate);

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [targetValue, duration, easing, prefersReducedMotion]);

  return displayValue;
}

// Confident exponential deceleration matching EASE_OUT_EXPO
function easeOutExpo(t: number): number {
  return t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

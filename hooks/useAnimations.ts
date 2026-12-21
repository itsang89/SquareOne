import { useSyncExternalStore } from 'react';
import { TargetAndTransition, Transition, Variant, Variants } from 'framer-motion';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function subscribeToReducedMotion(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const mql = window.matchMedia(REDUCED_MOTION_QUERY);
  mql.addEventListener('change', callback);
  return () => mql.removeEventListener('change', callback);
}

function readReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/**
 * Hook to detect if user prefers reduced motion
 * Returns true if reduced motion is preferred
 */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeToReducedMotion, readReducedMotion, () => false);
}

const INSTANT_TRANSITION: Transition = { duration: 0 };

function neutralizeTarget(target: TargetAndTransition): TargetAndTransition {
  const next: Record<string, unknown> = { ...target, transition: INSTANT_TRANSITION };
  if ('x' in next) next.x = 0;
  if ('y' in next) next.y = 0;
  if ('rotate' in next) next.rotate = 0;
  if ('scale' in next) next.scale = 1;
  return next as TargetAndTransition;
}

/**
 * Hook that returns animation variants or instant transitions based on reduced motion preference
 */
export function useAnimations() {
  const prefersReducedMotion = useReducedMotion();

  // Helper to modify variants (both object and function variants) for reduced motion
  const getVariants = (variants: Variants): Variants => {
    if (!prefersReducedMotion) return variants;

    const reducedVariants: Variants = {};
    Object.keys(variants).forEach((key) => {
      const value: Variant = variants[key];
      if (typeof value === 'function') {
        reducedVariants[key] = (...args) => {
          const resolved = value(...args);
          return resolved && typeof resolved === 'object' ? neutralizeTarget(resolved) : resolved;
        };
      } else if (value && typeof value === 'object') {
        reducedVariants[key] = neutralizeTarget(value);
      } else {
        reducedVariants[key] = value;
      }
    });
    return reducedVariants;
  };

  // Helper to get transition with reduced motion support
  const getTransition = (transition?: Transition): Transition => {
    return prefersReducedMotion ? INSTANT_TRANSITION : (transition || {});
  };

  return {
    prefersReducedMotion,
    getVariants,
    getTransition,
    instantTransition: INSTANT_TRANSITION,
  };
}

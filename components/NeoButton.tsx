import React from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import { NeoColorVariant } from '../types/components';
import { LoadingSpinner } from './LoadingSpinner';
import { springs } from '../utils/animations';
import { useAnimations } from '../hooks/useAnimations';

interface NeoButtonProps extends Omit<HTMLMotionProps<'button'>, 'ref'> {
  variant?: NeoColorVariant;
  fullWidth?: boolean;
  isLoading?: boolean;
}

export const NeoButton: React.FC<NeoButtonProps> = ({
  children,
  className = '',
  variant = 'primary',
  fullWidth = false,
  isLoading = false,
  disabled,
  ...props
}) => {
  const { getTransition, prefersReducedMotion } = useAnimations();
  const isDisabled = Boolean(disabled || isLoading);
  const isGhost = variant === 'ghost';

  const baseStyle =
    'border-2 border-black font-bold uppercase tracking-wider transition-colors duration-150 disabled:!bg-gray-200 disabled:!text-gray-600 dark:disabled:!bg-zinc-700 dark:disabled:!text-zinc-300 dark:disabled:!border-zinc-500 disabled:!shadow-none disabled:cursor-not-allowed flex items-center justify-center gap-2 select-none';

  const variants = {
    primary: 'bg-neo-yellow hover:bg-[#f5c518] shadow-neo text-black',
    secondary: 'bg-neo-yellow hover:bg-yellow-400 shadow-neo text-black',
    accent: 'bg-neo-purple hover:bg-purple-300 shadow-neo text-black',
    neutral: 'bg-white dark:bg-zinc-800 hover:bg-gray-50 dark:hover:bg-zinc-700 shadow-neo text-black dark:text-zinc-100',
    ghost: 'bg-transparent border-none shadow-none hover:bg-black/5 dark:hover:bg-white/5 dark:text-zinc-100',
  };

  const widthClass = fullWidth ? 'w-full' : '';

  return (
    <motion.button
      className={`${baseStyle} ${variants[variant]} ${widthClass} py-3 px-6 ${className}`}
      disabled={isDisabled}
      whileHover={
        isDisabled || prefersReducedMotion
          ? undefined
          : isGhost
            ? { scale: 1.01, transition: getTransition(springs.snappy) }
            : {
                x: -1,
                y: -1,
                boxShadow: '5px 5px 0px 0px var(--neo-shadow)',
                transition: getTransition(springs.snappy),
              }
      }
      whileTap={
        isDisabled || prefersReducedMotion
          ? undefined
          : isGhost
            ? { scale: 0.98, transition: getTransition(springs.snappy) }
            : {
                x: 3,
                y: 3,
                boxShadow: '1px 1px 0px 0px var(--neo-shadow)',
                transition: getTransition(springs.snappy),
              }
      }
      {...props}
    >
      {isLoading && <LoadingSpinner size="sm" />}
      {children as React.ReactNode}
    </motion.button>
  );
};

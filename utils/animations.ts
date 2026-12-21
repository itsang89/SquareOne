import { Variants, Transition } from 'framer-motion';

// Confident exponential deceleration for neo-brutalist mechanical arrivals
export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

// Calibrated mechanical spring configurations (taut, crisp, zero rubbery sluggishness)
export const springs = {
  snappy: {
    type: 'spring' as const,
    stiffness: 520,
    damping: 35,
    mass: 0.7,
  },
  plate: {
    type: 'spring' as const,
    stiffness: 480,
    damping: 36,
    mass: 0.78,
  },
  gentle: {
    type: 'spring' as const,
    stiffness: 380,
    damping: 32,
    mass: 0.85,
  },
  bouncy: {
    type: 'spring' as const,
    stiffness: 430,
    damping: 28,
    mass: 0.82,
  },
  elastic: {
    type: 'spring' as const,
    stiffness: 380,
    damping: 24,
    mass: 0.88,
  },
} satisfies Record<string, Transition>;

// Route / screen transition — crisp 180ms arrival, fast 110ms exit
export const pageTransition: Variants = {
  initial: { opacity: 0, y: 8 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.2, ease: EASE_OUT_EXPO },
  },
  exit: {
    opacity: 0,
    y: -4,
    transition: { duration: 0.11, ease: 'easeIn' },
  },
};

// Smooth accordion / drawer disclosure
export const collapsiblePanel: Variants = {
  hidden: {
    opacity: 0,
    height: 0,
    transition: { duration: 0.18, ease: EASE_OUT_EXPO },
  },
  visible: {
    opacity: 1,
    height: 'auto',
    transition: { duration: 0.24, ease: EASE_OUT_EXPO },
  },
};

// Directional content switch (e.g. week/month navigation, chart tabs)
export const directionalSlide: Variants = {
  initial: (dir: number = 1) => ({
    opacity: 0,
    x: dir * 16,
  }),
  animate: {
    opacity: 1,
    x: 0,
    transition: { duration: 0.2, ease: EASE_OUT_EXPO },
  },
  exit: (dir: number = 1) => ({
    opacity: 0,
    x: dir * -12,
    transition: { duration: 0.11, ease: 'easeIn' },
  }),
};

// Fade animations
export const fadeInDown: Variants = {
  hidden: { opacity: 0, y: -10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.18, ease: EASE_OUT_EXPO },
  },
};

export const fadeIn: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.18, ease: EASE_OUT_EXPO },
  },
};

// Slide animations
export const slideInLeft: Variants = {
  hidden: { opacity: 0, x: -24 },
  visible: {
    opacity: 1,
    x: 0,
    transition: { duration: 0.22, ease: EASE_OUT_EXPO },
  },
};

export const slideInRight: Variants = {
  hidden: { opacity: 0, x: 24 },
  visible: {
    opacity: 1,
    x: 0,
    transition: { duration: 0.22, ease: EASE_OUT_EXPO },
  },
};

// Scale animations
export const bounceIn: Variants = {
  hidden: { opacity: 0, scale: 0.94 },
  visible: {
    opacity: 1,
    scale: 1,
    transition: springs.gentle,
  },
};

// Shake animation (for validation errors)
export const shakeX: Variants = {
  shake: {
    x: [-8, 8, -6, 6, -3, 3, 0],
    transition: {
      type: 'keyframes',
      duration: 0.36,
    },
  },
};

// Container for staggered lists — capped and snappy so users never wait
export const staggerContainer: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.035,
      delayChildren: 0.02,
    },
  },
};

// Individual staggered item
export const staggerItem: Variants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.22, ease: EASE_OUT_EXPO },
  },
};

// Modal animations — crisp mechanical snap
export const modalBackdrop: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.16, ease: 'easeOut' },
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.12, ease: 'easeIn' },
  },
};

export const modalContent: Variants = {
  hidden: { opacity: 0, scale: 0.95, y: 14 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: springs.gentle,
  },
  exit: {
    opacity: 0,
    scale: 0.96,
    y: 8,
    transition: { duration: 0.12, ease: 'easeIn' },
  },
};

// Theme icon animations
export const moonRotate: Variants = {
  active: {
    rotate: [0, -12, 10, -4, 0],
    transition: {
      type: 'keyframes',
      duration: 0.45,
      ease: 'easeInOut',
    },
  },
  inactive: { rotate: 0 },
};

export const sunRotateScale: Variants = {
  active: {
    rotate: [0, 90],
    scale: [1, 1.18, 1],
    transition: {
      type: 'keyframes',
      duration: 0.45,
      times: [0, 0.5, 1],
      ease: 'easeInOut',
    },
  },
  inactive: { rotate: 0, scale: 1 },
};

export const monitorPulse: Variants = {
  active: {
    scale: [1, 1.1, 1],
    transition: {
      type: 'keyframes',
      duration: 0.4,
      ease: 'easeInOut',
    },
  },
  inactive: { scale: 1 },
};

// Loading spinner
export const spinner = {
  animate: {
    rotate: 360,
    transition: {
      duration: 0.85,
      repeat: Infinity,
      ease: 'linear' as const,
    },
  },
};

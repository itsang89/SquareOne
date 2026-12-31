import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AmountInput } from '../components/AddEntry/AmountInput';

// Run the component without a renderer: effects run at once, so its window key listener is live.
const cleanups = vi.hoisted((): (() => void)[] => []);
vi.mock('react', async (importOriginal) => {
  const hooks = {
    useRef: <T,>(current: T) => ({ current }),
    useEffect: (effect: () => void | (() => void)) => {
      const cleanup = effect();
      if (cleanup) cleanups.push(cleanup);
    },
  };
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, ...hooks, default: { ...actual, ...hooks } };
});
vi.mock('../hooks/useAnimations', () => ({
  useAnimations: () => ({ getVariants: () => ({}), getTransition: () => ({}), prefersReducedMotion: true }),
}));

/** An element that is, or sits inside, something matching each of `matches`. */
const element = (tagName: string, ...matches: string[]) => {
  const el = {
    tagName,
    closest: (selector: string) => (selector.split(',').some((s) => matches.includes(s.trim())) ? el : null),
  };
  return el;
};

const pressEnter = (target: object) => {
  const onToggleNumpad = vi.fn();
  AmountInput({ amount: '12', onAmountChange: vi.fn(), showNumpad: true, onToggleNumpad, currency: 'HKD' });
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Enter' });
  Object.defineProperty(event, 'target', { value: target });
  for (const listener of listeners) listener(event);
  return { closedKeypad: onToggleNumpad.mock.calls.length > 0, nativeClick: !event.defaultPrevented };
};

let listeners: ((e: Event) => void)[] = [];
beforeEach(() => {
  listeners = [];
  vi.stubGlobal('window', {
    addEventListener: (_: string, fn: (e: Event) => void) => listeners.push(fn),
    removeEventListener: () => {},
  });
});
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.unstubAllGlobals();
});

it('Enter on a focused button or link (category, Save, + Trip) activates it while the keypad is open', () => {
  expect(pressEnter(element('BUTTON', 'button'))).toEqual({ closedKeypad: false, nativeClick: true });
  expect(pressEnter(element('A', 'a'))).toEqual({ closedKeypad: false, nativeClick: true });
});

it('Enter still means Done on the page itself, the amount and the keypad keys', () => {
  expect(pressEnter(element('BODY'))).toEqual({ closedKeypad: true, nativeClick: false });
  expect(pressEnter(element('BUTTON', 'button', '[data-keypad]'))).toEqual({ closedKeypad: true, nativeClick: false });
});

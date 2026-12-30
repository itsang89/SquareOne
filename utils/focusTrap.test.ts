import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useFocusTrap } from '../hooks/useFocusTrap';

// Run the hook without a renderer: effects run at once, and their cleanups are collected to close a dialog.
const cleanups = vi.hoisted((): (() => void)[] => []);
vi.mock('react', () => ({
  useRef: <T,>(current: T) => ({ current }),
  useEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  },
}));

const useOpenDialog = () => {
  const onClose = vi.fn();
  useFocusTrap({ current: null }, true, onClose);
  return { onClose, close: cleanups[cleanups.length - 1] };
};
const pressEscape = () => document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));

beforeEach(() => vi.stubGlobal('document', Object.assign(new EventTarget(), { activeElement: null })));
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.unstubAllGlobals();
});

it('Escape closes only the top dialog, e.g. search opened over a half-filled form', () => {
  const form = useOpenDialog();
  const search = useOpenDialog();

  pressEscape();
  expect(search.onClose).toHaveBeenCalledTimes(1);
  expect(form.onClose).not.toHaveBeenCalled();

  search.close();
  pressEscape();
  expect(form.onClose).toHaveBeenCalledTimes(1);
});

it('a dialog closed from underneath leaves the top one working', () => {
  const form = useOpenDialog();
  const search = useOpenDialog();
  form.close();
  pressEscape();
  expect(search.onClose).toHaveBeenCalledTimes(1);
  expect(form.onClose).not.toHaveBeenCalled();
});

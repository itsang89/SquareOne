import { describe, expect, it } from 'vitest';
import { formatPeriod, parsePeriod } from './chartParams';

const now = new Date(2026, 11, 21);

describe('parsePeriod', () => {
  it('round-trips months and years', () => {
    expect(parsePeriod(formatPeriod(2026, 0), now)).toEqual({ year: 2026, month: 0 });
    expect(parsePeriod(formatPeriod(2025, null), now)).toEqual({ year: 2025, month: null });
  });
  it('falls back to this month for missing, bad or future values', () => {
    for (const p of [null, 'x', '2026-13', '2027', '2027-01']) expect(parsePeriod(p, now)).toEqual({ year: 2026, month: 11 });
  });
});

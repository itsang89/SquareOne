import { describe, expect, it } from 'vitest';
import { categoryStyle, ICONS } from './categoryStyle';

const iconFor = (name: string) => categoryStyle({ name }).Icon;

describe('categoryStyle name defaults', () => {
  it('gives Business the briefcase, not the bus', () => {
    expect(iconFor('Business')).toBe(ICONS.briefcase);
    expect(iconFor('Small business')).toBe(ICONS.briefcase);
  });

  it('does not match a short keyword inside a longer word', () => {
    for (const name of ['Theatre', 'Parents', 'Petrol', 'Training']) expect(iconFor(name), name).toBeUndefined();
  });

  it('still matches the keywords as words', () => {
    for (const name of ['Bus', 'Buses', 'Minibus', 'Bus fare', 'Train', 'Trains']) expect(iconFor(name), name).toBe(ICONS.bus);
    for (const name of ['Eat', 'Eating out', 'Meat']) expect(iconFor(name), name).toBe(ICONS.utensils);
    for (const name of ['Rent', 'Rental']) expect(iconFor(name), name).toBe(ICONS.home);
    for (const name of ['Pet', 'Pets', 'Petcare']) expect(iconFor(name), name).toBe(ICONS.paw);
  });
});

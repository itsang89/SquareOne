import type { Account, Category } from '../types';

export interface ExpensePreset {
  title: string;
  amount: number;
  currency: string;
  accountId: string;
  categoryId: string;
}

export function readPresets(value: unknown): ExpensePreset[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is ExpensePreset =>
    item && typeof item.title === 'string' && item.title.trim().length > 0 && item.title.length <= 60
    && typeof item.amount === 'number' && Number.isFinite(item.amount) && item.amount > 0
    && typeof item.currency === 'string' && typeof item.accountId === 'string' && typeof item.categoryId === 'string');
}

export function presetAvailable(preset: ExpensePreset, accounts: Account[], categories: Category[]) {
  return accounts.some((account) => !account.archived && account.id === preset.accountId && account.currency === preset.currency)
    && categories.some((category) => !category.archived && category.id === preset.categoryId && category.kind === 'expense');
}

export const samePresetName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

import { evaluateExpression, isCompleteNumericExpression } from './calculator';
import type { Account, EntryInput } from '../types';

export function transferProblem(
  accounts: Pick<Account, 'id' | 'currency'>[],
  entry: Pick<EntryInput, 'accountId' | 'toAccountId' | 'currency'>,
): string | null {
  const from = accounts.find((account) => account.id === entry.accountId);
  const to = accounts.find((account) => account.id === entry.toAccountId);
  if (!from || !to || from.id === to.id) return 'Pick two different accounts';
  const currency = entry.currency ?? 'HKD';
  if (from.currency !== currency || to.currency !== currency) return 'Transfers need two accounts in the same currency';
  return null;
}

/**
 * Simple email validation
 */
export function isValidEmail(email: string): boolean {
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return re.test(email);
}

/**
 * Validate transaction amount
 */
export function isValidAmount(amount: string | number): boolean {
  if (typeof amount === 'number') {
    return !isNaN(amount) && amount > 0;
  }

  if (!isCompleteNumericExpression(amount)) return false;
  const evaluated = evaluateExpression(amount);
  const num = parseFloat(evaluated);
  return !isNaN(num) && num > 0;
}

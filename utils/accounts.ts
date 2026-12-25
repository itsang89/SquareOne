import type { Entry, Subscription } from '../types';

/**
 * True if any entry references this account as source or transfer destination.
 */
export function hasAccountReference(
  accountId: string,
  entries: readonly Pick<Entry, 'accountId' | 'toAccountId'>[],
): boolean {
  return entries.some((e) => e.accountId === accountId || e.toAccountId === accountId);
}

/**
 * Return a readable reason why an account cannot be deleted, or null if deletion is allowed.
 * Mirrors the database rules:
 * 1. Active subscriptions pointing to the account block both delete and archive.
 * 2. Synced entries referencing the account (as accountId or toAccountId) block delete (FK restrict).
 * 3. Pending offline entries referencing the account block delete until synced or removed.
 * Paused subscriptions do not block delete (their account_id is set to null on delete).
 */
export function accountDeleteBlockReason(
  accountId: string,
  entries: readonly Pick<Entry, 'accountId' | 'toAccountId' | 'pending'>[],
  subscriptions: readonly Pick<Subscription, 'accountId' | 'active'>[],
): string | null {
  const activeSubs = subscriptions.filter((s) => s.active && s.accountId === accountId).length;
  if (activeSubs > 0) {
    return activeSubs === 1
      ? 'An active subscription uses this account. Pause or move it first.'
      : `${activeSubs} active subscriptions use this account. Pause or move them first.`;
  }

  const matching = entries.filter((e) => e.accountId === accountId || e.toAccountId === accountId);
  if (matching.length > 0) {
    const syncedCount = matching.filter((e) => !e.pending).length;
    if (syncedCount > 0) {
      return matching.length === 1
        ? 'This account has 1 entry. Archive it instead.'
        : `This account has ${matching.length} entries. Archive it instead.`;
    }
    return matching.length === 1
      ? 'This account has 1 pending offline entry. Sync or remove it first.'
      : `This account has ${matching.length} pending offline entries. Sync or remove them first.`;
  }

  return null;
}

/**
 * Return a non-blocking notice when deleting an account will detach paused subscriptions, or null.
 */
export function accountDeleteNotice(
  accountId: string,
  subscriptions: readonly Pick<Subscription, 'accountId' | 'active' | 'kind'>[],
): string | null {
  const paused = subscriptions.filter((s) => !s.active && s.accountId === accountId);
  if (paused.length === 0) return null;
  const hasIncome = paused.some((s) => s.kind === 'income');
  const label = paused.length === 1 ? '1 paused subscription uses' : `${paused.length} paused subscriptions use`;
  return hasIncome
    ? `${label} this account and will be detached. Pick a new account before resuming recurring income.`
    : `${label} this account and will be detached.`;
}

/**
 * Return a readable error if activating/saving an income subscription without an account, else null.
 * Mirrors the database trigger `subscriptions_require_income_account`.
 */
export function subscriptionAccountError(
  sub: Pick<Subscription, 'kind' | 'active' | 'accountId'>,
): string | null {
  if (sub.active && sub.kind === 'income' && !sub.accountId) {
    return 'An active income subscription needs an account. Choose an account first.';
  }
  return null;
}

/**
 * Translate Postgres/PostgREST account-delete errors into user-facing messages.
 */
export function formatAccountDeleteError(err: unknown): Error {
  const e = err as { code?: string; message?: string } | null;
  const msg = e?.message ?? '';
  if (
    e?.code === '23503' ||
    /foreign key constraint/i.test(msg) ||
    /entries_(?:to_)?account_id/i.test(msg)
  ) {
    return new Error('This account has entries. Archive it instead.');
  }
  if (err instanceof Error) return err;
  return new Error(msg || 'Failed deleting account');
}

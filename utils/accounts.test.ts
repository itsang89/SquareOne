import { describe, expect, it } from 'vitest';
import {
  accountDeleteBlockReason,
  accountDeleteNotice,
  formatAccountDeleteError,
  hasAccountReference,
  subscriptionAccountError,
} from './accounts';

describe('hasAccountReference', () => {
  it('matches both accountId and toAccountId', () => {
    const entries = [
      { accountId: 'a1', toAccountId: undefined },
      { accountId: 'a2', toAccountId: 'a3' },
    ];
    expect(hasAccountReference('a1', entries)).toBe(true);
    expect(hasAccountReference('a3', entries)).toBe(true);
    expect(hasAccountReference('a4', entries)).toBe(false);
  });
});

describe('accountDeleteBlockReason', () => {
  it('allows deleting an unused account', () => {
    expect(accountDeleteBlockReason('a1', [], [])).toBeNull();
  });

  it('allows deleting an account referenced only by paused subscriptions', () => {
    expect(
      accountDeleteBlockReason('a1', [], [{ accountId: 'a1', active: false }])
    ).toBeNull();
  });

  it('blocks deleting an account with an active subscription', () => {
    expect(
      accountDeleteBlockReason('a1', [], [{ accountId: 'a1', active: true }])
    ).toBe('An active subscription uses this account. Pause or move it first.');
  });

  it('pluralizes multiple active subscriptions and checks them before entries', () => {
    expect(
      accountDeleteBlockReason(
        'a1',
        [{ accountId: 'a1', toAccountId: undefined }],
        [
          { accountId: 'a1', active: true },
          { accountId: 'a1', active: true },
        ],
      )
    ).toBe('2 active subscriptions use this account. Pause or move them first.');
  });

  it('blocks deleting an account referenced by entries (source or transfer destination)', () => {
    expect(
      accountDeleteBlockReason('a1', [{ accountId: 'a1', toAccountId: undefined }], [])
    ).toBe('This account has 1 entry. Archive it instead.');

    expect(
      accountDeleteBlockReason(
        'a1',
        [
          { accountId: 'a1', toAccountId: undefined },
          { accountId: 'a2', toAccountId: 'a1' },
        ],
        [],
      )
    ).toBe('This account has 2 entries. Archive it instead.');
  });

  it('distinguishes pending-only offline entries from synced entries', () => {
    expect(
      accountDeleteBlockReason('a1', [{ accountId: 'a1', toAccountId: undefined, pending: true }], [])
    ).toBe('This account has 1 pending offline entry. Sync or remove it first.');

    expect(
      accountDeleteBlockReason(
        'a1',
        [
          { accountId: 'a1', toAccountId: undefined, pending: true },
          { accountId: 'a2', toAccountId: 'a1', pending: true },
        ],
        [],
      )
    ).toBe('This account has 2 pending offline entries. Sync or remove them first.');

    // Mixed synced + pending still advises archiving since synced history cannot be deleted.
    expect(
      accountDeleteBlockReason(
        'a1',
        [
          { accountId: 'a1', toAccountId: undefined },
          { accountId: 'a1', toAccountId: undefined, pending: true },
        ],
        [],
      )
    ).toBe('This account has 2 entries. Archive it instead.');
  });

  it('ignores entries and subscriptions on other accounts', () => {
    expect(
      accountDeleteBlockReason(
        'a1',
        [{ accountId: 'a2', toAccountId: 'a3' }],
        [{ accountId: 'a2', active: true }],
      )
    ).toBeNull();
  });
});

describe('accountDeleteNotice', () => {
  it('returns null when no paused subscription uses the account', () => {
    expect(accountDeleteNotice('a1', [])).toBeNull();
    expect(accountDeleteNotice('a1', [{ accountId: 'a1', active: true, kind: 'expense' }])).toBeNull();
    expect(accountDeleteNotice('a1', [{ accountId: 'a2', active: false, kind: 'expense' }])).toBeNull();
  });

  it('warns when paused expense subscriptions will be detached', () => {
    expect(
      accountDeleteNotice('a1', [{ accountId: 'a1', active: false, kind: 'expense' }])
    ).toBe('1 paused subscription uses this account and will be detached.');
  });

  it('adds recurring-income guidance when a paused income subscription uses the account', () => {
    expect(
      accountDeleteNotice('a1', [
        { accountId: 'a1', active: false, kind: 'income' },
        { accountId: 'a1', active: false, kind: 'expense' },
      ])
    ).toBe('2 paused subscriptions use this account and will be detached. Pick a new account before resuming recurring income.');
  });
});

describe('formatAccountDeleteError', () => {
  it('maps Postgres foreign key violation code 23503 to a clear message', () => {
    const err = formatAccountDeleteError({
      code: '23503',
      message: 'update or delete on table "accounts" violates foreign key constraint "entries_account_id_user_id_fkey" on table "entries"',
    });
    expect(err.message).toBe('This account has entries. Archive it instead.');
  });

  it('maps foreign key violation message even without a code', () => {
    const err = formatAccountDeleteError(
      new Error('violates foreign key constraint "entries_to_account_id_user_id_fkey"')
    );
    expect(err.message).toBe('This account has entries. Archive it instead.');
  });

  it('preserves readable trigger errors like active subscription check', () => {
    const err = formatAccountDeleteError({
      code: '23514',
      message: 'An active subscription uses this account. Pause or move the subscription first.',
    });
    expect(err.message).toBe('An active subscription uses this account. Pause or move the subscription first.');
  });

  it('falls back cleanly on unknown values', () => {
    expect(formatAccountDeleteError(null).message).toBe('Failed deleting account');
  });
});

describe('subscriptionAccountError', () => {
  it('blocks active income subscriptions with no account', () => {
    expect(subscriptionAccountError({ kind: 'income', active: true, accountId: undefined })).toBe(
      'An active income subscription needs an account. Choose an account first.'
    );
  });

  it('allows paused income, active income with an account, and accountless expense subscriptions', () => {
    expect(subscriptionAccountError({ kind: 'income', active: false, accountId: undefined })).toBeNull();
    expect(subscriptionAccountError({ kind: 'income', active: true, accountId: 'a1' })).toBeNull();
    expect(subscriptionAccountError({ kind: 'expense', active: true, accountId: undefined })).toBeNull();
  });
});

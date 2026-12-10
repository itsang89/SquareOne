export const userId = '00000000-0000-4000-8000-000000000001';
export const demoDate = '2026-12-10T12:00:00+08:00';
export const friendId = 'alex-chan';

export type Row = { id: string; [key: string]: unknown };

export function seed(): Record<string, Row[]> {
  const accounts = [
    { id: 'bank', name: 'Campus Bank', currency: 'HKD' },
    { id: 'octopus', name: 'Octopus', currency: 'HKD' },
    { id: 'wise', name: 'Wise GBP', currency: 'GBP' },
    { id: 'cash', name: 'Cash', currency: 'HKD' },
    { id: 'old', name: 'Old Savings', currency: 'HKD', archived: true },
  ];
  const categories = [
    { id: 'food', name: 'Meals', icon: '🍜', color: '#ffcc80' },
    { id: 'travel', name: 'Transport', icon: '🚇', color: '#a5d8ff' },
    { id: 'groceries', name: 'Groceries', icon: '🥑', color: '#b2f2bb' },
    { id: 'fun', name: 'Entertainment', icon: '🎬', color: '#d0bfff' },
    { id: 'study', name: 'Study', icon: '📚', color: '#ffec99' },
    { id: 'trip', name: 'Exchange prep', icon: '✈️', color: '#ffc9c9' },
    { id: 'health', name: 'Health', icon: '🩹', color: '#99e9f2' },
    { id: 'tutoring', name: 'Tutoring', icon: '💡', color: '#b2f2bb', kind: 'income' },
    { id: 'grant', name: 'Exchange grant', icon: '🎓', color: '#a5d8ff', kind: 'income' },
  ];
  const friends = [
    { id: friendId, name: 'Alex Chan' },
    { id: 'alex-wong', name: 'Alex Wong' },
    { id: 'jules-lau', name: 'Jules Lau' },
  ];
  const entries: Row[] = [];
  const add = (month: number, day: number, title: string, amount: number, fields: Record<string, unknown>) => {
    entries.push({
      id: `seed-${entries.length + 1}`, user_id: userId, title, amount, kind: 'expense',
      occurred_at: new Date(Date.UTC(2026, month - 1, day, 4)).toISOString(),
      currency: 'HKD', fx_rate: 1, account_id: 'bank', entry_shares: [], ...fields,
    });
  };
  const gbp = { account_id: 'wise', currency: 'GBP', fx_rate: 10.14 };
  for (const month of [10, 11, 12]) {
    add(month, 1, 'Tutoring payout', 3200, { kind: 'income', category_id: 'tutoring', subscription_id: 'lessons' });
    add(month, 2, 'Campus canteen lunch', 44 + month, { category_id: 'food', account_id: 'octopus' });
    add(month, 3, 'Octopus top-up', 300, { kind: 'transfer', to_account_id: 'octopus' });
    add(month, 4, 'Music streaming', 68, { category_id: 'fun', subscription_id: 'music' });
    add(month, 5, 'Market groceries', 186 + month * 3, { category_id: 'groceries' });
    add(month, 6, 'MTR to Central', 13.5, { category_id: 'travel', account_id: 'octopus' });
    add(month, 7, 'Course reader', 89, { category_id: 'study', account_id: 'cash' });
    add(month, 8, 'Dinner after class', 268, {
      category_id: 'food', entry_shares: [{ friend_id: friendId, amount: 134 }],
    });
    add(month, 9, 'Coffee and a bun', 38, { category_id: 'food', account_id: 'octopus' });
    if (month === 12) continue;
    add(month, 12, 'Pharmacy', 76, { category_id: 'health' });
    add(month, 15, 'Cinema with Jules', 190, {
      category_id: 'fun', entry_shares: [{ friend_id: 'jules-lau', amount: 95 }],
    });
    add(month, 19, 'Textbook delivery', 210, { category_id: 'study' });
    add(month, 24, 'Bus to campus', 8.2, { category_id: 'travel', account_id: 'octopus' });
    add(month, 28, 'Weekend groceries', 203, { category_id: 'groceries' });
  }
  add(10, 1, 'Exchange grant', 6000, { kind: 'income', category_id: 'grant' });
  add(10, 4, 'Cash withdrawal', 500, { kind: 'transfer', to_account_id: 'cash' });
  add(11, 18, 'Exchange stipend (GBP)', 420, { ...gbp, kind: 'income', category_id: 'grant' });
  add(11, 22, 'Jules paid for cinema', 190, { kind: 'settlement', friend_id: 'jules-lau' });
  add(12, 3, 'Alex covered lunch', 72, { category_id: 'food', friend_id: 'alex-wong', account_id: null });
  add(12, 7, 'Exeter coach ticket', 24.5, { ...gbp, category_id: 'trip', note: 'January arrival' });
  add(12, 9, 'Exeter room reservation', 80, { ...gbp, category_id: 'trip' });
  add(12, 10, 'Alex paid back dinner', 134, { kind: 'settlement', friend_id: friendId });

  const subscriptions = [
    { id: 'music', title: 'Music streaming', amount: 68, category_id: 'fun', next_date: '2027-01-04' },
    { id: 'lessons', title: 'Tutoring payout', kind: 'income', amount: 3200, category_id: 'tutoring', next_date: '2027-01-01' },
    { id: 'sim', title: 'UK mobile plan', amount: 10, ...gbp, category_id: 'trip', next_date: '2027-01-12' },
    { id: 'cloud', title: 'Cloud storage', amount: 58, category_id: 'study', cadence: 'yearly', active: false, next_date: '2027-02-18' },
  ];
  return {
    profiles: [{
      id: userId, name: 'Demo Student', email: 'student@example.test',
      avatar: 'data:image/gif;base64,R0lGODlhAQABAIAAAIK4/wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==',
    }],
    accounts: accounts.map((a, sort) => ({ user_id: userId, archived: false, sort, ...a })),
    categories: categories.map((c, sort) => ({ user_id: userId, archived: false, kind: 'expense', sort, ...c })),
    friends: friends.map((f) => ({ user_id: userId, ...f })),
    entries,
    subscriptions: subscriptions.map((s) => ({
      user_id: userId, kind: 'expense', account_id: 'bank', currency: 'HKD', fx_rate: 1,
      cadence: 'monthly', active: true, ...s,
    })),
  };
}

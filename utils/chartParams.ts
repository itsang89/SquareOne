/** Charts period in the URL: `p=2026` (year) or `p=2026-12` (month). Missing, bad or future values mean now. */
export function parsePeriod(p: string | null, now = new Date()): { year: number; month: number | null } {
  const current = { year: now.getFullYear(), month: now.getMonth() as number | null };
  const match = /^(\d{4})(?:-(0[1-9]|1[0-2]))?$/.exec(p ?? '');
  if (!match) return current;
  const year = Number(match[1]);
  const month = match[2] ? Number(match[2]) - 1 : null;
  if (year > current.year || (year === current.year && month !== null && month > now.getMonth())) return current;
  return { year, month };
}

export const formatPeriod = (year: number, month: number | null): string =>
  month === null ? String(year) : `${year}-${String(month + 1).padStart(2, '0')}`;

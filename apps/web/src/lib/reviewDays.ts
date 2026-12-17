// The scheduler puts today and all overdue cards in bucket zero.
export function forecast(upcoming: number[], days: number) {
  const counts = upcoming.slice(1, days + 1);
  return { counts, total: counts.reduce((sum, n) => sum + n, 0) };
}

// Advance by calendar days, including across daylight saving transitions.
export function reviewDate(todayStartMs: number, offset: number) {
  const date = new Date(todayStartMs);
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return date;
}

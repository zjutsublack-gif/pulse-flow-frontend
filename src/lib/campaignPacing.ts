export function hourlyIntervalMs(rate: number): number {
  return Math.ceil(3_600_000 / Math.max(1, Math.floor(rate) || 1));
}

export function campaignCycleHours(contacts: number, accounts: number, rate: number, customDelay: number): number {
  if (accounts <= 0 || contacts <= 0) return 0;
  const interval = Math.max(hourlyIntervalMs(rate) / accounts, customDelay * 1000);
  return contacts * interval / 3_600_000;
}

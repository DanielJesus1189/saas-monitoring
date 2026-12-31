export const monitorName = 'default';
export const historyPrefix = `${monitorName}-history-`;
export const MAX_MONITOR_NAME_LENGTH = 80;
export const MAX_MONITOR_URL_LENGTH = 2_048;

export function isSeedManagedMonitor(name: string) {
  return name === monitorName || name.startsWith(historyPrefix);
}

export const monitorSettings = {
  intervalSeconds: { label: 'Interval (seconds)', min: 5, max: 86_400, initial: 60 },
  timeoutMs: { label: 'Timeout (ms)', min: 100, max: 10_000, initial: 5_000 },
  failureThreshold: { label: 'Consecutive failures', min: 1, max: 100, initial: 3 },
} as const;

export type MonitorSettings = Record<keyof typeof monitorSettings, number>;

export function parseMonitorSetting(raw: string, { min, max }: { min: number; max: number }) {
  if (!/^\d+$/.test(raw)) return;
  const value = Number(raw);
  if (Number.isInteger(value) && value >= min && value <= max) return value;
}

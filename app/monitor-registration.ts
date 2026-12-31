import { MAX_MONITOR_URL_LENGTH } from '../src/monitor.ts';

export function parseMonitorUrl(value: string) {
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || authority.includes('@') || value.length > MAX_MONITOR_URL_LENGTH ||
      /[\s\p{Cc}\\#]|%(?![\da-f]{2})/iu.test(value)) return;
  const url = URL.parse(value);
  if (url && url.href.length <= MAX_MONITOR_URL_LENGTH) return url;
}

export function configuredMonitorOrigins(value: string | undefined) {
  if (!value) return;
  const origins = new Set<string>();
  for (const entry of value.split(',')) {
    const origin = entry.trim();
    if (!/^https?:\/\/[^/?#]+\/?$/i.test(origin)) return;
    const url = parseMonitorUrl(origin);
    if (!url) return;
    origins.add(url.origin);
  }
  return origins;
}

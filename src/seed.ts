import { PrismaClient } from '@prisma/client';
import { historyPrefix, monitorName, monitorSettings, parseMonitorSetting } from './monitor.ts';
import { defaultTenantSlug as tenantSlug } from './tenant.ts';

function readSetting(name: string, { min, max }: { min: number; max: number }): number | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return;
  const value = parseMonitorSetting(raw, { min, max });
  if (value === undefined) {
    throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  }
  return value;
}

const settings = {
  intervalSeconds: readSetting('MONITOR_INTERVAL_SECONDS', monitorSettings.intervalSeconds),
  timeoutMs: readSetting('MONITOR_TIMEOUT_MS', monitorSettings.timeoutMs),
  failureThreshold: readSetting('MONITOR_FAILURE_THRESHOLD', monitorSettings.failureThreshold),
};

const configuredUrl = process.env.MONITOR_URL;
if (!configuredUrl) {
  throw new Error('Set MONITOR_URL to a trusted server-configured target.');
}

const url = new URL(configuredUrl);
if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
  throw new Error('MONITOR_URL must be an HTTP(S) URL without credentials.');
}

const db = new PrismaClient();
try {
  await db.$transaction(async (tx) => {
    // Serialize seeds even when the default monitor has not been created yet.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(615309, 1)`;
    const current = await tx.monitor.findUnique({ where: { tenantSlug_name: { tenantSlug, name: monitorName } } });
    if (current?.url === url.href) {
      await tx.monitor.update({ where: { id: current.id }, data: settings });
      return;
    }

    const previous = await tx.monitor.findFirst({
      where: { tenantSlug, url: url.href, name: { startsWith: historyPrefix } },
    });
    if (current) {
      await tx.monitor.update({
        where: { id: current.id },
        data: { name: `${historyPrefix}${current.id}`, enabled: false },
      });
    }

    if (previous) {
      await tx.monitor.update({
        where: { id: previous.id },
        data: { name: monitorName, enabled: true, nextCheckAt: new Date(), ...settings },
      });
    } else {
      await tx.monitor.create({ data: { tenantSlug, name: monitorName, url: url.href, ...settings } });
    }
  }, { timeout: 15_000 });
} finally {
  await db.$disconnect();
}

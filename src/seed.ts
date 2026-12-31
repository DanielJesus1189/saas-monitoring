import { PrismaClient } from '@prisma/client';
import { historyPrefix, monitorName } from './monitor.ts';

function readSetting(name: string, min: number, max: number): number | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  }
  return value;
}

const settings = {
  intervalSeconds: readSetting('MONITOR_INTERVAL_SECONDS', 5, 86_400),
  timeoutMs: readSetting('MONITOR_TIMEOUT_MS', 100, 10_000),
  failureThreshold: readSetting('MONITOR_FAILURE_THRESHOLD', 1, 100),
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
    const current = await tx.monitor.findUnique({ where: { name: monitorName } });
    if (current?.url === url.href) {
      await tx.monitor.update({ where: { id: current.id }, data: settings });
      return;
    }

    const previous = await tx.monitor.findFirst({
      where: { url: url.href, name: { startsWith: historyPrefix } },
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
      await tx.monitor.create({ data: { name: monitorName, url: url.href, ...settings } });
    }
  }, { timeout: 15_000 });
} finally {
  await db.$disconnect();
}

import { PrismaClient } from '@prisma/client';
import { monitorName } from './monitor.ts';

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
  await db.monitor.upsert({
    where: { name: monitorName },
    create: { name: monitorName, url: url.href },
    update: { url: url.href },
  });
} finally {
  await db.$disconnect();
}

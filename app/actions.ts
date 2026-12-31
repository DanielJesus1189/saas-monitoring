'use server';

import { Prisma } from '@prisma/client';
import { refresh } from 'next/cache';
import { headers } from 'next/headers';
import { dashboardIdentity } from './dashboard-auth.ts';
import { db } from './db.ts';
import { configuredMonitorOrigins, parseMonitorUrl } from './monitor-registration.ts';
import {
  historyPrefix, isSeedManagedMonitor, MAX_MONITOR_NAME_LENGTH, monitorName, monitorSettings, parseMonitorSetting,
} from '../src/monitor.ts';

async function monitorWriteIdentity() {
  const request = await headers();
  const identity = dashboardIdentity(request.get('authorization'));
  if (identity.status !== 'authorized') {
    return { error: 'Operator credentials required.' } as const;
  }
  const host = request.get('host') ?? '';
  if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host) ||
      request.get('origin') !== `http://${host}`) {
    return { error: 'Open the dashboard on the local machine to make changes.' } as const;
  }
  return identity;
}

function validMonitorId(id: number) {
  return Number.isInteger(id) && id >= 1 && id <= 2_147_483_647;
}

function textField(form: FormData, name: string) {
  const [value, extra] = form.getAll(name);
  return typeof value === 'string' && extra === undefined ? value : '';
}

function readMonitorSettings(form: FormData) {
  const intervalSeconds = parseMonitorSetting(textField(form, 'intervalSeconds'), monitorSettings.intervalSeconds);
  const timeoutMs = parseMonitorSetting(textField(form, 'timeoutMs'), monitorSettings.timeoutMs);
  const failureThreshold = parseMonitorSetting(textField(form, 'failureThreshold'), monitorSettings.failureThreshold);
  if (intervalSeconds === undefined || timeoutMs === undefined || failureThreshold === undefined) return;
  return { intervalSeconds, timeoutMs, failureThreshold };
}

type SettingsResult = { ok: boolean; message: string };
const invalidSettings = { ok: false, message: 'Enter whole numbers within the stated settings ranges.' };

export async function registerMonitor(_previous: SettingsResult | null, form: FormData): Promise<SettingsResult> {
  const identity = await monitorWriteIdentity();
  if ('error' in identity) return { ok: false, message: identity.error };
  if (!(form instanceof FormData)) return { ok: false, message: 'Invalid registration form.' };

  const rawName = textField(form, 'name');
  const name = rawName.trim();
  if (!name || rawName.length > MAX_MONITOR_NAME_LENGTH || /\p{Cc}/u.test(rawName)) {
    return { ok: false, message: `Enter a monitor name of 1–${MAX_MONITOR_NAME_LENGTH} characters.` };
  }
  if (isSeedManagedMonitor(name)) return { ok: false, message: 'This monitor name is reserved.' };

  const url = parseMonitorUrl(textField(form, 'url'));
  if (!url) return { ok: false, message: 'Enter a valid HTTP(S) URL without credentials or a fragment.' };
  const origins = configuredMonitorOrigins(process.env.MONITOR_ALLOWED_ORIGINS);
  if (!origins) {
    return { ok: false, message: 'Set MONITOR_ALLOWED_ORIGINS to valid origins to enable registration.' };
  }
  if (!origins.has(url.origin)) return { ok: false, message: 'This target origin is not allowed.' };

  const settings = readMonitorSettings(form);
  if (!settings) return invalidSettings;

  try {
    const { tenantSlug } = identity;
    await db.$transaction([
      db.$executeRaw`INSERT INTO "Tenant" ("slug") VALUES (${tenantSlug}) ON CONFLICT ("slug") DO NOTHING`,
      db.monitor.create({ data: { tenantSlug, name, url: url.href, ...settings } }),
    ]);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return { ok: false, message: 'A monitor with this name already exists.' };
    }
    throw error;
  }
  refresh();
  return { ok: true, message: 'Monitor registered.' };
}

export async function updateMonitorSettings(
  _previous: SettingsResult | null,
  form: FormData,
): Promise<SettingsResult> {
  const identity = await monitorWriteIdentity();
  if ('error' in identity) return { ok: false, message: identity.error };
  if (!(form instanceof FormData)) return invalidSettings;
  const rawId = textField(form, 'monitorId');
  const id = Number(rawId);
  if (!/^\d+$/.test(rawId) || !validMonitorId(id)) {
    return { ok: false, message: 'Invalid monitor.' };
  }
  const settings = readMonitorSettings(form);
  if (!settings) return invalidSettings;

  const result = await db.monitor.updateMany({
    where: { id, tenantSlug: identity.tenantSlug, NOT: [{ name: monitorName }, { name: { startsWith: historyPrefix } }] },
    data: settings,
  });
  if (!result.count) return { ok: false, message: 'This monitor is seed-managed or no longer exists.' };
  refresh();
  return { ok: true, message: 'Monitor settings saved.' };
}

export async function setMonitorEnabled(
  id: number,
  enabled: boolean,
  _previous: string | null,
  _formData: FormData,
): Promise<string | null> {
  const identity = await monitorWriteIdentity();
  if ('error' in identity) return identity.error;
  if (!validMonitorId(id) || typeof enabled !== 'boolean') {
    return 'Invalid monitor or scheduling state.';
  }

  const result = await db.monitor.updateMany({
    where: { id, tenantSlug: identity.tenantSlug, name: { not: { startsWith: historyPrefix } } },
    data: { enabled },
  });
  if (!result.count) return 'This monitor is archived or no longer exists.';

  refresh();
  return null;
}

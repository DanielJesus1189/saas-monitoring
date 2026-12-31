'use server';

import { refresh } from 'next/cache';
import { headers } from 'next/headers';
import { dashboardAuthStatus } from './dashboard-auth.ts';
import { db } from './db.ts';
import { historyPrefix } from '../src/monitor.ts';

export async function setMonitorEnabled(
  id: number,
  enabled: boolean,
  _previous: string | null,
  _formData: FormData,
): Promise<string | null> {
  const request = await headers();
  if (dashboardAuthStatus(request.get('authorization')) !== 'authorized') {
    return 'Operator credentials required.';
  }
  const host = request.get('host') ?? '';
  if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host) ||
      request.get('origin') !== `http://${host}`) {
    return 'Open the dashboard on the local machine to change scheduling.';
  }
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647 || typeof enabled !== 'boolean') {
    return 'Invalid monitor or scheduling state.';
  }

  const result = await db.monitor.updateMany({
    where: { id, name: { not: { startsWith: historyPrefix } } },
    data: { enabled },
  });
  if (!result.count) return 'This monitor is archived or no longer exists.';

  refresh();
  return null;
}

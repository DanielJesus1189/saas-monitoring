import type { Monitor, Prisma } from '@prisma/client';
import { applyIncidentTransition } from './incidents.ts';

// Call within the transaction holding the monitor lock.
export async function runCheck(tx: Prisma.TransactionClient, monitor: Monitor) {
  const checkedAt = new Date();
  const started = performance.now();
  const timeout = AbortSignal.timeout(5_000);
  let httpStatus: number | null = null;
  let error: string | null = null;

  try {
    const response = await fetch(monitor.url, {
      method: 'GET',
      redirect: 'manual',
      signal: timeout,
    });
    httpStatus = response.status;
    if (response.body) {
      void response.body.cancel().catch(() => {});
    }
  } catch (reason) {
    error = timeout.aborted
      ? 'Request timed out after 5 seconds'
      : reason instanceof Error ? reason.message : String(reason);
  }

  const check = await tx.check.create({
    data: {
      monitorId: monitor.id,
      checkedAt,
      latencyMs: Math.round(performance.now() - started),
      httpStatus,
      error,
      success: httpStatus !== null && httpStatus >= 200 && httpStatus < 300,
    },
  });
  await applyIncidentTransition(tx, check);
  return check;
}

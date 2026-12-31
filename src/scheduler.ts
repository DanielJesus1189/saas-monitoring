import type { Monitor, PrismaClient } from '@prisma/client';
import { runCheck } from './check.ts';

const checkIntervalMs = 60_000;

export async function runDueChecks(
  db: PrismaClient,
  { now = () => new Date(), signal }: { now?: () => Date; signal?: AbortSignal } = {},
) {
  const dueBy = now();

  while (!signal?.aborted) {
    const ranCheck = await db.$transaction(async (tx) => {
      // The row lock guards the request, its result, and the next due time.
      const [monitor] = await tx.$queryRaw<Monitor[]>`
        SELECT * FROM "Monitor"
        WHERE "enabled" AND "nextCheckAt" <= ${dueBy}
        ORDER BY "nextCheckAt", "id"
        LIMIT 1
        FOR NO KEY UPDATE SKIP LOCKED
      `;
      if (!monitor || signal?.aborted) return false;

      const nextCheckAt = new Date(now().getTime() + checkIntervalMs);
      await runCheck(tx, monitor);
      await tx.monitor.update({ where: { id: monitor.id }, data: { nextCheckAt } });
      return true;
    }, { timeout: 15_000 });

    if (!ranCheck) return;
  }
}

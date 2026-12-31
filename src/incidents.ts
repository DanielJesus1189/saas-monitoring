import type { Check, Prisma } from '@prisma/client';

// Use the check transaction while it holds the monitor row lock.
export async function applyIncidentTransition(tx: Prisma.TransactionClient, check: Check, failureThreshold: number) {
  const recent = await tx.check.findMany({
    where: { monitorId: check.monitorId },
    orderBy: { id: 'desc' },
    take: check.success ? 1 : failureThreshold,
    select: { id: true, success: true },
  });

  // Replaying older checks cannot open or resolve incidents in the current streak.
  if (recent[0]?.id !== check.id) return;

  if (check.success) {
    const [resolved] = await tx.incident.updateManyAndReturn({
      where: { monitorId: check.monitorId, resolvedAt: null },
      data: { resolvedAt: check.checkedAt },
      select: { id: true },
    });
    if (resolved) {
      await tx.alert.create({ data: { incidentId: resolved.id, event: 'RESOLVED' } });
    }
  } else if (recent.length === failureThreshold && recent.every((result) => !result.success)) {
    const [opened] = await tx.$queryRaw<{ id: number }[]>`
      INSERT INTO "Incident" ("monitorId", "openedAt")
      VALUES (${check.monitorId}, ${check.checkedAt})
      ON CONFLICT ("monitorId") WHERE "resolvedAt" IS NULL DO NOTHING
      RETURNING "id"
    `;
    if (opened) {
      await tx.alert.create({ data: { incidentId: opened.id, event: 'OPENED' } });
    }
  }
}

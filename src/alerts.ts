import type { AlertEvent, PrismaClient } from '@prisma/client';

export type AlertMessage = {
  id: string;
  incidentId: number;
  event: AlertEvent;
  monitorName: string;
  occurredAt: Date;
};

export type AlertSender = (message: AlertMessage) => Promise<void>;

const firstRetryMs = 30_000;
const maxRetryMs = 3_600_000;

export async function deliverDueAlert(db: PrismaClient, send: AlertSender, now = () => new Date()) {
  await db.$transaction(async (tx) => {
    // Keep ownership through SMTP acceptance and the delivery-state write.
    const [row] = await tx.$queryRaw<(AlertMessage & { attempts: number })[]>`
      SELECT alert."id", alert."incidentId", alert."event", alert."attempts", monitor."name" AS "monitorName",
        CASE alert."event"
          WHEN 'OPENED' THEN incident."openedAt"
          WHEN 'RESOLVED' THEN incident."resolvedAt"
        END AS "occurredAt"
      FROM "Alert" alert
      JOIN "Incident" incident ON incident."id" = alert."incidentId"
      JOIN "Monitor" monitor ON monitor."id" = incident."monitorId"
      WHERE alert."sentAt" IS NULL AND alert."nextAttemptAt" <= ${now()}
        AND (alert."event" = 'OPENED' OR NOT EXISTS (
          SELECT 1 FROM "Alert" opening
          WHERE opening."incidentId" = alert."incidentId"
            AND opening."event" = 'OPENED' AND opening."sentAt" IS NULL
        ))
      ORDER BY alert."nextAttemptAt", alert."incidentId", alert."event"
      LIMIT 1
      FOR NO KEY UPDATE OF alert SKIP LOCKED
    `;
    if (!row) return;

    const { attempts, ...message } = row;
    const where = { id: message.id };
    try {
      await send(message);
    } catch {
      const delayMs = Math.min(firstRetryMs * 2 ** attempts, maxRetryMs);
      const nextAttemptAt = new Date(now().getTime() + delayMs);
      await tx.alert.update({ where, data: { nextAttemptAt, attempts: { increment: 1 } } });
      return;
    }
    await tx.alert.update({ where, data: { sentAt: now(), attempts: { increment: 1 } } });
  }, { timeout: 45_000 });
}

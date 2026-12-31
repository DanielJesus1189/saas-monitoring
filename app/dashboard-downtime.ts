import type { PrismaClient } from '@prisma/client';

const dayMs = 24 * 60 * 60 * 1_000;

export async function listRecordedDowntime(db: PrismaClient, tenantSlug: string, end: Date) {
  const start = new Date(end.getTime() - dayMs);
  const rows = await db.$queryRaw<{ monitorId: number; hourlyMs: number[] }[]>`
    WITH bounds AS (
      SELECT ${start}::timestamptz AS starts_at, ${end}::timestamptz AS ends_at
    ), downtime AS (
      SELECT i."monitorId", range_agg(tstzrange(
        GREATEST(i."openedAt", b.starts_at),
        LEAST(COALESCE(i."resolvedAt", b.ends_at), b.ends_at)
      )) AS periods
      FROM "Incident" AS i
      JOIN "Monitor" AS monitor ON monitor.id = i."monitorId"
      CROSS JOIN bounds AS b
      WHERE monitor."tenantSlug" = ${tenantSlug}
        AND i."openedAt" < b.ends_at
        AND (i."resolvedAt" IS NULL OR i."resolvedAt" > GREATEST(b.starts_at, i."openedAt"))
      GROUP BY i."monitorId"
    )
    SELECT "monitorId", array_agg(bucket.duration_ms ORDER BY hours.hour) AS "hourlyMs"
    FROM downtime
    CROSS JOIN bounds AS b
    CROSS JOIN generate_series(0, 23) AS hours(hour)
    CROSS JOIN LATERAL (
      SELECT COALESCE(SUM(EXTRACT(EPOCH FROM upper(period) - lower(period))) * 1000, 0)::integer AS duration_ms
      FROM unnest(periods * tstzmultirange(tstzrange(
        b.starts_at + hours.hour * interval '1 hour',
        b.starts_at + (hours.hour + 1) * interval '1 hour'
      ))) AS ranges(period)
    ) AS bucket
    GROUP BY "monitorId"
  `;
  return new Map(rows.map(({ monitorId, hourlyMs }) => [monitorId, {
    hourlyMs,
    totalMs: hourlyMs.reduce((total, ms) => total + ms, 0),
  }]));
}

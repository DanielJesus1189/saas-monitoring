import { Prisma, type Check, type Monitor, type PrismaClient } from '@prisma/client';
import type { MonitorSettings } from '../src/monitor.ts';

type LatestCheck = Pick<Check, 'success' | 'httpStatus' | 'latencyMs' | 'checkedAt'>;
type MonitorRow = Pick<Monitor, 'id' | 'name' | 'url' | 'enabled'> & MonitorSettings & {
  [Field in keyof LatestCheck]: LatestCheck[Field] | null;
};

export const dashboardMonitorsQuery = (tenantSlug: string) => Prisma.sql`
  SELECT monitor.id, monitor.name, monitor.url, monitor.enabled,
         monitor."intervalSeconds", monitor."timeoutMs", monitor."failureThreshold",
         latest.success, latest."httpStatus", latest."latencyMs", latest."checkedAt"
  FROM "Monitor" AS monitor
  LEFT JOIN LATERAL (
    SELECT c.success, c."httpStatus", c."latencyMs", c."checkedAt"
    FROM "Check" AS c
    WHERE c."monitorId" = monitor.id
    ORDER BY c.id DESC
    LIMIT ${1}
  ) AS latest ON true
  WHERE monitor."tenantSlug" = ${tenantSlug}
  ORDER BY monitor.name ASC
`;

export async function listDashboardMonitors(db: PrismaClient, tenantSlug: string) {
  const rows = await db.$queryRaw<MonitorRow[]>(dashboardMonitorsQuery(tenantSlug));
  return rows.map(({ success, httpStatus, latencyMs, checkedAt, ...monitor }) => ({
    ...monitor,
    check: success === null || latencyMs === null || checkedAt === null
      ? null
      : { success, httpStatus, latencyMs, checkedAt },
  }));
}

import { DashboardPoller, ScheduleControl } from './dashboard-controls.tsx';
import { db } from './db.ts';
import { MonitorDashboard } from '../ui/monitor-dashboard.tsx';

export const dynamic = 'force-dynamic';

export default async function Dashboard() {
  const monitors = await db.monitor.findMany({
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      enabled: true,
      checks: {
        orderBy: { id: 'desc' },
        take: 1,
        select: { success: true, httpStatus: true, latencyMs: true, checkedAt: true },
      },
      incidents: {
        orderBy: { id: 'desc' },
        select: { id: true, openedAt: true, resolvedAt: true },
      },
    },
  });

  const dashboardMonitors = monitors.map(({ id, name, enabled, checks: [check], incidents }) => ({
    name,
    check: check ?? null,
    incidents,
    schedule: <ScheduleControl id={id} name={name} enabled={enabled} />,
  }));
  return <><DashboardPoller /><MonitorDashboard monitors={dashboardMonitors} /></>;
}

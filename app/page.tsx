import { DashboardPoller, ScheduleControl } from './dashboard-controls.tsx';
import { db } from './db.ts';
import { MonitorDashboard } from '../ui/monitor-dashboard.tsx';
import { historyPrefix } from '../src/monitor.ts';

export const dynamic = 'force-dynamic';

const pageSize = 20;

function cursorId(value: string | string[] | undefined) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return;
  const id = Number(value);
  if (id > 0 && id <= 2_147_483_647) return id;
}

export default async function Dashboard({ searchParams }: {
  searchParams: Promise<{ older?: string | string[]; newer?: string | string[] }>;
}) {
  const params = await searchParams;
  const older = cursorId(params.older);
  const newer = older === undefined ? cursorId(params.newer) : undefined;
  const cursor = older ?? newer;
  const order = newer === undefined ? 'desc' : 'asc';
  const [monitors, incidents] = await Promise.all([db.monitor.findMany({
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
    },
  }), db.incident.findMany({
    orderBy: [{ openedAt: order }, { id: order }],
    ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
    take: pageSize + 1,
    select: { id: true, openedAt: true, resolvedAt: true, monitor: { select: { name: true } } },
  })]);

  const dashboardMonitors = monitors.map(({ id, name, enabled, checks: [check] }) => {
    const historical = name.startsWith(historyPrefix);
    return {
      name,
      check: check ?? null,
      live: enabled && !historical,
      schedule: historical ? 'Archived' : <ScheduleControl id={id} name={name} enabled={enabled} />,
    };
  });
  const page = incidents.slice(0, pageSize);
  if (newer !== undefined) page.reverse();
  const hasMore = incidents.length > pageSize;
  const first = page[0];
  const last = page.at(-1);
  return <>
    <DashboardPoller />
    <MonitorDashboard
      monitors={dashboardMonitors}
      timeline={page.map(({ monitor, ...incident }) => ({ ...incident, name: monitor.name }))}
      newerHref={first && (newer === undefined ? cursor !== undefined : hasMore) ? `/?newer=${first.id}` : undefined}
      olderHref={last && (newer === undefined ? hasMore : true) ? `/?older=${last.id}` : undefined}
      latestHref={cursor !== undefined && page.length === 0 ? '/' : undefined}
    />
  </>;
}

import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { dashboardIdentity } from './dashboard-auth.ts';
import { DashboardPoller, MonitorForm, ScheduleControl } from './dashboard-controls.tsx';
import { listRecordedDowntime } from './dashboard-downtime.ts';
import { listDashboardMonitors } from './dashboard-monitors.ts';
import { db } from './db.ts';
import { DowntimeChart } from '../ui/downtime-chart.tsx';
import { MonitorDashboard } from '../ui/monitor-dashboard.tsx';
import { historyPrefix, isSeedManagedMonitor } from '../src/monitor.ts';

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
  const identity = dashboardIdentity((await headers()).get('authorization'));
  if (identity.status !== 'authorized') notFound();
  const { tenantSlug } = identity;

  const params = await searchParams;
  const older = cursorId(params.older);
  const newer = older === undefined ? cursorId(params.newer) : undefined;
  const cursor = older ?? newer;
  const order = newer === undefined ? 'desc' : 'asc';
  const monitor = { tenantSlug };
  const anchor = cursor === undefined ? undefined : await db.incident.findUnique({
    where: { id: cursor, monitor },
    select: { id: true, openedAt: true },
  });
  if (anchor === null) notFound();

  const relative = newer === undefined ? 'lt' : 'gt';
  const [monitors, incidents, downtime] = await Promise.all([listDashboardMonitors(db, tenantSlug), db.incident.findMany({
    where: {
      monitor,
      ...(anchor && { OR: [
        { openedAt: { [relative]: anchor.openedAt } },
        { openedAt: anchor.openedAt, id: { [relative]: anchor.id } },
      ] }),
    },
    orderBy: [{ openedAt: order }, { id: order }],
    take: pageSize + 1,
    select: { id: true, openedAt: true, resolvedAt: true, monitor: { select: { name: true } } },
  }), listRecordedDowntime(db, tenantSlug, new Date())]);

  const dashboardMonitors = monitors.map(({ id, name, url, enabled, check, ...settings }) => {
    const historical = name.startsWith(historyPrefix);
    return {
      name,
      check,
      downtimeMs: downtime.get(id)?.totalMs ?? 0,
      live: enabled && !historical,
      schedule: historical ? 'Archived' : <>
        <ScheduleControl id={id} name={name} enabled={enabled} />
        {!isSeedManagedMonitor(name) && <MonitorForm monitor={{ id, name, url, settings }} />}
      </>,
    };
  });
  const chartMonitors = monitors.flatMap(({ id, name }) => {
    const recorded = downtime.get(id);
    return recorded ? [{ name, ...recorded }] : [];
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
      registration={<MonitorForm />}
      downtimeChart={monitors.length > 0 && <DowntimeChart monitors={chartMonitors} />}
      timeline={page.map(({ monitor, ...incident }) => ({ ...incident, name: monitor.name }))}
      newerHref={first && (newer === undefined ? cursor !== undefined : hasMore) ? `/?newer=${first.id}` : undefined}
      olderHref={last && (newer === undefined ? hasMore : true) ? `/?older=${last.id}` : undefined}
      latestHref={cursor !== undefined && page.length === 0 ? '/' : undefined}
    />
  </>;
}

import type { DashboardMonitor, TimelineIncident } from './monitor-dashboard.tsx';

const latest = new Date('2026-12-01T14:25:00Z');

export const demoMonitors: readonly (DashboardMonitor & { incidents: readonly Omit<TimelineIncident, 'name'>[] })[] = [
  {
    name: 'Customer portal',
    check: { success: true, httpStatus: 200, latencyMs: 84, checkedAt: latest },
    incidents: [],
  },
  {
    name: 'Public API',
    check: { success: true, httpStatus: 200, latencyMs: 142, checkedAt: latest },
    incidents: [{
      id: 2, openedAt: new Date('2026-12-01T11:04:00Z'),
      resolvedAt: new Date('2026-12-01T11:18:00Z'),
    }],
  },
  {
    name: 'Billing',
    check: { success: true, httpStatus: 204, latencyMs: 109, checkedAt: latest },
    incidents: [{
      id: 1, openedAt: new Date('2026-11-30T09:32:00Z'),
      resolvedAt: new Date('2026-11-30T09:47:00Z'),
    }],
  },
  {
    name: 'Webhook delivery',
    check: { success: false, httpStatus: 503, latencyMs: 318, checkedAt: latest },
    incidents: [{ id: 3, openedAt: new Date('2026-12-01T14:17:00Z'), resolvedAt: null }],
  },
  {
    name: 'Reporting',
    check: null,
    incidents: [],
  },
];

export const demoTimeline = demoMonitors.flatMap(({ name, incidents }) =>
  incidents.map((incident) => ({ ...incident, name })),
).sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());

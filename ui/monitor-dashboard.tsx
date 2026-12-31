import type { ReactNode } from 'react';

type Check = {
  success: boolean;
  httpStatus: number | null;
  latencyMs: number;
  checkedAt: Date;
};

type Incident = {
  id: number;
  openedAt: Date;
  resolvedAt: Date | null;
};

export type DashboardMonitor = {
  name: string;
  check: Check | null;
  incidents: readonly Incident[];
  schedule?: ReactNode;
};

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  hourCycle: 'h23', timeZone: 'UTC', timeZoneName: 'short',
});

function Timestamp({ value }: { value: Date }) {
  return <time dateTime={value.toISOString()}>{dateFormat.format(value)}</time>;
}

function statusOf(check: Check | null) {
  if (!check) return 'unknown';
  return check.success ? 'up' : 'down';
}

const statuses = {
  up: { key: 'up', label: 'Up', summary: 'Operational' },
  down: { key: 'down', label: 'Down', summary: 'Unavailable' },
  unknown: { key: 'unknown', label: 'Unknown', summary: 'Awaiting first check' },
} as const;

export function MonitorDashboard({ monitors, demo = false }: {
  monitors: readonly DashboardMonitor[];
  demo?: boolean;
}) {
  const counts = { up: 0, down: 0, unknown: 0 };
  for (const { check } of monitors) counts[statusOf(check)] += 1;
  const timeline = monitors.flatMap(({ name, incidents }) =>
    incidents.map((incident) => ({ ...incident, name })),
  ).sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());

  return (
    <>
      <header className="topbar">
        <div className="shell topbar-inner">
          <div className="brand"><span className="brand-mark" aria-hidden="true">▥</span>IncidentHub</div>
          <span className="mode">{demo ? 'Public demo' : 'Local dashboard'}</span>
        </div>
      </header>
      <main className="shell">
        <section className="overview" aria-labelledby="overview-title">
          <h1 id="overview-title">Service status</h1>
          <p>{demo ? 'Sample monitor readings and a timeline of example incidents.'
            : 'Live monitor readings. This dashboard refreshes every 15 seconds.'}</p>
        </section>
        <dl className="metrics" aria-label="Monitor summary">
          {Object.values(statuses).map(({ key, summary }) => (
            <div className="metric" key={key} data-tone={key}>
              <dt><span className="dot" aria-hidden="true" />{summary}</dt>
              <dd>{counts[key]}</dd>
            </div>
          ))}
        </dl>

        <section className="panel" aria-labelledby="monitor-title">
          <h2 id="monitor-title">Monitors</h2>
          {monitors.length === 0 ? <p className="empty">No monitors configured.</p> : (
            <table aria-labelledby="monitor-title" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">Monitor</th>
                  <th scope="col" role="columnheader">Latest status</th>
                  <th scope="col" role="columnheader">Latency</th>
                  <th scope="col" role="columnheader">Last check</th>
                  {!demo && <th scope="col" role="columnheader">Schedule</th>}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {monitors.map(({ name, check, schedule }) => {
                  const key = statusOf(check);
                  return (
                    <tr role="row" key={name}>
                      <th scope="row" role="rowheader">{name}</th>
                      <td className="status-cell" role="cell">
                        <span className="badge" data-tone={key}>
                          <span className="dot" aria-hidden="true" />{statuses[key].label}
                        </span>
                        {check && <span className="status-detail">
                          {check.httpStatus === null ? 'Request failed' : `HTTP ${check.httpStatus}`}
                        </span>}
                      </td>
                      <td role="cell">
                        <span className="mobile-label" aria-hidden="true">Latency</span>
                        {check ? `${check.latencyMs} ms` : '—'}
                      </td>
                      <td role="cell">
                        <span className="mobile-label" aria-hidden="true">Last check</span>
                        {check ? <Timestamp value={check.checkedAt} /> : '—'}
                      </td>
                      {!demo && <td className="schedule-cell" role="cell">{schedule}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        <section className="panel incidents" aria-labelledby="incident-title">
          <h2 id="incident-title">Incident timeline</h2>
          {timeline.length === 0 ? <p className="empty">No incidents recorded.</p> : (
            <ol>
              {timeline.map(({ id, name, openedAt, resolvedAt }) => (
                <li key={id}>
                  <div className="incident-title">
                    <strong>{name}</strong>
                    <span className="badge" data-tone={resolvedAt ? 'up' : 'down'}>
                      {resolvedAt ? 'Resolved' : 'Open'}
                    </span>
                  </div>
                  <div className="incident-times">
                    <span>Opened <Timestamp value={openedAt} /></span>
                    {resolvedAt && <span>Resolved <Timestamp value={resolvedAt} /></span>}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </main>
    </>
  );
}

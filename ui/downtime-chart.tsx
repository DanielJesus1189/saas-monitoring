export function formatDowntime(ms: number) {
  if (ms > 0 && ms < 1_000) return '<1 s';
  const seconds = Math.floor(ms / 1_000);
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [
    hours && `${hours} h`,
    minutes && `${minutes} min`,
    (seconds % 60 || seconds === 0) ? `${seconds % 60} s` : '',
  ].filter(Boolean).join(' ');
}

export function DowntimeChart({ monitors }: {
  monitors: readonly { name: string; hourlyMs: readonly number[]; totalMs: number }[];
}) {
  return (
    <section className="panel" aria-labelledby="downtime-title">
      <h2 id="downtime-title">Downtime by hour</h2>
      {monitors.length === 0 ? <p className="empty">No recorded downtime in the last 24 hours.</p> : (
        <ul className="downtime-list">
          {monitors.map(({ name, hourlyMs, totalMs }) => {
            const bars = hourlyMs.map((ms, index) => {
              const from = hourlyMs.length - index;
              const to = from === 1 ? 'now' : `${from - 1}h ago`;
              return { ms, label: `${from}h ago to ${to}: ${formatDowntime(ms)}` };
            });
            const summary = bars.filter(({ ms }) => ms > 0).map(({ label }) => label).join('. ');
            return (
              <li key={name}>
                <div className="downtime-label">
                  <strong>{name}</strong>
                  <span>{formatDowntime(totalMs)} total</span>
                </div>
                <div className="downtime-plot" role="img" aria-label={`Recorded downtime by hour for ${name}. ${summary}`}>
                  <div className="downtime-scale" aria-hidden="true"><span>60 min</span><span>0</span></div>
                  <div className="downtime-bars" aria-hidden="true">
                    {bars.map(({ ms, label }) => (
                      <span key={label} title={label}>
                        {ms > 0 && <span style={{ height: `${ms / 36_000}%` }} />}
                      </span>
                    ))}
                  </div>
                  <div className="downtime-axis" aria-hidden="true"><span>24h ago</span><span>12h ago</span><span>Now</span></div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

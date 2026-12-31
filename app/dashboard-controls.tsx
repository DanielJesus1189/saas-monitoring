'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useEffect } from 'react';
import { setMonitorEnabled } from './actions.ts';

export function DashboardPoller() {
  const router = useRouter();

  useEffect(() => {
    const timer = window.setInterval(() => router.refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [router]);

  return null;
}

export function ScheduleControl({ id, name, enabled }: {
  id: number;
  name: string;
  enabled: boolean;
}) {
  const [message, action, pending] = useActionState(setMonitorEnabled.bind(null, id, !enabled), null);
  const label = enabled ? 'Pause' : 'Resume';

  return (
    <form className="schedule" action={action}>
      <span>{enabled ? 'Enabled' : 'Paused'}</span>
      <button type="submit" disabled={pending} aria-label={`${label} ${name}`}>
        {pending ? 'Saving…' : label}
      </button>
      {message && <p role="alert">{message}</p>}
    </form>
  );
}

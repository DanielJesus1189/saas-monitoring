'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useActionState, useEffect, useRef, type FormEvent } from 'react';
import { registerMonitor, setMonitorEnabled, updateMonitorSettings } from './actions.ts';
import { MAX_MONITOR_NAME_LENGTH, MAX_MONITOR_URL_LENGTH, monitorSettings, type MonitorSettings } from '../src/monitor.ts';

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

export function MonitorForm({ monitor }: {
  monitor?: { id: number; name: string; url: string; settings: MonitorSettings };
}) {
  const [result, action, pending] = useActionState(
    monitor ? updateMonitorSettings : registerMonitor,
    null,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const editing = monitor !== undefined;
  useEffect(() => {
    if (!editing && result?.ok) formRef.current?.reset();
  }, [editing, result]);

  function submit(event: FormEvent<HTMLFormElement>) {
    // Keep the entered values when a hydrated submission returns a validation error.
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => action(formData));
  }

  const formLabel = monitor ? `Edit settings for ${monitor.name}` : 'Register monitor';
  return (
    <details className="monitor-settings">
      <summary>{monitor ? 'Edit settings' : formLabel}</summary>
      <form ref={formRef} className="schedule monitor-form" aria-label={formLabel} action={action} onSubmit={submit}>
        {monitor ? <>
          <input type="hidden" name="monitorId" value={monitor.id} />
          <span className="monitor-target">{monitor.url}</span>
        </> : <>
          <label>Name <input name="name" required maxLength={MAX_MONITOR_NAME_LENGTH} /></label>
          <label>Target URL <input name="url" type="url" required maxLength={MAX_MONITOR_URL_LENGTH} /></label>
        </>}
        {Object.entries(monitorSettings).map(([field, { label, min, max, initial }]) => {
          const value = monitor?.settings[field as keyof MonitorSettings] ?? initial;
          return (
            <label key={field}>{label}
              <input name={field} type="number" defaultValue={value} min={min} max={max} required />
            </label>
          );
        })}
        <button type="submit" disabled={pending}>
          {pending ? 'Saving…' : monitor ? 'Save settings' : 'Register monitor'}
        </button>
        {result && <p role={result.ok ? 'status' : 'alert'}>{result.message}</p>}
      </form>
    </details>
  );
}

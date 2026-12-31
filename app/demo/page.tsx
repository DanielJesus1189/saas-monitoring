import { demoMonitors, demoTimeline } from '../../ui/demo-data.ts';
import { MonitorDashboard } from '../../ui/monitor-dashboard.tsx';

export default function DemoPage() {
  return <MonitorDashboard monitors={demoMonitors} timeline={demoTimeline} demo />;
}

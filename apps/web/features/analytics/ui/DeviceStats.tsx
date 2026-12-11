import { Panel } from '@/shared/ui/Page';

type DeviceRow = { device_type: string; browser_name: string; page_views: number };

function Shares({ title, rows, total }: { title: string; rows: [string, number][]; total: number }) {
  return (
    <div>
      <h3 className="text-sm font-medium text-on-surface-variant mb-3">{title}</h3>
      {rows.length === 0 ? <p className="text-sm text-secondary">No data yet.</p> : null}
      <ul className="space-y-3">
        {rows.map(([label, views]) => {
          const percent = Math.round((views / total) * 100);
          return (
            <li key={label}>
              <div className="flex justify-between text-sm mb-1">
                <span className="text-on-surface capitalize">{label}</span>
                <span className="text-secondary tabular-nums">{percent}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-surface-container-high overflow-hidden">
                <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(percent, 2)}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function DeviceStats({ rows }: { rows: DeviceRow[] }) {
  const total = Math.max(
    rows.reduce((sum, row) => sum + row.page_views, 0),
    1,
  );
  const sum = (key: 'device_type' | 'browser_name') =>
    Object.entries(
      rows.reduce<Record<string, number>>((acc, row) => {
        acc[row[key]] = (acc[row[key]] ?? 0) + row.page_views;
        return acc;
      }, {}),
    ).sort((a, b) => b[1] - a[1]);

  return (
    <Panel id="devices" title="Devices and browsers">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        <Shares title="Device" rows={sum('device_type').slice(0, 3)} total={total} />
        <Shares title="Browser" rows={sum('browser_name').slice(0, 4)} total={total} />
      </div>
    </Panel>
  );
}

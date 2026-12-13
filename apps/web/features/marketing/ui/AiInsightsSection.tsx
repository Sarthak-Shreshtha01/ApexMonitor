import { AlertTriangle, BellRing, Radio } from 'lucide-react';

const CARDS = [
  {
    icon: AlertTriangle,
    label: 'Anomaly detection',
    title: 'Latency spikes, found for you',
    body: "Every minute each endpoint's p99 is compared with its own 30-minute baseline. Clear jumps show up on the Insights page and in Live Traffic.",
  },
  {
    icon: BellRing,
    label: 'Alerts',
    title: 'Rules on error rate and p99',
    body: 'Set a threshold and a window per project or endpoint. When a rule fires or recovers, you hear about it by email, Slack or webhook.',
  },
  {
    icon: Radio,
    label: 'Live traffic',
    title: 'Requests as they happen',
    body: 'Throughput, errors and new anomalies stream to the dashboard over a websocket, with logs and request details a click away.',
  },
];

/** What the platform does automatically. Only describes features that exist. */
export function AiInsightsSection() {
  return (
    <section
      aria-labelledby="insights-heading"
      className="bg-primary/5 rounded-3xl border border-primary/20 p-8 sm:p-12 overflow-hidden relative max-w-7xl mx-auto my-32"
    >
      <div className="absolute top-0 right-0 w-96 h-96 bg-primary/10 blur-[100px] -z-10"></div>

      <div className="max-w-4xl mx-auto text-center mb-12">
        <h2 id="insights-heading" className="text-4xl sm:text-5xl font-semibold mb-6 tracking-tight text-on-surface">
          Know when something changes
        </h2>
        <p className="text-lg sm:text-xl text-secondary">
          ApexMonitor watches your request data so you don&apos;t have to stare at charts.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {CARDS.map(({ icon: Icon, label, title, body }) => (
          <div
            key={label}
            className="bg-surface-container/60 backdrop-blur-xl p-6 rounded-2xl border border-outline-variant flex flex-col h-full"
          >
            <div className="flex justify-between items-center mb-6">
              <span className="text-xs text-secondary">{label}</span>
              <Icon className="text-primary w-5 h-5" aria-hidden="true" />
            </div>
            <h3 className="font-bold text-on-surface mb-2">{title}</h3>
            <p className="text-sm text-secondary leading-relaxed">{body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

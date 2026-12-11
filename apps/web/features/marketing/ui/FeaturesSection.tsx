import { Activity, BarChart2, CheckCircle2, ExternalLink } from 'lucide-react';

export function FeaturesSection() {
  return (
    <section
      id="features"
      className="py-20 sm:py-24 lg:py-32 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-20 sm:space-y-24 lg:space-y-32"
    >
      {/* Multi-Metrics Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 xl:gap-12 items-center">
        <div className="lg:col-span-4">
          <h2 className="text-4xl font-semibold mb-6 tracking-tight">Every endpoint, measured</h2>
          <p className="text-secondary text-lg leading-relaxed mb-8">
            Send each request from your API with an SDK or plain HTTP. ApexMonitor normalises the route, then rolls up volume, errors, Apdex
            and p50/p95/p99 latency per endpoint and hour.
          </p>
          <div className="space-y-6">
            <div className="flex items-center gap-4 p-4 rounded-xl bg-white/5 border border-outline-variant">
              <div className="w-12 h-12 rounded-lg bg-primary/20 flex items-center justify-center text-primary">
                <Activity className="w-6 h-6" />
              </div>
              <div>
                <h4 className="font-bold text-on-surface">Live traffic</h4>
                <p className="text-xs text-secondary">Requests stream to the dashboard as they arrive</p>
              </div>
            </div>
            <div className="flex items-center gap-4 p-4 rounded-xl bg-white/5 border border-outline-variant">
              <div className="w-12 h-12 rounded-lg bg-primary/20 flex items-center justify-center text-primary">
                <BarChart2 className="w-6 h-6" />
              </div>
              <div>
                <h4 className="font-bold text-on-surface">Filter and drill down</h4>
                <p className="text-xs text-secondary">By endpoint, status code and region</p>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-8 bg-surface-container/60 backdrop-blur-xl rounded-2xl p-5 sm:p-6 lg:p-8 border border-outline-variant relative overflow-hidden min-h-80 sm:min-h-90 lg:min-h-100">
          <div className="absolute inset-0 bg-primary/5"></div>
          <div className="relative h-full flex flex-col">
            <div className="flex flex-col sm:flex-row sm:justify-between gap-4 mb-8">
              <div className="flex flex-wrap gap-3 sm:gap-4">
                <div className="px-3 py-1 rounded bg-primary/10 border border-primary/30 text-[10px] font-mono text-primary font-bold">
                  REQUESTS
                </div>
                <div className="px-3 py-1 rounded bg-surface-container-high border border-outline-variant text-[10px] font-mono text-secondary font-bold">
                  P95 LATENCY
                </div>
              </div>
              <span className="text-xs text-secondary">Last 24 hours · sample data</span>
            </div>
            <div className="mt-auto h-56 sm:h-64 flex items-end gap-1.5 px-2" aria-hidden="true">
              <div className="flex-1 bg-primary/20 rounded-t-sm h-[30%]"></div>
              <div className="flex-1 bg-primary/40 rounded-t-sm h-[45%]"></div>
              <div className="flex-1 bg-primary/20 rounded-t-sm h-[20%]"></div>
              <div className="flex-1 bg-primary/60 rounded-t-sm h-[70%]"></div>
              <div className="flex-1 bg-primary/30 rounded-t-sm h-[50%]"></div>
              <div className="flex-1 bg-primary/80 rounded-t-sm h-[85%] border-t border-primary"></div>
              <div className="flex-1 bg-primary/40 rounded-t-sm h-[40%]"></div>
              <div className="flex-1 bg-primary/20 rounded-t-sm h-[25%]"></div>
              <div className="flex-1 bg-primary/60 rounded-t-sm h-[65%]"></div>
              <div className="flex-1 bg-primary/90 rounded-t-sm h-[95%] border-t border-primary"></div>
              <div className="flex-1 bg-surface-container-highest/40 rounded-t-sm h-[40%]"></div>
              <div className="flex-1 bg-surface-container-highest/60 rounded-t-sm h-[55%]"></div>
              <div className="flex-1 bg-surface-container-highest/30 rounded-t-sm h-[30%]"></div>
              <div className="flex-1 bg-primary/50 rounded-t-sm h-[60%]"></div>
              <div className="flex-1 bg-primary/30 rounded-t-sm h-[45%]"></div>
              <div className="flex-1 bg-primary/70 rounded-t-sm h-[75%]"></div>
              <div className="flex-1 bg-primary/40 rounded-t-sm h-[50%]"></div>
              <div className="flex-1 bg-error/60 rounded-t-sm h-[90%] border-t border-error"></div>
              <div className="flex-1 bg-primary/30 rounded-t-sm h-[40%]"></div>
              <div className="flex-1 bg-primary/60 rounded-t-sm h-[65%]"></div>
            </div>
          </div>
        </div>
      </div>

      {/* Traces Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 xl:gap-12 items-center">
        <div className="lg:col-span-7 bg-surface-container/60 backdrop-blur-xl rounded-2xl p-5 sm:p-6 lg:p-10 border border-outline-variant order-2 lg:order-1">
          <div className="mb-8 sm:mb-10 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
            <div>
              <h3 className="font-mono text-lg font-bold text-on-surface mb-1">POST /orders</h3>
              <div className="flex gap-4">
                <span className="text-[10px] font-mono bg-emerald-500/20 text-emerald-400 px-2 py-0.5 rounded border border-emerald-500/20">
                  STATUS: 201
                </span>
                <span className="text-[10px] font-mono text-secondary">LATENCY: 212ms</span>
              </div>
            </div>
            <ExternalLink className="w-5 h-5 text-secondary" aria-hidden="true" />
          </div>

          <dl className="space-y-3 font-mono text-[11px]">
            <div className="flex justify-between gap-4 border-b border-outline-variant pb-3">
              <dt className="text-secondary">Request ID</dt>
              <dd className="text-on-surface text-right break-all">req_7c2a89b1ff02</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-outline-variant pb-3">
              <dt className="text-secondary">Endpoint</dt>
              <dd className="text-on-surface text-right break-all">/orders</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-outline-variant pb-3">
              <dt className="text-secondary">Region</dt>
              <dd className="text-on-surface text-right break-all">IN</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-outline-variant pb-3">
              <dt className="text-secondary">Client</dt>
              <dd className="text-on-surface text-right break-all">Chrome 131 · macOS</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-outline-variant pb-3">
              <dt className="text-secondary">Received</dt>
              <dd className="text-on-surface text-right break-all">2026-12-10 12:44:05 UTC</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-outline-variant pb-3">
              <dt className="text-secondary">Tags</dt>
              <dd className="text-on-surface text-right break-all">plan=pro · items=3</dd>
            </div>
          </dl>
        </div>

        <div className="lg:col-span-5 order-1 lg:order-2">
          <h2 className="text-3xl sm:text-4xl font-semibold mb-6 tracking-tight">Follow a single request</h2>
          <p className="text-secondary text-base sm:text-lg leading-relaxed mb-8">
            Every request gets an ID. Open it from the logs to see its status, latency, route, region, client and the details your service
            attached.
          </p>
          <ul className="space-y-4">
            <li className="flex items-start gap-3">
              <CheckCircle2 className="w-6 h-6 text-primary mt-1 shrink-0" />
              <span className="text-primary-foreground">Search and filter request logs, then jump straight to the request.</span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle2 className="w-6 h-6 text-primary mt-1 shrink-0" />
              <span className="text-primary-foreground">Anomaly insights and alert rules point you at the endpoint that changed.</span>
            </li>
          </ul>
        </div>
      </div>
    </section>
  );
}

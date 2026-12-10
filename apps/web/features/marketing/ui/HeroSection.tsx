import { Network, Calendar, MoreHorizontal } from 'lucide-react';
import Link from 'next/link';
import { EXTERNAL_LINKS, ROUTES } from '@/shared/routes/routes';

export function HeroSection() {
  return (
    <section className="relative pt-24 sm:pt-32 lg:pt-40 pb-16 sm:pb-20 lg:pb-24 overflow-hidden">
      <div className="absolute inset-0 grid-blueprint pointer-events-none opacity-10"></div>
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full h-125 bg-primary/10 blur-[140px] -z-10"></div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10 text-center mb-12 sm:mb-16">
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/5 border border-white/10 mb-8 backdrop-blur-md">
          <span className="flex h-2 w-2 rounded-full bg-primary animate-pulse"></span>
          <span className="text-[11px] uppercase tracking-[0.2em] font-bold text-primary">Self-hostable APM</span>
        </div>

        <h1 className="text-4xl sm:text-5xl lg:text-7xl xl:text-8xl font-black tracking-tight mb-6 text-white leading-none">
          Observe Everything.
          <br />
          <span className="text-primary">Miss Nothing.</span>
        </h1>

        <p className="text-base sm:text-lg lg:text-2xl text-secondary max-w-3xl mx-auto mb-10 sm:mb-12 font-light leading-relaxed">
          Request metrics, browser performance, logs, anomaly insights and alerts for your APIs and web apps. Run it on your own
          infrastructure.
        </p>

        <div className="flex flex-col sm:flex-row justify-center gap-4">
          <Link
            href={ROUTES.auth.register}
            className="bg-primary text-on-primary px-6 sm:px-10 py-4 sm:py-5 rounded-xl text-base sm:text-lg font-bold transition-all shadow-[0_0_50px_-10px_rgba(255,69,0,0.2)] hover:scale-[1.02] hover:bg-primary flex items-center justify-center"
          >
            Get started free
          </Link>
          <a
            href={EXTERNAL_LINKS.docs}
            target="_blank"
            rel="noopener noreferrer"
            className="bg-white/5 border border-white/10 text-white px-6 sm:px-10 py-4 sm:py-5 rounded-xl text-base sm:text-lg font-semibold transition-all hover:bg-white/10 flex items-center justify-center"
          >
            Read the docs
          </a>
        </div>
      </div>

      <div className="max-w-350 mx-auto px-4 relative hidden lg:block">
        <div className="grid grid-cols-12 gap-4 min-h-140 xl:h-162.5">
          {/* Top Endpoints Panel */}
          <div className="col-span-3 bg-surface-container/60 backdrop-blur-xl rounded-2xl border border-white/10 flex flex-col overflow-hidden min-h-100">
            <div className="p-4 border-b border-white/10 flex justify-between items-center bg-white/5">
              <span className="font-mono text-[10px] uppercase tracking-widest font-bold text-primary">Slowest endpoints (p95)</span>
              <Network className="w-4 h-4 text-secondary" aria-hidden="true" />
            </div>
            <div className="grow p-5 font-mono text-[11px]">
              <ul className="space-y-5">
                <li className="space-y-1">
                  <div className="flex justify-between gap-2">
                    <span className="text-secondary truncate">
                      <span className="text-primary">GET</span> /users/:id
                    </span>
                    <span className="text-white">38ms</span>
                  </div>
                  <div className="w-full h-1 bg-white/5 rounded-full overflow-hidden">
                    <div className="h-full bg-primary/60 w-[30%]"></div>
                  </div>
                </li>
                <li className="space-y-1">
                  <div className="flex justify-between gap-2">
                    <span className="text-secondary truncate">
                      <span className="text-primary">POST</span> /orders
                    </span>
                    <span className="text-white">212ms</span>
                  </div>
                  <div className="w-full h-1 bg-white/5 rounded-full overflow-hidden">
                    <div className="h-full bg-primary/60 w-[85%]"></div>
                  </div>
                </li>
                <li className="space-y-1">
                  <div className="flex justify-between gap-2">
                    <span className="text-secondary truncate">
                      <span className="text-primary">GET</span> /search
                    </span>
                    <span className="text-white">96ms</span>
                  </div>
                  <div className="w-full h-1 bg-white/5 rounded-full overflow-hidden">
                    <div className="h-full bg-primary/60 w-[55%]"></div>
                  </div>
                </li>
                <li className="space-y-1">
                  <div className="flex justify-between gap-2">
                    <span className="text-secondary truncate">
                      <span className="text-primary">GET</span> /health
                    </span>
                    <span className="text-white">4ms</span>
                  </div>
                  <div className="w-full h-1 bg-white/5 rounded-full overflow-hidden">
                    <div className="h-full bg-primary/60 w-[5%]"></div>
                  </div>
                </li>
                <li className="space-y-1">
                  <div className="flex justify-between gap-2">
                    <span className="text-secondary truncate">
                      <span className="text-primary">PUT</span> /cart/:id
                    </span>
                    <span className="text-white">71ms</span>
                  </div>
                  <div className="w-full h-1 bg-white/5 rounded-full overflow-hidden">
                    <div className="h-full bg-primary/60 w-[45%]"></div>
                  </div>
                </li>
              </ul>
            </div>
          </div>
          {/* Main Dashboard Panel */}
          <div className="col-span-6 bg-surface-container/60 backdrop-blur-xl rounded-2xl border border-white/10 shadow-[0_0_50px_-10px_rgba(255,69,0,0.2)] flex flex-col overflow-hidden min-h-100">
            <div className="p-4 border-b border-white/10 flex justify-between items-center bg-white/5">
              <div className="flex gap-2">
                <div className="w-2.5 h-2.5 rounded-full bg-red-500/50"></div>
                <div className="w-2.5 h-2.5 rounded-full bg-amber-500/50"></div>
                <div className="w-2.5 h-2.5 rounded-full bg-emerald-500/50"></div>
              </div>
              <span className="font-mono text-[11px] font-medium text-secondary px-3 py-1 bg-white/5 rounded">
                Request latency (p50, p95, p99) · sample data
              </span>
              <div className="flex gap-3">
                <Calendar className="w-4 h-4 text-secondary" />
                <MoreHorizontal className="w-4 h-4 text-secondary" />
              </div>
            </div>
            <div className="grow p-8 flex flex-col">
              <div className="flex gap-8 mb-8">
                <div className="flex flex-col">
                  <span className="text-[10px] font-mono text-secondary uppercase font-bold">P99 Latency</span>
                  <span className="text-3xl font-black font-mono text-primary drop-shadow-[0_0_8px_currentColor]">124ms</span>
                </div>
                <div className="flex flex-col border-l border-white/10 pl-8">
                  <span className="text-[10px] font-mono text-secondary uppercase font-bold">Requests</span>
                  <span className="text-3xl font-black font-mono text-white">2.4k/min</span>
                </div>
                <div className="flex flex-col border-l border-white/10 pl-8">
                  <span className="text-[10px] font-mono text-secondary uppercase font-bold">Error Rate</span>
                  <span className="text-3xl font-black font-mono text-rose-500">0.4%</span>
                </div>
              </div>

              <div className="grow relative">
                <svg className="w-full h-full" preserveAspectRatio="none" viewBox="0 0 800 300">
                  <line stroke="white" strokeDasharray="4" strokeOpacity="0.05" x1="0" x2="800" y1="50" y2="50"></line>
                  <line stroke="white" strokeDasharray="4" strokeOpacity="0.05" x1="0" x2="800" y1="150" y2="150"></line>
                  <line stroke="white" strokeDasharray="4" strokeOpacity="0.05" x1="0" x2="800" y1="250" y2="250"></line>
                  <path
                    className="opacity-30"
                    d="M0,240 Q100,230 200,235 T400,210 T600,225 T800,220"
                    fill="none"
                    stroke="#ff4500"
                    strokeWidth="2"
                  ></path>
                  <path
                    className="opacity-60"
                    d="M0,200 Q100,180 200,195 T400,160 T600,185 T800,170"
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth="2"
                  ></path>
                  <path
                    className="drop-shadow-[0_0_8px_currentColor] text-primary"
                    d="M0,150 Q100,120 200,140 T400,80 T600,110 T800,100"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                  ></path>
                  <circle className="animate-ping" cx="400" cy="80" fill="#ff4500" r="4"></circle>
                  <circle cx="400" cy="80" fill="#ff4500" r="3"></circle>
                </svg>
                <div className="absolute left-1/2 top-10 -translate-x-1/2 bg-surface-container/80 backdrop-blur-xl p-3 rounded-lg border border-primary/40 text-[10px] font-mono z-10">
                  <div className="text-primary border-b border-white/10 pb-1 mb-1">12:00 UTC</div>
                  <div className="flex justify-between gap-4">
                    <span>P99:</span> <span className="text-white">124ms</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span>P95:</span> <span className="text-secondary">82ms</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Live Log Stream Panel */}
          <div className="col-span-3 bg-surface-container/60 backdrop-blur-xl rounded-2xl border border-white/10 flex flex-col overflow-hidden">
            <div className="p-4 border-b border-white/10 flex justify-between items-center bg-white/5">
              <span className="font-mono text-[10px] uppercase tracking-widest font-bold text-secondary">Request logs</span>
              <span className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                <span className="text-[9px] font-mono text-emerald-500 font-bold">CONNECTED</span>
              </span>
            </div>
            <div className="grow p-4 font-mono text-[10px] overflow-hidden">
              <div className="space-y-3">
                <div className="flex gap-2">
                  <span className="text-muted">12:44:01</span>
                  <span className="text-emerald-400">200</span>
                  <span className="text-secondary">GET /users/42 38ms</span>
                </div>
                <div className="flex gap-2">
                  <span className="text-muted">12:44:03</span>
                  <span className="text-amber-400">429</span>
                  <span className="text-secondary">POST /login 3ms</span>
                </div>
                <div className="flex gap-2">
                  <span className="text-muted">12:44:05</span>
                  <span className="text-emerald-400">201</span>
                  <span className="text-secondary">POST /orders 212ms</span>
                </div>
                <div className="flex gap-2">
                  <span className="text-muted">12:44:08</span>
                  <span className="text-rose-400">500</span>
                  <span className="text-secondary">GET /search 1.2s</span>
                </div>
                <div className="flex gap-2 opacity-60">
                  <span className="text-muted">12:44:09</span>
                  <span className="text-emerald-400">200</span>
                  <span className="text-secondary">GET /health 4ms</span>
                </div>
                <div className="flex gap-2 opacity-40">
                  <span className="text-muted">12:44:11</span>
                  <span className="text-emerald-400">204</span>
                  <span className="text-secondary">PUT /cart/7 71ms</span>
                </div>
                <div className="flex gap-2 opacity-20">
                  <span className="text-muted">12:44:12</span>
                  <span className="text-emerald-400">200</span>
                  <span className="text-secondary">GET /users/9 41ms</span>
                </div>
              </div>
            </div>
            <div className="p-3 bg-white/5 border-t border-white/10 flex gap-2">
              <div className="bg-black/50 border border-white/10 rounded px-2 py-1 text-[9px] font-mono text-primary">
                FILTER: status &gt;= 400
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

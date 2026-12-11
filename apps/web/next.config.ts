import path from 'node:path';
import type { NextConfig } from 'next';

// NEXT_PUBLIC_* values are inlined at build time. Without this one the dashboard can't reach the API.
if (!process.env.NEXT_PUBLIC_API_URL) {
  console.warn('\n[apexmonitor] NEXT_PUBLIC_API_URL is not set: this build of the dashboard cannot reach the API.\n');
}

const nextConfig: NextConfig = {
  // Self-contained server in .next/standalone for the Docker image (apps/web/Dockerfile).
  output: 'standalone',
  // npm workspaces hoist dependencies to the repo root, so trace files from there.
  outputFileTracingRoot: path.join(__dirname, '../../'),
  // The browser tests build into their own folder so they never overwrite a normal build.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Old URLs keep working: the trace list was a second copy of Logs, and Insights isn't AI.
  async redirects() {
    return [
      { source: '/traces', destination: '/logs', permanent: true },
      { source: '/traces/:id', destination: '/requests/:id', permanent: true },
      { source: '/ai-insights', destination: '/insights', permanent: true },
    ];
  },
};

export default nextConfig;

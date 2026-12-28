import { APP_CONSTANTS } from './shared/constants/app.constants';
import { env } from './shared/config/env.config';

const MIN_BUN_VERSION = '1.2.0';
const ARCHIVE = `wattpad-cli-v${APP_CONSTANTS.VERSION}.zip`;
const RELEASE = `https://github.com/${env.GITHUB_REPOSITORY}/releases/download/v${APP_CONSTANTS.VERSION}`;
const installerFiles = new URL('./distribution-assets/', import.meta.url);

function configureInstaller(source: string): string {
  return source
    .replaceAll('__VERSION__', APP_CONSTANTS.VERSION)
    .replaceAll('__GITHUB_REPOSITORY__', env.GITHUB_REPOSITORY)
    .replaceAll('__RENDER_BASE_URL__', env.RENDER_BASE_URL);
}

export async function startServer(): Promise<ReturnType<typeof Bun.serve>> {
  const ps1 = await Bun.file(new URL('install.ps1', installerFiles)).text();
  const sh = await Bun.file(new URL('install.sh', installerFiles)).text();
  const startedAt = Date.now();
  const startCpu = process.cpuUsage();
  let totalRequests = 0;
  let errorResponses = 0;
  let activeRequests = 0;

  const server = Bun.serve({
    port: Number(process.env.PORT) || 3000,
    hostname: '0.0.0.0',
    fetch(request) {
      totalRequests += 1;
      activeRequests += 1;
      const track = (response: Response): Response => {
        activeRequests = Math.max(0, activeRequests - 1);
        if (response.status >= 400) errorResponses += 1;
        return response;
      };
      const { pathname } = new URL(request.url);
      const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' };
      if (request.method !== 'GET' && request.method !== 'HEAD') return track(new Response('Method Not Allowed', { status: 405 }));
      if (pathname === '/health') return track(Response.json({ status: 'healthy', service: 'Wattpad CLI distribution', version: APP_CONSTANTS.VERSION }));
      if (pathname === '/metrics') {
        const mem = process.memoryUsage();
        const cpu = process.cpuUsage(startCpu);
        const uptimeSec = Math.max(0.001, (Date.now() - startedAt) / 1000);
        return track(Response.json({
          scope: 'distribution-server-only',
          note: 'Métricas reales del servidor de distribución de Wattpad CLI. No representa la carga interna de Wattpad.',
          version: APP_CONSTANTS.VERSION,
          uptimeSeconds: Math.round(uptimeSec),
          requestsTotal: totalRequests,
          requestsPerSecond: Math.round((totalRequests / uptimeSec) * 100) / 100,
          errorsTotal: errorResponses,
          activeConnections: activeRequests,
          memory: { rssBytes: mem.rss, heapUsedBytes: mem.heapUsed, heapTotalBytes: mem.heapTotal },
          cpuMs: { user: Math.round(cpu.user / 1000), system: Math.round(cpu.system / 1000) },
        }, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }));
      }
      if (pathname === '/cli/config') return track(Response.json({
        name: APP_CONSTANTS.NAME, version: APP_CONSTANTS.VERSION, minimumBunVersion: MIN_BUN_VERSION,
        package: ARCHIVE, downloadUrl: `${RELEASE}/${ARCHIVE}`, checksumUrl: `${RELEASE}/SHA256SUMS.txt`,
      }, { headers: jsonHeaders }));
      if (pathname === '/cli/install.ps1') return track(new Response(configureInstaller(ps1), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
      if (pathname === '/cli/install.sh') return track(new Response(configureInstaller(sh), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
      if (pathname === '/cli/download/' || pathname === `/cli/download/${ARCHIVE}`) return track(Response.redirect(`${RELEASE}/${ARCHIVE}`, 302));
      if (pathname === '/') return track(Response.json({
        name: 'Wattpad CLI distribution', version: APP_CONSTANTS.VERSION,
        repository: APP_CONSTANTS.REPOSITORY_URL, health: '/health', metrics: '/metrics', config: '/cli/config',
        install: { powershell: `irm ${env.RENDER_BASE_URL}/cli/install.ps1 | iex`, bash: `curl -fsSL ${env.RENDER_BASE_URL}/cli/install.sh | bash` },
      }, { headers: jsonHeaders }));
      return track(Response.json({ error: 'Not Found' }, { status: 404, headers: jsonHeaders }));
    },
  });
  console.log(`[Wattpad CLI Distribution] Listening on ${server.hostname}:${server.port}`);
  return server;
}

if (import.meta.main) startServer();

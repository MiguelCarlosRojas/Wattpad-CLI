import { APP_CONSTANTS } from './shared/constants/app.constants';

const OWNER = 'MiguelCarlosRojas';
const REPOSITORY = 'Wattpad-CLI';
const MIN_BUN_VERSION = '1.2.0';
const ARCHIVE = `wattpad-cli-v${APP_CONSTANTS.VERSION}.zip`;
const RELEASE = `https://github.com/${OWNER}/${REPOSITORY}/releases/download/v${APP_CONSTANTS.VERSION}`;
const installerFiles = new URL('./distribution-assets/', import.meta.url);

export async function startServer(): Promise<ReturnType<typeof Bun.serve>> {
  const ps1 = await Bun.file(new URL('install.ps1', installerFiles)).text();
  const sh = await Bun.file(new URL('install.sh', installerFiles)).text();
  const server = Bun.serve({
    port: Number(process.env.PORT) || 3000,
    hostname: '0.0.0.0',
    fetch(request) {
      const { pathname } = new URL(request.url);
      const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' };
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 });
      if (pathname === '/health') return Response.json({ status: 'healthy', service: 'Wattpad CLI distribution', version: APP_CONSTANTS.VERSION });
      if (pathname === '/cli/config') return Response.json({
        name: APP_CONSTANTS.NAME, version: APP_CONSTANTS.VERSION, minimumBunVersion: MIN_BUN_VERSION,
        package: ARCHIVE, downloadUrl: `${RELEASE}/${ARCHIVE}`, checksumUrl: `${RELEASE}/SHA256SUMS.txt`,
      }, { headers: jsonHeaders });
      if (pathname === '/cli/install.ps1') return new Response(ps1.replaceAll('__VERSION__', APP_CONSTANTS.VERSION), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      if (pathname === '/cli/install.sh') return new Response(sh.replaceAll('__VERSION__', APP_CONSTANTS.VERSION), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      if (pathname === '/cli/download/' || pathname === `/cli/download/${ARCHIVE}`) return Response.redirect(`${RELEASE}/${ARCHIVE}`, 302);
      if (pathname === '/') return Response.json({
        name: 'Wattpad CLI distribution', version: APP_CONSTANTS.VERSION,
        repository: `https://github.com/${OWNER}/${REPOSITORY}`, health: '/health', config: '/cli/config',
        install: { powershell: 'irm https://wattpad-cli.onrender.com/cli/install.ps1 | iex', bash: 'curl -fsSL https://wattpad-cli.onrender.com/cli/install.sh | bash' },
      }, { headers: jsonHeaders });
      return Response.json({ error: 'Not Found' }, { status: 404, headers: jsonHeaders });
    },
  });
  console.log(`[Wattpad CLI Distribution] Listening on ${server.hostname}:${server.port}`);
  return server;
}

if (import.meta.main) startServer();

/** Opens an ordinary public page in the user's default browser. No browser data is read. */
export function openExternalUrl(url: string): void {
  const parsed = new URL(url);
  const isWattpad = parsed.protocol === 'https:' && parsed.hostname === 'www.wattpad.com';
  const isProjectRelease = parsed.protocol === 'https:' && parsed.hostname === 'github.com' &&
    parsed.pathname.toLowerCase().startsWith('/miguelcarlosrojas/wattpad-cli/');
  if (!isWattpad && !isProjectRelease) {
    throw new Error('Solo se permiten páginas HTTPS oficiales de Wattpad o de las Releases de este proyecto.');
  }
  if (process.platform === 'win32') {
    const child = Bun.spawn(['cmd.exe', '/c', 'start', '', parsed.toString()], { stdio: ['ignore', 'ignore', 'ignore'] });
    child.unref();
  } else if (process.platform === 'darwin') {
    const child = Bun.spawn(['open', parsed.toString()], { stdio: ['ignore', 'ignore', 'ignore'] });
    child.unref();
  } else {
    const child = Bun.spawn(['xdg-open', parsed.toString()], { stdio: ['ignore', 'ignore', 'ignore'] });
    child.unref();
  }
}

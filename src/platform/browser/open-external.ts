/**
 * Abre un recurso externo en el navegador o un archivo local en el visor
 * predeterminado del sistema. No lee cookies ni datos del navegador.
 */
import fs from 'node:fs';
import path from 'node:path';
import { FileManager } from '../../infrastructure/filesystem/file-manager';

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];

function spawnOpener(target: string): void {
  if (process.platform === 'win32') {
    const child = Bun.spawn(['cmd.exe', '/c', 'start', '', target], { stdio: ['ignore', 'ignore', 'ignore'] });
    child.unref();
  } else if (process.platform === 'darwin') {
    const child = Bun.spawn(['open', target], { stdio: ['ignore', 'ignore', 'ignore'] });
    child.unref();
  } else {
    const child = Bun.spawn(['xdg-open', target], { stdio: ['ignore', 'ignore', 'ignore'] });
    child.unref();
  }
}

export function openExternalUrl(url: string): void {
  const parsed = new URL(url);
  const isWattpad = parsed.protocol === 'https:' && parsed.hostname === 'www.wattpad.com';
  const isProjectRelease = parsed.protocol === 'https:' && parsed.hostname === 'github.com' &&
    parsed.pathname.toLowerCase().startsWith('/miguelcarlosrojas/wattpad-cli/');
  if (!isWattpad && !isProjectRelease) {
    throw new Error('Solo se permiten páginas HTTPS oficiales de Wattpad o de las Releases de este proyecto.');
  }
  spawnOpener(parsed.toString());
}

/**
 * Abre una portada descargada con el visor de imágenes del sistema.
 * Solo acepta archivos de la caché de imágenes de la propia CLI.
 */
export function openLocalImageFile(filePath: string): void {
  const allowedRoot = path.resolve(FileManager.getRoot(), 'cache', 'images');
  const resolved = path.resolve(filePath);
  if (resolved !== allowedRoot && !resolved.startsWith(`${allowedRoot}${path.sep}`)) {
    throw new Error('Solo se pueden abrir imágenes descargadas por la CLI.');
  }
  if (!fs.existsSync(resolved)) throw new Error('La imagen ya no está disponible en la caché local.');
  if (!IMAGE_EXTENSIONS.includes(path.extname(resolved).toLowerCase())) {
    throw new Error('El archivo de la caché no es una imagen admitida.');
  }
  spawnOpener(resolved);
}

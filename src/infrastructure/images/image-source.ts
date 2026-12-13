/**
 * Normalización y validación de URLs de imágenes de Wattpad.
 *
 * Solo se descargan imágenes alojadas en dominios de Wattpad, y siempre a
 * partir de la URL devuelta por la API para la historia o el perfil real.
 * Nunca se sustituyen portadas ni se consultan CDNs de terceros.
 */

const WATTPAD_HOST = /(^|\.)wattpad\.com$/i;
const COVER_PATH = /^\/cover\/(\d+)-(\d+)(-[^/]*)?\.(jpe?g|png|webp)$/i;
const ALLOWED_EXTENSIONS = /\.(jpe?g|png|webp|gif)$/i;

/** Tamaños habituales servidos por el CDN de portadas de Wattpad. */
const COVER_SIZES = [256, 400, 512, 640, 720, 1024];

export function isWattpadImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && WATTPAD_HOST.test(parsed.hostname) && ALLOWED_EXTENSIONS.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Ajusta el sufijo de tamaño de las portadas de Wattpad al tamaño mínimo
 * necesario. Evita descargar originales de 1024 px para una miniatura.
 * Devuelve null si la URL no es una imagen de Wattpad válida.
 */
export function normalizeImageUrl(url: string, targetPixels = 512): string | null {
  if (!isWattpadImageUrl(url)) return null;
  const parsed = new URL(url);

  const match = parsed.pathname.match(COVER_PATH);
  if (match && /img\.wattpad\.com$/i.test(parsed.hostname)) {
    const [, id, currentSize, suffix = '', extension] = match;
    const current = Number(currentSize);
    const chosen = COVER_SIZES.find((candidate) => candidate >= targetPixels) ?? COVER_SIZES[COVER_SIZES.length - 1]!;
    // Nunca se pide una variante mayor que la que Wattpad ya ofrece: si la
    // actual es igual o menor que la necesaria, se descarga tal cual.
    if (Number.isFinite(current) && current <= chosen) return parsed.toString();
    parsed.pathname = `/cover/${id}-${chosen}${suffix}.${extension}`;
    return parsed.toString();
  }

  return parsed.toString();
}

/** Dominio visible para mensajes de diagnóstico (sin rutas ni parámetros). */
export function imageUrlHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

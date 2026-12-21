/**
 * Normalización y validación de URLs de imágenes de Wattpad.
 *
 * Solo se descargan imágenes alojadas en dominios oficiales de Wattpad:
 * - Portadas: `https://img.wattpad.com/cover/{id}-{size}-{suffix}.{ext}`
 * - Avatares: `https://img.wattpad.com/useravatar/{user}.{size}.{id}.{ext}`
 * - Fondos de perfil: `https://img.wattpad.com/userbg/...`
 * - Imágenes dentro de capítulos: proxy oficial Camo de Wattpad
 *   `https://img.wattpad.com/{sha1}/{hex}` (no llevan extensión de archivo).
 *
 * Nunca se descargan imágenes desde CDNs de terceros.
 */

const WATTPAD_HOST = /(^|\.)wattpad\.com$/i;
const IMG_WATTPAD_HOST = /^img\.wattpad\.com$/i;
const COVER_PATH = /^\/cover\/(\d+)-(\d+)(-[^/]*)?\.(jpe?g|png|webp)$/i;
const AVATAR_PATH = /^\/useravatar\/([^/]+?)\.(64|128|256|512)(\.[^/]+)?\.(jpe?g|png|webp)$/i;
const PROXY_MEDIA_PATH = /^\/[0-9a-f]{40}\/[0-9a-f]{8,}$/i;
const ALLOWED_EXTENSIONS = /\.(jpe?g|png|webp|gif)$/i;

/** Tamaños habituales servidos por el CDN de portadas de Wattpad. */
const COVER_SIZES = [256, 400, 512, 640, 720, 1024];

export function isWattpadImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !WATTPAD_HOST.test(parsed.hostname)) {
      return false;
    }
    if (ALLOWED_EXTENSIONS.test(parsed.pathname)) {
      return true;
    }
    // Proxy oficial de Wattpad para imágenes incrustadas en capítulos.
    if (IMG_WATTPAD_HOST.test(parsed.hostname) && PROXY_MEDIA_PATH.test(parsed.pathname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Ajusta el sufijo de tamaño de las portadas de Wattpad al tamaño mínimo
 * necesario (por compatibilidad con caché/pruebas). Nunca amplía una portada
 * que ya es pequeña.
 */
export function normalizeImageUrl(url: string, targetPixels = 512): string | null {
  if (!isWattpadImageUrl(url)) return null;
  const parsed = new URL(url);

  const match = parsed.pathname.match(COVER_PATH);
  if (match && IMG_WATTPAD_HOST.test(parsed.hostname)) {
    const [, id, currentSize, suffix = '', extension] = match;
    const current = Number(currentSize);
    const chosen = COVER_SIZES.find((candidate) => candidate >= targetPixels) ?? COVER_SIZES[COVER_SIZES.length - 1]!;
    if (Number.isFinite(current) && current <= chosen) return parsed.toString();
    parsed.pathname = `/cover/${id}-${chosen}${suffix}.${extension}`;
    return parsed.toString();
  }

  return parsed.toString();
}

/**
 * Devuelve las URLs candidatas de mayor a menor resolución real conocida en
 * el CDN oficial de Wattpad.
 *
 * Comprobado contra img.wattpad.com:
 * - Portadas `-256-` tienen variante real `-512-` (512×800 JPEG).
 *   Los sufijos 400/640/720/1024 suelen devolver el respaldo 256×400.
 * - Avatares `.128.` tienen variantes reales `.512.` (512×512) y `.256.` (256×256).
 * - Las imágenes de capítulo proxy (`/{sha1}/{hex}`) y fondos (`userbg/`) ya
 *   se sirven en su resolución original (hasta 1920×1920+).
 */
export function getHighResCandidates(url: string): string[] {
  if (!isWattpadImageUrl(url)) return [];
  const parsed = new URL(url);
  const candidates: string[] = [];

  if (IMG_WATTPAD_HOST.test(parsed.hostname)) {
    const coverMatch = parsed.pathname.match(COVER_PATH);
    if (coverMatch) {
      const [, id, currentSize, suffix = '', extension] = coverMatch;
      const current = Number(currentSize);
      if (Number.isFinite(current) && current < 512) {
        const hd = new URL(parsed.toString());
        hd.pathname = `/cover/${id}-512${suffix}.${extension}`;
        candidates.push(hd.toString());
      }
      candidates.push(parsed.toString());
      return dedupe(candidates);
    }

    const avatarMatch = parsed.pathname.match(AVATAR_PATH);
    if (avatarMatch) {
      const [, userPart, currentSize, idPart = '', extension] = avatarMatch;
      const current = Number(currentSize);
      if (Number.isFinite(current) && current < 512) {
        const hd512 = new URL(parsed.toString());
        hd512.pathname = `/useravatar/${userPart}.512${idPart}.${extension}`;
        candidates.push(hd512.toString());
      }
      if (Number.isFinite(current) && current < 256) {
        const hd256 = new URL(parsed.toString());
        hd256.pathname = `/useravatar/${userPart}.256${idPart}.${extension}`;
        candidates.push(hd256.toString());
      }
      candidates.push(parsed.toString());
      return dedupe(candidates);
    }
  }

  return [parsed.toString()];
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}

/** Dominio visible para mensajes de diagnóstico (sin rutas ni parámetros). */
export function imageUrlHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

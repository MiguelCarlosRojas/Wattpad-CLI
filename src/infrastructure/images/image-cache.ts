import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FileManager } from '../filesystem/file-manager';

/**
 * Caché en disco de imágenes de Wattpad.
 *
 * Cada variante de URL se guarda con su propia clave SHA-256, metadatos de
 * tipo, tamaño en bytes y dimensiones reales en píxeles (cuando están
 * disponibles) para nunca confundir una miniatura con una variante HD.
 */

export interface CachedImage {
  bytes: Buffer;
  contentType: string;
  sourceUrl: string;
  fetchedAt: string;
  path: string;
  width?: number;
  height?: number;
}

const METADATA_VERSION = 1;
const DEFAULT_TTL_MS = 14 * 24 * 60 * 60 * 1000;

interface CacheMetadata {
  version: number;
  url: string;
  contentType: string;
  extension: string;
  bytes: number;
  fetchedAt: string;
  width?: number;
  height?: number;
}

export class ImageDiskCache {
  constructor(private readonly root: string = ImageDiskCache.defaultRoot()) {}

  public static defaultRoot(): string {
    return path.join(FileManager.getRoot(), 'cache', 'images');
  }

  public getRoot(): string {
    return this.root;
  }

  public keyFor(url: string, variant?: string): string {
    const material = variant ? `${variant}|${url}` : url;
    return crypto.createHash('sha256').update(material).digest('hex');
  }

  /** Elimina toda la caché de imágenes en disco (solo tras confirmación explícita). */
  public clear(): { removedEntries: number; root: string } {
    let removedEntries = 0;
    try {
      if (fs.existsSync(this.root)) {
        for (const bucket of fs.readdirSync(this.root)) {
          const bucketDir = path.join(this.root, bucket);
          try {
            if (fs.statSync(bucketDir).isDirectory()) {
              removedEntries += fs.readdirSync(bucketDir).filter((f) => f.endsWith('.json')).length;
            }
          } catch {}
        }
        fs.rmSync(this.root, { recursive: true, force: true });
      }
    } catch {}
    return { removedEntries, root: this.root };
  }

  private directoryFor(url: string): string {
    return path.join(this.root, this.keyFor(url).slice(0, 2));
  }

  private metadataPath(url: string): string {
    return path.join(this.directoryFor(url), `${this.keyFor(url)}.json`);
  }

  /** Ruta del archivo si existe una copia válida en caché. */
  public filePath(url: string): string | null {
    const metadata = this.readMetadata(url);
    if (!metadata) return null;
    const file = path.join(this.directoryFor(url), `${this.keyFor(url)}.${metadata.extension}`);
    return fs.existsSync(file) ? file : null;
  }

  public read(url: string, maxAgeMs = DEFAULT_TTL_MS, now = Date.now()): CachedImage | null {
    const metadata = this.readMetadata(url);
    if (!metadata) return null;
    const fetchedAt = Date.parse(metadata.fetchedAt);
    if (!Number.isFinite(fetchedAt) || now - fetchedAt > maxAgeMs) return null;
    return this.load(url, metadata);
  }

  /** Devuelve la copia aunque haya expirado; se usa solo si la red falla. */
  public readStale(url: string): CachedImage | null {
    const metadata = this.readMetadata(url);
    return metadata ? this.load(url, metadata) : null;
  }

  public write(
    url: string,
    bytes: Buffer,
    contentType: string,
    now = new Date(),
    dimensions?: { width?: number; height?: number },
  ): CachedImage {
    const extension = extensionFor(contentType);
    const directory = this.directoryFor(url);
    fs.mkdirSync(directory, { recursive: true });

    const hash = this.keyFor(url);
    const file = path.join(directory, `${hash}.${extension}`);
    const temporary = path.join(directory, `${hash}.${extension}.tmp`);
    fs.writeFileSync(temporary, bytes);
    fs.renameSync(temporary, file);

    const metadata: CacheMetadata = {
      version: METADATA_VERSION,
      url,
      contentType,
      extension,
      bytes: bytes.length,
      fetchedAt: now.toISOString(),
      ...(dimensions?.width ? { width: dimensions.width } : {}),
      ...(dimensions?.height ? { height: dimensions.height } : {}),
    };
    const metadataFile = this.metadataPath(url);
    fs.writeFileSync(`${metadataFile}.tmp`, JSON.stringify(metadata, null, 2), 'utf8');
    fs.renameSync(`${metadataFile}.tmp`, metadataFile);

    return {
      bytes,
      contentType,
      sourceUrl: url,
      fetchedAt: metadata.fetchedAt,
      path: file,
      width: metadata.width,
      height: metadata.height,
    };
  }

  public stats(): { entries: number; bytes: number; root: string } {
    let entries = 0;
    let bytes = 0;
    try {
      if (!fs.existsSync(this.root)) return { entries, bytes, root: this.root };
      for (const bucket of fs.readdirSync(this.root)) {
        const bucketDir = path.join(this.root, bucket);
        if (!fs.statSync(bucketDir).isDirectory()) continue;
        for (const file of fs.readdirSync(bucketDir)) {
          if (!file.endsWith('.json')) continue;
          entries++;
          const metadata = safeJson<CacheMetadata>(path.join(bucketDir, file));
          if (metadata && Number.isFinite(metadata.bytes)) bytes += metadata.bytes;
        }
      }
    } catch {
      // Un fallo de lectura no debe romper la interfaz; el diagnóstico lo informa.
    }
    return { entries, bytes, root: this.root };
  }

  private readMetadata(url: string): CacheMetadata | null {
    const metadata = safeJson<CacheMetadata>(this.metadataPath(url));
    if (!metadata || metadata.version !== METADATA_VERSION || metadata.url !== url) return null;
    if (!['jpg', 'png', 'webp', 'gif'].includes(metadata.extension)) return null;
    return metadata;
  }

  private load(url: string, metadata: CacheMetadata): CachedImage | null {
    const file = path.join(this.directoryFor(url), `${this.keyFor(url)}.${metadata.extension}`);
    try {
      const bytes = fs.readFileSync(file);
      return {
        bytes,
        contentType: metadata.contentType,
        sourceUrl: url,
        fetchedAt: metadata.fetchedAt,
        path: file,
        width: metadata.width,
        height: metadata.height,
      };
    } catch {
      return null;
    }
  }
}

function safeJson<T>(file: string): T | null {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

function extensionFor(contentType: string): string {
  const normalized = contentType.toLowerCase();
  if (normalized.includes('png')) return 'png';
  if (normalized.includes('webp')) return 'webp';
  if (normalized.includes('gif')) return 'gif';
  return 'jpg';
}

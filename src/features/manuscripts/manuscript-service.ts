import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { FileManager } from '../../infrastructure/filesystem/file-manager';
import { StoryMetadata } from '../../shared/types/story.types';
import { StoryService } from '../my-stories/story-service';
import { sanitizeFileName } from '../../shared/utils/string-utils';

const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

function decodeXmlText(xml: string): string {
  const paragraphs = [...xml.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)].map(([, paragraph]) => {
    const withBreaks = paragraph!.replace(/<w:tab\b[^>]*\/?\s*>/g, '\t').replace(/<w:br\b[^>]*\/?\s*>/g, '\n');
    return withBreaks.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n))).replace(/&#x([\da-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)));
  });
  return paragraphs.join('\n\n').trim();
}

function readDocxDocument(buffer: Buffer): string {
  if (buffer.length < 22) throw new Error('El archivo DOCX no contiene una estructura ZIP válida.');
  const min = Math.max(0, buffer.length - 65_557);
  let eocd = -1;
  for (let offset = buffer.length - 22; offset >= min; offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) throw new Error('No se encontró el directorio del paquete DOCX.');
  const entries = buffer.readUInt16LE(eocd + 10);
  let cursor = buffer.readUInt32LE(eocd + 16);
  for (let index = 0; index < entries; index++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('El directorio DOCX está dañado.');
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    cursor += 46 + nameLength + extraLength + commentLength;
    if (name !== 'word/document.xml') continue;
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('La sección de documento DOCX está dañada.');
    const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    const xml = method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : null;
    if (!xml) throw new Error(`El formato de compresión DOCX ${method} no está soportado.`);
    return decodeXmlText(xml.toString('utf8'));
  }
  throw new Error('El DOCX no contiene word/document.xml.');
}

export class ManuscriptService {
  public static importDocument(filePath: string): { title: string; content: string; source: string } {
    const resolved = path.resolve(filePath.trim());
    const ext = path.extname(resolved).toLowerCase();
    if (!['.txt', '.md', '.markdown', '.docx'].includes(ext)) throw new Error('Formatos admitidos: .txt, .md, .markdown y .docx.');
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > MAX_DOCUMENT_BYTES) throw new Error('El documento no es un archivo válido o excede 25 MiB.');
    const content = ext === '.docx' ? readDocxDocument(fs.readFileSync(resolved)) : fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, '');
    if (!content.trim()) throw new Error('El documento no contiene texto importable.');
    return { title: path.basename(resolved, ext), content, source: resolved };
  }

  public static exportStory(story: StoryMetadata): string { return StoryService.exportStory(story); }

  public static backupStory(story: StoryMetadata): string {
    const source = FileManager.getStoryDir(story.title || story.id);
    if (!fs.existsSync(path.join(source, 'story.json'))) {
      throw new Error('No existe un manuscrito local que copiar. Guarda primero la historia.');
    }
    const backupsRoot = path.join(FileManager.getRoot(), 'backups');
    const safeTitle = sanitizeFileName(story.title || story.id) || 'manuscrito';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const destination = path.join(backupsRoot, `${safeTitle}-${stamp}`);
    fs.mkdirSync(backupsRoot, { recursive: true });
    fs.cpSync(source, destination, { recursive: true });
    return destination;
  }

  public static listChapterBackups(storyTitleOrId: string, chapterFilePath: string): string[] {
    const backupDir = path.join(FileManager.getStoryDir(storyTitleOrId), 'backups');
    if (!fs.existsSync(backupDir)) return [];
    const prefix = `${path.basename(chapterFilePath)}.`;
    return fs.readdirSync(backupDir).filter((name) => name.startsWith(prefix) && name.endsWith('.bak'))
      .map((name) => path.join(backupDir, name)).sort().reverse();
  }

  public static readBackup(filePath: string): string {
    const resolved = path.resolve(filePath);
    if (!resolved.toLowerCase().endsWith('.bak')) throw new Error('La ruta no identifica una copia de seguridad.');
    return fs.readFileSync(resolved, 'utf8');
  }
}

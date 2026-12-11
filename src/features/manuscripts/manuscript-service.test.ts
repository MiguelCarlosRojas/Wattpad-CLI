import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ManuscriptService } from './manuscript-service';

const files: string[] = [];
afterEach(() => { for (const file of files.splice(0)) try { fs.unlinkSync(file); } catch {} });

function minimalDocx(xml: string): Buffer {
  const name = Buffer.from('word/document.xml');
  const data = Buffer.from(xml);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6);
  local.writeUInt16LE(0, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0, 8);
  central.writeUInt16LE(0, 10); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + data.length, 16);
  return Buffer.concat([local, name, data, central, name, end]);
}

function tempFile(ext: string, contents: Buffer | string): string {
  const file = path.join(os.tmpdir(), `wattpad-import-${crypto.randomUUID()}${ext}`);
  fs.writeFileSync(file, contents); files.push(file); return file;
}

describe('Manuscript import', () => {
  it('imports UTF-8 text and markdown without altering content', () => {
    const file = tempFile('.md', '\uFEFF# Chapter\n\nA paragraph.');
    const imported = ManuscriptService.importDocument(file);
    expect(imported.title).toMatch(/^wattpad-import-/);
    expect(imported.content).toBe('# Chapter\n\nA paragraph.');
  });

  it('extracts paragraphs and basic entities from a DOCX document part', () => {
    const xml = '<w:document xmlns:w="x"><w:body><w:p><w:r><w:t>First &amp; foremost</w:t></w:r></w:p><w:p><w:r><w:t>Second</w:t></w:r></w:p></w:body></w:document>';
    const imported = ManuscriptService.importDocument(tempFile('.docx', minimalDocx(xml)));
    expect(imported.content).toBe('First & foremost\n\nSecond');
  });

  it('rejects unsupported extensions and corrupt DOCX archives', () => {
    expect(() => ManuscriptService.importDocument(tempFile('.pdf', 'x'))).toThrow('Formatos admitidos');
    expect(() => ManuscriptService.importDocument(tempFile('.docx', 'not zip'))).toThrow('estructura ZIP');
  });
});

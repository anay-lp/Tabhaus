import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * A small zip reader (stored and deflated entries), so Word files and extension packages open the same
 * way on every OS without relying on an `unzip` program being installed.
 */

export interface ZipEntry {
  name: string;
  data: () => Buffer;
}

export function readZip(buf: Buffer): ZipEntry[] {
  // The end-of-central-directory record is in the last 64 KB + 22 bytes.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a zip file.');
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  // Data in front of the zip (a .crx header) shifts every offset by the same amount.
  const shift = eocd - (cdOffset + cdSize);
  const entries: ZipEntry[] = [];
  let p = cdOffset + shift;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Damaged zip file.');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42) + shift;
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    entries.push({
      name,
      data: () => {
        if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('Damaged zip file.');
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(start, start + compSize);
        if (method === 0) return Buffer.from(raw);
        if (method === 8) return zlib.inflateRawSync(raw);
        throw new Error(`Unsupported zip compression (${method}).`);
      },
    });
  }
  return entries;
}

/** Extracts every file under `dest`. Entries that would land outside it are refused. */
export async function extractZip(buf: Buffer, dest: string): Promise<void> {
  const root = path.resolve(dest);
  for (const e of readZip(buf)) {
    const target = path.resolve(root, e.name);
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error(`Unsafe path in archive: ${e.name}`);
    if (e.name.endsWith('/')) {
      await fs.mkdir(target, { recursive: true });
      continue;
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, e.data());
  }
}

/** Plain text of a .docx or .odt file: paragraphs and line breaks kept, markup dropped. */
export function officeText(buf: Buffer): string {
  const entries = readZip(buf);
  const doc = entries.find((e) => e.name === 'word/document.xml') ?? entries.find((e) => e.name === 'content.xml');
  if (!doc) throw new Error('No document text found in that file.');
  const xml = doc.data().toString('utf8');
  return xml
    .replace(/<w:tab\/>|<text:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>|<text:line-break\/>/g, '\n')
    .replace(/<\/w:p>|<\/text:p>|<\/text:h>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

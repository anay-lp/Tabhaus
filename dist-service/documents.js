"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.escapeHtml = escapeHtml;
exports.parseMarkdown = parseMarkdown;
exports.markdownToHtml = markdownToHtml;
exports.tableHtml = tableHtml;
exports.htmlPage = htmlPage;
exports.toWinAnsi = toWinAnsi;
exports.markdownToPdf = markdownToPdf;
exports.parseCsv = parseCsv;
exports.toCsv = toCsv;
exports.rowsToXlsx = rowsToXlsx;
const node_zlib_1 = __importDefault(require("node:zlib"));
const pdf_lib_1 = require("pdf-lib");
function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
const splitRow = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
function parseMarkdown(md) {
    const blocks = [];
    const lines = md.replace(/\r/g, '').split('\n');
    let para = [];
    const flush = () => {
        if (para.length)
            blocks.push({ kind: 'para', text: para.join(' ') });
        para = [];
    };
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*```/.test(line)) {
            flush();
            const code = [];
            while (++i < lines.length && !/^\s*```/.test(lines[i]))
                code.push(lines[i]);
            blocks.push({ kind: 'code', text: code.join('\n') });
            continue;
        }
        const h = line.match(/^(#{1,6})\s+(.*)$/);
        const item = line.match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
        if (h) {
            flush();
            blocks.push({ kind: 'heading', level: h[1].length, text: h[2].trim() });
        }
        else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
            flush();
            blocks.push({ kind: 'rule' });
        }
        else if (/^\s*\|/.test(line) && /^\s*\|?[\s:|-]+$/.test(lines[i + 1] || '') && (lines[i + 1] || '').includes('-')) {
            flush();
            const rows = [splitRow(line)];
            i++;
            while (i + 1 < lines.length && /^\s*\|/.test(lines[i + 1]))
                rows.push(splitRow(lines[++i]));
            blocks.push({ kind: 'table', rows });
        }
        else if (item) {
            flush();
            blocks.push({ kind: 'item', text: item[2].trim(), marker: /\d/.test(item[1]) ? item[1] : '•' });
        }
        else if (!line.trim()) {
            flush();
        }
        else {
            para.push(line.trim());
        }
    }
    flush();
    return blocks;
}
function inlineHtml(text) {
    return escapeHtml(text)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" rel="noreferrer">$1</a>');
}
function markdownToHtml(md) {
    let html = '';
    let list = '';
    for (const b of parseMarkdown(md)) {
        const want = b.kind === 'item' ? (b.marker === '•' ? 'ul' : 'ol') : '';
        if (list && list !== want) {
            html += `</${list}>`;
            list = '';
        }
        if (want && !list) {
            html += `<${want}>`;
            list = want;
        }
        if (b.kind === 'heading')
            html += `<h${b.level}>${inlineHtml(b.text)}</h${b.level}>`;
        else if (b.kind === 'para')
            html += `<p>${inlineHtml(b.text)}</p>`;
        else if (b.kind === 'item')
            html += `<li>${inlineHtml(b.text)}</li>`;
        else if (b.kind === 'code')
            html += `<pre><code>${escapeHtml(b.text)}</code></pre>`;
        else if (b.kind === 'rule')
            html += '<hr>';
        else
            html += tableHtml(b.rows, inlineHtml);
    }
    return list ? `${html}</${list}>` : html;
}
function tableHtml(rows, fmt = escapeHtml) {
    const [head = [], ...body] = rows;
    const tr = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${fmt(String(c ?? ''))}</${tag}>`).join('')}</tr>`;
    return `<div class="t"><table><thead>${tr(head, 'th')}</thead><tbody>${body.map((r) => tr(r, 'td')).join('')}</tbody></table></div>`;
}
function htmlPage(title, body) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1c1f24;--mut:#5d6672;--line:#dfe3e8;--code:#f4f6f8;--a:#1d62d6}
@media(prefers-color-scheme:dark){:root{--bg:#15171b;--fg:#e6e8eb;--mut:#9aa3ad;--line:#2c3138;--code:#1e2228;--a:#7ab0ff}}
body{background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:860px;margin:40px auto;padding:0 24px}
a{color:var(--a)}pre,code{background:var(--code);border-radius:6px;font:13px/1.5 ui-monospace,Menlo,monospace}code{padding:1px 5px}pre{padding:14px;overflow:auto}pre code{padding:0}
.t{overflow:auto}table{border-collapse:collapse;min-width:50%}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}th{background:var(--code)}hr{border:0;border-top:1px solid var(--line)}
</style></head><body>${body}</body></html>`;
}
// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------
const REPLACEMENTS = {
    '→': '->', '←': '<-', '≤': '<=', '≥': '>=', '≠': '!=', '✓': '[x]', '✔': '[x]', '✗': '[ ]', '−': '-', '\u00a0': ' ', '\t': '    ',
};
/** Standard PDF fonts only encode WinAnsi; anything else makes pdf-lib throw. */
function toWinAnsi(text, font) {
    let out = '';
    for (const ch of text.normalize('NFC')) {
        const c = REPLACEMENTS[ch] ?? ch;
        try {
            font.encodeText(c);
            out += c;
        }
        catch {
            const base = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
            try {
                font.encodeText(base);
                out += base;
            }
            catch {
                if (!/\p{Extended_Pictographic}|\p{M}|\u200d|\ufe0f/u.test(ch))
                    out += '?';
            }
        }
    }
    return out;
}
const stripInline = (t) => t.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)');
async function markdownToPdf(title, md) {
    const pdf = await pdf_lib_1.PDFDocument.create();
    pdf.setTitle(title);
    const regular = await pdf.embedFont(pdf_lib_1.StandardFonts.Helvetica);
    const bold = await pdf.embedFont(pdf_lib_1.StandardFonts.HelveticaBold);
    const mono = await pdf.embedFont(pdf_lib_1.StandardFonts.Courier);
    const W = 595.28;
    const H = 841.89;
    const M = 56;
    let page = pdf.addPage([W, H]);
    let y = H - M;
    const need = (h) => {
        if (y - h < M) {
            page = pdf.addPage([W, H]);
            y = H - M;
        }
    };
    const wrap = (text, font, size, width) => {
        const lines = [];
        let cur = '';
        for (let word of text.split(/\s+/).filter(Boolean)) {
            while (font.widthOfTextAtSize(word, size) > width) {
                let n = word.length - 1;
                while (n > 1 && font.widthOfTextAtSize(word.slice(0, n), size) > width)
                    n--;
                if (cur)
                    lines.push(cur);
                cur = '';
                lines.push(word.slice(0, n));
                word = word.slice(n);
            }
            const test = cur ? `${cur} ${word}` : word;
            if (font.widthOfTextAtSize(test, size) > width) {
                lines.push(cur);
                cur = word;
            }
            else
                cur = test;
        }
        if (cur)
            lines.push(cur);
        return lines;
    };
    const write = (raw, font, size, indent = 0, after = 6, marker = '') => {
        const lines = wrap(toWinAnsi(raw.replace(/\n/g, ' '), font), font, size, W - 2 * M - indent);
        lines.forEach((line, i) => {
            need(size * 1.45);
            y -= size * 1.45;
            if (i === 0 && marker)
                page.drawText(toWinAnsi(marker, font), { x: M + indent - 16, y, size, font });
            page.drawText(line, { x: M + indent, y, size, font, color: (0, pdf_lib_1.rgb)(0.13, 0.15, 0.18) });
        });
        y -= after;
    };
    write(title, bold, 20, 0, 10);
    need(12);
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: (0, pdf_lib_1.rgb)(0.82, 0.85, 0.88) });
    y -= 10;
    const blocks = parseMarkdown(md);
    const first = blocks[0];
    if (first?.kind === 'heading' && first.text.trim().toLowerCase() === title.trim().toLowerCase())
        blocks.shift();
    for (const b of blocks) {
        if (b.kind === 'heading') {
            y -= 6;
            need(40);
            write(stripInline(b.text), bold, b.level <= 1 ? 16 : b.level === 2 ? 14 : 12, 0, 4);
        }
        else if (b.kind === 'para')
            write(stripInline(b.text), regular, 10.5);
        else if (b.kind === 'item')
            write(stripInline(b.text), regular, 10.5, 18, 3, b.marker);
        else if (b.kind === 'code') {
            for (const line of b.text.split('\n')) {
                const clean = toWinAnsi(line, mono);
                const per = Math.floor((W - 2 * M) / mono.widthOfTextAtSize('m', 9));
                for (let i = 0; i === 0 || i < clean.length; i += per) {
                    need(13);
                    y -= 13;
                    page.drawText(clean.slice(i, i + per), { x: M, y, size: 9, font: mono });
                }
            }
            y -= 8;
        }
        else if (b.kind === 'rule')
            y -= 10;
        else {
            const cols = Math.max(1, ...b.rows.map((r) => r.length));
            const cw = (W - 2 * M) / cols;
            b.rows.forEach((row, ri) => {
                const f = ri === 0 ? bold : regular;
                const cells = Array.from({ length: cols }, (_, c) => wrap(toWinAnsi(stripInline(row[c] ?? ''), f), f, 9, cw - 8));
                const h = Math.max(1, ...cells.map((c) => c.length)) * 12 + 5;
                need(h);
                cells.forEach((lines, c) => lines.forEach((l, li) => page.drawText(l, { x: M + c * cw + 4, y: y - 11 - li * 12, size: 9, font: f })));
                y -= h;
                page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: (0, pdf_lib_1.rgb)(0.85, 0.87, 0.9) });
            });
            y -= 8;
        }
    }
    const pages = pdf.getPages();
    pages.forEach((p, i) => p.drawText(`${i + 1} / ${pages.length}`, { x: W / 2 - 10, y: 28, size: 8, font: regular, color: (0, pdf_lib_1.rgb)(0.5, 0.53, 0.56) }));
    return Buffer.from(await pdf.save());
}
function parseCsv(text) {
    const rows = [];
    let row = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') {
                cur += '"';
                i++;
            }
            else if (ch === '"')
                quoted = false;
            else
                cur += ch;
        }
        else if (ch === '"')
            quoted = true;
        else if (ch === ',') {
            row.push(cur);
            cur = '';
        }
        else if (ch === '\n') {
            row.push(cur.replace(/\r$/, ''));
            rows.push(row);
            row = [];
            cur = '';
        }
        else
            cur += ch;
    }
    if (cur || row.length) {
        row.push(cur.replace(/\r$/, ''));
        rows.push(row);
    }
    return rows;
}
function toCsv(rows) {
    const esc = (c) => {
        const s = c === null ? '' : String(c);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return rows.map((r) => r.map(esc).join(',')).join('\n') + '\n';
}
const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++)
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();
function crc32(buf) {
    let c = 0xffffffff;
    for (const b of buf)
        c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}
function zip(files) {
    const parts = [];
    const central = [];
    let offset = 0;
    for (const f of files) {
        const name = Buffer.from(f.name);
        const packed = node_zlib_1.default.deflateRawSync(f.data);
        const meta = Buffer.alloc(26);
        meta.writeUInt16LE(20, 0);
        meta.writeUInt16LE(8, 4);
        meta.writeUInt16LE(0x21, 8);
        meta.writeUInt32LE(crc32(f.data), 10);
        meta.writeUInt32LE(packed.length, 14);
        meta.writeUInt32LE(f.data.length, 18);
        meta.writeUInt16LE(name.length, 22);
        const local = Buffer.concat([Buffer.from('504b0304', 'hex'), meta, name, packed]);
        const tail = Buffer.alloc(14);
        tail.writeUInt32LE(offset, 10);
        central.push(Buffer.concat([Buffer.from('504b01021400', 'hex'), meta, tail, name]));
        parts.push(local);
        offset += local.length;
    }
    const cd = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(cd.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, cd, end]);
}
function colName(i) {
    let s = '';
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26))
        s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
}
/** Single-sheet workbook. Text is written as inline strings, so cell text is never executed as a formula. */
function rowsToXlsx(rows, sheetName = 'Sheet1') {
    const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const cell = (c, r, i) => {
        const ref = `${colName(i)}${r + 1}`;
        const style = r === 0 ? ' s="1"' : '';
        if (c === null || c === '')
            return '';
        if (typeof c === 'boolean')
            return `<c r="${ref}"${style} t="b"><v>${c ? 1 : 0}</v></c>`;
        const numeric = typeof c === 'number' ? Number.isFinite(c) : r > 0 && /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(c);
        if (numeric)
            return `<c r="${ref}"${style}><v>${c}</v></c>`;
        // eslint-disable-next-line no-control-regex
        const text = escapeHtml(String(c)).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
        return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
    };
    const sheet = `${X}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows
        .map((r, ri) => `<row r="${ri + 1}">${r.map((c, i) => cell(c, ri, i)).join('')}</row>`)
        .join('')}</sheetData></worksheet>`;
    const safeName = escapeHtml(sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1');
    const ns = 'http://schemas.openxmlformats.org';
    return zip([
        ['[Content_Types].xml', `${X}<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
        ['_rels/.rels', `${X}<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
        ['xl/workbook.xml', `${X}<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets><sheet name="${safeName}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
        ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${ns}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
        ['xl/styles.xml', `${X}<styleSheet xmlns="${ns}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`],
        ['xl/worksheets/sheet1.xml', sheet],
    ].map(([name, data]) => ({ name, data: Buffer.from(data) })));
}

/**
 * Local export of sanitized documents (.txt and .pdf).
 *
 * The PDF writer is deliberately dependency-free: it emits a plain PDF 1.4 file
 * using the 14 standard fonts, so nothing is fetched and no third-party code
 * touches the text. Callers must pass already-sanitized text and title.
 *
 * Limitation: standard fonts only cover WinAnsi (≈ Latin-1). Accents are
 * decomposed to their base letter; anything else outside that range becomes '?'.
 */

const PAGE_W = 595.28; // A4 in points
const PAGE_H = 841.89;
const MARGIN = 54;
const BODY_SIZE = 10;
const BODY_LEADING = 13;
const COURIER_ADVANCE = 0.6; // Courier glyphs are 600/1000 em
const BODY_COLS = Math.floor((PAGE_W - 2 * MARGIN) / (BODY_SIZE * COURIER_ADVANCE));
const TITLE_MAX_CHARS = 60;
const HEADER_HEIGHT = 44;
const FOOTER_Y = MARGIN / 2;

export function safeFilename(title: string): string {
  return title.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'document';
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function exportSanitizedTxt(text: string, sanitizedTitle: string): void {
  downloadBlob(new Blob([text], { type: 'text/plain' }), `${safeFilename(sanitizedTitle)}.sanitized.txt`);
}

export function exportSanitizedPdf(text: string, sanitizedTitle: string, now = new Date()): void {
  const bytes = buildSanitizedPdf(text, sanitizedTitle, now);
  downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${safeFilename(sanitizedTitle)}.sanitized.pdf`);
}

/** Map text to WinAnsi-safe characters (one char per output byte). */
export function toWinAnsi(s: string): string {
  let out = '';
  for (const ch of s.normalize('NFKD')) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x300 && c <= 0x36f) continue; // combining marks left over from NFKD
    if (c === 0x09) out += '    ';
    else if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff)) out += ch;
    else if (c === 0x2018 || c === 0x2019) out += "'";
    else if (c === 0x201c || c === 0x201d) out += '"';
    else if (c === 0x2013 || c === 0x2014) out += '-';
    else if (c === 0x2026) out += '...';
    else out += '?';
  }
  return out;
}

/** Word-wrap to a fixed column count, preserving blank lines; hard-breaks overlong words. */
export function wrapLines(text: string, cols: number): string[] {
  const lines: string[] = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const para = toWinAnsi(raw).replace(/\s+$/, '');
    if (!para) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      if ((line + word).length <= cols) {
        line += word;
        continue;
      }
      if (line.trim()) lines.push(line.replace(/\s+$/, ''));
      line = /^\s+$/.test(word) ? '' : word;
      while (line.length > cols) {
        lines.push(line.slice(0, cols));
        line = line.slice(cols);
      }
    }
    lines.push(line.replace(/\s+$/, ''));
  }
  return lines;
}

const esc = (s: string) => s.replace(/[\\()]/g, (m) => '\\' + m);
const num = (n: number) => n.toFixed(2).replace(/\.?0+$/, '');

function pdfDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

/** Build a complete PDF file. Pure — exposed for tests. */
export function buildSanitizedPdf(text: string, sanitizedTitle: string, now = new Date()): Uint8Array<ArrayBuffer> {
  let title = toWinAnsi(sanitizedTitle.trim() || 'Sanitized document');
  if (title.length > TITLE_MAX_CHARS) title = title.slice(0, TITLE_MAX_CHARS - 3) + '...';
  const subtitle = `Sanitized by SplitShield - placeholders replace sensitive values - ${now.toISOString().slice(0, 10)}`;

  // Paginate: the first page loses room to the header.
  const lines = wrapLines(text, BODY_COLS);
  const top = PAGE_H - MARGIN;
  const bottom = MARGIN + 10;
  const perPage = (first: boolean) => Math.max(1, Math.floor((top - (first ? HEADER_HEIGHT : 0) - bottom) / BODY_LEADING) + 1);
  const pages: string[][] = [];
  for (let i = 0; i < lines.length || pages.length === 0; ) {
    const n = perPage(pages.length === 0);
    pages.push(lines.slice(i, i + n));
    i += n;
  }

  const streams = pages.map((pageLines, idx) => {
    const ops: string[] = [];
    let y = top;
    if (idx === 0) {
      ops.push(`BT /F2 14 Tf ${num(MARGIN)} ${num(y - 14)} Td (${esc(title)}) Tj ET`);
      ops.push(`0.45 g BT /F3 8 Tf ${num(MARGIN)} ${num(y - 28)} Td (${esc(subtitle)}) Tj ET 0 g`);
      ops.push(`0.8 G 0.5 w ${num(MARGIN)} ${num(y - 36)} m ${num(PAGE_W - MARGIN)} ${num(y - 36)} l S`);
      y -= HEADER_HEIGHT;
    }
    ops.push(`BT /F1 ${BODY_SIZE} Tf ${BODY_LEADING} TL ${num(MARGIN)} ${num(y - BODY_SIZE)} Td`);
    pageLines.forEach((l, i) => ops.push(`${i ? 'T* ' : ''}(${esc(l)}) Tj`));
    ops.push('ET');
    const footer = `Page ${idx + 1} / ${pages.length}`;
    ops.push(`0.45 g BT /F3 8 Tf ${num(PAGE_W - MARGIN - footer.length * 4.2)} ${num(FOOTER_Y)} Td (${footer}) Tj ET`);
    return ops.join('\n');
  });

  // Object numbering: 1 catalog, 2 pages, 3-5 fonts, 6 info, then (content, page) pairs.
  const objs: string[] = [];
  const pageIds = pages.map((_, i) => 8 + i * 2);
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objs[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[6] = `<< /Title (${esc(title)}) /Creator (SplitShield) /Producer (SplitShield) /CreationDate (${pdfDate(now)}) >>`;
  streams.forEach((s, i) => {
    const contentId = 7 + i * 2;
    objs[contentId] = `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
    objs[contentId + 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(PAGE_W)} ${num(PAGE_H)}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentId} 0 R >>`;
  });

  // Every character is a single byte (WinAnsi), so string length == byte offset.
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  for (let id = 1; id < objs.length; id++) {
    offsets[id] = out.length;
    out += `${id} 0 obj\n${objs[id]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objs.length; id++) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

import { describe, expect, it } from 'vitest';
import { buildSanitizedPdf, safeFilename, toWinAnsi, wrapLines } from '../../src/lib/exportDocument';
import { tokenize } from '../../src/lib/tokenizer';

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');
const NOW = new Date('2026-11-26T10:00:00Z');

describe('sanitized PDF export', () => {
  it('produces a structurally valid PDF with a correct xref table', () => {
    const pdf = latin1(buildSanitizedPdf('Hello {{PERSON_1}}', 'Invoice {{PERSON_1}}', NOW));
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    const startxref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(startxref, startxref + 4)).toBe('xref');
    // Every xref entry points at the start of its object
    const entries = [...pdf.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    entries.forEach((off, i) => expect(pdf.slice(off).startsWith(`${i + 1} 0 obj`)).toBe(true));
    // Stream /Length matches the bytes between stream/endstream
    for (const m of pdf.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)) expect(m[2]!.length).toBe(Number(m[1]));
    expect(pdf).toContain('(Hello {{PERSON_1}}) Tj');
    expect(pdf).toContain('/Title (Invoice {{PERSON_1}})');
  });

  it('paginates long documents', () => {
    const text = Array.from({ length: 200 }, (_, i) => `Line ${i}`).join('\n');
    const pdf = latin1(buildSanitizedPdf(text, 'Long', NOW));
    const pages = Number(/\/Type \/Pages .*\/Count (\d+)/.exec(pdf)![1]);
    expect(pages).toBeGreaterThan(2);
    expect(pdf).toContain(`(Page ${pages} / ${pages})`);
    expect(pdf).toContain('(Line 199)');
  });

  it('escapes PDF string delimiters and replaces non-WinAnsi characters', () => {
    const pdf = latin1(buildSanitizedPdf('a (b) \\c Café 東京 “q”', 't', NOW));
    expect(pdf).toContain('(a \\(b\\) \\\\c Cafe ?? "q")');
  });

  it('never embeds raw PII when given tokenized text and title', () => {
    const raw = 'Asha Rao paid from 9876543210';
    const tok = tokenize(raw, { caseId: 'X', candidates: [{ text: 'Asha Rao', category: 'PERSON', source: 'model' }] });
    const pdf = latin1(buildSanitizedPdf(tok.sanitizedText, tok.sanitizedText, NOW));
    expect(pdf).not.toContain('Asha');
    expect(pdf).not.toContain('9876543210');
  });
});

describe('helpers', () => {
  it('wraps on word boundaries, hard-breaks long words and keeps blank lines', () => {
    expect(wrapLines('aaa bbb ccc\n\nddddddddd', 7)).toEqual(['aaa bbb', 'ccc', '', 'ddddddd', 'dd']);
  });
  it('maps typographic characters to WinAnsi', () => {
    expect(toWinAnsi('naïve – ok…')).toBe('naive - ok...');
  });
  it('builds safe filenames', () => {
    expect(safeFilename('Invoice {{PERSON_1}} / 2026')).toBe('Invoice_PERSON_1_2026');
    expect(safeFilename('???')).toBe('document');
  });
});

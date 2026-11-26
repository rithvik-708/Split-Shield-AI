import { describe, expect, it } from 'vitest';
import { collectSpans, resolveOverlaps, tokenize, tokenizeFreeText, validateCandidates } from '../../src/lib/tokenizer';
import type { EntityCandidate } from '../../src/types/splitshield';

const DOC = 'John Smith signed a rental agreement with ABC Properties at Hyderabad. His phone number is 9876543210.';
const CANDS: EntityCandidate[] = [
  { text: 'John Smith', category: 'PERSON', source: 'model' },
  { text: 'ABC Properties', category: 'PERSON', source: 'model' },
  { text: 'Hyderabad', category: 'ADDRESS', source: 'model' },
];

describe('tokenize', () => {
  it('produces the canonical example from the spec', () => {
    const r = tokenize(DOC, { caseId: 'c1', candidates: CANDS });
    expect(r.sanitizedText).toBe(
      '{{PERSON_1}} signed a rental agreement with {{PERSON_2}} at {{ADDRESS_1}}. His phone number is {{PHONE_1}}.',
    );
    const map = Object.fromEntries(r.mappings.map((m) => [m.placeholder, m.original]));
    expect(map).toEqual({
      '{{PERSON_1}}': 'John Smith',
      '{{PERSON_2}}': 'ABC Properties',
      '{{ADDRESS_1}}': 'Hyderabad',
      '{{PHONE_1}}': '9876543210',
    });
  });

  it('maps duplicate occurrences to one stable placeholder', () => {
    const r = tokenize('Asha paid. Later Asha left. asha again.', {
      caseId: 'c',
      candidates: [{ text: 'Asha', category: 'PERSON', source: 'model' }],
    });
    expect(r.sanitizedText).toBe('{{PERSON_1}} paid. Later {{PERSON_1}} left. asha again.');
    expect(r.mappings).toHaveLength(1);
    expect(r.stats.PERSON).toBe(2);
  });

  it('prefers the longest span on overlap and never double-replaces', () => {
    const r = tokenize('Contact Ravi Kumar Rao today.', {
      caseId: 'c',
      candidates: [
        { text: 'Ravi', category: 'PERSON', source: 'model' },
        { text: 'Ravi Kumar Rao', category: 'PERSON', source: 'model' },
        { text: 'Kumar', category: 'PERSON', source: 'model' },
      ],
    });
    expect(r.sanitizedText).toBe('Contact {{PERSON_1}} today.');
    expect(r.mappings[0]!.original).toBe('Ravi Kumar Rao');
  });

  it('respects word boundaries (Ann does not match inside Annual)', () => {
    const r = tokenize('Annual fee paid by Ann.', { caseId: 'c', candidates: [{ text: 'Ann', category: 'PERSON', source: 'model' }] });
    expect(r.sanitizedText).toBe('Annual fee paid by {{PERSON_1}}.');
  });

  it('rejects hallucinated entities not present verbatim', () => {
    const v = validateCandidates(DOC, [...CANDS, { text: 'Jane Doe', category: 'PERSON', source: 'model' }]);
    expect(v.rejected.map((c) => c.text)).toEqual(['Jane Doe']);
  });

  it('reuses existing vault mappings and continues numbering', () => {
    const first = tokenize(DOC, { caseId: 'c1', candidates: CANDS });
    const second = tokenize('Meet John Smith and Priya.', {
      caseId: 'c1',
      existing: first.mappings,
      candidates: [
        { text: 'John Smith', category: 'PERSON', source: 'model' },
        { text: 'Priya', category: 'PERSON', source: 'manual' },
      ],
    });
    expect(second.sanitizedText).toBe('Meet {{PERSON_1}} and {{PERSON_3}}.');
  });

  it('honours dismissed false positives across all sources', () => {
    const spans = collectSpans(DOC, { candidates: CANDS, dismissed: ['9876543210'] });
    expect(spans.find((s) => s.category === 'PHONE')).toBeUndefined();
  });

  it('manual beats model on identical span', () => {
    const out = resolveOverlaps([
      { start: 0, end: 4, text: 'Pune', category: 'PERSON', source: 'model' },
      { start: 0, end: 4, text: 'Pune', category: 'ADDRESS', source: 'manual' },
    ]);
    expect(out).toEqual([{ start: 0, end: 4, text: 'Pune', category: 'ADDRESS', source: 'manual' }]);
  });

  it('masks known names typed into a follow-up question, case-insensitively', () => {
    const base = tokenize(DOC, { caseId: 'c1', candidates: CANDS });
    const q = tokenizeFreeText('Can john smith call 9876543210 or arjun@x.test?', 'c1', base.mappings);
    expect(q.sanitizedText).toBe('Can {{PERSON_1}} call {{PHONE_1}} or {{EMAIL_1}}?');
  });
});

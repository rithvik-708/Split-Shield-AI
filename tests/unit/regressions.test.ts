/** Regression tests for issues found in review. */
import { describe, expect, it } from 'vitest';
import { assertEgressAllowed, buildSanitizedPayload, findLeaks, issueConsentReceipt } from '../../src/lib/egressGuard';
import { personNameAliases, tokenize, tokenizeFreeText } from '../../src/lib/tokenizer';
import { rehydrate } from '../../src/lib/rehydrator';
import { toSanitizedCaseRecord } from '../../src/lib/persistence';
import { parseExtraction } from '../../src/lib/firebaseHybrid';
import type { CaseState } from '../../src/types/splitshield';

const DOC = 'Tenant Arjun Vellanki pays Ian Roy. Phone 9876543210.';
const tok = tokenize(DOC, {
  caseId: 'r',
  candidates: [
    { text: 'Arjun Vellanki', category: 'PERSON', source: 'model' },
    { text: 'Ian Roy', category: 'PERSON', source: 'model' },
  ],
});

describe('leak scanner precision', () => {
  it('is word-boundary aware (short names do not match inside words)', () => {
    const short = tokenize('Paid by Ian.', { caseId: 's', candidates: [{ text: 'Ian', category: 'PERSON', source: 'model' }] });
    expect(findLeaks('A financial analyst reviewed the Annual report.', short.mappings)).toEqual([]);
    expect(findLeaks('ian said hello', short.mappings)).not.toEqual([]);
  });

  it('ignores values the user dismissed as not sensitive', () => {
    expect(findLeaks('Phone 9876543210 belongs to Arjun Vellanki', tok.mappings, ['9876543210', 'Arjun Vellanki'])).toEqual([]);
  });

  it('a dismissed entity no longer blocks an approved escalation', async () => {
    // User unmasks "Ian Roy" (e.g. a public figure); the mapping still exists in the vault.
    const after = tokenize(DOC, { caseId: 'r', candidates: [{ text: 'Arjun Vellanki', category: 'PERSON', source: 'model' }], existing: tok.mappings, dismissed: ['Ian Roy'] });
    expect(after.sanitizedText).toContain('Ian Roy');
    const payload = await buildSanitizedPayload({ operation: 'MULTI_TURN_QA', mode: 'only_in_cloud', model: 'm', systemInstruction: 's', turns: [{ role: 'user', text: after.sanitizedText }] });
    const receipt = issueConsentReceipt(payload);
    await expect(assertEgressAllowed(payload, receipt, tok.mappings, ['Ian Roy'])).resolves.toBeUndefined();
  });
});

describe('partial person names', () => {
  it('derives capitalised name parts as aliases, skipping titles and org words', () => {
    const t = tokenize('Mr. Vikram Shetty of Shetty Retail Solutions', {
      caseId: 'a',
      candidates: [
        { text: 'Vikram Shetty', category: 'PERSON', source: 'model' },
        { text: 'Shetty Retail Solutions', category: 'PERSON', source: 'model' },
      ],
    });
    const aliases = personNameAliases(t.mappings).map((a) => a.text);
    expect(aliases).toContain('Vikram');
    expect(aliases).not.toContain('Retail');
    expect(aliases).not.toContain('Solutions');
  });

  it('masks a first name typed alone with the full-name placeholder', () => {
    const q = tokenizeFreeText('What does Arjun owe Vellanki-family members?', 'r', tok.mappings);
    expect(q.sanitizedText).not.toMatch(/Arjun/);
    const ph = tok.mappings.find((m) => m.original === 'Arjun Vellanki')!.placeholder;
    expect(q.sanitizedText).toContain(ph);
    expect(rehydrate(q.sanitizedText, tok.mappings).text).toContain('Arjun Vellanki');
  });

  it('is case-sensitive for name parts (a lowercase word is not a name)', () => {
    const t = tokenize('Rose Mathew signed.', { caseId: 'c', candidates: [{ text: 'Rose Mathew', category: 'PERSON', source: 'model' }] });
    expect(tokenizeFreeText('Prices rose sharply.', 'c', t.mappings).sanitizedText).toBe('Prices rose sharply.');
  });
});

describe('sanitized persistence of titles and summaries', () => {
  const c: CaseState = { caseId: 'r', title: 'Lease for Arjun Vellanki (9876543210)', rawText: DOC, analysis: null, candidates: [], dismissed: [], createdAt: 1 };

  it('tokenizes the title before it is synced', () => {
    const rec = toSanitizedCaseRecord(c, tok, '', 'uid', tok.mappings);
    expect(rec.title).not.toContain('Arjun');
    expect(rec.title).not.toContain('9876543210');
  });

  it('summary tokenized with aliases contains no partial names', () => {
    const s = tokenizeFreeText('Arjun is the tenant; Vellanki pays rent.', 'r', tok.mappings).sanitizedText;
    expect(s).not.toMatch(/Arjun|Vellanki/);
    expect(() => toSanitizedCaseRecord(c, tok, s, 'uid', tok.mappings)).not.toThrow();
  });
});

describe('image extraction parsing', () => {
  it('returns the on-device transcript so entities can be validated against it', () => {
    const a = parseExtraction(
      JSON.stringify({ transcript: 'Field note: met Asha Rao, ph 9876543210', documentType: 'FIELD_NOTE', briefSummary: 's', entities: [{ category: 'PERSON', exactText: 'Asha Rao' }] }),
    );
    expect(a.transcript).toContain('Asha Rao');
    const t = tokenize(a.transcript!, { caseId: 'i', candidates: a.entities });
    expect(t.sanitizedText).toBe('Field note: met {{PERSON_1}}, ph {{PHONE_1}}');
  });

  it('drops placeholder-shaped entities the model echoes back', () => {
    const a = parseExtraction(JSON.stringify({ documentType: 'LEASE', briefSummary: '', entities: [{ category: 'PERSON', exactText: '{{PERSON_1}}' }] }));
    expect(a.entities).toEqual([]);
  });
});

describe('payload leak scan operates on raw fields, not JSON-escaped text', () => {
  const base = { systemInstruction: 'sys' };
  it('flags identifiers and originals at the start of a line', async () => {
    const { findPayloadLeaks } = await import('../../src/lib/egressGuard');
    expect(findPayloadLeaks({ ...base, turns: [{ role: 'user', text: 'Call:\n9876543210' }] }, [])).not.toEqual([]);
    expect(findPayloadLeaks({ ...base, turns: [{ role: 'user', text: 'x\nArjun Vellanki' }] }, tok.mappings)).not.toEqual([]);
    // And the guard enforces it end to end
    const payload = await buildSanitizedPayload({ operation: 'MULTI_TURN_QA', mode: 'only_in_cloud', model: 'm', systemInstruction: 's', turns: [{ role: 'user', text: 'x\nArjun Vellanki' }] });
    await expect(assertEgressAllowed(payload, issueConsentReceipt(payload), tok.mappings)).rejects.toThrow(/present in payload/);
  });

  it('does not block replayed model turns that cite emails or phones', async () => {
    const { findPayloadLeaks } = await import('../../src/lib/egressGuard');
    const leaks = findPayloadLeaks(
      { ...base, turns: [{ role: 'user', text: 'Who handles disputes?' }, { role: 'model', text: 'Email disputes@board.test or call +91 80 2222 3333.' }, { role: 'user', text: 'Thanks. Next?' }] },
      tok.mappings,
    );
    expect(leaks).toEqual([]);
  });

  it('still blocks a replayed model turn that contains a vault original', async () => {
    const { findPayloadLeaks } = await import('../../src/lib/egressGuard');
    expect(findPayloadLeaks({ ...base, turns: [{ role: 'model', text: 'Arjun Vellanki is liable.' }] }, tok.mappings)).not.toEqual([]);
  });
});

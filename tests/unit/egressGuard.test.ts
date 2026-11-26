import { describe, expect, it } from 'vitest';
import { assertEgressAllowed, buildSanitizedPayload, EgressBlockedError, findLeaks, issueConsentReceipt } from '../../src/lib/egressGuard';
import { tokenize } from '../../src/lib/tokenizer';

const DOC = 'Tenant Arjun Vellanki, Aadhaar 2345 6789 0124, phone 9876543210.';
const t = tokenize(DOC, { caseId: 'c', candidates: [{ text: 'Arjun Vellanki', category: 'PERSON', source: 'model' }] });

const payloadFor = (text: string) =>
  buildSanitizedPayload({
    operation: 'CLAUSE_ANALYSIS',
    mode: 'only_in_cloud',
    model: 'm',
    systemInstruction: 'sys',
    turns: [{ role: 'user', text }],
  });

describe('sanitized payload generation', () => {
  it('tokenized document contains no originals and no regex hits', () => {
    expect(findLeaks(t.sanitizedText, t.mappings)).toEqual([]);
    expect(t.sanitizedText).not.toContain('Arjun');
    expect(t.sanitizedText).not.toContain('2345');
  });

  it('flags raw originals and raw identifiers in a payload without echoing them', () => {
    const leaks = findLeaks(DOC, t.mappings);
    expect(leaks.length).toBeGreaterThan(0);
    expect(leaks.join(' ')).not.toContain('Arjun');
  });

  it('digest and byte size are deterministic', async () => {
    const a = await payloadFor(t.sanitizedText);
    const b = await payloadFor(t.sanitizedText);
    expect(a.digest).toBe(b.digest);
    expect(a.byteSize).toBeGreaterThan(t.sanitizedText.length);
  });
});

describe('consent validation', () => {
  it('blocks without a receipt', async () => {
    const p = await payloadFor(t.sanitizedText);
    await expect(assertEgressAllowed(p, null, t.mappings)).rejects.toBeInstanceOf(EgressBlockedError);
  });

  it('allows exactly once with a matching receipt', async () => {
    const p = await payloadFor(t.sanitizedText);
    const r = issueConsentReceipt(p);
    await expect(assertEgressAllowed(p, r, t.mappings)).resolves.toBeUndefined();
    await expect(assertEgressAllowed(p, r, t.mappings)).rejects.toThrow(/already used/);
  });

  it('rejects a receipt reused for a modified payload (retry/edit safety)', async () => {
    const p = await payloadFor(t.sanitizedText);
    const r = issueConsentReceipt(p);
    const other = await payloadFor(t.sanitizedText + ' extra');
    await expect(assertEgressAllowed(other, r, t.mappings)).rejects.toThrow(/different payload/);
  });

  it('rejects tampering after the digest was computed', async () => {
    const p = await payloadFor(t.sanitizedText);
    const r = issueConsentReceipt(p);
    const tampered = { ...p, turns: [{ role: 'user' as const, text: DOC }] };
    await expect(assertEgressAllowed(tampered, r, t.mappings)).rejects.toThrow(/digest mismatch/);
  });

  it('blocks even an approved payload if it contains raw PII', async () => {
    const p = await payloadFor(DOC);
    const r = issueConsentReceipt(p);
    await expect(assertEgressAllowed(p, r, t.mappings)).rejects.toThrow(/present in payload/);
  });
});

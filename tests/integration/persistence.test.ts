/**
 * Sanitized Firestore persistence. No emulator is available in CI here, so this
 * tests the single boundary every write passes through (the record builders)
 * plus the Firestore security rules file contents.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toSanitizedCaseRecord, toSanitizedHistoryRecord } from '../../src/lib/persistence';
import { tokenize } from '../../src/lib/tokenizer';
import { EgressBlockedError } from '../../src/lib/egressGuard';
import type { CaseState } from '../../src/types/splitshield';

const RAW = 'Landlord Meera Raghunathan, meera@x.test, account no. 50100234567812.';
const tok = tokenize(RAW, { caseId: 'c1', candidates: [{ text: 'Meera Raghunathan', category: 'PERSON', source: 'model' }] });
const c: CaseState = { caseId: 'c1', title: 'Lease', rawText: RAW, analysis: null, candidates: [], dismissed: [], createdAt: 1 };

describe('sanitized persistence boundary', () => {
  it('builds a case record that carries only tokenized text and no raw fields', () => {
    const rec = toSanitizedCaseRecord(c, tok, 'Lease between {{PERSON_1}} and a tenant.', 'uid', tok.mappings);
    const json = JSON.stringify(rec);
    expect(json).not.toContain('Meera');
    expect(json).not.toContain('50100234567812');
    expect(Object.keys(rec)).not.toContain('rawText');
    expect(Object.keys(rec)).not.toContain('mappings');
  });

  it('refuses to persist a summary that leaks a vault original', () => {
    expect(() => toSanitizedCaseRecord(c, tok, 'Meera Raghunathan owns the flat.', 'uid', tok.mappings)).toThrow(EgressBlockedError);
  });

  const hist = (operation: 'MULTI_TURN_QA' | 'LOCAL_ANALYSIS', sanitizedPrompt: string, sanitizedResponse: string) =>
    toSanitizedHistoryRecord({ caseId: 'c1', operation, sanitizedPrompt, sanitizedResponse, inferenceSource: 'in_cloud', model: 'm', latencyMs: 1 }, 'uid', tok.mappings, []);

  it('refuses a local-analysis summary containing a raw identifier (it came from raw text)', () => {
    expect(() => hist('LOCAL_ANALYSIS', '[document analysis]', 'Call 9876543210')).toThrow(EgressBlockedError);
  });

  it('refuses a device-authored prompt containing a raw identifier', () => {
    expect(() => hist('MULTI_TURN_QA', 'Call 9876543210?', 'ok')).toThrow(EgressBlockedError);
  });

  it('accepts a cloud response that cites a public contact (never the user’s PII)', () => {
    expect(() => hist('MULTI_TURN_QA', 'Who handles disputes?', 'Write to disputes@rent-authority.test or call 1800-11-4000.')).not.toThrow();
  });

  it('still refuses a cloud response containing a vault original', () => {
    expect(() => hist('MULTI_TURN_QA', 'q', 'Meera Raghunathan must pay.')).toThrow(EgressBlockedError);
  });

  it('security rules restrict each user to their own subtree and reject raw fields', () => {
    const rules = readFileSync('firestore.rules', 'utf8');
    expect(rules).toMatch(/request\.auth\.uid == uid/);
    expect(rules).toMatch(/rawText/);
    expect(rules).toMatch(/allow read, write: if false/);
  });
});

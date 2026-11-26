import { describe, expect, it } from 'vitest';
import { rehydrate } from '../../src/lib/rehydrator';
import { tokenize } from '../../src/lib/tokenizer';

describe('rehydrate', () => {
  const { mappings } = tokenize('John Smith rents at Hyderabad.', {
    caseId: 'c',
    candidates: [
      { text: 'John Smith', category: 'PERSON', source: 'model' },
      { text: 'Hyderabad', category: 'ADDRESS', source: 'model' },
    ],
  });

  it('restores placeholders locally', () => {
    const r = rehydrate('{{PERSON_1}} may be liable for the penalty under the applicable rental agreement.', mappings);
    expect(r.text).toBe('John Smith may be liable for the penalty under the applicable rental agreement.');
    expect(r.restored).toBe(1);
  });

  it('tolerates whitespace inside braces and repeated tokens', () => {
    expect(rehydrate('{{ PERSON_1 }} / {{PERSON_1}} in {{ADDRESS_1}}', mappings).text).toBe('John Smith / John Smith in Hyderabad');
  });

  it('leaves unknown placeholders intact and reports them', () => {
    const r = rehydrate('Ask {{PERSON_9}}.', mappings);
    expect(r.text).toBe('Ask {{PERSON_9}}.');
    expect(r.unresolved).toEqual(['{{PERSON_9}}']);
  });

  it('round-trips tokenize then rehydrate', () => {
    const doc = 'Mail a@b.test or call +91 98490 12345, says Asha.';
    const t = tokenize(doc, { caseId: 'x', candidates: [{ text: 'Asha', category: 'PERSON', source: 'model' }] });
    expect(rehydrate(t.sanitizedText, t.mappings).text).toBe(doc);
  });
});

import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearVault, deleteMapping, getAllMappings, getMappingsForCase, putMappings, replaceCaseMappings } from '../../src/lib/vault';
import { tokenize } from '../../src/lib/tokenizer';

describe('IndexedDB vault', () => {
  beforeEach(async () => clearVault());
  const a = tokenize('Asha at 9876543210', { caseId: 'A', candidates: [{ text: 'Asha', category: 'PERSON', source: 'model' }] });
  const b = tokenize('Bilal at 9123456780', { caseId: 'B', candidates: [{ text: 'Bilal', category: 'PERSON', source: 'model' }] });

  it('isolates mappings per case', async () => {
    await putMappings([...a.mappings, ...b.mappings]);
    expect((await getMappingsForCase('A')).map((m) => m.original).sort()).toEqual(['9876543210', 'Asha']);
    expect((await getMappingsForCase('B')).every((m) => m.caseId === 'B')).toBe(true);
  });

  it('deletes individual mappings and replaces a case atomically', async () => {
    await putMappings([...a.mappings, ...b.mappings]);
    await deleteMapping(a.mappings[0]!.id);
    expect(await getMappingsForCase('A')).toHaveLength(1);
    await replaceCaseMappings('B', []);
    expect(await getMappingsForCase('B')).toHaveLength(0);
    expect(await getAllMappings()).toHaveLength(1);
  });

  it('vault module never imports Firebase (mappings cannot be synced)', () => {
    const src = readFileSync('src/lib/vault.ts', 'utf8');
    expect(src).not.toMatch(/from ['"]firebase/);
    expect(src).not.toMatch(/firestore/i);
  });
});

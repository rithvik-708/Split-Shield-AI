/**
 * Firestore persistence of SANITIZED records only.
 *
 * Layout: users/{uid}/cases/{caseId} and users/{uid}/cases/{caseId}/history/{id}
 * Every write passes through a builder that runs the leak scanner first and
 * throws (fail-closed) if a vault original or raw identifier is present.
 * Offline: Firestore persistentLocalCache queues writes and serves reads offline.
 */
import { collection, doc, getDocs, limit, orderBy, query, setDoc, deleteDoc, type Firestore } from 'firebase/firestore';
import type { CaseState, InferenceSourceValue, SanitizedCaseRecord, SanitizedHistoryRecord, TokenizationResult, VaultMapping } from '../types/splitshield';
import { EgressBlockedError, findLeaks, findVaultLeaks } from './egressGuard';
import { ensureGuestAuth, getFirebase } from './firebase';
import { tokenizeFreeText } from './tokenizer';

/** Full scan (vault + regex) for device-authored fields; vault-only for cloud-authored ones. */
function assertClean(deviceFields: string[], mappings: VaultMapping[], dismissed: string[], cloudFields: string[] = []) {
  const leaks = new Set<string>();
  for (const f of deviceFields) findLeaks(f, mappings, dismissed).forEach((l) => leaks.add(l));
  for (const f of cloudFields) findVaultLeaks(f, mappings, dismissed).forEach((l) => leaks.add(l));
  if (leaks.size) throw new EgressBlockedError(['refusing to persist: ' + [...leaks].join('; ')]);
}

export function toSanitizedCaseRecord(
  c: CaseState,
  tok: TokenizationResult,
  sanitizedSummary: string,
  ownerUid: string,
  allMappings: VaultMapping[],
): SanitizedCaseRecord {
  // Titles come from pasted first lines, filenames or page titles: tokenize them too.
  const title = tokenizeFreeText(c.title, c.caseId, allMappings, c.dismissed).sanitizedText;
  const record: SanitizedCaseRecord = {
    caseId: c.caseId,
    ownerUid,
    title,
    documentType: c.analysis?.documentType ?? null,
    sanitizedText: tok.sanitizedText,
    sanitizedSummary,
    maskedCounts: tok.stats,
    createdAt: c.createdAt,
    updatedAt: Date.now(),
    schemaVersion: 1,
  };
  assertClean([record.title, record.sanitizedText, record.sanitizedSummary], allMappings, c.dismissed);
  return record;
}

export function toSanitizedHistoryRecord(
  args: {
    caseId: string;
    operation: SanitizedHistoryRecord['operation'];
    sanitizedPrompt: string;
    sanitizedResponse: string;
    inferenceSource: InferenceSourceValue | null;
    model: string;
    latencyMs: number;
  },
  ownerUid: string,
  mappings: VaultMapping[],
  dismissed: string[],
): SanitizedHistoryRecord {
  const rec: SanitizedHistoryRecord = { id: crypto.randomUUID(), ownerUid, createdAt: Date.now(), ...args };
  // A local-analysis summary was produced from raw text, so it gets the full scan.
  // A cloud response never saw raw PII; identifiers it cites (e.g. from Search) are not the user's.
  if (rec.operation === 'LOCAL_ANALYSIS') assertClean([rec.sanitizedPrompt, rec.sanitizedResponse], mappings, dismissed);
  else assertClean([rec.sanitizedPrompt], mappings, dismissed, [rec.sanitizedResponse]);
  return rec;
}

function dbOrNull(): Firestore | null {
  return getFirebase()?.db ?? null;
}

export async function saveCase(record: SanitizedCaseRecord): Promise<void> {
  const db = dbOrNull();
  if (!db) return;
  await setDoc(doc(db, 'users', record.ownerUid, 'cases', record.caseId), record);
}

export async function saveHistory(rec: SanitizedHistoryRecord): Promise<void> {
  const db = dbOrNull();
  if (!db) return;
  await setDoc(doc(db, 'users', rec.ownerUid, 'cases', rec.caseId, 'history', rec.id), rec);
}

export async function listCases(): Promise<SanitizedCaseRecord[]> {
  const db = dbOrNull();
  const user = await ensureGuestAuth();
  if (!db || !user) return [];
  const snap = await getDocs(query(collection(db, 'users', user.uid, 'cases'), orderBy('updatedAt', 'desc'), limit(50)));
  return snap.docs.map((d) => d.data() as SanitizedCaseRecord);
}

export async function listHistory(caseId: string): Promise<SanitizedHistoryRecord[]> {
  const db = dbOrNull();
  const user = await ensureGuestAuth();
  if (!db || !user) return [];
  const snap = await getDocs(query(collection(db, 'users', user.uid, 'cases', caseId, 'history'), orderBy('createdAt', 'desc'), limit(100)));
  return snap.docs.map((d) => d.data() as SanitizedHistoryRecord);
}

export async function deleteCaseRecord(caseId: string): Promise<void> {
  const db = dbOrNull();
  const user = await ensureGuestAuth();
  if (!db || !user) return;
  await deleteDoc(doc(db, 'users', user.uid, 'cases', caseId));
}

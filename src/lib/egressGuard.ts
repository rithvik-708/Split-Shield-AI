/**
 * Fail-closed egress guard and consent receipts.
 *
 * Every cloud-capable request passes through `assertEgressAllowed`, which:
 *   1. recomputes the SHA-256 digest of the exact outbound payload and checks it
 *      matches a single-use consent receipt the user approved in the
 *      Payload Inspector (so edits, retries or appended chat history cannot
 *      ride on an old approval);
 *   2. scans the serialised payload for any vault original (case-insensitive);
 *   3. re-runs the regex detectors over the payload.
 * Any failure throws `EgressBlockedError` and nothing is sent.
 */
import type { CloudOperation, ConsentReceipt, InferenceModeValue, SanitizedPayload, SanitizedTurn, VaultMapping } from '../types/splitshield';
import { PLACEHOLDER_RE, runDetectors } from './detectors';
import { findOccurrences, normaliseKey } from './tokenizer';

export class EgressBlockedError extends Error {
  readonly reasons: string[];
  constructor(reasons: string[]) {
    super(`Cloud request blocked: ${reasons.join('; ')}`);
    this.name = 'EgressBlockedError';
    this.reasons = reasons;
  }
}

export function canonicalPayload(p: Omit<SanitizedPayload, 'digest' | 'byteSize'>): string {
  return JSON.stringify({
    operation: p.operation,
    mode: p.mode,
    model: p.model,
    systemInstruction: p.systemInstruction,
    turns: p.turns.map((t) => ({ role: t.role, text: t.text })),
    useSearchGrounding: p.useSearchGrounding,
  });
}

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function buildSanitizedPayload(args: {
  operation: CloudOperation;
  mode: InferenceModeValue;
  model: string;
  systemInstruction: string;
  turns: SanitizedTurn[];
  useSearchGrounding?: boolean;
}): Promise<SanitizedPayload> {
  const base = { ...args, useSearchGrounding: args.useSearchGrounding ?? false };
  const canonical = canonicalPayload(base);
  return { ...base, digest: await sha256Hex(canonical), byteSize: new TextEncoder().encode(canonical).length };
}

/**
 * Vault pass: any known original (word-boundary aware, case-insensitive) in
 * the given RAW text. Always scan raw strings, never JSON-escaped ones: in
 * JSON a newline becomes the characters `\n`, and the `n` would defeat the
 * word boundary in front of a value that starts a line.
 */
export function findVaultLeaks(text: string, mappings: VaultMapping[], dismissed: string[] = []): string[] {
  const reasons: string[] = [];
  const dismissedKeys = new Set(dismissed.map(normaliseKey));
  for (const m of mappings) {
    const o = m.original.trim();
    if (o.length < 3) continue;
    // The user explicitly marked this value as not sensitive.
    if (dismissedKeys.has(normaliseKey(o))) continue;
    // "Ian" must not match "financial".
    if (findOccurrences(text, o, true).length) reasons.push(`vault original for ${m.placeholder} present in payload`);
  }
  return reasons;
}

/** Regex pass: structured identifiers in RAW device-authored text. */
export function findPatternLeaks(text: string, dismissed: string[] = []): string[] {
  const dismissedKeys = new Set(dismissed.map(normaliseKey));
  // Strip placeholders so their digits are not mistaken for identifiers.
  const stripped = text.replace(new RegExp(PLACEHOLDER_RE.source, 'g'), ' ');
  const reasons: string[] = [];
  for (const hit of runDetectors(stripped)) {
    if (dismissedKeys.has(normaliseKey(hit.text))) continue;
    reasons.push(`unmasked ${hit.category} pattern (${hit.detector}) present in payload`);
  }
  return reasons;
}

/** Both passes over a single raw string. Returns category-level reasons only (never the PII). */
export function findLeaks(text: string, mappings: VaultMapping[], dismissed: string[] = []): string[] {
  return [...new Set([...findVaultLeaks(text, mappings, dismissed), ...findPatternLeaks(text, dismissed)])];
}

/**
 * Leak scan for an outbound payload, over each raw field:
 *  - the vault pass runs on everything, including replayed model turns;
 *  - the regex pass runs only on device-authored text (system + user turns).
 *    Model answers never saw raw PII, and an email or phone the model cites
 *    (e.g. from Search grounding) must not block every later turn.
 */
export function findPayloadLeaks(p: Pick<SanitizedPayload, 'systemInstruction' | 'turns'>, mappings: VaultMapping[], dismissed: string[] = []): string[] {
  const reasons: string[] = [];
  for (const text of [p.systemInstruction, ...p.turns.map((t) => t.text)]) reasons.push(...findVaultLeaks(text, mappings, dismissed));
  for (const text of [p.systemInstruction, ...p.turns.filter((t) => t.role === 'user').map((t) => t.text)]) reasons.push(...findPatternLeaks(text, dismissed));
  return [...new Set(reasons)];
}

const issued = new Map<string, ConsentReceipt>();

/** Issued ONLY by the Payload Inspector's Approve handler. */
export function issueConsentReceipt(payload: SanitizedPayload): ConsentReceipt {
  const receipt: ConsentReceipt = { id: crypto.randomUUID(), digest: payload.digest, approvedAt: Date.now(), operation: payload.operation };
  issued.set(receipt.id, receipt);
  return receipt;
}

export function revokeConsentReceipt(receipt: ConsentReceipt | null | undefined) {
  if (receipt) issued.delete(receipt.id);
}

const RECEIPT_TTL_MS = 5 * 60_000;

/**
 * Validate consent + content. Consumes the receipt (single use) on success.
 * Throws EgressBlockedError otherwise.
 */
export async function assertEgressAllowed(
  payload: SanitizedPayload,
  receipt: ConsentReceipt | null | undefined,
  mappings: VaultMapping[],
  dismissed: string[] = [],
): Promise<void> {
  const reasons: string[] = [];
  const canonical = canonicalPayload(payload);
  const digest = await sha256Hex(canonical);
  if (digest !== payload.digest) reasons.push('payload digest mismatch (payload changed after it was built)');
  if (!receipt) reasons.push('no consent receipt');
  else {
    const known = issued.get(receipt.id);
    if (!known) reasons.push('consent receipt unknown or already used');
    else if (known.digest !== digest) reasons.push('consent receipt was issued for a different payload');
    else if (Date.now() - known.approvedAt > RECEIPT_TTL_MS) reasons.push('consent receipt expired');
  }
  reasons.push(...findPayloadLeaks(payload, mappings, dismissed));
  if (reasons.length) throw new EgressBlockedError(reasons);
  if (receipt) issued.delete(receipt.id);
}

/**
 * Application workflows on top of the hybrid router. Every cloud-capable path
 * goes: tokenize locally -> build exact payload -> Payload Inspector consent ->
 * egress guard -> SDK -> local rehydration -> sanitized persistence.
 */
import { useCallback, useState } from 'react';
import type { CloudOperation, InferenceModeValue, SanitizedTurn, TokenizationResult } from '../types/splitshield';
import { CLOUD_OPERATION_LABELS } from '../types/splitshield';
import {
  analyzeOnDeviceOnly,
  analyzePreferOnDevice,
  CLOUD_REASONING_SYSTEM,
  EXTRACTION_SYSTEM,
  FirebaseNotConfiguredError,
  preferOnDeviceNeedsConsent,
  runConsentedCloud,
  type InferenceResult,
} from '../lib/firebaseHybrid';
import { buildSanitizedPayload, EgressBlockedError } from '../lib/egressGuard';
import { ensureGuestAuth, getModelConfig, isFirebaseConfigured } from '../lib/firebase';
import { saveCase, saveHistory, toSanitizedCaseRecord, toSanitizedHistoryRecord } from '../lib/persistence';
import { tokenize, tokenizeFreeText } from '../lib/tokenizer';
import { putMappings, emitVaultChanged } from '../lib/vault';
import { telemetry } from '../lib/telemetry';
import { useConsent } from '../state/ConsentContext';
import { useCases, type CaseEntry } from '../state/CaseContext';

export type WorkflowStatus = { kind: 'idle' } | { kind: 'running'; label: string } | { kind: 'error'; message: string } | { kind: 'cancelled' } | { kind: 'done'; message: string };

export function describeError(e: unknown): string {
  if (e instanceof EgressBlockedError) return `Blocked before egress — ${e.reasons.join('; ')}`;
  if (e instanceof FirebaseNotConfiguredError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Unknown error';
}

export interface EscalationTurn {
  role: 'user' | 'model';
  /** Sanitized text — the only form that crossed the network. */
  sanitized: string;
  meta?: { inferenceSource: InferenceResult['inferenceSource']; model: string; latencyMs: number; operation: CloudOperation; grounding?: InferenceResult['grounding'] };
}

export function useHybridInference() {
  const consent = useConsent();
  const cases = useCases();
  const [status, setStatus] = useState<WorkflowStatus>({ kind: 'idle' });

  const persistCase = useCallback(async (c: CaseEntry, tok: TokenizationResult, sanitizedSummary: string) => {
    // Air-Gap Privacy Lock pauses all Firestore sync, not just inference.
    if (!isFirebaseConfigured || telemetry.getState().airGapLock) return;
    try {
      const user = await ensureGuestAuth();
      if (!user) return;
      // Leak-check synchronously (throws), then let Firestore queue the write in its
      // persistent local cache. setDoc resolves only on server ack, so never block on it.
      const record = toSanitizedCaseRecord(c, tok, sanitizedSummary, user.uid, c.mappings.concat(tok.mappings));
      void saveCase(record).catch((e: unknown) => console.warn('[SplitShield] case sync deferred:', e instanceof Error ? e.name : 'error'));
    } catch (e) {
      console.warn('[SplitShield] sanitized case not persisted:', e instanceof Error ? e.name : 'error');
    }
  }, []);

  const persistHistory = useCallback(
    async (c: CaseEntry, args: Parameters<typeof toSanitizedHistoryRecord>[0], mappings = c.mappings) => {
      if (!isFirebaseConfigured || telemetry.getState().airGapLock) return;
      try {
        const user = await ensureGuestAuth();
        if (!user) return;
        const rec = toSanitizedHistoryRecord(args, user.uid, mappings, c.dismissed);
        void saveHistory(rec).catch((e: unknown) => console.warn('[SplitShield] history sync deferred:', e instanceof Error ? e.name : 'error'));
      } catch (e) {
        console.warn('[SplitShield] history not persisted:', e instanceof Error ? e.name : 'error');
      }
    },
    [],
  );

  /** Stage A: local document intelligence. */
  const analyze = useCallback(
    async (c: CaseEntry) => {
      const airGap = telemetry.getState().airGapLock;
      try {
        let outcome;
        let consentedCloud = false;
        if (airGap || c.image) {
          setStatus({ kind: 'running', label: c.image ? 'Analyzing image on-device (Gemini Nano)…' : 'Air-Gap analysis on-device…' });
          outcome = await analyzeOnDeviceOnly({ rawText: c.rawText, image: c.image, caseId: c.caseId });
        } else {
          // Pre-mask with regex + manual detections before the model sees anything that might leave.
          const pre = tokenize(c.rawText, { caseId: c.caseId, candidates: c.candidates.filter((x) => x.source === 'manual'), existing: c.mappings, dismissed: c.dismissed });
          await putMappings(pre.mappings);
          emitVaultChanged();
          const allMappings = [...c.mappings, ...pre.mappings];
          const payload = await buildSanitizedPayload({
            operation: 'DOCUMENT_ANALYSIS_FALLBACK',
            mode: 'prefer_on_device',
            model: getModelConfig().cloudFallbackModel,
            systemInstruction: EXTRACTION_SYSTEM,
            turns: [{ role: 'user', text: pre.sanitizedText }],
          });
          let receipt = null;
          if (await preferOnDeviceNeedsConsent()) {
            setStatus({ kind: 'running', label: 'Gemini Nano unavailable — awaiting consent for cloud fallback…' });
            receipt = await consent({
              payload,
              mappings: allMappings,
              dismissed: c.dismissed,
              reason:
                'On-device Gemini Nano is not available in this browser, so PREFER_ON_DEVICE will use the cloud fallback model. Emails, phones and IDs are already masked by local regex; names and addresses are NOT yet masked — select them in the canvas first if needed.',
              warnings: ['Names and free-form addresses are visible in this payload until the model detects them.'],
            });
            if (!receipt) {
              setStatus({ kind: 'cancelled' });
              return;
            }
            consentedCloud = true;
          }
          setStatus({ kind: 'running', label: 'Analyzing (prefer on-device)…' });
          outcome = await analyzePreferOnDevice({ payload, receipt, mappings: allMappings, dismissed: c.dismissed, caseId: c.caseId });
        }
        const lastRun = outcome.runs.at(-1);
        const source = lastRun?.inferenceSource ?? null;
        const { accepted, rejected, rawText } = cases.applyAnalysis(c.caseId, outcome.analysis, source);

        // Summary may mention names (on-device saw raw text): tokenize before storing.
        const updated = { ...c, rawText, candidates: [...c.candidates.filter((k) => k.source === 'manual'), ...outcome.analysis.entities] };
        const tok = cases.tokenizeCase(updated);
        const sumTok = tokenizeFreeText(outcome.analysis.briefSummary, c.caseId, [...c.mappings, ...tok.mappings], c.dismissed);
        await putMappings([...tok.mappings, ...sumTok.mappings]);
        emitVaultChanged();
        cases.setSanitizedSummary(c.caseId, sumTok.sanitizedText);
        telemetry.addMasked(Object.values(tok.stats).reduce((a, b) => a + b, 0));
        const merged = [...c.mappings, ...tok.mappings, ...sumTok.mappings];
        await persistCase({ ...updated, analysis: outcome.analysis, mappings: merged }, tok, sumTok.sanitizedText);
        if (lastRun) {
          await persistHistory(
            c,
            { caseId: c.caseId, operation: 'LOCAL_ANALYSIS', sanitizedPrompt: '[document analysis]', sanitizedResponse: sumTok.sanitizedText, inferenceSource: source, model: lastRun.model, latencyMs: lastRun.latencyMs },
            merged,
          );
        }
        const unexpectedCloud = !airGap && !c.image && !consentedCloud && source === 'in_cloud';
        setStatus({
          kind: 'done',
          message: `${unexpectedCloud ? 'WARNING: preflight reported Gemini Nano available, but the SDK executed IN_CLOUD (pre-masked input only). ' : ''}${accepted} model entities validated${rejected ? `, ${rejected} rejected (not found verbatim)` : ''}. Source: ${source === 'on_device' ? 'ON_DEVICE' : source === 'in_cloud' ? 'IN_CLOUD' : 'n/a'}.`,
        });
      } catch (e) {
        setStatus({ kind: 'error', message: describeError(e) });
      }
    },
    [cases, consent, persistCase, persistHistory],
  );

  /**
   * Stage B/C/D: consented cloud escalation over the full sanitized history.
   * Returns the new model turn (sanitized) or null if cancelled/failed.
   */
  const escalate = useCallback(
    async (args: {
      c: CaseEntry;
      operation: CloudOperation;
      mode: Extract<InferenceModeValue, 'only_in_cloud' | 'prefer_in_cloud'>;
      history: EscalationTurn[];
      /** Raw user input (question/instruction) — tokenized here before egress. */
      userText: string;
      /** Optional extra raw context (PDF text, transcript) — tokenized here. */
      attachment?: { label: string; rawText: string };
      grounding?: boolean;
      reason: string;
      warnings?: string[];
    }): Promise<{ user: EscalationTurn; model: EscalationTurn } | null> => {
      const { c } = args;
      try {
        const docTok = cases.tokenizeCase(c);
        let mappings = [...c.mappings];
        const addMappings = (ms: typeof mappings) => {
          const ids = new Set(mappings.map((m) => m.id));
          mappings = mappings.concat(ms.filter((m) => !ids.has(m.id)));
        };
        addMappings(docTok.mappings);

        let attachmentText = '';
        if (args.attachment) {
          const at = tokenizeFreeText(args.attachment.rawText, c.caseId, mappings, c.dismissed);
          addMappings(at.mappings);
          attachmentText = `\n\n[${args.attachment.label} — sanitized locally]\n${at.sanitizedText}`;
        }
        const q = tokenizeFreeText(args.userText, c.caseId, mappings, c.dismissed);
        addMappings(q.mappings);
        await putMappings(mappings);
        emitVaultChanged();

        const turns: SanitizedTurn[] = [];
        if (args.history.length === 0) {
          turns.push({ role: 'user', text: `[Sanitized document context]\n${docTok.sanitizedText}${attachmentText}\n\n[Request]\n${q.sanitizedText}` });
        } else {
          for (const t of args.history) turns.push({ role: t.role, text: t.sanitized });
          turns.push({ role: 'user', text: `${attachmentText ? attachmentText.trimStart() + '\n\n' : ''}${q.sanitizedText}` });
        }
        const cfg = getModelConfig();
        const payload = await buildSanitizedPayload({
          operation: args.operation,
          mode: args.mode,
          model: cfg.cloudReasoningModel,
          systemInstruction: CLOUD_REASONING_SYSTEM,
          turns,
          useSearchGrounding: !!args.grounding,
        });
        setStatus({ kind: 'running', label: 'Awaiting your review in the Cloud Payload Inspector…' });
        const receipt = await consent({ payload, mappings, dismissed: c.dismissed, reason: args.reason, warnings: args.warnings });
        if (!receipt) {
          setStatus({ kind: 'cancelled' });
          return null;
        }
        setStatus({ kind: 'running', label: `${CLOUD_OPERATION_LABELS[args.operation]} — ${args.mode}…` });
        const res = await runConsentedCloud({ payload, receipt, mappings, dismissed: c.dismissed, caseId: c.caseId, purpose: CLOUD_OPERATION_LABELS[args.operation] });
        const userTurn: EscalationTurn = { role: 'user', sanitized: turns.at(-1)!.text };
        const modelTurn: EscalationTurn = {
          role: 'model',
          sanitized: res.text,
          meta: { inferenceSource: res.inferenceSource, model: res.model, latencyMs: res.latencyMs, operation: args.operation, grounding: res.grounding },
        };
        await persistHistory(
          c,
          { caseId: c.caseId, operation: args.operation, sanitizedPrompt: userTurn.sanitized, sanitizedResponse: res.text, inferenceSource: res.inferenceSource, model: res.model, latencyMs: res.latencyMs },
          mappings,
        );
        setStatus({ kind: 'done', message: `Response received (${res.inferenceSource ?? 'unknown source'}) and rehydrated locally.` });
        return { user: userTurn, model: modelTurn };
      } catch (e) {
        setStatus({ kind: 'error', message: describeError(e) });
        return null;
      }
    },
    [cases, consent, persistHistory],
  );

  return { analyze, escalate, status, setStatus };
}

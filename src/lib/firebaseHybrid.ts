/**
 * SplitShield hybrid inference router (Firebase AI Logic).
 *
 * Rule: gate by PAYLOAD, not by mode.
 *   - Raw text / images may only be handed to an ONLY_ON_DEVICE model, and only
 *     after our own preflight confirms Chrome's LanguageModel exists. (Verified in
 *     @firebase/ai 3.1.0: when `window.LanguageModel` is absent the SDK creates no
 *     ChromeAdapter and routes EVERY call to the cloud, even in ONLY_ON_DEVICE.)
 *   - PREFER_ON_DEVICE only ever receives regex/manually pre-masked text. When
 *     preflight says on-device is not `available`, the call is expected to reach
 *     the cloud and therefore requires a consent receipt for that exact payload.
 *   - PREFER_IN_CLOUD / ONLY_IN_CLOUD only accept a SanitizedPayload + a
 *     single-use ConsentReceipt, enforced by assertEgressAllowed().
 *
 * Telemetry: every call records `response.inferenceSource` exactly as the SDK
 * returned it. Nothing here synthesises ON_DEVICE / IN_CLOUD.
 */
import {
  AIError,
  getGenerativeModel,
  InferenceMode,
  Schema,
  type Content,
  type GenerativeModel,
  type GroundingMetadata,
  type HybridParams,
  type LanguageModelExpected,
  type Part,
} from 'firebase/ai';
import type {
  ConsentReceipt,
  DocumentAnalysis,
  EntityCandidate,
  InferenceModeValue,
  InferenceSourceValue,
  OnDeviceAvailability,
  SanitizedPayload,
  VaultMapping,
} from '../types/splitshield';
import { DOCUMENT_CATEGORIES, ENTITY_CATEGORIES } from '../types/splitshield';
import { assertEgressAllowed, EgressBlockedError } from './egressGuard';
import { getFirebase, getModelConfig } from './firebase';
import { telemetry } from './telemetry';

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export class OnDeviceUnavailableError extends Error {
  readonly availability: OnDeviceAvailability;
  constructor(availability: OnDeviceAvailability, message?: string) {
    super(message ?? onDeviceSetupMessage(availability));
    this.name = 'OnDeviceUnavailableError';
    this.availability = availability;
  }
}

export class FirebaseNotConfiguredError extends Error {
  constructor() {
    super('Firebase is not configured. Copy .env.example to .env.local and add your Firebase web config to enable AI calls.');
    this.name = 'FirebaseNotConfiguredError';
  }
}

/** Thrown when the SDK reports a source that violates the requested guarantee. */
export class RoutingViolationError extends Error {
  constructor(expected: string, actual: InferenceSourceValue | undefined) {
    super(`Routing violation: expected ${expected} but SDK reported ${actual ?? 'no inferenceSource'}. Result discarded.`);
    this.name = 'RoutingViolationError';
  }
}

export function onDeviceSetupMessage(a: OnDeviceAvailability): string {
  switch (a) {
    case 'unsupported':
      return 'Gemini Nano is not exposed in this browser (no LanguageModel API). Use Chrome 139+ on desktop and enable chrome://flags/#prompt-api-for-gemini-nano-multimodal-input, then restart Chrome.';
    case 'unavailable':
      return 'Chrome reports the on-device model as unavailable on this device (hardware, disk space or policy). Air-Gap mode cannot run here.';
    case 'downloadable':
      return 'Gemini Nano is downloadable. Click "Prepare on-device model" to start the download.';
    case 'downloading':
      return 'Gemini Nano is downloading. Air-Gap analysis will be available when it completes.';
    default:
      return 'On-device model status unknown.';
  }
}

/* ------------------------------------------------------------------ */
/* On-device availability (Chrome Prompt API)                          */
/* ------------------------------------------------------------------ */

export type InputKind = 'text' | 'image';

interface LanguageModelLike {
  availability(options?: unknown): Promise<string>;
  create(options?: unknown): Promise<{
    prompt(input: unknown, options?: unknown): Promise<string>;
    destroy(): void;
  }>;
}

function languageModelApi(): LanguageModelLike | undefined {
  return (globalThis as unknown as { LanguageModel?: LanguageModelLike }).LanguageModel;
}

const TEXT_IO: LanguageModelExpected[] = [{ type: 'text', languages: ['en'] }];

function expectedInputs(kind: InputKind): LanguageModelExpected[] {
  // Explicit per-kind inputs: the SDK default includes `image`, which would make
  // text-only users without the multimodal flag look "unavailable".
  return kind === 'image' ? [...TEXT_IO, { type: 'image' }] : TEXT_IO;
}

export async function probeOnDevice(kind: InputKind): Promise<OnDeviceAvailability> {
  const lm = languageModelApi();
  let result: OnDeviceAvailability;
  if (!lm?.availability) result = 'unsupported';
  else {
    try {
      const a = await lm.availability({ expectedInputs: expectedInputs(kind), expectedOutputs: TEXT_IO });
      result = (['unavailable', 'downloadable', 'downloading', 'available'] as const).includes(a as never)
        ? (a as OnDeviceAvailability)
        : 'unknown';
    } catch {
      result = 'unavailable';
    }
  }
  telemetry.setAvailability(kind, result);
  if (result === 'available' && kind === 'text') telemetry.setDownloadProgress(null);
  return result;
}

/* ------------------------------------------------------------------ */
/* Schemas                                                             */
/* ------------------------------------------------------------------ */

export const piiExtractionSchema = Schema.object({
  properties: {
    documentType: Schema.enumString({ enum: [...DOCUMENT_CATEGORIES] }),
    briefSummary: Schema.string({ description: 'Two-sentence neutral summary. Refer to people by role, not name.' }),
    entities: Schema.array({
      items: Schema.object({
        properties: {
          category: Schema.enumString({ enum: [...ENTITY_CATEGORIES] }),
          exactText: Schema.string({ description: 'Verbatim substring copied from the document.' }),
        },
      }),
    }),
  },
});

/** Image variant: also returns a verbatim transcript so entities can be validated and tokenized. */
export const imageExtractionSchema = Schema.object({
  properties: {
    transcript: Schema.string({ description: 'Verbatim transcription of all text visible in the image.' }),
    documentType: Schema.enumString({ enum: [...DOCUMENT_CATEGORIES] }),
    briefSummary: Schema.string({ description: 'Two-sentence neutral summary. Refer to people by role, not name.' }),
    entities: Schema.array({
      items: Schema.object({
        properties: {
          category: Schema.enumString({ enum: [...ENTITY_CATEGORIES] }),
          exactText: Schema.string({ description: 'Verbatim substring copied from the transcript.' }),
        },
      }),
    }),
  },
});



const EXTRACTION_SYSTEM = [
  'You are a PII extraction engine running inside a privacy firewall.',
  'Classify the document as one of LEASE, INVOICE, LEGAL_NOTICE, ID_RECORD, FIELD_NOTE.',
  'List every sensitive entity with category PERSON (people and named organisations acting as parties), PHONE, EMAIL, GOV_ID, ADDRESS (street addresses and localities), ACCOUNT_NO (bank, IBAN, card, policy, patient account).',
  'exactText MUST be copied character-for-character from the document. Do not normalise. Do not invent.',
  'Text like {{PERSON_1}} is an already-masked placeholder: never return it as an entity.',
  'Respond with JSON only.',
].join(' ');

export const CLOUD_REASONING_SYSTEM = [
  'You are SplitShield, a careful legal and financial document analyst.',
  'Sensitive identifiers in the input have been replaced with placeholders such as {{PERSON_1}}, {{ADDRESS_1}}, {{ACCOUNT_NO_1}}.',
  'Keep every placeholder exactly as written, including the double braces, whenever you refer to that entity.',
  'Never guess or invent the real value behind a placeholder.',
  'Be concise, structured, and note uncertainty. This is not legal advice.',
].join(' ');

/* ------------------------------------------------------------------ */
/* Model factory                                                       */
/* ------------------------------------------------------------------ */

interface ModelSpec {
  mode: InferenceModeValue;
  cloudModel: string;
  inputKind: InputKind;
  structured: boolean;
  systemInstruction: string;
  grounding: boolean;
}

const modelCache = new Map<string, GenerativeModel>();

function buildModel(spec: ModelSpec): GenerativeModel {
  const fb = getFirebase();
  if (!fb) throw new FirebaseNotConfiguredError();
  const key = JSON.stringify(spec);
  const cached = modelCache.get(key);
  if (cached) return cached;

  // Note: in hybrid mode, top-level generationConfig is ignored by the SDK.
  // Cloud config goes in inCloudParams; on-device structured output goes in
  // onDeviceParams.promptOptions.responseConstraint.
  const params: HybridParams = {
    mode: spec.mode,
    inCloudParams: {
      model: spec.cloudModel,
      systemInstruction: spec.systemInstruction,
      generationConfig: spec.structured
        ? { responseMimeType: 'application/json', responseSchema: spec.inputKind === 'image' ? imageExtractionSchema : piiExtractionSchema, maxOutputTokens: 2048, temperature: 0 }
        : { maxOutputTokens: 2048, temperature: 0.2 },
      ...(spec.grounding ? { tools: [{ googleSearch: {} }] } : {}),
    },
    onDeviceParams: {
      createOptions: {
        expectedInputs: expectedInputs(spec.inputKind),
        expectedOutputs: TEXT_IO,
        // systemInstruction is not forwarded on-device; use an initial system prompt.
        initialPrompts: [{ role: 'system', content: [{ type: 'text', value: spec.systemInstruction }] }],
      },
      // Documented pattern: pass the Schema helper object itself as responseConstraint.
      ...(spec.structured ? { promptOptions: { responseConstraint: spec.inputKind === 'image' ? imageExtractionSchema : piiExtractionSchema } } : {}),
    },
  };
  const model = getGenerativeModel(fb.ai, params);
  modelCache.set(key, model);
  return model;
}

/**
 * Prepare the on-device model. MUST be called from a user gesture
 * (button click) — the Prompt API rejects downloads without activation.
 */
export async function initializeOnDeviceModel(kind: InputKind = 'text'): Promise<OnDeviceAvailability> {
  const before = await probeOnDevice(kind);
  if (before === 'unsupported' || before === 'unavailable') return before;
  const model = buildModel({
    mode: InferenceMode.ONLY_ON_DEVICE,
    cloudModel: getModelConfig().cloudFallbackModel,
    inputKind: kind,
    structured: true,
    systemInstruction: EXTRACTION_SYSTEM,
    grounding: false,
  });
  telemetry.setDownloadProgress(before === 'available' ? null : 0);
  try {
    await model.initializeDeviceModel((v) => telemetry.setDownloadProgress(v));
  } finally {
    // initializeDeviceModel resolves once the download has been requested;
    // re-probe to show the true state.
    const after = await probeOnDevice(kind);
    telemetry.setDownloadProgress(after === 'downloading' ? (telemetry.getState().downloadProgress ?? 0) : null);
  }
  return probeOnDevice(kind);
}

/* ------------------------------------------------------------------ */
/* Core invocation with telemetry                                      */
/* ------------------------------------------------------------------ */

export interface InferenceResult {
  text: string;
  inferenceSource: InferenceSourceValue | null;
  latencyMs: number;
  model: string;
  mode: InferenceModeValue;
  grounding?: GroundingMetadata;
}

interface InvokeArgs {
  spec: ModelSpec;
  contents: Content[];
  purpose: string;
  caseId?: string;
  maskedCount?: number;
  /** When set, the SDK-reported source must equal this or the result is discarded. */
  requireSource?: InferenceSourceValue;
}

function errorCode(e: unknown): string {
  if (e instanceof EgressBlockedError) return 'egress-blocked';
  if (e instanceof OnDeviceUnavailableError) return `on-device-${e.availability}`;
  if (e instanceof RoutingViolationError) return 'routing-violation';
  if (e instanceof AIError) return e.code;
  if (e instanceof Error) return e.name;
  return 'unknown';
}

async function invoke(args: InvokeArgs): Promise<InferenceResult> {
  const { spec } = args;
  const model = buildModel(spec);
  const modelLabel = spec.mode === 'only_on_device' ? 'gemini-nano (Chrome)' : spec.cloudModel;
  const t0 = performance.now();
  telemetry.setBusy({ purpose: args.purpose, mode: spec.mode });
  try {
    const result = await model.generateContent({ contents: args.contents });
    const latencyMs = Math.round(performance.now() - t0);
    const source = result.response.inferenceSource ?? null;
    if (args.requireSource && source !== args.requireSource) {
      throw new RoutingViolationError(args.requireSource, result.response.inferenceSource);
    }
    const text = result.response.text();
    const reportedModel = source === 'on_device' ? 'gemini-nano (Chrome)' : spec.cloudModel;
    telemetry.record({
      purpose: args.purpose,
      mode: spec.mode,
      inferenceSource: source,
      engine: 'firebase-ai',
      model: reportedModel,
      latencyMs,
      status: 'success',
      maskedCount: args.maskedCount,
      caseId: args.caseId,
    });
    return {
      text,
      inferenceSource: source,
      latencyMs,
      model: reportedModel,
      mode: spec.mode,
      grounding: result.response.candidates?.[0]?.groundingMetadata,
    };
  } catch (e) {
    telemetry.record({
      purpose: args.purpose,
      mode: spec.mode,
      inferenceSource: null,
      engine: 'firebase-ai',
      model: modelLabel,
      latencyMs: Math.round(performance.now() - t0),
      status: 'failure',
      errorCode: errorCode(e),
      caseId: args.caseId,
    });
    throw e;
  } finally {
    telemetry.setBusy(null);
  }
}

function recordBlocked(purpose: string, mode: InferenceModeValue, model: string, e: unknown, caseId?: string) {
  telemetry.record({
    purpose,
    mode,
    inferenceSource: null,
    engine: 'firebase-ai',
    model,
    latencyMs: 0,
    status: 'blocked',
    errorCode: errorCode(e),
    caseId,
  });
}

/* ------------------------------------------------------------------ */
/* Structured extraction parsing                                       */
/* ------------------------------------------------------------------ */

export function parseExtraction(raw: string): DocumentAnalysis {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  let obj: unknown;
  try {
    obj = JSON.parse(cleaned);
  } catch {
    throw new Error('Model returned invalid JSON for structured extraction.');
  }
  const o = obj as { documentType?: unknown; briefSummary?: unknown; entities?: unknown; transcript?: unknown };
  const documentType = DOCUMENT_CATEGORIES.includes(o.documentType as never) ? (o.documentType as DocumentAnalysis['documentType']) : 'FIELD_NOTE';
  const entities: EntityCandidate[] = Array.isArray(o.entities)
    ? o.entities.flatMap((e) => {
        const en = e as { category?: unknown; exactText?: unknown };
        if (typeof en.exactText !== 'string' || !ENTITY_CATEGORIES.includes(en.category as never)) return [];
        if (/\{\{.*\}\}/.test(en.exactText)) return [];
        return [{ text: en.exactText, category: en.category as EntityCandidate['category'], source: 'model' as const }];
      })
    : [];
  return {
    documentType,
    briefSummary: typeof o.briefSummary === 'string' ? o.briefSummary : '',
    entities,
    ...(typeof o.transcript === 'string' && o.transcript.trim() ? { transcript: o.transcript } : {}),
  };
}

/** Split long text on paragraph boundaries so each chunk stays under `max` chars. */
export function chunkText(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const paras = text.split(/(\n\s*\n)/);
  const chunks: string[] = [];
  let cur = '';
  for (const p of paras) {
    if ((cur + p).length > max && cur) {
      chunks.push(cur);
      cur = '';
    }
    if (p.length > max) {
      for (let i = 0; i < p.length; i += max) chunks.push(p.slice(i, i + max));
    } else cur += p;
  }
  if (cur.trim()) chunks.push(cur);
  return chunks;
}

function mergeAnalyses(parts: DocumentAnalysis[]): DocumentAnalysis {
  const first = parts[0] ?? { documentType: 'FIELD_NOTE' as const, briefSummary: '', entities: [] };
  return {
    documentType: first.documentType,
    briefSummary: parts.map((p) => p.briefSummary).filter(Boolean).join(' '),
    entities: parts.flatMap((p) => p.entities),
    ...(first.transcript ? { transcript: first.transcript } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Public workflows                                                    */
/* ------------------------------------------------------------------ */

export interface AnalysisOutcome {
  analysis: DocumentAnalysis;
  runs: InferenceResult[];
}

/**
 * Air-Gap analysis — ONLY_ON_DEVICE. Accepts raw text and inline JPEG/PNG.
 * Never reaches the network: preflight refuses when LanguageModel is absent
 * (which would otherwise make the SDK route to cloud), and any result whose
 * reported source is not on_device is discarded.
 */
export async function analyzeOnDeviceOnly(input: {
  rawText: string;
  image?: { mimeType: 'image/jpeg' | 'image/png'; base64: string };
  caseId: string;
}): Promise<AnalysisOutcome> {
  const kind: InputKind = input.image ? 'image' : 'text';
  const availability = await probeOnDevice(kind);
  const purpose = input.image ? 'Air-Gap image extraction' : 'Air-Gap PII extraction';
  if (availability !== 'available') {
    const err = new OnDeviceUnavailableError(availability);
    recordBlocked(purpose, 'only_on_device', 'gemini-nano (Chrome)', err, input.caseId);
    throw err;
  }
  if (input.image && !['image/jpeg', 'image/png'].includes(input.image.mimeType)) {
    throw new Error('On-device inference accepts only inline JPEG or PNG images.');
  }
  const spec: ModelSpec = {
    mode: InferenceMode.ONLY_ON_DEVICE,
    cloudModel: getModelConfig().cloudFallbackModel,
    inputKind: kind,
    structured: true,
    systemInstruction: EXTRACTION_SYSTEM,
    grounding: false,
  };
  const chunks = input.image ? [input.rawText] : chunkText(input.rawText, getModelConfig().localCharThreshold);
  const runs: InferenceResult[] = [];
  const parts: DocumentAnalysis[] = [];
  for (const chunk of chunks) {
    const p: Part[] = [];
    if (input.image) p.push({ type: 'inlineData', inlineData: { mimeType: input.image.mimeType, data: input.image.base64 } });
    p.push({ type: 'text', text: chunk.trim() ? `Document:\n${chunk}` : 'Transcribe all text in this image verbatim into transcript, then classify it and extract entities whose exactText is copied from your transcript.' });
    const run = await invoke({ spec, contents: [{ role: 'user', parts: p }], purpose, caseId: input.caseId, requireSource: 'on_device' });
    runs.push(run);
    parts.push(parseExtraction(run.text));
  }
  return { analysis: mergeAnalyses(parts), runs };
}

/**
 * Default analysis — PREFER_ON_DEVICE over PRE-MASKED text.
 * If preflight is not `available`, the SDK will use the cloud fallback model,
 * so a consent receipt for the exact payload is required.
 */
export async function analyzePreferOnDevice(input: {
  payload: SanitizedPayload;
  receipt: ConsentReceipt | null;
  mappings: VaultMapping[];
  dismissed: string[];
  caseId: string;
}): Promise<AnalysisOutcome> {
  const availability = await probeOnDevice('text');
  const purpose = 'Document analysis (prefer on-device)';
  const willUseCloud = availability !== 'available';
  if (willUseCloud || input.receipt) {
    try {
      await assertEgressAllowed(input.payload, input.receipt, input.mappings, input.dismissed);
    } catch (e) {
      recordBlocked(purpose, 'prefer_on_device', input.payload.model, e, input.caseId);
      throw e;
    }
  }
  const spec: ModelSpec = {
    mode: InferenceMode.PREFER_ON_DEVICE,
    cloudModel: input.payload.model,
    inputKind: 'text',
    structured: true,
    systemInstruction: input.payload.systemInstruction,
    grounding: false,
  };
  const docText = input.payload.turns.at(-1)?.text ?? '';
  const chunks = willUseCloud ? [docText] : chunkText(docText, getModelConfig().localCharThreshold);
  const runs: InferenceResult[] = [];
  const parts: DocumentAnalysis[] = [];
  for (const chunk of chunks) {
    const run = await invoke({ spec, contents: [{ role: 'user', parts: [{ type: 'text', text: chunk }] }], purpose, caseId: input.caseId });
    runs.push(run);
    parts.push(parseExtraction(run.text));
  }
  return { analysis: mergeAnalyses(parts), runs };
}

/** True when a PREFER_ON_DEVICE analysis will need cloud consent right now. */
export async function preferOnDeviceNeedsConsent(): Promise<boolean> {
  return (await probeOnDevice('text')) !== 'available';
}

/**
 * Consented cloud reasoning: ONLY_IN_CLOUD or PREFER_IN_CLOUD.
 * Sends exactly `payload.turns` (full multi-turn history) — the same bytes the
 * user approved in the Payload Inspector.
 */
export async function runConsentedCloud(input: {
  payload: SanitizedPayload;
  receipt: ConsentReceipt | null;
  mappings: VaultMapping[];
  dismissed: string[];
  caseId: string;
  purpose: string;
}): Promise<InferenceResult> {
  const { payload } = input;
  if (payload.mode !== 'only_in_cloud' && payload.mode !== 'prefer_in_cloud') {
    throw new Error(`runConsentedCloud does not accept mode ${payload.mode}`);
  }
  if (telemetry.getState().airGapLock) {
    const err = new EgressBlockedError(['Air-Gap Privacy Lock is on — cloud escalation disabled']);
    recordBlocked(input.purpose, payload.mode, payload.model, err, input.caseId);
    throw err;
  }
  try {
    await assertEgressAllowed(payload, input.receipt, input.mappings, input.dismissed);
  } catch (e) {
    recordBlocked(input.purpose, payload.mode, payload.model, e, input.caseId);
    throw e;
  }
  const spec: ModelSpec = {
    mode: payload.mode,
    cloudModel: payload.model,
    inputKind: 'text',
    structured: false,
    systemInstruction: payload.systemInstruction,
    grounding: payload.useSearchGrounding,
  };
  // PREFER_IN_CLOUD may fall back on-device; the fallback receives the same
  // sanitized contents, so nothing raw is ever in this request either way.
  const contents: Content[] = payload.turns.map((t) => ({ role: t.role, parts: [{ type: 'text', text: t.text }] }));
  return invoke({ spec, contents, purpose: input.purpose, caseId: input.caseId });
}

/* ------------------------------------------------------------------ */
/* Local audio transcription (Chrome Prompt API, direct)               */
/* ------------------------------------------------------------------ */

/**
 * The Firebase hybrid adapter only converts text + JPEG/PNG for on-device use,
 * so audio cannot be processed locally through it. Where Chrome exposes audio
 * input on the Prompt API we transcribe locally, then tokenize the transcript.
 * If not, the audio workflow is blocked — raw audio is never uploaded.
 */
export async function probeLocalAudio(): Promise<OnDeviceAvailability> {
  const lm = languageModelApi();
  if (!lm?.availability) return 'unsupported';
  try {
    const a = await lm.availability({ expectedInputs: [{ type: 'audio' }], expectedOutputs: TEXT_IO });
    return (['unavailable', 'downloadable', 'downloading', 'available'] as const).includes(a as never) ? (a as OnDeviceAvailability) : 'unknown';
  } catch {
    return 'unavailable';
  }
}

export async function transcribeAudioLocally(blob: Blob, caseId: string): Promise<string> {
  const lm = languageModelApi();
  const availability = await probeLocalAudio();
  const purpose = 'Local audio transcription';
  if (!lm || availability !== 'available') {
    const err = new OnDeviceUnavailableError(
      availability,
      'Local audio transcription is not available in this browser (Prompt API audio input). Raw audio is never uploaded — paste a transcript instead.',
    );
    telemetry.record({ purpose, mode: 'only_on_device', inferenceSource: null, engine: 'chrome-prompt-api', model: 'gemini-nano (Chrome)', latencyMs: 0, status: 'blocked', errorCode: errorCode(err), caseId });
    throw err;
  }
  const t0 = performance.now();
  const session = await lm.create({ expectedInputs: [{ type: 'audio' }], expectedOutputs: TEXT_IO });
  try {
    const text = await session.prompt([
      { role: 'user', content: [{ type: 'text', value: 'Transcribe this audio verbatim. Output only the transcript.' }, { type: 'audio', value: blob }] },
    ]);
    telemetry.record({ purpose, mode: 'only_on_device', inferenceSource: null, engine: 'chrome-prompt-api', model: 'gemini-nano (Chrome)', latencyMs: Math.round(performance.now() - t0), status: 'success', caseId });
    return text;
  } catch (e) {
    telemetry.record({ purpose, mode: 'only_on_device', inferenceSource: null, engine: 'chrome-prompt-api', model: 'gemini-nano (Chrome)', latencyMs: Math.round(performance.now() - t0), status: 'failure', errorCode: errorCode(e), caseId });
    throw e;
  } finally {
    session.destroy();
  }
}

export { EXTRACTION_SYSTEM };

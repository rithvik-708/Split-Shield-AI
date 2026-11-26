/**
 * SplitShield shared domain types.
 *
 * Naming convention: anything typed `Raw*` may contain original PII and must
 * never be passed to Firestore, telemetry, logging or a cloud request.
 * `Sanitized*` types are safe to leave the device.
 */

export const DOCUMENT_CATEGORIES = ['LEASE', 'INVOICE', 'LEGAL_NOTICE', 'ID_RECORD', 'FIELD_NOTE'] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export const ENTITY_CATEGORIES = ['PERSON', 'PHONE', 'EMAIL', 'GOV_ID', 'ADDRESS', 'ACCOUNT_NO'] as const;
export type EntityCategory = (typeof ENTITY_CATEGORIES)[number];

/** Where a detection came from. Shown in the UI so users can judge confidence. */
export type DetectionSource = 'model' | 'regex' | 'manual';

/** A single PII occurrence located in the original text. Contains raw PII. */
export interface RawSpan {
  start: number;
  end: number;
  text: string;
  category: EntityCategory;
  source: DetectionSource;
}

/** An entity candidate before validation (e.g. straight from the model). */
export interface EntityCandidate {
  text: string;
  category: EntityCategory;
  source: DetectionSource;
}

/** Placeholder like `{{PERSON_1}}`. */
export type Placeholder = `{{${EntityCategory}_${number}}}`;

/** One vault row. Lives ONLY in IndexedDB / memory. Contains raw PII. */
export interface VaultMapping {
  id: string; // `${caseId}:${placeholder}`
  caseId: string;
  placeholder: Placeholder;
  original: string;
  category: EntityCategory;
  source: DetectionSource;
  createdAt: number;
}

export interface TokenizationResult {
  /** Tokenized (sanitized) text. Safe to send after consent. */
  sanitizedText: string;
  /** Resolved non-overlapping spans in the original text (raw). */
  spans: RawSpan[];
  /** Placeholder → original mapping for this case (raw). */
  mappings: VaultMapping[];
  /** Per-category counts of masked occurrences. */
  stats: Record<EntityCategory, number>;
  /** Spans in the sanitized text where each placeholder sits (for highlighting). */
  placeholderSpans: { start: number; end: number; placeholder: Placeholder; category: EntityCategory }[];
}

/** Values the SDK actually reports. Never synthesised by SplitShield. */
export type InferenceSourceValue = 'on_device' | 'in_cloud';

export type InferenceModeValue = 'only_on_device' | 'prefer_on_device' | 'prefer_in_cloud' | 'only_in_cloud';

export type OnDeviceAvailability = 'unsupported' | 'unavailable' | 'downloadable' | 'downloading' | 'available' | 'unknown';

export type CloudOperation =
  | 'DOCUMENT_ANALYSIS_FALLBACK'
  | 'CLAUSE_ANALYSIS'
  | 'MULTI_TURN_QA'
  | 'PDF_ANALYSIS'
  | 'AUDIO_ANALYSIS'
  | 'SEARCH_GROUNDING';

export const CLOUD_OPERATION_LABELS: Record<CloudOperation, string> = {
  DOCUMENT_ANALYSIS_FALLBACK: 'Document analysis (cloud fallback)',
  CLAUSE_ANALYSIS: 'Advanced clause analysis',
  MULTI_TURN_QA: 'Multi-turn document Q&A',
  PDF_ANALYSIS: 'PDF addendum analysis',
  AUDIO_ANALYSIS: 'Audio memo analysis',
  SEARCH_GROUNDING: 'Regulatory verification (Google Search grounding)',
};

/** A single message in the sanitized outbound conversation. */
export interface SanitizedTurn {
  role: 'user' | 'model';
  text: string;
}

/** The exact payload that will cross the network. Contains no raw PII (verified). */
export interface SanitizedPayload {
  operation: CloudOperation;
  mode: InferenceModeValue;
  model: string;
  systemInstruction: string;
  /** Full cumulative history, including the new user turn as the last element. */
  turns: SanitizedTurn[];
  useSearchGrounding: boolean;
  /** SHA-256 of the canonical serialisation; bound into the consent receipt. */
  digest: string;
  byteSize: number;
}

/** Proof that a human approved one specific payload. Single use. */
export interface ConsentReceipt {
  id: string;
  digest: string;
  approvedAt: number;
  operation: CloudOperation;
}

export type TelemetryStatus = 'success' | 'failure' | 'blocked';

/** One telemetry event. Never contains raw PII or payload text. */
export interface TelemetryEvent {
  id: string;
  at: number;
  purpose: string;
  mode: InferenceModeValue;
  /** Exactly what the SDK returned in response.inferenceSource; null if no response. */
  inferenceSource: InferenceSourceValue | null;
  /**
   * Which runtime executed. 'firebase-ai' = hybrid SDK (source from response);
   * 'chrome-prompt-api' = direct local Prompt API call (always on-device by
   * construction; inferenceSource stays null because no SDK response exists).
   */
  engine: 'firebase-ai' | 'chrome-prompt-api';
  model: string;
  latencyMs: number;
  status: TelemetryStatus;
  /** True only when inferenceSource === 'on_device'. */
  localExecution: boolean;
  errorCode?: string;
  maskedCount?: number;
  caseId?: string;
}

export interface DocumentAnalysis {
  documentType: DocumentCategory;
  briefSummary: string;
  entities: EntityCandidate[];
  /** Image runs only: verbatim on-device transcript (raw; memory only). */
  transcript?: string;
}

/** What gets written to Firestore. Built only by toSanitizedCaseRecord(). */
export interface SanitizedCaseRecord {
  caseId: string;
  ownerUid: string;
  title: string;
  documentType: DocumentCategory | null;
  sanitizedText: string;
  sanitizedSummary: string;
  maskedCounts: Record<EntityCategory, number>;
  createdAt: number;
  updatedAt: number;
  schemaVersion: 1;
}

export interface SanitizedHistoryRecord {
  id: string;
  caseId: string;
  ownerUid: string;
  operation: CloudOperation | 'LOCAL_ANALYSIS';
  sanitizedPrompt: string;
  sanitizedResponse: string;
  inferenceSource: InferenceSourceValue | null;
  model: string;
  latencyMs: number;
  createdAt: number;
}

export interface CaseState {
  caseId: string;
  title: string;
  /** RAW original. Memory only. */
  rawText: string;
  image?: { mimeType: 'image/jpeg' | 'image/png'; base64: string; name: string };
  analysis: DocumentAnalysis | null;
  /** All entity candidates (model + regex + manual) that the user has kept. */
  candidates: EntityCandidate[];
  /** Exact strings the user dismissed as false positives. */
  dismissed: string[];
  createdAt: number;
}

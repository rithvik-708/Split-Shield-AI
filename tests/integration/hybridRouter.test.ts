/**
 * Router invariants. The SDK boundary (getGenerativeModel) is mocked so we can
 * observe exactly what the router would send and what source the "SDK" reports.
 * Real on-device / cloud execution is exercised in the browser, not here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { params: { mode: string; inCloudParams?: { model?: string; tools?: unknown[] } }; request: unknown }[] = [];
let reportSource: 'on_device' | 'in_cloud' | undefined = 'on_device';
const responseText = JSON.stringify({
  documentType: 'LEASE',
  briefSummary: 'A lease.',
  entities: [{ category: 'PERSON', exactText: 'Arjun Vellanki' }],
});

vi.mock('firebase/ai', async (orig) => {
  const actual = await orig<typeof import('firebase/ai')>();
  return {
    ...actual,
    getGenerativeModel: (_ai: unknown, params: { mode: string }) => ({
      initializeDeviceModel: async () => undefined,
      generateContent: async (request: unknown) => {
        calls.push({ params, request });
        return {
          response: {
            inferenceSource: reportSource,
            text: () => responseText,
            candidates: [{}],
          },
        };
      },
    }),
  };
});

vi.mock('../../src/lib/firebase', async () => {
  const { DEFAULT_MODEL_CONFIG } = await import('../../src/lib/modelConfig');
  return {
    getFirebase: () => ({ ai: {} }),
    getModelConfig: () => DEFAULT_MODEL_CONFIG,
  };
});

const { analyzeOnDeviceOnly, analyzePreferOnDevice, runConsentedCloud, OnDeviceUnavailableError, RoutingViolationError, CLOUD_REASONING_SYSTEM, EXTRACTION_SYSTEM } =
  await import('../../src/lib/firebaseHybrid');
const { buildSanitizedPayload, issueConsentReceipt, EgressBlockedError } = await import('../../src/lib/egressGuard');
const { tokenize } = await import('../../src/lib/tokenizer');
const { telemetry, summarise } = await import('../../src/lib/telemetry');

const RAW = 'Tenant Arjun Vellanki, phone 9876543210, Aadhaar 2345 6789 0124.';
const tok = tokenize(RAW, { caseId: 'c1', candidates: [{ text: 'Arjun Vellanki', category: 'PERSON', source: 'model' }] });

function installLanguageModel(availability: string) {
  (globalThis as Record<string, unknown>).LanguageModel = {
    availability: async () => availability,
    create: async () => ({ prompt: async () => '', destroy() {} }),
  };
}

beforeEach(() => {
  calls.length = 0;
  reportSource = 'on_device';
  telemetry.clear();
  telemetry.setAirGapLock(false);
});
afterEach(() => {
  delete (globalThis as Record<string, unknown>).LanguageModel;
});

describe('ONLY_ON_DEVICE (Air-Gap)', () => {
  it('makes zero model calls when LanguageModel is absent (SDK would otherwise route to cloud)', async () => {
    await expect(analyzeOnDeviceOnly({ rawText: RAW, caseId: 'c1' })).rejects.toBeInstanceOf(OnDeviceUnavailableError);
    expect(calls).toHaveLength(0);
    const ev = telemetry.getState().events[0]!;
    expect(ev.status).toBe('blocked');
    expect(ev.inferenceSource).toBeNull();
  });

  it('refuses while the model is still downloadable', async () => {
    installLanguageModel('downloadable');
    await expect(analyzeOnDeviceOnly({ rawText: RAW, caseId: 'c1' })).rejects.toThrow(/downloadable/);
    expect(calls).toHaveLength(0);
  });

  it('runs with mode only_on_device and records the SDK-reported source', async () => {
    installLanguageModel('available');
    const out = await analyzeOnDeviceOnly({ rawText: RAW, caseId: 'c1' });
    expect(calls[0]!.params.mode).toBe('only_on_device');
    expect(out.analysis.entities[0]!.text).toBe('Arjun Vellanki');
    const s = summarise(telemetry.getState().events);
    expect(s.local).toBe(1);
    expect(s.cloud).toBe(0);
  });

  it('discards a result if the SDK reports in_cloud for an air-gapped call', async () => {
    installLanguageModel('available');
    reportSource = 'in_cloud';
    await expect(analyzeOnDeviceOnly({ rawText: RAW, caseId: 'c1' })).rejects.toBeInstanceOf(RoutingViolationError);
  });
});

describe('PREFER_ON_DEVICE (default analysis)', () => {
  async function premasked() {
    return buildSanitizedPayload({
      operation: 'DOCUMENT_ANALYSIS_FALLBACK',
      mode: 'prefer_on_device',
      model: 'gemini-3.5-flash-lite',
      systemInstruction: EXTRACTION_SYSTEM,
      turns: [{ role: 'user', text: tok.sanitizedText }],
    });
  }

  it('requires consent when on-device is not available (cloud fallback expected)', async () => {
    const payload = await premasked();
    await expect(analyzePreferOnDevice({ payload, receipt: null, mappings: tok.mappings, dismissed: [], caseId: 'c1' })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(calls).toHaveLength(0);
  });

  it('with consent, sends only the pre-masked text and records the actual source', async () => {
    reportSource = 'in_cloud';
    const payload = await premasked();
    const receipt = issueConsentReceipt(payload);
    await analyzePreferOnDevice({ payload, receipt, mappings: tok.mappings, dismissed: [], caseId: 'c1' });
    const body = JSON.stringify(calls[0]!.request);
    expect(body).not.toContain('Arjun');
    expect(body).not.toContain('9876543210');
    expect(calls[0]!.params.mode).toBe('prefer_on_device');
    expect(telemetry.getState().events[0]!.inferenceSource).toBe('in_cloud');
  });

  it('runs without a modal when on-device is available', async () => {
    installLanguageModel('available');
    const payload = await premasked();
    await analyzePreferOnDevice({ payload, receipt: null, mappings: tok.mappings, dismissed: [], caseId: 'c1' });
    expect(calls).toHaveLength(1);
    expect(telemetry.getState().events[0]!.localExecution).toBe(true);
  });
});

describe('Consented cloud escalation', () => {
  async function qa(text: string, grounding = false) {
    return buildSanitizedPayload({
      operation: grounding ? 'SEARCH_GROUNDING' : 'MULTI_TURN_QA',
      mode: 'only_in_cloud',
      model: 'gemini-3.8-flash',
      systemInstruction: CLOUD_REASONING_SYSTEM,
      turns: [
        { role: 'user', text: tok.sanitizedText },
        { role: 'model', text: 'Noted.' },
        { role: 'user', text },
      ],
      useSearchGrounding: grounding,
    });
  }

  it('blocks without approval and never calls the model', async () => {
    const payload = await qa('Is {{PERSON_1}} liable?');
    await expect(
      runConsentedCloud({ payload, receipt: null, mappings: tok.mappings, dismissed: [], caseId: 'c1', purpose: 'qa' }),
    ).rejects.toBeInstanceOf(EgressBlockedError);
    expect(calls).toHaveLength(0);
  });

  it('sends the full sanitized multi-turn history exactly as approved, with grounding tool', async () => {
    reportSource = 'in_cloud';
    const payload = await qa('Is {{PERSON_1}} liable?', true);
    const receipt = issueConsentReceipt(payload);
    await runConsentedCloud({ payload, receipt, mappings: tok.mappings, dismissed: [], caseId: 'c1', purpose: 'qa' });
    const req = calls[0]!.request as { contents: { role: string; parts: { text: string }[] }[] };
    expect(req.contents.map((c) => c.parts[0]!.text)).toEqual(payload.turns.map((t) => t.text));
    expect(calls[0]!.params.mode).toBe('only_in_cloud');
    expect(calls[0]!.params.inCloudParams?.tools).toEqual([{ googleSearch: {} }]);
  });

  it('a retry cannot reuse a consumed receipt', async () => {
    reportSource = 'in_cloud';
    const payload = await qa('Is {{PERSON_1}} liable?');
    const receipt = issueConsentReceipt(payload);
    await runConsentedCloud({ payload, receipt, mappings: tok.mappings, dismissed: [], caseId: 'c1', purpose: 'qa' });
    await expect(runConsentedCloud({ payload, receipt, mappings: tok.mappings, dismissed: [], caseId: 'c1', purpose: 'qa' })).rejects.toThrow(/already used/);
    expect(calls).toHaveLength(1);
  });

  it('Air-Gap lock blocks escalation even with a valid receipt', async () => {
    telemetry.setAirGapLock(true);
    const payload = await qa('Is {{PERSON_1}} liable?');
    const receipt = issueConsentReceipt(payload);
    await expect(runConsentedCloud({ payload, receipt, mappings: tok.mappings, dismissed: [], caseId: 'c1', purpose: 'qa' })).rejects.toThrow(/Air-Gap/);
    expect(calls).toHaveLength(0);
  });
});

describe('PREFER_IN_CLOUD (clause analysis)', () => {
  it('builds the model with mode prefer_in_cloud and records the SDK-reported fallback source', async () => {
    reportSource = 'on_device'; // simulate the SDK falling back on-device
    const payload = await buildSanitizedPayload({
      operation: 'CLAUSE_ANALYSIS',
      mode: 'prefer_in_cloud',
      model: 'gemini-3.8-flash',
      systemInstruction: CLOUD_REASONING_SYSTEM,
      turns: [{ role: 'user', text: tok.sanitizedText + '\nReview clauses.' }],
    });
    const receipt = issueConsentReceipt(payload);
    const res = await runConsentedCloud({ payload, receipt, mappings: tok.mappings, dismissed: [], caseId: 'c1', purpose: 'clause' });
    expect(calls[0]!.params.mode).toBe('prefer_in_cloud');
    expect(calls[0]!.params.inCloudParams?.model).toBe('gemini-3.8-flash');
    expect(res.inferenceSource).toBe('on_device');
    expect(telemetry.getState().events[0]!.mode).toBe('prefer_in_cloud');
  });

  it('rejects non-cloud modes on the consented cloud path', async () => {
    const payload = await buildSanitizedPayload({ operation: 'CLAUSE_ANALYSIS', mode: 'only_on_device', model: 'x', systemInstruction: 's', turns: [{ role: 'user', text: 'x' }] });
    await expect(runConsentedCloud({ payload, receipt: issueConsentReceipt(payload), mappings: [], dismissed: [], caseId: 'c1', purpose: 'p' })).rejects.toThrow(/does not accept mode/);
  });
});

describe('Image analysis', () => {
  it('requires image-capable on-device availability and sends inline PNG only on-device', async () => {
    installLanguageModel('available');
    const out = await analyzeOnDeviceOnly({ rawText: '', image: { mimeType: 'image/png', base64: 'iVBORw0KGgo=' }, caseId: 'c1' });
    const req = calls[0]!.request as { contents: { parts: { type: string; inlineData?: { mimeType: string } }[] }[] };
    expect(req.contents[0]!.parts[0]!.inlineData?.mimeType).toBe('image/png');
    expect(calls[0]!.params.mode).toBe('only_on_device');
    expect(out.runs[0]!.inferenceSource).toBe('on_device');
  });
});

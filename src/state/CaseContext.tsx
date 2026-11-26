/**
 * In-memory case store. Raw document text and images live ONLY in this React
 * state (browser memory) and vanish on reload. Mappings are mirrored to the
 * IndexedDB vault; sanitized records may be synced to Firestore.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CaseState, DocumentAnalysis, EntityCandidate, EntityCategory, SanitizedCaseRecord, TokenizationResult, VaultMapping } from '../types/splitshield';
import { emptyStats, findOccurrences, makePlaceholder, normaliseKey, parsePlaceholder, tokenize, validateCandidates } from '../lib/tokenizer';
import { emitVaultChanged, getMappingsForCase, putMappings, vaultEvents, deleteCaseMappings } from '../lib/vault';
import { rehydrate } from '../lib/rehydrator';

export interface CaseEntry extends CaseState {
  mappings: VaultMapping[];
  undo: { candidates: EntityCandidate[]; dismissed: string[] }[];
  rejectedCandidates: EntityCandidate[];
  /** Sanitized (tokenized) summary — safe to display tokenized or rehydrate. */
  sanitizedSummary: string;
  analyzedBy: 'on_device' | 'in_cloud' | null;
  restoredFromCloud?: boolean;
}

interface CaseApi {
  cases: CaseEntry[];
  active: CaseEntry | null;
  activeTok: TokenizationResult | null;
  setActive(id: string | null): void;
  createCase(input: { title: string; rawText: string; image?: CaseState['image'] }): string;
  updateText(id: string, rawText: string): void;
  addManual(id: string, text: string, category: EntityCategory): void;
  /** Mask a term that may not appear in the main document (questions, PDFs, transcripts). */
  addVaultTerm(id: string, text: string, category: EntityCategory): Promise<void>;
  recategorize(id: string, text: string, category: EntityCategory): void;
  dismiss(id: string, text: string): void;
  restoreDismissed(id: string, text: string): void;
  undo(id: string): void;
  applyAnalysis(id: string, analysis: DocumentAnalysis, source: 'on_device' | 'in_cloud' | null): { accepted: number; rejected: number; rawText: string };
  setSanitizedSummary(id: string, s: string): void;
  closeCase(id: string, alsoForgetVault?: boolean): Promise<void>;
  closeAll(): void;
  restoreFromRecord(rec: SanitizedCaseRecord): Promise<string>;
  tokenizeCase(c: CaseEntry): TokenizationResult;
}

const Ctx = createContext<CaseApi | null>(null);

function newId() {
  return `case_${crypto.randomUUID().slice(0, 8)}`;
}

export function CaseProvider({ children }: { children: ReactNode }) {
  const [cases, setCases] = useState<CaseEntry[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const casesRef = useRef(cases);
  casesRef.current = cases;

  const patch = useCallback((id: string, fn: (c: CaseEntry) => CaseEntry) => {
    setCases((cs) => cs.map((c) => (c.caseId === id ? fn(c) : c)));
  }, []);

  const snapshot = (c: CaseEntry) => ({ candidates: c.candidates, dismissed: c.dismissed });

  const tokenizeCase = useCallback(
    (c: CaseEntry) => tokenize(c.rawText, { caseId: c.caseId, candidates: c.candidates, existing: c.mappings, dismissed: c.dismissed }),
    [],
  );

  const active = cases.find((c) => c.caseId === activeId) ?? null;
  const activeTok = useMemo(() => (active ? tokenizeCase(active) : null), [active, tokenizeCase]);

  // Mirror newly minted placeholder mappings into the vault (and memory).
  useEffect(() => {
    if (!active || !activeTok) return;
    const known = new Set(active.mappings.map((m) => m.id));
    const fresh = activeTok.mappings.filter((m) => !known.has(m.id));
    if (!fresh.length) return;
    patch(active.caseId, (c) => ({ ...c, mappings: [...c.mappings, ...fresh] }));
    void putMappings(fresh).then(emitVaultChanged);
  }, [active, activeTok, patch]);

  // If the vault is edited elsewhere (Privacy Vault page), resync memory copies.
  useEffect(() => {
    const h = async () => {
      for (const c of casesRef.current) {
        const fromDb = await getMappingsForCase(c.caseId);
        const a = new Set(fromDb.map((m) => m.id));
        if (a.size !== c.mappings.length || c.mappings.some((m) => !a.has(m.id))) {
          patch(c.caseId, (x) => ({ ...x, mappings: fromDb }));
        }
      }
    };
    vaultEvents.addEventListener('change', h);
    return () => vaultEvents.removeEventListener('change', h);
  }, [patch]);

  const createCase: CaseApi['createCase'] = useCallback(({ title, rawText, image }) => {
    const id = newId();
    const entry: CaseEntry = {
      caseId: id,
      title,
      rawText,
      image,
      analysis: null,
      candidates: [],
      dismissed: [],
      createdAt: Date.now(),
      mappings: [],
      undo: [],
      rejectedCandidates: [],
      sanitizedSummary: '',
      analyzedBy: null,
    };
    setCases((cs) => [entry, ...cs]);
    setActiveId(id);
    return id;
  }, []);

  const api: CaseApi = {
    cases,
    active,
    activeTok,
    setActive: setActiveId,
    createCase,
    tokenizeCase,
    updateText: (id, rawText) => patch(id, (c) => ({ ...c, rawText })),
    addManual: (id, text, category) =>
      patch(id, (c) => ({
        ...c,
        undo: [...c.undo, snapshot(c)],
        dismissed: c.dismissed.filter((d) => normaliseKey(d) !== normaliseKey(text)),
        candidates: [...c.candidates.filter((x) => !(x.source === 'manual' && x.text === text)), { text, category, source: 'manual' }],
      })),
    addVaultTerm: async (id, text, category) => {
      const c = casesRef.current.find((x) => x.caseId === id);
      const term = text.trim();
      if (!c || term.length < 2) return;
      if (findOccurrences(c.rawText, term).length) {
        api.addManual(id, term, category);
        return;
      }
      if (c.mappings.some((m) => m.category === category && normaliseKey(m.original) === normaliseKey(term))) return;
      const next = Math.max(0, ...c.mappings.filter((m) => m.category === category).map((m) => parsePlaceholder(m.placeholder)?.index ?? 0)) + 1;
      const placeholder = makePlaceholder(category, next);
      const mapping: VaultMapping = { id: `${id}:${placeholder}`, caseId: id, placeholder, original: term, category, source: 'manual', createdAt: Date.now() };
      patch(id, (x) => ({ ...x, mappings: [...x.mappings, mapping] }));
      await putMappings([mapping]);
      emitVaultChanged();
    },
    recategorize: (id, text, category) =>
      patch(id, (c) => ({
        ...c,
        undo: [...c.undo, snapshot(c)],
        candidates: [...c.candidates.filter((x) => x.text !== text), { text, category, source: 'manual' }],
      })),
    dismiss: (id, text) =>
      patch(id, (c) => ({
        ...c,
        undo: [...c.undo, snapshot(c)],
        candidates: c.candidates.filter((x) => normaliseKey(x.text) !== normaliseKey(text)),
        dismissed: [...new Set([...c.dismissed, text])],
      })),
    restoreDismissed: (id, text) =>
      patch(id, (c) => ({ ...c, undo: [...c.undo, snapshot(c)], dismissed: c.dismissed.filter((d) => d !== text) })),
    undo: (id) =>
      patch(id, (c) => {
        const prev = c.undo.at(-1);
        if (!prev) return c;
        return { ...c, ...prev, undo: c.undo.slice(0, -1) };
      }),
    applyAnalysis: (id, analysis, source) => {
      const c = casesRef.current.find((x) => x.caseId === id);
      if (!c) return { accepted: 0, rejected: 0, rawText: '' };
      // Image runs return an on-device transcript: it becomes (part of) the case text
      // so entities can be validated verbatim and tokenized like any document.
      const TRANSCRIPT_MARK = '[Image transcript — on-device]';
      const rawText =
        analysis.transcript && !c.rawText.includes(TRANSCRIPT_MARK)
          ? [c.rawText.trim(), `${TRANSCRIPT_MARK}\n${analysis.transcript}`].filter(Boolean).join('\n\n')
          : c.rawText;
      const { accepted, rejected } = validateCandidates(rawText, analysis.entities);
      const dismissedKeys = new Set(c.dismissed.map(normaliseKey));
      const keep = accepted.filter((a) => !dismissedKeys.has(normaliseKey(a.text)));
      patch(id, (x) => ({
        ...x,
        rawText,
        undo: [...x.undo, snapshot(x)],
        analysis,
        analyzedBy: source,
        candidates: [...x.candidates.filter((k) => k.source === 'manual'), ...keep],
        rejectedCandidates: rejected,
      }));
      return { accepted: keep.length, rejected: rejected.length, rawText };
    },
    setSanitizedSummary: (id, s) => patch(id, (c) => ({ ...c, sanitizedSummary: s })),
    closeCase: async (id, alsoForgetVault) => {
      setCases((cs) => cs.filter((c) => c.caseId !== id));
      setActiveId((a) => (a === id ? null : a));
      if (alsoForgetVault) {
        await deleteCaseMappings(id);
        emitVaultChanged();
      }
    },
    closeAll: () => {
      setCases([]);
      setActiveId(null);
    },
    restoreFromRecord: async (rec) => {
      const existing = casesRef.current.find((c) => c.caseId === rec.caseId);
      if (existing) {
        setActiveId(rec.caseId);
        return rec.caseId;
      }
      const mappings = await getMappingsForCase(rec.caseId);
      const rh = rehydrate(rec.sanitizedText, mappings);
      // Rebuild candidates from the restored segments so masking is identical.
      const candidates: EntityCandidate[] = rh.segments
        .filter((s) => s.placeholder && s.resolved && s.category)
        .map((s) => ({ text: s.text, category: s.category as EntityCategory, source: 'manual' as const }));
      const entry: CaseEntry = {
        caseId: rec.caseId,
        title: rec.title,
        rawText: rh.text,
        analysis: rec.documentType ? { documentType: rec.documentType, briefSummary: '', entities: [] } : null,
        candidates,
        dismissed: [],
        createdAt: rec.createdAt,
        mappings,
        undo: [],
        rejectedCandidates: [],
        sanitizedSummary: rec.sanitizedSummary,
        analyzedBy: null,
        restoredFromCloud: true,
      };
      setCases((cs) => [entry, ...cs]);
      setActiveId(rec.caseId);
      return rec.caseId;
    },
  };

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useCases(): CaseApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('useCases must be used inside CaseProvider');
  return c;
}

export function totalMasked(tok: TokenizationResult | null) {
  if (!tok) return 0;
  return Object.values(tok.stats ?? emptyStats()).reduce((a, b) => a + b, 0);
}

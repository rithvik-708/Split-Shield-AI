/**
 * SplitShield side panel. Reuses the web app's tokenizer, vault and hybrid
 * router. The extension performs LOCAL work only (regex + on-device Gemini
 * Nano via ONLY_ON_DEVICE) and saves sanitized cases; consented cloud
 * escalation stays in the web app where the Payload Inspector lives.
 */
import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Cpu, Loader2, Save, ShieldCheck } from 'lucide-react';
import '../src/index.css';
import type { EntityCandidate } from '../src/types/splitshield';
import { tokenize } from '../src/lib/tokenizer';
import { putMappings } from '../src/lib/vault';
import { analyzeOnDeviceOnly, probeOnDevice, onDeviceSetupMessage } from '../src/lib/firebaseHybrid';
import { ensureGuestAuth, isFirebaseConfigured } from '../src/lib/firebase';
import { saveCase, toSanitizedCaseRecord } from '../src/lib/persistence';
import { TokenText } from '../src/components/TokenizedText';
import { Badge, Button, SourceBadge } from '../src/components/ui';
import type { InferenceSourceValue, OnDeviceAvailability } from '../src/types/splitshield';

interface Pending {
  text: string;
  sourceTitle: string;
  at: number;
}

function SidePanel() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [caseId, setCaseId] = useState(() => `ext_${crypto.randomUUID().slice(0, 8)}`);
  const [candidates, setCandidates] = useState<EntityCandidate[]>([]);
  const [avail, setAvail] = useState<OnDeviceAvailability>('unknown');
  const [busy, setBusy] = useState<'analyze' | 'save' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [source, setSource] = useState<InferenceSourceValue | null>(null);

  useEffect(() => {
    void probeOnDevice('text').then(setAvail);
    const load = () =>
      chrome.storage.session.get('pendingSelection').then((r) => {
        const p = r.pendingSelection as Pending | undefined;
        if (p) {
          setPending(p);
          setCaseId(`ext_${crypto.randomUUID().slice(0, 8)}`);
          setCandidates([]);
          setSource(null);
          setMsg(null);
        }
      });
    void load();
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes.pendingSelection) void load();
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);

  const tok = useMemo(() => (pending ? tokenize(pending.text, { caseId, candidates }) : null), [pending, caseId, candidates]);

  useEffect(() => {
    if (tok?.mappings.length) void putMappings(tok.mappings);
  }, [tok]);

  const analyze = async () => {
    if (!pending) return;
    setBusy('analyze');
    setMsg(null);
    try {
      const out = await analyzeOnDeviceOnly({ rawText: pending.text, caseId });
      setCandidates(out.analysis.entities);
      setSource(out.runs.at(-1)?.inferenceSource ?? null);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'On-device analysis failed');
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!pending || !tok) return;
    setBusy('save');
    try {
      const user = await ensureGuestAuth();
      if (!user) throw new Error('Firebase is not configured for this extension build.');
      const record = toSanitizedCaseRecord(
        { caseId, title: `Web clip: ${pending.sourceTitle}`.slice(0, 80), rawText: pending.text, analysis: null, candidates, dismissed: [], createdAt: pending.at },
        tok,
        '',
        user.uid,
        tok.mappings,
      );
      void saveCase(record).catch(() => undefined); // queued offline; resolves on server ack
      setMsg('Sanitized case queued for sync. Raw text and mappings stay in this browser.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(null);
    }
  };

  const total = tok ? Object.values(tok.stats).reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="min-h-screen space-y-3 bg-ink-950 p-3 text-ink-100">
      <header className="flex items-center gap-2">
        <ShieldCheck className="size-4 text-local" />
        <span className="text-[14px] font-semibold">SplitShield</span>
        <Badge tone={avail === 'available' ? 'local' : 'warn'}>Nano: {avail}</Badge>
      </header>

      {!pending ? (
        <p className="text-[12.5px] text-ink-400">Select text on any page, right-click, and choose “Tokenize selection with SplitShield”.</p>
      ) : (
        <>
          <div className="text-[11.5px] text-ink-500">From: {pending.sourceTitle}</div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="local">{total} masked</Badge>
            {source && <SourceBadge source={source} />}
          </div>
          <div className="doc-text max-h-[55vh] overflow-auto rounded-md border border-ink-800 bg-ink-900 p-2.5 text-ink-300">{tok && <TokenText text={tok.sanitizedText} />}</div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" size="sm" onClick={() => void analyze()} disabled={busy !== null || !isFirebaseConfigured}>
              {busy === 'analyze' ? <Loader2 className="size-3.5 animate-spin" /> : <Cpu className="size-3.5" />} Detect names on-device
            </Button>
            <Button size="sm" onClick={() => void save()} disabled={busy !== null || !isFirebaseConfigured}>
              {busy === 'save' ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save sanitized case
            </Button>
          </div>
          {avail !== 'available' && <p className="text-[11.5px] text-warn">{onDeviceSetupMessage(avail)} Regex masking above still works.</p>}
          {msg && <p className="text-[12px] text-ink-300">{msg}</p>}
        </>
      )}
      <p className="border-t border-ink-800 pt-2 text-[10.5px] leading-relaxed text-ink-500">
        The extension never calls the cloud with document text. Use the SplitShield web app for consented escalation.
      </p>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SidePanel />
  </StrictMode>,
);

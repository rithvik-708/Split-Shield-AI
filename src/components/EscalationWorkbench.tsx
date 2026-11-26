/**
 * Escalation Workbench: multi-turn Q&A, clause analysis, Search grounding,
 * PDF addenda and audio memos. All five paths go through
 * useHybridInference.escalate → tokenize → Payload Inspector → egress guard.
 */
import { AlertTriangle, FileUp, Globe, Loader2, Mic, MessagesSquare, Scale, Send, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ENTITY_CATEGORIES, type CloudOperation, type EntityCategory, type VaultMapping } from '../types/splitshield';
import { useCases } from '../state/CaseContext';
import type { CaseEntry } from '../state/CaseContext';
import { useHybridInference, type EscalationTurn, describeError } from '../hooks/useHybridInference';
import { useTelemetry } from '../hooks/useTelemetry';
import { extractPdfText, MAX_AUDIO_BYTES } from '../lib/pdfAndAudio';
import { probeLocalAudio, transcribeAudioLocally } from '../lib/firebaseHybrid';
import { getModelConfig } from '../lib/firebase';
import { getSamplePack } from '../lib/samplePacks';
import { Badge, Button, SourceBadge, cx, formatMs } from './ui';
import { RehydratedText, TokenText } from './TokenizedText';

/* Per-case conversation store (memory). Turns are sanitized text only. */
const convos = new Map<string, EscalationTurn[]>();
const convoListeners = new Set<() => void>();
const convoStore = {
  get: (id: string) => convos.get(id) ?? EMPTY,
  set(id: string, turns: EscalationTurn[]) {
    convos.set(id, turns);
    convoListeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    convoListeners.add(l);
    return () => {
      convoListeners.delete(l);
    };
  },
};
const EMPTY: EscalationTurn[] = [];

type Tool = 'qa' | 'clause' | 'grounding' | 'pdf' | 'audio';

const TOOLS: { id: Tool; label: string; icon: typeof Send; op: CloudOperation; mode: 'only_in_cloud' | 'prefer_in_cloud'; hint: string }[] = [
  { id: 'qa', label: 'Q&A', icon: MessagesSquare, op: 'MULTI_TURN_QA', mode: 'only_in_cloud', hint: 'Multi-turn chat is cloud-only (on-device is single-turn).' },
  { id: 'clause', label: 'Clause analysis', icon: Scale, op: 'CLAUSE_ANALYSIS', mode: 'prefer_in_cloud', hint: 'PREFER_IN_CLOUD: reasoning model first, falls back to on-device Nano if the cloud is unreachable.' },
  { id: 'grounding', label: 'Search grounding', icon: Globe, op: 'SEARCH_GROUNDING', mode: 'only_in_cloud', hint: 'Grounding with Google Search is a cloud-only tool.' },
  { id: 'pdf', label: 'PDF addendum', icon: FileUp, op: 'PDF_ANALYSIS', mode: 'only_in_cloud', hint: 'Text is extracted and tokenized locally; PDF bytes are never uploaded.' },
  { id: 'audio', label: 'Audio memo', icon: Mic, op: 'AUDIO_ANALYSIS', mode: 'only_in_cloud', hint: 'Transcribed locally via the Prompt API, then tokenized. Raw audio is never uploaded.' },
];

const CLAUSE_PROMPT =
  'Review every clause. For each: summarize obligations per party (use placeholders), flag one-sided or unusual terms, rate risk Low/Medium/High, and list what to negotiate.';

export function EscalationWorkbench({ c }: { c: CaseEntry }) {
  const turns = useSyncExternalStore(convoStore.subscribe, () => convoStore.get(c.caseId));
  const { escalate, status, setStatus } = useHybridInference();
  const { airGapLock } = useTelemetry();
  const [tool, setTool] = useState<Tool>('qa');
  const [input, setInput] = useState('');
  const [attachment, setAttachment] = useState<{ label: string; rawText: string; note?: string } | null>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const [audioState, setAudioState] = useState<string>('unknown');
  const [pastedTranscript, setPastedTranscript] = useState('');
  const [term, setTerm] = useState('');
  const [termCat, setTermCat] = useState<EntityCategory>('PERSON');
  const { addVaultTerm } = useCases();
  const endRef = useRef<HTMLDivElement>(null);
  const t = TOOLS.find((x) => x.id === tool)!;
  const features = getModelConfig().features;
  const disabledByFlag = (tool === 'grounding' && !features.searchGrounding) || (tool === 'pdf' && !features.pdfAnalysis) || (tool === 'audio' && !features.audioAnalysis);

  useEffect(() => {
    // Block body: newer Chromium returns a Promise from scrollIntoView, which React would treat as a cleanup.
    void endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns.length]);
  useEffect(() => {
    if (tool === 'audio') void probeLocalAudio().then(setAudioState);
  }, [tool]);

  const suggestions = getSamplePack(guessPack(c.title))?.suggestedQuestions ?? [];
  const running = status.kind === 'running';

  async function send(text: string) {
    const userText = text.trim() || (tool === 'clause' ? CLAUSE_PROMPT : tool === 'pdf' ? 'Analyze this addendum against the main document. What changes?' : tool === 'audio' ? 'Summarize this memo and relate it to the document.' : '');
    if (!userText) return;
    if ((tool === 'pdf' || tool === 'audio') && !attachment) {
      setStatus({ kind: 'error', message: `Attach a ${tool === 'pdf' ? 'PDF' : 'audio file'} first.` });
      return;
    }
    const res = await escalate({
      c,
      operation: t.op,
      mode: t.mode,
      history: turns,
      userText,
      attachment: attachment ?? undefined,
      grounding: tool === 'grounding',
      reason: `${t.label}: ${t.hint}`,
      warnings: tool === 'grounding' ? ['Search grounding may send your sanitized question to Google Search as a query.'] : undefined,
    });
    if (res) {
      convoStore.set(c.caseId, [...turns, res.user, res.model]);
      setInput('');
      setAttachment(null);
    }
  }

  async function onFile(file: File) {
    setFileBusy(true);
    setAttachment(null);
    try {
      if (tool === 'pdf') {
        const r = await extractPdfText(file);
        if (!r.text.replace(/--- Page \d+ ---/g, '').trim()) throw new Error('No extractable text (scanned PDF?). OCR would require uploading the image — not done.');
        setAttachment({ label: `PDF addendum: ${file.name} (${r.pages} pages)`, rawText: r.text, note: r.emptyPages.length ? `Pages ${r.emptyPages.join(', ')} had no text layer and were skipped.` : undefined });
      } else {
        if (file.size > MAX_AUDIO_BYTES) throw new Error('Audio exceeds 20 MB limit.');
        const transcript = await transcribeAudioLocally(file, c.caseId);
        setAttachment({ label: `Audio memo transcript: ${file.name}`, rawText: transcript });
      }
    } catch (e) {
      setStatus({ kind: 'error', message: describeError(e) });
    } finally {
      setFileBusy(false);
    }
  }

  return (
    <div className="flex min-h-[70vh] flex-col rounded-lg border border-ink-800 bg-ink-900">
      {/* Tool tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-ink-800 p-2">
        {TOOLS.map((x) => (
          <button
            key={x.id}
            onClick={() => {
              setTool(x.id);
              setAttachment(null);
            }}
            className={cx('flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12.5px]', tool === x.id ? 'bg-ink-800 text-ink-100' : 'text-ink-400 hover:bg-ink-850 hover:text-ink-200')}
            data-testid={`tool-${x.id}`}
          >
            <x.icon className="size-3.5" /> {x.label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2 pr-1">
          <Badge tone="cloud">{t.mode.toUpperCase()}</Badge>
          {turns.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => convoStore.set(c.caseId, [])} title="Clear conversation">
              <Trash2 className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
      <div className="border-b border-ink-800 px-3.5 py-2 text-[12px] text-ink-400">{t.hint}</div>

      {/* Conversation */}
      <div className="min-h-0 flex-1 space-y-4 overflow-auto px-4 py-4" data-testid="conversation">
        {turns.length === 0 && (
          <div className="mx-auto max-w-lg py-8 text-center">
            <p className="text-[13px] text-ink-400">
              The first request includes the sanitized document as context. Follow-ups replay the full sanitized history — you will review the complete payload every time.
            </p>
            {suggestions.length > 0 && tool === 'qa' && (
              <div className="mt-4 flex flex-col gap-1.5">
                {suggestions.map((s) => (
                  <button key={s} onClick={() => setInput(s)} className="rounded-md border border-ink-700 px-3 py-1.5 text-left text-[12.5px] text-ink-300 hover:bg-ink-800">
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {turns.map((turn, i) => (
          <TurnView key={i} turn={turn} mappings={c.mappings} />
        ))}
        <div ref={endRef} />
      </div>

      {/* Status */}
      {status.kind !== 'idle' && (
        <div
          className={cx(
            'flex items-center gap-2 border-t border-ink-800 px-4 py-2 text-[12px]',
            status.kind === 'error' ? 'text-danger' : status.kind === 'cancelled' ? 'text-ink-400' : status.kind === 'done' ? 'text-local' : 'text-ink-300',
          )}
          role="status"
          data-testid="workbench-status"
        >
          {status.kind === 'running' && <Loader2 className="size-3.5 animate-spin" />}
          {status.kind === 'error' && <AlertTriangle className="size-3.5" />}
          {status.kind === 'running' ? status.label : status.kind === 'error' ? status.message : status.kind === 'cancelled' ? 'Cancelled — nothing was sent.' : status.message}
        </div>
      )}

      {/* Composer */}
      <div className="space-y-2 border-t border-ink-800 p-3">
        {airGapLock && (
          <div className="flex items-center gap-2 rounded-md border border-local/30 bg-local-dim/30 px-3 py-2 text-[12.5px] text-local">
            <AlertTriangle className="size-3.5" /> Air-Gap Privacy Lock is on. Cloud escalation is disabled until you turn it off in the ribbon.
          </div>
        )}
        {disabledByFlag && <div className="text-[12px] text-warn">This feature is disabled by Remote Config.</div>}
        {(tool === 'pdf' || tool === 'audio') && (
          <div className="flex flex-wrap items-center gap-2">
            <label className={cx('inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-ink-700 bg-ink-800 px-3 py-1.5 text-[12.5px] hover:bg-ink-700', fileBusy && 'pointer-events-none opacity-50')}>
              {fileBusy ? <Loader2 className="size-3.5 animate-spin" /> : tool === 'pdf' ? <FileUp className="size-3.5" /> : <Mic className="size-3.5" />}
              {tool === 'pdf' ? 'Choose PDF' : 'Choose audio'}
              <input
                type="file"
                className="hidden"
                accept={tool === 'pdf' ? 'application/pdf' : 'audio/*'}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void onFile(f);
                }}
                data-testid={`file-${tool}`}
              />
            </label>
            {tool === 'audio' && (
              <span className="text-[11.5px] text-ink-500">
                Local audio input: <span className={audioState === 'available' ? 'text-local' : 'text-warn'}>{audioState}</span>
                {audioState !== 'available' && ' — the audio workflow is blocked here; raw audio is never uploaded.'}
              </span>
            )}
            {tool === 'audio' && audioState !== 'available' && !attachment && (
              <div className="flex w-full gap-2">
                <textarea
                  value={pastedTranscript}
                  onChange={(e) => setPastedTranscript(e.target.value)}
                  rows={2}
                  placeholder="…or paste a transcript of the memo (it is tokenized locally before review)"
                  className="flex-1 resize-y rounded-md border border-ink-700 bg-ink-950 px-3 py-1.5 text-[12.5px] placeholder:text-ink-500 focus:outline-none"
                  data-testid="audio-transcript"
                />
                <Button
                  size="sm"
                  className="self-end"
                  disabled={!pastedTranscript.trim()}
                  onClick={() => {
                    setAttachment({ label: 'Audio memo transcript (pasted)', rawText: pastedTranscript });
                    setPastedTranscript('');
                  }}
                >
                  Attach
                </Button>
              </div>
            )}
            {attachment && (
              <span className="text-[12px] text-local">
                ✓ {attachment.label} · {attachment.rawText.length.toLocaleString()} chars extracted locally{attachment.note ? ` · ${attachment.note}` : ''}
              </span>
            )}
          </div>
        )}
        <div className="flex gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send(input);
            }}
            rows={2}
            placeholder={tool === 'clause' ? 'Optional: focus the review (default: full clause risk review)…' : tool === 'grounding' ? 'e.g. Is a 10% late-payment cap enforceable under current Telangana rent rules?' : 'Ask about this document — names you type are masked before sending…'}
            className="min-h-[44px] flex-1 resize-y rounded-md border border-ink-700 bg-ink-950 px-3 py-2 text-[13px] text-ink-100 placeholder:text-ink-500 focus:border-cloud/50 focus:outline-none"
            data-testid="composer"
          />
          <Button variant="cloud" onClick={() => void send(input)} disabled={running || airGapLock || disabledByFlag} className="self-end" data-testid="send">
            {running ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Review &amp; send
          </Button>
        </div>
        <form
          className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink-400"
          onSubmit={(e) => {
            e.preventDefault();
            void addVaultTerm(c.caseId, term, termCat).then(() => setTerm(''));
          }}
        >
          <span>Always mask in requests:</span>
          <input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="e.g. a name in your PDF"
            className="h-7 w-44 rounded border border-ink-700 bg-ink-950 px-2 text-[12px] text-ink-100 placeholder:text-ink-500 focus:outline-none"
            data-testid="mask-term"
          />
          <select value={termCat} onChange={(e) => setTermCat(e.target.value as EntityCategory)} className="h-7 rounded border border-ink-700 bg-ink-850 px-1 text-[12px]" aria-label="Category">
            {ENTITY_CATEGORIES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <Button size="sm" type="submit" disabled={term.trim().length < 2} data-testid="mask-term-add">
            Add to vault
          </Button>
        </form>
      </div>
    </div>
  );
}

function guessPack(title: string) {
  if (/lease/i.test(title)) return 'lease';
  if (/invoice/i.test(title)) return 'invoice';
  if (/notice/i.test(title)) return 'legal';
  return '';
}

function TurnView({ turn, mappings }: { turn: EscalationTurn; mappings: VaultMapping[] }) {
  const [tokenized, setTokenized] = useState(false);
  const isUser = turn.role === 'user';
  // Show only the request part of the first user turn (the doc context is long).
  const display = isUser ? turn.sanitized.replace(/^\[Sanitized document context\][\s\S]*?\[Request\]\n/, '') : turn.sanitized;
  return (
    <div className={cx('flex', isUser ? 'justify-end' : 'justify-start')}>
      <div className={cx('max-w-[88%] rounded-lg border px-3.5 py-2.5', isUser ? 'border-ink-700 bg-ink-800' : 'border-ink-800 bg-ink-850')}>
        {!isUser && turn.meta && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <SourceBadge source={turn.meta.inferenceSource} />
            <Badge>{turn.meta.model}</Badge>
            <Badge>{formatMs(turn.meta.latencyMs)}</Badge>
            <div className="ml-auto flex rounded-md border border-ink-700 p-0.5 text-[10.5px]">
              <button onClick={() => setTokenized(false)} className={cx('rounded px-1.5 py-0.5', !tokenized ? 'bg-ink-700 text-ink-100' : 'text-ink-400')} data-testid="view-rehydrated">
                Rehydrated
              </button>
              <button onClick={() => setTokenized(true)} className={cx('rounded px-1.5 py-0.5', tokenized ? 'bg-ink-700 text-ink-100' : 'text-ink-400')} data-testid="view-tokenized">
                Tokenized
              </button>
            </div>
          </div>
        )}
        <div className="text-[13px] leading-relaxed whitespace-pre-wrap text-ink-200" data-testid={isUser ? 'user-turn' : 'model-turn'}>
          {isUser || tokenized ? <TokenText text={display} /> : <RehydratedText text={display} mappings={mappings} />}
        </div>
        {turn.meta?.grounding && <GroundingView g={turn.meta.grounding} />}
      </div>
    </div>
  );
}

function GroundingView({ g }: { g: NonNullable<NonNullable<EscalationTurn['meta']>['grounding']> }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const html = g.searchEntryPoint?.renderedContent;
  useEffect(() => {
    // Required display of Google Search suggestions; shadow DOM isolates its CSS.
    const host = hostRef.current;
    if (!host || !html) return;
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    root.innerHTML = html;
  }, [html]);
  const sources = (g.groundingChunks ?? []).map((c) => c.web).filter((w): w is NonNullable<typeof w> => !!w?.uri);
  if (!html && !sources.length) return <div className="mt-2 text-[11px] text-ink-500">Model did not run a search for this answer (not a grounded result).</div>;
  return (
    <div className="mt-3 space-y-2 border-t border-ink-700 pt-2.5">
      {sources.length > 0 && (
        <div>
          <div className="mb-1 text-[10.5px] uppercase tracking-wider text-ink-500">Sources</div>
          <ol className="space-y-0.5 text-[12px]">
            {sources.map((s, i) => (
              <li key={i}>
                <a href={s.uri} target="_blank" rel="noreferrer noopener" className="text-cloud hover:underline">
                  [{i + 1}] {s.title ?? s.uri}
                </a>
              </li>
            ))}
          </ol>
        </div>
      )}
      {html && <div ref={hostRef} />}
    </div>
  );
}

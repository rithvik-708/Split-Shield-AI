/**
 * Cloud Payload Inspector — the consent gate.
 * LEFT: the local context with sensitive values highlighted (rehydrated
 *       locally from the vault; never transmitted).
 * RIGHT: the exact sanitized payload that will be transmitted.
 * Approve mints a single-use receipt bound to the payload's SHA-256 digest.
 */
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, ArrowRight, Cloud, Lock, ShieldCheck, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CLOUD_OPERATION_LABELS, ENTITY_CATEGORIES, type EntityCategory } from '../types/splitshield';
import type { ConsentRequest } from '../state/ConsentContext';
import { canonicalPayload, findPayloadLeaks } from '../lib/egressGuard';
import { PLACEHOLDER_RE } from '../lib/detectors';
import { Badge, Button, EntityChip, cx, formatBytes } from './ui';
import { RehydratedText, TokenText } from './TokenizedText';

export function PayloadInspectorModal({ request, onCancel, onApprove }: { request: ConsentRequest | null; onCancel: () => void; onApprove: () => void }) {
  const [view, setView] = useState<'text' | 'json'>('text');
  const [ack, setAck] = useState(false);

  useEffect(() => {
    setAck(false);
    setView('text');
  }, [request]);

  useEffect(() => {
    if (!request) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request, onCancel]);

  const analysis = useMemo(() => {
    if (!request) return null;
    const { payload } = request;
    const canonical = canonicalPayload(payload);
    const leaks = findPayloadLeaks(payload, request.mappings, request.dismissed);
    const counts = Object.fromEntries(ENTITY_CATEGORIES.map((c) => [c, 0])) as Record<EntityCategory, number>;
    const unique = new Set<string>();
    for (const t of payload.turns) {
      for (const m of t.text.matchAll(new RegExp(PLACEHOLDER_RE.source, 'g'))) {
        counts[m[1] as EntityCategory]++;
        unique.add(`${m[1]}_${m[2]}`);
      }
    }
    const occurrences = Object.values(counts).reduce((a, b) => a + b, 0);
    return { canonical, leaks, counts, occurrences, unique: unique.size };
  }, [request]);

  return (
    <AnimatePresence>
      {request && analysis && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/80 p-3 backdrop-blur-[2px] sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pi-title"
          data-testid="payload-inspector"
        >
          <motion.div
            className="flex max-h-full w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-900 shadow-2xl"
            initial={{ y: 12, scale: 0.99 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: 8, opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            {/* Header */}
            <header className="flex items-start justify-between gap-4 border-b border-ink-800 px-5 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <Cloud className="size-4 text-cloud" />
                  <h2 id="pi-title" className="text-[15px] font-semibold">Cloud Payload Inspector</h2>
                  <Badge tone="cloud">{request.payload.mode}</Badge>
                </div>
                <p className="mt-1 max-w-3xl text-[13px] text-ink-400">{request.reason}</p>
              </div>
              <button onClick={onCancel} className="rounded p-1 text-ink-400 hover:bg-ink-800 hover:text-ink-100" aria-label="Cancel">
                <X className="size-4" />
              </button>
            </header>

            {/* Metrics strip */}
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 border-b border-ink-800 bg-ink-850 px-5 py-3 sm:grid-cols-3 lg:grid-cols-6">
              <Metric label="Operation" value={CLOUD_OPERATION_LABELS[request.payload.operation]} />
              <Metric label="Target model" value={request.payload.model} mono />
              <Metric label="Execution mode" value={request.payload.mode.toUpperCase()} mono />
              <Metric label="PII masked" value={`${analysis.occurrences} occ · ${analysis.unique} unique`} mono tone="local" />
              <Metric label="Outbound size" value={formatBytes(request.payload.byteSize)} mono />
              <Metric label="Digest" value={request.payload.digest.slice(0, 12) + '…'} mono />
            </div>

            <div className="flex flex-wrap items-center gap-3 border-b border-ink-800 px-5 py-2">
              {ENTITY_CATEGORIES.filter((c) => analysis.counts[c] > 0).map((c) => (
                <EntityChip key={c} category={c}>
                  {c} × {analysis.counts[c]}
                </EntityChip>
              ))}
              {request.payload.useSearchGrounding && <Badge tone="cloud">+ Google Search grounding tool</Badge>}
              <span className="text-[11px] text-ink-500">{request.payload.turns.length} turn(s) in request</span>
            </div>

            {/* Diff */}
            <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-2">
              <div className="flex min-h-0 flex-col border-b border-ink-800 md:border-r md:border-b-0">
                <PaneHeader icon={<Lock className="size-3.5 text-local" />} title="Stays on this device" subtitle="Local context with sensitive values highlighted" tone="local" />
                <div className="min-h-0 flex-1 overflow-auto px-4 py-3" data-testid="pi-local">
                  {request.payload.turns.map((t, i) => (
                    <TurnBlock key={i} role={t.role}>
                      <RehydratedText text={t.text} mappings={request.mappings} />
                    </TurnBlock>
                  ))}
                </div>
              </div>
              <div className="flex min-h-0 flex-col">
                <PaneHeader
                  icon={<ArrowRight className="size-3.5 text-cloud" />}
                  title="Will be transmitted"
                  subtitle="Exact sanitized payload"
                  tone="cloud"
                  right={
                    <div className="flex rounded-md border border-ink-700 p-0.5 text-[11px]">
                      {(['text', 'json'] as const).map((v) => (
                        <button key={v} onClick={() => setView(v)} className={cx('rounded px-2 py-0.5', view === v ? 'bg-ink-700 text-ink-100' : 'text-ink-400')}>
                          {v === 'text' ? 'Turns' : 'Raw request'}
                        </button>
                      ))}
                    </div>
                  }
                />
                <div className="min-h-0 flex-1 overflow-auto px-4 py-3" data-testid="pi-outbound">
                  {view === 'text' ? (
                    <>
                      <TurnBlock role="system">
                        <span className="text-ink-400">{request.payload.systemInstruction}</span>
                      </TurnBlock>
                      {request.payload.turns.map((t, i) => (
                        <TurnBlock key={i} role={t.role}>
                          <TokenText text={t.text} />
                        </TurnBlock>
                      ))}
                    </>
                  ) : (
                    <pre className="doc-text text-[11.5px] text-ink-300">{JSON.stringify(JSON.parse(analysis.canonical), null, 2)}</pre>
                  )}
                </div>
              </div>
            </div>

            {/* Footer */}
            <footer className="space-y-3 border-t border-ink-800 bg-ink-850 px-5 py-3.5">
              {analysis.leaks.length > 0 && (
                <div className="flex gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-[12.5px] text-danger" role="alert">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <strong>Egress guard will block this request:</strong> {analysis.leaks.join('; ')}. Mask the value in the Redaction Canvas and retry.
                  </div>
                </div>
              )}
              {(request.warnings ?? []).map((w) => (
                <div key={w} className="flex gap-2 text-[12.5px] text-warn">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {w}
                </div>
              ))}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <label className="flex cursor-pointer items-start gap-2 text-[12.5px] text-ink-300">
                  <input type="checkbox" className="mt-0.5 accent-[#22d3ee]" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="pi-ack" />
                  <span>
                    I reviewed the right-hand pane. Automated detection can miss sensitive information; SplitShield does not guarantee complete PII removal.
                  </span>
                </label>
                <div className="flex shrink-0 gap-2">
                  <Button variant="ghost" onClick={onCancel} data-testid="pi-cancel">
                    Cancel
                  </Button>
                  <Button variant="cloud" onClick={onApprove} disabled={!ack || analysis.leaks.length > 0} data-testid="pi-approve">
                    <ShieldCheck className="size-4" /> Approve &amp; Escalate
                  </Button>
                </div>
              </div>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Metric({ label, value, mono, tone }: { label: string; value: string; mono?: boolean; tone?: 'local' }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-wider text-ink-500">{label}</div>
      <div className={cx('truncate text-[12.5px]', mono && 'font-mono', tone === 'local' ? 'text-local' : 'text-ink-100')} title={value}>
        {value}
      </div>
    </div>
  );
}

function PaneHeader({ icon, title, subtitle, tone, right }: { icon: React.ReactNode; title: string; subtitle: string; tone: 'local' | 'cloud'; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-ink-800 px-4 py-2">
      <div className="flex items-center gap-2">
        {icon}
        <span className={cx('text-[12px] font-semibold', tone === 'local' ? 'text-local' : 'text-cloud')}>{title}</span>
        <span className="text-[11px] text-ink-500">{subtitle}</span>
      </div>
      {right}
    </div>
  );
}

function TurnBlock({ role, children }: { role: string; children: React.ReactNode }) {
  return (
    <div className="mb-3">
      <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-ink-500">{role}</div>
      <div className="doc-text text-ink-200">{children}</div>
    </div>
  );
}

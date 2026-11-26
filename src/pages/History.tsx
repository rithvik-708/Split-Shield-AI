import { Archive, CloudOff, History as HistoryIcon, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge, Button, EmptyState, Panel, SourceBadge, formatMs } from '../components/ui';
import { useTelemetry } from '../hooks/useTelemetry';
import { telemetry } from '../lib/telemetry';
import { isFirebaseConfigured } from '../lib/firebase';
import { deleteCaseRecord, listCases } from '../lib/persistence';
import { useCases } from '../state/CaseContext';
import type { SanitizedCaseRecord } from '../types/splitshield';
import { TokenText } from '../components/TokenizedText';

export default function History() {
  const t = useTelemetry();
  const { restoreFromRecord } = useCases();
  const nav = useNavigate();
  const [records, setRecords] = useState<SanitizedCaseRecord[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = () => {
    if (!isFirebaseConfigured) return;
    listCases()
      .then(setRecords)
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Failed to load'));
  };
  useEffect(load, []);

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 lg:p-6">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Execution History</h1>
        <p className="text-[12.5px] text-ink-400">Telemetry is held in this tab&rsquo;s session storage and contains no document text. Sanitized case records sync via Firestore (offline-capable).</p>
      </div>

      <Panel
        title={`Inference events (${t.events.length})`}
        actions={
          t.events.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => telemetry.clear()}>
              <Trash2 className="size-3.5" /> Clear
            </Button>
          )
        }
        bodyClass="p-0"
      >
        {t.events.length === 0 ? (
          <EmptyState icon={<HistoryIcon className="size-5" />} title="No inference yet" body="Run an analysis or escalation. Every model invocation is logged with its real inference source, latency and mode." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-[12px]" data-testid="history-table">
              <thead>
                <tr className="border-b border-ink-800 text-left text-[10.5px] uppercase tracking-wider text-ink-500">
                  <th className="px-3.5 py-2 font-medium">Time</th>
                  <th className="px-3 py-2 font-medium">Purpose</th>
                  <th className="px-3 py-2 font-medium">Mode</th>
                  <th className="px-3 py-2 font-medium">inferenceSource</th>
                  <th className="px-3 py-2 font-medium">Model</th>
                  <th className="px-3 py-2 text-right font-medium">Latency</th>
                  <th className="px-3.5 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {t.events.map((e) => (
                  <tr key={e.id} className="border-b border-ink-850 last:border-0">
                    <td className="px-3.5 py-1.5 font-mono text-ink-400">{new Date(e.at).toLocaleTimeString()}</td>
                    <td className="px-3 py-1.5 text-ink-200">{e.purpose}</td>
                    <td className="px-3 py-1.5 font-mono text-[11px] text-ink-400">{e.mode}</td>
                    <td className="px-3 py-1.5">
                      <SourceBadge source={e.inferenceSource} engine={e.engine} />
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[11px] text-ink-300">{e.model}</td>
                    <td className="px-3 py-1.5 text-right font-mono text-ink-300">{formatMs(e.latencyMs)}</td>
                    <td className="px-3.5 py-1.5">
                      <Badge tone={e.status === 'success' ? 'local' : e.status === 'blocked' ? 'warn' : 'danger'}>{e.status}</Badge>
                      {e.errorCode && <span className="ml-1.5 font-mono text-[10.5px] text-ink-500">{e.errorCode}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="Synced sanitized cases · Firestore" bodyClass="p-0">
        {!isFirebaseConfigured ? (
          <EmptyState icon={<CloudOff className="size-5" />} title="Sync disabled" body="Configure Firebase to store sanitized case records. Raw text and vault mappings are never synced either way." />
        ) : err ? (
          <p className="p-4 text-[12.5px] text-danger">{err}</p>
        ) : records === null ? (
          <p className="p-4 text-[12.5px] text-ink-500">Loading…</p>
        ) : records.length === 0 ? (
          <EmptyState icon={<Archive className="size-5" />} title="No synced cases" body="Analyzed cases are saved here in sanitized form only." />
        ) : (
          <ul>
            {records.map((r) => (
              <li key={r.caseId} className="border-b border-ink-850 px-4 py-3 last:border-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium">{r.title}</span>
                  {r.documentType && <Badge>{r.documentType}</Badge>}
                  <span className="font-mono text-[10.5px] text-ink-500">{new Date(r.updatedAt).toLocaleString()}</span>
                  <div className="ml-auto flex gap-1.5">
                    <Button
                      size="sm"
                      onClick={async () => {
                        await restoreFromRecord(r);
                        nav('/workspace');
                      }}
                      title="Rehydrate locally from this browser's vault"
                    >
                      <RotateCcw className="size-3.5" /> Rehydrate locally
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await deleteCaseRecord(r.caseId);
                        load();
                      }}
                      aria-label="Delete synced record"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
                <div className="doc-text mt-1.5 line-clamp-3 text-[11.5px] text-ink-400">
                  <TokenText text={r.sanitizedSummary || r.sanitizedText.slice(0, 400)} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

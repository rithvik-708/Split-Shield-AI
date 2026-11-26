import { AlertTriangle, ArrowRight, CheckCircle2, Cpu, Loader2, Lock, ScanSearch } from 'lucide-react';
import { Link } from 'react-router';
import { WithInspector } from '../components/layout/AppShell';
import { DocumentIntake } from '../components/DocumentIntake';
import { RedactionCanvas } from '../components/RedactionCanvas';
import { Badge, Button, EntityChip, Panel, SourceBadge, cx, formatMs } from '../components/ui';
import { useCases } from '../state/CaseContext';
import { useHybridInference } from '../hooks/useHybridInference';
import { useTelemetry } from '../hooks/useTelemetry';
import { isFirebaseConfigured } from '../lib/firebase';
import { onDeviceSetupMessage } from '../lib/firebaseHybrid';
import { ENTITY_CATEGORIES } from '../types/splitshield';

export default function Workspace() {
  const { active, activeTok } = useCases();
  const { analyze, status } = useHybridInference();
  const tel = useTelemetry();

  if (!active || !activeTok) {
    return (
      <div className="p-4 lg:p-6">
        <DocumentIntake />
      </div>
    );
  }

  const willBeAirGap = tel.airGapLock || !!active.image;
  const modeLabel = willBeAirGap ? 'ONLY_ON_DEVICE' : 'PREFER_ON_DEVICE';
  const nanoReady = tel.availability[active.image ? 'image' : 'text'] === 'available';
  const lastForCase = tel.events.find((e) => e.caseId === active.caseId);

  return (
    <WithInspector
      inspector={
        <div className="space-y-4">
          <Panel title="Execution plan">
            <dl className="space-y-2 text-[12.5px]">
              <Row k="Mode">
                <Badge tone={willBeAirGap ? 'local' : 'neutral'}>{modeLabel}</Badge>
              </Row>
              <Row k="Gemini Nano">
                <span className={nanoReady ? 'text-local' : 'text-warn'}>{tel.availability[active.image ? 'image' : 'text']}</span>
              </Row>
              <Row k="Raw text sent to model">{willBeAirGap ? <span className="text-local">on-device only</span> : <span className="text-ink-300">pre-masked</span>}</Row>
              <Row k="Cloud consent">{willBeAirGap ? 'never (blocked)' : nanoReady ? 'not needed' : 'required'}</Row>
            </dl>
            {willBeAirGap && !nanoReady && <p className="mt-3 rounded-md border border-warn/25 bg-warn/5 p-2.5 text-[12px] text-warn">{onDeviceSetupMessage(tel.availability[active.image ? 'image' : 'text'])}</p>}
          </Panel>

          {lastForCase && (
            <Panel title="Last run">
              <div className="flex flex-wrap items-center gap-1.5">
                <SourceBadge source={lastForCase.inferenceSource} engine={lastForCase.engine} />
                <Badge>{lastForCase.model}</Badge>
                <Badge>{formatMs(lastForCase.latencyMs)}</Badge>
                <Badge tone={lastForCase.status === 'success' ? 'local' : 'danger'}>{lastForCase.status}</Badge>
              </div>
              {lastForCase.errorCode && <p className="mt-2 font-mono text-[11px] text-danger">{lastForCase.errorCode}</p>}
            </Panel>
          )}

          <Panel title={`Detected entities (${activeTok.spans.length})`} bodyClass="p-0">
            <ul className="max-h-80 overflow-auto text-[12px]" data-testid="entity-list">
              {activeTok.spans.map((s, i) => (
                <li key={i} className="flex items-center gap-2 border-b border-ink-850 px-3.5 py-1.5 last:border-0">
                  <EntityChip category={s.category} />
                  <span className="min-w-0 flex-1 truncate font-mono text-ink-300">{s.text}</span>
                  <span className="font-mono text-[10px] text-ink-500">{s.source}</span>
                </li>
              ))}
              {!activeTok.spans.length && <li className="px-3.5 py-4 text-center text-ink-500">Nothing detected yet.</li>}
            </ul>
          </Panel>

          <div className="rounded-md border border-ink-800 p-3 text-[11.5px] leading-relaxed text-ink-500">
            <AlertTriangle className="mr-1 inline size-3.5 text-warn" />
            Automated detection can miss sensitive information. Review the canvas and mask anything missed before escalating.
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold tracking-tight" data-testid="case-title">
              {active.title}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {active.analysis ? <Badge tone="neutral">{active.analysis.documentType}</Badge> : <Badge>not analyzed</Badge>}
              {active.analyzedBy && <SourceBadge source={active.analyzedBy} />}
              {ENTITY_CATEGORIES.filter((c) => activeTok.stats[c]).map((c) => (
                <EntityChip key={c} category={c}>
                  {c} {activeTok.stats[c]}
                </EntityChip>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              onClick={() => void analyze(active)}
              disabled={status.kind === 'running' || !isFirebaseConfigured}
              title={!isFirebaseConfigured ? 'Configure Firebase to enable model analysis' : undefined}
              data-testid="analyze"
            >
              {status.kind === 'running' ? <Loader2 className="size-4 animate-spin" /> : willBeAirGap ? <Lock className="size-4" /> : <ScanSearch className="size-4" />}
              Analyze · {willBeAirGap ? 'Air-Gap' : 'prefer on-device'}
            </Button>
            <Link to="/escalate">
              <Button variant="secondary" data-testid="goto-escalate">
                Escalate <ArrowRight className="size-4" />
              </Button>
            </Link>
          </div>
        </div>

        {status.kind !== 'idle' && (
          <div
            className={cx(
              'flex items-start gap-2 rounded-md border px-3 py-2 text-[12.5px]',
              status.kind === 'error' ? 'border-danger/30 bg-danger/5 text-danger' : status.kind === 'done' ? 'border-local/25 bg-local-dim/20 text-local' : 'border-ink-700 bg-ink-850 text-ink-300',
            )}
            role="status"
            data-testid="analysis-status"
          >
            {status.kind === 'running' ? <Loader2 className="mt-0.5 size-3.5 animate-spin" /> : status.kind === 'done' ? <CheckCircle2 className="mt-0.5 size-3.5" /> : status.kind === 'error' ? <AlertTriangle className="mt-0.5 size-3.5" /> : <Cpu className="mt-0.5 size-3.5" />}
            <span>{status.kind === 'running' ? status.label : status.kind === 'error' ? status.message : status.kind === 'cancelled' ? 'Cancelled — nothing left this device.' : status.message}</span>
          </div>
        )}

        <RedactionCanvas c={active} tok={activeTok} />
      </div>
    </WithInspector>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-ink-400">{k}</dt>
      <dd className="text-right font-mono text-[11.5px]">{children}</dd>
    </div>
  );
}

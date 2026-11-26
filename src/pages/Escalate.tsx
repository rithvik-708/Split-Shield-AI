import { MessagesSquare } from 'lucide-react';
import { Link } from 'react-router';
import { WithInspector } from '../components/layout/AppShell';
import { EscalationWorkbench } from '../components/EscalationWorkbench';
import { SampleButtons } from '../components/DocumentIntake';
import { Badge, EmptyState, Panel } from '../components/ui';
import { useCases } from '../state/CaseContext';
import { useModelConfig } from '../hooks/useModelConfig';
import { TokenText } from '../components/TokenizedText';

export default function Escalate() {
  const { active, activeTok } = useCases();
  const cfg = useModelConfig();

  if (!active || !activeTok) {
    return (
      <EmptyState icon={<MessagesSquare className="size-5" />} title="No active case" body="Escalation always starts from a tokenized case. Load a sample or create a case in the Document Workspace.">
        <SampleButtons compact />
      </EmptyState>
    );
  }

  return (
    <WithInspector
      inspector={
        <div className="space-y-4">
          <Panel title="Cloud routing">
            <dl className="space-y-1.5 text-[12.5px]">
              <div className="flex justify-between">
                <dt className="text-ink-400">Reasoning model</dt>
                <dd className="font-mono text-cloud">{cfg.cloudReasoningModel}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-400">Config source</dt>
                <dd className="font-mono">{cfg.source}</dd>
              </div>
            </dl>
            <p className="mt-2.5 text-[11.5px] leading-relaxed text-ink-500">
              Each send builds the full sanitized history, shows it in the Payload Inspector, and binds your approval to its SHA-256 digest. A retry or edit needs a new approval.
            </p>
          </Panel>
          <Panel title="Context that will be sent" actions={<Badge tone="cloud">{activeTok.mappings.length} placeholders</Badge>}>
            <div className="doc-text max-h-[50vh] overflow-auto text-[11.5px] text-ink-400">
              <TokenText text={activeTok.sanitizedText} />
            </div>
            <Link to="/workspace" className="mt-2 inline-block text-[12px] text-local hover:underline">
              Adjust masking in the Redaction Canvas →
            </Link>
          </Panel>
        </div>
      }
    >
      <div className="mb-3">
        <h1 className="text-lg font-semibold tracking-tight">Escalation Workbench</h1>
        <p className="text-[12.5px] text-ink-400">
          {active.title} · responses are rehydrated locally from the vault.
        </p>
      </div>
      <EscalationWorkbench c={active} />
    </WithInspector>
  );
}

import { ArrowRight, Cloud, Cpu, KeyRound, Lock, RotateCcw, ShieldCheck } from 'lucide-react';
import { SampleButtons } from '../components/DocumentIntake';
import { Badge, Panel, Stat, cx, formatMs } from '../components/ui';
import { useTelemetry } from '../hooks/useTelemetry';
import { usePrivacyVault } from '../hooks/usePrivacyVault';
import { useModelConfig } from '../hooks/useModelConfig';
import type { InferenceModeValue } from '../types/splitshield';

const MODES: { mode: InferenceModeValue; use: string; model: (c: ReturnType<typeof useModelConfig>) => string; note: string }[] = [
  { mode: 'only_on_device', use: 'Air-Gap PII extraction · image triage · audio transcription', model: () => 'Gemini Nano (Chrome)', note: 'Preflight-guarded; never falls back to cloud.' },
  { mode: 'prefer_on_device', use: 'Default document analysis', model: (c) => `Nano → ${c.cloudFallbackModel}`, note: 'Pre-masked input; cloud fallback needs consent.' },
  { mode: 'prefer_in_cloud', use: 'Clause risk analysis', model: (c) => `${c.cloudReasoningModel} → Nano`, note: 'Sanitized input either way.' },
  { mode: 'only_in_cloud', use: 'Multi-turn Q&A · PDF · audio · Search grounding', model: (c) => c.cloudReasoningModel, note: 'Consent receipt bound to payload digest.' },
];

export default function Dashboard() {
  const t = useTelemetry();
  const vault = usePrivacyVault();
  const cfg = useModelConfig();
  const ok = t.events.filter((e) => e.status === 'success');
  const avg = (src: 'on_device' | 'in_cloud') => {
    const xs = ok.filter((e) => e.inferenceSource === src).map((e) => e.latencyMs);
    return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
  };
  const blocked = t.events.filter((e) => e.status === 'blocked').length;

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 lg:p-6">
      <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="font-mono text-[11px] tracking-wider text-local uppercase">Your data · your device · your decision</p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight">Privacy-preserving AI execution, made visible.</h1>
          <p className="mt-1.5 max-w-2xl text-[13.5px] text-ink-400">
            SplitShield tokenizes documents on-device, escalates only sanitized placeholders to Cloud Gemini after you approve the exact payload, and rehydrates the answer locally.
          </p>
        </div>
      </section>

      {/* Pipeline */}
      <section className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-ink-800 bg-ink-800 md:grid-cols-3">
        <Stage
          n="01"
          icon={<Cpu className="size-4" />}
          tone="local"
          title="Tokenize"
          body="Gemini Nano structured extraction + regex defense-in-depth. Every entity is validated verbatim, then swapped for a placeholder."
          metric={`${vault.mappings.length} mappings in local vault`}
        />
        <Stage
          n="02"
          icon={<Cloud className="size-4" />}
          tone="cloud"
          title="Escalate"
          body="Unsupported workloads go to Cloud Gemini only after you review the exact outbound bytes in the Payload Inspector."
          metric={`${t.summary.cloud} consented cloud calls · ${blocked} blocked`}
        />
        <Stage n="03" icon={<RotateCcw className="size-4" />} tone="local" title="Rehydrate" body="Placeholders in the response are restored from IndexedDB on screen. The mapping never leaves the browser." metric="Restored in this browser only" />
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Panel title="Inference mode matrix" actions={<Badge>Remote Config: {cfg.source}</Badge>} bodyClass="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-[12.5px]">
              <thead>
                <tr className="border-b border-ink-800 text-left text-[10.5px] uppercase tracking-wider text-ink-500">
                  <th className="px-3.5 py-2 font-medium">Mode</th>
                  <th className="px-3 py-2 font-medium">Used for</th>
                  <th className="px-3 py-2 font-medium">Model</th>
                  <th className="px-3.5 py-2 text-right font-medium">Calls</th>
                </tr>
              </thead>
              <tbody>
                {MODES.map((m) => (
                  <tr key={m.mode} className="border-b border-ink-850 last:border-0">
                    <td className="px-3.5 py-2 align-top">
                      <Badge tone={m.mode.includes('device') ? 'local' : 'cloud'}>{m.mode.toUpperCase()}</Badge>
                    </td>
                    <td className="px-3 py-2 align-top text-ink-300">
                      {m.use}
                      <div className="text-[11px] text-ink-500">{m.note}</div>
                    </td>
                    <td className="px-3 py-2 align-top font-mono text-[11.5px] text-ink-300">{m.model(cfg)}</td>
                    <td className="px-3.5 py-2 text-right align-top font-mono">{t.events.filter((e) => e.mode === m.mode).length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Proof of hybrid execution">
          <div className="grid grid-cols-2 gap-4">
            <Stat label="On-device runs" value={t.summary.local} tone="local" />
            <Stat label="Cloud runs" value={t.summary.cloud} tone="cloud" />
            <Stat label="Avg local latency" value={formatMs(avg('on_device'))} />
            <Stat label="Avg cloud latency" value={formatMs(avg('in_cloud'))} />
            <Stat label="Blocked egress" value={blocked} tone="warn" />
            <Stat label="Identifiers masked" value={t.maskedTotal} />
          </div>
          <p className="mt-3 border-t border-ink-800 pt-2.5 text-[11.5px] text-ink-500">
            Sources are read from <code className="font-mono text-ink-400">response.inferenceSource</code>. Nothing on this page is simulated.
          </p>
        </Panel>
      </div>

      <Panel title="Try a synthetic case">
        <SampleButtons />
        <div className="mt-3 flex flex-wrap gap-4 text-[12px] text-ink-400">
          <span className="flex items-center gap-1.5">
            <Lock className="size-3.5 text-local" /> Turn on Air-Gap in the ribbon to force ONLY_ON_DEVICE.
          </span>
          <span className="flex items-center gap-1.5">
            <KeyRound className="size-3.5 text-local" /> All sample data is fictional.
          </span>
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="size-3.5 text-local" /> No cloud request bypasses the Payload Inspector.
          </span>
        </div>
      </Panel>
    </div>
  );
}

function Stage({ n, icon, title, body, metric, tone }: { n: string; icon: React.ReactNode; title: string; body: string; metric: string; tone: 'local' | 'cloud' }) {
  return (
    <div className="bg-ink-900 p-4">
      <div className="flex items-center gap-2">
        <span className={cx('grid size-7 place-items-center rounded-md border', tone === 'local' ? 'border-local/30 bg-local-dim/40 text-local' : 'border-cloud/30 bg-cloud-dim/40 text-cloud')}>{icon}</span>
        <span className="font-mono text-[11px] text-ink-500">{n}</span>
        <h3 className="text-[14px] font-semibold">{title}</h3>
        {n !== '03' && <ArrowRight className="ml-auto hidden size-4 text-ink-600 md:block" />}
      </div>
      <p className="mt-2 text-[12.5px] leading-relaxed text-ink-400">{body}</p>
      <p className={cx('mt-3 font-mono text-[11.5px]', tone === 'local' ? 'text-local' : 'text-cloud')}>{metric}</p>
    </div>
  );
}

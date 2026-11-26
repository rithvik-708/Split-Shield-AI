import { Download, Loader2, Lock, LockOpen, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge, Button, Panel, cx } from '../components/ui';
import { useTelemetry } from '../hooks/useTelemetry';
import { useModelConfig } from '../hooks/useModelConfig';
import { telemetry } from '../lib/telemetry';
import { ensureGuestAuth, getFirebase, isFirebaseConfigured, refreshModelConfig } from '../lib/firebase';
import { initializeOnDeviceModel, onDeviceSetupMessage, probeLocalAudio } from '../lib/firebaseHybrid';
import { ON_DEVICE_MAX_TOKENS } from '../lib/modelConfig';

export default function Settings() {
  const t = useTelemetry();
  const cfg = useModelConfig();
  const [uid, setUid] = useState<string | null>(null);
  const [busy, setBusy] = useState<'rc' | 'nano' | null>(null);
  const [audio, setAudio] = useState('…');
  const fb = getFirebase();

  useEffect(() => {
    void ensureGuestAuth()
      .then((u) => setUid(u?.uid ?? null))
      .catch(() => setUid(null));
    void probeLocalAudio().then(setAudio);
  }, []);

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 lg:p-6">
      <h1 className="text-lg font-semibold tracking-tight">Settings</h1>

      <Panel title="Air-Gap Privacy Lock">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-xl text-[13px] text-ink-400">
            Forces <code className="font-mono text-local">ONLY_ON_DEVICE</code> for analysis, disables every cloud escalation, and pauses Firestore sync of sanitized records. If Gemini Nano is unavailable, analysis is refused rather than silently sent to the cloud.
          </p>
          <Button variant={t.airGapLock ? 'primary' : 'secondary'} onClick={() => telemetry.setAirGapLock(!t.airGapLock)} data-testid="settings-airgap">
            {t.airGapLock ? <Lock className="size-4" /> : <LockOpen className="size-4" />} {t.airGapLock ? 'Locked' : 'Unlocked'}
          </Button>
        </div>
      </Panel>

      <Panel title="On-device model (Gemini Nano via Chrome Prompt API)">
        <dl className="grid grid-cols-1 gap-2 text-[12.5px] sm:grid-cols-3">
          <KV k="Text input" v={t.availability.text} good={t.availability.text === 'available'} />
          <KV k="Image input" v={t.availability.image} good={t.availability.image === 'available'} />
          <KV k="Audio input" v={audio} good={audio === 'available'} />
        </dl>
        {t.availability.text !== 'available' && <p className="mt-3 text-[12.5px] text-warn">{onDeviceSetupMessage(t.availability.text)}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            onClick={async () => {
              setBusy('nano');
              try {
                await initializeOnDeviceModel('text');
                await initializeOnDeviceModel('image');
              } finally {
                setBusy(null);
              }
            }}
            disabled={!isFirebaseConfigured || busy === 'nano' || t.availability.text === 'unsupported' || t.availability.text === 'unavailable'}
          >
            {busy === 'nano' ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} Prepare on-device model
          </Button>
          {t.downloadProgress !== null && <span className="font-mono text-[12px] text-warn">{Math.round(t.downloadProgress * 100)}% downloaded</span>}
        </div>
        <p className="mt-3 text-[11.5px] leading-relaxed text-ink-500">
          Requires Chrome 139+ on desktop with <code className="font-mono">chrome://flags/#prompt-api-for-gemini-nano-multimodal-input</code> enabled. Web on-device input is limited to {ON_DEVICE_MAX_TOKENS.toLocaleString()} tokens; SplitShield
          chunks documents above <span className="font-mono">local_char_threshold</span> characters instead of using countTokens().
        </p>
      </Panel>

      <Panel
        title="Model governance · Remote Config"
        actions={
          <Button
            size="sm"
            variant="ghost"
            disabled={!isFirebaseConfigured || busy === 'rc'}
            onClick={async () => {
              setBusy('rc');
              await refreshModelConfig();
              setBusy(null);
            }}
          >
            <RefreshCw className={cx('size-3.5', busy === 'rc' && 'animate-spin')} /> Fetch
          </Button>
        }
      >
        <dl className="grid grid-cols-1 gap-2 text-[12.5px] sm:grid-cols-2">
          <KV k="cloud_fallback_model" v={cfg.cloudFallbackModel} />
          <KV k="cloud_reasoning_model" v={cfg.cloudReasoningModel} />
          <KV k="local_char_threshold" v={String(cfg.localCharThreshold)} />
          <KV k="source" v={cfg.source + (cfg.fetchedAt ? ` · ${new Date(cfg.fetchedAt).toLocaleTimeString()}` : '')} />
          <KV k="feature_search_grounding" v={String(cfg.features.searchGrounding)} />
          <KV k="feature_pdf_analysis" v={String(cfg.features.pdfAnalysis)} />
          <KV k="feature_audio_analysis" v={String(cfg.features.audioAnalysis)} />
        </dl>
      </Panel>

      <Panel title="Firebase">
        <dl className="grid grid-cols-1 gap-2 text-[12.5px] sm:grid-cols-2">
          <KV k="Configured" v={isFirebaseConfigured ? 'yes' : 'no — see README'} good={isFirebaseConfigured} />
          <KV k="Anonymous auth uid" v={uid ? uid.slice(0, 10) + '…' : '—'} good={!!uid} />
          <KV k="App Check" v={fb?.appCheckStatus ?? 'not-configured'} good={fb?.appCheckStatus === 'enforced-recaptcha-enterprise'} />
          <KV k="Firestore cache" v={fb ? 'persistentLocalCache (multi-tab)' : '—'} good={!!fb} />
        </dl>
        <div className="mt-3 grid grid-cols-1 gap-2 text-[12px] sm:grid-cols-2">
          <div className="rounded-md border border-local/25 bg-local-dim/20 p-2.5">
            <div className="mb-1 font-semibold text-local">Stays on this device</div>
            <div className="text-ink-400">Raw documents & images (memory) · placeholder vault (IndexedDB) · telemetry (session storage)</div>
          </div>
          <div className="rounded-md border border-cloud/25 bg-cloud-dim/20 p-2.5">
            <div className="mb-1 font-semibold text-cloud">Synced to Firestore</div>
            <div className="text-ink-400">Sanitized text · sanitized summaries · case metadata · sanitized responses & execution history</div>
          </div>
        </div>
      </Panel>
    </div>
  );
}

function KV({ k, v, good }: { k: string; v: string; good?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-ink-800 bg-ink-850 px-3 py-2">
      <dt className="font-mono text-[11.5px] text-ink-400">{k}</dt>
      <dd>{good === undefined ? <span className="font-mono text-[12px] text-ink-100">{v}</span> : <Badge tone={good ? 'local' : 'warn'}>{v}</Badge>}</dd>
    </div>
  );
}

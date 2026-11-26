/**
 * Proof-of-Hybrid-Execution ribbon. Every value here comes from real events:
 * inferenceSource from the SDK response, availability from LanguageModel,
 * download progress from initializeDeviceModel's callback.
 */
import { Cloud, Cpu, Download, Lock, LockOpen, Loader2, ShieldCheck, Timer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTelemetry } from '../hooks/useTelemetry';
import { initializeOnDeviceModel, probeOnDevice } from '../lib/firebaseHybrid';
import { telemetry } from '../lib/telemetry';
import { isFirebaseConfigured } from '../lib/firebase';
import type { OnDeviceAvailability } from '../types/splitshield';
import { cx, formatMs } from './ui';

const AVAIL_LABEL: Record<OnDeviceAvailability, string> = {
  available: 'Ready',
  downloadable: 'Downloadable',
  downloading: 'Downloading',
  unavailable: 'Unavailable',
  unsupported: 'Not in browser',
  unknown: 'Checking…',
};

export function TelemetryRibbon({ maskedNow }: { maskedNow: number }) {
  const t = useTelemetry();
  const [preparing, setPreparing] = useState(false);
  const last = t.summary.lastSuccess;
  const busy = t.busy;

  useEffect(() => {
    void probeOnDevice('text');
    void probeOnDevice('image');
  }, []);

  // Poll while downloading so the HUD reflects the real state.
  useEffect(() => {
    if (t.availability.text !== 'downloading') return;
    const id = window.setInterval(() => void probeOnDevice('text'), 2500);
    return () => window.clearInterval(id);
  }, [t.availability.text]);

  const prepare = async () => {
    setPreparing(true);
    try {
      await initializeOnDeviceModel('text');
    } catch {
      /* availability is re-probed inside; errors surface via state */
    } finally {
      setPreparing(false);
    }
  };

  const canPrepare = isFirebaseConfigured && (t.availability.text === 'downloadable' || t.availability.text === 'downloading');
  const sourceLabel = last ? (last.inferenceSource === 'on_device' || last.engine === 'chrome-prompt-api' ? 'ON_DEVICE' : last.inferenceSource === 'in_cloud' ? 'IN_CLOUD' : '—') : 'IDLE';
  const sourceTone = sourceLabel === 'ON_DEVICE' ? 'local' : sourceLabel === 'IN_CLOUD' ? 'cloud' : 'idle';

  return (
    <div className="flex h-11 shrink-0 items-stretch overflow-x-auto border-b border-ink-800 bg-ink-900 text-[12px]" data-testid="telemetry-ribbon" aria-label="Execution telemetry">
      {/* Current source */}
      <Cell className={cx('min-w-[168px]', sourceTone === 'local' && 'bg-local-dim/30', sourceTone === 'cloud' && 'bg-cloud-dim/30')}>
        {busy ? (
          <>
            <Loader2 className="size-3.5 animate-spin text-ink-300" />
            <span className="truncate text-ink-300">{busy.mode.replace(/_/g, ' ')}…</span>
          </>
        ) : (
          <>
            {sourceTone === 'cloud' ? <Cloud className="size-3.5 text-cloud" /> : <Cpu className={cx('size-3.5', sourceTone === 'local' ? 'text-local' : 'text-ink-400')} />}
            <span className="text-ink-400">Source</span>
            <span data-testid="ribbon-source" className={cx('font-mono font-semibold', sourceTone === 'local' ? 'text-local' : sourceTone === 'cloud' ? 'text-cloud' : 'text-ink-400')}>
              {sourceLabel}
            </span>
          </>
        )}
      </Cell>

      {/* Model availability + download */}
      <Cell className="min-w-[230px]">
        <span className={cx('size-1.5 rounded-full', t.availability.text === 'available' ? 'bg-local' : t.availability.text === 'downloading' ? 'pulse-dot bg-warn' : 'bg-ink-500')} />
        <span className="text-ink-400">Nano</span>
        <span className="font-mono text-ink-200" data-testid="ribbon-availability">
          {AVAIL_LABEL[t.availability.text]}
        </span>
        <span className="font-mono text-[10.5px] text-ink-500" title="Image input availability">img:{t.availability.image === 'available' ? 'ok' : t.availability.image === 'unknown' ? '…' : 'no'}</span>
        {t.downloadProgress !== null && (
          <span className="flex items-center gap-1.5">
            <span className="h-1 w-14 overflow-hidden rounded bg-ink-700">
              <span className="block h-full bg-warn transition-all" style={{ width: `${Math.round(t.downloadProgress * 100)}%` }} />
            </span>
            <span className="font-mono text-[10.5px] text-warn">{Math.round(t.downloadProgress * 100)}%</span>
          </span>
        )}
        {canPrepare && (
          <button onClick={prepare} disabled={preparing} className="flex items-center gap-1 rounded border border-ink-700 px-1.5 py-0.5 text-[11px] text-ink-200 hover:bg-ink-800" title="Download Gemini Nano (requires a click)">
            {preparing ? <Loader2 className="size-3 animate-spin" /> : <Download className="size-3" />} Prepare
          </button>
        )}
      </Cell>

      <Cell>
        <Timer className="size-3.5 text-ink-400" />
        <span className="text-ink-400">Last</span>
        <span className="font-mono text-ink-200" data-testid="ribbon-latency">
          {formatMs(last?.latencyMs)}
        </span>
      </Cell>

      <Cell>
        <Cpu className="size-3.5 text-local" />
        <span className="font-mono text-local" data-testid="ribbon-local">
          {t.summary.local + t.events.filter((e) => e.engine === 'chrome-prompt-api' && e.status === 'success').length}
        </span>
        <span className="text-ink-400">local</span>
        <span className="mx-1 text-ink-600">/</span>
        <Cloud className="size-3.5 text-cloud" />
        <span className="font-mono text-cloud" data-testid="ribbon-cloud">
          {t.summary.cloud}
        </span>
        <span className="text-ink-400">cloud</span>
      </Cell>

      <Cell>
        <ShieldCheck className="size-3.5 text-local" />
        <span className="font-mono text-ink-100" data-testid="ribbon-masked">
          {maskedNow}
        </span>
        <span className="text-ink-400">identifiers masked</span>
      </Cell>

      <div className="ml-auto flex items-center px-3">
        <button
          onClick={() => telemetry.setAirGapLock(!t.airGapLock)}
          className={cx(
            'flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors',
            t.airGapLock ? 'border-local/40 bg-local-dim/50 text-local' : 'border-ink-700 text-ink-300 hover:bg-ink-800',
          )}
          aria-pressed={t.airGapLock}
          data-testid="airgap-toggle"
          title="Air-Gap Privacy Lock: ONLY_ON_DEVICE, all cloud escalation disabled"
        >
          {t.airGapLock ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
          Air-Gap {t.airGapLock ? 'ON' : 'OFF'}
        </button>
      </div>
    </div>
  );
}

function Cell({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cx('flex shrink-0 items-center gap-2 border-r border-ink-800 px-3.5 whitespace-nowrap', className)}>{children}</div>;
}

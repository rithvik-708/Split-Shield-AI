/**
 * Execution telemetry store. Events are recorded by the hybrid router from
 * real SDK responses only. No payload text or PII is ever stored here.
 */
import type { InferenceModeValue, InferenceSourceValue, OnDeviceAvailability, TelemetryEvent } from '../types/splitshield';

export interface TelemetryState {
  events: TelemetryEvent[];
  availability: { text: OnDeviceAvailability; image: OnDeviceAvailability };
  downloadProgress: number | null; // 0..1 while downloading
  maskedTotal: number;
  airGapLock: boolean;
  busy: { purpose: string; mode: InferenceModeValue } | null;
}

const STORAGE_KEY = 'splitshield.telemetry.v1';

function loadEvents(): TelemetryEvent[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as TelemetryEvent[]) : [];
  } catch {
    return [];
  }
}

function loadLock(): boolean {
  try {
    return localStorage.getItem('splitshield.airgap') === '1';
  } catch {
    return false;
  }
}

let state: TelemetryState = {
  events: typeof window === 'undefined' ? [] : loadEvents(),
  availability: { text: 'unknown', image: 'unknown' },
  downloadProgress: null,
  maskedTotal: 0,
  airGapLock: typeof window === 'undefined' ? false : loadLock(),
  busy: null,
};

const listeners = new Set<() => void>();

function set(patch: Partial<TelemetryState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export const telemetry = {
  getState: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  record(e: Omit<TelemetryEvent, 'id' | 'at' | 'localExecution'>): TelemetryEvent {
    const event: TelemetryEvent = {
      ...e,
      id: crypto.randomUUID(),
      at: Date.now(),
      // Derived strictly from what the runtime reported.
      localExecution: e.inferenceSource === 'on_device' || (e.engine === 'chrome-prompt-api' && e.status === 'success'),
    };
    const events = [event, ...state.events].slice(0, 200);
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(events));
    } catch {
      /* storage unavailable: keep in memory */
    }
    set({ events });
    return event;
  },
  setAvailability(kind: 'text' | 'image', a: OnDeviceAvailability) {
    set({ availability: { ...state.availability, [kind]: a } });
  },
  setDownloadProgress(p: number | null) {
    set({ downloadProgress: p });
  },
  addMasked(n: number) {
    set({ maskedTotal: state.maskedTotal + n });
  },
  setAirGapLock(on: boolean) {
    try {
      localStorage.setItem('splitshield.airgap', on ? '1' : '0');
    } catch {
      /* ignore */
    }
    set({ airGapLock: on });
  },
  setBusy(b: TelemetryState['busy']) {
    set({ busy: b });
  },
  clear() {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    set({ events: [] });
  },
};

export function summarise(events: TelemetryEvent[]) {
  const ok = events.filter((e) => e.status === 'success');
  const count = (src: InferenceSourceValue) => ok.filter((e) => e.inferenceSource === src).length;
  return {
    local: count('on_device'),
    cloud: count('in_cloud'),
    failures: events.filter((e) => e.status !== 'success').length,
    last: events[0] ?? null,
    lastSuccess: ok[0] ?? null,
  };
}

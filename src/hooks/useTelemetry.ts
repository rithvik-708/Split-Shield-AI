import { useSyncExternalStore } from 'react';
import { summarise, telemetry, type TelemetryState } from '../lib/telemetry';

export function useTelemetry(): TelemetryState & { summary: ReturnType<typeof summarise> } {
  const state = useSyncExternalStore(telemetry.subscribe, telemetry.getState, telemetry.getState);
  return { ...state, summary: summarise(state.events) };
}

/**
 * Local rehydration engine. Runs only in the browser; the mapping never
 * leaves the device. Tolerates whitespace inside braces (`{{ PERSON_1 }}`),
 * which models occasionally emit.
 */
import type { EntityCategory, Placeholder, VaultMapping } from '../types/splitshield';
import { PLACEHOLDER_RE } from './detectors';

export interface RehydratedSegment {
  text: string;
  /** Present when this segment was a placeholder. */
  placeholder?: Placeholder;
  category?: EntityCategory;
  /** False when the placeholder has no mapping in the vault (left as-is). */
  resolved?: boolean;
}

export interface RehydrationResult {
  text: string;
  segments: RehydratedSegment[];
  restored: number;
  unresolved: Placeholder[];
}

export function rehydrate(tokenized: string, mappings: VaultMapping[]): RehydrationResult {
  const lookup = new Map<string, VaultMapping>(mappings.map((m) => [m.placeholder, m]));
  const segments: RehydratedSegment[] = [];
  const unresolved = new Set<Placeholder>();
  let restored = 0;
  let cursor = 0;
  let text = '';
  for (const m of tokenized.matchAll(new RegExp(PLACEHOLDER_RE.source, 'g'))) {
    const idx = m.index ?? 0;
    const placeholder = `{{${m[1]}_${m[2]}}}` as Placeholder;
    const category = m[1] as EntityCategory;
    if (idx > cursor) {
      const plain = tokenized.slice(cursor, idx);
      segments.push({ text: plain });
      text += plain;
    }
    const mapping = lookup.get(placeholder);
    if (mapping) {
      segments.push({ text: mapping.original, placeholder, category, resolved: true });
      text += mapping.original;
      restored++;
    } else {
      segments.push({ text: placeholder, placeholder, category, resolved: false });
      text += placeholder;
      unresolved.add(placeholder);
    }
    cursor = idx + m[0].length;
  }
  if (cursor < tokenized.length) {
    const rest = tokenized.slice(cursor);
    segments.push({ text: rest });
    text += rest;
  }
  return { text, segments, restored, unresolved: [...unresolved] };
}

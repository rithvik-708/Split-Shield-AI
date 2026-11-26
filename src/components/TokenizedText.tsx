/** Renders text with {{PLACEHOLDER}} tokens or rehydrated entities highlighted. */
import { Fragment } from 'react';
import type { VaultMapping } from '../types/splitshield';
import { rehydrate } from '../lib/rehydrator';
import { PLACEHOLDER_RE } from '../lib/detectors';

export function TokenText({ text, className }: { text: string; className?: string }) {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let i = 0;
  for (const m of text.matchAll(new RegExp(PLACEHOLDER_RE.source, 'g'))) {
    const idx = m.index ?? 0;
    if (idx > cursor) parts.push(<Fragment key={i++}>{text.slice(cursor, idx)}</Fragment>);
    parts.push(
      <span key={i++} className={`ent-${m[1]} ent-token`}>
        {m[0]}
      </span>,
    );
    cursor = idx + m[0].length;
  }
  if (cursor < text.length) parts.push(<Fragment key={i}>{text.slice(cursor)}</Fragment>);
  return <span className={className}>{parts}</span>;
}

/** Rehydrates locally and highlights restored values (hover shows the placeholder). */
export function RehydratedText({ text, mappings, className }: { text: string; mappings: VaultMapping[]; className?: string }) {
  const r = rehydrate(text, mappings);
  return (
    <span className={className}>
      {r.segments.map((s, i) =>
        s.placeholder ? (
          s.resolved ? (
            <span key={i} className={`ent-${s.category} ent-mark`} title={`${s.placeholder} — restored locally`}>
              {s.text}
            </span>
          ) : (
            <span key={i} className={`ent-${s.category} ent-token`} title="No mapping in local vault">
              {s.text}
            </span>
          )
        ) : (
          <Fragment key={i}>{s.text}</Fragment>
        ),
      )}
    </span>
  );
}

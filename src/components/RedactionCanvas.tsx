/**
 * Redaction Canvas — split-pane workspace.
 * Left: original document (memory only) with detected PII highlighted.
 * Right: tokenized document, placeholder mappings and redaction stats.
 * Select text on the left to mask it manually; click a highlight to change its
 * category or remove it; Undo reverts the last edit.
 */
import { Eye, EyeOff, Highlighter, Trash2, Undo2 } from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ENTITY_CATEGORIES, type EntityCategory, type RawSpan, type TokenizationResult } from '../types/splitshield';
import type { CaseEntry } from '../state/CaseContext';
import { useCases } from '../state/CaseContext';
import { Badge, Button, EntityChip, cx } from './ui';
import { RehydratedText, TokenText } from './TokenizedText';

type Anchor = { x: number; top: number; bottom: number };
type Popover = ({ kind: 'selection'; text: string } & Anchor) | ({ kind: 'span'; span: RawSpan } & Anchor) | null;

const POPOVER_H = 220;
/** Open below the anchor, or flip above it when there is no room in the viewport. */
function popoverStyle(p: Anchor): React.CSSProperties {
  const left = Math.max(150, Math.min(p.x, window.innerWidth - 150));
  if (p.bottom + 6 + POPOVER_H > window.innerHeight && p.top - 6 - POPOVER_H > 0) {
    // x-centering comes from the -translate-x-1/2 class (CSS `translate`, which stacks with transform).
    return { left, top: p.top - 6, transform: 'translateY(-100%)' };
  }
  return { left, top: Math.min(p.bottom + 6, window.innerHeight - POPOVER_H) };
}

export function RedactionCanvas({ c, tok }: { c: CaseEntry; tok: TokenizationResult }) {
  const { addManual, recategorize, dismiss, undo, restoreDismissed } = useCases();
  const leftRef = useRef<HTMLDivElement>(null);
  const [pop, setPop] = useState<Popover>(null);
  const [revealMap, setRevealMap] = useState(false);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-popover]')) setPop(null);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, []);

  const onMouseUp = useCallback(() => {
    const sel = window.getSelection();
    const root = leftRef.current;
    if (!sel || sel.isCollapsed || !root || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;
    const pre = document.createRange();
    pre.selectNodeContents(root);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = pre.toString().length;
    const raw = c.rawText.slice(start, start + range.toString().length);
    const text = raw.trim();
    if (text.length < 2) return;
    const rect = range.getBoundingClientRect();
    setPop({ kind: 'selection', text, x: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom });
  }, [c.rawText]);

  const segments = useMemo(() => {
    const out: { text: string; span?: RawSpan }[] = [];
    let cursor = 0;
    for (const s of tok.spans) {
      if (s.start > cursor) out.push({ text: c.rawText.slice(cursor, s.start) });
      out.push({ text: c.rawText.slice(s.start, s.end), span: s });
      cursor = s.end;
    }
    if (cursor < c.rawText.length) out.push({ text: c.rawText.slice(cursor) });
    return out;
  }, [tok.spans, c.rawText]);

  const placeholderFor = (s: RawSpan) => tok.mappings.find((m) => m.category === s.category && m.original.replace(/\s+/g, ' ').toLowerCase() === s.text.replace(/\s+/g, ' ').toLowerCase())?.placeholder;
  const total = Object.values(tok.stats).reduce((a, b) => a + b, 0);
  const bySource = tok.spans.reduce<Record<string, number>>((acc, s) => ((acc[s.source] = (acc[s.source] ?? 0) + 1), acc), {});

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 text-[12px] text-ink-400">
          <Highlighter className="size-3.5" /> Select text to mask · click a highlight to edit
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => undo(c.caseId)} disabled={!c.undo.length} data-testid="undo">
            <Undo2 className="size-3.5" /> Undo
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {/* LEFT: original */}
        <section className="flex min-h-0 flex-col rounded-lg border border-ink-800 bg-ink-900">
          <header className="flex items-center justify-between border-b border-ink-800 px-3.5 py-2">
            <div className="flex items-center gap-2">
              <span className="size-1.5 rounded-full bg-local" />
              <span className="text-[12px] font-semibold text-local">Original · on device</span>
            </div>
            <Badge tone="local">memory only</Badge>
          </header>
          {c.analysis?.briefSummary !== undefined && c.sanitizedSummary && (
            <div className="border-b border-ink-800 px-3.5 py-2.5 text-[12.5px] text-ink-300">
              <span className="mr-1.5 font-mono text-[10px] uppercase tracking-wider text-ink-500">{c.analysis?.documentType} · summary</span>
              <RehydratedText text={c.sanitizedSummary} mappings={c.mappings} />
            </div>
          )}
          {c.image && (
            <div className="border-b border-ink-800 p-3">
              <img src={`data:${c.image.mimeType};base64,${c.image.base64}`} alt={c.image.name} className="max-h-56 rounded border border-ink-700 object-contain" />
              <p className="mt-1.5 text-[11px] text-ink-500">Image is analyzed on-device only (inline {c.image.mimeType}). It is never uploaded.</p>
            </div>
          )}
          <div ref={leftRef} onMouseUp={onMouseUp} className="doc-text max-h-[62vh] min-h-48 overflow-auto px-3.5 py-3 text-ink-200" data-testid="canvas-original">
            {segments.map((seg, i) =>
              seg.span ? (
                <span
                  key={i}
                  className={`ent-${seg.span.category} ent-mark`}
                  title={`${seg.span.category} · ${seg.span.source}`}
                  onMouseUp={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    const r = (e.target as HTMLElement).getBoundingClientRect();
                    setPop({ kind: 'span', span: seg.span!, x: r.left + r.width / 2, top: r.top, bottom: r.bottom });
                  }}
                >
                  {seg.text}
                </span>
              ) : (
                <Fragment key={i}>{seg.text}</Fragment>
              ),
            )}
            {!c.rawText && <span className="text-ink-500">(no text — image-only case)</span>}
          </div>
        </section>

        {/* RIGHT: tokenized */}
        <section className="flex min-h-0 flex-col rounded-lg border border-ink-800 bg-ink-900">
          <header className="flex items-center justify-between border-b border-ink-800 px-3.5 py-2">
            <div className="flex items-center gap-2">
              <span className="size-1.5 rounded-full bg-cloud" />
              <span className="text-[12px] font-semibold text-cloud">Sanitized · cloud-safe</span>
            </div>
            <Badge tone="cloud">{total} masked</Badge>
          </header>
          <div className="doc-text max-h-[62vh] min-h-48 overflow-auto px-3.5 py-3 text-ink-300" data-testid="canvas-sanitized">
            <TokenText text={tok.sanitizedText} />
          </div>
        </section>
      </div>

      {/* Stats + mappings */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_1.4fr]">
        <section className="rounded-lg border border-ink-800 bg-ink-900 p-3.5">
          <h4 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-ink-400">Redaction statistics</h4>
          <div className="space-y-1.5">
            {ENTITY_CATEGORIES.map((cat) => (
              <div key={cat} className="flex items-center gap-2">
                <div className="w-24">
                  <EntityChip category={cat} />
                </div>
                <div className="h-1.5 flex-1 overflow-hidden rounded bg-ink-800">
                  <div className={`ent-${cat} ent-dot h-full`} style={{ width: `${total ? (tok.stats[cat] / total) * 100 : 0}%` }} />
                </div>
                <span className="w-6 text-right font-mono text-[11px] text-ink-300">{tok.stats[cat]}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5 border-t border-ink-800 pt-2.5 text-[11px]">
            <Badge>model {bySource.model ?? 0}</Badge>
            <Badge>regex {bySource.regex ?? 0}</Badge>
            <Badge>manual {bySource.manual ?? 0}</Badge>
            {c.rejectedCandidates.length > 0 && <Badge tone="warn">{c.rejectedCandidates.length} model entities rejected (not verbatim)</Badge>}
          </div>
          {c.dismissed.length > 0 && (
            <div className="mt-2.5 border-t border-ink-800 pt-2.5">
              <div className="mb-1 text-[10.5px] uppercase tracking-wider text-ink-500">Dismissed as not sensitive</div>
              <div className="flex flex-wrap gap-1">
                {c.dismissed.map((d) => (
                  <button key={d} onClick={() => restoreDismissed(c.caseId, d)} className="rounded border border-ink-700 px-1.5 py-0.5 font-mono text-[10.5px] text-ink-400 hover:text-ink-100" title="Click to allow detection again">
                    {d.length > 24 ? d.slice(0, 24) + '…' : d} ↺
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="rounded-lg border border-ink-800 bg-ink-900">
          <header className="flex items-center justify-between border-b border-ink-800 px-3.5 py-2">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">Placeholder mappings · local vault</h4>
            <Button size="sm" variant="ghost" onClick={() => setRevealMap((v) => !v)}>
              {revealMap ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />} {revealMap ? 'Hide' : 'Reveal'}
            </Button>
          </header>
          <div className="max-h-64 overflow-auto">
            <table className="w-full text-[12px]">
              <tbody>
                {tok.mappings.map((m) => (
                  <tr key={m.id} className="border-b border-ink-850 last:border-0">
                    <td className="px-3.5 py-1.5">
                      <span className={`ent-${m.category} ent-token`}>{m.placeholder}</span>
                    </td>
                    <td className="px-2 py-1.5 font-mono text-ink-300">{revealMap ? m.original : '•'.repeat(Math.min(12, m.original.length))}</td>
                    <td className="px-3.5 py-1.5 text-right font-mono text-[10.5px] text-ink-500">{m.source}</td>
                  </tr>
                ))}
                {!tok.mappings.length && (
                  <tr>
                    <td className="px-3.5 py-4 text-center text-ink-500">No identifiers masked yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Popovers */}
      {pop && (
        <div data-popover className="fixed z-40 -translate-x-1/2 rounded-lg border border-ink-700 bg-ink-850 p-2 shadow-xl" style={popoverStyle(pop)}>
          {pop.kind === 'selection' ? (
            <>
              <div className="mb-1.5 max-w-64 truncate px-1 font-mono text-[11px] text-ink-300">Mask “{pop.text}” as</div>
              <CategoryPicker
                onPick={(cat) => {
                  addManual(c.caseId, pop.text, cat);
                  window.getSelection()?.removeAllRanges();
                  setPop(null);
                }}
              />
            </>
          ) : (
            <>
              <div className="mb-1.5 flex items-center gap-2 px-1">
                <EntityChip category={pop.span.category} />
                <span className="font-mono text-[10.5px] text-ink-500">via {pop.span.source}</span>
                <span className="font-mono text-[10.5px] text-ink-400">{placeholderFor(pop.span)}</span>
              </div>
              <div className="mb-1 px-1 text-[10.5px] text-ink-500">Change category</div>
              <CategoryPicker
                current={pop.span.category}
                onPick={(cat) => {
                  recategorize(c.caseId, pop.span.text, cat);
                  setPop(null);
                }}
              />
              <button
                className="mt-1.5 flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-[12px] text-danger hover:bg-danger/10"
                onClick={() => {
                  dismiss(c.caseId, pop.span.text);
                  setPop(null);
                }}
                data-testid="dismiss-span"
              >
                <Trash2 className="size-3.5" /> Not sensitive — unmask everywhere
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function CategoryPicker({ onPick, current }: { onPick: (c: EntityCategory) => void; current?: EntityCategory }) {
  return (
    <div className="grid grid-cols-3 gap-1">
      {ENTITY_CATEGORIES.map((cat) => (
        <button
          key={cat}
          onClick={() => onPick(cat)}
          className={cx('rounded border px-1.5 py-1 text-left', cat === current ? 'border-ink-500 bg-ink-700' : 'border-ink-700 hover:bg-ink-700')}
          data-testid={`pick-${cat}`}
        >
          <EntityChip category={cat} />
        </button>
      ))}
    </div>
  );
}

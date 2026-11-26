/**
 * Privacy Vault — every mapping held in this browser's IndexedDB.
 * Nothing on this screen is ever transmitted to Firebase.
 */
import { Download, Eye, EyeOff, FileText, HardDrive, KeyRound, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { usePrivacyVault } from '../hooks/usePrivacyVault';
import { exportSanitizedPdf, exportSanitizedTxt } from '../lib/exportDocument';
import { tokenizeFreeText } from '../lib/tokenizer';
import { useCases } from '../state/CaseContext';
import { Badge, Button, EmptyState, EntityChip, Panel } from './ui';

export function PrivacyVault() {
  const { mappings, loading, error, remove, clear } = usePrivacyVault();
  const { cases, tokenizeCase, closeAll } = useCases();
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [revealAll, setRevealAll] = useState(false);
  const [filter, setFilter] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const titles = useMemo(() => Object.fromEntries(cases.map((c) => [c.caseId, c.title])), [cases]);
  const openIds = new Set(cases.map((c) => c.caseId));
  const rows = mappings.filter((m) => !filter || m.caseId === filter);
  const caseIds = [...new Set(mappings.map((m) => m.caseId))];

  const toggle = (id: string) =>
    setRevealed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const exportSanitized = (caseId: string, format: 'txt' | 'pdf') => {
    const c = cases.find((x) => x.caseId === caseId);
    if (!c) return;
    setExportError(null);
    try {
      const tok = tokenizeCase(c);
      // Titles can carry PII (filenames, first lines) — the filename and PDF header use the tokenized title.
      const title = tokenizeFreeText(c.title, c.caseId, [...mappings, ...tok.mappings], c.dismissed).sanitizedText;
      if (format === 'pdf') exportSanitizedPdf(tok.sanitizedText, title);
      else exportSanitizedTxt(tok.sanitizedText, title);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : 'Export failed');
    }
  };

  if (error) return <EmptyState icon={<HardDrive className="size-5" />} title="Vault unavailable" body={error} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select value={filter} onChange={(e) => setFilter(e.target.value)} className="h-8.5 rounded-md border border-ink-700 bg-ink-850 px-2 text-[13px]" aria-label="Filter by case">
          <option value="">All cases ({mappings.length})</option>
          {caseIds.map((id) => (
            <option key={id} value={id}>
              {titles[id] ?? id}
            </option>
          ))}
        </select>
        <Button variant="ghost" onClick={() => setRevealAll((v) => !v)}>
          {revealAll ? <EyeOff className="size-4" /> : <Eye className="size-4" />} {revealAll ? 'Hide all' : 'Reveal all'}
        </Button>
        {filter && openIds.has(filter) && (
          <>
            <Button onClick={() => exportSanitized(filter, 'txt')} data-testid="export-txt" title="Export sanitized document as plain text">
              <Download className="size-4" /> Export .txt
            </Button>
            <Button onClick={() => exportSanitized(filter, 'pdf')} data-testid="export-pdf" title="Export sanitized document as PDF">
              <FileText className="size-4" /> Export .pdf
            </Button>
          </>
        )}
        {exportError && <span className="text-[12px] text-danger">{exportError}</span>}
        <div className="ml-auto flex items-center gap-2">
          {confirmClear ? (
            <>
              <span className="text-[12px] text-danger">Delete every mapping and close open cases? Rehydration of past responses will stop working.</span>
              <Button variant="ghost" onClick={() => setConfirmClear(false)}>
                Keep
              </Button>
              <Button
                variant="danger"
                onClick={async () => {
                  await clear();
                  closeAll();
                  setConfirmClear(false);
                }}
                data-testid="confirm-clear-vault"
              >
                Clear vault
              </Button>
            </>
          ) : (
            <Button variant="danger" onClick={() => setConfirmClear(true)} disabled={!mappings.length}>
              <Trash2 className="size-4" /> Clear vault
            </Button>
          )}
        </div>
      </div>

      <Panel title="Local mappings" actions={<Badge tone="local">IndexedDB · never synced</Badge>} bodyClass="p-0">
        {loading ? (
          <div className="p-6 text-center text-[13px] text-ink-500">Opening vault…</div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<KeyRound className="size-5" />} title="The vault is empty" body="Analyze or mask a document in the workspace. Placeholder mappings appear here and never leave this browser." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-[12.5px]" data-testid="vault-table">
              <thead>
                <tr className="border-b border-ink-800 text-left text-[10.5px] uppercase tracking-wider text-ink-500">
                  <th className="px-4 py-2 font-medium">Placeholder</th>
                  <th className="px-3 py-2 font-medium">Original</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Case</th>
                  <th className="px-3 py-2 font-medium">Storage</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => {
                  const show = revealAll || revealed.has(m.id);
                  return (
                    <tr key={m.id} className="border-b border-ink-850 last:border-0 hover:bg-ink-850/60">
                      <td className="px-4 py-2">
                        <span className={`ent-${m.category} ent-token`}>{m.placeholder}</span>
                      </td>
                      <td className="px-3 py-2">
                        <button onClick={() => toggle(m.id)} className="flex items-center gap-1.5 font-mono text-ink-200" title={show ? 'Hide' : 'Reveal'}>
                          {show ? m.original : '•'.repeat(Math.min(14, m.original.length))}
                          {show ? <EyeOff className="size-3 text-ink-500" /> : <Eye className="size-3 text-ink-500" />}
                        </button>
                      </td>
                      <td className="px-3 py-2">
                        <EntityChip category={m.category} />
                      </td>
                      <td className="px-3 py-2 text-ink-400">
                        <div className="max-w-48 truncate">{titles[m.caseId] ?? m.caseId}</div>
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone="local">local · {openIds.has(m.caseId) ? 'in use' : 'at rest'}</Badge>
                      </td>
                      <td className="px-4 py-2 text-right">
                        <button onClick={() => void remove(m.id)} className="rounded p-1 text-ink-500 hover:bg-danger/10 hover:text-danger" aria-label={`Delete ${m.placeholder}`}>
                          <Trash2 className="size-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

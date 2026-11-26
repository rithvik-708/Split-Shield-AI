import { Archive, FileText, Gauge, History, KeyRound, MessagesSquare, Plus, Settings, X } from 'lucide-react';
import { NavLink, useNavigate } from 'react-router';
import { useCases } from '../state/CaseContext';
import { cx } from './ui';

const NAV = [
  { to: '/', label: 'Overview', icon: Gauge, end: true },
  { to: '/workspace', label: 'Document Workspace', icon: FileText },
  { to: '/vault', label: 'Privacy Vault', icon: KeyRound },
  { to: '/escalate', label: 'Escalation Workbench', icon: MessagesSquare },
  { to: '/history', label: 'Execution History', icon: History },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function CaseSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { cases, active, setActive, closeCase } = useCases();
  const nav = useNavigate();

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-ink-800 bg-ink-900">
      <div className="flex h-11 items-center gap-2 border-b border-ink-800 px-4">
        <img src="/shield.svg" alt="" className="size-5" />
        <span className="text-[14px] font-semibold tracking-tight">SplitShield</span>
        <span className="ml-auto rounded border border-ink-700 px-1 font-mono text-[9.5px] text-ink-400">hybrid</span>
      </div>

      <nav className="space-y-0.5 p-2" aria-label="Main">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={onNavigate}
            className={({ isActive }) =>
              cx('flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors', isActive ? 'bg-ink-800 text-ink-100' : 'text-ink-400 hover:bg-ink-850 hover:text-ink-200')
            }
          >
            <Icon className="size-4" />
            {label}
          </NavLink>
        ))}
      </nav>

      <div className="mt-2 flex items-center justify-between px-4 pb-1.5">
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">Open cases</span>
        <button
          onClick={() => {
            setActive(null);
            nav('/workspace');
            onNavigate?.();
          }}
          className="rounded p-0.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
          aria-label="New case"
        >
          <Plus className="size-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-auto px-2 pb-2" data-testid="case-list">
        {cases.length === 0 && <p className="px-2.5 py-2 text-[12px] text-ink-500">No cases yet. Load a sample or paste a document.</p>}
        {cases.map((c) => (
          <div key={c.caseId} className={cx('group flex items-center rounded-md', active?.caseId === c.caseId ? 'bg-ink-800' : 'hover:bg-ink-850')}>
            <button
              className="min-w-0 flex-1 px-2.5 py-1.5 text-left"
              onClick={() => {
                setActive(c.caseId);
                nav('/workspace');
                onNavigate?.();
              }}
            >
              <div className="truncate text-[12.5px] text-ink-200">{c.title}</div>
              <div className="flex items-center gap-1.5 font-mono text-[10px] text-ink-500">
                {c.analysis?.documentType ?? 'unanalyzed'}
                {c.analyzedBy === 'on_device' && <span className="text-local">· local</span>}
                {c.analyzedBy === 'in_cloud' && <span className="text-cloud">· cloud</span>}
                {c.restoredFromCloud && <Archive className="size-3" />}
              </div>
            </button>
            <button onClick={() => void closeCase(c.caseId)} className="mr-1 rounded p-1 text-ink-500 opacity-0 group-hover:opacity-100 hover:text-ink-200" aria-label={`Close ${c.title}`}>
              <X className="size-3" />
            </button>
          </div>
        ))}
      </div>

      <div className="border-t border-ink-800 px-4 py-2.5 text-[10.5px] leading-relaxed text-ink-500">
        Raw documents live in memory only. Mappings stay in this browser&rsquo;s IndexedDB.
      </div>
    </aside>
  );
}

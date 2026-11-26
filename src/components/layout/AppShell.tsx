import { Menu } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { CaseSidebar } from '../CaseSidebar';
import { TelemetryRibbon } from '../TelemetryRibbon';
import { totalMasked, useCases } from '../../state/CaseContext';
import { isFirebaseConfigured } from '../../lib/firebase';

export function AppShell({ children }: { children: ReactNode }) {
  const { activeTok } = useCases();
  const [open, setOpen] = useState(false);

  return (
    <div className="flex h-full">
      <div className="hidden md:block">
        <CaseSidebar />
      </div>
      {open && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <CaseSidebar onNavigate={() => setOpen(false)} />
          <button className="flex-1 bg-ink-950/70" onClick={() => setOpen(false)} aria-label="Close menu" />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0">
          <button className="border-r border-b border-ink-800 bg-ink-900 px-3 md:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu className="size-4" />
          </button>
          <div className="min-w-0 flex-1">
            <TelemetryRibbon maskedNow={totalMasked(activeTok)} />
          </div>
        </div>
        {!isFirebaseConfigured && (
          <div className="border-b border-warn/20 bg-warn/5 px-4 py-1.5 text-[12px] text-warn" role="status">
            Firebase is not configured — local regex detection, tokenization and the vault work, but AI calls and sync are disabled. See README → Setup.
          </div>
        )}
        <main className="min-h-0 flex-1 overflow-auto">{children}</main>
      </div>
    </div>
  );
}

/** Two-column page body: workspace + context-sensitive inspector. */
export function WithInspector({ children, inspector }: { children: ReactNode; inspector: ReactNode }) {
  return (
    <div className="grid min-h-full grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 p-4 lg:p-5">{children}</div>
      <aside className="border-t border-ink-800 bg-ink-900/50 p-4 xl:border-t-0 xl:border-l">{inspector}</aside>
    </div>
  );
}

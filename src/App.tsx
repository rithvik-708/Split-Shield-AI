import { lazy, Suspense, useEffect } from 'react';
import { Route, Routes } from 'react-router';
import { AppShell } from './components/layout/AppShell';
import { CaseProvider } from './state/CaseContext';
import { ConsentProvider } from './state/ConsentContext';
import { ensureGuestAuth, refreshModelConfig } from './lib/firebase';
import Dashboard from './pages/Dashboard';
import Workspace from './pages/Workspace';

const Vault = lazy(() => import('./pages/Vault'));
const Escalate = lazy(() => import('./pages/Escalate'));
const History = lazy(() => import('./pages/History'));
const Settings = lazy(() => import('./pages/Settings'));

export default function App() {
  useEffect(() => {
    // Anonymous auth + Remote Config on start; both are no-ops when unconfigured.
    void ensureGuestAuth().catch(() => undefined);
    void refreshModelConfig();
  }, []);

  return (
    <CaseProvider>
      <ConsentProvider>
        <AppShell>
          <Suspense fallback={<div className="p-6 text-[13px] text-ink-500">Loading…</div>}>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/workspace" element={<Workspace />} />
              <Route path="/vault" element={<Vault />} />
              <Route path="/escalate" element={<Escalate />} />
              <Route path="/history" element={<History />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={<Dashboard />} />
            </Routes>
          </Suspense>
        </AppShell>
      </ConsentProvider>
    </CaseProvider>
  );
}

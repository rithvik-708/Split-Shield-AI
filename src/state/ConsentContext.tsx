/**
 * Consent broker. The ONLY code path that can mint a ConsentReceipt is the
 * Approve handler of the Payload Inspector rendered here.
 */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import type { ConsentReceipt, SanitizedPayload, VaultMapping } from '../types/splitshield';
import { issueConsentReceipt } from '../lib/egressGuard';
import { PayloadInspectorModal } from '../components/PayloadInspectorModal';

export interface ConsentRequest {
  payload: SanitizedPayload;
  mappings: VaultMapping[];
  dismissed: string[];
  /** Short human explanation of why the cloud is needed. */
  reason: string;
  /** Extra warnings shown above the Approve button. */
  warnings?: string[];
}

type Requester = (req: ConsentRequest) => Promise<ConsentReceipt | null>;

const Ctx = createContext<Requester | null>(null);

export function ConsentProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ConsentRequest | null>(null);
  const resolver = useRef<((r: ConsentReceipt | null) => void) | null>(null);

  const request = useCallback<Requester>((req) => {
    // Cancel any stale pending request first.
    resolver.current?.(null);
    setActive(req);
    return new Promise((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const finish = (approved: boolean) => {
    const r = resolver.current;
    resolver.current = null;
    const req = active;
    setActive(null);
    if (!r) return;
    r(approved && req ? issueConsentReceipt(req.payload) : null);
  };

  return (
    <Ctx.Provider value={request}>
      {children}
      <PayloadInspectorModal request={active} onCancel={() => finish(false)} onApprove={() => finish(true)} />
    </Ctx.Provider>
  );
}

export function useConsent(): Requester {
  const c = useContext(Ctx);
  if (!c) throw new Error('useConsent must be used inside ConsentProvider');
  return c;
}

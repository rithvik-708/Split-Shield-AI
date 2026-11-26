import { useCallback, useEffect, useState } from 'react';
import type { VaultMapping } from '../types/splitshield';
import { clearVault, deleteMapping, emitVaultChanged, getAllMappings, isVaultSupported, vaultEvents } from '../lib/vault';

/** Live view over every mapping in the local IndexedDB vault. */
export function usePrivacyVault() {
  const [mappings, setMappings] = useState<VaultMapping[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!isVaultSupported()) {
      setError('IndexedDB is not available in this browser context. The vault cannot persist.');
      setLoading(false);
      return;
    }
    try {
      const all = await getAllMappings();
      setMappings(all.sort((a, b) => a.caseId.localeCompare(b.caseId) || a.placeholder.localeCompare(b.placeholder, undefined, { numeric: true })));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Vault read failed');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    const h = () => void reload();
    vaultEvents.addEventListener('change', h);
    return () => vaultEvents.removeEventListener('change', h);
  }, [reload]);

  const remove = useCallback(async (id: string) => {
    await deleteMapping(id);
    emitVaultChanged();
  }, []);

  const clear = useCallback(async () => {
    await clearVault();
    emitVaultChanged();
  }, []);

  return { mappings, loading, error, remove, clear, reload };
}

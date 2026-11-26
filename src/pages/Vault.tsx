import { PrivacyVault } from '../components/PrivacyVault';

export default function Vault() {
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 lg:p-6">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Privacy Vault</h1>
        <p className="text-[12.5px] text-ink-400">
          Placeholder ↔ original mappings, stored only in this browser&rsquo;s IndexedDB. They are what makes local rehydration possible — and they are never transmitted.
        </p>
      </div>
      <PrivacyVault />
    </div>
  );
}

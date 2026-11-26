/**
 * Local PII vault — IndexedDB only.
 *
 * This module has NO import of any Firebase package by design; a unit test
 * asserts that. Mappings never leave the browser.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { VaultMapping } from '../types/splitshield';

const DB_NAME = 'splitshield-vault';
const DB_VERSION = 1;

interface VaultDB extends DBSchema {
  mappings: {
    key: string;
    value: VaultMapping;
    indexes: { byCase: string };
  };
}

let dbPromise: Promise<IDBPDatabase<VaultDB>> | null = null;

function db(): Promise<IDBPDatabase<VaultDB>> {
  if (!dbPromise) {
    dbPromise = openDB<VaultDB>(DB_NAME, DB_VERSION, {
      upgrade(d) {
        const store = d.createObjectStore('mappings', { keyPath: 'id' });
        store.createIndex('byCase', 'caseId');
      },
    });
  }
  return dbPromise;
}

export function isVaultSupported(): boolean {
  return typeof indexedDB !== 'undefined';
}

export async function putMappings(mappings: VaultMapping[]): Promise<void> {
  if (!mappings.length) return;
  const tx = (await db()).transaction('mappings', 'readwrite');
  await Promise.all([...mappings.map((m) => tx.store.put(m)), tx.done]);
}

export async function getMappingsForCase(caseId: string): Promise<VaultMapping[]> {
  return (await db()).getAllFromIndex('mappings', 'byCase', caseId);
}

export async function getAllMappings(): Promise<VaultMapping[]> {
  return (await db()).getAll('mappings');
}

export async function deleteMapping(id: string): Promise<void> {
  await (await db()).delete('mappings', id);
}

export async function deleteCaseMappings(caseId: string): Promise<void> {
  const d = await db();
  const tx = d.transaction('mappings', 'readwrite');
  const keys = await tx.store.index('byCase').getAllKeys(caseId);
  await Promise.all([...keys.map((k) => tx.store.delete(k)), tx.done]);
}

/** Replace a case's mappings atomically (used after re-tokenizing). */
export async function replaceCaseMappings(caseId: string, mappings: VaultMapping[]): Promise<void> {
  const d = await db();
  const tx = d.transaction('mappings', 'readwrite');
  const keys = await tx.store.index('byCase').getAllKeys(caseId);
  await Promise.all([...keys.map((k) => tx.store.delete(k)), ...mappings.map((m) => tx.store.put(m)), tx.done]);
}

export async function clearVault(): Promise<void> {
  await (await db()).clear('mappings');
}

/** Test hook: drop the cached connection (e.g. after fake-indexeddb reset). */
export function _resetVaultConnection() {
  dbPromise = null;
}

/** Notify listeners in this tab that the vault changed. */
export const vaultEvents = new EventTarget();
export function emitVaultChanged() {
  vaultEvents.dispatchEvent(new Event('change'));
}

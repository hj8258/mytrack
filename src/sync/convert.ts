import type { RemoteRecord, SyncedChange, SyncedStore } from './types';

const KINDS: Record<SyncedStore, string> = { tasks: 'task', categories: 'category', checkOffs: 'checkOff' };
const STORES = new Map(Object.entries(KINDS).map(([store, kind]) => [kind, store as SyncedStore]));

export function toRemote({ store, record }: SyncedChange): RemoteRecord {
  const { id, updatedAt, deletedAt, ...data } = record;
  return { kind: KINDS[store], id, data, updated_at: updatedAt, deleted_at: deletedAt ?? null };
}

/** Null for kinds this version of the app doesn't know. */
export function fromRemote(r: RemoteRecord): SyncedChange | null {
  const store = STORES.get(r.kind);
  if (!store) return null;
  const record = { ...r.data, id: r.id, updatedAt: Number(r.updated_at) };
  return { store, record: r.deleted_at == null ? record : { ...record, deletedAt: Number(r.deleted_at) } } as SyncedChange;
}

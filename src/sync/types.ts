import type { Change, SafetyCopy } from '../storage/repository';

/** Stores whose records are synced. Settings stay on the device. */
export type SyncedStore = 'tasks' | 'categories' | 'checkOffs';
export type SyncedChange = Extract<Change, { store: SyncedStore }>;

/** A record as the server stores it (see supabase/migrations). */
export interface RemoteRecord {
  kind: string;
  id: string;
  data: Record<string, unknown>;
  updated_at: number;
  deleted_at: number | null;
}

export interface Account {
  id: string;
  email: string;
}

/** The server can't be reached; trying again later is fine. */
export class OfflineError extends Error {
  constructor() {
    super('No connection to the server. Please try again later.');
    this.name = 'OfflineError';
  }
}

/** Signing in was refused. The message is written for the user. */
export class SignInError extends Error {}

export interface Auth {
  signIn(email: string, password: string): Promise<Account>;
  /** Ends the session on this device; also works offline. */
  signOut(): Promise<void>;
}

/** The server, seen from the sync engine. */
export interface Remote {
  /** The signed-in account, or null when nobody is signed in. */
  userId(): Promise<string | null>;
  /** Saves changes; returns the server's version of those where it already had the same or a newer one. */
  push(changes: RemoteRecord[]): Promise<RemoteRecord[]>;
  /** Records with a revision above `after`, lowest first. */
  pull(after: number, limit: number): Promise<(RemoteRecord & { rev: number })[]>;
}

/** The account this device syncs with, and the last server revision it has seen. */
export interface SyncState {
  id: 'account';
  userId: string;
  email: string;
  rev: number;
  /** When the last complete sync ended. */
  syncedAt?: number;
}

/** A record that still has to be sent. `updatedAt` tells whether it changed again in the meantime. */
export interface OutboxEntry {
  key: string;
  store: SyncedStore;
  id: string;
  updatedAt: number;
}

export interface Pending {
  entry: OutboxEntry;
  change: SyncedChange;
}

/** What the sync engine needs from the device's storage. */
export interface SyncStorage {
  syncState(): Promise<SyncState | null>;
  /**
   * Connects the device to an account. Either the account's records replace those stored here,
   * or everything stored here is marked for upload. In that case, categories that the account
   * already has under the same name are merged into the account's ones.
   */
  connect(options: {
    account: Account;
    copy?: SafetyCopy | null;
    replaceWith?: { changes: SyncedChange[]; rev: number } | null;
    combineWith?: SyncedChange[];
  }): Promise<void>;
  /** Removes the account and its data from the device. Does nothing and returns false if changes are unsent, unless forced. */
  disconnect(force: boolean): Promise<boolean>;
  markSynced(at: number): Promise<void>;
  pending(limit: number): Promise<Pending[]>;
  pendingCount(): Promise<number>;
  /** Removes sent entries, unless the record changed again, and stores the server's version of rejected ones. */
  acknowledge(sent: OutboxEntry[], rejected: SyncedChange[]): Promise<void>;
  /** Stores records from the server, except those with unsent changes here, together with the new revision. */
  applyRemote(changes: SyncedChange[], rev: number): Promise<void>;
}

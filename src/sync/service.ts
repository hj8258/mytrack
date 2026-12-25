import type { AppStore } from '../app/store';
import type { SafetyCopy } from '../storage/repository';
import { SyncEngine, pullAll } from './engine';
import { type Account, type Auth, OfflineError, type Remote, SignInError, type SyncStorage, type SyncedChange } from './types';

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'signedOut' | 'error';

export interface SyncStatus {
  /** The account this device is connected to, or null. */
  email: string | null;
  phase: SyncPhase;
  error: string | null;
  pending: number;
  lastSyncedAt: number | null;
}

/** Both the device and the account have data: the user decides what happens. */
export interface Choice {
  accountTasks: number;
  deviceTasks: number;
  combine(): Promise<void>;
  useAccount(): Promise<void>;
  cancel(): Promise<void>;
}

const CHANGE_DELAY = 2_000;
const INTERVAL = 60_000;

/** Connects the device to an account and decides when to sync. */
export class SyncService {
  status: SyncStatus = { email: null, phase: 'idle', error: null, pending: 0, lastSyncedAt: null };
  private listeners = new Set<() => void>();
  private engine: SyncEngine;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private channel: BroadcastChannel | null = null;

  constructor(
    private name: string, private store: AppStore, private storage: SyncStorage, private server: Auth & Remote,
  ) {
    this.engine = new SyncEngine(storage, server, async () => {
      await store.reload();
      this.tellWindows('changed');
    });
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Call once, after the store has loaded. */
  async start(): Promise<void> {
    this.channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(`${this.name}-sync`);
    if (this.channel) {
      this.channel.onmessage = async (e) => {
        await (e.data === 'account' ? this.store.init() : this.store.reload());
        await this.refresh();
      };
    }
    this.store.onSaved = () => {
      this.tellWindows('changed');
      if (!this.status.email) return;
      this.refresh().catch(() => {});
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.syncNow(), CHANGE_DELAY);
    };
    await this.refresh();
    // A sign-in that was never completed (window closed at the question) starts over.
    if (!this.status.email) await this.server.signOut().catch(() => {});
    const wake = () => { if (document.visibilityState === 'visible') this.syncNow(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    setInterval(wake, INTERVAL);
    this.syncNow();
  }

  private tellWindows(what: 'changed' | 'account') {
    this.channel?.postMessage(what);
  }

  private async refresh() {
    const state = await this.storage.syncState();
    this.set({
      email: state?.email ?? null,
      lastSyncedAt: state?.syncedAt ?? null,
      pending: state ? await this.storage.pendingCount() : 0,
      ...(state ? {} : { phase: 'idle' as const, error: null }),
    });
  }

  /** Never rejects; the outcome is in `status`. Only one window syncs at a time. */
  async syncNow(): Promise<void> {
    if (!this.status.email) return;
    clearTimeout(this.timer);
    this.set({ phase: 'syncing' });
    try {
      const run = () => this.engine.sync();
      const result = await (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(`${this.name}-sync`, run) : run());
      this.set({ phase: result === 'ok' ? 'idle' : result === 'off' ? 'idle' : 'signedOut', error: null });
    } catch (e) {
      if (e instanceof OfflineError) this.set({ phase: 'offline', error: null });
      else {
        console.error(e);
        this.set({ phase: 'error', error: (e as Error).message });
      }
    }
    await this.refresh();
  }

  // ---------- sign in and out ----------

  /** Returns a choice when both sides have data; the device is connected only after it is made. */
  async signIn(email: string, password: string): Promise<Choice | null> {
    const connected = await this.storage.syncState();
    const account = await this.server.signIn(email, password);
    if (connected) {
      if (connected.userId !== account.id) {
        await this.server.signOut();
        throw new SignInError(`The data on this device belongs to ${connected.email}. Sign in with that account, or sign out first.`);
      }
      await this.syncNow();
      return null;
    }
    try {
      const { changes, rev } = await pullAll(this.server);
      const accountTasks = changes.filter((c) => c.store === 'tasks' && !c.record.deletedAt).length;
      const accountHasData = changes.some((c) => !c.record.deletedAt);
      const { tasks, categories } = this.store.state;
      const deviceHasData = tasks.length > 0 || categories.length > 1 || categories.some((c) => c.name !== 'Health');

      if (!accountHasData) {
        await this.connect(account, null);
        return null;
      }
      const useAccount = () => this.connect(account, { changes, rev });
      if (!deviceHasData) {
        await useAccount();
        return null;
      }
      return {
        accountTasks, deviceTasks: tasks.length, useAccount,
        combine: () => this.connect(account, null, changes),
        cancel: () => this.server.signOut(),
      };
    } catch (e) {
      await this.server.signOut();
      throw e;
    }
  }

  private async connect(account: Account, replaceWith: { changes: SyncedChange[]; rev: number } | null, combineWith: SyncedChange[] = []) {
    const { tasks } = this.store.state;
    const now = Date.now();
    const copy: SafetyCopy | null = tasks.length && (replaceWith || combineWith.length)
      ? { id: `sign-in-${now}`, backup: this.store.exportBackup() } : null;
    await this.storage.connect({ account, copy, replaceWith, combineWith });
    await this.store.reload();
    await this.refresh();
    this.tellWindows('account');
    await this.syncNow();
  }

  /** Changes that signing out now would lose. Tries to send them first. */
  async unsent(): Promise<number> {
    await this.syncNow();
    return this.storage.pendingCount();
  }

  /** Removes the account's data from this device. Returns false if there are unsent changes and `force` is not set. */
  async signOut(force = false): Promise<boolean> {
    clearTimeout(this.timer);
    if (!(await this.storage.disconnect(force))) return false;
    await this.server.signOut().catch(() => {});
    await this.store.init();
    await this.refresh();
    this.tellWindows('account');
    return true;
  }
}


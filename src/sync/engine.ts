import { fromRemote, toRemote } from './convert';
import type { Remote, RemoteRecord, SyncedChange, SyncStorage } from './types';

const PUSH_SIZE = 200;
const PULL_SIZE = 500;

export type SyncResult =
  | 'ok'
  /** This device isn't connected to an account. */
  | 'off'
  /** The session has ended: the app keeps working, but the user has to sign in again. */
  | 'signedOut'
  /** Someone else is signed in than the account this device's data belongs to. */
  | 'wrongAccount';

/** Skips kinds this version of the app doesn't know. */
export const known = (rows: RemoteRecord[]) => rows.map(fromRemote).filter((c): c is SyncedChange => c !== null);

/** Everything the signed-in account has on the server. */
export async function pullAll(remote: Remote): Promise<{ changes: SyncedChange[]; rev: number }> {
  const changes: SyncedChange[] = [];
  let rev = 0;
  for (;;) {
    const rows = await remote.pull(rev, PULL_SIZE);
    if (rows.length === 0) return { changes, rev };
    changes.push(...known(rows));
    rev = Number(rows[rows.length - 1].rev);
  }
}

/**
 * Exchanges changes between the device and the server: first sends, then fetches.
 * An interruption at any point is safe, because the next run continues from what is stored.
 */
export class SyncEngine {
  private running: Promise<SyncResult> | null = null;
  private again = false;

  /** `onReceived` is called when records from the server were stored on the device. */
  constructor(private storage: SyncStorage, private remote: Remote, private onReceived: () => Promise<void> | void = () => {}) {}

  /** Runs one sync. A call during a running sync makes it go around once more. Rejects if the server can't be reached. */
  sync(): Promise<SyncResult> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.loop().finally(() => { this.running = null; });
    return this.running;
  }

  private async loop(): Promise<SyncResult> {
    let result: SyncResult;
    do {
      this.again = false;
      result = await this.round();
    } while (this.again && result === 'ok');
    return result;
  }

  private async round(): Promise<SyncResult> {
    const state = await this.storage.syncState();
    if (!state) return 'off';
    const user = await this.remote.userId();
    if (!user) return 'signedOut';
    if (user !== state.userId) return 'wrongAccount';

    let received = false;
    try {
      for (;;) {
        const pending = await this.storage.pending(PUSH_SIZE);
        if (pending.length === 0) break;
        const rejected = known(await this.remote.push(pending.map((p) => toRemote(p.change))));
        await this.storage.acknowledge(pending.map((p) => p.entry), rejected);
        if (rejected.length) received = true;
      }
      let { rev } = state;
      for (;;) {
        const rows = await this.remote.pull(rev, PULL_SIZE);
        if (rows.length === 0) break;
        rev = Number(rows[rows.length - 1].rev);
        await this.storage.applyRemote(known(rows), rev);
        received = true;
        if (rows.length < PULL_SIZE) break;
      }
      await this.storage.markSynced(Date.now());
    } finally {
      if (received) await this.onReceived();
    }
    return 'ok';
  }
}

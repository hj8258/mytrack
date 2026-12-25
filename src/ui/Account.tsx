import { useState } from 'preact/hooks';
import type { Choice, SyncService, SyncStatus } from '../sync/service';
import { Banner, Modal } from './components';
import { useSync } from './hooks';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function statusText(s: SyncStatus): string {
  if (s.phase === 'syncing') return 'Syncing…';
  if (s.phase === 'offline') return 'No connection, will retry';
  if (s.phase === 'signedOut') return 'Paused, please sign in again';
  if (s.phase === 'error') return 'Failed, will retry';
  return s.pending > 0 ? 'Waiting to send' : 'Up to date';
}

/** Account card in Settings. Shows nothing in builds without accounts. */
export function Account() {
  const sync = useSync();
  if (!sync) return null;
  const [status, service] = sync;
  return (
    <div class="card">
      <h2>Account</h2>
      {status.email === null
        ? <p class="muted">Sign in to see the same tasks on all your devices. Without an account, your data stays on this device only.</p>
        : <Connected status={status} service={service} />}
      {(status.email === null || status.phase === 'signedOut') && <SignIn service={service} email={status.email ?? ''} />}
    </div>
  );
}

function SignIn({ service, email: known }: { service: SyncService; email: string }) {
  const [email, setEmail] = useState(known);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);

  const attempt = async (action: () => Promise<Choice | null | void>) => {
    setBusy(true);
    setError(null);
    try {
      setChoice((await action()) ?? null);
      setPassword('');
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <>
      <form class="stack" onSubmit={(e) => { e.preventDefault(); attempt(() => service.signIn(email.trim(), password)); }}>
        <label class="field">
          <span>Email</span>
          <input type="email" value={email} required autocomplete="username" onInput={(e) => setEmail(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span>Password</span>
          <input type="password" value={password} required autocomplete="current-password" onInput={(e) => setPassword(e.currentTarget.value)} />
        </label>
        {error && <Banner kind="error">{error}</Banner>}
        <button type="submit" class="btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      {choice && (
        <Modal title="Both have data" onClose={() => attempt(choice.cancel)}>
          <p>
            Your account has <strong>{count(choice.accountTasks, 'task')}</strong> and this device
            has <strong>{count(choice.deviceTasks, 'task')}</strong>. What should happen?
          </p>
          <div class="stack">
            <button type="button" class="btn primary" disabled={busy} onClick={() => attempt(choice.combine)}>Combine both</button>
            <button type="button" class="btn" disabled={busy} onClick={() => attempt(choice.useAccount)}>Use only the account’s data</button>
            <button type="button" class="btn ghost" disabled={busy} onClick={() => attempt(choice.cancel)}>Cancel</button>
          </div>
          <p class="muted small">
            When combining, a task that exists on both sides under the same name appears twice, and you can delete one.
            A copy of this device’s data is kept under Backup either way.
          </p>
        </Modal>
      )}
    </>
  );
}

function Connected({ status, service }: { status: SyncStatus; service: SyncService }) {
  const [unsent, setUnsent] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const askSignOut = async () => {
    setBusy(true);
    setUnsent(await service.unsent());
    setBusy(false);
  };
  const signOut = async () => {
    setBusy(true);
    // Changed since the question was asked: ask again with the new number.
    if (await service.signOut(unsent! > 0)) setUnsent(null);
    else setUnsent(await service.unsent());
    setBusy(false);
  };

  return (
    <>
      <ul class="facts">
        <li><span>Signed in as</span><strong>{status.email}</strong></li>
        <li><span>Sync</span><strong>{statusText(status)}</strong></li>
        <li><span>Last synced</span><strong>{status.lastSyncedAt ? new Date(status.lastSyncedAt).toLocaleString() : 'never'}</strong></li>
        {status.pending > 0 && <li><span>Waiting to be sent</span><strong>{count(status.pending, 'change')}</strong></li>}
      </ul>
      {status.phase === 'error' && status.error && <Banner kind="error">{status.error}</Banner>}
      <div class="btn-row">
        {status.phase !== 'signedOut' && (
          <button type="button" class="btn" disabled={status.phase === 'syncing'} onClick={() => service.syncNow()}>Sync now</button>
        )}
        <button type="button" class="btn ghost" disabled={busy} onClick={askSignOut}>Sign out</button>
      </div>
      {unsent !== null && (
        <Modal title="Sign out?" onClose={() => setUnsent(null)}>
          {unsent > 0
            ? <p><strong>{count(unsent, 'change')} could not be sent and will be lost.</strong> Connect to the internet and try again to keep them.</p>
            : <p>Everything is saved in your account.</p>}
          <p>Your tasks and any copies kept under Backup will be removed from this device. Sign in again to get your tasks back.</p>
          <div class="stack">
            <button type="button" class="btn danger" disabled={busy} onClick={signOut}>{unsent > 0 ? 'Sign out and lose changes' : 'Sign out'}</button>
            <button type="button" class="btn ghost" onClick={() => setUnsent(null)}>Cancel</button>
          </div>
        </Modal>
      )}
    </>
  );
}

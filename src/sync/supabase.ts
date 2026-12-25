import { AuthClient, isAuthApiError, isAuthRetryableFetchError } from '@supabase/auth-js';
import type { Backend } from '../config';
import { type Account, type Auth, OfflineError, type Remote, type RemoteRecord, SignInError } from './types';

/** Sign-in and record access of a Supabase project (see supabase/migrations for the database side). */
export class SupabaseServer implements Auth, Remote {
  private auth: InstanceType<typeof AuthClient>;

  constructor(private backend: Backend, storageKey: string) {
    this.auth = new AuthClient({
      url: `${backend.url}/auth/v1`,
      headers: { apikey: backend.publishableKey },
      storageKey,
      persistSession: true,
      autoRefreshToken: false, // sessions are renewed when a sync needs them
      detectSessionInUrl: false,
    });
  }

  async signIn(email: string, password: string): Promise<Account> {
    const { data, error } = await this.auth.signInWithPassword({ email, password });
    if (error) {
      if (isAuthRetryableFetchError(error)) throw new OfflineError();
      if (isAuthApiError(error) && error.code === 'invalid_credentials') throw new SignInError('The email or password is not correct.');
      if (isAuthApiError(error) && error.status === 429) throw new SignInError('Too many attempts. Please wait a few minutes.');
      throw new SignInError(`Signing in failed: ${error.message}`);
    }
    return { id: data.user.id, email: data.user.email ?? email };
  }

  async signOut(): Promise<void> {
    await this.auth.signOut({ scope: 'local' });
  }

  private async session() {
    const { data, error } = await this.auth.getSession();
    if (error && isAuthRetryableFetchError(error)) throw new OfflineError();
    return data.session;
  }

  async userId(): Promise<string | null> {
    return (await this.session())?.user.id ?? null;
  }

  private async request<T>(path: string, body?: unknown): Promise<T> {
    const session = await this.session();
    let res: Response;
    try {
      res = await fetch(`${this.backend.url}/rest/v1/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          apikey: this.backend.publishableKey,
          Authorization: `Bearer ${session?.access_token ?? ''}`,
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new OfflineError();
    }
    if (res.status >= 500) throw new OfflineError();
    if (!res.ok) {
      const detail = await res.json().catch(() => null) as { message?: string } | null;
      throw new Error(detail?.message ?? `The server answered ${res.status}.`);
    }
    return res.json() as Promise<T>;
  }

  async push(changes: RemoteRecord[]): Promise<RemoteRecord[]> {
    return (await this.request<{ rejected: RemoteRecord[] }>('rpc/sync_push', { changes })).rejected;
  }

  pull(after: number, limit: number): Promise<(RemoteRecord & { rev: number })[]> {
    return this.request(`records?select=kind,id,data,updated_at,deleted_at,rev&rev=gt.${after}&order=rev.asc&limit=${limit}`);
  }
}

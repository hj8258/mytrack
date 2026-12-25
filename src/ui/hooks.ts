import { createContext } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import { today as todayOf, type ISODate } from '../domain/dates';
import type { AppStore, State } from '../app/store';
import type { SyncService, SyncStatus } from '../sync/service';

export const StoreContext = createContext<AppStore>(null as unknown as AppStore);

export function useStore(): [State, AppStore] {
  const store = useContext(StoreContext);
  const [, force] = useState(0);
  useEffect(() => store.subscribe(() => force((n) => n + 1)), [store]);
  return [store.state, store];
}

/** Null in builds without accounts. */
export const SyncContext = createContext<SyncService | null>(null);

export function useSync(): [SyncStatus, SyncService] | null {
  const service = useContext(SyncContext);
  const [, force] = useState(0);
  useEffect(() => service?.subscribe(() => force((n) => n + 1)), [service]);
  return service && [service.status, service];
}

/** The current calendar day; updates after midnight and when the app comes back to the foreground. */
export function useToday(): ISODate {
  const [d, setD] = useState(todayOf());
  useEffect(() => {
    const tick = () => setD(todayOf());
    const id = setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, []);
  return d;
}

export function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

export function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

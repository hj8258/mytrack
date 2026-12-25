import { render } from 'preact';
import { registerSW } from 'virtual:pwa-register';
import { AppStore } from './app/store';
import { IndexedDbRepository } from './storage/indexeddb';
import type { SyncService } from './sync/service';
import { App } from './ui/App';
import { BACKEND, STORAGE_NAME } from './config';
import { StoreContext, SyncContext } from './ui/hooks';
import './ui/styles.css';

const root = document.getElementById('app')!;

function showMessage(title: string, text: string, reload = false) {
  render(
    <div class="fatal">
      <div>
        <h1>{title}</h1>
        <p>{text}</p>
        {reload && <button type="button" class="btn primary" onClick={() => location.reload()}>Reload</button>}
      </div>
    </div>,
    root,
  );
}

const repo = new IndexedDbRepository({
  onBlocked: () => showMessage('Please close other MyTrack windows', 'MyTrack is being updated. It continues here as soon as all its other windows and tabs are closed.'),
  onSuperseded: () => showMessage('MyTrack was updated', 'A newer version is open in another window. Reload to continue here.', true),
}, indexedDB, STORAGE_NAME);
const store = new AppStore(repo);

// Ask the browser not to clear this app's data when storage runs low.
navigator.storage?.persist?.().catch(() => {});

// Install new versions automatically; they take effect on the next start.
registerSW({ immediate: true });

/** Loaded only in builds with accounts. */
async function startSync() {
  if (!BACKEND) return null;
  const [{ SyncService }, { SupabaseServer }] = await Promise.all([import('./sync/service'), import('./sync/supabase')]);
  const service = new SyncService(STORAGE_NAME, store, repo, new SupabaseServer(BACKEND, `${STORAGE_NAME}-auth`));
  await service.start();
  return service;
}

const show = (sync: SyncService | null) => render(
  <StoreContext.Provider value={store}><SyncContext.Provider value={sync}><App /></SyncContext.Provider></StoreContext.Provider>, root,
);

store.init()
  .then(async () => {
    show(null);
    // Sync must never keep the app from starting.
    const sync = await startSync().catch((e) => { console.error(e); return null; });
    if (sync) show(sync);
  })
  .catch((e) => {
    console.error(e);
    if (e?.name === 'VersionError') {
      showMessage('MyTrack was updated', 'This window still runs an older version. Reload to get the new one.', true);
    } else {
      showMessage('MyTrack could not start', 'Your data on this device could not be opened and was not changed. Private browsing mode can cause this. Please open MyTrack in a normal browser window, or try again.', true);
    }
  });

import { render } from 'preact';
import { registerSW } from 'virtual:pwa-register';
import { AppStore } from './app/store';
import { IndexedDbRepository } from './storage/indexeddb';
import { App } from './ui/App';
import { StoreContext } from './ui/hooks';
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

const store = new AppStore(new IndexedDbRepository({
  onBlocked: () => showMessage('Please close other MyTrack windows', 'MyTrack is being updated. It continues here as soon as all its other windows and tabs are closed.'),
  onSuperseded: () => showMessage('MyTrack was updated', 'A newer version is open in another window. Reload to continue here.', true),
}));

// Ask the browser not to clear this app's data when storage runs low.
navigator.storage?.persist?.().catch(() => {});

// Install new versions automatically; they take effect on the next start.
registerSW({ immediate: true });

store.init()
  .then(() => render(<StoreContext.Provider value={store}><App /></StoreContext.Provider>, root))
  .catch((e) => {
    console.error(e);
    if (e?.name === 'VersionError') {
      showMessage('MyTrack was updated', 'This window still runs an older version. Reload to get the new one.', true);
    } else {
      showMessage('MyTrack could not start', 'Your data on this device could not be opened and was not changed. Private browsing mode can cause this. Please open MyTrack in a normal browser window, or try again.', true);
    }
  });

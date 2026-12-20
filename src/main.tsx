import { render } from 'preact';
import { registerSW } from 'virtual:pwa-register';
import { AppStore } from './app/store';
import { IndexedDbRepository } from './storage/indexeddb';
import { App } from './ui/App';
import { StoreContext } from './ui/hooks';
import './ui/styles.css';

const store = new AppStore(new IndexedDbRepository());

// Ask the browser not to clear this app's data when storage runs low.
navigator.storage?.persist?.().catch(() => {});

// Install new versions automatically; they take effect on the next start.
registerSW({ immediate: true });

const root = document.getElementById('app')!;
store.init()
  .then(() => render(<StoreContext.Provider value={store}><App /></StoreContext.Provider>, root))
  .catch((e) => {
    console.error(e);
    root.innerHTML = '<div class="fatal"><h1>MyTrack could not start</h1><p>This browser blocked local storage. Private browsing mode can cause this. Please open MyTrack in a normal browser window.</p></div>';
  });

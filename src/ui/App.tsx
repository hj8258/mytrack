import { useEffect, useRef, useState } from 'preact/hooks';
import { Scores } from './Scores';
import { Settings } from './Settings';
import { Tasks } from './Tasks';
import { Today } from './Today';
import { BUILD_LABEL } from '../config';
import { Banner } from './components';
import { useStore, useSync, useToday } from './hooks';

type Screen = 'today' | 'tasks' | 'scores' | 'settings';

interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<unknown> }

const NAV: { id: Screen; label: string; icon: string }[] = [
  { id: 'today', label: 'Today', icon: 'M5 12.5l4.2 4.2L19 7' },
  { id: 'tasks', label: 'Tasks', icon: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01' },
  { id: 'scores', label: 'Scores', icon: 'M5 20V12M12 20V5M19 20v-9' },
  { id: 'settings', label: 'Settings', icon: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 13a7.6 7.6 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.3 2.6a7.4 7.4 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.4 7.4 0 0 0 1.7 1L11 21h4l.3-2.6a7.4 7.4 0 0 0 1.7-1l2.4 1 2-3.4z' },
];

export function App() {
  const [state] = useStore();
  const sessionEnded = useSync()?.[0].phase === 'signedOut';
  const today = useToday();
  const [screen, setScreen] = useState<Screen>(() => (location.hash.slice(1) as Screen) || 'today');
  const [date, setDate] = useState(today);
  const lastToday = useRef(today);
  const [install, setInstall] = useState<InstallEvent | null>(null);

  // When the day rolls over, move the Today screen along if it was showing "today".
  useEffect(() => {
    if (lastToday.current !== today) {
      if (date === lastToday.current) setDate(today);
      lastToday.current = today;
    }
  }, [today]);

  useEffect(() => {
    const h = (e: Event) => { e.preventDefault(); setInstall(e as InstallEvent); };
    window.addEventListener('beforeinstallprompt', h);
    window.addEventListener('appinstalled', () => setInstall(null));
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);

  useEffect(() => {
    if (location.hash.slice(1) !== screen) history.replaceState(null, '', `#${screen}`);
    document.querySelector('main')?.scrollTo?.({ top: 0 });
  }, [screen]);

  const installPrompt = install ? { prompt: () => { install.prompt(); install.userChoice.finally(() => setInstall(null)); } } : null;

  if (!state.ready) return <div class="loading">MyTrack</div>;

  return (
    <div class="app">
      <nav class="nav" aria-label="Main">
        <div class="brand"><span class="brand-mark">✓</span> MyTrack {BUILD_LABEL}</div>
        {NAV.map((n) => (
          <button
            type="button" key={n.id} class={screen === n.id ? 'on' : ''} aria-current={screen === n.id ? 'page' : undefined}
            onClick={() => { setScreen(n.id); if (n.id === 'today' && screen === 'today') setDate(today); }}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d={n.icon} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span>{n.label}</span>
          </button>
        ))}
      </nav>
      <main>
        {sessionEnded && screen !== 'settings' && (
          <Banner kind="warn">Sync is paused. <button type="button" class="link-btn" onClick={() => setScreen('settings')}>Sign in again</button></Banner>
        )}
        {screen === 'today' && <Today today={today} date={date} setDate={setDate} goTo={setScreen} installPrompt={installPrompt} />}
        {screen === 'tasks' && <Tasks today={today} />}
        {screen === 'scores' && <Scores today={today} openDay={(d) => { setDate(d); setScreen('today'); }} />}
        {screen === 'settings' && <Settings installPrompt={installPrompt} />}
      </main>
    </div>
  );
}

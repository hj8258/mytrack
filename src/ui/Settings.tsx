import { useEffect, useState } from 'preact/hooks';
import { today as todayOf } from '../domain/dates';
import type { BackupFile } from '../domain/model';
import { parseBackup } from '../app/store';
import { BUILD_LABEL } from '../config';
import { Account } from './Account';
import { Banner, Modal } from './components';
import { isIOS, isStandalone, useStore, useSync } from './hooks';

declare const __APP_VERSION__: string;
declare const __BUILD_TIME__: string;

export function Settings({ installPrompt }: { installPrompt: { prompt: () => void } | null }) {
  const [state, store] = useStore();
  const { categories, settings } = state;
  const email = useSync()?.[0].email ?? null;
  const [newCat, setNewCat] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [usage, setUsage] = useState<string | null>(null);
  const [copies, setCopies] = useState<BackupFile[]>([]);

  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted).catch(() => {});
    navigator.storage?.estimate?.().then((e) => e.usage !== undefined && setUsage(`${(e.usage / 1024).toFixed(0)} KB`)).catch(() => {});
  }, []);

  useEffect(() => { store.safetyCopies().then(setCopies).catch(() => {}); }, [email]);

  const saveFile = async (backup: BackupFile, name: string, isCurrent: boolean) => {
    const data = JSON.stringify(backup, null, 1);
    const file = new File([data], name, { type: 'application/json' });
    try {
      if (isIOS() && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'MyTrack backup' });
      } else {
        const url = URL.createObjectURL(file);
        const a = Object.assign(document.createElement('a'), { href: url, download: name });
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
      if (isCurrent) store.updateSettings({ lastBackupAt: Date.now() });
      setMsg({ kind: 'info', text: `Backup saved as ${name}.` });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setMsg({ kind: 'error', text: 'The backup could not be saved.' });
    }
  };

  const exportBackup = () => saveFile(store.exportBackup(), `mytrack-backup-${todayOf()}.json`, true);

  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const parsed = parseBackup(JSON.parse(await f.text()));
      if (typeof parsed === 'string') setMsg({ kind: 'error', text: parsed });
      else setPending(parsed);
    } catch {
      setMsg({ kind: 'error', text: 'This file could not be read as a MyTrack backup.' });
    }
  };

  const confirmImport = async () => {
    if (!pending) return;
    try {
      await store.importBackup(pending);
      setMsg({ kind: 'info', text: 'Backup restored.' });
    } catch {
      setMsg({ kind: 'error', text: 'Restoring failed. Your current data was not changed.' });
    }
    setPending(null);
  };

  const last = settings.lastBackupAt ? new Date(settings.lastBackupAt).toLocaleString() : 'never';

  return (
    <section class="screen">
      <header class="screen-head"><h1>Settings</h1></header>
      {msg && <Banner kind={msg.kind} onClose={() => setMsg(null)}>{msg.text}</Banner>}

      <Account />

      <div class="card">
        <h2>Categories</h2>
        <ul class="cat-list">
          {categories.map((c, i) => (
            <li key={c.id}>
              {renaming?.id === c.id ? (
                <form class="inline-form" onSubmit={(e) => { e.preventDefault(); if (renaming.name.trim()) store.renameCategory(c.id, renaming.name); setRenaming(null); }}>
                  <input value={renaming.name} maxLength={30} autoFocus onInput={(e) => setRenaming({ id: c.id, name: e.currentTarget.value })} aria-label="Category name" />
                  <button type="submit" class="btn small primary">Save</button>
                </form>
              ) : (
                <>
                  <span class="grow">{c.name}</span>
                  <button type="button" class="icon-btn small" disabled={i === 0} onClick={() => store.moveCategory(c.id, -1)} aria-label={`Move ${c.name} up`}>↑</button>
                  <button type="button" class="icon-btn small" disabled={i === categories.length - 1} onClick={() => store.moveCategory(c.id, 1)} aria-label={`Move ${c.name} down`}>↓</button>
                  <button type="button" class="link-btn" onClick={() => setRenaming({ id: c.id, name: c.name })}>Rename</button>
                  <button
                    type="button" class="link-btn danger-text" disabled={store.categoryInUse(c.id)}
                    title={store.categoryInUse(c.id) ? 'Move or delete its tasks first' : undefined}
                    onClick={() => store.deleteCategory(c.id)}
                  >Delete</button>
                </>
              )}
            </li>
          ))}
        </ul>
        <form class="inline-form" onSubmit={(e) => { e.preventDefault(); if (newCat.trim()) { store.addCategory(newCat); setNewCat(''); } }}>
          <input value={newCat} onInput={(e) => setNewCat(e.currentTarget.value)} placeholder="New category, e.g. Exercise" maxLength={30} aria-label="New category" />
          <button type="submit" class="btn small">Add</button>
        </form>
        <p class="muted small">A category can be deleted once no tasks use it.</p>
      </div>

      <div class="card">
        <h2>Backup</h2>
        <p class="muted">Your data is saved automatically on this device. A backup file protects it if the browser data is ever lost, and moves it to another device.</p>
        <p class="small">Last backup: <strong>{last}</strong></p>
        <div class="btn-row">
          <button type="button" class="btn primary" onClick={exportBackup}>{isIOS() ? 'Back up (save to Files)' : 'Download backup'}</button>
          <label class="btn">
            Restore from file…
            <input type="file" accept="application/json,.json" hidden onChange={(e) => { pickFile(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
          </label>
        </div>
        <label class="field inline">
          <span>Remind me to back up</span>
          <select value={settings.backupReminderDays} onChange={(e) => store.updateSettings({ backupReminderDays: Number(e.currentTarget.value) })}>
            <option value={0}>Never</option>
            <option value={3}>Every 3 days</option>
            <option value={7}>Every week</option>
            <option value={14}>Every 2 weeks</option>
            <option value={30}>Every month</option>
          </select>
        </label>
        {copies.map((c) => (
          <p class="muted small" key={c.exportedAt}>
            MyTrack kept a copy of this device’s earlier data ({new Date(c.exportedAt).toLocaleString()}, {c.tasks.length} {c.tasks.length === 1 ? 'task' : 'tasks'}).{' '}
            <button type="button" class="link-btn" onClick={() => saveFile(c, `mytrack-copy-${c.exportedAt.slice(0, 10)}.json`, false)}>Save that copy</button>
          </p>
        ))}
      </div>

      <div class="card">
        <h2>This device</h2>
        <ul class="facts">
          <li><span>Stored data</span><strong>{state.tasks.length} tasks, {state.checkOffs.length} check-offs{usage ? ` (${usage})` : ''}</strong></li>
          <li><span>Protected storage</span><strong>{persisted === null ? 'Unknown' : persisted ? 'Yes' : 'Not granted'}</strong></li>
          <li><span>Installed as app</span><strong>{isStandalone() ? 'Yes' : 'No'}</strong></li>
          <li><span>Version</span><strong>{__APP_VERSION__}{BUILD_LABEL && ` (${BUILD_LABEL}, ${__BUILD_TIME__})`}</strong></li>
        </ul>
        {!isStandalone() && (
          <p class="small">
            {installPrompt
              ? <button type="button" class="btn small" onClick={() => installPrompt.prompt()}>Install MyTrack</button>
              : isIOS()
                ? <>To install: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</>
                : <>To install: use your browser’s menu and choose <strong>Install app</strong> or <strong>Add to Home Screen</strong>.</>}
          </p>
        )}
        {persisted === false && (
          <p class="muted small">Installing the app usually lets the browser protect its data. Back up regularly until then.</p>
        )}
      </div>

      <p class="muted small center pad">{email ? 'Your data is stored on this device and in your account.' : 'MyTrack keeps all data on this device. Nothing is sent to a server.'}</p>

      {pending && (
        <Modal title="Restore this backup?" onClose={() => setPending(null)}>
          <p>Backup from <strong>{new Date(pending.exportedAt).toLocaleString()}</strong> with {pending.tasks.length} tasks and {pending.checkOffs.length} check-offs.</p>
          <p><strong>{email ? 'This replaces the data in your account and on all your devices.' : 'This replaces all data on this device.'}</strong> Consider making a backup of the current data first.</p>
          <div class="stack">
            <button type="button" class="btn danger" onClick={confirmImport}>Replace my data</button>
            <button type="button" class="btn ghost" onClick={() => setPending(null)}>Cancel</button>
          </div>
        </Modal>
      )}
    </section>
  );
}

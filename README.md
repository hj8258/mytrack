# MyTrack (stage 1: local test version)

MyTrack is a checklist for recurring tasks (medication, exercise, household…) with daily, weekly and monthly completion scores. In this version all data stays on each device. Nothing is sent to a server.

## Put it online with GitHub Pages (one time, about 10 minutes)

1. Sign in at github.com and create a new repository named `mytrack`. Choose **Public**, since free GitHub Pages needs a public repository. Only the app's code is public, never your data.
2. On the new repository page, click **uploading an existing file**. Drag in **everything inside this folder**, including the `.github` folder. On a Mac, press `Cmd+Shift+.` in Finder to show hidden folders; on Windows, turn on *View → Hidden items*. Click **Commit changes**.
3. Open **Settings → Pages**. Under *Build and deployment → Source*, choose **GitHub Actions**.
4. Open the **Actions** tab. The "Deploy to GitHub Pages" run starts on its own; if not, choose it and click **Run workflow**. After 1–2 minutes it shows a green check.
5. Your app is now at `https://<your-github-name>.github.io/mytrack/`.

## Install it on each device

- **iPhone / iPad:** open the link in **Safari**, tap **Share**, then **Add to Home Screen**. Always start MyTrack from the home-screen icon. That copy keeps its own data, and it is better protected than a Safari tab.
- **PC:** open the link in **Edge or Chrome** and click the install icon in the address bar (or menu → *Apps → Install MyTrack*).

The app works offline once installed.

## Backups

Data saves automatically. Use **Settings → Back up** now and then (a reminder appears after 7 days). On iPhone, save the file to iCloud Drive. **Restore from file** brings a backup back, or moves your data to another device.

## Updating the app

Upload changed files to the repository the same way. GitHub rebuilds the app automatically, and devices pick up the new version the next time MyTrack opens with a connection. Your data is not touched by updates.

## For developers

```
npm install
npm run dev      # local dev server
npm test         # schedule and scoring tests
npm run build    # production build in dist/
```

Code layout: `src/domain` (schedules and scoring, pure functions), `src/storage` (repository interface + IndexedDB), `src/app` (state), `src/ui` (screens). Stage 2 replaces the IndexedDB repository with a server API.

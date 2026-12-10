# Workout logger

A phone-first web app that logs gym sets (exercise, weight, reps) to your own Google Sheet in a few taps,
built to work on the Galaxy Z Flip 6 cover screen. Sets are grouped into sessions automatically: a set
joins the current session if it is less than 5 hours after that session's first set.

It has three parts, all free:

| Part | Where | What it does |
|---|---|---|
| Google Sheet | your Google Drive | The data: `Logs`, `Tree`, `Sessions`, `Settings` tabs |
| Apps Script web app | `backend/` | A small JSON API in front of the Sheet |
| PWA | `frontend/`, hosted on GitHub Pages | The buttons you tap |

## One-time setup

You need Node 18+ and a Google account.

### 1. Create the Sheet and the API

```sh
npm install
npx clasp login                 # opens a browser; sign in with the Google account that should own the Sheet
```

Turn on the Apps Script API once at https://script.google.com/home/usersettings, then:

```sh
npm run gas:create              # creates a new Sheet "Workout log" with its bound script (writes backend/.clasp.json)
npm run gas:push                # uploads backend/*.gs
npm run gas:open                # opens the script editor in the browser
```

If `gas:create` made the Sheet but stopped at "Apps Script API not enabled", turn the API on, then attach a
script to that Sheet instead of creating a second one:
`cd backend && npx clasp create --title "Workout log" --parentId <sheet id> --rootDir .`
(back up `appsscript.json` first and restore it afterwards).

In the editor, open **Setup.gs**, pick **setup** in the function list and press **Run**. Accept the
permission prompt (Advanced → Go to Workout log): the script asks only for access to the Sheet it is
attached to. The execution log prints your **API token**: 64 characters, `0-9a-f`. You can show it again
later with `showToken` (also in Setup.gs).

Then deploy the web app **in the editor**:
**Deploy → New deployment →** gear icon **→ Web app**, *Execute as* **Me**, *Who has access* **Anyone** → **Deploy**.
Copy the **Web app URL** (`https://script.google.com/macros/s/AKfycb…/exec`): that is the API URL.

"Anyone" only means anyone can reach the URL: every request without your token is refused and writes
nothing. "Only myself" cannot work, because the app runs on another site and cannot send your Google login.

Check that it works (Git Bash, or `set` the two variables in cmd and run `bash scripts/smoke.sh`):

```sh
API_URL=https://script.google.com/macros/s/<id>/exec API_TOKEN=<token> bash scripts/smoke.sh
```

### Updating the backend later

```sh
npm run gas:push
```

Then, in the editor: **Deploy → Manage deployments →** select the web app **→** pencil icon **→ Version: New
version → Deploy**. The URL stays the same, so nothing changes on the phone. (`gas:push` alone only updates
the editor's draft; the web app keeps running the old version until you do this.)

### 2. Host the app

Push this folder to a GitHub repository, then turn on **Settings → Pages → Source: GitHub Actions**. Each
push to `main` runs the tests and publishes the app to `https://<you>.github.io/<repo>/`.

### 3. On the phone

1. Open the GitHub Pages URL in **Chrome**, menu → **Add to home screen → Install**. Installing matters:
   Android then creates a real app, which the cover screen launcher can pick.
2. In the app: gear → paste the **API URL** and **token** → **Save and connect**.
3. Cover screen: Good Lock → MultiStar → *I ♥ Galaxy Foldable* → **Launcher Widget** → add *Workout*.
   If the app does not show up there, add Chrome itself and set the app's URL as its start page.

## Develop

```sh
npm run mock -- --seed          # local API on http://localhost:8787/exec (token dev-token), with a sample past session
npm run dev                     # app on http://localhost:5173. In Settings, use the mock URL and token
npm test                        # unit and backend tests (the real .gs files against an in-memory Sheet)
npm run test:e2e                # Playwright at 340×340, 300×300 and 412×915
```

To try the cover-screen layout on a desktop, open DevTools device mode at about 340 × 340. Settings →
**Show viewport** prints the real CSS size and outlines the camera cutout zone.

## Editing the Sheet by hand

- **Tree**: rename `label`, change `sort`, set `archived` to TRUE. Never change or reuse a `node_id`. The app picks
  up changes the next time it opens.
- **Logs**: edit `weight_kg` / `reps` freely. To remove a set, set `deleted` to TRUE rather than deleting the row.
- **Settings**: `session_window_hours`, `weight_step`.
- `Sessions` is rebuilt by the API; edits there are overwritten.

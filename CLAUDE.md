# Workout logger

The spec is the Claude Doc **"Workout logger — implementation plan"**:
https://claude.ai/artifact/GF4JUnmq5sm5VZRPcrhHe5 (read it with the Claude Docs tools, not a web fetch).
Work through its build order milestone by milestone, run the tests after each, and ask before
changing any decision under "Assumptions and decisions".

## Status

- [x] 1 Shared logic: `shared/session.ts`, `tests/session.test.ts`
- [x] 2 Sheet + backend: all API actions written and tested against the fake Sheet. Deployed on Google (web app made in the editor, access "Anyone"); `scripts/smoke.sh` steps 1–3 passed live. Never ask for or handle Alin's API token: Alin runs anything that needs it.
- [x] 3 Drill-down UI, compact-first. **Checkpoint pending:** install on the Flip 6, add to the MultiStar Launcher Widget, read Settings → Show viewport on the cover screen, tune `COMPACT_MAX_HEIGHT` / `--cutout-w` / `--cutout-h`
- [x] 4 Log screen: `frontend/src/log.tsx`, numpad `keypad.tsx`, toast, `tests/e2e/log.spec.ts`
- [~] 5 Offline queue: done in `frontend/src/sets.ts` (sets + outbox in IndexedDB kv, logBatch, backoff, Settings → Sync now). Left: check on the phone in airplane mode
- [x] 6 Edit, delete, history: per exercise (badge "N sets" / "History" on the log screen): this session + earlier sets from `history`; tap any set to edit, delete or move it (move needs backend apiVersion 2: `editLog` with `exercise_id`); "Add a set at an earlier time" (day up to 6 back + time on the numpad)
- [ ] 7 Button editor (backend `saveTree` already exists)
- [ ] 8 Polish and deploy

## Decisions that override the plan

- 2026-12-10: buttons are ONE full-width column on every screen (Alin dislikes multiple columns). This replaces the
  plan's "2 × 2 grid / 2 × 3 with scroll" on the cover screen. Cover screen shows ~3.5 buttons per view, 64–96 px tall.
- 2026-12-10 design system (replaces the first bright blue/lime look, which Alin disliked): near-black `#101114`
  base, elevation by lighter surfaces (`--s1/--s2/--s3`) not outlines, off-white text, ONE soft accent
  (amber default; teal/violet/lime selectable in Settings via `html[data-accent]`). Categories = plain card +
  chevron; exercises = card + accent bar + "+" badge. Use the accent only for what matters (exercises, chips,
  primary buttons such as Log set). All tokens are at the top of `frontend/src/styles.css`.
- 2026-12-10: weight and reps are typed on the app's own numpad (no `<input>` on the log screen, so the Android
  keyboard never opens); −/+ steppers stay for quick changes. Pre-fill: this session's last set, else last time's first set.
- 2026-12-10: bigger targets against fat-fingering: `--tap-gap` (12 px, 10 px on the cover screen) between neighbouring
  buttons; list buttons 72 px+ on the cover screen; −/+ 72 px wide (96 on the main screen); cover-screen numpad is 3 rows
  of 4 (`1 2 3 ⌫ / 4 5 6 . / 7 8 9 0`) so keys are ~65–75 px.
- 2026-12-11: built-in list grown to 134 buttons (Core › Abs / Lower back, Forearms, push-ups, single-arm and machine
  variants). Existing Sheets get new ones from Settings → Exercises → Add (`missingDefaults` in `frontend/src/data.ts`:
  sends only ids the Sheet lacks via `saveTree`; never renames, un-archives or duplicates a name). Only add to
  `defaultTree.json`, never change existing ids. Time-based moves (plank) are not supported yet.
- Bootstrap carries `apiVersion` (2 = editLog can move sets). The app hides features the deployed backend lacks, so
  bump it when adding a backend feature and remind Alin to redeploy (gas:push + New version in the editor).
- Weighted bodyweight moves (e.g. Dips +15 kg belt) are already covered: weight_kg is added load, 0 = bodyweight.

## Layout

- `shared/session.ts`: session assignment and set numbering. No Google or DOM APIs. Used by the PWA and, bundled, by Apps Script.
- `backend/*.gs`: Apps Script. `Session.gs` and `DefaultTree.gs` are **generated** by `npm run build:gas`; edit `shared/session.ts` and `backend/defaultTree.json` instead.
- `frontend/`: Vite + Preact PWA. Hash routes in `src/route.ts`; compact (cover-screen) rules in `src/styles.css` under `html.compact`.
- `tests/gas/fake-gas.mjs`: in-memory SpreadsheetApp/LockService/etc. that loads the real `.gs` files. Used by `tests/backend.test.ts` and `tools/mock-server.mjs`.
- `tests/e2e/`: Playwright at 340×340, 300×300 and 412×915 against the mock server.

## Commands

- `npm test`: build the generated `.gs` files, then the Vitest unit and backend tests
- `npm run test:e2e`: Playwright (builds the app, starts the mock API on :8788)
- `npm run typecheck`
- `npm run mock -- --seed` and `npm run dev`: local app on :5173 against the mock API (URL `http://localhost:8787/exec`, token `dev-token`)
- `npm run gas:push`, then in the editor Manage deployments → Edit → New version (keeps the URL). `clasp deploy` produced a deployment that Google refused anonymously; deploy from the editor instead.

## Rules worth keeping

- Apps Script loads every `.gs` file into one global scope: top-level code may only declare `var`s and functions, never call into another file.
- Do not name anything `Session` in Apps Script (built-in service); the shared module is `SessionLogic`.
- Sheet columns are found by header name. Text columns get number format `@` so dates and times stay as typed.
- POSTs to Apps Script are `text/plain` (no CORS preflight). Every response is HTTP 200 with `ok: true|false`.

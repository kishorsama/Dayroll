# Dayroll

An offline-first, Google Calendar-inspired **attendance tracker PWA** built for flexible college schedules, with optional multi-user **Cloudflare Workers + D1** cloud sync, collaborative **Rooms & Clubs**, and **Web Push** notifications.

> **Why Dayroll?** College timetables shift constantly—lab slots get swapped, extra lectures get added, and subjects change mid-semester. Instead of forcing a rigid weekly timetable, Dayroll lets you manually log what actually happened on a proportional timeline and calculates point-weighted attendance across semesters.

---

## Key Features

### Calendar & Attendance Tracking
- **Horizontal Weekly Timeline:** Dates appear as rows against a proportional hourly ruler (`07:00`–`20:00` by default, configurable). Supports click/drag-to-log, drag-to-move, edge-resize, `Ctrl+Drag` duplication, Undo snackbar, and mobile press-and-hold touch gestures.
- **Month & Summary Views:** Switch between **Timeline**, **Month** (daily attendance percentages and session pills), and **Summary** (overall & per-subject cards, multi-tier grading colors: `On target`, `Good`, `Low`, `Critical`, and subject drill-down details).
- **Point-Weighted Attendance Formula:**
  - Define custom **Statuses** mapped to `ATTENDED` (counts toward attended & held), `HELD_NOT_ATTENDED` (counts toward held), or `EXCLUDED` (neutral—holidays, cancelled classes, or `Pending`), with custom colors and drag-and-drop ordering.
  - Configure reusable **Time-Slot Presets** with `FIXED` (`1` point regardless of duration, e.g., labs) or `PER_HOUR` (`1` point/hour, e.g., lectures) weighting, plus per-session point overrides.
- **Semesters & Subject Controls:** Scope subjects and analytics to semester date windows, or disable a subject (`Exclude all history` or `Disable from date forward`) without deleting past logs.
- **Recurring Sessions:** Create repeating sessions (`Daily`, `Weekly`, `Monthly`, `Every weekday`, or `Custom` intervals/weekdays/end limits) with future `Pending` statuses and single-event or series edits.

### Offline-First PWA & Backups
- **Local Persistence:** Stores workspace data in browser IndexedDB (`attendance_tracker_db` via Dexie.js) with installable PWA support, offline caching, update prompts, and light/dark/system themes.
- **Backup, Restore & Templates:** Export/import full JSON backups or CSV summaries, load built-in starter/preset templates, or run with local JSON file auto-sync (`data/attendance.json`) via Node.js.
- **Interactive Tour:** Built-in guided tour using an isolated in-memory demo workspace so first-time users can explore features without touching real data.

### Optional Cloud Account, Rooms & Sharing
- **Cloud Sync (Cloudflare Workers + D1):** Optional accounts with username/password authentication (`PBKDF2-SHA256`, 100,000 iterations, 10 single-use recovery codes) or **Google OAuth 2.0 Sign-In**, `ETag` / `If-Match` conflict detection, and full cloud account deletion.
- **Rooms & Clubs (`/invite/:code`):** Create or join shared rooms, review join requests, inherit peer subjects/statuses, and resolve incoming session suggestions (including mute/trust rules).
- **Shareable Setup Links (`/share/:code`):** Publish time-limited setup snapshots (subjects, statuses, slot presets, semesters) for peers to preview and import.
- **Web Push Notifications:** Optional RFC 8291 (`aes128gcm`) VAPID push alerts via service worker (`public/push-sw.js`) for room join requests and approvals (up to 2 devices per account).
- **In-App Feedback & Analytics:** Built-in feedback submission stored in D1 with optional Discord webhook notifications, plus optional GA4/GTM support (`VITE_GA_MEASUREMENT_ID`).

### Security Hardening
- Strict `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and HTTPS enforcement on non-loopback hosts (`functions/api/security.ts`).
- `HMAC-SHA256`-signed `HttpOnly` session cookies (`__Host-att_session` on HTTPS), same-origin CSRF checks (`Sec-Fetch-Site`, `Origin`, `Referer`), and D1-backed rate limiting.
- Schema validation and size limits for backups, share payloads, Google avatar fetching, Discord webhooks, and Web Push endpoints.

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Dexie.js (`dexie`, `dexie-react-hooks`), `@floating-ui/react`, `lucide-react`, `@mdi/js`, `vite-plugin-pwa`
- **Backend / Edge:** Cloudflare Workers (`worker/index.ts`), Cloudflare D1 (`functions/api/*.ts`), Web Crypto API (PBKDF2, HMAC-SHA256, VAPID ES256 / ECDH `aes128gcm`)
- **Local Servers:** Node.js HTTP servers for local JSON persistence (`server.mjs`) and full Worker + D1 cloud preview (`server/local-cloud-preview.mjs`)
- **Testing:** Vitest (`42` test files covering attendance math, recurrence, sync conflicts, auth, rooms, shares, Web Push, and UI components)

---

## Project Structure

```text
.
├── worker/                   # Cloudflare Worker entrypoint & security routing
├── functions/api/            # Backend API handlers (auth, data, rooms, shares, notifications, feedback)
├── src/
│   ├── components/           # Calendar timeline, month view, summary, modals, invite/share/legal pages
│   ├── db/                   # Dexie IndexedDB schema & cloud/local sync client
│   ├── hooks/                # State hooks for attendance data, rooms, and transitions
│   ├── utils/                # Attendance math, recurrence, shortcuts, PWA, theme, routing
│   └── data/                 # Preset semester template JSON
├── shared/                   # Shared payload sanitizers, icon helpers, and host validation
├── server/                   # Local JSON file storage handler & local Cloudflare D1 preview server
├── server.mjs                # Standalone local production server with data/attendance.json sync
├── public/                   # PWA icons, service worker push handler, theme boot script, _headers
└── wrangler.toml             # Cloudflare Workers & D1 configuration
```

---

## Getting Started

### Prerequisites
- **Node.js 18+** and **npm**

### 1. Install Dependencies
```bash
npm install
```

### 2. Run Locally (Offline / Local JSON File Mode)
Start the Vite dev server with automatic `data/attendance.json` file sync:
```bash
npm run dev
```

Or build and serve the standalone local production server (`http://127.0.0.1:4173`):
```bash
npm run build
npm start
```

### 3. Run Full Cloud Preview Locally (Worker + Local D1 Shim)
To test Cloud Accounts, Rooms & Clubs, Setup Sharing, Feedback, and Web Push locally without a remote Cloudflare deploy:

1. Create a `.dev.vars` file in the project root (gitignored):
   ```env
   AUTH_SECRET=<random-string-at-least-32-characters>
   # Optional:
   # GOOGLE_CLIENT_ID=<your-google-oauth-client-id>
   # GOOGLE_CLIENT_SECRET=<your-google-oauth-client-secret>
   # DISCORD_FEEDBACK_WEBHOOK=https://discord.com/api/webhooks/<id>/<token>
   # VAPID_PUBLIC_KEY=<base64url-p256-public-key>
   # VAPID_PRIVATE_KEY=<base64url-pkcs8-or-raw-p256-private-key>
   # VAPID_SUBJECT=mailto:admin@example.com
   ```
2. Build the frontend and start the local cloud preview server (`http://127.0.0.1:8787`, persisted to `.wrangler/local-cloud-db.json`):
   ```bash
   npm run build
   npm run preview:cloud
   ```

---

## Deploying to Cloudflare Workers

1. Create a Cloudflare D1 database and replace `database_id` in `wrangler.toml` with your own D1 database UUID.
2. Configure Worker secrets in Cloudflare Dashboard (**Settings → Variables and Secrets**) or via Wrangler:
   - `AUTH_SECRET` *(required for cloud features; minimum 32 characters)*
   - `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` *(optional, for Google Sign-In)*
   - `DISCORD_FEEDBACK_WEBHOOK` *(optional, for Discord feedback pings)*
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, & `VAPID_SUBJECT` *(optional, for Web Push notifications)*
   - `VITE_GA_MEASUREMENT_ID` *(optional build-time env var, e.g. `G-XXXXXXXXXX` or `GTM-XXXXXXXX`)*
3. Build and deploy:
   ```bash
   npm run build
   npx wrangler deploy
   ```

---

## Running Tests

```bash
npm test
```

Run Vitest in watch mode:
```bash
npm run test:watch
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `t` | Jump to Today |
| `j` / `n` | Next week or month |
| `k` / `p` | Previous week or month |
| `g` | Go to date |
| `w` / `1` | Timeline (Week) view |
| `m` / `2` | Month view |
| `a` / `3` | Summary view |
| `c` | Log new session |
| `Ctrl+Drag` | Duplicate session pill |
| `s` | Open Settings |
| `z` or `Ctrl/Cmd+Z` | Undo last action |
| `?` | Show all shortcuts & touch gestures |

---

## API & App Routes Overview

**App Routes**
- `/` — Main calendar, timeline, and summary workspace
- `/invite/:code` — Room invite preview & join flow
- `/share/:code` — Shared timetable setup preview & import
- `/privacy`, `/terms`, `/credits` — Privacy Policy, Terms of Service, and Credits

**Worker API Endpoints**
- `/api/auth/*` — Password signup/login/logout/logout-all, recovery codes & password reset, Google OAuth, avatar proxy, account deletion
- `/api/data` — Authenticated per-user attendance backup (`GET`/`PUT` with `ETag` / `If-Match`)
- `/api/rooms/*` — Room CRUD, invite previews, join requests, member permissions/preferences, subject/status inheritance, suggestion resolution
- `/api/shares/*` — Create, manage, and fetch public setup share snapshots
- `/api/notifications/*` — Web Push VAPID public key status and device subscription management
- `/api/feedback` — Authenticated user feedback persistence and optional Discord webhook relay

---

## License

Released under the [MIT License](LICENSE).



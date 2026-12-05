# Ganitha Wadda with Ganitha Run

This updated snapshot is published at https://github.com/mancode-lk/ganitha-wadda-updated. It is based on `Ganitha-Wadda/MobileApp` (integration baseline `904e42f`). The original checkout contained an empty `admin-pannel` Git link without its source; that broken placeholder is omitted. The backend administrative API is included, but a separate admin dashboard is not included in this repository.

The learning app is an Expo SDK 54 / React Native app. Ganitha Run is the editable Three.js game under `game/`, opened from **Games → Ganitha Run**. The Express API serves its built assets and saves game progress for the signed-in student.

This checkout contains the host app, API, game source, runtime assets, tests and asset attribution. Development does not depend on an adjacent `D:\ganitha\mobile` folder, Blender installation, or an existing Android project. Generated game output and native projects are rebuilt from this checkout.

## First local start

Use Node.js 22.12 or newer (Node 24 was used for setup), npm, and an internet connection for the first dependency/MongoDB download. Run these commands from the repository root:

```powershell
npm ci
npm ci --prefix backend
npm ci --prefix game
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm run game:build
npm run dev:local
```

Open **http://localhost:8081**. The API is **http://127.0.0.1:8080**, with readiness at **http://127.0.0.1:8080/api/health**. The first local start downloads the official MongoDB binary; subsequent starts reuse it. Leave ports 8080, 8081 and 27018 available.

The local launcher creates a persistent MongoDB instance at `127.0.0.1:27018`, database `ganitha_development`, with three grades, three demo classes and verified student/admin accounts. Open **`.local-data/demo-accounts.json`** locally and use `student.phonenumber` / `student.password` to sign in. The admin credentials use the equivalent `admin` fields. Passwords are generated randomly, never printed, and remain the same across restarts. The file and database directory are ignored by Git; keep them private.

`backend/.env` is optional for this local mode. The launcher reads it quietly, then replaces the database URI, database name, JWT secret and SMS settings **in the child process only**. It never connects to the remote database from that file. MongoDB data stays under `.local-data/mongo/`; Ctrl+C stops the processes without deleting it. Do not run a second local launcher while one is active.

Local mode disables SMS delivery, so use the verified demo accounts instead of the registration/password-recovery OTP flows. It seeds no lesson videos, paid papers, attendance records or live classes; empty content lists are expected until content is added through the authenticated administrative API.

## Development commands

The local launcher enables Expo live reload even when the parent shell sets `CI=1`, limits Metro to two workers, and does not open a browser automatically. Shutdown uses the backend's graceful IPC handler before a bounded fallback. `node --test scripts/local-launcher.test.mjs` checks these environment and process-lifecycle rules without starting Expo, MongoDB or the API.

| Command | Purpose |
| --- | --- |
| `npm run dev:local` | Local MongoDB + fixtures + API + Expo web. |
| `npm run dev:api` | Local MongoDB + fixtures + API only; use for native app testing. |
| `npm run setup:local` | Prepare/check local MongoDB and fixtures, then stop while retaining data. |
| `npm run web` | Expo web only; reads the public root `.env`. Requires a running API. |
| `npm start` | Expo development server only. |
| `npm run game:build` | Type-check, bundle and validate the game, then stage it into the API's public directory. |
| `npm run dev --prefix game` | Standalone game development at `http://127.0.0.1:5180`. |
| `npm run build` | Export the Expo web host into `dist/`. Does not build the game or API. |
| `npm run serve -- --listen 8081` | Preview the exported host on an allowed local origin; stop Expo on that port first and keep the API running. |
| `npm test` | Host session, bridge and save-queue tests. |
| `npm run check --prefix backend` | API syntax/import checks and automated tests without a remote database or SMS. |
| `npm test --prefix game` | Game runtime tests. |

For a real local authentication smoke test, keep `npm run dev:api` running and run `node backend/scripts/auth-local-smoke.mjs`. It creates and removes its own temporary fixture in the isolated local database, checks sign-in and concurrent OTP/password reset behavior, and sends no SMS. It does not change the demo accounts.

Host code reloads through Expo. Changes to `game/src/` or `game/public/` need `npm run game:build` before the embedded game sees them. The standalone Vite server is useful for rapid game editing; it uses its own guest save unless opened through an embedded host. A failed game build leaves the previously staged game intact. The normal build disables automated playtest hooks. `node scripts/build-game.mjs --playtest` enables them for local diagnostics; rebuild without the flag before distribution.

`npm run game:import -- <path/to/original/mobile>` is a one-time migration tool for a checkout that has no `game/` directory. Ordinary development uses the existing `game/` source. Import refuses to overwrite it. See [game/README.md](game/README.md) and `game/IMPORT.json` for provenance and portability changes.

## Android development

The Android application ID is `com.ganithawadda.app`. The default development API address is `http://10.0.2.2:8080`, which reaches the computer from the Android Emulator. Keep `npm run dev:api` running and build the game first.

For a bundled local test APK, install JDK 21, Android SDK platform 36 and build tools 36.0.0, accept the Android SDK licences, and set `JAVA_HOME` / `ANDROID_HOME`. Then run:

```powershell
node scripts/build-android.mjs --local-development
```

The script produces a **debug-signed local test APK**, with JavaScript bundled so Metro is not required. The hosted game assets, login and server sync still require the running API. The APK, logs and SHA256 manifest go into `.local-data/android-build/`. See [scripts/ANDROID_BUILD.md](scripts/ANDROID_BUILD.md) for device addressing and build details. Production distribution needs HTTPS and its own release signing configuration.

`npm run android` / `npm run ios` use Expo's native development build commands. Before `npm run android` or a manual prebuild against local HTTP, set `APP_VARIANT=development` (PowerShell: `$env:APP_VARIANT = 'development'`); the checked-in plugin permits cleartext traffic only for that explicit development variant. An iOS native build requires macOS and Xcode.

The isolated launcher binds to the computer's loopback interface. A physical phone cannot reach it through `10.0.2.2`. Use an Android Emulator, or run a separately configured development API with a reachable listener and set `EXPO_PUBLIC_ANDROID_API_URL` before building. Do not expose the unauthenticated local MongoDB port on a network.

## Configuration and a later Atlas deployment

The root `.env` contains only public client addresses, as shown in [.env.example](.env.example). Expo embeds `EXPO_PUBLIC_*` values into the client. Server credentials belong only in ignored `backend/.env` or the deployment's secret store. Android uses `EXPO_PUBLIC_ANDROID_API_URL` when set; other platforms use `EXPO_PUBLIC_API_URL`. API values are backend roots, such as `https://api.example.com`. The game defaults to `<API root>/games/ganitha-run/`; leave `EXPO_PUBLIC_GAME_URL` empty unless a separate compatible game origin is configured.

To use Atlas or another managed MongoDB deployment, run the regular backend instead of the isolated local launcher:

1. Copy `backend/.env.example` to `backend/.env` only if the file does not already exist. Set `MONGODB_URL` to the deployment's connection URI and set `MONGODB_DB_NAME` explicitly. URI-encode the database username/password where needed; configure the database user and network access in the provider.
2. Generate a fresh random JWT signing secret of **at least 32 characters**. Keep `JWT_SECRET` in the backend configuration. The blank value in the example deliberately fails startup until configured; local mode generates its own separate secret automatically.
3. For production set `NODE_ENV=production`, the intended `HOST`/`PORT`, and exact HTTPS client origins in `FRONTEND_URL`, optional `ADMIN_URL`, and/or comma-separated `ALLOWED_ORIGINS`. Origins must not include a path, credentials, query or fragment. Remove development `LOCAL_WEB_URL` / `LOCAL_ADMIN_URL` values. Production adds no automatic localhost origins. Set `TRUST_PROXY=1` only when the deployment has one trusted reverse proxy.
4. Provision the application's required grades, classes, administrator and schema indexes deliberately in the target database. Normal API startup disables automatic collection/index creation. The local fixture launcher must never be used to seed production.
5. Set the root public API URLs to the deployed HTTPS API, run `npm run game:build` and build the web/native host. Deploy `backend/public/games/ganitha-run/` with the backend and the web host's `dist/` separately. The game build output is ignored, so a fresh clone must rebuild it.
6. Start with `npm start --prefix backend`. Startup waits for MongoDB before listening; check `/api/health` before routing traffic.

The backend validates the MongoDB URI prefix, JWT minimum length, integer port range 1–65535, and configured origin formats. These checks do not prove provider credentials, production network access or release signing. See [backend/README.md](backend/README.md) for the API and password-reset contract.

## Components and provider limits

| Location | Responsibility |
| --- | --- |
| `App.js`, `pages/`, `app/features/` | Learning screens, Redux authentication and protected navigation. |
| `pages/GanithaRun.js` | Full-screen iframe on web / WebView on native, lifecycle controls and account initialization. |
| `app/game/session.js` | Account-scoped local saves, one save writer across retries, durable result outbox and API sync. |
| `game/` | Independent React/Three.js runtime, assets and tests. Its dependency versions stay isolated from Expo. |
| `backend/src/` | Authentication, learning APIs, game progress/results and static game delivery. |
| `scripts/` | Portable import/build/start scripts; generated output stays ignored. |

Authentication tokens stay in the host and authenticated API requests; they are never put into the game URL or bridge messages. Game coins/progress are separate from paid-paper and assessment balances. Results remain on the device when upload fails and retry later; starting the hosted game still requires its assets to be reachable. The separate Boss Battle card is visibly unavailable because that game implementation is not part of this source.

- **SMSLenz:** signup and password recovery require working provider credentials and actual delivery outside local mode. Local mode always blocks SMS; automated checks never send a message.
- **Cloudinary:** image uploads require the three backend Cloudinary values. Missing configuration returns an unavailable response; no live upload is part of local bootstrap.
- **PayHere:** paid-paper checkout additionally needs merchant credentials and a public callback base URL. It is unavailable when merchant settings are absent. Keep callback signature verification enabled; sandbox and live merchant configuration are separate.
- **Learning content:** videos, live sessions, paid papers and student records must come from deliberately configured backend content. Demo fixtures provide accounts and class structure only.

If the game shows a load error, verify `/api/health`, run `npm run game:build`, and confirm `/games/ganitha-run/` is reachable from the device's API address. If a local startup reports a port conflict, stop the existing launcher rather than starting another database over the same files. Keep `.env`, `backend/.env`, `.local-data/`, database files and generated signing keys out of source control.
